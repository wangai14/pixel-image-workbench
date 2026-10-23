import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';
import {submitSuiteTasks} from '../lib/suite-tasks.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
test('suite submission is authorized, atomic, model-pinned and idempotent even after a lost acknowledgement',async()=>{
  const root=path.resolve(tmpdir()),directory=await mkdtemp(path.join(root,'pf-suite-tasks-')),calls=[];
  const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],generate:async(_config,task)=>{calls.push(task);return png;}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+app.server.address().port;let auth;
  async function post(route,body,headers=auth){const r=await fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
  try{
    const setup=await post('/api/auth/setup',{name:'Suite admin',email:'suite@example.test',password:'test-only-password'});auth={Cookie:setup.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':setup.data.csrf};
    await post('/api/settings',{teamName:'Suite',baseUrl:'https://images.example.test/v1',apiKey:'test-suite-secret',model:'test-image',imageModels:['test-image'],editEnabled:true});
    const payload={requestKey:'suite-test-fixed-request-1234',model:'test-image',size:'768x1024',resolution:'1K',aspectRatio:'3:4',targetPlatform:'independent',outputLanguage:'ja',referenceIds:[],prompts:[{name:'主图',prompt:'保留红色杯子，浅灰背景'},{name:'细节',prompt:'红色杯耳连接部位近景'},{name:'场景',prompt:'红色杯子放在窗边台面'}]};
    assert.equal((await post('/api/tasks/suite',payload,{})).status,401);
    assert.equal((await post('/api/tasks/suite',payload,{...auth,'X-CSRF-Token':'bad'})).status,403);
    const bad=await post('/api/tasks/suite',{...payload,prompts:[...payload.prompts,{name:'坏图',prompt:''}]});assert.equal(bad.status,400);assert.equal(app.store.db.prepare('SELECT count(*) n FROM tasks').get().n,0);
    const first=await post('/api/tasks/suite',payload),retry=await post('/api/tasks/suite',payload);assert.equal(first.status,201);assert.equal(retry.status,200);assert.deepEqual(first.data.tasks,retry.data.tasks);
    for(let i=0;i<100&&calls.length<3;i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(calls.length,3);assert.equal(new Set(calls.map(task=>task.prompt)).size,3);assert.ok(calls.every(task=>task.model==='test-image'&&task.target_platform==='independent'&&task.output_language==='ja'));
    assert.equal((await post('/api/tasks/suite',{...payload,prompts:payload.prompts.slice(0,2)})).status,409);
    const owner=app.store.db.prepare('SELECT id FROM users LIMIT 1').get().id,config=app.store.db.prepare('SELECT * FROM settings WHERE id=1').get(),before=app.store.db.prepare('SELECT count(*) n FROM tasks').get().n;let attempts=0;
    assert.throws(()=>submitSuiteTasks(app.store.db,config,owner,{...payload,requestKey:'atomic-failure-request-1234'},{auditRate(){if(++attempts===2)throw Object.assign(new Error('limit'),{status:429});}}),/limit/);
    assert.equal(app.store.db.prepare('SELECT count(*) n FROM tasks').get().n,before);
  }finally{await app.close();assert.equal(path.dirname(path.resolve(directory)),root);assert.ok(path.basename(directory).startsWith('pf-suite-tasks-'));await rm(directory,{recursive:true,force:true});}
});
