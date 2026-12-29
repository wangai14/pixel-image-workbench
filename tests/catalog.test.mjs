import test from 'node:test';
import assert from 'node:assert/strict';
import {createApplication} from '../server.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {workspaceRequest} from '../lib/workspace.mjs';
import {parseVariants} from '../lib/catalog.mjs';
import {submitSuiteTasks} from '../lib/suite-tasks.mjs';

test('catalog is team-readable, versioned and stores only uploaded references; variants use a separate idempotent group',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pf-catalog-'));
  const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[]});
  try{
    await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+app.server.address().port;
    const post=async (route,data,auth={})=>fetch(base+route,{method:'POST',headers:{Origin:base,...auth},body:Buffer.isBuffer(data)?data:JSON.stringify(data)});
    const auth=async r=>({Cookie:r.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':(await r.json()).csrf});
    const admin=await auth(await post('/api/auth/setup',{name:'Admin',email:'admin@example.test',password:'test-admin-password'}));
    const member={name:'Member',email:'member@example.test',password:'test-other-password'};
    await post('/api/members',member,admin);
    const other=await auth(await post('/api/auth/login',member));
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
    const asset=(await (await post('/api/assets',png,admin)).json()).asset;
    const profile={name:'蓝裙',sku:'sku123',kind:'product',dna:'方领',refs:[{id:asset.id,role:'product',src:'discard-me'}]};
    const route='/api/catalog';
    assert.equal((await post(route,profile)).status,401);
    assert.equal((await post(route,profile,{...admin,'X-CSRF-Token':'bad'})).status,403);
    assert.equal((await post(route,{...profile,kind:'model'},admin)).status,400);
    const {id}=await (await post(route,profile,admin)).json();
    const list=async()=> (await (await fetch(base+route,{headers:other})).json()).profiles;
    const [item]=await list();
    assert.ok(id);assert.equal(item.id,id);assert.deepEqual(item.refs,[{id:asset.id,role:'product'}]);
    assert.equal((await post(route,{...item,remove:true},other)).status,403);
    assert.equal((await post(route,{...item,name:'更新'},admin)).status,200);
    assert.equal((await post(route,item,admin)).status,409);
    assert.equal((await post(route,{...item,version:2,remove:true},admin)).status,200);
    assert.deepEqual(await list(),[]);
    const db=app.store.db;
    assert.equal(db.prepare('SELECT count(*) AS n FROM assets').get().n,1);
    db.prepare("UPDATE assets SET kind='result'").run();
    assert.equal((await post(route,profile,admin)).status,400);
    db.prepare("UPDATE assets SET kind='upload'").run();
    await post('/api/settings',{teamName:'test',baseUrl:'https://images.example.test/v1',apiKey:'test-secret',model:'test-image',imageModels:['test-image'],editEnabled:true},admin);
    const config=db.prepare('SELECT * FROM settings WHERE id=1').get();
    const batch={kind:'variants',size:'768x1024',requestKey:'unique-request-12345',referenceIds:[asset.id],prompts:Array.from({length:10},(_,i)=>({name:'方向'+i,prompt:'方案'+i}))};
    const submit=b=>submitSuiteTasks(db,config,item.owner,b);
    assert.throws(()=>submit({...batch,kind:''}),/2–7/);
    assert.throws(()=>submit({...batch,referenceIds:[]}),/参考图/);
    assert.equal(submit(batch).count,10);
    assert.equal(submit(batch).alreadySubmitted,true);
    const rows=db.prepare('SELECT prompt FROM tasks').all();
    assert.equal(rows.length,10);assert.ok(rows.every(r=>r.prompt.includes('广告创意')));
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});

test('variant planning requires a product and unique directions, validates AI response',()=>{
  const body={mode:'variants',directions:['近景','全身'],images:[{role:'product',id:'prod'}],prompt:'裙子'};
  const action=workspaceRequest(body);
  assert.equal(action.variantCount,2);
  assert.match(action.messages([])[1].content,/近景/);
  assert.throws(()=>workspaceRequest({...body,images:[]}),/商品/);
  assert.throws(()=>workspaceRequest({...body,directions:['全身','全身']}),/不同/);
  assert.throws(()=>parseVariants('["重复","重复"]',2),/格式/);
  assert.throws(()=>parseVariants('hello',2),/格式/);
  assert.deepEqual(parseVariants('["近景","全身"]',2),['近景','全身']);
});
