import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../server.mjs';
import {checkCompatibleService} from '../lib/provider.mjs';

async function fixture(t){
 const dir=await mkdtemp(path.join(tmpdir(),'pf-model-sync-'));let release;
 const checks=[];
 const app=createApplication({dataDir:dir,origin:'',allowedOrigins:[],generate:async()=>new Promise(r=>release=r),checkService:async c=>{checks.push(c);return {ok:true,status:200,models:['gpt-image-2','gpt-image-2.6','web-image-auto','custom-paint-v1','gpt-6'],modelFound:true};}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 async function request(route,{method='GET',body,user,csrf}={}){const r=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(user?{Cookie:user.cookie,'X-CSRF-Token':csrf??user.csrf}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json(),headers:r.headers};}
 const setup=await request('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'admin@example.test',password:'test-password-only'}});
 const admin={cookie:setup.headers.get('set-cookie').split(';')[0],csrf:setup.data.csrf};
 await request('/api/settings',{method:'POST',user:admin,body:{baseUrl:'https://primary.example.test/v1',apiKey:'test-primary-secret',model:'gpt-image-2',imageModels:['gpt-image-2','manually-saved'],editEnabled:true,textModel:'text-model'}});
 const saved=await request('/api/settings/nodes',{method:'POST',user:admin,body:{name:'Node A',baseUrl:'https://node-a.example.test/v1',apiKey:'test-node-secret',imageModels:['gpt-image-2','old-custom'],enabled:true,editEnabled:true}});
 const id=saved.data.imageNodes.find(n=>n.name==='Node A').id;
 await request('/api/members',{method:'POST',user:admin,body:{name:'Member',email:'member@example.test',password:'member-password-only'}});
 const login=await request('/api/auth/login',{method:'POST',body:{email:'member@example.test',password:'member-password-only'}});
 const member={cookie:login.headers.get('set-cookie').split(';')[0],csrf:login.data.csrf};
 t.after(async()=>{if(release)release(Buffer.from('image'));await app.close();await rm(dir,{recursive:true,force:true});});
 return {request,admin,member,id,app,checks,getRelease:()=>release};
}

test('admin can preview and merge a node catalog while preserving primary, other models and credentials',async t=>{
 const {request,admin,id,checks}=await fixture(t);
 const preview=await request('/api/settings/nodes/'+id+'/check',{method:'POST',user:admin});
 assert.equal(preview.status,200);assert.equal(preview.data.ok,true);assert.match(preview.data.configVersion,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(preview.data).includes('test-node-secret'));
 const saved=await request('/api/settings/nodes/'+id+'/models',{method:'POST',user:admin,body:{configVersion:preview.data.configVersion,models:['gpt-image-2.6','web-image-auto','custom-paint-v1']}});
 assert.equal(saved.status,200);assert.equal(saved.data.addedCount,3);
 const extra=saved.data.imageNodes.find(n=>n.id===id),primary=saved.data.imageNodes.find(n=>n.id==='primary');
 assert.deepEqual(extra.imageModels,['gpt-image-2','old-custom','gpt-image-2.6','web-image-auto','custom-paint-v1']);
 assert.deepEqual(primary.imageModels,['gpt-image-2','manually-saved']);assert.equal(saved.data.model,'gpt-image-2');
 assert.ok(!JSON.stringify(saved.data).includes('test-node-secret'));
 await request('/api/settings/nodes/'+id+'/check',{method:'POST',user:admin});assert.equal(checks.at(-1).apiKey,'test-node-secret');
 const primaryPreview=await request('/api/settings/nodes/primary/check',{method:'POST',user:admin});
 const primarySaved=await request('/api/settings/nodes/primary/models',{method:'POST',user:admin,body:{configVersion:primaryPreview.data.configVersion,models:['gpt-image-2.6']}});
 assert.equal(primarySaved.status,200);assert.equal(primarySaved.data.model,'gpt-image-2');
 assert.deepEqual(primarySaved.data.imageNodes.find(n=>n.id==='primary').imageModels,['gpt-image-2','manually-saved','gpt-image-2.6']);
 assert.deepEqual(primarySaved.data.imageNodes.find(n=>n.id===id).imageModels,extra.imageModels);
 assert.equal((await request('/api/settings',{user:admin})).data.textModel,'text-model');
});

test('model sync enforces admin, CSRF, stale credentials, queue and configured-model limits',async t=>{
 const {request,admin,member,id,getRelease}=await fixture(t);
 const url='/api/settings/nodes/'+id+'/models';
 const preview=await request('/api/settings/nodes/'+id+'/check',{method:'POST',user:admin});
 const body={configVersion:preview.data.configVersion,models:['gpt-image-2.6']};
 assert.equal((await request(url,{method:'POST',user:member,body})).status,403);
 assert.equal((await request(url,{method:'POST',user:admin,csrf:'bad',body})).status,403);
 assert.equal((await request(url,{method:'POST',user:admin,body:{...body,models:['<script>']}})).status,400);
 const tooMany=Array.from({length:100},(_,i)=>'gpt-image-new-'+i);
 assert.equal((await request(url,{method:'POST',user:admin,body:{...body,models:tooMany}})).status,400);
 await request('/api/settings/nodes',{method:'POST',user:admin,body:{id,apiKey:'new-node-secret'}});
 assert.equal((await request(url,{method:'POST',user:admin,body})).status,409);
 const fresh=await request('/api/settings/nodes/'+id+'/check',{method:'POST',user:admin});
 const task=await request('/api/tasks',{method:'POST',user:admin,body:{prompt:'test',model:'gpt-image-2',size:'1024x1024',requestKey:randomUUID()}});assert.equal(task.status,201);
 while(!getRelease())await new Promise(r=>setTimeout(r,5));
 assert.equal((await request(url,{method:'POST',user:admin,body:{...body,configVersion:fresh.data.configVersion}})).status,409);
});

test('large model catalogs expose a clear truncation signal instead of silently hiding the limit',async()=>{
 const models=Array.from({length:550},(_,i)=>({id:'gpt-image-'+i}));
 const result=await checkCompatibleService({base_url:'https://example.test/v1',apiKey:'test-secret',model:'gpt-image-549'},async()=>({status:200,body:Buffer.from(JSON.stringify({data:models}))}));
 assert.equal(result.ok,true);assert.equal(result.modelFound,true);assert.equal(result.catalogTotal,550);assert.equal(result.models.length,500);assert.equal(result.catalogTruncated,true);
});
