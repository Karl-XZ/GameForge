// Run against a started app; optional GAMEFORGE_TEST_TOKEN supports the private test Studio.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const host=process.env.GAMEFORGE_UI_HOST||'http://127.0.0.1:3020';
const game=process.env.GAMEFORGE_UI_GAME||'025ea637dfc14a59';
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 try{
  const page=await browser.newPage({viewport:{width:1600,height:1100}});page.setDefaultTimeout(60000);
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  let release;const delayed=new Promise(resolve=>release=resolve);let delaying=true;
  let fail=false,empty=false;
  await page.route(host+'/**',async route=>{
   const req=route.request();
   if(req.url().includes('/api/evolve/'+game)){
    if(delaying)await delayed;
    if(fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,error:'test unavailable'})});
    if(empty)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,runs:[],likes:{},personas:{people:[],archetypes:{}}})});
   }
   if(!process.env.GAMEFORGE_TEST_TOKEN)return route.continue();
   const headers={'User-Agent':'Mozilla/5.0',Authorization:'Bearer '+process.env.GAMEFORGE_TEST_TOKEN};
   if(req.headers()['content-type'])headers['Content-Type']=req.headers()['content-type'];
   const response=await fetch(req.url(),{method:req.method(),headers,body:['GET','HEAD'].includes(req.method())?undefined:req.postDataBuffer()});
   const received=Object.fromEntries(response.headers);
   for(const name of ['content-encoding','content-length','transfer-encoding'])delete received[name];
   await route.fulfill({status:response.status,headers:received,body:Buffer.from(await response.arrayBuffer())});
  });
  await page.goto(host+'/zh',{timeout:90000});
  const application=async()=>{
   if(!host.endsWith('.ms.show'))return page;
   for(let i=0;i<60;i++){
    const frame=page.frames().find(f=>f.url().startsWith(host+'/zh')||f.url().startsWith(host+'/en'));
    if(frame)return frame;
    await page.waitForTimeout(1000);
   }
   throw Error('Studio application frame did not appear');
  };
  let app=await application();
  await app.getByRole('button',{name:/谱系/}).first().click();
  await app.getByRole('button',{name:/雨夜/}).first().click();
  for(const tab of ['谱系','标本柜','观察台']){
   await app.getByRole('button',{name:new RegExp(tab)}).first().click();
   await app.getByRole('status').filter({hasText:'正在加载进化记录'}).waitFor();
   const text=await app.locator('body').innerText();
   assert(!/开始第一次进化|还没有进化记录|还没有完成社会推演的物种/.test(text),'Loading must not display empty-state claims');
  }
  if(process.env.GAMEFORGE_UI_SCREENSHOT)await page.screenshot({path:process.env.GAMEFORGE_UI_SCREENSHOT.replace(/\.png$/,'-loading.png'),fullPage:true});
  delaying=false;release();
  let selector=app.getByLabel('run',{exact:true});await selector.waitFor({timeout:90000});
  assert.equal(await selector.inputValue(),'local-reviewer-full-v1','Fresh navigation must select the applied full lineage');
  await app.getByRole('button',{name:/谱系/}).first().click();
  const slider=app.getByLabel('generation',{exact:true});
  assert.equal(await slider.getAttribute('max'),'3');assert.equal(await slider.inputValue(),'3');
  const history=await selector.locator('optgroup[label="其他历史记录"] option').evaluateAll(items=>items.map(i=>i.value));
  if(history.length){
   await selector.selectOption(history[0]);
   await app.getByText('正在查看历史进化记录',{exact:true}).waitFor();
   await slider.focus();await slider.press('Home');assert.equal(await slider.inputValue(),'0');
   await page.waitForTimeout(4000);assert.equal(await selector.inputValue(),history[0],'Polling must preserve an explicit history choice');
   await app.getByRole('button',{name:'返回当前游戏版本',exact:true}).click();
   assert.equal(await slider.getAttribute('max'),'3');assert.equal(await slider.inputValue(),'3','History cutoff must not leak into the current lineage');
  }
  fail=true;await page.waitForTimeout(4000);
  assert.equal(await selector.inputValue(),'local-reviewer-full-v1','Failed refresh must retain loaded data');
  await page.reload({timeout:90000});
  app=await application();selector=app.getByLabel('run',{exact:true});
  await app.getByRole('button',{name:/谱系/}).first().click();
  await app.getByRole('button',{name:/雨夜/}).first().click();
  await app.getByRole('alert').filter({hasText:'进化记录加载失败'}).waitFor();
  assert(!/开始第一次进化|还没有进化记录/.test(await app.locator('body').innerText()),'Initial failure must not claim empty records');
  fail=false;await app.getByRole('button',{name:'重新加载',exact:true}).click();
  await selector.waitFor({timeout:90000});
  assert.equal(await selector.inputValue(),'local-reviewer-full-v1');
  if(process.env.GAMEFORGE_UI_SCREENSHOT)await page.screenshot({path:process.env.GAMEFORGE_UI_SCREENSHOT,fullPage:true});
  empty=true;await page.reload({timeout:90000});app=await application();
  await app.getByRole('button',{name:/谱系/}).first().click();
  await app.getByRole('button',{name:/雨夜/}).first().click();
  await app.getByText('开始第一次进化',{exact:true}).waitFor();
  assert.equal(await app.getByRole('status').filter({hasText:'正在加载进化记录'}).count(),0,'A confirmed empty result must leave loading');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,delayedLoadingAcrossTabs:true,defaultFullLineage:true,historyRecords:history.length,retainedOnRefreshFailure:true,initialFailureAndRetry:true,confirmedEmptyState:true}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
