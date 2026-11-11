import test from 'node:test';
import assert from 'node:assert/strict';
import {planningMessages,compilePromptPlan} from '../lib/prompt-plan.mjs';
import {writingMessages} from '../lib/prompt-writer.mjs';
import {optimizationMessages} from '../lib/prompt-optimizer.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';
import {creativeGoal} from '../lib/creative-goals.mjs';

const refs=[{role:'reference',mime:'image/png',data:Buffer.from('fixture-only')}];
test('the planner receives one output contract and product-grounded art direction, not a prose contract overridden by JSON',()=>{
  for(const goal of ['marketing','hook','tryon','suite']){
    const context={creativeGoal:goal,mode:'i2i',referenceCount:1,outputLanguage:'ja',goalOptions:goal==='suite'?{suiteCount:3}:{}};
    const messages=planningMessages('保留商品，禁止价格',context,refs),system=messages[0].content;
    assert.doesNotMatch(system,/只输出提示词正文|不写.*JSON|取代前文|取代上面的单图/);
    assert.equal((system.match(/"version":/g)||[]).length,1,'only one complete output example');
    assert.match(system,/视觉构思/);assert.match(system,/商品特征/);assert.match(system,/换成另一件商品/);
    assert.match(system,goal==='suite'?/"version":2/:/"version":1/);
    assert.equal(messages[1].content.filter(x=>x.type==='image_url').length,1);
  }
  assert.match(writingMessages('',{creativeGoal:'marketing'},refs)[0].content,/只输出提示词正文/);
  assert.match(optimizationMessages('黑色连衣裙营销图',{creativeGoal:'marketing',referenceCount:1})[0].content,/视觉构思/);
  assert.match(optimizationMessages('黑色连衣裙营销图',{creativeGoal:'marketing',referenceCount:1})[0].content,/并没有看到图片/);
  for(const goal of ['retouch','size'])assert.doesNotMatch(planningMessages('只做指定修改',{creativeGoal:goal},refs)[0].content,/先构思三个/);
});

test('compiled prompts lead with the chosen scene rather than generic rules while retaining editable facts and hard constraints',()=>{
  const plan=samplePromptPlan(),before=structuredClone(plan);
  const source='保留品牌名“SOSOVE”，不要新增文字或价格。';
  const context={creativeGoal:'marketing',mode:'i2i',referenceCount:1,aspectRatio:'3:4',outputLanguage:'ja'};
  const result=compilePromptPlan(plan,source,context);
  assert.ok(result.prompt.indexOf(plan.shot.scene)<80,'the concrete scene must be visible at the start');
  assert.ok(result.prompt.indexOf(plan.shot.composition)<180,'composition must precede the long preservation rules');
  assert.ok(!result.prompt.includes(creativeGoal('marketing').guidance),'planner instructions must not be copied verbatim to the image model');
  assert.ok(result.prompt.length<850,'the concise fixture must not grow into a long planning report');
  assert.ok(result.prompt.includes(source));assert.match(result.prompt,/不添加任何新标题/);
  for(const section of ['product','design','shot'])for(const [key,value]of Object.entries(plan[section])){
    if(typeof value==='string'&&value&&!['copyMode','typography'].includes(key))assert.ok(result.prompt.includes(value),'preserve editable field '+section+'.'+key);
  }
  assert.deepEqual(result.plan,before);assert.match(result.prompt,/画布比例：3:4/);assert.match(result.prompt,/图片新增文案语言：日语/);
  const modified=structuredClone(plan);modified.shot.scene='杯子放在窗边窄台，杯耳朝向窗光';modified.shot.composition='偏左低机位，杯耳投影形成右侧观看线索';
  const edited=compilePromptPlan(modified,source,context);assert.ok(edited.prompt.startsWith('【单图构图与文案】\n场景与使用方式：杯子放在窗边窄台'));assert.ok(edited.prompt.includes(modified.shot.composition));
});
