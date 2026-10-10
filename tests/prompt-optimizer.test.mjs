import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizationMessages,optimizationResult,literalPictureText } from '../lib/prompt-optimizer.mjs';
import { optimizeCompatiblePrompt } from '../lib/provider.mjs';

const config={base_url:'https://text.example.test/v1',apiKey:'test-key',text_model:'test-model'};
const response=(content,finish_reason='stop')=>async()=>({status:200,body:Buffer.from(JSON.stringify({choices:[{message:{content},finish_reason}]}))});

test('optimizer sends the untouched source and context without pretending to see reference pixels',async()=>{
  const original='杯身文字“Tea & Joy 02”必须保留，2 个杯子，左边改红色，右边保持不变。';
  const context={imageModel:'gemini-3.1-flash-image',mode:'i2i',referenceCount:2,aspectRatio:'4:5',resolution:'2K'};
  let sent;
  await optimizeCompatiblePrompt(config,original,async(url,options)=>{sent=JSON.parse(options.body);return response(original)();},context);
  assert.equal(sent.temperature,0.3);assert.equal(sent.stream,false);assert.equal(sent.model,config.text_model);
  const input=JSON.parse(sent.messages[1].content);
  assert.equal(input.原始需求,original);assert.deepEqual(input.必须逐字保留的画面文字,['Tea & Joy 02']);
  assert.equal(input.生图设置.参考图数量,2);assert.equal(input.生图设置.画面比例,'4:5');assert.match(input.生图设置.参考图可见性,/未收到图片/);
  assert.equal(sent.messages.length,2);assert.doesNotMatch(JSON.stringify(sent),/data:image|image_url/);
  assert.match(sent.messages[0].content,/目标模型：Gemini/);
  assert.match(optimizationMessages('保留商品',{...context,imageModel:'gpt-image-2.5-sunburst'})[0].content,/目标模型：GPT Image/);
});

test('literal picture text stays exact; unrelated quoted descriptions are not mistaken for captions',()=>{
  assert.deepEqual(literalPictureText('做成“清爽”的感觉，标题："NEW 02!"，Logo“Acme”。'),['NEW 02!','Acme']);
  assert.equal(optimizationResult('```text\n保留文字“NEW 02!”与Logo“Acme”。\n```','标题“NEW 02!” Logo“Acme”'),'保留文字“NEW 02!”与Logo“Acme”。');
  assert.throws(()=>optimizationResult('标题 New 02','标题“NEW 02!”'),/画面文字/);
  assert.throws(()=>optimizationResult('字'.repeat(8001),'产品图'),/过长/);
  assert.throws(()=>optimizationResult('```text\n\n```','产品图'),/可用提示词/);
});

test('truncated, missing-caption and refused responses never replace a usable source prompt',async()=>{
  await assert.rejects(optimizeCompatiblePrompt(config,'商品白底图',response('一段未完成的提示词','length')),/截断/);
  await assert.rejects(optimizeCompatiblePrompt(config,'杯身文字“Tea & Joy 02”',response('杯子印有Tea and Joy')),/画面文字/);
  await assert.rejects(optimizeCompatiblePrompt(config,'产品图',async()=>({status:200,body:Buffer.from(JSON.stringify({choices:[{message:{refusal:'refused',content:null}}]}))})),/未完成/);
  await assert.rejects(optimizeCompatiblePrompt(config,'产品图',response('')),/可用提示词/);
});

test('non-JSON rate limit responses report 429 rather than a misleading parse error',async()=>{
  await assert.rejects(optimizeCompatiblePrompt(config,'产品图',async()=>({status:429,body:Buffer.from('<html>Busy</html>')})),/HTTP 429/);
});
