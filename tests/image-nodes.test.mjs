import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
const tick=()=>new Promise(r=>setTimeout(r,10));

test('random node routing respects model/edit support, credentials, queue pinning and permissions',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pixelforge-nodes-'));const calls=[];let release,mode='success';
  const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],concurrency:1,randomNodeIndex:n=>n-1,generate:async(c,t)=>{calls.push({c,t});if(mode==='block')await new Promise(r=>release=r);if(mode==='fail')throw Object.assign(new Error('echo '+c.apiKey),{definitive:true});return png;},checkService:async c=>({ok:true,modelFound:true,models:[c.model],status:200})});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
  async function request(route,{method='GET',user={},body,headers={}}={}){const r=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(user.cookie?{Cookie:user.cookie,'X-CSRF-Token':user.csrf}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
  async function waitDone(id){for(let i=0;i<100;i++){const t=app.store.db.prepare('SELECT * FROM tasks WHERE id=?').get(id);if(!['waiting','running'].includes(t.status))return t;await tick();}throw new Error('task did not finish');}
  try{
    const setup=await request('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'node-admin@example.test',password:'test-only-password'}});const admin={cookie:setup.headers.get('set-cookie').split(';')[0],csrf:setup.data.csrf};
    await request('/api/settings',{method:'POST',user:admin,body:{baseUrl:'https://primary.example.test/v1',apiKey:'primary-secret',model:'image-one',imageModels:['image-one','codex-gpt-image-2'],editEnabled:true}});
    const node={name:'Second node',baseUrl:'https://second.example.test/v1',apiKey:'second-secret',imageModels:['image-one'],enabled:true,editEnabled:false};
    const saved=await request('/api/settings/nodes',{method:'POST',user:admin,body:node});assert.equal(saved.status,200);assert.equal(saved.data.imageNodes.length,2);assert.ok(!JSON.stringify(saved.data).includes(node.apiKey));
    const extra=saved.data.imageNodes.find(n=>n.id!=='primary');assert.ok(extra.id);assert.equal(extra.hasKey,true);
    const listing=await request('/api/bootstrap',{user:admin});assert.equal(listing.data.imageNodes.length,2);assert.ok(!JSON.stringify(listing.data).includes('second-secret'));assert.ok(!app.store.db.prepare('SELECT image_nodes FROM settings').get().image_nodes.includes('second-secret'));
    assert.equal((await request('/api/settings/nodes',{method:'POST',user:admin,body:{...node,id:extra.id,baseUrl:'https://other.example.test/v1',apiKey:''}})).status,400);
    assert.equal((await request('/api/settings/nodes',{method:'POST',user:admin,body:{...node,id:extra.id,apiKey:'',name:'Renamed'}})).status,200);
    assert.equal((await request('/api/settings/nodes/'+extra.id+'/check',{method:'POST',user:admin})).data.ok,true);
    await request('/api/members',{method:'POST',user:admin,body:{name:'Member',email:'node-member@example.test',password:'test-member-password'}});
    const login=await request('/api/auth/login',{method:'POST',body:{email:'node-member@example.test',password:'test-member-password'}});const member={cookie:login.headers.get('set-cookie').split(';')[0],csrf:login.data.csrf};
    assert.equal((await request('/api/settings/nodes',{method:'POST',user:member,body:node})).status,403);assert.equal((await request('/api/settings/nodes/'+extra.id+'/check',{method:'POST',user:member})).status,403);assert.equal((await request('/api/settings/nodes',{method:'POST',user:admin,body:node,headers:{'X-CSRF-Token':'bad'}})).status,403);
    const task={prompt:'产品图',model:'image-one',size:'1024x1024',referenceIds:[],requestKey:randomUUID()};
    const first=await request('/api/tasks',{method:'POST',user:member,body:task});assert.equal(first.status,201);const finished=await waitDone(first.data.id);assert.equal(finished.node_id,extra.id);assert.equal(finished.node_name,'Renamed');assert.equal(calls[0].c.apiKey,'second-secret');assert.equal(calls[0].c.base_url,node.baseUrl);
    const duplicate=await request('/api/tasks',{method:'POST',user:member,body:task});assert.equal(duplicate.data.id,first.data.id);assert.equal(calls.length,1);
    const other=await request('/api/tasks',{method:'POST',user:member,body:{...task,model:'codex-gpt-image-2',requestKey:randomUUID()}});assert.equal((await waitDone(other.data.id)).node_id,'primary');assert.equal(calls.at(-1).c.apiKey,'primary-secret');assert.equal(calls.at(-1).t.model,'codex-gpt-image-2');
    const primaryCheck=await request('/api/settings/check',{method:'POST',user:admin});
    assert.equal(primaryCheck.data.checkType,'catalog');assert.equal(primaryCheck.data.activity.lastTask.status,'completed');assert.equal(primaryCheck.data.activity.lastSuccess.model,'codex-gpt-image-2');
    assert.ok(!JSON.stringify(primaryCheck.data).includes('primary-secret'));
    app.store.db.prepare("INSERT INTO assets(id,name,mime,ext,width,height,bytes,owner_id,kind,created_at) VALUES('reference','ref','image/png','png',1,1,10,?,'upload',?)").run(setup.data.user.id,new Date().toISOString());
    await request('/api/settings/nodes',{method:'POST',user:admin,body:{id:'primary',enabled:false}});
    const unsupported=await request('/api/tasks',{method:'POST',user:member,body:{...task,referenceIds:['reference'],requestKey:randomUUID()}});assert.equal(unsupported.status,409);
    mode='block';const blocked=await request('/api/tasks',{method:'POST',user:member,body:{...task,requestKey:randomUUID()}});while(!release)await tick();
    const queued=await request('/api/tasks',{method:'POST',user:member,body:{...task,requestKey:randomUUID()}});assert.equal(app.store.db.prepare('SELECT node_id FROM tasks WHERE id=?').get(queued.data.id).node_id,extra.id);
    assert.equal((await request('/api/settings/nodes',{method:'POST',user:admin,body:{id:extra.id,enabled:false}})).status,409);
    mode='success';release();await waitDone(blocked.data.id);await waitDone(queued.data.id);
    mode='fail';const failed=await request('/api/tasks',{method:'POST',user:member,body:{...task,requestKey:randomUUID()}});const error=await waitDone(failed.data.id);assert.equal(error.status,'failed');assert.ok(!error.error.includes('second-secret'));const count=calls.length;await tick();assert.equal(calls.length,count);
    const failedCheck=await request('/api/settings/nodes/'+extra.id+'/check',{method:'POST',user:admin});
    assert.equal(failedCheck.data.activity.lastTask.status,'failed');assert.equal(failedCheck.data.activity.lastSuccess.model,'image-one');
    assert.ok(!JSON.stringify(failedCheck.data).includes('second-secret'));assert.equal(calls.length,count);
    await request('/api/settings/nodes',{method:'POST',user:admin,body:{id:extra.id,enabled:false}});assert.equal((await request('/api/tasks',{method:'POST',user:member,body:{...task,requestKey:randomUUID()}})).status,409);
  }finally{if(release)release();await app.close();await rm(dir,{recursive:true,force:true});}
});
