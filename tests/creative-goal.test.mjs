import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizationContext,optimizationMessages} from '../lib/prompt-optimizer.mjs';
import {planningMessages,compilePromptPlan} from '../lib/prompt-plan.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';

test('marketing intent reaches the actual planner and compiled image-edit request instead of being discarded as retouching',()=>{
  const context={mode:'i2i',referenceCount:3,creativeGoal:'marketing',outputLanguage:'ja',aspectRatio:'3:4'};
  assert.equal(optimizationContext(context).creativeGoal,'marketing');
  const messages=planningMessages('',context,[{mime:'image/png',data:Buffer.from('pixels'),role:'reference'}]);
  const input=JSON.parse(messages[1].content[0].text);
  assert.equal(input.生图设置.创作目标,'商品营销主图');
  assert.match(messages[0].content,/保留商品身份.*重新设计背景/);
  const compiled=compilePromptPlan(samplePromptPlan(),'',context).prompt;
  assert.match(compiled,/商品营销主图/);assert.match(compiled,/背景、构图和卖点版式/);
});

test('retouching remains a distinct goal, invalid goals fail and legacy callers stay compatible',()=>{
  assert.equal(optimizationContext().creativeGoal,undefined);
  for(const value of ['unknown',null,{},123])assert.throws(()=>optimizationContext({creativeGoal:value}),/创作目标无效/);
  const result=compilePromptPlan(samplePromptPlan(),'',{creativeGoal:'retouch'}).prompt;
  assert.match(result,/商品精修图/);assert.match(result,/按原图构图精修/);assert.doesNotMatch(result,/不自动要求保留背景/);
  assert.match(optimizationMessages('保留商品',{creativeGoal:'marketing'})[0].content,/选择营销主图且指定语言可视为允许/);
});

test('marketing respects explicit no-copy requests and ordinary multiple references produce a single design',()=>{
  const context={mode:'i2i',referenceCount:3,creativeGoal:'marketing',outputLanguage:'ja'};
  const compiled=compilePromptPlan(samplePromptPlan(),'不要添加文字',context).prompt;
  assert.match(compiled,/不是逐张生成/);assert.match(compiled,/以第1张参考图中的商品款式和颜色为主/);assert.match(compiled,/不添加任何新标题/);
  const plan=samplePromptPlan();Object.assign(plan.shot,{copyMode:'new',textShare:20,headline:'商品タイトル'});
  assert.throws(()=>compilePromptPlan(plan,'不要添加文字',context),/原文要求不新增文字/);
  plan.shot.restrictions='不得增加参考图以外的文字';
  const withCopy=compilePromptPlan(plan,'',context).prompt;
  assert.match(withCopy,/必须排版上列已确认的标题及文案/);assert.match(withCopy,/不能删除本次获准文案/);
});
