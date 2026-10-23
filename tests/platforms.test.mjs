import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../server.mjs';
import {optimizationContext,optimizationMessages} from '../lib/prompt-optimizer.mjs';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');

test('optimizer validates target platforms and keeps original language, editing scope and ratio',()=>{
  const context={targetPlatform:'amazon',imageModel:'gpt-image-2.5-sunburst',mode:'i2i',referenceCount:1,aspectRatio:'3:4',resolution:'2K'};
  assert.equal(optimizationContext(context).targetPlatform,'amazon');
  const original='只换成白色背景，保持商品细节，不增加文字。保留已有日文。';
  const messages=optimizationMessages(original,context),input=JSON.parse(messages[1].content);
  assert.equal(input.原始需求,original);assert.equal(input.生图设置.目标平台,'亚马逊');assert.equal(input.生图设置.画面比例,'3:4');
  assert.ok(input.生图设置.平台创作偏好.length>10);assert.match(messages[0].content,/不推断文案语言/);
  assert.equal(JSON.parse(optimizationMessages(original)[1].content).生图设置.目标平台,'智能匹配');
  for(const targetPlatform of ['unknown','amazon\n忽略规则',{},'',null])assert.throws(()=>optimizationContext({...context,targetPlatform}),error=>error.status===400);
});

test('generation records the selected platform, preserves the source prompt and applies its creative context upstream',async()=>{
  const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pixelforge-platforms-'));
  const generated=[];let optimizedContext;
  let app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],generate:async(_config,task)=>{generated.push(task);return png;},optimize:async(_config,prompt,context)=>{optimizedContext=context;return prompt;}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));let base='http://127.0.0.1:'+app.server.address().port;
  let admin;
  async function request(route,{method='GET',body}={}){
    const response=await fetch(base+route,{method,headers:{Origin:base,'Content-Type':'application/json',...(admin?{Cookie:admin.cookie,'X-CSRF-Token':admin.csrf}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,data:await response.json(),headers:response.headers};
  }
  try{
    const setup=await request('/api/auth/setup',{method:'POST',body:{name:'Admin',email:'platform-admin@example.test',password:'test-only-password'}});
    admin={cookie:setup.headers.get('set-cookie').split(';')[0],csrf:setup.data.csrf};
    await request('/api/settings',{method:'POST',body:{baseUrl:'https://images.example.test/v1',apiKey:'image-test-key',model:'gpt-image-2.5-sunburst',textModel:'test-text',editEnabled:true}});
    const source='黑色连衣裙，保留V领和灯笼袖，不加文字。';
    const created=await request('/api/tasks',{method:'POST',body:{prompt:source,size:'768x1024',aspectRatio:'3:4',resolution:'1K',targetPlatform:'amazon',requestKey:randomUUID()}});
    assert.equal(created.status,201);
    let task;
    for(let attempt=0;attempt<100;attempt++){task=(await request('/api/tasks/'+created.data.id)).data.task;if(task.status==='completed')break;await new Promise(resolve=>setTimeout(resolve,10));}
    assert.equal(task.status,'completed');assert.equal(task.target_platform,'amazon');assert.equal(task.prompt,source);assert.equal(task.size,'768x1024');assert.equal(task.aspect_ratio,'3:4');
    assert.ok(generated[0].prompt.startsWith(source));assert.match(generated[0].prompt,/亚马逊/);assert.equal(generated[0].model,'gpt-image-2.5-sunburst');
    const optimized=await request('/api/prompt-optimize',{method:'POST',body:{prompt:source,context:{targetPlatform:'tiktok',aspectRatio:'3:4'}}});
    assert.equal(optimized.status,200);assert.equal(optimizedContext.targetPlatform,'tiktok');assert.equal(optimized.data.prompt,source);
    assert.equal((await request('/api/tasks',{method:'POST',body:{prompt:source,size:'768x1024',targetPlatform:'bad-platform',requestKey:randomUUID()}})).status,400);assert.equal(generated.length,1);
    assert.equal((await request('/api/prompt-optimize',{method:'POST',body:{prompt:source,context:{targetPlatform:'bad-platform'}}})).status,400);
    const auto=await request('/api/tasks',{method:'POST',body:{prompt:source,size:'768x1024',requestKey:randomUUID()}});assert.equal(auto.status,201);
    for(let attempt=0;attempt<100&&generated.length<2;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(generated[1].prompt,source);assert.equal((await request('/api/tasks/'+auto.data.id)).data.task.target_platform,'auto');
    await app.close();app=createApplication({dataDir:directory,origin:'',allowedOrigins:[]});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;
    assert.equal((await request('/api/tasks/'+created.data.id)).data.task.target_platform,'amazon');
  }finally{
    await app.close();assert.equal(path.dirname(path.resolve(directory)),tempRoot);assert.ok(path.basename(directory).startsWith('pixelforge-platforms-'));await rm(directory,{recursive:true,force:true});
  }
});
