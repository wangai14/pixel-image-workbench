import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApplication } from '../server.mjs';
import { randomUUID } from 'node:crypto';
import { generateCompatibleImage,optimizeCompatiblePrompt,checkCompatibleService } from '../lib/provider.mjs';
import { publicAddress,checkUpstreamUrl,imageInfo,seal,unseal } from '../lib/security.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
test('security primitives reject unsafe URLs and invalid images',()=>{
  for(const address of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.1.1','192.168.1.1','::1','::ffff:127.0.0.1','fc00::1','2002:7f00:1::','2001:0:1::'])assert.equal(publicAddress(address),false,address);
  assert.equal(publicAddress('8.8.8.8'),true);assert.throws(()=>checkUpstreamUrl('http://example.com'));assert.throws(()=>checkUpstreamUrl('https://user:pass@example.com'));assert.throws(()=>imageInfo(Buffer.from('<svg/>')));assert.equal(imageInfo(png).width,1);
  const key=Buffer.alloc(32,17),encrypted=seal('test-only-key',key);assert.ok(!encrypted.includes('test-only-key'));assert.equal(unseal(encrypted,key),'test-only-key');
});

test('compatible adapter separates generation and multipart editing without real network calls',async()=>{
  const calls=[];const request=async(url,opts)=>{calls.push({url,...opts});return {status:200,body:Buffer.from(JSON.stringify({data:[{b64_json:png.toString('base64')}]}))};};
  const cfg={base_url:'https://example.com/v1',apiKey:'test-only',edit_enabled:1},job={model:'test-model',prompt:'test',size:'1024x1024'};
  assert.deepEqual(await generateCompatibleImage(cfg,job,[],undefined,request),png);assert.equal(calls[0].url,'https://example.com/v1/images/generations');assert.equal(JSON.parse(calls[0].body).n,1);
  await generateCompatibleImage(cfg,job,[{data:png,mime:'image/png',ext:'png'}],undefined,request);assert.equal(calls[1].url,'https://example.com/v1/images/edits');assert.match(calls[1].headers['Content-Type'],/^multipart\/form-data; boundary=/);assert.ok(calls[1].body.includes(Buffer.from('name="image"')));
  assert.equal(JSON.parse(calls[0].body).response_format,'b64_json');
  const single=await new Response(calls[1].body,{headers:{'Content-Type':calls[1].headers['Content-Type']}}).formData();
  assert.equal(single.get('response_format'),'b64_json');assert.deepEqual(Buffer.from(await single.get('image').arrayBuffer()),png);
  await generateCompatibleImage({...cfg,base_url:'https://example.com/'},job,[{data:png,mime:'image/png',ext:'png'},{data:png,mime:'image/png',ext:'png'}],undefined,request);
  assert.equal(calls[2].url,'https://example.com/v1/images/edits');
  const multiple=await new Response(calls[2].body,{headers:{'Content-Type':calls[2].headers['Content-Type']}}).formData();
  assert.equal(multiple.get('response_format'),'b64_json');assert.equal(multiple.getAll('image[]').length,2);assert.equal(multiple.has('image'),false);
  for(const file of multiple.getAll('image[]'))assert.deepEqual(Buffer.from(await file.arrayBuffer()),png);
});

test('prompt optimizer uses configured text model and preserves the service boundary',async()=>{
  let call;const request=async(url,options)=>{call={url,...options};return {status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content:'优化后的提示词'}}]}))};};
  assert.equal(await optimizeCompatiblePrompt({base_url:'https://example.com/v1',apiKey:'test-only',text_model:'my-text-model'},'原始描述',request),'优化后的提示词');assert.equal(call.url,'https://example.com/v1/chat/completions');assert.equal(JSON.parse(call.body).model,'my-text-model');
});

test('node check only reads models, distinguishes missing models and hides upstream secrets',async()=>{
  const config={base_url:'https://example.com/',apiKey:'test-secret',model:'image-model'};
  let calls=0;
  const result=await checkCompatibleService(config,async(url,options)=>{
    calls++;assert.equal(url,'https://example.com/v1/models');assert.equal(options.method,undefined);assert.equal(options.body,undefined);
    assert.equal(options.headers.Authorization,'Bearer test-secret');assert.equal(options.timeout,20000);
    return {status:200,body:Buffer.from(JSON.stringify({data:[{id:'image-model'},{id:'second-model'},{id:'image-model'},{id:'test-secret'},{id:'<img onerror=alert(1)>'}]}))};
  });
  assert.equal(calls,1);assert.equal(result.ok,true);assert.equal(result.modelFound,true);assert.deepEqual(result.models,['image-model','second-model']);assert.ok(Number.isFinite(result.latencyMs));assert.ok(result.checkedAt);
  const missing=await checkCompatibleService(config,async()=>({status:200,body:Buffer.from('{"data":[{"id":"another-model"}]}')}));
  assert.equal(missing.ok,true);assert.equal(missing.modelFound,false);
  for(const status of [401,404,500]){
    const failed=await checkCompatibleService(config,async()=>({status,body:Buffer.from('{"error":"test-secret"}')}));
    assert.equal(failed.ok,false);assert.equal(failed.status,status);assert.ok(!JSON.stringify(failed).includes(config.apiKey));
  }
  assert.equal((await checkCompatibleService(config,async()=>({status:200,body:Buffer.from('<html>wrong page</html>')}))).ok,false);
  const failed=await checkCompatibleService(config,async()=>{throw new Error('test-secret');});assert.equal(failed.ok,false);assert.ok(!JSON.stringify(failed).includes(config.apiKey));
});

test('team account, permissions, shared files, durable queue and session lifecycle',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pixelroom-test-'));let calls=0,blocking=false;
  const generatedModels=[];
  const fakeGenerate=async(c,task,refs,signal)=>{calls++;generatedModels.push(task.model);if(blocking)await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));return png;};
  let checks=0;
  let app=createApplication({dataDir:dir,generate:fakeGenerate,checkService:async c=>{checks++;assert.equal(c.base_url,'https://example.com/v1');assert.equal(c.apiKey,'not-a-real-key');return {ok:true,status:200,modelFound:true,models:[c.model],latencyMs:8,checkedAt:new Date().toISOString(),message:'模型目录可访问'};},optimize:async(c,p)=>{assert.equal(c.text_model,'my-text-model');return p+'，柔和光线';}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));let base='http://127.0.0.1:'+app.server.address().port;
  let admin={},member={},assetId,resultId;
  async function request(route,{user={},method='GET',body,headers={}}={}){const h={Origin:base,...(user.cookie?{Cookie:user.cookie,'X-CSRF-Token':user.csrf}:{}),...headers};let payload=body;if(body&&!Buffer.isBuffer(body)){h['Content-Type']='application/json';payload=JSON.stringify(body);}const response=await fetch(base+route,{method,headers:h,body:payload});const type=response.headers.get('content-type')||'';const data=type.includes('application/json')?await response.json():Buffer.from(await response.arrayBuffer());return {status:response.status,data,headers:response.headers};}
  try{
    await t.test('initial administrator is created once; password is hashed; CSRF enforced',async()=>{
      assert.equal((await request('/api/assets')).status,401);
      const r=await request('/api/auth/setup',{method:'POST',body:{name:'Test Admin',email:'admin@example.test',password:'test-only-password'}});assert.equal(r.status,201);admin={cookie:r.headers.get('set-cookie').split(';')[0],csrf:r.data.csrf,id:r.data.user.id};assert.match(r.headers.get('set-cookie'),/HttpOnly/);assert.match(r.headers.get('set-cookie'),/SameSite=Strict/);
      const stored=app.store.db.prepare('SELECT password FROM users WHERE id=?').get(admin.id).password;assert.notEqual(stored,'test-only-password');
      assert.equal((await request('/api/auth/setup',{method:'POST',body:{}})).status,409);assert.equal((await request('/api/settings',{method:'POST',user:admin,headers:{'X-CSRF-Token':'bad'},body:{}})).status,403);assert.equal((await request('/api/settings',{method:'POST',user:admin,headers:{Origin:'https://untrusted.test'},body:{}})).status,403);
    });
    await t.test('member login works; member cannot access administrator settings or create accounts',async()=>{
      assert.equal((await request('/api/members',{method:'POST',user:admin,body:{name:'Test Member',email:'member@example.test',password:'test-member-password'}})).status,201);
      const r=await request('/api/auth/login',{method:'POST',body:{email:'member@example.test',password:'test-member-password'}});assert.equal(r.status,200);member={cookie:r.headers.get('set-cookie').split(';')[0],csrf:r.data.csrf,id:r.data.user.id};assert.equal((await request('/api/settings',{user:member})).status,403);assert.equal((await request('/api/members',{method:'POST',user:member,body:{}})).status,403);
      assert.equal((await request('/api/auth/login',{method:'POST',body:{email:'member@example.test',password:'wrong-password'}})).status,401);
    });
    await t.test('uploads are shared and image downloads require authentication',async()=>{
      const r=await request('/api/assets',{method:'POST',user:member,headers:{'X-File-Name':encodeURIComponent('产品图.png')},body:png});assert.equal(r.status,201);assetId=r.data.asset.id;
      assert.equal((await request('/api/assets',{user:admin})).data.assets[0].id,assetId);assert.equal((await request('/media/'+assetId)).status,401);assert.deepEqual((await request('/media/'+assetId,{user:admin})).data,png);
      assert.equal((await request('/api/assets',{method:'POST',user:member,body:Buffer.from('<script>alert(1)</script>')})).status,400);
    });
    await t.test('API key never returns to clients; endpoint changes require a new key',async()=>{
      assert.equal((await request('/api/tasks',{method:'POST',user:member,body:{prompt:'test'}})).status,409);
      assert.equal((await request('/api/settings/check',{method:'POST',user:admin})).status,409);assert.equal(checks,0);
      for(const baseUrl of ['http://example.com','https://example.com/v1?api_key=test'])assert.equal((await request('/api/settings',{method:'POST',user:admin,body:{baseUrl,model:'test-model',apiKey:'not-a-real-key'}})).status,400);
      const r=await request('/api/settings',{method:'POST',user:admin,body:{teamName:'测试团队',baseUrl:'https://example.com/v1',model:'test-model',imageModels:['alternate-image'],textModel:'my-text-model',apiKey:'not-a-real-key',editEnabled:true}});assert.equal(r.status,200);assert.equal(r.data.configured,true);assert.deepEqual(r.data.imageModels,['test-model','alternate-image']);
      const cfg=await request('/api/settings',{user:admin});assert.ok(!JSON.stringify(cfg.data).includes('not-a-real-key'));assert.equal(cfg.data.hasKey,true);assert.ok(!app.store.db.prepare('SELECT api_key FROM settings').get().api_key.includes('not-a-real-key'));
      assert.equal((await request('/api/settings',{method:'POST',user:admin,body:{baseUrl:'https://other.example.com/v1',model:'test-model'}})).status,400);
    });
    await t.test('team sees node metadata; only an admin with CSRF can check the saved node',async()=>{
      const anonymous=(await request('/api/bootstrap')).data;assert.equal(anonymous.baseUrl,undefined);assert.equal(anonymous.hasKey,undefined);
      const boot=(await request('/api/bootstrap',{user:member})).data;assert.equal(boot.baseUrl,'https://example.com/v1');assert.equal(boot.hasKey,true);assert.ok(!JSON.stringify(boot).includes('not-a-real-key'));
      assert.equal((await request('/api/settings/check',{method:'POST'})).status,401);
      assert.equal((await request('/api/settings/check',{method:'POST',user:member})).status,403);
      assert.equal((await request('/api/settings/check',{method:'POST',user:admin,headers:{'X-CSRF-Token':'bad'}})).status,403);assert.equal(checks,0);
      const r=await request('/api/settings/check',{method:'POST',user:admin,body:{baseUrl:'https://untrusted.test',apiKey:'ignored'}});
      assert.equal(r.status,200);assert.equal(r.data.modelFound,true);assert.equal(checks,1);assert.equal(calls,0);assert.ok(!JSON.stringify(r.data).includes('not-a-real-key'));
    });
    await t.test('original UI is served; optimizer requires login and uses the saved model',async()=>{
      // The page artifact is built from the third-party original file, which is not redistributable.
      if(existsSync(new URL('../public/pixelforge.html',import.meta.url))){
        const page=await request('/preview');assert.equal(page.status,200);assert.match(page.data.toString(),/<title>PixelForge/);assert.match(page.headers.get('content-security-policy'),/script-src 'self'; script-src-attr 'none'/);
      }else t.diagnostic('skipped page serving check: run npm run build:original first');
      assert.equal((await request('/api/prompt-optimize',{method:'POST',body:{prompt:'产品图'}})).status,401);assert.equal((await request('/api/prompt-optimize',{method:'POST',user:member,body:{prompt:'产品图'}})).data.prompt,'产品图，柔和光线');
      assert.equal((await request('/api/tasks',{method:'POST',user:member,body:{prompt:'invalid dimensions',size:'99999x99999',requestKey:randomUUID()}})).status,400);
    });
    await t.test('server generation stores results once; idempotent request is not billed twice',async()=>{
      const data={prompt:'test generation',model:'alternate-image',size:'2048x2048',referenceIds:[assetId],requestKey:randomUUID()};
      assert.equal((await request('/api/tasks',{method:'POST',user:member,body:{...data,model:'not-configured'}})).status,400);assert.equal(calls,0);
      const r=await request('/api/tasks',{method:'POST',user:member,body:data});assert.equal(r.status,201);assert.equal((await request('/api/tasks',{method:'POST',user:member,body:data})).data.id,r.data.id);assert.equal((await request('/api/tasks/'+r.data.id,{user:member})).data.task.size,'2048x2048');assert.equal((await request('/api/tasks/'+r.data.id,{user:member})).data.task.model,'alternate-image');assert.equal((await request('/api/tasks/'+r.data.id)).status,401);
      let task;for(let i=0;i<100;i++){task=(await request('/api/tasks',{user:admin})).data.tasks.find(x=>x.id===r.data.id);if(task.status==='completed')break;await new Promise(r=>setTimeout(r,10));}assert.equal(task.status,'completed');assert.equal(calls,1);resultId=task.result_ids[0];assert.deepEqual((await request('/media/'+resultId,{user:member})).data,png);
      assert.deepEqual(generatedModels,['alternate-image']);
    });
    await t.test('omitted model uses the default and malformed model lists are rejected',async()=>{
      assert.equal((await request('/api/settings',{method:'POST',user:admin,body:{baseUrl:'https://example.com/v1',model:'test-model',imageModels:['bad<script>']}})).status,400);
      const r=await request('/api/tasks',{method:'POST',user:member,body:{prompt:'default model',size:'1024x1024',requestKey:randomUUID()}});assert.equal(r.status,201);
      let task;for(let i=0;i<100;i++){task=(await request('/api/tasks/'+r.data.id,{user:member})).data.task;if(task.status==='completed')break;await new Promise(r=>setTimeout(r,10));}
      assert.equal(task.status,'completed');assert.equal(task.model,'test-model');assert.equal(generatedModels.at(-1),'test-model');
    });
    await t.test('history and sessions survive server restart without base64 cleanup',async()=>{
      await app.close();app=createApplication({dataDir:dir,generate:fakeGenerate});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;
      const list=await request('/api/assets',{user:admin});assert.equal(list.status,200);assert.ok(list.data.assets.some(a=>a.id===resultId));assert.equal((await request('/api/tasks',{user:member})).data.tasks[0].status,'completed');
      assert.deepEqual((await request('/api/bootstrap',{user:member})).data.imageModels,['test-model','alternate-image']);
    });
    await t.test('only owners or admins can cancel; cancellation remains an uncertain upstream outcome',async()=>{
      blocking=true;const r=await request('/api/tasks',{method:'POST',user:admin,body:{prompt:'blocked task',size:'1024x1024',referenceIds:[],requestKey:randomUUID()}});assert.equal(r.status,201);assert.equal((await request('/api/tasks/'+r.data.id+'/cancel',{method:'POST',user:member})).status,403);assert.equal((await request('/api/tasks/'+r.data.id+'/cancel',{method:'POST',user:admin})).status,200);assert.equal((await request('/api/tasks',{user:admin})).data.tasks[0].status,'uncertain');blocking=false;
    });
    await t.test('disabling a member invalidates existing sessions immediately',async()=>{
      assert.equal((await request('/api/members/'+member.id,{method:'PATCH',user:admin,body:{disabled:true}})).status,200);assert.equal((await request('/api/assets',{user:member})).status,401);assert.equal((await request('/api/members/'+admin.id,{method:'PATCH',user:admin,body:{disabled:true}})).status,400);
    });
    await t.test('password changes invalidate previous sessions; logout revokes the new session',async()=>{
      const r=await request('/api/account/password',{method:'POST',user:admin,body:{currentPassword:'test-only-password',newPassword:'new-test-only-password'}});assert.equal(r.status,200);const updated={cookie:r.headers.get('set-cookie').split(';')[0],csrf:r.data.csrf};assert.equal((await request('/api/assets',{user:admin})).status,401);assert.equal((await request('/api/auth/logout',{method:'POST',user:updated})).status,200);assert.equal((await request('/api/assets',{user:updated})).status,401);
    });
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
