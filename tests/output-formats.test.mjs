import test from 'node:test';import assert from 'node:assert/strict';
import {outputOptions} from '../lib/output-options.mjs';import {generateCompatibleImage} from '../lib/provider.mjs';
import {resultInfo} from '../lib/result-info.mjs';import {selectImageNode} from '../lib/image-nodes.mjs';
import {createApplication} from '../server.mjs';import {mkdtemp,rm,readdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
test('format tasks persist their options, use capable nodes, and serve original GIF/SVG without disk copies',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'pf-formats-')),seen=[];
 const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
 const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],generate:async(c,t)=>{seen.push({c,t});return JSON.parse(t.output_options).output_format==='svg'?Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>'):gif;}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;let auth={};
 const post=async(url,body)=>{const r=await fetch(base+url,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...auth},body:JSON.stringify(body)});return {status:r.status,headers:r.headers,data:await r.json()};};
 try{
  const s=await post('/api/auth/setup',{name:'Test',email:'test@example.test',password:'test-password-only'});auth={Cookie:s.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':s.data.csrf};
  await post('/api/settings',{baseUrl:'https://old.example.test/v1',apiKey:'old',model:'m'});
  const body={outputLanguage:'ja',model:'m',prompt:'test',size:'auto',output_format:'gif',frame_count:8,frame_duration_ms:120};
  assert.equal((await post('/api/tasks',{...body,requestKey:randomUUID()})).status,409);
  await post('/api/settings/nodes',{name:'format',baseUrl:'https://new.example.test/v1',apiKey:'new',imageModels:['m'],modelFormatRules:'m=gif,svg',formatEnabled:true,enabled:true});
  assert.equal((await post('/api/tasks',{model:'m',prompt:'test',size:'auto',output_format:'webp',requestKey:randomUUID()})).status,409);
  for(const format of ['gif','svg']){
   const b=format==='gif'?body:{model:'m',prompt:'test',size:'auto',output_format:'svg'};const submitted=await post('/api/tasks',{...b,requestKey:randomUUID()});assert.equal(submitted.status,201);
   let task;for(let i=0;i<100;i++){task=(await(await fetch(base+'/api/tasks/'+submitted.data.id,{headers:auth})).json()).task;if(task.status==='completed')break;await new Promise(r=>setTimeout(r,5));}
   assert.equal(task.status,'completed');assert.equal(JSON.parse(task.output_options).output_format,format);assert.equal(seen.at(-1).c.base_url,'https://new.example.test/v1');
   assert.equal(task.sent_prompt,seen.at(-1).t.prompt);assert.equal(task.prompt,'test');if(format==='gif')assert.notEqual(task.sent_prompt,task.prompt);
   const r=await fetch(base+'/media/'+task.result_ids[0]+'?download',{headers:auth});assert.equal(r.headers.get('content-type'),format==='gif'?'image/gif':'image/svg+xml');assert.match(r.headers.get('content-disposition'),new RegExp('\\.'+format));if(format==='svg')assert.match(r.headers.get('content-security-policy'),/sandbox/);else assert.deepEqual(Buffer.from(await r.arrayBuffer()),gif);
  }
  const node=(await (await fetch(base+'/api/tasks',{headers:auth})).json()).imageNodes.find(n=>n.name==='format');
  assert.equal((await post('/api/settings/nodes',{id:node.id,gifPaused:true})).status,200);
  assert.equal((await post('/api/tasks',{...body,requestKey:randomUUID()})).status,409);
  const svg=await post('/api/tasks',{model:'m',prompt:'test',size:'auto',output_format:'svg',requestKey:randomUUID()});assert.equal(svg.status,201);
  assert.equal((await post('/api/settings/nodes',{id:node.id,gifPaused:false})).status,200);
  const suite=await post('/api/tasks/suite',{...body,referenceIds:[],prompts:[{name:'a',prompt:'test1'},{name:'b',prompt:'test2'}],requestKey:randomUUID()});assert.equal(suite.status,201);
  assert.deepEqual(await readdir(path.join(dir,'assets')),[]);
 }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
test('generated GIF remains a GIF and SVG active content is rejected',()=>{
 const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');assert.equal(resultInfo(gif).mime,'image/gif');
 assert.deepEqual(resultInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 750 1000"><rect width="750" height="1000"/></svg>')),{mime:'image/svg+xml',ext:'svg',width:750,height:1000});
 for(const s of ['<svg onload="alert(1)"></svg>','<svg><script>alert(1)</script></svg>','<svg><image href="https://evil.test/a"/></svg>'])assert.throws(()=>resultInfo(Buffer.from(s)));
});
test('explicit formats route only to declared capable nodes',()=>{
 const c={model:'m',base_url:'https://old.test/v1',api_key:'old',image_nodes:JSON.stringify([{id:'new',image_models:['m'],base_url:'https://new.test/v1',api_key:'new',enabled:true,format_enabled:true}])};
 assert.equal(selectImageNode(c,'m',false,()=>0,undefined,{output_format:'gif'}).id,'new');assert.throws(()=>selectImageNode(c,'m',true,()=>0,undefined,{output_format:'svg'}));
});
test('output parameters are validated and reach both JSON generation and multipart edit requests',async()=>{
 assert.deepEqual(outputOptions({}),{});assert.throws(()=>outputOptions({output_format:'png',frame_count:2}));assert.throws(()=>outputOptions({output_format:'gif',frame_count:-1}));
 for(const refs of [[],[{data:Buffer.from('png'),mime:'image/png',ext:'png'}]]){
  let sent;await generateCompatibleImage({base_url:'https://fixture.test/v1',apiKey:'test',edit_enabled:true},{model:'gpt-image-2',prompt:'test',size:'auto',output_options:JSON.stringify({output_format:'gif',frame_count:8,frame_duration_ms:120})},refs,undefined,async(url,opts)=>{sent=opts;return {status:200,body:Buffer.from(JSON.stringify({data:[{b64_json:'eA=='}]}))};});
  const values=refs.length?Object.fromEntries(await new Response(sent.body,{headers:{'Content-Type':sent.headers['Content-Type']}}).formData()):JSON.parse(sent.body);
  assert.equal(values.output_format,'gif');assert.equal(Number(values.frame_count),8);assert.equal(Number(values.frame_duration_ms),120);
 }
});
