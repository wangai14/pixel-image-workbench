import {optimizationContext,optimizationResult} from './prompt-optimizer.mjs';
import {targetPlatform} from './platforms.mjs';
import {outputLanguage} from './languages.mjs';
import {writingMessages} from './prompt-writer.mjs';
import {creativeGoal,creativeOptionFields,creativeOptionNotes,assertCreativeInputs} from './creative-goals.mjs';
import {hookPlanSection,normalizeHookBrief,prepareHookPlan,hookConstraints} from './hook-plan.mjs';

import {studioBlock,roles} from './studio.mjs';
export const suiteShotTypes=[{value:'hero',label:'营销主图'},{value:'tryon',label:'模特穿搭'},{value:'detail',label:'细节卖点'},{value:'colors',label:'多色展示'},{value:'scene',label:'场景展示'},{value:'size',label:'尺码说明'}];
const shotGoals={hero:'marketing',tryon:'tryon',detail:'details',colors:'colors',scene:'marketing',size:'size'};
const executionScope={
  marketing:'保留商品款式，重新设计背景、构图和卖点版式。',
  hook:'以一个有依据的噱头组织主视觉，保留商品真实外观，不编造效果证据。',
  tryon:'同款服装真人上身，允许自然褶皱与垂坠，只变化获准的模特、动作、角度与场景。',
  retouch:'按原图构图精修；用户指定范围的改动优先，保留其余画面。',
  details:'突出已确认的真实结构细节，不补造看不清的部分。',
  colors:'仅展示已提供的真实颜色，每款保持对应参考图结构。',
  size:'严格使用实际尺码数据与单位。'
};

const field=(key,label,required=false,maxLength=500)=>({key,label,required,maxLength,type:'text'});
export const promptPlanSections=[
  {key:'product',label:'商品与保真要求',fields:[
    field('description','商品识别',true),field('anchors','外观与几何锚点',true),field('preserve','必须保留的细节',true),
    field('referenceRules','参考图分工与款式隔离',true),field('uncertain','看不清或需要确认的信息',false)
  ]},
  {key:'design',label:'整体设计规范',fields:[
    field('style','视觉风格',true),field('background','背景设计',true),field('palette','背景与文字配色',true),
    field('lighting','摄影与光线',true),field('typography','字体与字号层级'),field('consistency','统一性要求',true),
    {key:'safeMargin',label:'安全边距（%）',type:'number',min:0,max:20}
  ]},
  {key:'shot',label:'单图构图与文案',fields:[
    field('name','图片名称',true,100),field('objective','本图目标',true),field('sellingPoint','一个主要卖点或展示重点'),
    field('scene','场景与使用方式',true),field('composition','具体构图',true),
    {key:'productShare',label:'商品画面占比（%）',type:'number',min:10,max:95},
    {key:'textShare',label:'文案画面占比（%）',type:'number',min:0,max:60},
    {key:'copyMode',label:'画面文案方式',type:'select',options:[{value:'none',label:'不新增文案，保留原有文字'},{value:'specified',label:'仅使用用户指定文案'},{value:'new',label:'允许根据真实卖点编写文案'}]},
    field('copyArea','文案位置与排版'),field('headline','主标题',false,300),field('subtitle','副标题',false,300),field('body','正文 / 卖点短句',false,700),field('restrictions','禁止项与编辑边界',true,700)
  ]}
];

function invalid(message,status){throw Object.assign(new Error(message),{status});}
export function normalizePromptPlan(value,status=400){
  if(typeof value==='string'){
    if(value.length>80000)invalid('规划方案过长，请精简后重试',status);
    try{value=JSON.parse(value.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,'$1'));}
    catch{invalid('规划方案格式无法解析，请重新点击 AI 帮写',status);}
  }
  if(value?.version===2){
    if(!Array.isArray(value.shots)||value.shots.length<2||value.shots.length>7)invalid('套图方案必须包含 2–7 张独立图片',status);
    let common;
    const shots=value.shots.map(shot=>{
      if(!shot||!suiteShotTypes.some(type=>type.value===shot.type))invalid('套图图片用途无效',status);
      const single=normalizePromptPlan({version:1,product:value.product,design:value.design,shot},status);common=single;
      return {type:shot.type,...single.shot};
    });
    if(new Set(shots.map(shot=>shot.name)).size!==shots.length)invalid('套图中的图片名称不能重复',status);
    if(new Set(shots.map(shot=>JSON.stringify([shot.objective,shot.scene,shot.composition]))).size!==shots.length)invalid('套图需要各不相同的目标与构图',status);
    return {version:2,product:common.product,design:common.design,shots};
  }
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1)invalid('规划方案版本或格式无效',status);
  const plan={version:1};
  for(const section of promptPlanSections){
    const input=value[section.key];if(!input||typeof input!=='object'||Array.isArray(input))invalid('规划方案缺少“'+section.label+'”',status);
    const result={};
    for(const field of section.fields){
      const raw=input[field.key];
      if(field.type==='number'){
        if(!Number.isFinite(raw)||raw<field.min||raw>field.max)invalid(field.label+'须在 '+field.min+'–'+field.max+' 之间',status);
        result[field.key]=Math.round(raw*10)/10;
      }else if(field.type==='select'){
        if(!field.options.some(option=>option.value===raw))invalid(field.label+'无效',status);result[field.key]=raw;
      }else{
        if(typeof raw!=='string'||raw.length>field.maxLength||field.required&&!raw.trim())invalid('请填写 '+field.maxLength+' 字以内的“'+field.label+'”',status);
        result[field.key]=raw.trim();
      }
    }
    plan[section.key]=result;
  }
  if(plan.shot.productShare+plan.shot.textShare>100)invalid('商品与文案占比合计不能超过 100%',status);
  if(plan.shot.copyMode==='none'&&(plan.shot.textShare!==0||['headline','subtitle','body'].some(key=>plan.shot[key])))invalid('不新增文案时，请将文案占比设为 0，并清空主标题、副标题和正文',status);
  if(value.hook!==undefined)plan.hook=normalizeHookBrief(value.hook,status);
  return plan;
}

export function compilePromptPlan(value,original='',context={}){
  const plan=normalizePromptPlan(value),c=optimizationContext(context);
  assertCreativeInputs(c);
  if(plan.version===2){
    if(c.creativeGoal!=='suite')invalid('多图方案请使用商品详情套图目标',400);
    if(plan.shots.length!==(c.goalOptions?.suiteCount||5))invalid('套图张数与所选张数不一致，请重新规划',400);
    const prompts=plan.shots.map((shot,index)=>{
      const goal=shotGoals[shot.type],options=Object.fromEntries(Object.entries(c.goalOptions||{}).filter(([key])=>creativeOptionFields.some(field=>field.key===key&&field.goals.includes(goal))));
      const single=compilePromptPlan({version:1,product:plan.product,design:plan.design,shot},original,{...c,creativeGoal:goal,goalOptions:options});
      const prompt=optimizationResult(single.prompt+'\n\n【套图执行】\n仅生成本张，第 '+(index+1)+' / '+plan.shots.length+' 张：'+shot.name+'。沿用共享商品与视觉风格，按本张用途与构图生成一张独立图片，不把其他方案拼接进本张，不把任务序号作为画面文字。',original);
      return {name:shot.name,type:shot.type,prompt};
    });
    return {plan,prompt:prompts[0].prompt,prompts};
  }
  if(c.creativeGoal==='suite')invalid('套图目标需要返回多张图片方案，请重新进行 AI 帮写',400);
  if(typeof original!=='string'||original.length>8000)invalid('原始需求须为 8000 字以内的文字',400);
  const hook=c.creativeGoal==='hook'?prepareHookPlan(plan,original,c):null;
  if(hook){c.outputLanguage=hook.generation.outputLanguage;if(hook.generation.aspectRatio)c.aspectRatio=hook.generation.aspectRatio;}
  if(/(?:不加|不添加|不要添加|不得添加|禁止添加|不新增|不要新增|无)(?:任何|新的|新|可见|画面)*文字|无字图|不要文案/.test(original)&&plan.shot.copyMode!=='none')invalid('原文要求不新增文字，请使用“不新增文案”，或先修改原始需求后重新规划',400);
  const parts=[],rules=['用户原始需求及禁止项优先。商品外观以参考图为准，画布不改变商品本体比例；不猜测看不清的细节。画布比例及商品与文案占比以各自数值字段为准；背景颜色以“背景设计”为准。字段标签和内部备注均不作为画面文字。'];
  if(original.trim())rules.push('【用户原始需求】\n'+original.trim());
  const goal=creativeGoal(c.creativeGoal);
  if(goal.value!=='auto')rules.push('创作目标：'+goal.label+'。'+(executionScope[goal.value]||''));
  const notes=creativeOptionNotes(c);if(notes)rules.push(notes);
  if(hook){
    const lines=hookPlanSection.fields.filter(field=>plan.hook[field.key]).map(field=>field.label+'：'+(field.key==='language'?outputLanguage(plan.hook.language)?.label||'遵循原文':plan.hook[field.key]));
    rules.push('【噱头需求拆解 · 仅作编辑指令】\n'+lines.join('\n')+'\n以上中文是编辑说明，不作为画面文字。画面仅排版方案中获准的标题与短句；对比区不编造功效实证。');
    if(hook.constraints.noChinese)rules.push('【禁止中文】\n所有新增标题、说明和对比标签不得出现中文；包装已有标识按原图保留，不自行编造转写。');
    if(hook.constraints.noPrice)rules.push('【禁止价格】\n不出现价格、货币金额、折扣或促销价格标签。');
    if(hook.generation.size)rules.push('【明确请求尺寸】\n'+hook.generation.size+' 像素；尺寸只作为请求参数，不作为画面文字。');
  }
  rules.push('【当前设置】\n目标平台：'+targetPlatform(c.targetPlatform).label+'；画布比例：'+c.aspectRatio+'；图片新增文案语言：'+(outputLanguage(c.outputLanguage)?.label||'遵循原文')+'。原文明确的语言及已有品牌、Logo、文字优先；平台、语言、模型名称不作为画面文字。');
  // Lead with the actual designed frame. Preserve the editable plan and all its
  // values, but do not bury its scene under the planner's generic instructions.
  for(const section of [promptPlanSections[2],promptPlanSections[1],promptPlanSections[0]]){
    const lines=[];
    const fields=section.key==='shot'?['scene','composition',...section.fields.map(field=>field.key).filter(key=>!['scene','composition'].includes(key))].map(key=>section.fields.find(field=>field.key===key)):section.fields;
    for(const field of fields){
      if(field.key==='copyMode'||plan.shot.copyMode==='none'&&['copyArea','headline','subtitle','body','typography'].includes(field.key))continue;
      const value=plan[section.key][field.key];if(value==='')continue;
      const text=field.type==='number'?value+'%':value;
      lines.push(field.label+'：'+text);
    }
    parts.push('【'+section.label+'】\n'+lines.join('\n'));
  }
  const block=studioBlock(c.studio,roles);
  if(block)parts.push(block);
  parts.push(...rules);
  parts.push(plan.shot.copyMode==='none'?'【画面文字边界】\n不添加任何新标题、标签、价格或其他可见文字，保留参考图已有文字与 Logo。':plan.shot.copyMode==='specified'?'【画面文字边界】\n只排版上列用户指定文字，不新增其他文案；保持大小写、数字和标点。':'【画面文字边界】\n必须排版上列已确认的标题及文案，不添加清单以外的文字。上列文案已明确授权；方案中“不能增加参考图以外的文字”之类笼统限制，仅指未列出的额外文字，不能删除本次获准文案。原文指定语言优先；不得编造功效、认证、促销或支付承诺。');
  if(c.mode==='batch_image')parts.push('【批量执行】\n本方案逐张应用。固定产品图约束商品外观，每张批量图只保留该图自身的人物、姿势与场景；不能把首张模特特征套给所有任务，不混合其他模特或不同款式。');
  else if(!c.studio?.roles.length&&c.referenceCount>1&&goal.value!=='colors')parts.push('【普通多图参考】\n这些参考图共同服务一次出图，不是逐张生成。未明确指定时，以第1张参考图中的商品款式和颜色为主，其余图仅辅助理解细节或颜色选项；原文明确指定的图号与角色分工优先。');
  if(goal.value==='size'){
    if(plan.shot.copyMode!=='specified')invalid('尺码图请使用“仅使用用户指定文案”，排版实际尺码数据',400);
    const data=c.goalOptions.measurements,allowed=new Set((data+' '+original).match(/\d+(?:\.\d+)?/g)||[]);
    for(const field of ['headline','subtitle','body'])if((plan.shot[field].match(/\d+(?:\.\d+)?/g)||[]).some(number=>!allowed.has(number)))invalid('尺码文案包含未提供的数值，请按实际尺寸修改方案',400);
    parts.push('【尺码数据最高依据】\n'+data+'\n以上尺码、数值、单位和对应关系逐字保留；设计文字中任何冲突的尺码数据均不得使用，不自行换算或补齐。');
    parts.push('【测量示意边界】\n胸围、腰围、臀围是整圈围度，不能把这些数值标到平铺衣服单面的横向宽度箭头上。用户没有明确提供平铺宽度或半围时，围度数值仅在表格展示，衣服上的横向线仅标注测量位置、不贴围度数值，也不自行除以二。衣长、袖长等长度只可按已提供的对应项目标注；不在一件示意图上混用不同尺码的数字。此规则优先于方案中含糊或冲突的测量线描述。');
  }
  const prompt=parts.join('\n\n');if(prompt.length>8000)invalid('方案与原始需求合计过长，请精简后更新提示词',400);
  return {plan,prompt:optimizationResult(prompt,original),...(hook?{generation:hook.generation}:{})};
}

export function planningMessages(prompt,context,references){
  const messages=writingMessages(prompt,context,references,'plan');
  if(context.creativeGoal==='tryon')messages[0].content+='\n模特穿搭规划：shot.scene 与 shot.composition 应共同写清成年模特、一个具体动作、拍摄角度和场景，并描述衣服随身体产生的自然褶皱与垂坠，不只写“自然穿搭”。未被原文锁定的部分可参照本次穿搭构思，构思只是可选建议。product.anchors 与 product.preserve 约束款式结构和真实细节，不能把平铺外轮廓、展开双袖或原照片褶皱锁死；不得无理由把“无模特、衣架、悬浮衣服”写入真人穿搭方案。批量模式保留各自目标人物与动作；原文明确的保留、禁止及仅编辑要求优先。没有明确文案要求时 copyMode=none、textShare=0，标题、副标题和正文为空。';
  const shape={version:1},sections=[...promptPlanSections,...(context.creativeGoal==='hook'?[hookPlanSection]:[])];
  for(const section of sections){shape[section.key]={};for(const field of section.fields)shape[section.key][field.key]=field.type==='number'?(field.key==='safeMargin'?5:field.key==='productShare'?65:0):field.type==='select'?(field.key==='language'?hookConstraints(prompt,context).outputLanguage:'none'):'';}
  if(context.creativeGoal==='hook')shape.hook.requestedSize=hookConstraints(prompt,context).size||'';
  let outputShape=shape;
  if(context.creativeGoal==='suite'){
    const c=optimizationContext(context);assertCreativeInputs(c);
    outputShape={version:2,product:shape.product,design:shape.design,shots:Array.from({length:c.goalOptions?.suiteCount||5},(_,index)=>({type:index===0?'hero':'detail',...shape.shot}))};
  }
  messages[0].content+=`\n\n输出“图片规划方案”：先识别商品，再选择一个与商品特征有关的视觉构思，具体写进 shot.objective、shot.scene、shot.composition；套图逐张填写 shots。商品保留要求放入 product，摄影与视觉规范放入 design，同一限制不要在每个字段重复。只返回一个完整 JSON 对象，不输出其他说明。必须包含以下结构的每一个字段，不能省略空字符串。结构中的数值仅示例，不是统一版式：占比和边距根据本图构图自行确定；不把所有商品都固定为同一种居中比例。字段中的文字使用中文，只有获准的图片文案使用所选语言：\n${JSON.stringify(outputShape)}\n`+
    sections.map(section=>section.label+'：'+section.fields.map(field=>field.key+'='+field.label+(field.required?'（必填）':'')+(field.type==='number'?'（数值 '+field.min+'–'+field.max+'）':field.type==='select'?'（仅选：'+field.options.map(option=>option.value+' '+option.label).join(' / ')+'）':'（字符串，最多 '+field.maxLength+' 字）')).join('；')).join('\n')+
    '\n外观锚点写可确认的领口、颜色、轮廓、结构或部件，商品颜色不放进背景配色里随意改变。referenceRules 必须区分产品与模特/场景，同款多角度不等于多个商品。普通图生图不能写“逐张还原各颜色”，应以第1张为默认主商品，其余辅助，用户明确的图号分工优先。看不清的信息写入 uncertain，不虚构细节图、SKU 或材质。创作目标为商品营销主图时，必须规划有明显变化的背景、构图与卖点版式，不把原平铺位置、原白底和原版式列为必须保留；有文案语言且原文没有禁止时，copyMode 可用 new，编写基于可见品类、款式和真实细节的简短文案，不编造功能。原文要求无字、或创作目标是精修/智能判断且没有文案要求时，copyMode=none、textShare=0，headline/subtitle/body 为空。只编辑任务应保留原文明确限制的背景、构图和光线，不强行套广告。商品与文案占比之和不能超过100，比例是画面分配建议，不改变商品真实几何。构图文字只写位置、角度与层级，不重复画布比例和数值字段中的占比，以便用户独立编辑数值。单图只设一个主要目标与卖点。已有真实卖点和允许文案时，明确标题、副标题、正文及排版位置；不创作原文没有的规格、优惠或认证。不实际搜索其他网站、不声称进行了网站或商品审核。';
  if(context.creativeGoal==='suite'){
    const c=optimizationContext(context),count=c.goalOptions?.suiteCount||5;assertCreativeInputs(c);
    messages[0].content+='\n\n本次是商品详情套图，必须恰好 '+count+' 张，每张名称、目标与构图不同。type 只能取 '+suiteShotTypes.map(type=>type.value+'（'+type.label+'）').join('、')+'。共享 product 与 design，独立 shots；单图只处理该张用途，不画整套拼图或长图。共同参考图规则应列清各图及真实配色，主图可用首图主色，多色图展示已提供各色，不能用全局单色要求抵消多色图。服装可安排自然穿搭，非服饰用场景展示替代穿搭。未提供尺寸数值与单位时禁止安排 size；多色图只使用已上传或明确提供的颜色。文字边界逐张判断：营销、细节、多色图有指定语言且无无字限制时可使用 new，穿搭/场景无文案要求用 none；尺码 copyMode=specified，只使用已提供实际数据，不增加任何数值。';
    messages[0].content+='\n套图用途分配：在满足原始要求和实际图片依据的前提下，优先各用一种用途，不能用多张相似局部近景凑数。先安排营销主图；服装默认安排一张成年模特自然穿搭（具体动作、角度和场景），其他商品安排一张真实使用场景；再安排细节重点。有多种真实颜色可安排多色展示，有实际尺码数据可安排尺码图；剩余张数用不同场景或不同可见细节。原文明确无人物时才不安排穿搭，不因参考图只有平铺商品就一律禁止人物。共享 product.referenceRules 不得全局禁止某张已经获准的模特、颜色或场景变化，各张限制要与本张 type 一致。';
  }
  if(context.creativeGoal==='details'||context.creativeGoal==='colors')messages[0].content+='\n本次细节/多色目标有文案语言且原文没有无字要求时可编写基于已提供事实的短文案，copyMode 可为 new；多色目标展示各真实颜色，不受首图单色规则限制。';
  if(context.creativeGoal==='hook')messages[0].content+='\n本次必须返回完整 hook 需求拆解，并让 shot 的标题、卖点、人物、实景、配色和对比区与它一致。language 填原文明示的语言代码，否则沿用面板语言，不按地区猜测；requestedSize 只填原文明确的像素尺寸并用小写 x 连接，没有则空字符串。主噱头是一个问题、反差或使用场景；有指定语言且没有无字要求时 copyMode=new，用该语言编写简短标题与卖点，不能只保留中文分析。comparison 写清对比什么、放哪里及素材依据；没有真实前后素材时改用质地或涂抹/使用场景对比，不能编出皮肤病变到痊愈的证明。evidence 区分图片可见事实、用户提供的卖点和未获验证的功效，不把该内部信息画成免责声明。';
  if(context.creativeGoal==='size')messages[0].content+='\n本次尺码图的数值、单位与尺码对应关系完全来自用户提供的数据。图片文字只排版这些数据及必要标题，copyMode=specified，不猜测或补造任何尺寸；没有数据先报缺少数据。胸围、腰围、臀围属于整圈围度，不能把围度数字直接画在平铺衣服单面的横向宽度箭头上。未提供平铺宽度或半围时，围度数值仅排入表格，测量示意只标部位与项目名称，不自行除以二或换算；衣长等长度按对应项目和同一尺码标注。';
  messages[0].content+='\n画面文案与内部备注必须分开：headline、subtitle、body 只写消费者需要看见的商品名称、可确认的短卖点及用户指定文字。不要在这些字段编写“材质无法确认”“不记载功能性”“请查看商品信息”等因资料不足而产生的免责声明，也不把它们翻译成其他语言；例如“※素材の機能性は記載しません。”属于内部备注，不能作为广告正文。资料不足、不能推测及模型限制只写在 product.uncertain 或 shot.restrictions；只有用户原始需求明确要求显示警示语、测试标记或免责声明时，才按其指定文字排版。日文文案使用自然的日语商品表达，不夹用“帽口”等中文术语；没有足够卖点时减少正文，不能用解释性备注凑字数。';
  if(context.studio?.roles.length)messages[0].content+='\n本次已标记图片角色，覆盖首图默认规则。referenceRules 按逐图标签列明用途，只有商品实拍和细节可提供商品证据。';
  return messages;
}
