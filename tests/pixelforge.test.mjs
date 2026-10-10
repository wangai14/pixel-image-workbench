import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { Script } from 'node:vm';
import { JSDOM,VirtualConsole } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';

const artifactsReady=['pixelforge.html','pixelforge.js','pf-actions.js'].every(f=>existsSync(new URL('../public/'+f,import.meta.url)));
// Built from the third-party original page, which is not distributable; skip when it is absent.
const html=artifactsReady?readFileSync(new URL('../public/pixelforge.html',import.meta.url),'utf8'):'';
const original=existsSync(new URL('../reference/PixelForge_v4.4.7.original.html',import.meta.url))?readFileSync(new URL('../reference/PixelForge_v4.4.7.original.html',import.meta.url),'utf8'):'';

if(!artifactsReady)console.log('[skip] public/pixelforge.html is missing; run npm run build:original to enable UI tests.');
const uiTest=(name,fn)=>test(name,{skip:artifactsReady?false:'requires npm run build:original'},fn);

const tick=()=>new Promise(r=>setTimeout(r,15));
async function page({preview=true,admin=false,defaultModel='my-image-model',imageModels=[defaultModel],preference=''}={}){
  const errors=[],requests=[];
  const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));vc.on('error',(...args)=>errors.push(args.join(' ')));
  const dom=new JSDOM(html,{url:'http://127.0.0.1:4187/'+(preview?'preview':''),runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});
  const w=dom.window;
  if(preference)w.localStorage.setItem('pf_team_model_choice',preference);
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
  for(const file of ['pixelforge.js','pf-actions.js','pf-team.js'])new Script(readFileSync(new URL('../public/'+file,import.meta.url),'utf8'),{filename:file}).runInContext(dom.getInternalVMContext());
  await tick();
  return {dom,w,errors,requests,run:code=>new Script(code).runInContext(dom.getInternalVMContext())};
}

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
    assert.deepEqual(payload.context,{imageModel:'gemini-3.1-flash-image',mode:'i2i',referenceCount:1,aspectRatio:'4:5',resolution:'2K'});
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

uiTest('history failure does not publish missing images; data URLs do not enter metadata or trigger deletion',async()=>{
  const p=await page();try{
    p.run('historyImageDB={}');p.w.putHistoryImage=async()=>false;
    assert.equal(await p.w.saveToHistory({imageData:'data:image/png;base64,AAAA',sourceUrl:'data:image/png;base64,AAAA'}),'');assert.equal(p.w.localStorage.getItem('pf_history'),null);
    p.w.putHistoryImage=async()=>true;
    await p.w.saveToHistory({imageData:'data:image/png;base64,AAAA',sourceUrl:'data:image/png;base64,AAAA',prompt:'saved'});
    const saved=p.w.localStorage.getItem('pf_history');assert.ok(saved.includes('saved'));assert.ok(!saved.includes('data:image'));p.w.clearLegacyHeavyCacheForLightMode();assert.equal(p.w.localStorage.getItem('pf_history'),saved);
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
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'连接正常');assert.match(doc.getElementById('pfNodeNotice').textContent,/HTTP 200 · 24 ms/);assert.equal(doc.getElementById('pfNodeModels').hidden,false);assert.equal(doc.getElementById('pfNodeModelList').querySelector('img'),null);
    doc.getElementById('baseUrlInput').value='https://new.example.test/v1';doc.getElementById('pfImageModel').value='new-image-model';doc.getElementById('apiKeyInput').value='replacement-test-key';
    await p.w.pfSaveSettings();assert.equal(save.apiKey,'replacement-test-key');assert.equal(doc.getElementById('apiKeyInput').value,'');assert.equal(doc.getElementById('pfNodeAddress').textContent,'https://new.example.test/v1');assert.equal(doc.getElementById('pfNodeBadge').textContent,'已配置');assert.equal(doc.getElementById('pfNodeModels').hidden,true);assert.ok(!doc.getElementById('pfNodeCard').textContent.includes('replacement-test-key'));assert.equal(p.w.localStorage.getItem('pf_api_key'),null);
    const pending=p.w.pfCheckNode();p.w.pfSyncState({configured:true,baseUrl:'https://third.example.test/v1',model:'third-model',hasKey:true});resolveCheck({ok:true,modelFound:true,message:'stale result',models:['new-image-model']});await pending;
    assert.equal(doc.getElementById('pfNodeBadge').textContent,'已配置');assert.equal(doc.getElementById('pfNodeModels').hidden,true);assert.equal(doc.getElementById('pfNodeCheck').disabled,false);
    p.w.pfSyncState({user:{id:'member',name:'成员',role:'member'}});assert.equal(doc.getElementById('pfNodeConfigure').hidden,true);assert.equal(doc.getElementById('pfNodeCheck').hidden,true);assert.match(doc.getElementById('pfNodeNotice').textContent,/管理员/);
    p.w.pfSyncState({user:null});assert.equal(doc.getElementById('pfNodeAddress').textContent,'登录后显示');assert.equal(doc.getElementById('pfNodeKey').textContent,'—');assert.deepEqual(p.errors,[]);
  }finally{p.dom.window.close();}
});

uiTest('batch folder save handles data URL input and saves metadata after both images',async()=>{
  const p=await page();try{
    const written=[];const folder={getFileHandle:async name=>({createWritable:async()=>({write:async data=>written.push({name,data}),close:async()=>{}})})};
    p.w.testFolder=folder;p.run('autoSaveDirectoryHandle={queryPermission:async()=>"granted"};autoSaveInputDirHandle=testFolder;autoSaveOutputDirHandle=testFolder;autoSaveInfoDirHandle=testFolder;');
    p.w.fetch=async()=>({blob:async()=>new Blob(['test'],{type:'image/png'})});
    assert.equal(await p.w.autoSaveImageToFolder('data:image/png;base64,AAAA',{prompt:'sample'},['data:image/png;base64,AAAA'],0),true);
    assert.equal(written.length,3);assert.ok(written[1].data instanceof Blob);assert.match(written[2].name,/\.txt$/);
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

uiTest('admin imports only image models into settings without silently saving them',async()=>{
  const p=await page({preview:false,admin:true});try{
    await p.w.pfOpenSettings();const calls=[];p.w.pfApi=async(url,options)=>{calls.push({url,...options});return {ok:true,models:['gpt-5.6','auto','gpt-image-2','gpt-image-2.5-sunburst']};};
    await p.w.pfImportModels();const value=p.w.document.getElementById('pfImageModels').value;
    assert.match(value,/gpt-image-2.5-sunburst/);assert.doesNotMatch(value,/gpt-5.6|auto/);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/settings/check');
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
