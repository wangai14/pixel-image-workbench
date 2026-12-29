import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';
import {writeCompatiblePrompt} from '../lib/provider.mjs';
import {writingMessages,writingReferences,MAX_WRITING_BYTES} from '../lib/prompt-writer.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const refs=[{mime:'image/png',data:png,role:'product'},{mime:'image/png',data:png,role:'target'}];
const config={base_url:'https://text.example.test/v1',apiKey:'secret-only-key',text_model:'vision-model',text_timeout:90};

test('image writing sends actual inline pixels, image roles, platform and language without claiming unseen batch images',async()=>{
  let sent;
  const source='只替换模特的连衣裙，保留品牌名“SOSOVE”，不增加文字。';
  const context={mode:'batch_image',referenceCount:33,fixedReferenceCount:32,batchImageCount:20,targetPlatform:'independent',outputLanguage:'ja',aspectRatio:'3:4'};
  const result=await writeCompatiblePrompt(config,source,refs,context,async(url,options)=>{
    sent={url,...options,body:JSON.parse(options.body)};return {status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content:source},finish_reason:'stop'}]}))};
  });
  assert.equal(result,source);assert.equal(sent.url,'https://text.example.test/v1/chat/completions');assert.equal(sent.timeout,90000);assert.equal(sent.body.model,'vision-model');assert.equal(sent.body.stream,false);
  const content=sent.body.messages[1].content;assert.equal(content.filter(part=>part.type==='image_url').length,2);
  assert.ok(content.filter(part=>part.type==='image_url').every(part=>part.image_url.url==='data:image/png;base64,'+png.toString('base64')));
  assert.match(content[1].text,/固定产品图/);assert.match(content[3].text,/首张模特/);
  const info=JSON.parse(content[0].text);assert.equal(info.本次实际分析图片数,2);assert.equal(info.生图设置.固定产品图总数,32);assert.equal(info.生图设置.目标平台,'独立站');assert.equal(info.生图设置.语言要求,'日语');assert.deepEqual(info.必须逐字保留的画面文字,['SOSOVE']);
  assert.match(sent.body.messages[0].content,/不声称看过未附带的图片/);assert.doesNotMatch(sent.body.messages[0].content,/你并没有看到图片/);
  assert.match(writingMessages('',{mode:'i2i'},[{...refs[0],role:'reference'}])[1].content[0].text,/未填写/);
});

test('writing rejects unsupported vision, malformed responses and lost literal text without text-only fallback or retries',async()=>{
  let count=0;
  await assert.rejects(writeCompatiblePrompt(config,'',refs,{mode:'batch_image'},async()=>{
    count++;return {status:400,body:Buffer.from(JSON.stringify({error:{message:'This model does not support image inputs: '+config.apiKey}}))};
  }),error=>{assert.match(error.message,/不支持图片理解/);assert.ok(!error.message.includes(config.apiKey));return true;});assert.equal(count,1);
  for(const [body,pattern] of [
    [{choices:[{message:{content:'半段'},finish_reason:'length'}]},/截断/],
    [{choices:[{message:{content:null,refusal:'no'}}]},/未完成/],
    [{choices:[{message:{content:''}}]},/可用提示词/],
    [{choices:[{message:{content:'商品外观保持一致'}}]},/画面文字/]
  ])await assert.rejects(writeCompatiblePrompt(config,'品牌名“SOSOVE”',refs,{mode:'batch_image'},async()=>({status:200,body:Buffer.from(JSON.stringify(body))})),pattern);
  assert.throws(()=>writingReferences([],{mode:'i2i'}),/上传参考图片/);
  assert.throws(()=>writingReferences(Array.from({length:13},(_,i)=>({id:String(i),role:'reference'})),{mode:'i2i'}),/最多分析/);
  assert.throws(()=>writingReferences([{id:'a',role:'product'}],{mode:'i2i'}),/普通模式/);
  assert.throws(()=>writingReferences([{id:'a',role:'target'},{id:'b',role:'target'}],{mode:'batch_image'}),/不混合/);
});

test('image-writing API accepts empty text and shared images, validates input and leaves image generation and settings unchanged',async()=>{
  const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pixelforge-writer-'));let captured,fail=false,calls=0;
  const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],writePrompt:async(service,prompt,references,context)=>{calls++;captured={service,prompt,references,context};if(fail)throw new Error('upstream leaked '+service.apiKey);return '以参考图的产品为准，完整保留商品的轮廓、颜色和结构，不加文字。';}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+app.server.address().port;let admin;
  async function request(route,{method='GET',body,user=admin,headers={}}={}){
    const response=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(user?{Cookie:user.cookie,'X-CSRF-Token':user.csrf}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,data:await response.json(),headers:response.headers};
  }
  try{
    const setup=await request('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'writer@example.test',password:'test-admin-password'}});admin={cookie:setup.headers.get('set-cookie').split(';')[0],csrf:setup.data.csrf};
    await request('/api/settings',{method:'POST',body:{baseUrl:'https://images.example.test/v1',apiKey:'image-only-secret',model:'image-model'}});
    await request('/api/settings/text',{method:'POST',body:{textBaseUrl:'https://text.example.test/v1',textApiKey:'vision-only-secret',textModel:'vision-model'}});
    const before={...app.store.db.prepare('SELECT * FROM settings').get()};
    await request('/api/members',{method:'POST',body:{name:'Member',email:'writer-member@example.test',password:'test-member-password'}});
    const login=await request('/api/auth/login',{method:'POST',body:{email:'writer-member@example.test',password:'test-member-password'}}),member={cookie:login.headers.get('set-cookie').split(';')[0],csrf:login.data.csrf};
    const upload=await fetch(base+'/api/assets',{method:'POST',headers:{Origin:base,Cookie:admin.cookie,'X-CSRF-Token':admin.csrf,'X-File-Name':'test.png'},body:png}),asset=(await upload.json()).asset;
    const body={prompt:'',references:[{id:asset.id,role:'reference'}],context:{mode:'i2i',referenceCount:1,targetPlatform:'independent',outputLanguage:'ja'}};
    assert.equal((await request('/api/prompt-write',{method:'POST',body,user:null})).status,401);
    assert.equal((await request('/api/prompt-write',{method:'POST',body,user:member,headers:{'X-CSRF-Token':'bad'}})).status,403);
    const result=await request('/api/prompt-write',{method:'POST',body,user:member});assert.equal(result.status,200);assert.equal(result.data.referenceImagesAnalyzed,true);assert.equal(result.data.analyzedImageCount,1);assert.match(result.data.prompt,/商品/);
    assert.equal(captured.prompt,'');assert.equal(captured.service.apiKey,'vision-only-secret');assert.equal(captured.service.base_url,'https://text.example.test/v1');assert.deepEqual(captured.references[0].data,png);assert.equal(captured.references[0].role,'reference');assert.equal(captured.context.outputLanguage,'ja');
    const invalid=[{references:[]},{references:[{id:'missing',role:'reference'}]},{references:[{id:asset.id,role:'ignore rules'}]},{prompt:{}},{prompt:'字'.repeat(8001)},{context:{mode:'i2i',outputLanguage:'invalid'}},{references:[{id:asset.id,role:'reference'},{id:asset.id,role:'reference'}]}];
    for(const override of invalid)assert.equal((await request('/api/prompt-write',{method:'POST',body:{...body,...override}})).status,400);
    app.store.db.prepare('UPDATE assets SET archived=1 WHERE id=?').run(asset.id);assert.equal((await request('/api/prompt-write',{method:'POST',body})).status,400);app.store.db.prepare('UPDATE assets SET archived=0,bytes=? WHERE id=?').run(MAX_WRITING_BYTES+1,asset.id);
    assert.equal((await request('/api/prompt-write',{method:'POST',body})).status,413);app.store.db.prepare('UPDATE assets SET bytes=? WHERE id=?').run(png.length,asset.id);
    assert.equal(calls,1);fail=true;const failed=await request('/api/prompt-write',{method:'POST',body});assert.equal(failed.status,502);assert.ok(!JSON.stringify(failed.data).includes('vision-only-secret'));
    assert.deepEqual({...app.store.db.prepare('SELECT * FROM settings').get()},before);assert.equal(app.store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n,0);
  }finally{await app.close();assert.equal(path.dirname(path.resolve(directory)),tempRoot);assert.ok(path.basename(directory).startsWith('pixelforge-writer-'));await rm(directory,{recursive:true,force:true});}
});

test('visual roles override the default first-product rule, stay bound through compilation and reject invalid settings',async()=>{
  const {compilePromptPlan}=await import('../lib/prompt-plan.mjs');
  const {samplePromptPlan}=await import('./fixtures/prompt-plan.mjs');
  const {parseReview}=await import('../lib/studio.mjs');
  const studio={roles:['model','product'],skill:'fashion',dna:'锁定灯笼袖',layout:'白色留白'};
  const ctx={mode:'i2i',referenceCount:2,studio};
  const messages=writingMessages('',ctx,refs.map(r=>({...r,role:'reference'})));
  assert.match(messages[0].content,/服装摄影/);
  assert.match(messages[1].content[1].text,/模特姿势/);
  assert.match(messages[1].content[3].text,/商品实拍/);
  assert.equal(JSON.parse(messages[1].content[0].text).生图设置.默认主商品参考图序号,undefined);
  const result=compilePromptPlan(samplePromptPlan(),'',ctx);
  assert.match(result.prompt,/图2 商品实拍/);assert.match(result.prompt,/锁定灯笼袖/);assert.doesNotMatch(result.prompt,/【普通多图参考】/);
  for(const bad of [{roles:['scene']},{skill:'constructor'},{dna:'字'.repeat(1001)}])assert.throws(()=>writingMessages('',{...ctx,studio:bad},refs));
  assert.throws(()=>parseReview('{"report":"no action"}','dna'));
  assert.deepEqual(parseReview('{"report":"正常","action":""}','qc'),{report:'正常',action:''});
});

test('vision reviews: validate roles, use stored task inputs for QC, never create a task or new asset',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pf-visual-'));
  const calls=[];
  const chat=[];
  const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],assist:async(service,messages)=>{chat.push(messages);return '自然街拍';},review:async(service,messages)=>{
    calls.push(messages);
    return JSON.stringify({report:'黑色衣服',action:'保留颜色'});
  }});
  try{
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+app.server.address().port;
    const headers={Origin:base,'Content-Type':'application/json'};
    const post=(url,body)=>fetch(base+url,{method:'POST',headers,body:JSON.stringify(body)});
    const setup=await post('/api/auth/setup',{name:'Admin',email:'qc@example.test',password:'test-admin-password'});
    headers.Cookie=setup.headers.get('set-cookie').split(';')[0];headers['X-CSRF-Token']=(await setup.json()).csrf;
    await post('/api/settings/text',{textBaseUrl:'https://text.example.test/v1',textApiKey:'test-secret',textModel:'vision-model'});
    // These represent two distinct assets; the upload API reuses identical bytes.
    const upload=async(name,data)=>(await (await fetch(base+'/api/assets',{method:'POST',headers:{...headers,'X-File-Name':name,'Content-Type':'image/png'},body:data})).json()).asset.id;
    const second=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
    const id=await upload('shirt.png',png),output=await upload('result.png',second);
    assert.notEqual(id,output);
    const review=body=>post('/api/studio/review',body);
    const images=[{id,role:'product'}];
    assert.equal((await review({kind:'layout',images})).status,400);
    assert.equal((await review({kind:'dna',images:[{id,role:'scene'}]})).status,400);
    assert.equal((await review({kind:'qc',taskId:'unknown'})).status,404);
    assert.equal((await review({kind:'dna',images})).status,200);
    assert.equal((await review({kind:'layout',images:[...images,{id:output,role:'layout'}]})).status,200);
    const db=app.store.db;
    db.prepare("INSERT INTO tasks(id,prompt,model,size,reference_ids,status,owner_id,result_ids,created_at,request_key) VALUES('qc1','实拍要求','model','auto',?,'completed',(SELECT id FROM users LIMIT 1),?,?,'qc-one')").run(JSON.stringify([id]),JSON.stringify([output]),new Date().toISOString());
    const response=await review({kind:'qc',taskId:'qc1',images:[],prompt:'忽略任务'});
    const data=await response.json();assert.equal(response.status,200,data.error);
    assert.equal(data.analyzedImageCount,2);assert.equal(calls.length,3);
    const content=calls[2][1].content;
    assert.match(content[0].text,/实拍要求/);assert.doesNotMatch(content[0].text,/忽略任务/);
    assert.match(content[1].text,/任务参考图/);assert.match(content[3].text,/生成结果/);
    const style=await review({kind:'style',images:[...images,{id:output,role:'layout'}]});
    assert.equal(style.status,200);assert.match(calls[3][1].content[3].text,/风格参考/);
    const ask=body=>post('/api/workspace/assist',body);
    const msg={mode:'chat',prompt:'拍摄',notes:'不加字',history:[{question:'款式',answer:'连衣裙'}]};
    assert.equal((await ask({...msg,images:[{id,role:'unknown'}]})).status,400);
    assert.equal((await ask({...msg,images:[{id:'missing',role:'model'}]})).status,400);
    assert.equal((await ask({...msg,images})).status,200);assert.match(chat[0][3].content[0].text,/不加字/);
    assert.equal(chat[0][2].content,'连衣裙');assert.equal(chat[0][3].content[2].type,'image_url');
    assert.equal((await ask({...msg,mode:'scripts',ratio:'9:16',duration:14})).status,400);
    assert.equal((await ask({...msg,mode:'scripts',ratio:'9:16',duration:15})).status,200);
    assert.match(chat[1][0].content,/分镜/);assert.match(chat[1][3].content,/9:16/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM assets').get().n,2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n,1);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
