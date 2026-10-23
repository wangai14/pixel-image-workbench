import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizationContext} from '../lib/prompt-optimizer.mjs';
import {creativeGoals} from '../lib/creative-goals.mjs';
import {compilePromptPlan,normalizePromptPlan,planningMessages} from '../lib/prompt-plan.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';
import {suiteFixture} from './fixtures/suite-plan.mjs';

test('all goals and their scoped options reach planning without allowing invented measurements or invalid choices',()=>{
  for(const value of ['details','colors','suite','size'])assert.ok(creativeGoals.some(goal=>goal.value===value));
  const c=optimizationContext({creativeGoal:'tryon',goalOptions:{modelType:'female',pose:'walk',angle:'side',scene:'park'}});
  assert.equal(c.goalOptions.pose,'walk');
  assert.throws(()=>optimizationContext({creativeGoal:'tryon',goalOptions:{pose:'unknown'}}),/选项/);
  assert.throws(()=>compilePromptPlan(samplePromptPlan(),'',{creativeGoal:'size'}),/尺寸|尺码/);
  const sizePlan=samplePromptPlan();Object.assign(sizePlan.shot,{copyMode:'specified',body:'M：胸围96cm，衣长65cm',textShare:20});
  const sized=compilePromptPlan(sizePlan,'',{creativeGoal:'size',goalOptions:{measurements:'M：胸围96cm，衣长65cm'}}).prompt;
  assert.match(sized,/胸围96cm，衣长65cm/);
  assert.throws(()=>compilePromptPlan({...sizePlan,shot:{...sizePlan.shot,body:'M 胸围99cm'}},'',{creativeGoal:'size',goalOptions:{measurements:'M 胸围96cm'}}),/未提供的数值/);
  assert.throws(()=>compilePromptPlan(samplePromptPlan(),'',{creativeGoal:'size',goalOptions:{measurements:'M L XL'}}),/数值|单位/);
});

test('suite plans compile separate named prompts sharing the product instead of one repeated prompt or a collage',()=>{
  const plan=suiteFixture(),context={creativeGoal:'suite',referenceCount:3,mode:'i2i',goalOptions:{suiteCount:3,colors:'红色、白色、黑色'}};
  assert.equal(normalizePromptPlan(plan).shots.length,3);
  const result=compilePromptPlan(plan,'保留品牌名“SOSOVE”',context);
  assert.equal(result.prompts.length,3);assert.equal(new Set(result.prompts.map(item=>item.prompt)).size,3);
  for(const item of result.prompts){assert.match(item.prompt,/SOSOVE/);assert.match(item.prompt,/红色杯子/);assert.match(item.prompt,/仅生成本张/);}
  assert.match(result.prompts[2].prompt,/红色、白色、黑色/);assert.doesNotMatch(result.prompts[2].prompt,/以第1张参考图中的商品款式和颜色为主/);
  const messages=planningMessages('',context,[{role:'reference',mime:'image/png',data:Buffer.from('pixels')}]);
  assert.match(messages[0].content,/"version":2/);assert.match(messages[0].content,/"shots"/);
  assert.throws(()=>compilePromptPlan({...plan,shots:plan.shots.slice(0,1)},'',context),/套图/);
  assert.throws(()=>compilePromptPlan(plan,'',{...context,mode:'batch_image'}),/批量|套图/);
});
