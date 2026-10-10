import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes,randomUUID } from 'node:crypto';
import { generateCompatibleImage,checkCompatibleService } from '../lib/provider.mjs';
import { geminiImageConfig } from '../lib/image-protocol.mjs';
import { updatedImageNodes,selectImageNode } from '../lib/image-nodes.mjs';
import { safeGeminiRequest,checkGeminiUpstreamUrl,unseal } from '../lib/security.mjs';
import { createApplication } from '../server.mjs';

const model='gemini-3.1-flash-image';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
const config={base_url:'https://cpa.example.test/v1',apiKey:'test-only-key',protocol:'gemini',edit_enabled:true};
const task={model,prompt:'白色背景上的陶瓷杯',size:'auto',resolution:'2K',aspect_ratio:'16:9'};
const response=json=>({status:200,body:Buffer.from(JSON.stringify(json))});

test('Gemini uses native generateContent with references, resolution and ratio; GPT keeps images protocol',async()=>{
  const calls=[];
  const request=async(url,options)=>{calls.push({url,...options});return response({candidates:[{content:{parts:[{thought:true,inlineData:{mimeType:'image/png',data:Buffer.from('ignore').toString('base64')}},{text:'完成'},{inlineData:{mimeType:'image/png',data:png.toString('base64')}}]}}]});};
  const refs=[{data:png,mime:'image/png',ext:'png'},{data:png,mime:'image/png',ext:'png'}];
  assert.deepEqual(await generateCompatibleImage(config,task,refs,undefined,request),png);
  assert.equal(calls[0].url,'https://cpa.example.test/v1beta/models/'+model+':generateContent');
  assert.equal(calls[0].headers.Authorization,'Bearer test-only-key');
  const payload=JSON.parse(calls[0].body);
  assert.deepEqual(payload.generationConfig,{responseModalities:['TEXT','IMAGE'],imageConfig:{imageSize:'2K',aspectRatio:'16:9'}});
  assert.equal(payload.contents[0].parts[0].text,task.prompt);assert.equal(payload.contents[0].parts.length,3);
  for(const part of payload.contents[0].parts.slice(1))assert.deepEqual(Buffer.from(part.inlineData.data,'base64'),png);
  for(const suffix of ['','/v1','/v1beta/'])await generateCompatibleImage({...config,protocol:'auto',base_url:'https://cpa.example.test'+suffix},task,[],undefined,request);
  assert.ok(calls.every(c=>c.url===calls[0].url));
  let gptURL;await generateCompatibleImage({...config,protocol:'auto'},{...task,model:'gpt-image-2.5-sunburst'},[],undefined,async url=>{gptURL=url;return response({data:[{b64_json:png.toString('base64')}]});});
  assert.equal(gptURL,'https://cpa.example.test/v1/images/generations');
  let forcedURL;await generateCompatibleImage({...config,protocol:'openai-images'},task,[],undefined,async url=>{forcedURL=url;return response({data:[{b64_json:png.toString('base64')}]});});
  assert.equal(forcedURL,gptURL);
});

test('Gemini classifies auth errors, safety blocks, text-only and uncertain responses without retrying',async()=>{
  for(const status of [401,403,429,500]){
    let calls=0;
    await assert.rejects(generateCompatibleImage(config,task,[],undefined,async()=>{calls++;return {status,body:Buffer.from('{"error":{"message":"upstream failure"}}')};}),e=>e.message.includes('HTTP '+status)&&e.definitive===(status<500));
    assert.equal(calls,1);
  }
  await assert.rejects(generateCompatibleImage(config,task,[],undefined,async()=>response({promptFeedback:{blockReason:'SAFETY'}})),e=>e.definitive&&/SAFETY/.test(e.message));
  await assert.rejects(generateCompatibleImage(config,task,[],undefined,async()=>response({candidates:[{finishReason:'STOP',content:{parts:[{text:'No image'}]}}]})),e=>e.definitive&&/没有返回图片/.test(e.message));
  await assert.rejects(generateCompatibleImage(config,task,[],undefined,async()=>({status:200,body:Buffer.from('<html/>')})),e=>!e.definitive);
  await assert.rejects(generateCompatibleImage(config,task,[],undefined,async()=>({status:524,body:Buffer.from('<html>Proxy timeout</html>')})),e=>!e.definitive&&/HTTP 524/.test(e.message));
  let called=false;await assert.rejects(generateCompatibleImage({...config,edit_enabled:false},task,[{data:png,mime:'image/png'}],undefined,async()=>{called=true;}),e=>e.definitive);assert.equal(called,false);
  const controller=new AbortController();controller.abort();await assert.rejects(generateCompatibleImage(config,task,[],controller.signal,async(url,opts)=>{opts.signal.throwIfAborted();}),e=>e.name==='AbortError');
  assert.deepEqual(await generateCompatibleImage(config,task,[],undefined,async()=>response({candidates:[{content:{parts:[{inline_data:{mime_type:'image/png',data:png.toString('base64')}}]}}]})),png);
});

test('Gemini handles Auto and rounded standard ratios and rejects unsupported custom proportions before submission',()=>{
  assert.deepEqual(geminiImageConfig({size:'auto'}),{imageSize:'1K'});
  assert.deepEqual(geminiImageConfig({size:'1792x1024',resolution:'1K'}),{imageSize:'1K',aspectRatio:'16:9'});
  assert.deepEqual(geminiImageConfig({size:'4096x4096'}),{imageSize:'4K',aspectRatio:'1:1'});
  assert.throws(()=>geminiImageConfig({size:'1000x700'}),e=>e.definitive);
});

test('CPA nodes support public custom ports while private and credential-bearing targets remain blocked',async()=>{
  assert.equal(checkGeminiUpstreamUrl('http://8.8.8.8:8317/v1').port,'8317');
  for(const target of ['http://127.0.0.1:8317/v1','http://10.0.0.1/v1','http://[::1]/v1','http://localhost/v1','http://user:pass@example.test/v1','https://example.test/v1?key=secret'])await assert.rejects(safeGeminiRequest(target));
  const c={model:'gpt-image-2.5-sunburst',base_url:'https://primary.example.test/v1',api_key:'saved',image_nodes:'[]'};
  const key=randomBytes(32),node={name:'CPA',baseUrl:'http://8.8.8.8:8317/v1',apiKey:'gemini-only-secret',protocol:'gemini',imageModels:[model],enabled:true,editEnabled:true};
  const saved=updatedImageNodes(c,node,key);assert.equal(unseal(saved.nodes[0].api_key,key),node.apiKey);
  const updated={...c,image_nodes:JSON.stringify(saved.nodes)};
  assert.equal(selectImageNode(updated,model,true).id,saved.nodes[0].id);
  assert.equal(selectImageNode(updated,c.model,false).id,'primary');
  assert.throws(()=>updatedImageNodes(c,{...node,protocol:'unknown'},key));
  assert.throws(()=>updatedImageNodes(c,{...node,protocol:'openai-images'},key));
  const checked=await checkCompatibleService({...config,model,base_url:'https://cpa.example.test/v1beta/'},async(url,opts)=>{assert.equal(url,'https://cpa.example.test/v1/models');assert.equal(opts.body,undefined);return response({data:[{id:model}]});});assert.equal(checked.modelFound,true);
});

test('team tasks persist Gemini settings and forward protocol only to the matching node',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pixelforge-gemini-'));let generated;
  const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],generate:async(c,t)=>{generated={c,t};return png;}});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;let user={};
  async function request(route,body){const r=await fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...user},body:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
  try{
    const setup=await request('/api/auth/setup',{name:'Admin',email:'gemini-admin@example.test',password:'test-only-password'});user={Cookie:setup.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':setup.data.csrf};
    await request('/api/settings',{baseUrl:'https://primary.example.test/v1',apiKey:'gpt-secret',model:'gpt-image-2.5-sunburst',editEnabled:true});
    const saved=await request('/api/settings/nodes',{name:'CPA Gemini',baseUrl:config.base_url,apiKey:config.apiKey,protocol:'gemini',imageModels:[model],enabled:true,editEnabled:true});
    assert.equal(saved.status,200);assert.ok(saved.data.imageModels.includes(model));assert.equal(saved.data.model,'gpt-image-2.5-sunburst');assert.ok(!JSON.stringify(saved.data).includes(config.apiKey));
    const submitted=await request('/api/tasks',{model,prompt:task.prompt,size:'auto',resolution:'2K',aspectRatio:'16:9',requestKey:randomUUID()});assert.equal(submitted.status,201);
    for(let i=0;i<100;i++){if(app.store.db.prepare('SELECT status FROM tasks WHERE id=?').get(submitted.data.id).status==='completed')break;await new Promise(r=>setTimeout(r,10));}
    const stored=app.store.db.prepare('SELECT * FROM tasks WHERE id=?').get(submitted.data.id);assert.equal(stored.status,'completed');assert.equal(stored.resolution,'2K');assert.equal(stored.aspect_ratio,'16:9');assert.equal(generated.c.protocol,'gemini');assert.equal(generated.c.apiKey,config.apiKey);assert.equal(generated.t.model,model);
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
