import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';
import {planCompatiblePrompt} from '../lib/provider.mjs';
import {normalizePromptPlan,compilePromptPlan,planningMessages} from '../lib/prompt-plan.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';
import {suiteFixture} from './fixtures/suite-plan.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const config={base_url:'https://vision.example.test/v1',apiKey:'plan-only-secret',text_model:'vision-model'};
const refs=[{mime:'image/png',data:png,role:'reference'}];

test('vision planning sends real pixels and produces a validated editable plan without an additional AI compilation request',async()=>{
  const expected=samplePromptPlan();let calls=0,sent;
  const result=await planCompatiblePrompt(config,'不加文字',refs,{mode:'i2i',referenceCount:1,targetPlatform:'independent',outputLanguage:'ja'},async(_url,options)=>{
    calls++;sent=JSON.parse(options.body);return {status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content:'```json\n'+JSON.stringify(expected)+'\n```'},finish_reason:'stop'}]}))};
  });
  assert.deepEqual(result,expected);assert.equal(calls,1);assert.equal(sent.model,'vision-model');assert.ok(sent.messages[1].content.some(part=>part.type==='image_url'&&part.image_url.url.endsWith(png.toString('base64'))));
  assert.match(sent.messages[0].content,/商品颜色不放进背景配色里随意改变/);assert.match(sent.messages[0].content,/copyMode=none/);
  const compiled=compilePromptPlan(result,'不加文字',{targetPlatform:'independent',outputLanguage:'ja',aspectRatio:'3:4'});
  assert.match(compiled.prompt,/外观与几何锚点：红色杯身/);assert.match(compiled.prompt,/画布比例：3:4/);assert.match(compiled.prompt,/图片新增文案语言：日语/);assert.equal(calls,1);
});

test('plan compilation preserves source constraints, quoted text, batch identity and explicit no-text rules',()=>{
  const source='只替换衣服，保留品牌名“SOSOVE”，不加文字。';
  const result=compilePromptPlan(samplePromptPlan(),source,{mode:'batch_image',referenceCount:2,fixedReferenceCount:1,batchImageCount:3,aspectRatio:'4:5',outputLanguage:'ja'});
  assert.ok(result.prompt.includes(source));assert.match(result.prompt,/原始需求及禁止项优先/);assert.match(result.prompt,/不添加任何新标题/);assert.match(result.prompt,/不能把首张模特特征套给所有任务/);assert.doesNotMatch(result.prompt,/字体与字号层级/);
  const withCopy=samplePromptPlan();Object.assign(withCopy.shot,{copyMode:'specified',textShare:20,copyArea:'右侧上部',headline:'Tea & Joy 02',subtitle:'',body:''});
  assert.match(compilePromptPlan(withCopy,'标题“Tea & Joy 02”',{outputLanguage:'ja'}).prompt,/主标题：Tea & Joy 02/);
  assert.throws(()=>compilePromptPlan(withCopy,'不要添加任何可见文字'),/不新增文字/);
  const edited=samplePromptPlan();edited.design.background='背景改为暖白，保留商品红色';assert.match(compilePromptPlan(edited).prompt,/背景改为暖白/);assert.match(compilePromptPlan(edited).prompt,/红色杯身/);
  assert.match(compilePromptPlan(edited).prompt,/占比以各自数值字段为准/);assert.match(compilePromptPlan(edited).prompt,/背景颜色以“背景设计”为准/);
});

test('invalid or incomplete plans fail clearly instead of producing plausible placeholder plans',async()=>{
  for(const value of [null,[],{},'not json',{...samplePromptPlan(),version:2},{...samplePromptPlan(),product:{}}])assert.throws(()=>normalizePromptPlan(value),error=>error.status===400);
  for(const mutate of [p=>{p.shot.productShare=95;p.shot.textShare=20;},p=>p.shot.textShare=20,p=>p.shot.headline='未经允许的标题',p=>p.product.description='',p=>p.design.safeMargin='5%',p=>p.shot.copyMode='unknown',p=>p.product.anchors='a'.repeat(501)]){
    const plan=samplePromptPlan();mutate(plan);assert.throws(()=>normalizePromptPlan(plan),error=>error.status===400);
  }
  await assert.rejects(planCompatiblePrompt(config,'',refs,{},async()=>({status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content:'一段普通提示词'}}]}))})),error=>error.status===502);
  await assert.rejects(planCompatiblePrompt(config,'',refs,{},async()=>({status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify(samplePromptPlan())},finish_reason:'length'}]}))})),/截断/);
  assert.match(planningMessages('',{},refs)[0].content,/单图只设一个主要目标与卖点/);
});

test('plan API enforces authentication, compiles edited plans locally, and leaves existing settings and generation tasks intact',async()=>{
  const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pixelforge-plans-'));let calls=0,broken=false;
  const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],planPrompt:async(_service,_prompt,_references,context)=>{calls++;if(broken)return {version:1};return context.creativeGoal==='suite'?suiteFixture():samplePromptPlan();}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+app.server.address().port;let admin;
  async function post(route,body,user=admin,extra={}){const response=await fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...(user?{Cookie:user.cookie,'X-CSRF-Token':user.csrf}:{}),...extra},body:JSON.stringify(body)});return {status:response.status,data:await response.json(),headers:response.headers};}
  try{
    const setup=await post('/api/auth/setup',{name:'Admin',email:'plan@example.test',password:'test-only-password'});admin={cookie:setup.headers.get('set-cookie').split(';')[0],csrf:setup.data.csrf};
    await post('/api/settings/text',{textBaseUrl:config.base_url,textApiKey:config.apiKey,textModel:config.text_model});
    const before={...app.store.db.prepare('SELECT * FROM settings').get()};
    const upload=await fetch(base+'/api/assets',{method:'POST',headers:{Origin:base,Cookie:admin.cookie,'X-CSRF-Token':admin.csrf,'X-File-Name':'cup.png'},body:png}),asset=(await upload.json()).asset;
    const body={prompt:'不加文字',format:'plan',references:[{id:asset.id,role:'reference'}],context:{mode:'i2i',referenceCount:1,aspectRatio:'3:4',outputLanguage:'ja'}};
    const result=await post('/api/prompt-write',body);assert.equal(result.status,200);assert.equal(result.data.referenceImagesAnalyzed,true);assert.equal(result.data.plan.version,1);assert.match(result.data.prompt,/商品与保真要求/);assert.equal(calls,1);
    const edited=structuredClone(result.data.plan);edited.design.background='暖白色背景';const compileBody={plan:edited,prompt:body.prompt,context:body.context};
    assert.equal((await post('/api/prompt-plan/compile',compileBody,null)).status,401);assert.equal((await post('/api/prompt-plan/compile',compileBody,admin,{'X-CSRF-Token':'bad'})).status,403);
    const compiled=await post('/api/prompt-plan/compile',compileBody);assert.equal(compiled.status,200);assert.equal(compiled.data.usesAI,false);assert.match(compiled.data.prompt,/暖白色背景/);assert.equal(calls,1);
    edited.shot.textShare=70;assert.equal((await post('/api/prompt-plan/compile',{...compileBody,plan:edited})).status,400);assert.equal(calls,1);
    assert.equal((await post('/api/prompt-write',{...body,format:'invalid'})).status,400);assert.equal(calls,1);
    const suiteBody={...body,prompt:'保留商品',context:{...body.context,creativeGoal:'suite',goalOptions:{suiteCount:3,colors:'红色、白色、黑色',marketingStyle:'brand'}}};
    const suite=await post('/api/prompt-write',suiteBody);assert.equal(suite.status,200);assert.equal(suite.data.plan.version,2);assert.equal(suite.data.prompts.length,3);assert.equal(calls,2);
    assert.equal(new Set(suite.data.prompts.map(item=>item.prompt)).size,3);assert.ok(suite.data.prompts.every(item=>item.prompt.includes('保留商品')));
    const suitePlan=structuredClone(suite.data.plan);suitePlan.shots[1].scene='换成更清楚的杯耳近景';const suiteCompile=await post('/api/prompt-plan/compile',{plan:suitePlan,prompt:suiteBody.prompt,context:suiteBody.context});
    assert.equal(suiteCompile.status,200);assert.equal(suiteCompile.data.usesAI,false);assert.match(suiteCompile.data.prompts[1].prompt,/更清楚的杯耳/);assert.equal(calls,2);
    assert.equal((await post('/api/prompt-write',{...body,context:{...body.context,creativeGoal:'size'}})).status,400);assert.equal(calls,2);
    broken=true;const failed=await post('/api/prompt-write',body);assert.equal(failed.status,502);assert.ok(!JSON.stringify(failed.data).includes(config.apiKey));
    assert.deepEqual({...app.store.db.prepare('SELECT * FROM settings').get()},before);assert.equal(app.store.db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n,0);
  }finally{await app.close();assert.equal(path.dirname(path.resolve(directory)),tempRoot);assert.ok(path.basename(directory).startsWith('pixelforge-plans-'));await rm(directory,{recursive:true,force:true});}
});
