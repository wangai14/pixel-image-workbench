import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { Script } from 'node:vm';
import { JSDOM,VirtualConsole } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';
import {suiteFixture} from './fixtures/suite-plan.mjs';
import {hookFixture,hookExample} from './fixtures/hook-plan.mjs';
import {compilePromptPlan,normalizePromptPlan} from '../lib/prompt-plan.mjs';

const artifactsReady=['pixelforge.html','pixelforge.js','pf-actions.js'].every(f=>existsSync(new URL('../public/'+f,import.meta.url)));
// Built from the third-party original page, which is not distributable; skip when it is absent.
const html=artifactsReady?readFileSync(new URL('../public/pixelforge.html',import.meta.url),'utf8'):'';
const original=existsSync(new URL('../reference/PixelForge_v4.4.7.original.html',import.meta.url))?readFileSync(new URL('../reference/PixelForge_v4.4.7.original.html',import.meta.url),'utf8'):'';

if(!artifactsReady)console.log('[skip] public/pixelforge.html is missing; run npm run build:original to enable UI tests.');
const uiTest=(name,fn)=>test(name,{skip:artifactsReady?false:'requires npm run build:original'},fn);

const tick=()=>new Promise(r=>setTimeout(r,15));

uiTest('bootstrap retries a temporary failure and dismisses the locked modal after recovery',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const fetch=p.w.fetch,doc=p.w.document;
    let n=0;
    p.w.fetch=async(url,opts)=>{
      assert.equal(url,'/api/bootstrap');
      assert.equal(opts.cache,'no-store');
      if(++n===1)throw new TypeError('Failed to fetch');
      return fetch(url,opts);
    };
    await p.w.pfConnectPanel();
    assert.equal(n,2);
    assert.equal(doc.getElementById('pfTeamModal').style.display,'none');
    assert.equal(doc.getElementById('pfTeamModal').dataset.locked,'0');
  }finally{p.dom.window.close();}
});

uiTest('bootstrap stops after three failures and allows a single manual reconnect to login',async()=>{
  const p=await page({preview:false,admin:false});
  try{
    let n=0;
    const doc=p.w.document;
    p.w.fetch=async()=>{
      if(++n<=3)throw new TypeError('Failed to fetch');
      return {ok:true,json:async()=>({user:null,setup:false})};
    };
    await p.w.pfConnectPanel();
    assert.equal(n,3);
    const btn=doc.getElementById('pfRetryConnection');
    btn.click();btn.click();await tick();
    assert.equal(n,4);
    assert.ok(doc.getElementById('pfAuthForm'));
    assert.equal(doc.getElementById('pfTeamTitle').textContent,'登录 PixelForge');
  }finally{p.dom.window.close();}
});

uiTest('bootstrap displays configuration errors immediately without replaying the request',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    let n=0;
    p.w.fetch=async()=>{n++;return {ok:false,status:400,json:async()=>({error:'访问地址与网站配置不一致'})};};
    await p.w.pfConnectPanel();
    assert.equal(n,1);
    assert.match(p.w.document.getElementById('pfTeamBody').textContent,/HTTP 400.*访问地址/);
  }finally{p.dom.window.close();}
});

uiTest('team profile editor reuses assigned images and product DNA, without persisting image data in the profile',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,el=id=>doc.getElementById(id);
    const click=key=>doc.querySelector('[data-cat="'+key+'"]').click();
    const profiles=[];
    p.run("referenceImages=[location.origin+'/media/goods',location.origin+'/media/person'];updateTabs('i2i');pfStudioRestore({roles:['product','model'],skill:'auto',dna:'袖口拼接',layout:''})");
    p.w.fetch=async(url,opts={})=>{
      assert.equal(url,'/api/catalog');
      if(opts.method==='POST'){
        const item={...JSON.parse(opts.body),id:'saved-'+profiles.length,owner:'test-admin',version:1};
        profiles.push(item);return {ok:true,json:async()=>item};
      }
      return {ok:true,json:async()=>({profiles})};
    };
    doc.querySelector('[data-tab="catalog"]').click();await tick();
    for(const [k,name] of [['product','我的衣服'],['model','人物']]){
      click(k);await tick();click('new');await tick();
      el('pcName').value=name;el('pcImport').click();await tick();el('pcSave').click();await tick();
      assert.equal(profiles.at(-1)?.name,name);
    }
    assert.equal(profiles[0].dna,'袖口拼接');
    assert.deepEqual(profiles[0].refs,[{role:'product',id:'goods'}]);
    assert.deepEqual(profiles[1].refs,[{role:'model',id:'person'}]);
    assert.ok(!JSON.stringify(profiles).includes('/media/'));
    assert.match(el('pcSelection').textContent,/我的衣服.*人物/s);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});


uiTest('shared paging, node history and comparison are reachable; comparison requires confirmation',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,btn=key=>doc.querySelector('[data-team-action="'+key+'"]');
    const tasks=['a','b'].map(id=>({id,owner_id:'test-admin',owner_name:'Admin',model:'shirt',status:'completed',prompt:'照片',result_ids:['asset-'+id],size:'auto'}));
    const seen=[];
    p.w.fetch=async(url,opts={})=>{
      const route=new URL(url,p.w.location.href),page=Number(route.searchParams.get('page'));
      const pagination={total:38,page,pages:2,localBytes:1024};
      let data;
      if(route.pathname==='/api/assets')data={assets:[{id:'a',name:'上衣'+page,owner_name:'Admin'}],pagination};
      if(route.pathname==='/api/tasks')data={tasks,pagination};
      if(route.pathname==='/api/node-report')data={active:1,waiting:3,rows:[{name:'主节点',model:'a',total:2,failed:1,completed:1,unavailable:1,uncertain:0}]};
      if(route.pathname==='/api/studio/review'){
        seen.push(JSON.parse(opts.body));data={scope:'2 张',report:'<b>候选 2</b>'};
      }
      return {ok:true,json:async()=>data};
    };
    await p.run('pfShowAssets()');
    doc.querySelector('#pfAssetPager button:last-child').click();await tick();
    assert.match(doc.querySelector('#pfSharedGrid').textContent,/上衣2/);
    await p.run('pfShowTasks()');
    btn('monitor').click();await tick();
    assert.match(doc.querySelector('#pfStatsBody').textContent,/50%/);
    doc.getElementById('pfStatsBack').click();await tick();
    doc.querySelectorAll('[data-history-item]').forEach(i=>i.click());
    p.w.confirm=()=>false;btn('compare').click();await tick();
    assert.equal(seen.length,0);
    p.w.confirm=()=>true;btn('compare').click();await tick();
    assert.deepEqual(seen,[{kind:'compare',taskIds:['a','b']}]);
    assert.equal(doc.querySelector('.pf-review-report').textContent,'<b>候选 2</b>');
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('ad draft: restore a pending controlled test without auto-submit, preserve request key and skip stale versions',async()=>{
  const stored='pf.adDraft.v1.test-admin';
  const requests=[];
  async function open(snapshot,version=1){
    const p=await page({preview:false,admin:true});
    if(snapshot)p.w.sessionStorage.setItem(stored,snapshot);
    const doc=p.w.document;
    p.w.confirm=()=>true;
    p.w.fetch=async(url,opts={})=>{
      if(url==='/api/catalog')return {ok:true,json:async()=>({profiles:[{kind:'product',id:'prod',name:'裙子',owner:'test-admin',version,refs:[{id:'a',role:'product'}]}]})};
      assert.equal(url,'/api/tasks/suite');
      requests.push(JSON.parse(opts.body));
      if(requests.length===1)throw Error('lost');
      return {ok:true,json:async()=>({tasks:[{},{}]})};
    };
    doc.querySelector('[data-tab="catalog"]').click();await tick();
    return {...p,el:id=>doc.getElementById(id),click:async key=>{doc.querySelector('[data-cat="'+key+'"]').click();await tick();}};
  }
  const a=await open();
  let snapshot;
  try{
    await a.click('select:prod');
    const axis=a.el('pcAxis');axis.value='scene';axis.dispatchEvent(new a.w.Event('change'));
    await a.click('local');
    const edit=a.el('pcDraft').querySelector('textarea');
    edit.value='自然窗光';edit.dispatchEvent(new a.w.Event('input',{bubbles:true}));
    assert.match(a.w.sessionStorage.getItem(stored),/自然窗光/);
    a.el('pcDraft').querySelectorAll('input')[1].click();
    await a.click('submit');
    snapshot=a.w.sessionStorage.getItem(stored);
    assert.equal(JSON.parse(snapshot).requestKey,requests[0].requestKey);
    assert.match(requests[0].prompts[0].prompt,/仅改变场景背景/);
  }finally{a.dom.window.close();}
  const b=await open(snapshot);
  try{
    assert.equal(requests.length,1);
    assert.equal(b.el('pcAxis').value,'scene');
    assert.equal(b.el('pcDraft').querySelector('textarea').value,'自然窗光');
    await b.click('submit');
    assert.deepEqual(requests[1],requests[0]);
    assert.equal(b.w.sessionStorage.getItem(stored),null);
  }finally{b.dom.window.close();}
  const c=await open(snapshot,2);
  try{
    assert.equal(c.el('pcDraft').childElementCount,0);
    assert.equal(requests.length,2);
  }finally{c.dom.window.close();}
});

uiTest('catalog combines product and model, edits AI concepts and reconciles an uncertain group without re-keying',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,el=id=>doc.getElementById(id);
    const click=action=>doc.querySelector('[data-cat="'+action+'"]').click();
    const profiles=['product','model'].map(kind=>({kind,id:kind,name:kind+' <b>',owner:'test-admin',notes:'素材说明',dna:kind==='product'?'保留灯笼袖':'',refs:[{id:kind+'1',role:kind}]}));
    const requests=[];
    p.w.safeReadImageMeta=async()=>({width:100,height:120});
    p.w.fetch=async(url,opts={})=>{
      const body=opts.body&&JSON.parse(opts.body);
      if(url==='/api/catalog')return {ok:true,json:async()=>({profiles})};
      requests.push({url,body});
      if(url==='/api/workspace/assist')return {ok:true,json:async()=>({variants:['湖畔','餐厅','田野']})};
      if(requests.length===2)throw Error('lost');
      return {ok:true,json:async()=>({tasks:[{id:1},{id:2}]})};
    };
    doc.querySelector('[data-tab="catalog"]').click();await tick();
    assert.ok(el('pcList').textContent.includes('product <b>'));
    for(const key of ['select:product','model','select:model','local']){click(key);await tick();}
    assert.equal(el('pcDraft').querySelectorAll('textarea').length,3);
    assert.equal(requests.length,0);
    p.w.confirm=()=>true;p.run("pfTeamState.textModel='vision'");
    click('ai');await tick();
    assert.deepEqual(requests[0].body.images.map(r=>r.role),['product','model']);
    assert.ok(requests[0].body.prompt.includes('保留灯笼袖'));
    el('pcDraft').querySelector('textarea').value='手动修改';
    el('pcDraft').querySelectorAll('input')[1].checked=false;
    p.w.confirm=()=>false;click('submit');await tick();assert.equal(requests.length,1);
    p.w.confirm=()=>true;click('submit');await tick();click('submit');await tick();click('submit');
    assert.equal(requests.length,3);assert.deepEqual(requests[1],requests[2]);
    assert.deepEqual(requests[1].body.referenceIds,['product1','model1']);
    assert.equal(requests[1].body.prompts.length,2);
    assert.match(requests[1].body.prompts[0].prompt,/手动修改/);
    assert.match(requests[1].body.prompts[1].prompt,/田野/);
    click('single:0');await tick();
    assert.equal(el('pfCreativeGoal').value,'tryon');
    assert.match(el('prompt').value,/手动修改/);
    assert.equal(p.run('pfStudioData().dna'),'保留灯笼袖');
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

async function page({preview=true,admin=false,defaultModel='my-image-model',imageModels=[defaultModel],preference='',defaultPreference='',platformPreference='',languagePreference='',goalPreference=''}={}){
  const errors=[],requests=[];
  const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));vc.on('error',(...args)=>errors.push(args.join(' ')));
  const dom=new JSDOM(html,{url:'http://127.0.0.1:4187/'+(preview?'preview':''),runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
  const w=dom.window;
  if(preference)w.localStorage.setItem('pf_team_model_choice',preference);
  if(defaultPreference)w.localStorage.setItem('pf_team_model_default',defaultPreference);
  if(platformPreference)w.localStorage.setItem('pf_target_platform:test-admin',platformPreference);
  if(languagePreference)w.localStorage.setItem('pf_output_language:test-admin',languagePreference);
  if(goalPreference)w.localStorage.setItem('pf_creative_goal:test-admin',goalPreference);
  w.indexedDB=new IDBFactory();
  w.HTMLCanvasElement.prototype.getContext=function(){return new Proxy({canvas:this,getImageData:()=>({data:new Uint8ClampedArray(4)}),measureText:()=>({width:20})},{get:(obj,key)=>obj[key]||(()=>{})});};
  w.HTMLCanvasElement.prototype.toDataURL=()=>'';w.scrollTo=()=>{};w.matchMedia=()=>({matches:false,addEventListener(){}});w.ResizeObserver=class{observe(){}disconnect(){}};
  w.AbortController=AbortController;w.TextEncoder=TextEncoder;
  w.fetch=async(url,options={})=>{
    requests.push({url:String(url),...options});
    const state={setup:!admin,user:admin?{id:'test-admin',name:'测试管理员',email:'admin@example.test',role:'admin'}:null,csrf:admin?'test-csrf':'',configured:admin,baseUrl:admin?'https://example.test/v1':'',hasKey:admin,model:admin?defaultModel:'',imageModels:admin?imageModels:[],textModel:'',editEnabled:admin};
    const data=String(url)==='/api/settings'?{teamName:'测试团队',baseUrl:'https://example.test/v1',model:defaultModel,imageModels,textModel:'',hasKey:true,editEnabled:true}:state;
    return {ok:true,status:200,json:async()=>data};
  };
  for(const file of ['pixelforge.js','pf-actions.js','pf-team.js','pf-goals.js','pf-studio.js','pf-catalog.js','pf-workspace.js','pf-video.js'])new Script(readFileSync(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await tick();
  return {dom,w,errors,requests,run:code=>new Script(code).runInContext(dom.getInternalVMContext())};
}

uiTest('saved plans preserve manual prompts, compare versions and restore only after confirmation without generation',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,context=JSON.parse(JSON.stringify(p.w.pfPromptContext())),plan=samplePromptPlan();
  p.w.pfPromptDraft={original:'原始需求',requirements:'原始需求',context,userId:'test-admin',sources:[],plan,selection:{entries:[],note:'测试'},compiledPlanKey:JSON.stringify(plan),lastCompiledPrompt:'初始提示词'};doc.getElementById('prompt').value='原始需求';
  let posted,calls=[];
  const revision={requirements:'保存的需求',plan,context,prompts:['保存的提示词'],references:[]};
  const detail={id:'plan-one',name:'测试方案',owner_id:'test-admin',latestVersion:2,version:2,versions:[{version:2,editor_name:'Admin'},{version:1,editor_name:'Admin'}],revision};
  p.w.fetch=async(url,options={})=>{calls.push(String(url));if(options.method==='POST'){posted=JSON.parse(options.body);return {ok:true,json:async()=>({id:'plan-one',version:1})};}return {ok:true,json:async()=>url.includes('version=1')?{...detail,version:1,revision:{...revision,prompts:['旧版提示词']}}:detail};};
  p.w.pfShowPromptPlan();doc.getElementById('pfPlanSaveName').value='我的商品方案';doc.getElementById('pfOptimizedPrompt').value='我手动改过的提示词';
  await p.w.pfSaveCurrentPlan(false);assert.equal(posted.prompts[0],'我手动改过的提示词');assert.equal(posted.name,'我的商品方案');assert.deepEqual(posted.references,[]);
  await p.w.pfOpenSavedPlan('plan-one',1);assert.match(doc.getElementById('pfTeamBody').textContent,/旧版提示词/);assert.match(doc.getElementById('pfSavedDiff').textContent,/保存的提示词/);
  p.w.confirm=()=>false;await p.w.pfRestoreSavedPlan();assert.equal(doc.getElementById('prompt').value,'原始需求');
  p.w.confirm=()=>true;await p.w.pfRestoreSavedPlan();assert.equal(doc.getElementById('prompt').value,'保存的需求');assert.equal(doc.getElementById('pfOptimizedPrompt').value,'旧版提示词');assert.ok(p.w.pfPromptInputsMatch(p.w.pfPromptDraft));
  assert.equal(doc.querySelector('[data-team-action="plan-save"]').disabled,true);assert.equal(doc.querySelector('[data-team-action="plan-copy"]').disabled,false);assert.match(doc.getElementById('pfPlanSaveStatus').textContent,/历史版本|另存/);
  await p.w.pfOpenSavedPlan('plan-one');p.w.pfSavedPlanDetail.revision.references=[{id:'gone',role:'reference',available:false}];await assert.rejects(p.w.pfRestoreSavedPlan(),/参考图/);
  assert.ok(calls.every(url=>!url.includes('/api/tasks')&&!url.includes('/api/prompt-write')));assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('restoring a saved batch plan preserves reference roles, batch mode and settings through adoption',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,plan=samplePromptPlan();
  p.run("referenceImages=[];fixedReferenceImages=['http://127.0.0.1:4187/media/product-a'];batchReferenceImages=['http://127.0.0.1:4187/media/person-a','http://127.0.0.1:4187/media/person-b'];switchToBatch();");
  const context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));
  const refs=[{id:'product-a',role:'product',available:true,name:'商品'},{id:'person-a',role:'target',available:true,name:'模特一'},{id:'person-b',role:'target',available:true,name:'模特二'}];
  const detail={id:'batch-plan',name:'批量换装',owner_id:'test-admin',latestVersion:1,version:1,versions:[{version:1,editor_name:'Admin'}],revision:{requirements:'保持同款',plan,context,prompts:['批量手动提示词'],references:refs}};
  p.w.fetch=async()=>({ok:true,json:async()=>detail});p.w.confirm=()=>true;
  await p.w.pfOpenSavedPlan('batch-plan');await p.w.pfRestoreSavedPlan();
  assert.equal(p.w.pfPromptContext().mode,'batch_image');assert.equal(p.w.pfPromptContext().fixedReferenceCount,1);assert.equal(p.w.pfPromptContext().batchImageCount,2);
  assert.equal(p.run('fixedReferenceImages.length'),1);assert.equal(p.run('batchReferenceImages.length'),2);
  assert.ok(p.w.pfPromptInputsMatch(p.w.pfPromptDraft));assert.equal(doc.getElementById('pfOptimizedPrompt').value,'批量手动提示词');
  p.w.pfUseOptimizedPrompt();assert.equal(doc.getElementById('prompt').value,'批量手动提示词');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('saved image plans restore selected 2K, aspect ratio, platform, language and original reference',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,plan=samplePromptPlan();
  p.run("referenceImages=['http://127.0.0.1:4187/media/product-a'];updateTabs('i2i');setResolution('2k',document.querySelector('#resBtnGroup [data-res=\"2k\"]'));");
  doc.getElementById('ratioPicker')._setValue('4:5');doc.getElementById('pfPlatformPicker')._setValue('amazon');doc.getElementById('pfLanguagePicker')._setValue('th');
  doc.getElementById('pfCreativeGoal').value='tryon';p.run("pfGoalValues={modelType:'female',pose:'walk',angle:'side',scene:'street'};pfRenderGoalOptions()");
  const context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));assert.equal(context.resolution,'2K');
  const detail={id:'image-plan',name:'穿搭',owner_id:'test-admin',latestVersion:1,version:1,versions:[{version:1,editor_name:'Admin'}],revision:{requirements:'保留衣服',plan,context,prompts:['手动穿搭提示词'],references:[{id:'product-a',role:'reference',available:true,name:'产品图'}]}};
  p.run("referenceImages=[];updateTabs('t2i');setResolution('1k',document.querySelector('#resBtnGroup [data-res=\"1k\"]'));");
  doc.getElementById('ratioPicker')._setValue('3:4');doc.getElementById('pfLanguagePicker')._setValue('ja');
  p.w.fetch=async()=>({ok:true,json:async()=>detail});p.w.confirm=()=>true;
  await p.w.pfOpenSavedPlan('image-plan');await p.w.pfRestoreSavedPlan();
  assert.deepEqual(JSON.parse(JSON.stringify(p.w.pfPromptContext())),context);
  assert.equal(doc.querySelector('#resBtnGroup [data-res="2k"]').classList.contains('active-purple'),true);
  assert.equal(p.run('referenceImages[0]'),'http://127.0.0.1:4187/media/product-a');assert.equal(doc.getElementById('pfOptimizedPrompt').value,'手动穿搭提示词');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('saved suite retains individual manually edited prompts and supports editing after restoration',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,plan=normalizePromptPlan(suiteFixture());
  doc.getElementById('pfCreativeGoal').value='suite';p.run("pfGoalValues={suiteCount:3,colors:'红色、白色'};pfRenderGoalOptions()");
  const context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));
  const detail={id:'suite-plan',name:'三张套图',owner_id:'test-admin',latestVersion:1,version:1,versions:[{version:1,editor_name:'Admin'}],revision:{requirements:'展示商品',plan,context,prompts:['人工主图','人工细节','人工多色'],references:[]}};
  p.w.fetch=async()=>({ok:true,json:async()=>detail});p.w.confirm=()=>true;
  await p.w.pfOpenSavedPlan('suite-plan');await p.w.pfRestoreSavedPlan();
  assert.ok(p.w.pfPromptInputsMatch(p.w.pfPromptDraft));assert.equal(doc.getElementById('pfSuitePrompt_0').value,'人工主图');assert.equal(doc.getElementById('pfSuitePrompt_1').value,'人工细节');
  assert.ok(doc.getElementById('pfPlanSaveName'));p.w.pfUseSuitePlan();assert.match(doc.getElementById('prompt').value,/已采用商品详情套图/);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('a late save response distinguishes the saved snapshot from subsequent prompt edits',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,plan=samplePromptPlan(),context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));
  doc.getElementById('prompt').value='我的原文';
  p.w.pfPromptDraft={original:'我的原文',requirements:'我的原文',context,userId:'test-admin',sources:[],plan,selection:{entries:[],note:'测试'},compiledPlanKey:JSON.stringify(plan),lastCompiledPrompt:'原提示词'};
  p.w.pfShowPromptPlan();doc.getElementById('pfPlanSaveName').value='慢速保存';
  let finish,posted;p.w.fetch=async(_url,options)=>{posted=JSON.parse(options.body);return new Promise(resolve=>finish=resolve);};
  const pending=p.w.pfSaveCurrentPlan();await tick();assert.equal(posted.prompts[0],'原提示词');
  doc.getElementById('pfOptimizedPrompt').value='提交之后继续编辑';
  finish({ok:true,json:async()=>({id:'new-plan',version:1})});await pending;
  assert.match(doc.getElementById('pfPlanSaveStatus').textContent,/提交时|再次保存/);assert.equal(p.w.pfPromptDraft.savedVersion,1);
  assert.equal(doc.getElementById('pfOptimizedPrompt').value,'提交之后继续编辑');assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('a late save response does not attach its identity to a different draft or leave its buttons disabled',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,plan=samplePromptPlan(),context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));
  const draft=original=>({original,requirements:original,context,userId:'test-admin',sources:[],plan:structuredClone(plan),selection:{entries:[],note:'测试'},compiledPlanKey:JSON.stringify(plan),lastCompiledPrompt:'手动提示词'});
  doc.getElementById('prompt').value='第一份';p.w.pfPromptDraft=draft('第一份');p.w.pfShowPromptPlan();doc.getElementById('pfPlanSaveName').value='第一份';
  let finish;p.w.fetch=async()=>new Promise(resolve=>finish=resolve);
  const pending=p.w.pfSaveCurrentPlan();await tick();p.w.pfCloseTeam();
  doc.getElementById('prompt').value='第二份';p.w.pfPromptDraft=draft('第二份');p.w.pfShowPromptPlan();
  assert.equal(doc.querySelector('[data-team-action="plan-save"]').disabled,true);
  finish({ok:true,json:async()=>({id:'first-plan',version:1})});await pending;
  assert.equal(doc.querySelector('[data-team-action="plan-save"]').disabled,false);assert.equal(p.w.pfPromptDraft.savedId,undefined);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('version comparison labels product design changes and displays changed reference identities',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,old=samplePromptPlan(),latest=samplePromptPlan();latest.design.background='最新蓝色背景';
  const context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));
  const base={id:'compare-plan',name:'商品方案',owner_id:'test-admin',latestVersion:2,version:2,versions:[{version:2,editor_name:'Admin'},{version:1,editor_name:'Admin'}]};
  const older={...base,version:1,revision:{plan:old,context,requirements:'',prompts:['旧版'],references:[{id:'old-photo',name:'旧商品图',role:'reference',available:true}]}};
  const newer={...base,revision:{plan:latest,context,requirements:'',prompts:['新版'],references:[{id:'new-photo',name:'新商品图',role:'reference',available:true}]}};
  p.w.fetch=async url=>({ok:true,json:async()=>String(url).includes('version=1')?older:newer});
  await p.w.pfOpenSavedPlan('compare-plan',1);const diff=doc.getElementById('pfSavedDiff').textContent;
  assert.match(diff,/背景设计/);assert.match(diff,/最新蓝色背景/);assert.match(diff,/旧商品图/);assert.match(diff,/新商品图/);assert.match(diff,/提示词/);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('version comparison pins the latest version from the selected record when another member saves concurrently',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const context=JSON.parse(JSON.stringify(p.w.pfPromptContext())),plan=samplePromptPlan(),seen=[];
  const base={id:'racing-plan',name:'多人方案',owner_id:'test-admin',versions:[{version:2,editor_name:'Admin'},{version:1,editor_name:'Admin'}]};
  p.w.fetch=async url=>{
   url=String(url);seen.push(url);
   const selected=url.endsWith('version=1'),number=selected?1:2;
   const body={...base,version:number,latestVersion:selected?2:3,revision:{plan,context,requirements:'',prompts:[selected?'第一版':'第二版'],references:[]}};
   return {ok:true,json:async()=>body};
  };
  await p.w.pfOpenSavedPlan('racing-plan',1);
  assert.deepEqual(seen,['/api/plans/racing-plan?version=1','/api/plans/racing-plan?version=2']);
  assert.match(p.w.document.getElementById('pfTeamBody').textContent,/最新 v2/);assert.match(p.w.document.getElementById('pfSavedDiff').textContent,/第二版/);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('restoring rechecks the saved version and reference availability before replacing an edited workspace',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,plan=samplePromptPlan();
  p.run("referenceImages=['http://127.0.0.1:4187/media/original-ref'];updateTabs('i2i');");
  const context=JSON.parse(JSON.stringify(p.w.pfPromptContext()));
  const detail={id:'verify-plan',name:'商品方案',owner_id:'test-admin',latestVersion:1,version:1,versions:[{version:1,editor_name:'Admin'}],revision:{requirements:'保存的需求',plan,context,prompts:['保存的提示词'],references:[{id:'saved-ref',role:'reference',available:true,name:'原图'}]}};
  let detailCalls=0,mediaCalls=0,resolveMedia;
  p.w.fetch=async url=>{
   if(String(url).startsWith('/media/')){mediaCalls++;return new Promise(resolve=>resolveMedia=resolve);}
   detailCalls++;return {ok:true,json:async()=>detail};
  };
  p.w.confirm=()=>true;doc.getElementById('prompt').value='我的原文';
  await p.w.pfOpenSavedPlan('verify-plan');const pending=p.w.pfRestoreSavedPlan();await tick();
  assert.equal(mediaCalls,1,'原图应经过实际可读性检查');assert.equal(doc.getElementById('prompt').value,'我的原文');
  doc.getElementById('prompt').value='检查期间的新编辑';resolveMedia({ok:true,body:{cancel:async()=>{}}});
  await assert.rejects(pending,/改变|修改/);assert.equal(doc.getElementById('prompt').value,'检查期间的新编辑');assert.ok(detailCalls>=2);
  assert.equal(p.run('referenceImages[0]'),'http://127.0.0.1:4187/media/original-ref');
  await p.w.pfOpenSavedPlan('verify-plan');p.w.fetch=async url=>String(url).startsWith('/media/')?{ok:false,status:502}:{ok:true,json:async()=>detail};
  await assert.rejects(p.w.pfRestoreSavedPlan(),/参考图/);assert.equal(doc.getElementById('prompt').value,'检查期间的新编辑');
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('task receipts render literal prompts and recovering a preview makes only a media read',async()=>{
 const p=await page({preview:false,admin:true});
 try{
   const doc=p.w.document,calls=[];
   const task={id:'one',owner_id:'test-admin',owner_name:'Admin',status:'completed',prompt:'<img>商品',sent_prompt:'商品；仅泰语',model:'m',size:'auto',result_ids:['asset-id'],reference_ids:[]};
   p.w.fetch=async(url,opts={})=>{calls.push([String(url),opts.method||'GET']);return {ok:true,json:async()=>String(url).includes('?')?{tasks:[task],pagination:{page:1,pages:1,total:1}}:{task}};};
   await p.w.pfShowTasks();await p.w.pfTaskReceipt(doc.querySelector('[data-task-receipt]'));
   assert.deepEqual([...doc.querySelectorAll('.pf-task-receipt textarea')].map(x=>x.value),[task.prompt,task.sent_prompt]);
   p.run("generationQueue.push({id:99,status:'failed',count:1,errorKind:'result_fetch',sourceUrl:'/media/asset-id'})");
   p.w.renderQueue=()=>{};p.w.showImageInResultArea=()=>{};
   p.w.fetchImageAsDataUrl=async url=>{calls.push([url,'GET']);return 'data:image/png;base64,eA==';};
   await p.w.retryQueueTask(99);
   assert.equal(p.run("generationQueue.at(-1).status"),'completed');assert.match(calls.at(-1)[0],/\/media\/asset-id$/);assert.ok(calls.every(([,method])=>method==='GET'));
   assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('task history filters, paginates and ignores stale or closed-modal responses',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  const doc=p.w.document,pending=[];
  p.w.fetch=async url=>new Promise(resolve=>pending.push({url:String(url),resolve}));
  const result=(total,page=1)=>({tasks:[],pagination:{total,page,pages:3,pageSize:30},filters:{members:[{id:'one',name:'成员 <一>'}],models:['image-a']}});
  const respond=(index,value)=>pending[index].resolve({ok:true,json:async()=>value});
  const first=p.w.pfShowTasks();await tick();assert.match(pending[0].url,/page=1/);respond(0,result(70));await first;
  assert.match(doc.getElementById('pfHistoryCount').textContent,/70/);
  doc.querySelector('#pfHistoryForm [name="status"]').value='failed';
  doc.getElementById('pfHistoryForm').dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  assert.match(pending[1].url,/status=failed/);respond(1,result(60));await tick();
  doc.querySelector('[data-history-page="2"]').click();await tick();assert.match(pending[2].url,/page=2/);
  const newer=p.w.pfShowTasks(1);await tick();respond(3,result(12));await newer;respond(2,result(60,2));await tick();
  assert.match(doc.getElementById('pfHistoryCount').textContent,/12/);
  const closed=p.w.pfShowTasks(1);await tick();p.w.pfCloseTeam();respond(4,result(99));await closed;
  assert.equal(doc.getElementById('pfTeamModal').style.display,'none');
  const failed=p.w.pfShowTasks();await tick();pending[5].resolve({ok:false,status:502,json:async()=>({error:'测试网络异常'})});await failed;
  assert.match(doc.getElementById('pfHistoryMessage').textContent,/测试网络异常/);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('image catalog import recognizes web and plus variants while preserving manually configured models',async()=>{
 const p=await page({preview:false,admin:true});
 try{
  await p.w.pfOpenSettings();const doc=p.w.document;
  doc.getElementById('pfImageModels').value='my-image-model\ncustom-manual-model';
  const expected=['web-image-auto','codex-gpt-image-2.6','gpt-image-2.6','gpt-image-2.6-flare','gpt-image-2.6-sunburst','plus-codex-gpt-image-2','plus-codex-gpt-image-2.6','plus-gpt-image-2.6','plus-gpt-image-2.6-flare','plus-gpt-image-2.6-sunburst'];
  p.w.pfApi=async()=>({ok:true,models:[...expected,'gpt-6','plus-gpt-6','unrelated-auto','gemini-3.1-flash-image']});
  await p.w.pfImportModels();const selected=doc.getElementById('pfImageModels').value.split('\n');
  for(const model of expected)assert.ok(selected.includes(model),'missing '+model);
  assert.ok(selected.includes('custom-manual-model'));assert.ok(selected.includes('my-image-model'));assert.ok(selected.includes('gemini-3.1-flash-image'));
  assert.ok(!selected.includes('gpt-6'));assert.ok(!selected.includes('unrelated-auto'));assert.equal(new Set(selected).size,selected.length);
  p.w.pfSyncState({imageModels:selected});
  for(const model of expected){p.run('applyModel(findModelByBaseValue('+JSON.stringify(model)+',"gpt25").model)');doc.getElementById('prompt').value='白色背景上的陶瓷杯';assert.equal(p.w.buildQueueTask().payload.model,model);}
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('member deletion confirms the target, protects self and restores controls after errors',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,deletedName='成员 "一" <测试>';
    let members=[{id:'test-admin',name:'Admin',email:'admin@example.test',role:'admin',disabled:false},{id:'member-one',name:deletedName,email:'one@example.test',role:'member',disabled:false},{id:'member-two',name:'已停用成员',email:'two@example.test',role:'member',disabled:true}];
    let approved=false,finishDelete,failDelete=false;const deletes=[],confirmations=[];
    p.w.confirm=message=>{confirmations.push(message);return approved;};
    p.w.fetch=async(url,options={})=>{
      if(url==='/api/members'&&(!options.method||options.method==='GET'))return {ok:true,json:async()=>({members})};
      if(options.method==='DELETE'){
        deletes.push({url,options});
        if(failDelete)return {ok:false,status:409,json:async()=>({error:'删除失败，请重试'})};
        return new Promise(resolve=>finishDelete=()=>{members=members.filter(member=>'/api/members/'+member.id!==url);resolve({ok:true,json:async()=>({ok:true})});});
      }
      throw new Error('Unexpected member request');
    };
    await p.w.pfShowMembers();
    assert.equal(doc.querySelectorAll('[data-member-delete]').length,2);
    assert.equal(doc.querySelector('[data-member-delete="test-admin"]'),null);
    const button=doc.querySelector('[data-member-delete="member-one"]');assert.ok(button);
    assert.equal(button.dataset.memberName,deletedName);
    button.click();await tick();assert.equal(deletes.length,0);assert.equal(button.disabled,false);
    assert.ok(confirmations[0].includes(deletedName));assert.match(confirmations[0],/素材.*保留/);
    approved=true;button.click();await tick();
    assert.equal(deletes.length,1);assert.equal(deletes[0].url,'/api/members/member-one');assert.equal(deletes[0].options.headers['X-CSRF-Token'],'test-csrf');
    assert.equal(button.disabled,true);assert.equal(doc.querySelector('[data-member-id="member-one"]').disabled,true);
    button.click();await tick();assert.equal(deletes.length,1);
    finishDelete();await tick();assert.equal(doc.querySelector('[data-member-delete="member-one"]'),null);
    assert.ok(doc.querySelector('[data-member-delete="member-two"]'));
    failDelete=true;const second=doc.querySelector('[data-member-delete="member-two"]');second.click();await tick();
    assert.equal(deletes.length,2);assert.equal(second.disabled,false);assert.equal(doc.querySelector('[data-member-id="member-two"]').disabled,false);
    assert.match(doc.body.textContent,/删除失败，请重试/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('the reference ratio menu defaults to portrait and submits each displayed ratio with its mapped pixels',async()=>{
  const p=await page({preview:false,admin:true,defaultModel:'gpt-image-2.5-sunburst',imageModels:['gpt-image-2.5-sunburst','gemini-3.1-flash-image']});
  try{
    const doc=p.w.document,trigger=doc.getElementById('ratioPickerTrigger'),menu=doc.getElementById('ratioPickerDropdown');
    const choices=[['1:1','1:1 正方形','1024x1024'],['2:3','2:3 竖版','768x1152'],['3:2','3:2 横版','1152x768'],['3:4','3:4 竖版','768x1024'],['4:3','4:3 横版','1024x768'],['4:5','4:5 竖版','1024x1280'],['5:4','5:4 横版','1280x1024'],['9:16','9:16 手机竖版','720x1280'],['16:9','16:9 宽屏','1280x720'],['21:9','21:9 超宽屏','1344x576']];
    assert.equal(doc.getElementById('ratio').value,'3:4');assert.equal(doc.getElementById('ratioPickerName').textContent,'3:4 竖版');
    assert.equal(menu.parentElement,doc.body);assert.equal(menu.hidden,true);
    assert.deepEqual([...menu.querySelectorAll('[role="option"]')].map(option=>[option.dataset.value,option.textContent.trim()]),choices.map(([value,label])=>[value,label]));
    doc.getElementById('prompt').value='保留商品外观';
    const submissions=[];
    p.w.pfApi=async(url,options={})=>{if(url==='/api/tasks'){submissions.push(options.body);return {id:'ratio-test'};}return {task:{status:'completed',result_ids:['result'],model:'gpt-image-2.5-sunburst'}};};
    p.w.fetchImageAsDataUrl=async()=> 'data:image/png;base64,AAAA';p.w.getBase64ImageDimensions=async()=>({width:1024,height:1024});
    for(const [ratio,label,size] of choices){
      trigger.click();assert.equal(menu.hidden,false);menu.querySelector('[data-value="'+ratio+'"]').click();
      assert.equal(menu.hidden,true);assert.equal(trigger.getAttribute('aria-expanded'),'false');assert.equal(doc.getElementById('ratioPickerName').textContent,label);
      const task=p.w.buildQueueTask();assert.equal(task.payload.aspect_ratio,ratio);assert.equal(task.payload.finalSize,size);
      const result=await p.w.postGenerateImage(task.payload,'','',{controllers:new Set()});assert.equal(result.ok,true);
      assert.equal(submissions.at(-1).aspectRatio,ratio);assert.equal(submissions.at(-1).size,size);assert.equal(submissions.at(-1).resolution,'1K');
    }
    doc.querySelector('#modelPickerDropdown [data-base-value="gemini-3.1-flash-image"]').click();
    assert.equal(doc.getElementById('ratio').value,'21:9');assert.equal(menu.querySelectorAll('[role="option"]').length,10);
    doc.getElementById('countPicker')._setValue('2');assert.equal(doc.getElementById('countSelect').value,'2');assert.equal(doc.getElementById('ratio').value,'21:9');
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('the ratio popup stays within the viewport and supports grid keyboard navigation and dismissal',async()=>{
  const p=await page();
  try{
    const doc=p.w.document,trigger=doc.getElementById('ratioPickerTrigger'),menu=doc.getElementById('ratioPickerDropdown');
    Object.defineProperty(p.w,'innerWidth',{value:390,configurable:true});Object.defineProperty(p.w,'innerHeight',{value:640,configurable:true});
    trigger.getBoundingClientRect=()=>({left:300,right:380,top:580,bottom:616,width:80,height:36});
    const key=(target,value)=>target.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true}));
    trigger.focus();key(trigger,'ArrowDown');assert.equal(menu.hidden,false);assert.equal(trigger.getAttribute('aria-expanded'),'true');
    assert.equal(doc.activeElement.dataset.value,'3:4');
    assert.ok(parseFloat(menu.style.left)>=12);assert.ok(parseFloat(menu.style.left)+parseFloat(menu.style.width)<=378);assert.ok(parseFloat(menu.style.top)<580);
    key(doc.activeElement,'Home');assert.equal(doc.activeElement.dataset.value,'1:1');
    key(doc.activeElement,'ArrowRight');assert.equal(doc.activeElement.dataset.value,'2:3');
    key(doc.activeElement,'ArrowDown');assert.equal(doc.activeElement.dataset.value,'3:4');
    key(doc.activeElement,'ArrowLeft');assert.equal(doc.activeElement.dataset.value,'3:2');
    key(doc.activeElement,'Enter');assert.equal(doc.getElementById('ratio').value,'3:2');assert.equal(menu.hidden,true);assert.equal(doc.activeElement,trigger);
    trigger.click();key(menu,'Escape');assert.equal(menu.hidden,true);assert.equal(doc.activeElement,trigger);
    trigger.click();doc.body.click();assert.equal(menu.hidden,true);
    trigger.click();doc.getElementById('countPickerTrigger').click();assert.equal(menu.hidden,true);
    trigger.click();p.w.dispatchEvent(new p.w.Event('resize'));assert.equal(menu.hidden,true);
    trigger.click();doc.querySelector('.left-panel-scroll').dispatchEvent(new p.w.Event('scroll'));assert.equal(menu.hidden,true);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('target platform choices persist per account and stay pinned to normal and batch task payloads',async()=>{
  const p=await page({preview:false,admin:true});let saved;
  try{
    const doc=p.w.document,trigger=doc.getElementById('pfPlatformPickerTrigger'),menu=doc.getElementById('pfPlatformPickerDropdown');
    assert.ok(trigger);assert.equal(doc.getElementById('targetPlatform').value,'auto');
    assert.deepEqual([...menu.querySelectorAll('[role="option"] span:last-child')].map(node=>node.textContent),['智能匹配','1688','阿里国际站','淘宝','天猫','拼多多','京东','抖音','亚马逊','TEMU','eBay','SHEIN','Shopee','Lazada','TikTok','Ozon','速卖通','独立站','美客多','小红书','快手']);
    trigger.click();menu.querySelector('[data-value="amazon"]').click();assert.equal(doc.getElementById('pfPlatformPickerName').textContent,'亚马逊');assert.equal(menu.hidden,true);
    const source='保留原来的日文与商品外观';doc.getElementById('prompt').value=source;
    const task=p.w.buildQueueTask();assert.equal(task.payload.target_platform,'amazon');assert.equal(doc.getElementById('ratio').value,'3:4');assert.equal(doc.getElementById('prompt').value,source);
    trigger.click();menu.querySelector('[data-value="tiktok"]').click();assert.equal(task.payload.target_platform,'amazon');
    const submissions=[];p.w.pfApi=async(url,options={})=>{if(url==='/api/tasks'){submissions.push(options.body);return {id:'platform-test'};}return {task:{status:'completed',result_ids:['result'],model:'my-image-model'}};};
    p.w.fetchImageAsDataUrl=async()=> 'data:image/png;base64,AAAA';p.w.getBase64ImageDimensions=async()=>({width:768,height:1024});
    assert.equal((await p.w.postGenerateImage(task.payload,'','',{controllers:new Set()})).ok,true);assert.equal(submissions[0].targetPlatform,'amazon');
    p.w.processGenerationQueue=()=>{};p.run("currentMode='batch_image';batchReferenceImages=['data:image/png;base64,AAAA','data:image/png;base64,BBBB'];fixedReferenceImages=[];");
    p.w.enqueueBatchTasks();await tick();
    assert.deepEqual(Array.from(p.run('generationQueue.map(task=>task.payload.target_platform)')),['tiktok','tiktok']);
    saved=p.w.localStorage.getItem('pf_target_platform:test-admin');assert.equal(saved,'tiktok');
    p.w.pfSyncState({user:{id:'another-member',name:'Member',role:'member'}});assert.equal(doc.getElementById('targetPlatform').value,'auto');
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
  const restored=await page({preview:false,admin:true,platformPreference:saved});try{assert.equal(restored.w.document.getElementById('targetPlatform').value,'tiktok');}finally{restored.dom.window.close();}
});

uiTest('platform changes reach prompt optimization and invalidate a stale comparison without changing the source',async()=>{
  const p=await page({preview:false,admin:true,platformPreference:'not-a-real-platform'});
  try{
    const doc=p.w.document,trigger=doc.getElementById('pfPlatformPickerTrigger'),menu=doc.getElementById('pfPlatformPickerDropdown');
    assert.equal(doc.getElementById('targetPlatform').value,'auto');
    trigger.click();menu.querySelector('[data-value="independent"]').click();
    p.run("pfTeamState.textModel='text-model'");const input=doc.getElementById('prompt');input.value='只替换产品，不改变模特和日文';let sent;
    p.w.fetch=async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({prompt:'保留产品、模特及已有日文。'})};};
    doc.getElementById('pfPromptOptimizeBtn').click();await tick();assert.equal(sent.context.targetPlatform,'independent');assert.equal(sent.prompt,input.value);
    doc.getElementById('pfPlatformPicker')._setValue('amazon');doc.querySelector('[data-team-action="prompt-apply"]').click();
    assert.equal(input.value,'只替换产品，不改变模特和日文');assert.match(doc.getElementById('pfPromptStatus').textContent,/已修改|变化/);
    p.w.pfCloseTeam();trigger.focus();trigger.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
    assert.equal(menu.style.gridTemplateColumns,'repeat(5, minmax(0, 1fr))');
    doc.activeElement.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}));
    doc.activeElement.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));assert.equal(doc.activeElement.dataset.value,'pinduoduo');
    doc.activeElement.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert.equal(menu.hidden,true);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('sixteen language options persist per account and remain pinned to normal and batch tasks',async()=>{
  const p=await page({preview:false,admin:true,languagePreference:'invalid'});let saved;
  try{
    const doc=p.w.document,trigger=doc.getElementById('pfLanguagePickerTrigger'),menu=doc.getElementById('pfLanguagePickerDropdown');
    assert.equal(doc.getElementById('outputLanguage').value,'ja');assert.equal(doc.getElementById('pfLanguagePickerName').textContent,'日语');
    assert.deepEqual([...menu.querySelectorAll('[role="option"]>span:last-child')].map(node=>node.textContent),['简体中文','繁体中文','英语','日语','韩语','德语','法语','阿拉伯语','俄语','泰语','印尼语','越南语','马来语','西班牙语','葡萄牙语','巴西葡萄牙语']);
    assert.equal(menu.querySelectorAll('.pf-language-flag svg').length,16);
    trigger.click();assert.equal(menu.style.gridTemplateColumns,'repeat(4, minmax(0, 1fr))');menu.querySelector('[data-value="pt-BR"]').click();
    doc.getElementById('prompt').value='只换装，不加文字';const task=p.w.buildQueueTask();assert.equal(task.payload.output_language,'pt-BR');
    doc.getElementById('pfLanguagePicker')._setValue('en');assert.equal(task.payload.output_language,'pt-BR');
    const submissions=[];p.w.pfApi=async(url,options={})=>{if(url==='/api/tasks'){submissions.push(options.body);return {id:'language-test'};}return {task:{status:'completed',result_ids:['result'],model:'my-image-model'}};};
    p.w.fetchImageAsDataUrl=async()=> 'data:image/png;base64,AAAA';p.w.getBase64ImageDimensions=async()=>({width:768,height:1024});
    assert.equal((await p.w.postGenerateImage(task.payload,'','',{controllers:new Set()})).ok,true);assert.equal(submissions[0].outputLanguage,'pt-BR');
    p.w.processGenerationQueue=()=>{};p.run("currentMode='batch_image';batchReferenceImages=['data:image/png;base64,AAAA','data:image/png;base64,BBBB'];fixedReferenceImages=[];");p.w.enqueueBatchTasks();await tick();
    doc.getElementById('pfLanguagePicker')._setValue('ar');assert.deepEqual(Array.from(p.run('generationQueue.map(task=>task.payload.output_language)')),['en','en']);
    saved=p.w.localStorage.getItem('pf_output_language:test-admin');assert.equal(saved,'ar');
    p.w.pfSyncState({user:{id:'other-user',name:'Member',role:'member'}});assert.equal(doc.getElementById('outputLanguage').value,'ja');
    p.w.pfSyncState({user:{id:'test-admin',name:'Admin',role:'admin'}});assert.equal(doc.getElementById('outputLanguage').value,'ar');
    p.w.pfApi=async()=>({pagination:{total:1,page:1,pages:1},filters:{members:[],models:[]},tasks:[{id:'stored',status:'completed',prompt:'只换装',owner_name:'Admin',model:'my-image-model',size:'768x1024',target_platform:'independent',output_language:'pt-BR',result_ids:[]}]});
    await p.w.pfShowTasks();assert.match(doc.getElementById('pfTeamBody').textContent,/语言要求：巴西葡萄牙语/);assert.match(doc.getElementById('pfTeamBody').textContent,/目标平台：独立站/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
  const restored=await page({preview:false,admin:true,languagePreference:saved});try{assert.equal(restored.w.document.getElementById('outputLanguage').value,'ar');}finally{restored.dom.window.close();}
});

uiTest('language keyboard selection reaches optimization, prevents stale adoption and fits a narrow viewport',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,trigger=doc.getElementById('pfLanguagePickerTrigger'),menu=doc.getElementById('pfLanguagePickerDropdown');
    const key=(target,value)=>target.dispatchEvent(new p.w.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true}));
    trigger.focus();key(trigger,'ArrowDown');assert.equal(doc.activeElement.dataset.value,'ja');key(doc.activeElement,'ArrowDown');assert.equal(doc.activeElement.dataset.value,'ar');key(doc.activeElement,'Enter');assert.equal(doc.getElementById('outputLanguage').value,'ar');assert.equal(menu.hidden,true);
    p.run("pfTeamState.textModel='text-model'");const input=doc.getElementById('prompt');input.value='商品广告，增加一条真实卖点的短标题';let sent;
    p.w.fetch=async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({prompt:'保留商品外观，清晰展示商品与短标题。'})};};
    doc.getElementById('pfPromptOptimizeBtn').click();await tick();assert.equal(sent.context.outputLanguage,'ar');
    doc.getElementById('pfLanguagePicker')._setValue('ja');doc.querySelector('[data-team-action="prompt-apply"]').click();assert.equal(input.value,sent.prompt);assert.match(doc.getElementById('pfPromptStatus').textContent,/已修改|变化/);p.w.pfCloseTeam();
    Object.defineProperty(p.w,'innerWidth',{value:390,configurable:true});Object.defineProperty(p.w,'innerHeight',{value:640,configurable:true});
    trigger.getBoundingClientRect=()=>({left:220,right:380,top:580,bottom:616,width:160,height:36});trigger.click();
    assert.equal(menu.style.gridTemplateColumns,'repeat(2, minmax(0, 1fr))');assert.ok(parseFloat(menu.style.left)>=12);assert.ok(parseFloat(menu.style.left)+parseFloat(menu.style.width)<=378);assert.ok(parseFloat(menu.style.top)<580);
    key(menu,'Escape');assert.equal(doc.activeElement,trigger);assert.equal(menu.hidden,true);
    trigger.click();doc.getElementById('pfPlatformPickerTrigger').click();assert.equal(menu.hidden,true);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('AI writing analyzes uploaded images with empty text, previews editable results and supports adopt and undo',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,input=doc.getElementById('prompt'),button=doc.getElementById('pfPromptWriteBtn');
    assert.ok(button);assert.match(input.placeholder,/AI 帮写/);assert.equal(button.closest('.prompt-area'),input.closest('.prompt-area'));
    button.click();await tick();assert.match(doc.getElementById('pfPromptStatus').textContent,/先上传参考图片/);
    p.run("referenceImages=['data:image/png;base64,AAAA'];pfTeamState.textModel='vision-model'");p.w.pfReferenceId=async()=> 'uploaded-reference';let sent;
    p.w.fetch=async(url,options)=>{sent={url,...JSON.parse(options.body)};return {ok:true,json:async()=>({plan:samplePromptPlan(),prompt:'以参考图为准保留产品外观，完整展示产品，不增加文字。',referenceImagesAnalyzed:true,analyzedImageCount:1})};};
    button.click();await tick();assert.equal(sent.url,'/api/prompt-write');assert.equal(sent.prompt,'');assert.deepEqual(sent.references,[{id:'uploaded-reference',role:'reference'}]);assert.equal(sent.context.outputLanguage,'ja');
    assert.equal(input.value,'');assert.match(doc.getElementById('pfTeamTitle').textContent,/AI 帮写/);assert.equal(doc.querySelectorAll('.pf-prompt-refstrip img').length,1);
    const edited='以参考图为准，只将背景换成米白色，不改变产品，不加文字。';doc.getElementById('pfOptimizedPrompt').value=edited;doc.querySelector('[data-team-action="prompt-apply"]').click();assert.equal(input.value,edited);
    doc.getElementById('pfPromptUndoBtn').click();assert.equal(input.value,'');assert.equal(button.disabled,false);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('batch AI writing separates product references from the first model and discloses sampling without touching the queue',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;p.run("currentMode='batch_image';pfTeamState.textModel='vision-model';fixedReferenceImages=Array.from({length:15},(_,i)=>'data:image/png;base64,product'+i);batchReferenceImages=['data:image/png;base64,target-first','data:image/png;base64,target-second'];");
    const resolved=[];p.w.pfReferenceId=async source=>{resolved.push(source);return 'image-'+resolved.length;};let sent;
    p.w.fetch=async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({plan:samplePromptPlan(),prompt:'以固定产品图为商品依据，逐张替换模特身上的同类服装，保留各模特身份和场景。',referenceImagesAnalyzed:true})};};
    doc.getElementById('pfPromptWriteBtn').click();await tick();assert.equal(sent.references.length,12);assert.equal(sent.references.filter(ref=>ref.role==='product').length,11);assert.equal(sent.references.at(-1).role,'target');
    assert.equal(resolved.at(-1),'data:image/png;base64,target-first');assert.ok(!resolved.includes('data:image/png;base64,target-second'));
    assert.equal(sent.context.fixedReferenceCount,15);assert.equal(sent.context.batchImageCount,2);assert.match(doc.getElementById('pfTeamBody').textContent,/仅分析前 11 张/);assert.match(doc.getElementById('pfTeamBody').textContent,/仍使用全部/);
    assert.equal(p.run('fixedReferenceImages.length'),15);assert.equal(p.run('batchReferenceImages.length'),2);assert.equal(p.run('generationQueue.length'),0);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('AI writing discards stale images even when the image count is unchanged and preserves later edits',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,first']");p.w.pfReferenceId=async()=> 'image';let resolve;
    p.w.fetch=async()=>new Promise(r=>{resolve=r;});const pending=p.w.pfWritePrompt();await tick();assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,true);
    p.run("referenceImages=['data:image/png;base64,replaced']");resolve({ok:true,json:async()=>({prompt:'基于旧图的提示词',referenceImagesAnalyzed:true})});await pending;
    assert.equal(doc.getElementById('pfOptimizedPrompt'),null);assert.match(doc.getElementById('pfPromptStatus').textContent,/参考图片.*已修改/);
    p.w.fetch=async()=>({ok:true,json:async()=>({plan:samplePromptPlan(),prompt:'基于新图的提示词',referenceImagesAnalyzed:true})});await p.w.pfWritePrompt();assert.ok(doc.getElementById('pfOptimizedPrompt'));
    p.run("referenceImages=['data:image/png;base64,third']");doc.querySelector('[data-team-action="prompt-apply"]').click();assert.equal(doc.getElementById('prompt').value,'');assert.match(doc.getElementById('pfPromptStatus').textContent,/参考图片.*已修改/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('AI writing errors, cancellation during upload and late responses never replace the source',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,input=doc.getElementById('prompt');input.value='只更换背景';p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,first']");
    p.w.pfReferenceId=async()=>new Promise(()=>{});let pending=p.w.pfWritePrompt();await tick();doc.getElementById('pfPromptCancelBtn').click();await pending;
    assert.match(doc.getElementById('pfPromptStatus').textContent,/停止等待/);assert.equal(doc.getElementById('pfPromptWriteBtn').disabled,false);
    p.w.pfReferenceId=async()=> 'image';p.w.fetch=async()=>({ok:false,status:502,json:async()=>({error:'AI 帮写失败：当前模型不支持图片理解'})});await p.w.pfWritePrompt();assert.match(doc.getElementById('pfPromptStatus').textContent,/不支持图片理解/);assert.equal(input.value,'只更换背景');
    let resolve;p.w.fetch=async()=>new Promise(r=>{resolve=r;});pending=p.w.pfWritePrompt();await tick();doc.getElementById('pfPromptCancelBtn').click();
    resolve({ok:true,json:async()=>({prompt:'取消后的迟到结果',referenceImagesAnalyzed:true})});await pending;
    assert.equal(doc.getElementById('pfOptimizedPrompt'),null);assert.equal(input.value,'只更换背景');assert.equal(doc.getElementById('pfPromptWriteBtn').disabled,false);assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,false);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('editable planning updates the final prompt without another AI call and can be reopened after adoption',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,input=doc.getElementById('prompt');p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");p.w.pfReferenceId=async()=> 'cup';
    const calls=[];p.w.fetch=async(url,options)=>{
      const body=JSON.parse(options.body);calls.push({url,body});const result=url==='/api/prompt-write'?{...compilePromptPlan(samplePromptPlan(),body.prompt,body.context),referenceImagesAnalyzed:true}:compilePromptPlan(body.plan,body.prompt,body.context);
      return {ok:true,json:async()=>result};
    };
    await p.w.pfWritePrompt();assert.equal(calls[0].body.format,'plan');assert.equal(doc.querySelectorAll('.pf-plan-section').length,3);assert.ok(doc.getElementById('pfPromptPlanForm'));assert.ok(doc.querySelector('.pf-plan-modal'));
    const background=doc.getElementById('pfPlan_design_background'),apply=doc.querySelector('[data-team-action="prompt-apply"]');background.value='  暖白背景，保留商品红色  ';background.dispatchEvent(new p.w.Event('input',{bubbles:true}));
    assert.equal(apply.disabled,true);p.w.pfUseOptimizedPrompt();assert.equal(input.value,'');assert.match(doc.getElementById('pfPlanStatus').textContent,/先更新/);
    await p.w.pfCompilePromptPlan();assert.equal(calls.length,2);assert.equal(calls[1].url,'/api/prompt-plan/compile');assert.match(doc.getElementById('pfOptimizedPrompt').value,/暖白背景，保留商品红色/);assert.equal(background.value,'暖白背景，保留商品红色');assert.equal(apply.disabled,false);
    apply.click();assert.match(input.value,/暖白背景/);assert.equal(doc.getElementById('pfPromptPlanViewBtn').hidden,false);
    doc.getElementById('pfPromptPlanViewBtn').click();assert.equal(doc.getElementById('pfPlan_design_background').value,'暖白背景，保留商品红色');assert.match(doc.getElementById('pfOptimizedPrompt').value,/暖白背景/);assert.equal(calls.length,2);
    p.w.pfCloseTeam();doc.getElementById('pfPromptUndoBtn').click();assert.equal(input.value,'');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('replanning uses the original user brief rather than nesting the previously compiled plan as new instructions',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");p.w.pfReferenceId=async()=> 'cup';
    const briefs=[];p.w.fetch=async(_url,options)=>{const body=JSON.parse(options.body);briefs.push(body.prompt);return {ok:true,json:async()=>({...compilePromptPlan(samplePromptPlan(),body.prompt,body.context),referenceImagesAnalyzed:true})};};
    doc.getElementById('prompt').value='保持商品颜色，做营销主图';await p.w.pfWritePrompt();p.w.pfUseOptimizedPrompt();await p.w.pfWritePrompt();
    assert.deepEqual(briefs,['保持商品颜色，做营销主图','保持商品颜色，做营销主图']);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('creative goals default to marketing, persist per account and reject stale plans after a goal change',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,select=doc.getElementById('pfCreativeGoal');assert.equal(select.value,'marketing');assert.equal(select.options.length,9);
    assert.equal(p.w.pfPromptContext().creativeGoal,'marketing');
    select.value='retouch';select.dispatchEvent(new p.w.Event('change'));assert.equal(p.w.localStorage.getItem('pf_creative_goal:test-admin'),'retouch');assert.match(doc.getElementById('pfCreativeGoalHelp').textContent,/保留商品细节/);
    p.w.pfSyncState({user:{id:'other-account',name:'其他成员',role:'member'}});assert.equal(select.value,'marketing');
    p.w.pfSyncState({user:{id:'test-admin',name:'测试管理员',role:'admin'}});assert.equal(select.value,'retouch');
    p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");p.w.pfReferenceId=async()=> 'cup';
    p.w.fetch=async(_url,options)=>{const body=JSON.parse(options.body);return {ok:true,json:async()=>({...compilePromptPlan(samplePromptPlan(),body.prompt,body.context),referenceImagesAnalyzed:true})};};
    await p.w.pfWritePrompt();assert.match(doc.querySelector('.pf-plan-context').textContent,/商品精修图/);
    select.value='marketing';select.dispatchEvent(new p.w.Event('change'));p.w.pfUseOptimizedPrompt();assert.equal(doc.getElementById('prompt').value,'');assert.match(doc.getElementById('pfPromptStatus').textContent,/设置已修改/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
  const saved=await page({preview:false,admin:true,goalPreference:'tryon'});try{assert.equal(saved.w.pfCurrentCreativeGoal(),'tryon');}finally{saved.dom.window.close();}
  const invalid=await page({preview:false,admin:true,goalPreference:'invalid'});try{assert.equal(invalid.w.pfCurrentCreativeGoal(),'marketing');}finally{invalid.dom.window.close();}
});

uiTest('hook analysis stays editable and adopted Thai and exact size are pinned in queued requests',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,select=doc.getElementById('pfCreativeGoal');select.value='hook';select.dispatchEvent(new p.w.Event('change'));
    p.run("pfTeamState.textModel='vision-model';currentMode='i2i';referenceImages=['data:image/png;base64,cream']");p.w.pfReferenceId=async()=> 'cream';doc.getElementById('prompt').value=hookExample;
    const calls=[];p.w.fetch=async(url,options={})=>{const body=options.body?JSON.parse(options.body):undefined;calls.push({url,body});let data;
      if(url==='/api/prompt-write')data={...compilePromptPlan(hookFixture(),body.prompt,body.context),referenceImagesAnalyzed:true};
      else if(url==='/api/prompt-plan/compile')data={...compilePromptPlan(body.plan,body.prompt,body.context),usesAI:false};
      else if(url==='/api/tasks')data={id:'hook-task'};
      else if(url==='/api/tasks/hook-task')data={task:{model:'my-image-model',status:'completed',result_ids:['hook-image']}};
      else throw new Error('Unexpected '+url);
      return {ok:true,json:async()=>data};
    };
    assert.match(doc.getElementById('pfPromptOptimizeBtn').textContent,/噱头图优化/);doc.getElementById('pfPromptOptimizeBtn').click();await tick();assert.equal(calls[0].url,'/api/prompt-write');
    assert.equal(doc.getElementById('pfPlan_hook_language').value,'th');assert.equal(doc.getElementById('pfPlan_hook_requestedSize').value,'750x1000');assert.equal(p.w.pfPlanDirty(),false);
    assert.match(doc.querySelector('.pf-plan-context').textContent,/泰语/);assert.match(doc.querySelector('.pf-plan-context').textContent,/750x1000/);
    const hook=doc.getElementById('pfPlan_hook_mainHook');hook.value='一个更清楚的使用场景噱头';hook.dispatchEvent(new p.w.Event('input',{bubbles:true}));assert.equal(p.w.pfPlanDirty(),true);
    await p.w.pfCompilePromptPlan();assert.equal(calls.filter(c=>c.url==='/api/prompt-write').length,1);assert.match(doc.getElementById('pfOptimizedPrompt').value,/一个更清楚的使用场景噱头/);
    p.w.pfUseOptimizedPrompt();assert.match(doc.getElementById('pfHookSettings').textContent,/泰语.*750x1000/);
    assert.equal(p.w.pfCurrentOutputLanguage(),'ja');const task=p.w.buildQueueTask();assert.equal(task.payload.output_language,'th');assert.equal(task.payload.finalSize,'750x1000');assert.equal(task.payload.width,750);assert.equal(task.payload.height,1000);
    p.w.fetchImageAsDataUrl=async()=> 'data:image/png;base64,ok';p.w.getBase64ImageDimensions=async()=>({width:1086,height:1448});await p.w.pfGenerateImage(task.payload);
    const sent=calls.find(c=>c.url==='/api/tasks').body;assert.equal(sent.outputLanguage,'th');assert.equal(sent.size,'750x1000');assert.deepEqual(sent.referenceIds,['cream']);
    p.w.pfShowPromptPlan();assert.equal(doc.getElementById('pfPlan_hook_mainHook').value,'一个更清楚的使用场景噱头');p.w.pfCloseTeam();
    doc.getElementById('prompt').value+='\n手动修改';doc.getElementById('prompt').dispatchEvent(new p.w.Event('input',{bubbles:true}));assert.equal(p.w.buildQueueTask().payload.output_language,'ja');assert.match(doc.getElementById('pfHookSettings').textContent,/已过期/);
    p.w.pfSyncState({user:{id:'other-user',name:'Other',role:'member'}});assert.equal(p.w.pfHookAdoption,null);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('creative suboptions persist per account, follow the selected goal and reject missing source data before uploading',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,goal=doc.getElementById('pfCreativeGoal');
    const choose=(key,value)=>{const el=doc.getElementById('pfGoal_'+key);el.value=value;el.dispatchEvent(new p.w.Event('change',{bubbles:true}));};
    const setGoal=value=>{goal.value=value;goal.dispatchEvent(new p.w.Event('change'));};
    setGoal('tryon');choose('pose','walk');choose('scene','park');choose('modelType','female');
    assert.equal(p.w.pfPromptContext().goalOptions.pose,'walk');assert.equal(p.w.pfPromptContext().goalOptions.scene,'park');
    p.w.pfSyncState({user:{id:'other-account',name:'Other',role:'member'}});setGoal('tryon');assert.equal(doc.getElementById('pfGoal_pose').value,'auto');
    p.w.pfSyncState({user:{id:'test-admin',name:'Admin',role:'admin'}});assert.equal(doc.getElementById('pfGoal_pose').value,'walk');
    p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");let uploads=0,requests=0;p.w.pfReferenceId=async()=>{uploads++;return 'cup';};p.w.fetch=async()=>{requests++;throw new Error('must validate first');};
    for(const value of ['size','colors']){setGoal(value);await p.w.pfWritePrompt();assert.equal(uploads,0);assert.equal(requests,0);assert.equal(doc.getElementById('pfPromptStatus').dataset.tone,'warning');}
    setGoal('marketing');choose('marketingStyle','promotion');await p.w.pfWritePrompt();assert.equal(uploads,0);assert.match(doc.getElementById('pfPromptStatus').textContent,/价格或优惠/);
    setGoal('suite');p.run("currentMode='batch_image';fixedReferenceImages=['product'];batchReferenceImages=['model']");await p.w.pfWritePrompt();assert.equal(uploads,0);assert.match(doc.getElementById('pfPromptStatus').textContent,/批量换装/);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('suite editing compiles each shot without AI, adopts separately and submits all tasks once across a lost acknowledgement',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,goal=doc.getElementById('pfCreativeGoal');goal.value='suite';goal.dispatchEvent(new p.w.Event('change'));
    const count=doc.getElementById('pfGoal_suiteCount');count.value='3';count.dispatchEvent(new p.w.Event('change',{bubbles:true}));
    p.run("pfTeamState.textModel='vision-model';currentMode='i2i';referenceImages=['data:image/png;base64,red','data:image/png;base64,white','data:image/png;base64,black'];processGenerationQueue=function(){};");
    p.w.pfReferenceId=async source=>'ref-'+source.split(',')[1];const calls=[];let lost=true,ai=0;
    p.w.fetch=async(url,options={})=>{
      const body=options.body?JSON.parse(options.body):undefined;calls.push({url,body});let data;
      if(url==='/api/prompt-write'){ai++;data={...compilePromptPlan(suiteFixture(),body.prompt,body.context),referenceImagesAnalyzed:true};}
      else if(url==='/api/prompt-plan/compile')data={...compilePromptPlan(body.plan,body.prompt,body.context),usesAI:false};
      else if(url==='/api/tasks/suite'){if(lost){lost=false;throw new Error('ack lost');}data={tasks:body.prompts.map((item,index)=>({id:'server-'+index,name:item.name})),count:3,alreadySubmitted:true};}
      else if(url.startsWith('/api/tasks/'))data=options.method==='POST'?{ok:true}:{task:{status:'completed',model:'my-image-model',result_ids:['result-1']}};
      else throw new Error('Unexpected request '+url);
      return {ok:true,json:async()=>data};
    };
    await p.w.pfWritePrompt();assert.equal(ai,1);assert.equal(doc.querySelectorAll('[data-suite-prompt]').length,3);assert.match(doc.getElementById('pfTeamTitle').textContent,/套图/);
    const bg=doc.getElementById('pfPlan_design_background');bg.value='改为暖白背景';bg.dispatchEvent(new p.w.Event('input',{bubbles:true}));
    p.w.pfUseOptimizedPrompt();assert.equal(doc.getElementById('prompt').value,'');assert.match(doc.getElementById('pfPlanStatus').textContent,/先更新/);
    await p.w.pfCompilePromptPlan();assert.equal(ai,1);for(const el of doc.querySelectorAll('[data-suite-prompt]'))assert.match(el.value,/改为暖白背景/);
    doc.getElementById('pfSuitePrompt_1').value+='\n保留杯耳细节。';doc.getElementById('pfSuitePrompt_1').dispatchEvent(new p.w.Event('input',{bubbles:true}));
    p.w.pfUseOptimizedPrompt();assert.match(doc.getElementById('prompt').value,/3 张/);assert.ok(p.w.pfSuiteMatches(p.w.pfSuiteReady));
    await p.w.pfGenerateSuite();assert.match(doc.getElementById('pfPromptStatus').textContent,/结果待确认/);assert.equal(p.run('generationQueue.length'),0);
    await p.w.pfGenerateSuite();const submits=calls.filter(call=>call.url==='/api/tasks/suite');assert.equal(submits.length,2);assert.deepEqual(submits[0].body,submits[1].body);
    assert.equal(submits[0].body.prompts.length,3);assert.equal(new Set(submits[0].body.prompts.map(item=>item.prompt)).size,3);assert.equal(submits[0].body.model,'my-image-model');assert.equal(submits[0].body.outputLanguage,'ja');assert.equal(submits[0].body.referenceIds.length,3);
    assert.equal(p.run('generationQueue.length'),3);assert.equal(p.run('generationQueue.every(task=>task.count===1&&task.pfSuiteRemote&&task.payload.pfServerTaskId)'),true);
    await p.w.pfGenerateSuite();assert.equal(calls.filter(call=>call.url==='/api/tasks/suite').length,2);
    p.w.fetchImageAsDataUrl=async()=> 'data:image/png;base64,result';p.w.getBase64ImageDimensions=async()=>({width:1024,height:1365});
    const result=await p.w.pfGenerateImage(p.run('generationQueue[0].payload'));assert.equal(result.ok,true);assert.equal(calls.some(call=>call.url==='/api/tasks'&&call.body),false);
    p.w.removeQueueTask(p.run('generationQueue[0].id'));assert.equal(p.run('generationQueue.length'),3);
    p.w.cancelQueue();await tick();assert.equal(calls.filter(call=>/\/cancel$/.test(call.url)).length,3);assert.equal(p.run("generationQueue.every(task=>task.status==='cancelled'&&!task.cancellationWarning.includes('安全取消'))"),true);
    const before=calls.length;p.w.retryQueueTask(p.run('generationQueue[0].id'));await tick();assert.equal(calls.length,before);
    p.w.pfShowPromptPlan();p.w.pfUseOptimizedPrompt();await p.w.pfGenerateSuite();assert.equal(calls.filter(call=>call.url==='/api/tasks/suite').length,2);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('suite compilation preserves later edits and changed suboptions invalidate the adopted suite',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,goal=doc.getElementById('pfCreativeGoal');goal.value='suite';goal.dispatchEvent(new p.w.Event('change'));doc.getElementById('pfGoal_suiteCount').value='3';doc.getElementById('pfGoal_suiteCount').dispatchEvent(new p.w.Event('change',{bubbles:true}));
    p.run("pfTeamState.textModel='vision-model';referenceImages=['one','two']");p.w.pfReferenceId=async source=>source;let finish;
    p.w.fetch=async(url,options)=>{const body=JSON.parse(options.body);if(url==='/api/prompt-write')return {ok:true,json:async()=>({...compilePromptPlan(suiteFixture(),body.prompt,body.context),referenceImagesAnalyzed:true})};return new Promise(resolve=>finish=()=>resolve({ok:true,json:async()=>({...compilePromptPlan(body.plan,body.prompt,body.context),usesAI:false})}));};
    await p.w.pfWritePrompt();const request=p.w.pfCompilePromptPlan();doc.getElementById('pfSuitePrompt_0').value='保留我后改的提示词';finish();await request;assert.equal(doc.getElementById('pfSuitePrompt_0').value,'保留我后改的提示词');assert.match(doc.getElementById('pfPlanStatus').textContent,/没有覆盖/);
    p.w.pfUseOptimizedPrompt();assert.equal(p.w.pfSuiteMatches(p.w.pfSuiteReady),true);doc.getElementById('pfGoal_suiteCount').value='4';doc.getElementById('pfGoal_suiteCount').dispatchEvent(new p.w.Event('change',{bubbles:true}));
    let submissions=0;p.w.fetch=async()=>{submissions++;throw new Error('must not submit stale suite');};await p.w.pfGenerateSuite();assert.equal(submissions,0);assert.match(doc.getElementById('pfPromptStatus').textContent,/重新规划/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('replanning preserves manual prompt edits and retains the original brief when a retry follows an upstream failure',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,input=doc.getElementById('prompt');p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");p.w.pfReferenceId=async()=> 'cup';
    const briefs=[];let fail=false;p.w.fetch=async(_url,options)=>{const body=JSON.parse(options.body);briefs.push(body.prompt);return fail?{ok:false,status:502,json:async()=>({error:'上游暂时不可用'})}:{ok:true,json:async()=>({...compilePromptPlan(samplePromptPlan(),body.prompt,body.context),referenceImagesAnalyzed:true})};};
    input.value='原始营销要求';await p.w.pfWritePrompt();p.w.pfUseOptimizedPrompt();p.w.pfCloseTeam();
    fail=true;await p.w.pfWritePrompt();fail=false;await p.w.pfWritePrompt();assert.deepEqual(briefs,['原始营销要求','原始营销要求','原始营销要求']);
    doc.getElementById('pfOptimizedPrompt').value='手动修改的最终提示词';doc.getElementById('pfOptimizedPrompt').dispatchEvent(new p.w.Event('input',{bubbles:true}));p.w.pfUseOptimizedPrompt();await p.w.pfWritePrompt();assert.equal(briefs.at(-1),'手动修改的最终提示词');
    p.w.pfUseOptimizedPrompt();input.value='输入框里的新修改';await p.w.pfWritePrompt();assert.equal(briefs.at(-1),'输入框里的新修改');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('plan validation failures and edits during compilation keep the previous prompt and block inconsistent adoption',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");p.w.pfReferenceId=async()=> 'cup';
    p.w.fetch=async()=>({ok:true,json:async()=>({...compilePromptPlan(samplePromptPlan()),referenceImagesAnalyzed:true})});await p.w.pfWritePrompt();
    const before=doc.getElementById('pfOptimizedPrompt').value,share=doc.getElementById('pfPlan_shot_textShare');share.value='70';share.dispatchEvent(new p.w.Event('input',{bubbles:true}));
    p.w.fetch=async()=>({ok:false,status:400,json:async()=>({error:'文案画面占比须在 0–60 之间'})});await p.w.pfCompilePromptPlan();assert.equal(doc.getElementById('pfOptimizedPrompt').value,before);assert.match(doc.getElementById('pfPlanStatus').textContent,/0–60/);assert.equal(doc.querySelector('[data-team-action="prompt-apply"]').disabled,true);
    share.value='0';share.dispatchEvent(new p.w.Event('input',{bubbles:true}));const background=doc.getElementById('pfPlan_design_background');background.value='更换成浅蓝背景';background.dispatchEvent(new p.w.Event('input',{bubbles:true}));
    let resolve;p.w.fetch=async()=>new Promise(r=>{resolve=r;});const pending=p.w.pfCompilePromptPlan();assert.equal(doc.getElementById('pfPromptPlanForm').disabled,true);
    doc.getElementById('pfOptimizedPrompt').value='用户随后手动编辑的提示词';resolve({ok:true,json:async()=>compilePromptPlan({...samplePromptPlan(),design:{...samplePromptPlan().design,background:'更换成浅蓝背景'}})});await pending;
    assert.equal(doc.getElementById('pfOptimizedPrompt').value,'用户随后手动编辑的提示词');assert.match(doc.getElementById('pfPlanStatus').textContent,/未覆盖/);assert.equal(doc.querySelector('[data-team-action="prompt-apply"]').disabled,true);assert.equal(doc.getElementById('pfPromptPlanForm').disabled,false);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('planning renders untrusted fields as text and stale reference changes prevent adoption and reopening',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;p.run("pfTeamState.textModel='vision-model';referenceImages=['data:image/png;base64,cup']");p.w.pfReferenceId=async()=> 'cup';
    const plan=samplePromptPlan();plan.product.anchors='</textarea><img src=x onerror="alert(1)">';
    p.w.fetch=async()=>({ok:true,json:async()=>({...compilePromptPlan(plan),referenceImagesAnalyzed:true})});await p.w.pfWritePrompt();
    assert.equal(doc.querySelectorAll('#pfPromptPlanForm img').length,0);assert.equal(doc.getElementById('pfPlan_product_anchors').value,plan.product.anchors);
    p.run("referenceImages=['data:image/png;base64,replaced']");p.w.pfUseOptimizedPrompt();assert.equal(doc.getElementById('prompt').value,'');p.w.pfCloseTeam();p.w.pfShowPromptPlan();assert.match(doc.getElementById('pfPromptStatus').textContent,/重新点击 AI 帮写/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('the actual optimize button opens the comparison after a successful API response',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    p.run("pfTeamState.textModel='text-model'");const doc=p.w.document;doc.getElementById('prompt').value='保留商品，纯白背景';
    p.w.fetch=async()=>({ok:true,json:async()=>({prompt:'以参考图为准保留商品外观，背景为纯白。'})});
    doc.getElementById('pfPromptOptimizeBtn').click();await tick();
    assert.equal(doc.getElementById('pfOptimizedPrompt')?.value,'以参考图为准保留商品外观，背景为纯白。');
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('failed optimization remains visible below the button after a real click',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    p.run("pfTeamState.textModel='text-model'");const doc=p.w.document;doc.getElementById('prompt').value='原始商品需求';
    p.w.fetch=async()=>({ok:false,status:502,json:async()=>({error:'提示词优化失败：文字接口繁忙或额度已用尽（HTTP 429），请稍后重试'})});
    doc.getElementById('pfPromptOptimizeBtn').click();await tick();
    const status=doc.getElementById('pfPromptStatus');
    assert.ok(status,'the error needs a persistent place beside the optimize control');
    assert.equal(status.hidden,false);assert.match(status.textContent,/429/);assert.equal(status.dataset.tone,'error');
    assert.equal(doc.getElementById('prompt').value,'原始商品需求');assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,false);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('a pending optimize click shows persistent progress and can stop waiting without losing the source',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    p.run("pfTeamState.textModel='text-model'");const doc=p.w.document;doc.getElementById('prompt').value='原始需求';
    p.w.fetch=async(url,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true}));
    doc.getElementById('pfPromptOptimizeBtn').click();await tick();
    assert.match(doc.getElementById('pfPromptStatus')?.textContent||'',/正在/);
    const cancel=doc.getElementById('pfPromptCancelBtn');assert.ok(cancel);assert.equal(cancel.hidden,false);cancel.click();await tick();
    assert.match(doc.getElementById('pfPromptStatus').textContent,/停止等待/);assert.equal(cancel.hidden,true);
    assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,false);assert.equal(doc.getElementById('prompt').value,'原始需求');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('optimizer timeout releases the button and preserves the source instead of waiting forever',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    p.run("pfTeamState.textModel='text-model';pfTeamState.textTimeout=90");const doc=p.w.document;doc.getElementById('prompt').value='原始需求';
    const realTimer=p.w.setTimeout.bind(p.w);let expire;
    p.w.setTimeout=(fn,ms)=>{if(ms===105000){expire=fn;return realTimer(()=>{},ms);}return realTimer(fn,ms);};
    p.w.fetch=async(url,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Timed out','AbortError')),{once:true}));
    doc.getElementById('pfPromptOptimizeBtn').click();assert.ok(expire);expire();await tick();
    assert.match(doc.getElementById('pfPromptStatus').textContent,/超时/);assert.equal(doc.getElementById('pfPromptStatus').dataset.tone,'error');
    assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,false);assert.equal(doc.getElementById('prompt').value,'原始需求');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('prompt optimization previews safely, adopts explicitly and can undo without overwriting later edits',async()=>{
  const p=await page({preview:false,admin:true,defaultModel:'gemini-3.1-flash-image'});
  try{
    const doc=p.w.document,source='保留商品原样，背景纯白。',result='以参考图为准保留商品，仅将背景改为纯白。';let payload;
    p.run("pfTeamState.textModel='text-model';currentMode='i2i';referenceImages=['data:image/png;base64,AAAA'];currentResolution='2K'");
    doc.getElementById('ratio').value='4:5';doc.getElementById('prompt').value=source;
    p.w.fetch=async(url,options)=>{payload=JSON.parse(options.body);return {ok:true,json:async()=>({prompt:result})};};
    await p.w.pfOptimizePrompt();
    assert.equal(doc.getElementById('prompt').value,source);assert.equal(doc.getElementById('pfOptimizedPrompt').value,result);
    assert.deepEqual(payload.context,{imageModel:'gemini-3.1-flash-image',mode:'i2i',referenceCount:1,aspectRatio:'4:5',resolution:'2K',outputLanguage:'ja',creativeGoal:'marketing',goalOptions:{marketingStyle:'cod'}});
    doc.querySelector('[data-team-action="prompt-apply"]').click();
    assert.equal(doc.getElementById('prompt').value,result);assert.equal(doc.getElementById('pfPromptUndoBtn').hidden,false);
    doc.getElementById('prompt').value='我后来改的文字';doc.getElementById('prompt').dispatchEvent(new p.w.Event('input',{bubbles:true}));
    assert.equal(doc.getElementById('pfPromptUndoBtn').disabled,true);p.w.pfUndoPrompt();assert.equal(doc.getElementById('prompt').value,'我后来改的文字');
    doc.getElementById('prompt').value=result;doc.getElementById('prompt').dispatchEvent(new p.w.Event('input',{bubbles:true}));doc.getElementById('pfPromptUndoBtn').click();
    assert.equal(doc.getElementById('prompt').value,source);assert.equal(doc.getElementById('pfPromptUndoBtn').hidden,true);
    const unsafe='</textarea><img src=x onerror="alert(1)">';doc.getElementById('prompt').value=unsafe;
    p.w.fetch=async()=>({ok:true,json:async()=>({prompt:unsafe})});await p.w.pfOptimizePrompt();
    assert.equal(doc.getElementById('pfOptimizedPrompt').value,unsafe);assert.equal(doc.getElementById('pfTeamBody').querySelector('img'),null);
    doc.querySelector('#pfTeamBody [data-team-action="close"]').click();assert.equal(doc.getElementById('prompt').value,unsafe);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('prompt results do not overwrite changed source or model settings during and after optimization',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,input=doc.getElementById('prompt');p.run("pfTeamState.textModel='text-model'");
    for(const change of [()=>{input.value='新原文';},()=>{doc.getElementById('ratio').value='16:9';}]){
      input.value='商品白底主图';doc.getElementById('ratio').value='auto';let resolve;
      p.w.fetch=()=>new Promise(r=>{resolve=r;});
      const pending=p.w.pfOptimizePrompt();assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,true);change();
      resolve({ok:true,json:async()=>({prompt:'保留商品，纯白背景。'})});await pending;
      assert.equal(doc.getElementById('pfOptimizedPrompt'),null);assert.notEqual(input.value,'保留商品，纯白背景。');assert.equal(doc.getElementById('pfPromptOptimizeBtn').disabled,false);
    }
    input.value='原文';doc.getElementById('ratio').value='auto';p.w.fetch=async()=>({ok:true,json:async()=>({prompt:'优化文'})});await p.w.pfOptimizePrompt();
    input.value='新的原文';doc.querySelector('[data-team-action="prompt-apply"]').click();assert.equal(input.value,'新的原文');
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('original layout IDs and CSS are preserved; inline event scripts are removed',()=>{
  const oldIds=[...original.matchAll(/\bid="([^"\s]+)"/g)].map(m=>m[1]);
  for(const id of oldIds)assert.ok(html.includes('id="'+id+'"'),id);
  assert.equal(readFileSync(new URL('../public/pixelforge.css',import.meta.url),'utf8'),original.match(/<style>([\s\S]*?)<\/style>/)[1]);
  assert.doesNotMatch(html,/\son(?:click|change|input|dblclick)\s*=/);
  assert.doesNotMatch(readFileSync(new URL('../public/pixelforge.js',import.meta.url),'utf8'),/47\.116\.107\.120/);
});

uiTest('original page initializes; modes, presets and custom model controls still work',async()=>{
  const p=await page();try{
    assert.deepEqual(p.errors,[]);
    let pickerOpened=false;p.w.document.getElementById('imageInput').addEventListener('click',()=>pickerOpened=true);
    p.w.document.querySelector('[data-pf-click="switchToI2I()"] ').click();assert.equal(pickerOpened,true);
    p.run("referenceImages=['data:image/png;base64,AAAA']");p.w.document.querySelector('[data-pf-click="switchToI2I()"] ').click();assert.equal(p.run('currentMode'),'i2i');
    p.w.document.querySelector('[data-pf-click="switchToBatch()"] ').click();assert.equal(p.run('currentMode'),'batch_image');
    p.run('referenceImages=[]');p.w.document.querySelector('[data-pf-click="switchToT2I()"] ').click();assert.equal(p.run('currentMode'),'t2i');
    assert.equal(p.w.document.getElementById('mainModelSelect').value,'team-image');
    p.w.document.querySelector('[data-pf-click="openPfPresetLibrary()"] ').click();await tick();
    const category=p.w.document.querySelector('.pf-preset-category');assert.ok(category);category.click();await tick();
    assert.deepEqual(p.errors,[]);assert.ok(p.requests.every(r=>r.url==='/api/bootstrap'));
  }finally{p.dom.window.close();}
});

uiTest('login is required on home; original settings modal uses server configuration without revealing key',async()=>{
  const unauth=await page({preview:false});try{assert.equal(unauth.w.document.getElementById('pfTeamModal').dataset.locked,'1');assert.ok(unauth.w.document.getElementById('pfAuthForm'));assert.deepEqual(unauth.errors,[]);}finally{unauth.dom.window.close();}
  const p=await page({preview:false,admin:true});try{
    await p.w.pfOpenSettings();assert.equal(p.w.document.getElementById('baseUrlInput').value,'https://example.test/v1');assert.equal(p.w.document.getElementById('pfImageModel').value,'my-image-model');assert.equal(p.w.document.getElementById('apiKeyInput').value,'');assert.equal(p.w.localStorage.getItem('pf_api_key'),null);assert.ok(p.w.document.getElementById('settingsModal').classList.contains('show'));assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('new history keeps media pointers only, reads legacy images and disables automatic folder copies',async()=>{
  const p=await page();try{
    let writes=0,deletes=0;p.w.putHistoryImage=async()=>{writes++;return true;};p.w.delHistoryImage=async()=>{deletes++;};
    assert.equal(await p.w.saveToHistory({imageData:'data:image/png;base64,AAAA',sourceUrl:'data:image/png;base64,AAAA'}),'');assert.equal(p.w.localStorage.getItem('pf_history'),null);
    const id=await p.w.saveToHistory({imageData:'data:image/png;base64,AAAA',sourceUrl:'http://127.0.0.1:4187/media/test-result',prompt:'saved',references:['data:image/png;base64,BBBB']});
    const saved=p.w.localStorage.getItem('pf_history');assert.ok(saved.includes('saved'));assert.ok(!saved.includes('data:image'));p.w.clearLegacyHeavyCacheForLightMode();assert.equal(p.w.localStorage.getItem('pf_history'),saved);
    assert.equal(writes,0);assert.equal(deletes,0);assert.equal(await p.w.getHistoryImage(id),'/media/test-result');
    await p.w.initHistoryImageDB();await new Promise(resolve=>{const tx=p.w.historyImageDB.transaction('images','readwrite');tx.objectStore('images').put('legacy-pixels','old-result');tx.oncomplete=resolve;});
    assert.equal(await p.w.getHistoryImage('old-result'),'legacy-pixels');
    p.w.autoSaveEnabled=true;await p.w.initAutoSave();assert.equal(p.w.autoSaveEnabled,false);
    assert.equal(p.w.document.getElementById('selectFolderBtn').disabled,true);assert.equal(await p.w.autoSaveImageToFolder('data:image/png;base64,AAAA',{},[],0),false);
  }finally{p.dom.window.close();}
});

uiTest('node card shows saved configuration, checks on demand and resets after edits',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document;
    assert.equal(doc.getElementById('pfNodeAddress').textContent,'https://example.test/v1');assert.equal(doc.getElementById('pfNodeModel').textContent,'my-image-model');
    assert.match(doc.getElementById('pfNodeKey').textContent,/已保存在后端/);assert.equal(doc.getElementById('pfNodeBadge').textContent,'已配置');
    assert.equal(p.requests.filter(r=>r.url==='/api/settings/check').length,0);
    doc.getElementById('pfNodeConfigure').click();await tick();assert.equal(doc.getElementById('baseUrlInput').value,'https://example.test/v1');assert.equal(doc.getElementById('apiKeyInput').value,'');
    let resolveCheck,checks=0,save;
    p.w.pfApi=async(url,options)=>{
      if(url==='/api/settings/check'){checks++;assert.equal(options.method,'POST');return new Promise(r=>resolveCheck=r);}
      assert.equal(url,'/api/settings');save=options.body;return {configured:true,baseUrl:save.baseUrl,model:save.model,hasKey:true,editEnabled:save.editEnabled};
    };
    doc.getElementById('pfNodeCheck').click();assert.equal(checks,1);assert.equal(doc.getElementById('pfNodeCheck').disabled,true);doc.getElementById('pfNodeCheck').click();assert.equal(checks,1);
    resolveCheck({ok:true,status:200,modelFound:true,models:['my-image-model','<img src=x onerror=alert(1)>'],latencyMs:24,checkedAt:'2026-09-22T06:00:00.000Z',message:'模型目录可访问'});await tick();
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'目录正常');assert.match(doc.getElementById('pfNodeNotice').textContent,/HTTP 200 · 24 ms/);assert.match(doc.getElementById('pfNodeNotice').textContent,/尚未验证/);assert.equal(doc.getElementById('pfNodeModels').hidden,false);assert.equal(doc.getElementById('pfNodeModelList').querySelector('img'),null);
    doc.getElementById('baseUrlInput').value='https://new.example.test/v1';doc.getElementById('pfImageModel').value='new-image-model';doc.getElementById('apiKeyInput').value='replacement-test-key';
    await p.w.pfSaveSettings();assert.equal(save.apiKey,'replacement-test-key');assert.equal(doc.getElementById('apiKeyInput').value,'');assert.equal(doc.getElementById('pfNodeAddress').textContent,'https://new.example.test/v1');assert.equal(doc.getElementById('pfNodeBadge').textContent,'已配置');assert.equal(doc.getElementById('pfNodeModels').hidden,true);assert.ok(!doc.getElementById('pfNodeCard').textContent.includes('replacement-test-key'));assert.equal(p.w.localStorage.getItem('pf_api_key'),null);
    const pending=p.w.pfCheckNode();p.w.pfSyncState({configured:true,baseUrl:'https://third.example.test/v1',model:'third-model',hasKey:true});resolveCheck({ok:true,modelFound:true,message:'stale result',models:['new-image-model']});await pending;
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'已配置');assert.equal(doc.getElementById('pfNodeModels').hidden,true);assert.equal(doc.getElementById('pfNodeCheck').disabled,false);
    p.w.pfSyncState({user:{id:'member',name:'成员',role:'member'}});assert.equal(doc.getElementById('pfNodeConfigure').hidden,true);assert.equal(doc.getElementById('pfNodeCheck').hidden,true);assert.match(doc.getElementById('pfNodeNotice').textContent,/管理员/);
    p.w.pfSyncState({user:null});assert.equal(doc.getElementById('pfNodeAddress').textContent,'登录后显示');assert.equal(doc.getElementById('pfNodeKey').textContent,'—');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('previously configured output folders receive no automatic image or metadata copies',async()=>{
  const p=await page();try{
    const written=[];const folder={getFileHandle:async name=>({createWritable:async()=>({write:async data=>written.push({name,data}),close:async()=>{}})})};
    p.w.testFolder=folder;p.run('autoSaveDirectoryHandle={queryPermission:async()=>"granted"};autoSaveInputDirHandle=testFolder;autoSaveOutputDirHandle=testFolder;autoSaveInfoDirHandle=testFolder;');
    p.w.fetch=async()=>({blob:async()=>new Blob(['test'],{type:'image/png'})});
    assert.equal(await p.w.autoSaveImageToFolder('data:image/png;base64,AAAA',{prompt:'sample'},['data:image/png;base64,AAAA'],0),false);
    assert.equal(written.length,0);
  }finally{p.dom.window.close();}
});

uiTest('original generation sends persistent team task and returns real dimensions; local edit retains guide references',async()=>{
  const p=await page({preview:false,admin:true});try{
    const calls=[];p.w.pfReferenceId=async()=> 'reference-id';
    p.w.pfApi=async(url,options={})=>{calls.push({url,...options});return url==='/api/tasks'?{id:'task-id'}:{task:{status:'completed',result_ids:['asset-id'],model:'actual-model'}};};
    p.w.fetchImageAsDataUrl=async()=> 'data:image/png;base64,AAAA';p.w.getBase64ImageDimensions=async()=>({width:512,height:768});
    const result=await p.w.postGenerateImage({model:'chosen-model',prompt:'test',images_base64:['reference'],size:'1024x1536'},'', '',{controllers:new Set()});
    assert.equal(result.ok,true);assert.equal(result.actualWidth,512);assert.equal(result.model,'actual-model');assert.equal(result.outputBelowRequestedPixels,true);assert.equal(calls[0].body.referenceIds[0],'reference-id');assert.equal(calls[0].body.size,'1024x1536');assert.ok(!JSON.stringify(calls).includes('Authorization'));
    let payload;p.w.pfGenerateImage=async data=>{payload=data;return {ok:true,imageData:'result-data'};};
    assert.equal(calls[0].body.model,'chosen-model');
    const edit=await p.w.localEditFetchOnce({reqBody:{prompt:'edit',image:['clean','blue-guide'],size:'2048x2048'}},'chosen-edit-model',{controllers:new Set()});assert.equal(edit.resultUrl,'result-data');assert.equal(payload.images_base64.length,2);assert.equal(payload.size,'2048x2048');assert.equal(payload.model,'chosen-edit-model');
  }finally{p.dom.window.close();}
});

uiTest('image model picker defaults to Sunburst, remembers choices and freezes queued task models',async()=>{
  const options={preview:false,admin:true,defaultModel:'gpt-image-2.5-sunburst',imageModels:['gpt-image-2','gpt-image-2.5','gpt-image-2.5-flare','gpt-image-2.5-sunburst']};
  const p=await page(options);let preference;
  try{
    const doc=p.w.document;assert.equal(doc.getElementById('mainModelSelect').value,options.defaultModel);assert.equal(doc.getElementById('modelPickerName').textContent,options.defaultModel);
    assert.equal(doc.querySelectorAll('#modelPickerDropdown .model-picker-option').length,4);
    doc.getElementById('modelPickerTrigger').click();doc.querySelector('#modelPickerDropdown [data-base-value="gpt-image-2.5-flare"]').click();
    assert.equal(doc.getElementById('mainModelSelect').value,'gpt-image-2.5-flare');doc.getElementById('prompt').value='test queued model';
    const task=p.w.buildQueueTask();assert.equal(task.model,'gpt-image-2.5-flare');assert.equal(task.payload.model,'gpt-image-2.5-flare');
    p.w.fillInpaintModels();assert.equal(p.run('localEditModelState.selectedModel.baseValue'),'gpt-image-2.5-flare');
    doc.querySelector('#localEditModelDropdown [data-base-value="gpt-image-2"]').click();assert.equal(p.run('localEditModelState.selectedModel.baseValue'),'gpt-image-2');
    doc.querySelector('#modelPickerDropdown [data-base-value="gpt-image-2.5"]').click();assert.equal(task.payload.model,'gpt-image-2.5-flare');
    preference=p.w.localStorage.getItem('pf_team_model_choice');assert.equal(JSON.parse(preference).model,'gpt-image-2.5');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
  const reloaded=await page({...options,preference});try{
    assert.equal(reloaded.w.document.getElementById('mainModelSelect').value,'gpt-image-2.5');
    reloaded.w.pfSyncState({model:'gpt-image-2',imageModels:options.imageModels});assert.equal(reloaded.w.document.getElementById('mainModelSelect').value,'gpt-image-2');
    reloaded.w.pfSyncState({baseUrl:'https://changed.test/v1',model:'custom-image',imageModels:['custom-image']});assert.equal(reloaded.w.document.getElementById('mainModelSelect').value,'custom-image');assert.equal(reloaded.w.document.querySelectorAll('#modelPickerDropdown .model-picker-option').length,1);
  }finally{reloaded.dom.window.close();}
});

uiTest('explicit model default survives temporary choices and reloads, stays scoped and can be reset',async()=>{
  const options={preview:false,admin:true,defaultModel:'gpt-image-2.5-sunburst',imageModels:['gpt-image-2.5-sunburst','codex-gpt-image-2','gpt-image-2']};
  const p=await page(options);let preference,defaultPreference;
  try{
    const doc=p.w.document;assert.equal(doc.getElementById('pfModelDefaultControls')?.hidden,false);
    doc.getElementById('modelPickerTrigger').click();doc.querySelector('#modelPickerDropdown [data-base-value="codex-gpt-image-2"]').click();
    const requestCount=p.requests.length;doc.getElementById('pfSetDefaultModel').click();await tick();
    assert.equal(p.requests.length,requestCount);assert.equal(p.run('DEFAULT_MODEL'),'codex-gpt-image-2');
    assert.equal(doc.getElementById('pfModelDefaultName').textContent,'codex-gpt-image-2');
    assert.equal(doc.querySelector('#modelPickerDropdown [data-base-value="codex-gpt-image-2"] .model-tag').textContent,'默认');
    assert.equal(doc.getElementById('pfSetDefaultModel').disabled,true);assert.equal(doc.getElementById('pfResetDefaultModel').hidden,false);
    doc.getElementById('prompt').value='白底陶瓷杯';const task=p.w.buildQueueTask();
    doc.getElementById('modelPickerTrigger').click();doc.querySelector('#modelPickerDropdown [data-base-value="gpt-image-2.5-sunburst"]').click();
    assert.equal(doc.getElementById('pfSetDefaultModel').disabled,false);assert.equal(task.payload.model,'codex-gpt-image-2');
    preference=p.w.localStorage.getItem('pf_team_model_choice');defaultPreference=p.w.localStorage.getItem('pf_team_model_default');
    assert.equal(JSON.parse(preference).model,options.defaultModel);assert.equal(JSON.parse(defaultPreference).model,'codex-gpt-image-2');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
  const reloaded=await page({...options,preference,defaultPreference});try{
    const doc=reloaded.w.document;assert.equal(doc.getElementById('mainModelSelect').value,'codex-gpt-image-2');
    reloaded.w.pfSyncState({model:'gpt-image-2'});assert.equal(reloaded.run('DEFAULT_MODEL'),'codex-gpt-image-2');
    reloaded.w.pfSyncState({user:{id:'other-member',name:'其他成员',role:'member'}});assert.equal(doc.getElementById('mainModelSelect').value,'gpt-image-2');
    reloaded.w.pfSyncState({user:{id:'test-admin',name:'管理员',role:'admin'},model:options.defaultModel});
    doc.getElementById('pfResetDefaultModel').click();await tick();
    assert.equal(reloaded.w.localStorage.getItem('pf_team_model_default'),null);assert.equal(doc.getElementById('mainModelSelect').value,options.defaultModel);
    assert.equal(doc.getElementById('pfResetDefaultModel').hidden,true);
    reloaded.w.pfSyncState({user:null});assert.equal(doc.getElementById('pfModelDefaultControls').hidden,true);assert.deepEqual(reloaded.errors,[]);
  }finally{reloaded.dom.window.close();}
  const removed=await page({...options,imageModels:[options.defaultModel],preference,defaultPreference});try{
    assert.equal(removed.w.document.getElementById('mainModelSelect').value,options.defaultModel);assert.equal(removed.run('DEFAULT_MODEL'),options.defaultModel);
  }finally{removed.dom.window.close();}
});

uiTest('default model storage failure keeps the existing default and preview cannot save defaults',async()=>{
  const p=await page({preview:false,admin:true,imageModels:['my-image-model','codex-gpt-image-2']});try{
    const doc=p.w.document;p.run("applyModel(findModelByBaseValue('codex-gpt-image-2','gpt25').model)");
    p.run("Storage.prototype.setItem=function(){throw new Error('Storage unavailable')}");
    doc.getElementById('pfSetDefaultModel').click();await tick();assert.equal(p.run('DEFAULT_MODEL'),'my-image-model');
    assert.equal(doc.getElementById('pfModelDefaultName').textContent,'my-image-model');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
  const preview=await page();try{assert.equal(preview.w.document.getElementById('pfModelDefaultControls')?.hidden,true);}finally{preview.dom.window.close();}
});

uiTest('batch optimizer sends references per task rather than the sum of every queued image',async()=>{
  const p=await page({preview:false,admin:true});try{
    p.run("currentMode='batch_image';fixedReferenceImages=Array(32).fill('fixed-product');batchReferenceImages=Array(20).fill('batch-target');pfTeamState.textModel='text-model'");
    const context=p.w.pfPromptContext();assert.equal(context.referenceCount,33);assert.equal(context.fixedReferenceCount,32);assert.equal(context.batchImageCount,20);
    const doc=p.w.document;doc.getElementById('prompt').value='根据固定产品图逐张替换模特的衣服';let sent;
    p.w.pfApi=async(url,options)=>{sent={url,...options};return {prompt:'固定产品图为衣服外观依据，逐张替换模特身上的衣服。'};};
    doc.getElementById('pfPromptOptimizeBtn').click();await tick();assert.equal(sent.body.context.referenceCount,33);
    assert.equal(sent.body.context.batchImageCount,20);assert.ok(doc.getElementById('pfOptimizedPrompt'));
    p.run("batchReferenceImages=[]");assert.equal(p.w.pfPromptContext().referenceCount,32);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('catalog checks show actual generation history separately instead of claiming images work',async()=>{
  const p=await page({preview:false,admin:true});try{
    p.w.pfApi=async()=>({ok:true,modelFound:true,status:200,models:['my-image-model'],message:'模型目录可访问',activity:{lastTask:{model:'my-image-model',status:'uncertain',started_at:'2026-10-16T03:00:00Z',finished_at:'2026-10-16T03:01:00Z'},lastSuccess:{model:'older-model',finished_at:'2026-10-15T03:00:00Z'}}});
    await p.w.pfCheckNode();const doc=p.w.document;
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'目录正常');assert.match(doc.getElementById('pfNodeNotice').textContent,/结果待确认/);
    assert.match(doc.getElementById('pfNodeNotice').textContent,/older-model/);assert.match(doc.getElementById('pfNodeNotice').textContent,/最近成功/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('local catalog throttling is distinct from a broken upstream on primary and pool cards',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document;
    p.w.pfSyncState({imageNodes:[{id:'second-node',name:'Second',baseUrl:'https://second.example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['my-image-model']}]});
    p.w.fetch=async()=>({ok:false,status:429,json:async()=>({error:'已达到面板操作频率限制，请在 35 秒后重试。',code:'LOCAL_RATE_LIMIT',retryAfterSeconds:35})});
    await p.w.pfCheckNode();
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'检测限流');
    assert.match(doc.getElementById('pfNodeNotice').textContent,/未请求上游/);
    assert.match(doc.getElementById('pfNodeNotice').textContent,/35 秒/);
    await p.w.pfCheckPoolNode('second-node');
    assert.equal(doc.querySelector('#pfNodePoolList .pf-node-badge').textContent,'检测限流');
    assert.match(doc.getElementById('pfNodePoolList').textContent,/35 秒/);
    // An upstream failure must not be relabelled as the panel's local limiter.
    p.w.fetch=async()=>({ok:true,status:200,json:async()=>({ok:false,status:429,message:'上游接口返回 HTTP 429'})});
    await p.w.pfCheckNode();assert.equal(doc.getElementById('pfNodeBadge').textContent,'连接异常');
    assert.match(doc.getElementById('pfNodeNotice').textContent,/HTTP 429/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('model imports and primary catalog checks share an in-flight guard and recover after errors',async()=>{
  const p=await page({preview:false,admin:true});try{
    await p.w.pfOpenSettings();const doc=p.w.document,calls=[];let finish;
    p.w.fetch=async url=>{calls.push(url);return new Promise(resolve=>finish=resolve);};
    const imported=p.w.pfImportModels();
    assert.equal(doc.querySelector('[data-team-action="import-models"]').disabled,true);
    assert.equal(doc.getElementById('pfNodeCheck').disabled,true);
    await p.w.pfCheckNode();await p.w.pfImportModels();assert.equal(calls.length,1);
    finish({ok:false,status:429,json:async()=>({error:'面板检测频率限制，请在 35 秒后重试',code:'LOCAL_RATE_LIMIT',retryAfterSeconds:35})});await imported;
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'检测限流');
    assert.equal(doc.querySelector('[data-team-action="import-models"]').disabled,false);
    assert.equal(doc.getElementById('pfNodeCheck').disabled,false);
    const checked=p.w.pfCheckNode();await p.w.pfImportModels();assert.equal(calls.length,2);
    assert.equal(doc.querySelector('[data-team-action="import-models"]').disabled,true);
    finish({ok:true,status:200,json:async()=>({ok:true,status:200,modelFound:true,models:['my-image-model'],message:'模型目录可访问'})});await checked;
    assert.equal(doc.querySelector('[data-team-action="import-models"]').disabled,false);
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'目录正常');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('admin imports only image models into settings without silently saving them',async()=>{
  const p=await page({preview:false,admin:true});try{
    await p.w.pfOpenSettings();const calls=[];p.w.pfApi=async(url,options)=>{calls.push({url,...options});return {ok:true,models:['gpt-5.6','codex-gpt-5.6','auto','gpt-image-2','gpt-image-2.5-sunburst','codex-gpt-image-2','gemini-3.1-flash-image']};};
    await p.w.pfImportModels();const value=p.w.document.getElementById('pfImageModels').value;
    assert.match(value,/gpt-image-2.5-sunburst/);assert.doesNotMatch(value,/gpt-5.6|auto/);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/settings/check');
    assert.ok(value.split('\n').includes('codex-gpt-image-2'));assert.ok(value.split('\n').includes('gemini-3.1-flash-image'));
    p.w.pfSyncState({model:'codex-gpt-image-2',imageModels:value.split('\n')});
    assert.equal(p.w.document.getElementById('mainModelSelect').value,'codex-gpt-image-2');
    p.w.document.getElementById('prompt').value='白底陶瓷杯';const task=p.w.buildQueueTask();
    assert.equal(task.model,'codex-gpt-image-2');assert.equal(task.payload.model,'codex-gpt-image-2');
    p.w.fillInpaintModels();assert.equal(p.run('localEditModelState.selectedModel.baseValue'),'codex-gpt-image-2');
    p.w.document.getElementById('baseUrlInput').value='https://unsaved.test/v1';await p.w.pfImportModels();assert.equal(calls.length,1);
  }finally{p.dom.window.close();}
});

uiTest('event dispatcher rejects executable expressions and supports original input handlers',async()=>{
  const p=await page();try{
    assert.throws(()=>p.w.pfDispatch('fetch(\'https://other.example\')',{},{}));
    assert.throws(()=>p.w.pfDispatch('setBrushSize(alert(1))',{},{}));
    p.w.pfDispatch('inpaintState.targetText=this.value;',{value:'新文字'},{});assert.equal(p.run('inpaintState.targetText'),'新文字');
  }finally{p.dom.window.close();}
});

uiTest('independent optimizer settings select, save and test text models without changing image settings',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document,calls=[];
    const config={teamName:'测试团队',baseUrl:'https://images.example.test/v1',model:'image-model',imageModels:['image-model'],hasKey:true,editEnabled:true,textBaseUrl:'http://8.8.8.8:8788/v1',textModel:'deepseek-v4.1-flash',textModels:['deepseek-v4.1-flash','another-text-model'],textTimeout:120,hasTextKey:true};
    p.w.pfApi=async(url,options={})=>{calls.push({url,...options});if(url==='/api/settings')return config;if(url.endsWith('/models'))return {ok:true,models:['deepseek-v4.1-flash','new-text-model','<script>']};if(url.endsWith('/check'))return {ok:true,model:config.textModel,latencyMs:25,message:'文字接口已成功返回优化提示词'};assert.equal(url,'/api/settings/text');Object.assign(config,options.body);return {textModel:config.textModel,textConfigured:true};};
    await p.w.pfOpenSettings();assert.equal(doc.getElementById('pfTextBaseUrl').value,config.textBaseUrl);assert.equal(doc.getElementById('pfTextModel').tagName,'SELECT');assert.equal(doc.getElementById('pfTextModel').value,config.textModel);assert.equal(doc.getElementById('pfTextApiKey').value,'');assert.equal(doc.getElementById('pfTextTimeout').value,'120');
    doc.querySelector('[data-team-action="text-models"]').click();await tick();assert.ok([...doc.getElementById('pfTextModel').options].some(o=>o.value==='new-text-model'));assert.equal(doc.getElementById('pfTextModel').querySelector('script'),null);
    doc.getElementById('pfCustomTextModel').value='custom-text-v2';doc.querySelector('[data-team-action="text-model-add"]').click();assert.equal(doc.getElementById('pfTextModel').value,'custom-text-v2');
    const before=calls.length;doc.querySelector('[data-team-action="text-check"]').click();await tick();assert.equal(calls.length,before);
    doc.getElementById('pfTextApiKey').value='new-text-secret';doc.getElementById('pfTextTimeout').value='90';doc.querySelector('[data-team-action="text-save"]').click();await tick();
    const saved=calls.at(-1);assert.equal(saved.url,'/api/settings/text');assert.equal(saved.body.textApiKey,'new-text-secret');assert.equal(saved.body.textTimeout,90);assert.equal(saved.body.textModel,'custom-text-v2');assert.ok(saved.body.textModels.includes('custom-text-v2'));assert.equal(saved.body.baseUrl,undefined);assert.equal(saved.body.apiKey,undefined);assert.equal(doc.getElementById('apiKeyInput').value,'');assert.equal(doc.getElementById('baseUrlInput').value,'https://images.example.test/v1');assert.equal(doc.getElementById('pfTextApiKey').value,'');assert.ok(!JSON.stringify({...p.w.localStorage}).includes('new-text-secret'));
    doc.querySelector('[data-team-action="text-check"]').click();await tick();assert.equal(calls.at(-1).url,'/api/settings/text/check');assert.match(doc.getElementById('pfTextStatus').textContent,/custom-text-v2/);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('all original static handler expressions remain supported without evaluating arbitrary code',async()=>{
  const p=await page();try{
    p.run('Object.keys(pfActionTable).forEach(key=>pfActionTable[key]=()=>{})');
    for(const node of p.w.document.querySelectorAll('[data-pf-click],[data-pf-input],[data-pf-change],[data-pf-dblclick]'))for(const type of ['click','input','change','dblclick']){
      const code=node.getAttribute('data-pf-'+type);if(code)assert.doesNotThrow(()=>p.w.pfDispatch(code,node,{target:{tagName:'INPUT',className:''},stopPropagation(){}}),code);
    }
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('node pool is collapsed below the image model and administrators can inspect, edit and disable nodes',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document,fold=doc.getElementById('pfNodePool');assert.ok(fold);assert.equal(fold.open,false);
    assert.ok(doc.getElementById('mainModelSelect').compareDocumentPosition(fold)&p.w.Node.DOCUMENT_POSITION_FOLLOWING);assert.ok(fold.compareDocumentPosition(doc.querySelector('.params-inline'))&p.w.Node.DOCUMENT_POSITION_FOLLOWING);
    const nodes=[{id:'primary',name:'主节点',baseUrl:'https://example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['my-image-model']},{id:'second-node',name:'Second <img>',baseUrl:'https://second.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['my-image-model']}];
    p.w.pfSyncState({imageNodes:nodes});assert.match(doc.getElementById('pfNodePoolSummary').textContent,/2/);assert.ok(fold.contains(doc.getElementById('pfNodeCard')));assert.equal(doc.getElementById('pfNodePoolList').querySelector('img'),null);
    fold.open=true;const calls=[];p.w.pfApi=async(url,options)=>{calls.push({url,...options});if(url.endsWith('/check'))return {ok:true,modelFound:true,message:'模型目录可访问',latencyMs:12};if(options.body.enabled===false)nodes[1].enabled=false;return {imageNodes:nodes};};
    doc.querySelector('[data-node-check="second-node"]').click();await tick();assert.equal(calls.at(-1).url,'/api/settings/nodes/second-node/check');assert.match(doc.getElementById('pfNodePoolList').textContent,/12 ms/);
    doc.querySelector('[data-node-edit="second-node"]').click();await tick();const form=doc.getElementById('pfNodeForm');assert.ok(form);assert.equal(form.elements.apiKey.value,'');assert.equal(form.elements.baseUrl.value,nodes[1].baseUrl);
    form.elements.apiKey.value='replacement-test-secret';form.elements.name.value='Updated node';await p.w.pfSaveNodeForm(form);assert.equal(calls.at(-1).body.apiKey,'replacement-test-secret');assert.equal(form.elements.apiKey.value,'');assert.equal(p.w.localStorage.getItem('pf_api_key'),null);
    doc.querySelector('[data-node-toggle="second-node"]').click();await tick();assert.equal(calls.at(-1).body.enabled,false);assert.equal(fold.open,true);assert.match(doc.getElementById('pfNodePoolList').textContent,/已停用/);
    p.w.pfSyncState({user:{id:'member',name:'成员',role:'member'}});assert.equal(doc.querySelector('[data-node-edit]'),null);assert.equal(doc.getElementById('pfNodeAdd').hidden,true);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('output format picker shows GIF fields and freezes options into queued payloads',async()=>{
 const p=await page({preview:false,admin:true});try{
  const node={id:'gif-a',name:'GIF 节点',hasKey:true,enabled:true,formatEnabled:true,protocol:'openai-images',imageModels:['my-image-model']};
  p.w.pfSyncState({imageNodes:[node,{...node,id:'gif-b',name:'已暂停节点',gifPaused:true}]});
  const d=p.w.document,select=d.getElementById('pfOutputFormat');assert.equal(select.value,'auto');assert.equal(d.getElementById('pfGifSettings').hidden,true);
  select.value='gif';select.dispatchEvent(new p.w.Event('change'));d.getElementById('pf_frame_count').value='8';d.getElementById('pf_frame_duration_ms').value='120';d.getElementById('prompt').value='动态商品展示';
  assert.equal(d.getElementById('pfGifSettings').hidden,false);assert.match(d.getElementById('pfFormatHint').textContent,/GIF 节点/);assert.doesNotMatch(d.getElementById('pfFormatHint').textContent,/已暂停节点/);const task=p.w.buildQueueTask();assert.equal(task.payload.output_format,'gif');assert.equal(task.payload.frame_count,'8');
  select.value='png';select.dispatchEvent(new p.w.Event('change'));assert.equal(task.payload.output_format,'gif');assert.equal(p.w.pfOutputOptions().frame_count,undefined);
  p.w.pfSyncState({imageNodes:[{...node,gifPaused:true}]});assert.equal(select.querySelector('option[value=gif]').disabled,true);assert.equal(select.querySelector('option[value=png]').disabled,false);
  assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('node model sync previews catalog choices, preserves old models and saves only confirmed selections',async()=>{
  const p=await page({preview:false,admin:true,defaultModel:'gpt-image-2',imageModels:['gpt-image-2']});try{
    const doc=p.w.document,nodes=[{id:'primary',name:'主节点',baseUrl:'https://primary.example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['gpt-image-2']},{id:'second-node',name:'Kejidao',baseUrl:'https://second.example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['gpt-image-2','old-custom']}];
    p.w.pfSyncState({baseUrl:nodes[0].baseUrl,imageNodes:nodes});
    assert.ok(doc.querySelector('[data-node-sync="primary"]'));assert.ok(doc.querySelector('[data-node-sync="second-node"]'));
    const calls=[],version='a'.repeat(64);
    p.w.pfApi=async(url,options)=>{calls.push({url,...options});if(url.endsWith('/check'))return {ok:true,status:200,models:['gpt-image-2','gpt-image-2.6','web-image-auto','painter-v9','gpt-6','<script>'],configVersion:version};
      assert.equal(url,'/api/settings/nodes/second-node/models');nodes[1].imageModels.push(...options.body.models);return {imageNodes:nodes,imageModels:['gpt-image-2',...nodes[1].imageModels],model:'gpt-image-2',addedCount:options.body.models.length};};
    doc.querySelector('[data-node-sync="second-node"]').click();await tick();
    assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/settings/nodes/second-node/check');
    const form=doc.getElementById('pfNodeSyncForm');assert.ok(form);assert.match(form.textContent,/目录|账号/);assert.equal(form.querySelector('script'),null);
    const choices=[...form.querySelectorAll('input[name="models"]')];
    assert.ok(!choices.some(input=>input.value==='gpt-image-2'));
    assert.equal(choices.find(input=>input.value==='gpt-image-2.6').checked,true);assert.equal(choices.find(input=>input.value==='web-image-auto').checked,true);
    assert.equal(choices.find(input=>input.value==='gpt-6').checked,false);choices.find(input=>input.value==='painter-v9').checked=true;
    form.dispatchEvent(new p.w.Event('submit',{bubbles:true,cancelable:true}));await tick();
    assert.equal(calls.length,2);assert.equal(calls[1].body.configVersion,version);
    assert.deepEqual(Array.from(calls[1].body.models),['gpt-image-2.6','web-image-auto','painter-v9']);
    assert.ok(!JSON.stringify(calls).includes('apiKey'));assert.ok(nodes[1].imageModels.includes('old-custom'));assert.equal(nodes[0].imageModels.length,1);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('stale catalog responses are ignored and members do not see model-sync controls',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document,nodes=[{id:'second-node',name:'Node',baseUrl:'https://second.example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['my-image-model']}];
    p.w.pfSyncState({imageNodes:nodes});let finish;
    p.w.pfApi=()=>new Promise(r=>finish=r);doc.querySelector('[data-node-sync="second-node"]').click();await tick();
    p.w.pfSyncState({user:{id:'member',name:'成员',role:'member'}});finish({ok:true,models:['gpt-image-2.6'],configVersion:'b'.repeat(64)});await tick();
    assert.equal(doc.getElementById('pfNodeSyncForm'),null);assert.equal(doc.querySelector('[data-node-sync="second-node"]'),null);assert.equal(doc.querySelector('[data-node-sync="primary"]').hidden,true);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('a late model catalog does not replace another dialog or its unsaved edits',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document,nodes=[{id:'second-node',name:'Node',baseUrl:'https://second.example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['my-image-model']}];
    p.w.pfSyncState({imageNodes:nodes});let finish;
    p.w.pfApi=()=>new Promise(r=>finish=r);doc.querySelector('[data-node-sync="second-node"]').click();await tick();
    p.w.pfEditPoolNode('second-node');const edit=doc.getElementById('pfNodeForm');edit.elements.name.value='Unsaved name';
    finish({ok:true,models:['gpt-image-2.6'],configVersion:'a'.repeat(64)});await tick();
    assert.equal(doc.getElementById('pfNodeSyncForm'),null);assert.equal(doc.getElementById('pfNodeForm'),edit);assert.equal(edit.elements.name.value,'Unsaved name');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('model sync reports a catalog error without opening a preview and permits a later retry',async()=>{
  const p=await page({preview:false,admin:true});try{
    const doc=p.w.document,nodes=[{id:'second-node',name:'Node',baseUrl:'https://second.example.test/v1',hasKey:true,enabled:true,editEnabled:true,imageModels:['my-image-model']}];
    p.w.pfSyncState({imageNodes:nodes});let calls=0;p.w.pfApi=async()=>{calls++;throw new Error('上游目录读取失败');};
    doc.querySelector('[data-node-sync="second-node"]').click();await tick();
    assert.equal(doc.getElementById('pfNodeSyncForm'),null);assert.match(doc.getElementById('pfNodePoolList').textContent,/上游目录读取失败/);assert.equal(doc.querySelector('[data-node-sync="second-node"]').disabled,false);
    doc.querySelector('[data-node-sync="second-node"]').click();await tick();assert.equal(calls,2);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('Gemini model is selectable and node editor saves its protocol without exposing the key',async()=>{
  const model='gemini-3.1-flash-image';
  const p=await page({preview:false,admin:true,defaultModel:'gpt-image-2.5-sunburst',imageModels:['gpt-image-2.5-sunburst',model]});try{
    const doc=p.w.document;assert.ok(p.run("getAllModels('gpt25').some(m=>m.baseValue==='gemini-3.1-flash-image')"));
    const nodes=[{id:'gemini-node',name:'CPA 谷歌生图',baseUrl:'https://cpa.example.test',hasKey:true,enabled:true,editEnabled:true,protocol:'gemini',imageModels:[model]}];
    p.w.pfSyncState({imageNodes:nodes});p.w.pfEditPoolNode('gemini-node');const form=doc.getElementById('pfNodeForm');assert.equal(form.elements.protocol.value,'gemini');assert.equal(form.elements.apiKey.value,'');
    let saved;p.w.pfApi=async(url,opts)=>{saved={url,...opts};return {imageNodes:nodes};};await p.w.pfSaveNodeForm(form);assert.equal(saved.body.protocol,'gemini');assert.equal(saved.body.imageModels[0],model);
    p.run("applyModel(findModelByBaseValue('gemini-3.1-flash-image','gpt25').model)");assert.equal(doc.getElementById('mainModelSelect').value,model);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('studio: roles, confirmed notes, queue and changed sources stay consistent without paid generation',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;const calls=[];
    p.run("referenceImages=['/media/person','/media/product','/media/ad'];pfTeamState.textModel='vision';renderPreviews()");
    await tick();
    const select=(selector,value)=>{const el=doc.querySelector(selector);el.value=value;el.dispatchEvent(new p.w.Event('change',{bubbles:true}));};
    select('[data-studio-ref="0"]','model');select('[data-studio-ref="2"]','layout');
    select('#pfStudioSkill','fashion');
    p.w.fetch=async(url,options)=>{
      const body=JSON.parse(options.body);calls.push({url,body});
      return {ok:true,json:async()=>({kind:body.kind,scope:'仅供测试',report:'<img id="shouldNotRender">',action:body.kind==='dna'?'灯笼袖':'右侧留白'})};
    };
    await p.w.pfStudioAnalyze('dna');
    assert.equal(calls[0].url,'/api/studio/review');
    assert.deepEqual(calls[0].body.images,[{id:'product',role:'product'}]);
    assert.equal(doc.getElementById('shouldNotRender'),null);
    assert.equal(p.w.pfPromptContext().studio.dna,'');
    doc.getElementById('pfReviewApply').click();
    await p.w.pfStudioAnalyze('layout');
    assert.deepEqual(calls[1].body.images.map(i=>i.id),['product','ad']);
    doc.getElementById('pfReviewApply').click();
    assert.equal(p.w.pfPromptContext().studio.skill,'fashion');
    doc.getElementById('prompt').value='试穿';
    const task=p.run('buildQueueTask()');
    assert.match(task.payload.prompt,/图1 模特姿势.*图2 商品实拍.*图3 广告版式/);
    assert.match(task.payload.prompt,/灯笼袖/);assert.match(task.payload.prompt,/右侧留白/);
    assert.equal(p.w.pfStudioQueuePrompt(task.payload.prompt),task.payload.prompt);
    p.run('referenceImages.shift();renderPreviews()');await tick();
    assert.equal(p.w.pfPromptContext().studio.dna,'');assert.equal(p.w.pfPromptContext().studio.roles[0],'product');
    assert.throws(()=>p.w.pfStudioQueuePrompt(task.payload.prompt),/约束已变更/);
    assert.equal(calls.length,2);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('studio QC uses the actual result task, only after a click, without generation',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document;let calls=0;
    p.run("pfTeamState.textModel='vision';pfReferenceCache.set('data:image/png;base64,A',Promise.resolve('result'));pfStudioRecordResult('result','task-123')");
    p.w.fetch=async(url,options)=>{
      calls++;assert.equal(url,'/api/studio/review');assert.deepEqual(JSON.parse(options.body),{kind:'qc',taskId:'task-123'});
      return {ok:true,json:async()=>({kind:'qc',report:'袖口偏差',action:'还原袖口',scope:'1 张'})};
    };
    const img=doc.getElementById('mainImage');img.src='data:image/png;base64,A';img.style.display='block';await tick();
    const btn=doc.getElementById('pfResultQC');assert.equal(btn.hidden,false);
    p.w.confirm=()=>false;btn.click();assert.equal(calls,0);
    p.w.confirm=()=>true;btn.click();await tick();assert.equal(calls,1);
    assert.equal(doc.getElementById('pfReviewAction').value,'还原袖口');assert.equal(p.run('generationQueue.length'),0);
    p.w.fetch=async url=>{
      assert.equal(url,'/api/tasks/task-123');
      return {ok:true,json:async()=>({task:{id:'task-123',result_ids:['result']}})};
    };
    p.w.pfReadTaskResult=async id=>{assert.equal(id,'result');return 'data:image/png;base64,AAAA';};
    img.src='data:image/png;base64,BBBB';
    doc.getElementById('pfReviewRepair').click();await tick();
    assert.equal(doc.getElementById('inpaintBg').src,'data:image/png;base64,AAAA');
    assert.equal(doc.getElementById('inpaintPrompt').value,'还原袖口');
    assert.equal(p.run('generationQueue.length'),0);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('studio ignores late analysis and keeps batch references separate from product DNA',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    p.run("fixedReferenceImages=['/media/product'];batchReferenceImages=['/media/person-1','/media/person-2'];pfTeamState.textModel='vision';switchToBatch()");
    let sent,resolve;
    p.w.fetch=async(url,opts)=>{
      sent=JSON.parse(opts.body);
      return new Promise(done=>{resolve=()=>done({ok:true,json:async()=>({kind:'dna',action:'old',report:'old'})});});
    };
    const job=p.w.pfStudioAnalyze('dna');await tick();
    assert.deepEqual(sent.images,[{id:'product',role:'product'}]);
    p.run("fixedReferenceImages=['/media/changed']");resolve();await job;
    assert.equal(p.w.document.getElementById('pfReviewApply'),null);
    assert.match(p.w.document.getElementById('pfTeamBody').textContent,/已变化/);
    assert.equal(p.w.pfPromptContext().studio,undefined);assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('team workspaces: clone by style, transfer roles and settings without submitting generation',async()=>{
 const p=await page({preview:false,admin:true});
 try{
   const d=p.w.document,click=sel=>d.querySelector(sel).click(),calls=[];
   p.run("pfTeamState.textModel='vision';referenceImages=['/media/ad','/media/dress'];renderPreviews();pfStudioRestore({roles:['layout','product'],skill:'auto',layout:'',dna:''})");
   p.w.confirm=()=>true;p.w.safeReadImageMeta=async()=>({width:10,height:20});
   p.w.fetch=async(url,options)=>{calls.push([url,JSON.parse(options.body)]);return {ok:true,json:async()=>({report:'逆光',action:'黄昏的侧逆光'})};};
   click('[data-tab="clone"]');click('[data-ws="fromImage"]');click('[data-ws="style"]');
   click('[data-ws="analyze"]');await tick();
   assert.equal(calls[0][1].kind,'style');
   assert.deepEqual(calls[0][1].images.map(i=>i.id),['dress','ad']);
   assert.equal(d.getElementById('wsAction').value,'黄昏的侧逆光');
   click('[data-ws="toImage"]');await tick();
   assert.match(d.getElementById('prompt').value,/黄昏/);
   assert.deepEqual(Array.from(p.w.pfPromptContext().studio.roles),['product','brand']);
   assert.equal(d.getElementById('pfWorkDesk').hidden,true);
   assert.equal(calls.length,1);assert.equal(p.run('generationQueue.length'),0);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});
uiTest('workspace knowledge, threads, drafts and prompt destinations are isolated',async()=>{
 const p=await page({preview:false,admin:true});
 try{
   const doc=p.w.document,click=sel=>doc.querySelector(sel).click(),field=id=>doc.getElementById(id),calls=[];
   p.w.confirm=()=>true;
   p.w.fetch=async(url,options)=>{calls.push([url,JSON.parse(options.body)]);return {ok:true,json:async()=>({answer:'主图 <img id="unsafe">'})};};
   click('[data-tab="projects"]');field('wsNotes').value='保留领口';click('[data-ws="saveNotes"]');
   click('[data-tab="chat"]');field('wsChatInput').value='策划';click('[data-ws="send"]');await tick();
   assert.equal(calls[0][1].notes,'保留领口');assert.equal(field('unsafe'),null);
   field('wsChatInput').value='改一版';click('[data-ws="send"]');await tick();assert.equal(calls[1][1].history.length,1);
   click('[data-ws="script:0"]');click('[data-ws="storyboard"]');await tick();assert.equal(calls[2][1].duration,15);
   click('[data-ws="saveDraft"]');assert.equal(field('wsDrafts').children.length,1);
   click('[data-tab="projects"]');field('wsNewName').value='新款';click('[data-ws="newProject"]');
   assert.equal(field('wsNotes').value,'');
   click('[data-tab="chat"]');assert.equal(field('wsMessages').querySelectorAll('article').length,0);
   click('[data-tab="library"]');click('[data-ws="use:0"]');assert.match(field('wsChatInput').value,/领口/);
   assert.equal(calls.length,3);assert.deepEqual(p.errors,[]);
 }finally{p.dom.window.close();}
});

uiTest('Muse2API capabilities follow the model; failed job lookup does not submit another video',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,el=id=>doc.getElementById(id),calls=[];
    const node={name:'Muse',id:'one',enabled:true,protocol:'json',models:['generic','muse-video-2.0'],museModels:['muse-video-2.0']};
    const submitted=[];
    const job={id:'abc',upstream:'task_1',status:'failed',prompt:'test',model:node.models[1],created:new Date().toISOString()};
    p.w.fetch=async(url,options={})=>{
      if(options.method==='POST')calls.push(url);
      if(url==='/api/video/jobs'&&options.method==='POST'){
        submitted.push(JSON.parse(options.body));
        return {ok:true,json:async()=>({job:{...job,status:'running'}})};
      }
      const data=url.endsWith('/nodes')?{nodes:[node],protocols:{json:'JSON'}}:
        url.endsWith('/refresh')?{job:{...job,error:'上游暂无可用视频账号'}}:{jobs:[job]};
      return {ok:true,json:async()=>data};
    };
    doc.querySelector('[data-tab="video"]').click();await tick();
    el('pvMode').value='frames';
    el('pvModel').value='muse-video-2.0';el('pvModel').dispatchEvent(new p.w.Event('change'));
    assert.match(el('pvProtocol').textContent,/Muse2API/);
    assert.equal(el('pvDuration').max,'30');
    assert.equal(el('pvMode').value,'first');
    el('pvJobs').querySelector('[data-query]').click();await tick();
    assert.deepEqual(calls,['/api/video/jobs/abc/refresh']);
    assert.match(el('pvJobs').textContent,/暂无可用视频账号/);
    assert.equal(el('pvMuseOptions').hidden,false);
    p.w.confirm=()=>true;
    el('pvMode').value='text';el('pvPrompt').value='雨滴落在水面';
    assert.equal(el('pvDirectWarning').hidden,false);
    assert.equal(el('pvSubmit').disabled,true);
    el('pvSubmit').click();await tick();
    assert.equal(submitted.length,0);
    node.supportsMuseDirect=true;
    el('pvModel').dispatchEvent(new p.w.Event('change'));
    assert.equal(el('pvDirectWarning').hidden,true);
    assert.equal(el('pvSubmit').disabled,false);
    el('pvSubmit').click();await tick();
    assert.equal(submitted[0].museDirect,true);
    el('pvMuseDirect').click();el('pvSubmit').click();await tick();
    assert.equal(submitted[1].museDirect,undefined);
    el('pvModel').value='generic';el('pvModel').dispatchEvent(new p.w.Event('change'));
    assert.equal(el('pvMuseOptions').hidden,true);
    assert.equal(el('pvDuration').max,'60');
    assert.equal(el('pvMode').querySelector('[value="frames"]').disabled,false);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('video nodes support catalog sync, manual defaults, scripts and confirmed batch jobs',async()=>{
  const p=await page({preview:false,admin:true});
  try{
    const doc=p.w.document,el=id=>doc.getElementById(id),click=sel=>doc.querySelector(sel).click(),calls=[];
    let nodes=[];
    p.w.fetch=async(url,opts={})=>{
      const b=opts.body?JSON.parse(opts.body):null;
      calls.push({url,b});
      let response;
      if(url==='/api/video/nodes'&&b){
        const {apiKey,...safe}=b;
        nodes=[{...safe,id:'n1',revision:1}];response={node:nodes[0]};
      }else if(url==='/api/video/nodes')response={nodes,protocols:{json:'JSON',form:'表单'}};
      else if(url==='/api/video/catalog')response={models:['test-video'],count:3};
      else if(url==='/api/video/jobs')response={job:{status:'running'}};
      else response={jobs:[],more:false};
      return {ok:true,json:async()=>response};
    };
    click('[data-tab="scripts"]');el('wsVideoOutput').value='第一幕\n第二幕';
    click('[data-ws="toVideo"]');await tick();
    assert.equal(el('pvPrompt').value,'第一幕\n第二幕');assert.equal(el('pvDuration').value,'15');
    assert.equal(el('pvForm').hidden,true);
    el('pvSettingsEntry').click();await tick();
    el('pvName').value='节点';el('pvKey').value='test-only';el('pvBase').value='https://video.example.test/v1';
    el('pvModels').value='manual-id';el('pvSync').click();await tick();
    assert.equal(el('pvModels').value,'manual-id\ntest-video');
    el('pvDefault').value='test-video';el('pvSave').click();await tick();
    assert.equal(el('pvModel').value,'test-video');assert.equal(el('pvForm').hidden,false);
    assert.equal(el('pvKey').value,'');
    p.w.confirm=()=>false;
    el('pvSubmit').click();await tick();
    const jobs=()=>calls.filter(c=>c.url==='/api/video/jobs');
    assert.equal(jobs().length,0);
    p.w.confirm=()=>true;el('pvBatch').click();el('pvSubmit').click();await tick();
    assert.deepEqual(jobs().map(j=>j.b.prompt),['第一幕','第二幕']);
    assert.equal(jobs()[0].b.model,'test-video');assert.equal(jobs()[0].b.duration,15);
    assert.notEqual(jobs()[0].b.requestKey,jobs()[1].b.requestKey);
    assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});
