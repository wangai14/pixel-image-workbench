import test from 'node:test';
import assert from 'node:assert/strict';
import {writingMessages} from '../lib/prompt-writer.mjs';
import {optimizationMessages} from '../lib/prompt-optimizer.mjs';
import {planningMessages,compilePromptPlan} from '../lib/prompt-plan.mjs';
import {samplePromptPlan} from './fixtures/prompt-plan.mjs';

const reference={role:'reference',mime:'image/png',data:Buffer.from('pixels')};
const context={mode:'i2i',referenceCount:1,creativeGoal:'tryon',outputLanguage:'ja'};

test('try-on planning changes its presentation brief while keeping the same garment and allowing natural drape',()=>{
  let previous='';
  for(let index=0;index<10;index++){
    const messages=planningMessages('',context,[reference]),settings=JSON.parse(messages[1].content[0].text).生图设置;
    assert.equal(typeof settings.穿搭构思,'string');assert.ok(settings.穿搭构思.length>30);
    assert.notEqual(settings.穿搭构思,previous);previous=settings.穿搭构思;
    assert.match(messages[0].content,/自然褶皱与垂坠/);assert.match(messages[0].content,/模特、动作、拍摄角度和场景/);
    assert.match(messages[0].content,/不能把平铺外轮廓/);assert.match(messages[0].content,/不改变.*款式/);
  }
  const prompt=compilePromptPlan(samplePromptPlan(),'',context).prompt;
  assert.match(prompt,/真人上身/);assert.match(prompt,/自然褶皱与垂坠/);assert.match(prompt,/款式/);
  const optimized=optimizationMessages('保留同款外套，重新设计穿搭',context);
  assert.equal(typeof JSON.parse(optimized[1].content).生图设置.穿搭构思,'string');
});

test('batch target preservation, explicit restrictions and non-try-on goals do not acquire random model or scene instructions',()=>{
  const batch={...context,mode:'batch_image',referenceCount:2,fixedReferenceCount:1,batchImageCount:3};
  const messages=writingMessages('保留原模特和姿势，只换衣服',batch,[{...reference,role:'product'},{...reference,role:'target'}]);
  assert.equal(JSON.parse(messages[1].content[0].text).生图设置.穿搭构思,undefined);
  assert.match(messages[0].content,/批量.*保留.*人物.*姿势/);
  const result=compilePromptPlan(samplePromptPlan(),'保留原模特和姿势，只换衣服',batch).prompt;
  assert.match(result,/保留原模特和姿势，只换衣服/);assert.match(result,/每张批量图只保留该图自身的人物、姿势与场景/);
  for(const goal of ['marketing','retouch','auto']){
    const settings=JSON.parse(writingMessages('',{...context,creativeGoal:goal},[reference])[1].content[0].text).生图设置;
    assert.equal(settings.穿搭构思,undefined);
  }
});
