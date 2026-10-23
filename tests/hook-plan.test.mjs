import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizationContext,optimizationMessages} from '../lib/prompt-optimizer.mjs';
import {compilePromptPlan,normalizePromptPlan,planningMessages} from '../lib/prompt-plan.mjs';
import {hookExample,hookFixture} from './fixtures/hook-plan.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';
import {hookConstraints} from '../lib/hook-plan.mjs';
import {createApplication} from '../server.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const context={creativeGoal:'hook',mode:'i2i',referenceCount:1,outputLanguage:'ja',aspectRatio:'3:4',resolution:'1K'};
test('hook intent keeps editable analysis, explicit Thai and exact requested dimensions despite a Japanese picker default',()=>{
  assert.equal(optimizationContext(context).creativeGoal,'hook');
  const result=compilePromptPlan(hookFixture(),hookExample,context);
  assert.equal(normalizePromptPlan(result.plan).hook.mainHook,result.plan.hook.mainHook);
  assert.deepEqual(result.generation,{outputLanguage:'th',size:'750x1000',aspectRatio:'3:4'});
  assert.match(result.prompt,/图片新增文案语言：泰语/);assert.doesNotMatch(result.prompt,/图片新增文案语言：日语/);
  assert.match(result.prompt,/右下角/);assert.match(result.prompt,/750x1000/);assert.match(result.prompt,/CGI/);
  const messages=planningMessages(hookExample,context,[{role:'reference',mime:'image/png',data:Buffer.from('pixels')}]);
  assert.match(messages[0].content,/"hook"/);assert.match(messages[1].content.filter(p=>p.type==='text').map(p=>p.text).join('\n'),/750x1000/);
  assert.match(optimizationMessages(hookExample,context)[0].content,/噱头/);
});

test('the actual hook APIs return analysis and request overrides without changing team settings, then generation receives the adopted values',async()=>{
  const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pf-hook-'));let generated,calls=0;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
  const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],planPrompt:async(_service,_prompt,refs,c)=>{calls++;assert.equal(refs.length,1);assert.equal(c.creativeGoal,'hook');return hookFixture();},generate:async(_service,task)=>{generated=task;return png;}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+app.server.address().port;let headers={Origin:base,'Content-Type':'application/json'};
  async function post(route,body){const r=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
  try{
    const setup=await post('/api/auth/setup',{name:'Hook test',email:'hook@example.test',password:'test-only-password'});headers.Cookie=setup.headers.get('set-cookie').split(';')[0];headers['X-CSRF-Token']=setup.data.csrf;
    await post('/api/settings',{baseUrl:'https://images.example.test/v1',apiKey:'test-only-key',model:'test-image',editEnabled:true});await post('/api/settings/text',{textBaseUrl:'https://text.example.test/v1',textApiKey:'text-test-key',textModel:'test-vision'});
    const before={...app.store.db.prepare('SELECT * FROM settings').get()};
    const up=await fetch(base+'/api/assets',{method:'POST',headers:{Origin:base,Cookie:headers.Cookie,'X-CSRF-Token':headers['X-CSRF-Token'],'X-File-Name':'product.png'},body:png}),asset=(await up.json()).asset;
    const body={format:'plan',prompt:hookExample,context,references:[{id:asset.id,role:'reference'}]};
    const planned=await post('/api/prompt-write',body);assert.equal(planned.status,200);assert.equal(planned.data.plan.hook.region,'泰国');assert.equal(planned.data.generation.outputLanguage,'th');
    const compiled=await post('/api/prompt-plan/compile',{plan:planned.data.plan,prompt:hookExample,context});assert.equal(compiled.status,200);assert.equal(compiled.data.usesAI,false);assert.equal(calls,1);
    assert.deepEqual({...app.store.db.prepare('SELECT * FROM settings').get()},before);
    const task=await post('/api/tasks',{prompt:compiled.data.prompt,model:'test-image',...compiled.data.generation,referenceIds:[asset.id],requestKey:'hook-api-test-request-1234'});assert.equal(task.status,201);
    for(let i=0;i<50&&!generated;i++)await new Promise(r=>setTimeout(r,10));assert.equal(generated.output_language,'th');assert.equal(generated.size,'750x1000');assert.match(generated.prompt,/右下角/);
  }finally{await app.close();assert.equal(path.dirname(path.resolve(directory)),tempRoot);assert.ok(path.basename(directory).startsWith('pf-hook-'));await rm(directory,{recursive:true,force:true});}
});
test('hook plans reject missing analysis, Chinese consumer copy, added prices and dimensions invented by the planner',()=>{
  assert.throws(()=>compilePromptPlan(samplePromptPlan(),hookExample,context),/噱头.*拆解|噱头.*解析/);
  const chinese=hookFixture();chinese.shot.headline='中文标题';assert.throws(()=>compilePromptPlan(chinese,hookExample,context),/中文/);
  const price=hookFixture();price.shot.body='ราคา 99 บาท';assert.throws(()=>compilePromptPlan(price,hookExample,context),/价格/);
  const invented=hookFixture();invented.hook.requestedSize='2048x2048';assert.throws(()=>compilePromptPlan(invented,hookExample,context),/尺寸/);
  assert.throws(()=>compilePromptPlan(hookFixture(),hookExample.replace('750*1000','9999*1000'),context),/尺寸/);
  const noSize=hookConstraints('绿色背景，泰国地区，不用泰语',{...context,outputLanguage:'en'});
  assert.equal(noSize.outputLanguage,'en');assert.equal(noSize.size,undefined);
});
