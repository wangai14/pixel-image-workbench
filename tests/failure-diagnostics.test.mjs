import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../server.mjs';
import {failureKind} from '../lib/node-routing.mjs';
import {selectImageNode} from '../lib/image-nodes.mjs';
import {generateCompatibleImage} from '../lib/provider.mjs';

const config={base_url:'https://primary.example.test/v1',api_key:'sealed',model:'image-a',image_models:'["image-a"]',edit_enabled:1,image_nodes:JSON.stringify([{id:'second',base_url:'https://second.example.test/v1',api_key:'sealed',image_models:['image-a'],enabled:true,edit_enabled:true}])};
const now=Date.parse('2026-11-11T01:00:00Z');
const rows=fields=>Array.from({length:3},(_,i)=>({status:'uncertain',finished_at:new Date(now-i*1000).toISOString(),...fields}));
const routed=primary=>selectImageNode(config,'image-a',false,()=>0,{history:{primary,second:[]},now}).id;

test('failures are classified from the observed status and error code, with request wording taking precedence',()=>{
  const error=(message,fields={})=>Object.assign(new Error(message),fields);
  for(const [expected,value] of [
    ['service',error('upstream said no',{upstreamStatus:502})],
    ['service',error('upstream said no',{upstreamStatus:429})],
    ['service',error('upstream said no',{upstreamStatus:401,definitive:true})],
    ['request',error('upstream said no',{upstreamStatus:400,definitive:true})],
    ['service',error('The image generation tool encountered an error. Please try again.',{upstreamStatus:400,definitive:true})],
    ['service',error('connect ECONNREFUSED 203.0.113.1:443',{code:'ECONNREFUSED'})],
    ['service',error('self-signed certificate',{code:'DEPTH_ZERO_SELF_SIGNED_CERT'})],
    ['service',error('getaddrinfo failed',{code:'EAI_AGAIN'})],
    ['service',error('接口等待超时，服务端可能已生成，请先核对结果')],
    ['request',error('该提示可能违反了我们的内容政策',{upstreamStatus:500})],
    ['request',error('管理员尚未启用图片编辑接口',{definitive:true})],
    ['result',error('生图接口已返回结果，但图片链接未通过校验',{code:'RESULT_URL_INVALID'})],
    ['unknown',error('接口已响应但没有图片')],
    ['unknown',error('The operation was aborted',{code:'ABORT_ERR'})],
    ['unknown',error('anything',{failureKind:'unknown',upstreamStatus:200})],
  ])assert.equal(failureKind(value),expected,value.message);
  assert.equal(failureKind(undefined),'unknown');
});

test('routing trusts the stored failure category and still recognises older tasks by their wording',()=>{
  // New tasks: the category decides, whatever the message says.
  assert.equal(routed(rows({error:'no recognisable wording',error_kind:'service'})),'second');
  assert.equal(routed(rows({error:'图片接口返回 HTTP 503',error_kind:'request'})),'primary');
  assert.equal(routed(rows({error:'图片接口返回 HTTP 503',error_kind:'unknown'})),'primary');
  // Older tasks have no category: the three failure texts that used to be missed now count.
  for(const error of ['The image generation tool encountered an error. Please try again.','接口没有返回可解析的数据，请核对上游任务记录','self-signed certificate; if the root CA is installed locally, try running Node.js with --use-system-ca','getaddrinfo EAI_AGAIN image.example.test'])
    assert.equal(routed(rows({error,error_kind:''})),'second',error);
  assert.equal(routed(rows({error:'该提示可能违反了我们的内容政策'})),'primary');
});

test('non-JSON upstream answers keep the HTTP status and a redacted excerpt',async()=>{
  const node={base_url:'https://fixture.test/v1',apiKey:'fixture-secret-key',edit_enabled:true,result_storage:'upstream'},task={model:'image-a',prompt:'cup',size:'1024x1024'};
  const answer=(status,body)=>async()=>({status,headers:{},body:Buffer.from(body)});
  const page='<html><head><style>body{color:red}</style><script>track("x")</script></head><body><h1>502 Bad Gateway</h1>\n<p>upstream fixture-secret-key Authorization: Bearer abc.def</p></body></html>';
  await assert.rejects(generateCompatibleImage(node,task,[],undefined,answer(502,page)),e=>{
    assert.match(e.message,/HTTP 502/);assert.match(e.message,/响应不是 JSON/);assert.match(e.message,/502 Bad Gateway/);
    assert.doesNotMatch(e.message,/fixture-secret-key|abc\.def|<h1>|color:red|track\(/);
    assert.equal(e.upstreamStatus,502);assert.ok(!e.definitive);assert.equal(failureKind(e),'service');return true;
  });
  await assert.rejects(generateCompatibleImage(node,task,[],undefined,answer(404,'Not Found')),e=>e.definitive===true&&e.upstreamStatus===404&&failureKind(e)==='request'&&/HTTP 404/.test(e.message));
  await assert.rejects(generateCompatibleImage(node,task,[],undefined,answer(403,'Forbidden')),e=>e.definitive===true&&failureKind(e)==='service');
  await assert.rejects(generateCompatibleImage(node,task,[],undefined,answer(200,'OK but not json')),e=>!e.definitive&&failureKind(e)==='unknown');
  await assert.rejects(generateCompatibleImage(node,task,[],undefined,answer(504,'x'.repeat(5000))),e=>e.message.length<300);
  // JSON error bodies keep their upstream message and now carry the status too.
  await assert.rejects(generateCompatibleImage(node,task,[],undefined,answer(500,JSON.stringify({error:{message:'backend exploded'}}))),e=>e.message==='backend exploded'&&e.upstreamStatus===500&&!e.definitive&&failureKind(e)==='service');
});

async function withApplication(options,fn){
  const dir=await mkdtemp(path.join(tmpdir(),'pf-diagnostics-')),app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],...options});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
  try{await fn(app,base);}finally{await app.close();await rm(dir,{recursive:true,force:true});}
}

test('a failed task stores its category, and network failures without recognisable wording still cool the node',async()=>{
  let calls=0;
  await withApplication({generate:async()=>{calls++;throw Object.assign(new Error('fixture transport broke'),{code:'ECONNRESET'});}},async(app,base)=>{
    let cookie='',csrf='';
    const request=async(route,body)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json(),headers:r.headers};};
    const setup=await request('/api/auth/setup',{name:'Admin',email:'kind@example.test',password:'test-kind-password'});cookie=setup.headers.get('set-cookie').split(';')[0];csrf=setup.data.csrf;
    await request('/api/settings',{baseUrl:'https://node.example.test/v1',apiKey:'fixture-secret',model:'image-a',imageModels:['image-a'],editEnabled:true});
    for(let i=0;i<3;i++){
      const result=await request('/api/tasks',{prompt:'产品主图',size:'1024x1024',referenceIds:[],requestKey:randomUUID()});assert.equal(result.status,201);
      let task;for(let wait=0;wait<200;wait++){task=(await request('/api/tasks/'+result.data.id)).data.task;if(task.status!=='waiting'&&task.status!=='running')break;await new Promise(r=>setTimeout(r,5));}
      assert.equal(task.status,'uncertain');assert.equal(task.error_kind,'service');
    }
    assert.equal(calls,3);
    const blocked=await request('/api/tasks',{prompt:'新任务',size:'1024x1024',referenceIds:[],requestKey:randomUUID()});
    assert.equal(blocked.status,409);assert.match(blocked.data.error,/冷却/);assert.equal(calls,3);
  });
});

test('page files are compressed and revalidated with an ETag, while API responses stay uncached',async()=>{
  await withApplication({},async(_app,base)=>{
    const file=await readFile(new URL('../public/pf-team.js',import.meta.url));
    const zipped=await fetch(base+'/pf-team.js');
    assert.equal(zipped.status,200);assert.equal(zipped.headers.get('content-encoding'),'gzip');assert.equal(zipped.headers.get('cache-control'),'no-cache');
    assert.match(zipped.headers.get('vary'),/accept-encoding/i);assert.match(zipped.headers.get('content-type'),/javascript/);
    assert.deepEqual(Buffer.from(await zipped.arrayBuffer()),file);
    const etag=zipped.headers.get('etag');assert.match(etag,/^"[\w-]+-gz"$/);
    const unchanged=await fetch(base+'/pf-team.js',{headers:{'If-None-Match':etag}});
    assert.equal(unchanged.status,304);assert.equal((await unchanged.arrayBuffer()).byteLength,0);
    assert.equal((await fetch(base+'/pf-team.js',{headers:{'If-None-Match':'W/'+etag+', "other"'}})).status,304);
    assert.equal((await fetch(base+'/pf-team.js',{headers:{'If-None-Match':'"stale"'}})).status,200);
    const plain=await fetch(base+'/pf-team.js',{headers:{'Accept-Encoding':'identity'}});
    assert.equal(plain.headers.get('content-encoding'),null);assert.notEqual(plain.headers.get('etag'),etag);
    assert.deepEqual(Buffer.from(await plain.arrayBuffer()),file);
    // A representation's ETag only matches that representation.
    assert.equal((await fetch(base+'/pf-team.js',{headers:{'Accept-Encoding':'identity','If-None-Match':etag}})).status,200);
    const page=await fetch(base+'/');assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/script-src-attr 'none'/);assert.equal(page.headers.get('cache-control'),'no-cache');
    const api=await fetch(base+'/api/bootstrap');assert.equal(api.headers.get('cache-control'),'no-store');assert.equal(api.headers.get('etag'),null);
    assert.equal((await fetch(base+'/missing.js')).status,404);
  });
});
