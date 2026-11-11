import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../server.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';
import {suiteFixture} from './fixtures/suite-plan.mjs';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');

test('team plans persist immutable versions with validation, access controls, conflict detection and no model calls',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'pf-saved-plans-'));let app,base,admin,member,calls=0;
 const start=async()=>{app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],planPrompt:async()=>{calls++;},generate:async()=>{calls++;}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;};
 const req=async(route,{method='GET',body,user=admin,csrf}={})=>{const r=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(user?{Cookie:user.cookie,'X-CSRF-Token':csrf??user.csrf}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};};
 const auth=r=>({cookie:r.headers.get('set-cookie').split(';')[0],csrf:r.data.csrf});
 try{
  await start();admin=auth(await req('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'saved@example.test',password:'test-saved-password'}}));
  await req('/api/members',{method:'POST',body:{name:'Member',email:'member@example.test',password:'test-member-password'}});member=auth(await req('/api/auth/login',{method:'POST',body:{email:'member@example.test',password:'test-member-password'}}));
  const body={name:'杯子 <主图>',requirements:'不加文字',plan:samplePromptPlan(),context:{creativeGoal:'marketing',mode:'t2i',referenceCount:0,aspectRatio:'3:4',imageModel:'image-a'},references:[],prompts:['手动整理的商品构图提示词']};
  assert.equal((await req('/api/plans',{user:null})).status,401);
  assert.equal((await req('/api/plans',{method:'POST',body,csrf:'bad'})).status,403);
  const created=await req('/api/plans',{method:'POST',body});assert.equal(created.status,201);const id=created.data.id;assert.equal(created.data.version,1);
  let detail=(await req('/api/plans/'+id,{user:member})).data;assert.equal(detail.revision.prompts[0],body.prompts[0]);assert.equal(detail.name,body.name);
  assert.equal((await req('/api/plans/'+id,{method:'POST',body:{...body,baseVersion:1},user:member})).status,403);
  const next={...body,name:'杯子新构图',baseVersion:1,plan:samplePromptPlan(),prompts:['第二版手工提示词']};next.plan.design.background='浅蓝背景';
  assert.equal((await req('/api/plans/'+id,{method:'POST',body:next})).data.version,2);
  assert.equal((await req('/api/plans/'+id,{method:'POST',body:next})).status,409);
  detail=(await req('/api/plans/'+id+'?version=1')).data;assert.equal(detail.version,1);assert.equal(detail.latestVersion,2);assert.equal(detail.revision.plan.design.background,body.plan.design.background);
  assert.equal((await req('/api/plans?q='+encodeURIComponent('新构图')+'&page=1')).data.pagination.total,1);
  assert.equal((await req('/api/plans',{method:'POST',body:null})).status,400);
  assert.equal((await req('/api/plans',{method:'POST',body:{...body,requirements:'保留品牌名“SOSOVE”',prompts:['未保留的文字']}})).status,400);
  for(const bad of [{...body,name:''},{...body,plan:{}},{...body,references:[{id:'missing',role:'reference'}]},{...body,prompts:['']},{...body,references:[{id:'data:image/png;base64,AAAA',role:'reference'}]}])assert.equal((await req('/api/plans',{method:'POST',body:bad})).status,400);
  const upload=await fetch(base+'/api/assets',{method:'POST',headers:{Origin:base,Cookie:admin.cookie,'X-CSRF-Token':admin.csrf,'X-File-Name':'reference.png'},body:png});
  assert.equal(upload.status,201);const ref=(await upload.json()).asset;
  const imageBody={...body,name:'图生图',context:{...body.context,mode:'i2i',referenceCount:1},references:[{id:ref.id,role:'reference'}]};
  const imagePlan=await req('/api/plans',{method:'POST',body:imageBody});assert.equal(imagePlan.status,201);
  const imageDetail=(await req('/api/plans/'+imagePlan.data.id)).data;assert.equal(imageDetail.revision.references[0].available,true);assert.equal(imageDetail.revision.references[0].id,ref.id);assert.ok(!JSON.stringify(imageDetail).includes(png.toString('base64')));
  app.store.db.prepare('UPDATE assets SET archived=1 WHERE id=?').run(ref.id);
  assert.equal((await req('/api/plans/'+imagePlan.data.id)).data.revision.references[0].available,false);
  assert.equal((await req('/api/plans',{method:'POST',body:imageBody})).status,400);
  const suite={...body,name:'套图',plan:suiteFixture(),context:{creativeGoal:'suite',goalOptions:{suiteCount:3,colors:'红色、白色'},mode:'t2i',referenceCount:0},prompts:['套图一','套图二','套图三']};assert.equal((await req('/api/plans',{method:'POST',body:suite})).status,201);
  await app.close();await start();detail=(await req('/api/plans/'+id)).data;assert.equal(detail.latestVersion,2);assert.equal(detail.revision.prompts[0],'第二版手工提示词');
  assert.equal((await req('/api/plans/'+id,{method:'DELETE',user:member})).status,403);
  assert.equal((await req('/api/plans/'+id,{method:'DELETE'})).status,200);assert.equal((await req('/api/plans/'+id)).status,404);
  assert.equal(calls,0);assert.equal(app.store.db.prepare('SELECT count(*) n FROM tasks').get().n,0);
 }finally{if(app)await app.close();await rm(dir,{recursive:true,force:true});}
});
