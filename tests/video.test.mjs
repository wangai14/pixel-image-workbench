import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createApplication} from '../server.mjs';
import {videoPayload} from '../lib/video.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const config={name:'视频一号',baseUrl:'https://videos.example.test',protocol:'json',apiKey:'fake-key-for-test',models:['test-video']};
const json=(data,status=200)=>({status,body:Buffer.from(JSON.stringify(data))});
const params={model:'test-video',ratio:'9:16',duration:8,resolution:'720p',prompt:'黑裙街拍',confirmed:true,requestKey:'test-request-12345'};
async function fixture(t,mock){
  const directory=await mkdtemp(path.join(tmpdir(),'pf-video-'));
  const calls=[];
  const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],videoRequest:async(url,options)=>{calls.push({url,options});return mock(url,options);}});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port;
  const headers={Origin:base,'Content-Type':'application/json'};
  const post=async(route,data,auth=headers)=>{
    const r=await fetch(base+route,{method:'POST',headers:auth,body:JSON.stringify(data)});
    return {status:r.status,...await r.json()};
  };
  const account=async(route,name)=>{
    const r=await fetch(base+'/api/auth/'+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({name,email:name+'@example.test',password:'example-password'})});
    return {...headers,Cookie:r.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':(await r.json()).csrf};
  };
  Object.assign(headers,await account('setup','admin'));
  const submit=(data,h)=>post('/api/video/jobs',data,h);
  const save=(data,h)=>post('/api/video/nodes',data,h);
  const get=(route,h=headers)=>fetch(base+'/api/video/'+route,{headers:h});
  return {headers,app,save,submit,get,post,account,calls,base};
}

test('Muse2API: reuse existing JSON node, validate frames and duration, query failure without resubmitting',async t=>{
  const f=await fixture(t,(url,options)=>{
    if(options.method==='POST')return json({id:'task_test',status:'pending'},202);
    return json({id:'task_test',status:'failed',error:'暂无未冷却的可用视频账号，请稍后再试或导入新账号',
      last_error:'超过 30 秒未出现媒体附件: 正在生成，生成好了我就把成品视频发你。private prompt fake-key-for-test',account:'private-account'});
  });
  const {node}=await f.save({...config,models:['muse-video-2.0','muse-video','test-video']});
  assert.deepEqual(node.museModels,['muse-video-2.0','muse-video']);
  assert.equal(node.supportsMuseDirect,true);
  const input={...params,model:node.models[0],duration:10,node:node.id,revision:node.revision};
  assert.equal((await f.submit({...input,duration:31})).status,400);
  assert.equal((await f.submit({...input,referenceIds:['one','two']})).status,400);
  assert.equal(f.calls.length,0);
  const {job}=await f.submit(input);
  assert.equal(job.status,'running');
  assert.deepEqual(JSON.parse(f.calls[0].options.body),{model:'muse-video-2.0',prompt:params.prompt,size:'9:16',duration:10,resolution:'720p'});
  for(let i=0;i<2;i++){
    const r=await f.post('/api/video/jobs/'+job.id+'/refresh',{});
    assert.equal(r.job.status,'failed');
    assert.match(r.job.error,/附件超时/);
    assert.match(r.job.error,/误判/);
    assert.match(r.job.error,/暂无可用视频账号/);
    assert.doesNotMatch(JSON.stringify(r),/private|fake-key/);
  }
  assert.deepEqual(f.calls.map(c=>c.options.method),['POST','GET','GET']);
  assert.equal(f.calls[1].url,config.baseUrl+'/v1/videos/task_test');
});

test('Muse2API: optional file delivery instruction is separate from the brief and scoped to Muse',async t=>{
  const f=await fixture(t,()=>json({id:'task_direct',status:'processing'},202));
  const {node}=await f.save({...config,models:['muse-video-2.0','muse-video','test-video']});
  for(const model of node.models){
    const {job}=await f.submit({...params,node:node.id,revision:node.revision,model,requestKey:'delivery-test-'+model.replaceAll('.','-'),museDirect:true});
    const body=JSON.parse(f.calls.at(-1).options.body);
    assert.equal(body.prompt,params.prompt);
    assert.equal(job.prompt,params.prompt);
    if(model==='test-video')assert.equal(body.extra,undefined);
    else assert.match(body.extra,/视频附件/);
  }
});

test('Muse2API: structured image, missing media is not success, relative media streams without bearer',async t=>{
  const p=videoPayload('json',{...params,model:'muse-video'},[{mime:'image/png',data:png}]);
  assert.deepEqual(JSON.parse(p.body).images,[{url:'data:image/png;base64,'+png.toString('base64')}]);
  const f=await fixture(t,(url,options)=>{
    if(options.stream)return {status:200,body:Buffer.from('mp4'),headers:{'content-type':'video/mp4'}};
    if(options.method==='POST')return json({id:'task_123',status:'succeeded',result:{}});
    return json({id:'task_123',status:'succeeded',result:{url:'/v1/media/demo.mp4?sig=private'}});
  });
  const {node}=await f.save({...config,models:['muse-video']});
  const {job}=await f.submit({...params,model:'muse-video',node:node.id,revision:node.revision});
  assert.equal(job.status,'uncertain');
  const r=await f.post('/api/video/jobs/'+job.id+'/refresh',{});
  assert.equal(r.job.status,'completed');
  assert.doesNotMatch(JSON.stringify(r),/private/);
  const response=await f.get('jobs/'+job.id+'/content');
  assert.equal(await response.text(),'mp4');
  assert.equal(f.calls.at(-1).url,config.baseUrl+'/v1/media/demo.mp4?sig=private');
  assert.equal(f.calls.at(-1).options.headers.Authorization,undefined);
});

test('video: admin settings, catalog, per-node keys and ownership',async t=>{
  const f=await fixture(t,()=>json({data:[{id:'chat'},{id:'test-video'},{id:'veo-3'},{id:'T渠道-sd2.5 1号（测试）'},{id:'test-video'}]}));
  const sync=await f.post('/api/video/catalog',config);
  assert.deepEqual(sync.models,['test-video','veo-3','T渠道-sd2.5 1号（测试）']);assert.equal(f.calls[0].url,config.baseUrl+'/v1/models');
  assert.equal(f.calls[0].options.method,'GET');
  assert.equal((await (await f.get('nodes')).json()).nodes.length,0);
  const {node}=await f.save(config);
  assert.equal(node.revision,1);assert.equal(node.secret,undefined);assert.doesNotMatch(JSON.stringify(node),/fake-key/);
  assert.notEqual(f.app.store.db.prepare('SELECT secret FROM video_nodes').get().secret,config.apiKey);
  assert.equal((await f.save({...node,baseUrl:'https://another.example.test/v1'})).status,400);
  assert.equal((await f.save({...config,baseUrl:'http://example.test'})).status,400);
  assert.equal((await f.save({...config,baseUrl:'https://127.0.0.1'})).status,400);
  assert.equal((await f.save({...node,baseUrl:node.base,enabled:false})).status,200);
  assert.equal((await f.save({...node,baseUrl:node.base})).status,409);
  await f.post('/api/members',{name:'member',email:'member@example.test',password:'example-password'});
  const member=await f.account('login','member');
  assert.equal((await f.save(config,member)).status,403);
  assert.equal((await f.post('/api/video/catalog',config,member)).status,403);
  assert.equal((await (await f.get('nodes',member)).json()).nodes.length,0);
  assert.equal((await f.submit({...params,node:node.id,revision:1})).status,409);
  assert.equal(f.calls.length,1);
});

test('video: confirmed frame jobs are deduplicated, query and stream only under owner with no credentials to CDN',async t=>{
  const f=await fixture(t,(url,options)=>{
    if(options.stream)return {status:206,stream:Readable.from([Buffer.from('movie')]),headers:{'content-type':'video/mp4','content-range':'bytes 0-4/5'}};
    if(options.method==='POST')return json({id:'v123',status:'queued'},202);
    return json({id:'v123',status:'completed',video_url:'https://cdn.example.test/movie.mp4?signature=secret'});
  });
  const {node}=await f.save(config);
  const upload=await fetch(f.base+'/api/assets',{method:'POST',headers:{...f.headers,'Content-Type':'image/png','X-File-Name':'test.png'},body:png});
  const id=(await upload.json()).asset.id;
  const input={...params,referenceIds:[id,id],node:node.id,revision:1};
  assert.equal((await f.submit({...input,confirmed:false})).status,400);
  assert.equal((await f.submit({...input,model:'chat'})).status,400);
  const [{job},second]=await Promise.all([f.submit(input),f.submit(input)]);
  assert.equal(job.id,second.job.id);assert.equal(f.calls.length,1);
  const data=JSON.parse(f.calls[0].options.body);
  assert.equal(data.function_mode,'first_last_frames');assert.equal(data.images.length,2);
  assert.equal(f.calls[0].options.headers.Authorization,'Bearer '+config.apiKey);
  assert.equal(f.calls[0].url,config.baseUrl+'/v1/videos');
  const r=await f.post('/api/video/jobs/'+job.id+'/refresh',{});
  assert.equal(r.job.status,'completed');assert.doesNotMatch(JSON.stringify(r),/signature/);
  const res=await f.get('jobs/'+job.id+'/content?download',{...f.headers,Range:'bytes=0-4'});
  assert.equal(res.status,206);assert.equal(await res.text(),'movie');
  assert.match(res.headers.get('content-disposition'),/attachment/);
  assert.equal(f.calls.at(-1).options.headers.Authorization,undefined);
  await f.post('/api/members',{name:'member',email:'member@example.test',password:'example-password'});
  const member=await f.account('login','member');
  assert.equal((await f.get('jobs/'+job.id+'/content',member)).status,404);
  assert.equal((await (await f.get('jobs',member)).json()).jobs.length,0);
  assert.equal(f.app.store.db.prepare('SELECT COUNT(*) n FROM assets').get().n,1);
});

test('video: ambiguous and rejected submissions stay single; multipart sends allowed fields only',async t=>{
  const f=await fixture(t,()=>{if(f.calls.length===1)throw Error('network');return json({error:'never echo fake-key-for-test'},400);});
  const {node}=await f.save({...config,protocol:'form'});
  const input={...params,node:node.id,revision:1};
  assert.equal((await f.submit(input)).job.status,'uncertain');
  assert.equal((await f.submit(input)).job.status,'uncertain');
  assert.equal(f.calls.length,1);
  const fail=await f.submit({...input,requestKey:'new-req-rejected-1'});
  assert.equal(fail.job.status,'failed');assert.doesNotMatch(fail.job.error,/fake-key/);
  assert.equal((await f.submit({...input,requestKey:'validate-frames-1',referenceIds:['a','b']})).status,400);
  assert.match(f.calls[0].options.body.toString(),/name="seconds"\r\n\r\n8/);
  assert.match(f.calls[0].options.body.toString(),/720x1280/);
  const sized=videoPayload('size',params,[{data:png,mime:'image/png',ext:'png'}]).body.toString();
  assert.doesNotMatch(sized,/name="seconds"/);assert.match(sized,/name="input_reference"/);
});
