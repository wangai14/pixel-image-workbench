import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApplication } from '../server.mjs';
import { optimizeCompatiblePrompt,writeCompatiblePrompt,planCompatiblePrompt } from '../lib/provider.mjs';
import { checkTextUpstreamUrl,checkUpstreamUrl,safeTextRequest } from '../lib/security.mjs';

test('text HTTP transport accepts public custom ports while private targets and image HTTP stay blocked',async()=>{
  assert.equal(checkTextUpstreamUrl('http://8.8.8.8:8788/v1').port,'8788');
  assert.throws(()=>checkUpstreamUrl('http://8.8.8.8:8788/v1'));
  for(const target of ['http://127.0.0.1:8788/v1','http://10.0.0.1/v1','http://[::1]/v1','http://localhost/v1','ftp://8.8.8.8/v1','http://user:password@8.8.8.8/v1','http://8.8.8.8/v1?key=test','http://8.8.8.8/v1#fragment']){
    assert.throws(()=>checkTextUpstreamUrl(target));await assert.rejects(safeTextRequest(target));
  }
});

test('independent text settings keep image credentials separate and enforce admin permissions',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pixelforge-text-'));const calls=[];let failOptimize=false;
  const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],optimize:async(config,prompt,context)=>{calls.push({config,prompt,context});if(failOptimize)throw new Error('upstream echoed text-only-secret');return '优化后的陶瓷杯提示词';},checkTextService:async(config)=>({ok:true,modelFound:true,status:200,models:[config.text_model,'text-other'],message:'文字模型目录可访问',latencyMs:1,checkedAt:new Date().toISOString()})});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
  async function request(route,{method='GET',user={},body,headers={}}={}){
    const response=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(user.cookie?{Cookie:user.cookie,'X-CSRF-Token':user.csrf}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,data:await response.json(),headers:response.headers};
  }
  try{
    const setup=await request('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'text-admin@example.test',password:'test-only-password'}});
    const admin={cookie:setup.headers.get('set-cookie').split(';')[0],csrf:setup.data.csrf};
    const image={baseUrl:'https://images.example.test/v1',model:'image-model',apiKey:'image-only-secret',editEnabled:true};
    assert.equal((await request('/api/settings',{method:'POST',user:admin,body:image})).status,200);
    const original=app.store.db.prepare('SELECT base_url,api_key,model FROM settings').get();
    const text={textBaseUrl:'http://8.8.8.8:8788/v1',textModel:'text-custom',textApiKey:'text-only-secret',textTimeout:120,textModels:['text-custom','text-other']};
    const saved=await request('/api/settings/text',{method:'POST',user:admin,body:text});assert.equal(saved.status,200);assert.equal(saved.data.textConfigured,true);assert.equal(saved.data.textTimeout,120);
    assert.deepEqual(app.store.db.prepare('SELECT base_url,api_key,model FROM settings').get(),original);
    assert.ok(!app.store.db.prepare('SELECT text_api_key FROM settings').get().text_api_key.includes(text.textApiKey));
    const settings=(await request('/api/settings',{user:admin})).data;assert.equal(settings.textBaseUrl,text.textBaseUrl);assert.equal(settings.hasTextKey,true);assert.equal(settings.textTimeout,120);assert.deepEqual(settings.textModels,text.textModels);assert.ok(!JSON.stringify(settings).includes(text.textApiKey));assert.ok(!JSON.stringify(settings).includes(image.apiKey));
    assert.equal((await request('/api/settings/text',{method:'POST',user:admin,body:{...text,textApiKey:'',textBaseUrl:'http://1.1.1.1:8788/v1'}})).status,400);
    assert.equal((await request('/api/settings/text',{method:'POST',user:admin,body:{...text,textBaseUrl:'http://127.0.0.1:8788/v1'}})).status,400);
    assert.equal((await request('/api/settings/text',{method:'POST',user:admin,body:{...text,textTimeout:0}})).status,400);
    assert.equal((await request('/api/settings/text',{method:'POST',user:admin,body:{...text,textApiKey:'',textTimeout:90}})).status,200);
    await request('/api/members',{method:'POST',user:admin,body:{name:'Member',email:'text-member@example.test',password:'test-member-password'}});
    const login=await request('/api/auth/login',{method:'POST',body:{email:'text-member@example.test',password:'test-member-password'}});
    const member={cookie:login.headers.get('set-cookie').split(';')[0],csrf:login.data.csrf};
    assert.equal((await request('/api/settings/text',{method:'POST',user:member,body:text})).status,403);
    const result=await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'陶瓷杯'}});assert.equal(result.data.prompt,'优化后的陶瓷杯提示词');
    assert.equal(calls[0].config.base_url,text.textBaseUrl);assert.equal(calls[0].config.apiKey,text.textApiKey);assert.equal(calls[0].config.text_model,text.textModel);assert.equal(calls[0].config.text_timeout,90);
    assert.equal((await request('/api/bootstrap',{user:member})).data.textTimeout,90);
    const context={imageModel:'image-model',mode:'i2i',referenceCount:1,aspectRatio:'4:5',resolution:'2K'};
    const contextual=await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'保留参考图中的商品',context}});
    assert.equal(contextual.status,200);assert.deepEqual(calls[1].context,context);assert.equal(contextual.data.referenceImagesAnalyzed,false);
    for(const invalid of [{...context,imageModel:'not-configured'},{...context,referenceCount:-1},{...context,referenceCount:'1'},{...context,aspectRatio:'bad'},{...context,resolution:'8K'}]){
      assert.equal((await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'产品图',context:invalid}})).status,400);
    }
    assert.equal((await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'字'.repeat(8001)}})).status,400);
    const missing=await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'杯身文字“Tea & Joy 02”必须保留'}});
    assert.equal(missing.status,502);assert.match(missing.data.error,/画面文字/);
    assert.equal((await request('/api/settings/text/check',{method:'POST'})).status,401);
    assert.equal((await request('/api/settings/text/check',{method:'POST',user:member})).status,403);
    assert.equal((await request('/api/settings/text/check',{method:'POST',user:admin,headers:{'X-CSRF-Token':'bad'}})).status,403);
    const check=await request('/api/settings/text/check',{method:'POST',user:admin});assert.equal(check.status,200);assert.equal(check.data.ok,true);assert.equal(check.data.model,text.textModel);
    const models=await request('/api/settings/text/models',{method:'POST',user:admin});assert.equal(models.status,200);assert.deepEqual(models.data.models,text.textModels);
    failOptimize=true;const failed=await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'产品图'}});assert.equal(failed.status,502);assert.ok(!JSON.stringify(failed.data).includes(text.textApiKey));
    assert.deepEqual(app.store.db.prepare('SELECT base_url,api_key,model FROM settings').get(),original);
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('text adapter sends a non-streaming request with the configured timeout',async()=>{
  let sent;const output=await optimizeCompatiblePrompt({base_url:'http://8.8.8.8:8788/v1',apiKey:'test-only-key',text_model:'deepseek-v4.1-flash',text_timeout:90},'陶瓷杯',async(url,options)=>{sent={url,...options};return {status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content:'白底陶瓷杯'}}]}))};});
  assert.equal(output,'白底陶瓷杯');assert.equal(sent.url,'http://8.8.8.8:8788/v1/chat/completions');assert.equal(sent.timeout,90000);assert.ok(sent.signal);assert.equal(JSON.parse(sent.body).stream,false);
});

test('account restriction 403/11140 is actionable across text entry points without retrying or exposing credentials',async()=>{
  const config={base_url:'https://text.example.test/v1',apiKey:'private-test-key',text_model:'text-model'};
  const context={creativeGoal:'marketing'},refs=[{role:'reference',mime:'image/png',data:Buffer.from('fixture-only')}];
  const entryPoints=[
    request=>optimizeCompatiblePrompt(config,'商品主图',request,context),
    request=>writeCompatiblePrompt(config,'商品主图',refs,context,request),
    request=>planCompatiblePrompt(config,'商品主图',refs,context,request)
  ];
  for(const payload of [
    {error:{message:'upstream 403: '+JSON.stringify({code:11140,displayMsg:{en:'Your account has been restricted due to unusual activity'}})+' Bearer '+config.apiKey}},
    {code:11140,msg:'request illegal'},
    {error:{code:11140,message:'request illegal'}}
  ])for(const invoke of entryPoints){
    let calls=0;
    await assert.rejects(invoke(async()=>{calls++;return {status:403,body:Buffer.from(JSON.stringify(payload))};}),error=>{
      assert.match(error.message,/账号受限（11140）/);
      assert.match(error.message,/管理端/);assert.match(error.message,/申诉|解限/);
      assert.doesNotMatch(error.message,/private-test-key|upstream 403:|请核对模型和接口权限/);
      return true;
    });
    assert.equal(calls,1);
  }
  await assert.rejects(optimizeCompatiblePrompt(config,'商品主图',async()=>({status:403,body:Buffer.from(JSON.stringify({error:{message:'Invalid API key'}}))})),error=>{
    assert.match(error.message,/Invalid API key/);assert.doesNotMatch(error.message,/账号受限/);return true;
  });
});
