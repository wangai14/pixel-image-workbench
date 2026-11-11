import test from 'node:test';
import assert from 'node:assert/strict';
import {generateCompatibleImage} from '../lib/provider.mjs';
import {imageProtocol} from '../lib/image-protocol.mjs';
import {selectImageNode} from '../lib/image-nodes.mjs';

const models=['web-image-auto','codex-gpt-image-2.6','gpt-image-2.6','gpt-image-2.6-flare','gpt-image-2.6-sunburst','plus-codex-gpt-image-2','plus-codex-gpt-image-2.6','plus-gpt-image-2.6','plus-gpt-image-2.6-flare','plus-gpt-image-2.6-sunburst'];
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
const config={base_url:'https://fixture.example.test/v1',apiKey:'fixture-key',protocol:'auto',edit_enabled:true};
test('new listed image model IDs pass unchanged through the OpenAI-compatible generation and edit adapters',async()=>{
 for(const model of models){
  assert.equal(imageProtocol(config,model),'openai-images');let sent;
  const request=async(url,options)=>{sent={url,options};return {status:200,body:Buffer.from(JSON.stringify({data:[{b64_json:png.toString('base64')}]}))};};
  const task={model,prompt:'一只陶瓷杯',size:'1024x1024'};
  await generateCompatibleImage(config,task,[],undefined,request);
  assert.equal(sent.url,'https://fixture.example.test/v1/images/generations');assert.equal(JSON.parse(sent.options.body).model,model);
  await generateCompatibleImage(config,task,[{data:png,mime:'image/png',ext:'png'}],undefined,request);
  const form=await new Response(sent.options.body,{headers:{'Content-Type':sent.options.headers['Content-Type']}}).formData();
  assert.equal(sent.url,'https://fixture.example.test/v1/images/edits');assert.equal(form.get('model'),model);assert.equal(form.get('size'),'1024x1024');assert.ok(form.get('image'));
 }
});

test('new image models are routed only to the node which declares them',()=>{
 const settings={base_url:'https://other.example.test/v1',api_key:'fixture-key',model:'gpt-image-2',image_models:'["gpt-image-2"]',edit_enabled:1,
  image_nodes:JSON.stringify([{id:'new-models',name:'New models',base_url:'https://images.example.test/v1',api_key:'fixture-key',enabled:true,edit_enabled:true,image_models:models}])};
 for(const model of models){
  assert.equal(selectImageNode(settings,model,false,()=>0).id,'new-models');
  assert.equal(selectImageNode(settings,model,true,()=>0).id,'new-models');
 }
 const disabled=JSON.parse(settings.image_nodes);disabled[0].enabled=false;
 assert.throws(()=>selectImageNode({...settings,image_nodes:JSON.stringify(disabled)},models[0],false,()=>0),{status:409});
});

test('a definite upstream unsupported-account error remains visible without retrying another model',async()=>{
 let count=0;
 const request=async()=>{count++;return {status:400,body:Buffer.from(JSON.stringify({error:{message:"The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account."}}))};};
 await assert.rejects(generateCompatibleImage(config,{model:'gpt-image-2.6',prompt:'cup',size:'1024x1024'},[],undefined,request),e=>e.definitive===true&&e.message.includes('gpt-6.1-sol'));
 assert.equal(count,1);
});
