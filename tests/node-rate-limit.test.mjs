import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';

test('catalog checks have independent node budgets, shared primary aliases and explicit local retry details',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pf-node-limits-'));let calls=0;
  const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],checkService:async()=>{calls++;return {ok:true,status:200,modelFound:true,models:['test-model']};}});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;let auth={};
  async function request(route,body={}){const r=await fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...auth},body:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
  try{
    const setup=await request('/api/auth/setup',{name:'Test',email:'test@example.test',password:'test-only-password'});
    auth={Cookie:setup.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':setup.data.csrf};
    await request('/api/settings',{baseUrl:'https://primary.example.test/v1',apiKey:'test-key',model:'test-model'});
    const added=await request('/api/settings/nodes',{name:'Extra',baseUrl:'https://extra.example.test/v1',apiKey:'extra-key',imageModels:['test-model']});
    const id=added.data.imageNodes.find(n=>n.name==='Extra').id;
    for(let i=0;i<8;i++)assert.equal((await request('/api/settings/nodes/'+id+'/check')).status,200);
    for(let i=0;i<8;i++)assert.equal((await request('/api/settings/check')).status,200,'other nodes must not exhaust the primary budget');
    for(let i=0;i<7;i++)assert.equal((await request('/api/settings/nodes/primary/check')).status,200);
    const before=calls,r=await request('/api/settings/check');
    assert.equal(r.status,429);assert.equal(r.data.code,'LOCAL_RATE_LIMIT');assert.ok(r.data.retryAfterSeconds>0&&r.data.retryAfterSeconds<=900);assert.equal(Number(r.headers.get('retry-after')),r.data.retryAfterSeconds);assert.match(r.data.error,/面板.*限制.*\d+.*秒/);assert.equal(calls,before);
    assert.equal((await request('/api/settings/nodes/primary/check')).status,429,'aliases must share one budget');
    assert.equal((await request('/api/settings/nodes/'+id+'/check')).status,200);
    // Expire only this fixture's primary window; no production state is touched.
    app.store.db.prepare("UPDATE rate_limits SET expires=0 WHERE id=?").run('node-check:'+setup.data.user.id+':primary');
    assert.equal((await request('/api/settings/check')).status,200);
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
