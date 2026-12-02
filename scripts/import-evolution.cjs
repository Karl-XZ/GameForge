const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function parallelMap(items,limit,action){
 const results=new Array(items.length);let cursor=0;
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
  while(cursor<items.length){const index=cursor++;results[index]=await action(items[index]);}
 }));
 return results;
}
function equivalentVersion(existing,incoming,game,id){
 const canonical=bytes=>{
  const version=JSON.parse(bytes);
  if(version.id!==id||version.gameId!==game)throw Error('Version identity mismatch');
  const {selectedVersion,revision,createdAt,updatedAt,...content}=version.record;
  const value=JSON.stringify({content,assets:version.assets,...(version.entryHtml?{entrySha256:digest(version.entryHtml)}:{})});
  if(digest(value).slice(0,32)!==id)throw Error('Version source integrity failure');
  return value;
 };
 try{return canonical(existing)===canonical(incoming);}catch{return false;}
}
async function importRelease(root,source){
 const manifest=JSON.parse(await fs.readFile(path.join(source,'manifest.json'),'utf8'));
 if(manifest.schema!==1||!/^[\w-]{1,100}$/.test(manifest.gameId)||!/^[\w-]{1,100}$/.test(manifest.runId)||!/^[a-f0-9]{64}$/.test(manifest.bundleId))throw Error('Invalid release manifest');
 const versions=new Set(manifest.versions||[]);if([...versions].some(v=>!/^[a-f0-9]{32}$/.test(v)))throw Error('Invalid release version');
 const target=path.resolve(root,manifest.gameId);
 const safe=relative=>{
  const parts=relative.split('/');
  if(parts.some(p=>!/^[-A-Za-z0-9_.]+$/.test(p)||p==='.'||p==='..'))throw Error('Invalid release path');
  if(!((parts[0]==='runs'&&parts[1]===manifest.runId)||(parts[0]==='versions'&&versions.has(parts[1]))))throw Error('Release cannot replace the current game');
  return path.join(target,...parts);
 };
 const record=JSON.parse(await fs.readFile(path.join(target,'record.json'),'utf8'));
 if(!record.gameHtml||record.status!=='ready')throw Error('Keep a playable original before importing evolution');
 const planned=await parallelMap(manifest.files,8,async file=>{
  const destination=safe(file.path);
  if(!/^[a-f0-9]{64}$/.test(file.sha256))throw Error('Invalid release digest');
  const bytes=await fs.readFile(path.join(source,'blobs',file.sha256));
  if(digest(bytes)!==file.sha256||bytes.length!==file.bytes)throw Error('Release blob integrity failure');
  const existing=await fs.readFile(destination).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(existing&&digest(existing)!==file.sha256){
   const parts=file.path.split('/');
   const sameVersion=parts.length===3&&parts[0]==='versions'&&parts[2]==='version.json'&&equivalentVersion(existing,bytes,manifest.gameId,parts[1]);
   if(!sameVersion)throw Error('Existing release data differs; preserving it');
  }
  return {destination,bytes,exists:!!existing};
 });
 await parallelMap(manifest.directories||[],8,directory=>fs.mkdir(safe(directory),{recursive:true}));
 const write=async file=>{
  if(file.exists)return 0;
  await fs.mkdir(path.dirname(file.destination),{recursive:true});
  const temporary=file.destination+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(temporary,file.bytes);await fs.rename(temporary,file.destination);return 1;
 };
 // NAS metadata operations are slow. Publish the run only after every artifact and frozen version is ready.
 const stateFile=path.join(target,'runs',manifest.runId,'state.json');
 const writes=await parallelMap(planned.filter(file=>file.destination!==stateFile),8,write);
 let written=writes.reduce((sum,count)=>sum+count,0);
 for(const file of planned.filter(file=>file.destination===stateFile))written+=await write(file);
 const marker=path.join(target,'.release-'+manifest.bundleId);await fs.writeFile(marker,JSON.stringify({bundle:manifest.bundleId,run:manifest.runId,files:manifest.files.length}));
 return {ok:true,bundle:manifest.bundleId,run:manifest.runId,written,files:manifest.files.length};
}
module.exports={importRelease};
if(require.main===module){
 const root=path.resolve(process.env.GAMEFORGE_DATA_DIR||'/mnt/workspace/gameforge');
 const source=path.resolve(process.env.GAMEFORGE_RELEASE_DIR||'/app/release-bundle');
 importRelease(root,source).then(result=>console.log('GameForge release import '+JSON.stringify(result))).catch(error=>{
  // Evolution import must never prevent the existing playable game from starting.
  console.error('GameForge release import failed; kept current game: '+String(error));
 });
}
