import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';
import {comparison,planDispatch,nodeReport} from '../lib/operations.mjs';
import {workspaceRequest} from '../lib/workspace.mjs';

async function fixture(t){
  const dir=await mkdtemp(path.join(tmpdir(),'pf-ops-'));
  const reviews=[];
  const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],review:async(_service,messages)=>{
    reviews.push(messages);
    return JSON.stringify({report:'候选 2 构图更清楚',action:''});
  }});
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  const auth={};
  async function send(url,body){
    const req=Readable.from(body?[Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{url,method:body?'POST':'GET',headers:{host:'127.0.0.1',origin:'http://127.0.0.1',...auth},socket:{remoteAddress:'127.0.0.1'}});
    const res={setHeader(k,v){if(k.toLowerCase()==='set-cookie')auth.cookie=v.split(';')[0];},writeHead(status){this.status=status;},end(v){this.data=JSON.parse(v);}};
    await app.server.listeners('request')[0](req,res);
    return res;
  }
  const setup=await send('/api/auth/setup',{name:'Admin',email:'admin@example.test',password:'local-test-password'});
  assert.ok(setup.data.csrf,setup.data.error);
  auth['x-csrf-token']=setup.data.csrf;
  const db=app.store.db,user=db.prepare('SELECT id FROM users').get().id;
  return {db,user,send,reviews};
}

test('uploads: concurrent identical files share one record; search beyond legacy 300 and literal wildcards',async t=>{
  const {db,send,user}=await fixture(t);
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
  const responses=await Promise.all([send('/api/assets',bytes),send('/api/assets',bytes)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,201]);
  assert.equal(responses[0].data.asset.id,responses[1].data.asset.id);
  assert.equal(responses.filter(r=>r.data.reused).length,1);
  db.prepare('UPDATE assets SET name=?').run('旧图%_');
  const insert=db.prepare("INSERT INTO assets(id,name,mime,ext,width,height,bytes,owner_id,kind,created_at) VALUES(?,?,'image/png','png',1,1,0,?,'result','2099-01-01')");
  for(let i=0;i<310;i++)insert.run(String(i),'other'+i,user);
  assert.equal((await send('/api/assets')).data.assets.length,300);
  const page=(await send('/api/assets?page=1&q=admin')).data;
  assert.equal(page.pagination.total,311);
  assert.equal(page.assets.length,36);
  const old=(await send('/api/assets?page=3&kind=upload&q=%25_')).data;
  assert.equal(old.pagination.page,1);
  assert.equal(old.pagination.localBytes,bytes.length);
  assert.equal(old.assets.length,1);
  assert.equal((await send('/api/assets?page=-1')).status,400);
  assert.equal((await send('/api/node-report?days=7')).status,200);
  assert.equal((await send('/api/node-report?days=2')).status,400);
});

test('only unstarted tasks may switch away from a cooling channel; compare respects ownership and references',async t=>{
  const {db,user}=await fixture(t);
  const config={base_url:'https://one.example.test/v1',model:'image-a',api_key:'sealed',image_models:'["image-a"]',edit_enabled:1,image_nodes:JSON.stringify([{id:'backup',base_url:'https://two.example.test/v1',enabled:true,api_key:'sealed',image_models:['image-a'],edit_enabled:true}])};
  const now=new Date().toISOString();
  for(const id of ['a','b','c'])db.prepare(`INSERT INTO tasks(id,owner_id,prompt,model,size,reference_ids,status,created_at,started_at,finished_at,error,error_kind,node_id,node_base_url,request_key,result_ids)
    VALUES(?,?,'ad','image-a','1024x1024','["product"]','failed',?,?,?,'HTTP 503','service','primary',?,?,?)`).run(id,user,now,now,now,config.base_url,id,JSON.stringify([id+'-result']));
  const next={model:'image-a',node_id:'primary',reference_ids:'["product"]',status:'waiting'};
  assert.equal(planDispatch(db,config,next,()=>0).node.id,'backup');
  assert.ok(planDispatch(db,{...config,image_nodes:'[]'},next).wait>0);
  for(const change of [{status:'uncertain'},{status:'running'},{started_at:now},{reference_ids:'[]'}])
    assert.deepEqual(planDispatch(db,config,{...next,...change}),{});
  const [row]=nodeReport(db,config,7);
  assert.ok(row.until);assert.equal(row.unavailable,3);assert.equal(row.failed,3);
  assert.doesNotMatch(JSON.stringify(row),/sealed|https:/);
  assert.throws(()=>comparison(db,user,['a','b']));
  db.exec("UPDATE tasks SET status='completed'");
  assert.deepEqual(comparison(db,user,['b','a']).selected.map(s=>s.id),['product','b-result','a-result']);
  assert.throws(()=>comparison(db,'other',['a','b']));
  assert.throws(()=>comparison(db,user,['b','b']));
  db.exec("UPDATE tasks SET reference_ids='[]' WHERE id='b'");
  assert.throws(()=>comparison(db,user,['a','b']));
  db.exec("UPDATE tasks SET owner_hidden=1 WHERE id='c'");
  assert.throws(()=>comparison(db,user,['a','c']));
});

test('comparison endpoint sends ordered candidates to the mock reviewer, without creating any new task',async t=>{
  const {db,user,send,reviews}=await fixture(t);
  const cfg=await send('/api/settings/text',{textBaseUrl:'https://text.example.test/v1',textApiKey:'test-only',textModel:'vision-model'});
  assert.equal(cfg.status,200,cfg.data.error);
  const inputs=['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC'];
  for(const [i,input] of inputs.entries()){
    const {data}=await send('/api/assets',Buffer.from(input,'base64'));
    db.prepare("INSERT INTO tasks(id,owner_id,prompt,model,size,reference_ids,status,created_at,request_key,result_ids) VALUES(?,?,'photo','image-a','auto','[]','completed',?,?,?)")
      .run(String(i),user,new Date().toISOString(),'test-'+i,JSON.stringify([data.asset.id]));
  }
  const res=await send('/api/studio/review',{kind:'compare',taskIds:['1','0']});
  assert.equal(res.status,200,res.data.error);
  assert.equal(res.data.analyzedImageCount,2);
  assert.match(res.data.report,/候选 2/);
  assert.equal(reviews.length,1);
  assert.equal(reviews[0][1].content[2].image_url.url,'data:image/png;base64,'+inputs[1]);
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get().n,2);
});

test('controlled variants do not ask for contradictory compositions',()=>{
  const spec={mode:'variants',prompt:'A/B',images:[{id:'shirt',role:'product'}],directions:['A','B']};
  for(const axis of ['scene','headline']){
    const system=workspaceRequest({...spec,axis}).messages([])[0].content;
    assert.match(system,/单变量/);assert.doesNotMatch(system,/显著的构图/);
  }
  assert.throws(()=>workspaceRequest({...spec,axis:'other'}));
});
