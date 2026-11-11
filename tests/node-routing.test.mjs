import test from 'node:test';
import assert from 'node:assert/strict';
import {selectImageNode} from '../lib/image-nodes.mjs';

const config={base_url:'https://primary.example.test/v1',api_key:'sealed',model:'image-a',image_models:'["image-a"]',edit_enabled:1,image_nodes:JSON.stringify([{id:'second',base_url:'https://second.example.test/v1',api_key:'sealed',image_models:['image-a'],enabled:true,edit_enabled:true}])};
const now=Date.parse('2026-11-04T01:00:00Z');
const failures=Array.from({length:3},(_,i)=>({status:'failed',error:'图片接口返回 HTTP 503',finished_at:new Date(now-i*1000).toISOString()}));
test('routing cools repeated service failures but not user errors, keeps unknown nodes and never bypasses all-node cooldown',()=>{
  const health={primary:failures,second:[]};
  assert.equal(selectImageNode(config,'image-a',false,()=>0,{history:health,now}).id,'second');
  assert.throws(()=>selectImageNode(config,'image-a',false,()=>0,{history:{primary:failures,second:failures},now}),/冷却/);
  assert.equal(selectImageNode(config,'image-a',false,()=>0,{history:health,now:now+301000}).id,'primary');
  for(const error of ['invalid prompt','content policy violation','HTTP 403 内容审核未通过','生图接口已返回结果，但图片链接未通过校验','已停止等待，上游可能继续处理','服务重启时任务尚未结束']){
    assert.equal(selectImageNode(config,'image-a',false,()=>0,{history:{primary:failures.map(t=>({...t,error,status:'uncertain'}))},now}).id,'primary');
  }
  assert.equal(selectImageNode(config,'image-a',true,n=>n-1).id,'second');
  assert.throws(()=>selectImageNode(config,'other',false,()=>0,{history:health,now}),/没有已启用/);
});

test('routing weights recent completed versus service failures, and an intervening success ends consecutive cooldown',()=>{
  let slots;
  selectImageNode(config,'image-a',false,n=>{slots=n;return n-1;},{history:{primary:[...failures.slice(0,2),{status:'completed'}],second:[]},now});
  assert.ok(slots>2,'selection uses weighted integer slots');
  assert.equal(selectImageNode(config,'image-a',false,()=>4,{history:{primary:[...failures.slice(0,2),{status:'completed'}],second:[]},now}).id,'second');
  assert.equal(selectImageNode(config,'image-a',false,()=>0,{history:{primary:[{status:'completed'},...failures]},now}).id,'primary');
});
