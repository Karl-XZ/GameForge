const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const ts=require('../node_modules/typescript');
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gf-summary-')),dir=path.join(root,'game','runs','run'),digest=v=>crypto.createHash('sha256').update(v).digest('hex');
 const original='<html>baseline</html>',child='<html>changed</html>',base={id:'base',gameId:'game',record:{id:'game',gameHtml:original},assets:{},revision:0};
 await fs.mkdir(path.join(dir,'species','g1c0'),{recursive:true});await fs.writeFile(path.join(dir,'species','g1c0','index.html'),child);
 for(const name of ['baseline','g1c0']){const folder=path.join(dir,'evidence',name);await fs.mkdir(folder,{recursive:true});await fs.writeFile(path.join(folder,'receipt.json'),'receipt');await fs.writeFile(path.join(folder,'manifest.json'),JSON.stringify({'receipt.json':digest('receipt')}));}
 const state={id:'run',gameId:'game',kind:'evolve',status:'completed',baseVersion:'base',resultHtml:'baseline/index.html',baseline:{sourceHash:digest(original)},evolution:{species:[{id:'s0',status:'alive',root:true,source:'baseline',sourceHash:digest(original)},{id:'g1c0',status:'alive',source:'species/g1c0',evidence:'g1c0',sourceHash:digest(child)},{id:'g1c1',status:'alive',source:'species/g1c1',evidence:'missing',sourceHash:'invalid'}]}};
 await fs.writeFile(path.join(dir,'state.json'),JSON.stringify(state));
 const module={exports:{}},safe=v=>{assert(/^[\w-]+$/.test(v));return v;};
 const deps={'./run-json':{readRunJson:async f=>JSON.parse(await fs.readFile(f,'utf8'))},'./store':{dataRoot:()=>root,safeId:safe,loadGameRecord:async()=>base.record},'./versions':{digest,versionDir:(g,id)=>path.join(root,'versions',id),loadVersion:async(g,id)=>id==='base'?base:fs.readFile(path.join(root,'versions',id,'version.json'),'utf8').then(JSON.parse).catch(()=>null),atomicJson:(f,d)=>fs.writeFile(f,JSON.stringify(d))},'./export':{buildSideScrollerHtml:()=>original},'./lock':{withGameLock:(g,fn)=>fn()},'./providers':{}};
 const filename=process.env.SOURCE_FILE||path.join(__dirname,'../src/lib/improvement.ts');const source=await fs.readFile(filename,'utf8');
 let logClosed=0;
 const childProcess={spawn:()=>{const child=new(require('node:events').EventEmitter)();queueMicrotask(()=>child.emit('error',Error('probe startup error')));return child;}};
 const mockFs={promises:{...fs,open:async()=>({fd:999,close:async()=>{logClosed++}})}};
 new Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(n=>n==='node:child_process'?childProcess:n==='node:fs'?mockFs:n.startsWith('node:')?require(n):n==='zod'?require('../node_modules/zod'):deps[n]||{},module,module.exports);
 const {getRun}=module.exports;
 const summary=await getRun('game','run',false);assert.equal(summary.status,'completed');assert.deepEqual(summary.versions,{baseline:'base',s0:'base'});
 assert(!(await fs.readdir(root)).includes('versions'),'Polling must not import any versions');
 const selected=await getRun('game','run','g1c0');assert(selected.versions.g1c0);assert(!selected.versions.g1c1,'Only the requested candidate is imported');
 await fs.writeFile(path.join(dir,'species','g1c0','index.html'),child+'tamper');await assert.rejects(()=>getRun('game','run','g1c0'),/source mismatch/);
 await fs.writeFile(path.join(dir,'species','g1c0','index.html'),child);await fs.writeFile(path.join(dir,'evidence','g1c0','receipt.json'),'tamper');await assert.rejects(()=>getRun('game','run','g1c0'),/integrity failure/);
 await fs.writeFile(path.join(dir,'state.json'),JSON.stringify({...state,status:'failed'}));
 await assert.rejects(()=>module.exports.controlRun('game','run','resume'),/probe startup error/);
 assert.equal(JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8')).status,'failed','A failed restart must not remain queued');
 assert.equal(logClosed,1,'The launcher closes its log on spawn errors');
 console.log('PASS terminal polling imports no versions; only the requested candidate is prepared; source and evidence tampering still rejected');
})().catch(e=>{console.error(e);process.exitCode=1});
