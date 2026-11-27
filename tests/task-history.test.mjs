import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';
import {nodeHistory} from '../lib/node-routing.mjs';
import {randomUUID} from 'node:crypto';

test('authenticated history paginates beyond 200 with safe filters and Beijing date boundaries while legacy callers keep their contract',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'pf-history-')),app=createApplication({dataDir:dir,origin:'',allowedOrigins:[]});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 try{
  const r=await fetch(base+'/api/auth/setup',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({name:'Admin',email:'history@example.test',password:'test-history-password'})});
  const setup=await r.json(),cookie=r.headers.get('set-cookie').split(';')[0];
  const get=async q=>{const r=await fetch(base+'/api/tasks'+q,{headers:{Cookie:cookie}});return {status:r.status,data:await r.json()};};
  const insert=app.store.db.prepare("INSERT INTO tasks(id,prompt,model,size,reference_ids,status,owner_id,created_at,request_key,node_id,node_base_url,started_at,finished_at,error) VALUES(?,?,?,'1024x1024',?,?,?,?,?,'primary','https://node.example.test/v1',?,?,?)");
  for(let i=0;i<230;i++){
   const date=new Date(Date.parse('2026-11-03T16:00:00Z')+i*1000).toISOString();
   insert.run('task-'+i,'fixture '+i,i%2?'model-b':'model-a','[]',i%2?'failed':'completed',setup.user.id,date,'request-'+i,date,date,i%2?'HTTP 503':'');
  }
  insert.run('previous-day','older','model-a','[]','failed',setup.user.id,'2026-11-03T15:59:59.999Z','request-before','2026-11-03T15:59:59Z','2026-11-03T15:59:59Z','HTTP 503');
  assert.equal((await get('')).data.tasks.length,200);
  const page=await get('?page=8&pageSize=30');assert.equal(page.status,200);assert.equal(page.data.tasks.length,21);assert.equal(page.data.pagination.total,231);assert.equal(page.data.pagination.pages,8);assert.ok(page.data.filters.models.includes('model-b'));
  const filtered=await get('?page=1&status=completed&model=model-a&owner='+setup.user.id+'&from=2026-11-04&to=2026-11-04');
  assert.equal(filtered.data.pagination.total,115);assert.equal(filtered.data.tasks[0].id,'task-228');
  assert.ok(filtered.data.tasks.every(t=>t.status==='completed'&&t.model==='model-a'));
  assert.equal((await get('?page=1&from=2026-11-03&to=2026-11-03')).data.pagination.total,1);
  assert.equal((await get('?page=1&model=absent')).data.pagination.total,0);
  assert.equal((await get('?page=999')).data.pagination.page,8);
  for(const q of ['?page=-1','?page=1&pageSize=10000','?page=1&from=2026-02-30','?page=1&status=bad', '?page=1&from=2026-11-05&to=2026-11-04'])assert.equal((await get(q)).status,400,q);
  assert.equal((await fetch(base+'/api/tasks?page=1')).status,401);
  const visibility=async(hidden,ids)=>{const r=await fetch(base+'/api/tasks/history-visibility',{method:'POST',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':setup.csrf,'Content-Type':'application/json'},body:JSON.stringify({hidden,ids})});return r.json();};
  assert.equal((await visibility(true,['task-1','task-2'])).changed,2);assert.equal((await get('?page=1')).data.pagination.total,229);
  assert.equal((await get('?page=1&visibility=hidden')).data.pagination.total,2);assert.equal((await get('/task-1')).data.task.sent_prompt,null);
  assert.equal((await visibility(false,['task-1','task-2'])).changed,2);
  const history=nodeHistory(app.store.db,{base_url:'https://node.example.test/v1',image_nodes:'[]'},'model-b',false,Date.parse('2026-11-04T01:00:00Z'));
  assert.equal(history.history.primary.length,20);assert.ok(history.history.primary.every(t=>t.status==='failed'));
  assert.equal(nodeHistory(app.store.db,{base_url:'https://different.example.test/v1',image_nodes:'[]'},'model-b',false).history.primary.length,0);
  assert.equal(nodeHistory(app.store.db,{base_url:'https://node.example.test/v1',image_nodes:'[]'},'model-b',true).history.primary.length,0);
 }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('single and suite submissions honor cooldown without retries, partial jobs or changes to an existing task',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'pf-routing-'));let calls=0;
 const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],generate:async()=>{calls++;throw Object.assign(new Error('图片接口返回 HTTP 503'),{definitive:true});}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 let cookie='',csrf='';
 const request=async(route,body)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json(),headers:r.headers};};
 try{
  const setup=await request('/api/auth/setup',{name:'Admin',email:'route@example.test',password:'test-route-password'});cookie=setup.headers.get('set-cookie').split(';')[0];csrf=setup.data.csrf;
  await request('/api/settings',{baseUrl:'https://node.example.test/v1',apiKey:'fixture-secret',model:'image-a',imageModels:['image-a'],editEnabled:true});
  let first;
  for(let i=0;i<3;i++){
   const body={prompt:'产品主图',size:'1024x1024',referenceIds:[],requestKey:randomUUID()};
   const result=await request('/api/tasks',body);assert.equal(result.status,201);if(i===0)first={body,id:result.data.id};
   for(let wait=0;wait<100;wait++){const task=(await request('/api/tasks/'+result.data.id)).data.task;if(task.status==='failed')break;await new Promise(r=>setTimeout(r,5));}
  }
  assert.equal(calls,3);
  assert.equal((await request('/api/tasks',{prompt:'新任务',size:'1024x1024',referenceIds:[],requestKey:randomUUID()})).status,409);
  const duplicate=await request('/api/tasks',first.body);assert.equal(duplicate.data.id,first.id);
  const suite=await request('/api/tasks/suite',{prompts:[{name:'主图',prompt:'主图展示'},{name:'细节',prompt:'袖口展示'}],size:'1024x1024',model:'image-a',referenceIds:[],requestKey:randomUUID()});assert.equal(suite.status,409);
  assert.equal((await request('/api/tasks?page=1')).data.pagination.total,3);assert.equal(calls,3);
 }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
