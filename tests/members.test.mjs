import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../server.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));

test('admins can delete accounts, revoke access and reuse email without losing shared work',async()=>{
  const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pixelforge-members-'));
  let release,generated=0;
  const generate=async(_config,_task,_refs,signal)=>{
    if(generated++===0)await new Promise((resolve,reject)=>{
      if(signal.aborted){reject(new Error('aborted'));return;}
      const abort=()=>reject(new Error('aborted'));
      release=()=>{signal.removeEventListener('abort',abort);resolve();};
      signal.addEventListener('abort',abort,{once:true});
    });
    return png;
  };
  let app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],concurrency:1,generate});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  let base='http://127.0.0.1:'+app.server.address().port;
  async function request(route,{method='GET',user={},body,headers={}}={}){
    const raw=Buffer.isBuffer(body);
    const response=await fetch(base+route,{method,headers:{Origin:base,...(!raw&&body?{'Content-Type':'application/json'}:{}),...(user.cookie?{Cookie:user.cookie,'X-CSRF-Token':user.csrf}:{}),...headers},body:body===undefined?undefined:raw?body:JSON.stringify(body)});
    const data=(response.headers.get('content-type')||'').includes('application/json')?await response.json():Buffer.from(await response.arrayBuffer());
    return {status:response.status,data,headers:response.headers};
  }
  const session=result=>({id:result.data.user.id,cookie:result.headers.get('set-cookie').split(';')[0],csrf:result.data.csrf});
  try{
    const setup=await request('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'admin@example.test',password:'test-only-password'}});
    assert.equal(setup.status,201);const admin=session(setup);
    const account={name:'Original member',email:'member@example.test',password:'test-member-password'};
    assert.equal((await request('/api/members',{method:'POST',user:admin,body:account})).status,201);
    const member=session(await request('/api/auth/login',{method:'POST',body:account}));
    const route='/api/members/'+member.id;
    assert.equal((await request(route,{method:'DELETE'})).status,401);
    assert.equal((await request('/api/members/'+admin.id,{method:'DELETE',user:member})).status,403);
    assert.equal((await request(route,{method:'DELETE',user:admin,headers:{'X-CSRF-Token':'wrong'}})).status,403);
    assert.equal((await request(route,{method:'DELETE',user:admin,headers:{Origin:'https://untrusted.example.test'}})).status,403);
    assert.equal((await request('/api/members/'+admin.id,{method:'DELETE',user:admin})).status,400);
    assert.equal((await request('/api/members/missing',{method:'DELETE',user:admin})).status,404);

    await request('/api/settings',{method:'POST',user:admin,body:{baseUrl:'https://example.test/v1',model:'test-image',apiKey:'test-only-image-key',editEnabled:true}});
    const uploaded=await request('/api/assets',{method:'POST',user:member,body:png,headers:{'X-File-Name':'product.png'}});
    assert.equal(uploaded.status,201);const assetId=uploaded.data.asset.id;
    const job={prompt:'Keep the product',size:'1024x1024',referenceIds:[assetId]};
    const first=await request('/api/tasks',{method:'POST',user:member,body:{...job,requestKey:randomUUID()}});
    const second=await request('/api/tasks',{method:'POST',user:member,body:{...job,requestKey:randomUUID()}});
    assert.equal(first.status,201);assert.equal(second.status,201);
    for(let attempt=0;attempt<100&&!release;attempt++)await tick();
    assert.equal(typeof release,'function');
    assert.equal((await request('/api/tasks/'+first.data.id,{user:admin})).data.task.status,'running');
    assert.equal((await request('/api/tasks/'+second.data.id,{user:admin})).data.task.status,'waiting');

    assert.equal((await request(route,{method:'DELETE',user:admin})).status,200);
    assert.ok(!(await request('/api/members',{user:admin})).data.members.some(item=>item.id===member.id));
    assert.equal((await request('/api/assets',{user:member})).status,401);
    assert.equal((await request('/api/auth/login',{method:'POST',body:account})).status,401);
    assert.equal((await request(route,{method:'PATCH',user:admin,body:{disabled:false}})).status,404);
    assert.equal((await request(route,{method:'DELETE',user:admin})).status,404);
    assert.deepEqual((await request('/media/'+assetId,{user:admin})).data,png);
    assert.ok((await request('/api/assets',{user:admin})).data.assets.some(item=>item.id===assetId));

    release();
    for(const id of [first.data.id,second.data.id]){
      let task;
      for(let attempt=0;attempt<100;attempt++){task=(await request('/api/tasks/'+id,{user:admin})).data.task;if(task.status==='completed')break;await tick();}
      assert.equal(task.status,'completed');assert.equal(task.owner_id,member.id);assert.equal(task.owner_name,account.name);
      assert.equal(task.result_ids.length,1);assert.deepEqual((await request('/media/'+task.result_ids[0],{user:admin})).data,png);
    }
    const replacement={...account,name:'New member',password:'replacement-password'};
    assert.equal((await request('/api/members',{method:'POST',user:admin,body:replacement})).status,201);
    const newLogin=await request('/api/auth/login',{method:'POST',body:replacement});assert.equal(newLogin.status,200);assert.notEqual(newLogin.data.user.id,member.id);

    const extraAdmin={name:'Another admin',email:'another-admin@example.test',password:'another-admin-password',role:'admin'};
    assert.equal((await request('/api/members',{method:'POST',user:admin,body:extraAdmin})).status,201);
    const other=session(await request('/api/auth/login',{method:'POST',body:extraAdmin}));
    await request('/api/members/'+other.id,{method:'PATCH',user:admin,body:{disabled:true}});
    assert.equal((await request('/api/members/'+other.id,{method:'DELETE',user:admin})).status,200);

    await app.close();app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],generate});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;
    const members=(await request('/api/members',{user:admin})).data.members;
    assert.ok(!members.some(item=>item.id===member.id||item.id===other.id));
    assert.ok(members.some(item=>item.id===newLogin.data.user.id));
    assert.equal((await request('/api/assets',{user:member})).status,401);
    assert.equal((await request('/api/members/'+other.id,{method:'PATCH',user:admin,body:{disabled:false}})).status,404);
    assert.equal((await request('/api/tasks',{user:admin})).data.tasks.filter(item=>item.owner_id===member.id).length,2);
  }finally{
    if(release)release();await app.close();
    assert.equal(path.dirname(path.resolve(directory)),tempRoot);assert.ok(path.basename(directory).startsWith('pixelforge-members-'));
    await rm(directory,{recursive:true,force:true});
  }
});
