import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { generateCompatibleImage } from '../lib/provider.mjs';
import { createResultStorage,resultUrl } from '../lib/result-storage.mjs';
import { openStore } from '../lib/store.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
test('upstream mode requests URLs for generation and edits and prefers them over inline bytes',async()=>{
  const config={base_url:'https://images.example.test/v1',apiKey:'private-test-key',model:'test',edit_enabled:true,result_storage:'upstream'};
  for(const refs of [[],[{data:png,mime:'image/png',ext:'png'}]]){
    let calls=0;
    const output=await generateCompatibleImage(config,{model:'test',prompt:'cup',size:'1024x1024'},refs,undefined,async(url,opts)=>{
      calls++;
      if(refs.length){const form=await new Response(opts.body,{headers:{'Content-Type':opts.headers['Content-Type']}}).formData();assert.equal(form.get('response_format'),'url');}
      else assert.equal(JSON.parse(opts.body).response_format,'url');
      return {status:200,body:Buffer.from(JSON.stringify({data:[{url:'/images/result.png',b64_json:png.toString('base64')}]}))};
    });
    assert.deepEqual(output,{url:'https://images.example.test/images/result.png'});assert.equal(calls,1);
  }
});

test('HTTP image links returned behind a proxy are upgraded only to the configured HTTPS node',async()=>{
  const config={base_url:'https://images.example.test/v1',apiKey:'private-test-key',model:'test',edit_enabled:true,result_storage:'upstream'};
  for(const refs of [[],[{data:png,mime:'image/png',ext:'png'}]]){
    const calls=[];
    const output=await generateCompatibleImage(config,{model:'test',prompt:'cup',size:'1024x1024'},refs,undefined,async(url,opts)=>{
      calls.push({url,method:opts.method});
      return {status:200,body:Buffer.from(JSON.stringify({data:[{url:'http://images.example.test/images/result.png?signature=test-secret'}]}))};
    });
    assert.deepEqual(output,{url:'https://images.example.test/images/result.png?signature=test-secret'});
    assert.equal(calls.length,1,'never regenerate or download a second image to repair a result link');
    assert.equal(calls[0].method,'POST');
  }
  assert.equal(resultUrl('http://images.example.test:80/images/a.png',config.base_url),'https://images.example.test/images/a.png');
  assert.equal(resultUrl('/images/a.png',config.base_url),'https://images.example.test/images/a.png');
  assert.equal(resultUrl('https://cdn.example.test/a.png?sig=x',config.base_url),'https://cdn.example.test/a.png?sig=x');
  for(const value of ['http://other.example.test/a','http://images.example.test.evil.test/a','http://images.example.test:8080/a','http://u:p@images.example.test/a','http://images.example.test/a#secret','http://127.0.0.1/a','http://169.254.169.254/a','data:image/png;base64,AA==','file:///secret']){
    assert.throws(()=>resultUrl(value,config.base_url),e=>e.code==='RESULT_URL_INVALID'&&/图片/.test(e.message)&&!e.message.includes(value));
  }
  assert.throws(()=>resultUrl('http://images.example.test/a'),e=>e.code==='RESULT_URL_INVALID');
  assert.throws(()=>resultUrl('http://images.example.test/a','http://images.example.test/v1'),e=>e.code==='RESULT_URL_INVALID');
  assert.throws(()=>resultUrl('https://images.example.test:8443/a'),e=>e.code==='RESULT_URL_INVALID');
  assert.throws(()=>resultUrl('http://127.0.0.1/a','https://127.0.0.1/v1'),e=>e.code==='RESULT_URL_INVALID');
});

test('remote and inline results never create image files; media is authenticated and expiry is explicit',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pf-upstream-'));let app,base,auth={},mode='url',fetches=0,clock=1000;
  const requestMedia=async(url,opts)=>{fetches++;assert.ok(['https://cdn.example.test/image.png?signature=secret','https://images.example.test/images/proxy.png'].includes(url));assert.equal(opts.headers?.Authorization,undefined);return {status:200,body:png};};
  let proxyCalls=0;
  const start=async()=>{app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],resultStorageClock:()=>clock,requestMedia,generate:async(config,task,refs)=>{assert.equal(config.result_storage,'upstream');if(task.prompt==='reuse')assert.deepEqual(refs[0].data,png);if(mode==='proxy')return generateCompatibleImage(config,task,refs,undefined,async()=>{proxyCalls++;return {status:200,body:Buffer.from(JSON.stringify({data:[{url:'http://images.example.test/images/proxy.png'}]}))};});return mode==='url'?{url:'https://cdn.example.test/image.png?signature=secret'}:mode==='unsafe'?{url:'https://127.0.0.1/image.png'}:png;}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;};
  const api=async(route,body)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Origin:base,...auth,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,headers:r.headers,data:r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};};
  const submit=async(prompt,referenceIds=[])=>{const r=await api('/api/tasks',{prompt,referenceIds,size:'1024x1024',requestKey:randomUUID()});assert.equal(r.status,201);for(let i=0;i<100;i++){const t=(await api('/api/tasks/'+r.data.id)).data.task;if(!['waiting','running'].includes(t.status))return t;await new Promise(r=>setTimeout(r,10));}throw new Error('task timeout');};
  try{
    await start();const setup=await api('/api/auth/setup',{name:'Admin',email:'test@example.test',password:'test-password-123'});auth={Cookie:setup.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':setup.data.csrf};
    await api('/api/settings',{baseUrl:'https://images.example.test/v1',model:'test',apiKey:'test-key',editEnabled:true});
    const remote=await submit('remote');assert.equal(remote.status,'completed');assert.equal(remote.result_storage,'upstream');const id=remote.result_ids[0];
    assert.deepEqual(await readdir(path.join(dir,'assets')),[]);
    assert.equal((await fetch(base+'/media/'+id)).status,401);assert.equal(fetches,0);
    const media=await api('/media/'+id);assert.deepEqual(media.data,png);assert.equal(media.headers.get('cache-control'),'no-store');
    const assets=(await api('/api/assets')).data.assets;assert.equal(assets[0].storage,'upstream');assert.ok(!JSON.stringify(assets).includes('signature'));assert.ok(!JSON.stringify(assets).includes('source_url'));
    assert.equal((await submit('reuse',[id])).status,'completed');
    await app.close();await start();assert.deepEqual((await api('/media/'+id)).data,png);
    mode='proxy';const proxy=await submit('proxy');assert.equal(proxy.status,'completed');assert.equal(proxy.result_storage,'upstream');assert.equal(proxyCalls,1);
    assert.deepEqual((await api('/media/'+proxy.result_ids[0])).data,png);
    await app.close();await start();assert.deepEqual((await api('/media/'+proxy.result_ids[0])).data,png);assert.equal(proxyCalls,1);assert.deepEqual(await readdir(path.join(dir,'assets')),[]);
    mode='inline';const inline=await submit('inline');assert.equal(inline.status,'completed');assert.equal(inline.result_storage,'transient');assert.deepEqual((await api('/media/'+inline.result_ids[0])).data,png);
    clock+=31*60*1000;const expired=await api('/media/'+inline.result_ids[0]);assert.equal(expired.status,410);assert.match(expired.data.error,/预览.*到期/);
    const again=await submit('inline-again');await app.close();await start();assert.equal((await api('/media/'+again.result_ids[0])).status,410);
    mode='unsafe';const unsafe=await submit('unsafe');assert.equal(unsafe.status,'uncertain');
    assert.deepEqual(await readdir(path.join(dir,'assets')),[]);
  }finally{if(app)await app.close();await rm(dir,{recursive:true,force:true});}
});

test('memory preview budget evicts oldest data without persisting it; remote errors never leak source URLs',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pf-preview-')),store=openStore(dir);
  store.db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?)').run('owner','test@example.test','Tester','unused','admin',0,'2026-10-24','');
  const resultStore=createResultStorage({...store,maxBytes:png.length,request:async()=>({status:200,body:Buffer.from('<html>not an image</html>')})});
  try{
    for(const url of ['https://localhost/a','https://127.0.0.1/a','https://[::1]/a','file:///x','data:image/png;base64,AAAA','https://user:pass@public.example.test/a'])assert.throws(()=>resultUrl(url));
    const first=resultStore.save(png,'first','owner'),second=resultStore.save(png,'second','owner');
    assert.equal(resultStore.view(first).previewAvailable,false);assert.equal(resultStore.view(second).previewAvailable,true);
    await assert.rejects(resultStore.read(first),e=>e.status===410);assert.deepEqual(await resultStore.read(second),png);
    const remote=resultStore.save({url:'https://cdn.example.test/a?signature=private-value'},'remote','owner');
    assert.ok(!remote.source_url.includes('private-value'));assert.equal(resultStore.view(remote).source_url,undefined);
    await assert.rejects(resultStore.read(remote),e=>e.status===502&&!e.message.includes('signature'));
    assert.deepEqual(await readdir(path.join(dir,'assets')),[]);
  }finally{resultStore.close();store.db.close();await rm(dir,{recursive:true,force:true});}
});
