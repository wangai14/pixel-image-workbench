export const creativeGoals=Object.freeze([
  {value:'marketing',label:'商品营销主图',guidance:'保留商品身份，重新设计背景、构图和卖点版式。参考图用来确定商品外观，不要求保留原图的白底、平铺位置、拍摄构图或旧版式；画面应有清楚的新设计，不能只做原图精修。可设计背景层次、主次布局、真实细节放大与简洁卖点区域，不捏造功能或促销；无明确人物需求时不强加模特。选择了图片文案语言且原文没有无字要求时，可以围绕商品品类和看得见的真实特征编写简短标题与卖点，保留原有品牌和 Logo。'},
  {value:'hook',label:'噱头营销图',guidance:'围绕一个明确痛点、反差或使用场景设计电商噱头图，商品醒目，短标题有层级，实景、真人、摄影、配色和对比区按原文安排。保留商品真实外观，卖点来自用户提供或图中可确认的事实；不虚构功效、时效、认证、价格或促销。原文的文案语言、禁中文、禁价格、指定尺寸和对比图位置优先，不能被默认选项覆盖。没有真实效果对照素材时用质地或使用场景对比，不伪造治疗前后证据。'},
  {value:'retouch',label:'商品精修图',guidance:'按原图构图精修，保留商品方向、展示方式、比例和关键位置，主要清理背景、调整光线与细节。没有明确要求时，不改成营销版式，不添加人物、道具或新文案。'},
  {value:'tryon',label:'模特穿搭图',guidance:'以产品图确定同款服装，让成年模特真人上身，重新规划模特、动作、拍摄角度和场景。未明确要求保留的人物不锁定，可设计新的成年模特；原文指定人物、动作、角度或场景时按原文执行。普通产品参考图中的人物仅作服装参考，不自动锁定其身份与姿势；批量目标图保留各自人物身份、姿势及原文要求的场景。保持衣服颜色、版型、领口、拉链、帽绳、口袋、缝线与品牌细节，不改变商品款式。允许服装在人体穿着与动作中产生合理透视、自然褶皱与垂坠，不能把平铺外轮廓、展开袖子的位置或原图褶皱逐像素套在人体上。规划一个连贯的自然动作，例如行走、侧身转动、整理袖口，避免僵硬正面站姿、双臂平伸及商品贴图感；不默认使用衣架、假人或悬浮衣服替代真人穿搭。不同构思变化展示方式，不虚构或重设计服装；原文无人物或仅局部编辑等明确限制优先。'},
  {value:'details',label:'细节卖点图',guidance:'围绕一个可确认的商品细节制作卖点图，如领口、袖口、拉链、口袋或可见纹理。以参考图的真实结构为依据，设计局部放大与整体小图的关系；看不清的结构不补造，不虚构材质成分、功效或规格。指定文案语言且没有无字要求时，可编写基于可见事实的简短标题与说明。'},
  {value:'colors',label:'多色商品展示',guidance:'展示用户上传或明确提供的真实商品颜色。逐一辨认参考图的款式与颜色，可做同款多色排列、色卡或颜色选择图，颜色标签只使用用户提供或图中可确认的名称。每个颜色保留对应参考商品的结构；不把不同配色融合成一种颜色，不虚构未提供的颜色、库存或 SKU 编号。该目标允许在同一画面显示已提供的不同颜色，不采用仅以第1张颜色为准的单色规则。'},
  {value:'suite',label:'商品详情套图',guidance:'规划一组视觉统一、用途各异的商品图片，共享真实商品外观与设计规范，每张分别确定目标、构图和提示词。可安排营销主图、自然穿搭、细节卖点与真实多色展示；有用户提供的实际尺寸时才能安排尺码图。每个任务单独出一张，不把整套画成一张拼接长图，不用相同构图填满张数。'},
  {value:'size',label:'尺码说明图',guidance:'仅使用用户提供的实际尺寸数值与单位制作尺码说明图。可设计清晰表格与测量位置示意，必须保留尺码、数值、单位与对应关系，不自行换算、不估算人体尺码、不编造推荐身高体重。没有实际尺寸数据时先要求补充，不从商品照片猜测。'},
  {value:'auto',label:'按补充要求判断',guidance:'依据用户明确的补充要求确定精修、营销或换装范围；没有明确要求时整理通用商品展示，不擅自增加文案、人物或新功能。'}
].map(Object.freeze));

export function creativeGoal(value='auto'){
  const goal=typeof value==='string'&&creativeGoals.find(item=>item.value===value);
  if(!goal)throw Object.assign(new Error('AI 创作目标无效，请从目标列表选择'),{status:400});
  return goal;
}

const option=(value,label,guidance)=>({value,label,guidance});
export const creativeOptionFields=[
  {key:'hookFocus',label:'核心噱头 / 痛点（可选）',goals:['hook'],type:'textarea',maxLength:500,placeholder:'可留空，从输入需求分析。例如：夏天涂完黏衣服？'},
  {key:'hookFacts',label:'已确认的卖点 / 依据（可选）',goals:['hook'],type:'textarea',maxLength:800,placeholder:'只填可核实的商品信息。图片无法证明的功效、成分或时效需要核对。'},
  {key:'hookComparison',label:'对比图要求（可选）',goals:['hook'],type:'textarea',maxLength:500,placeholder:'例如：右下角放质地与涂抹场景对比。效果前后对比须提供真实素材。'},
  {key:'marketingStyle',label:'营销风格',goals:['marketing','suite'],type:'select',default:'cod',options:[option('cod','COD 强视觉','商品醒目、背景对比强、一个真实卖点清楚；不自动增加货到付款或促销承诺。'),option('brand','简洁品牌','简洁留白与自然光线，商品和短文案层级清楚，不额外添加品牌。'),option('promotion','促销排版','仅排版用户提供的实际价格与优惠，保留数字、货币和条件，不追加促销承诺。')]},
  {key:'offer',label:'实际价格 / 优惠信息',goals:['marketing','suite'],type:'textarea',maxLength:800,placeholder:'仅填写确定要展示的信息；例如价格、货币、优惠条件。没有可留空。'},
  {key:'retouchStyle',label:'精修范围',goals:['retouch'],type:'select',default:'original',options:[option('original','保持原构图','保持原构图，清理与优化原图。'),option('white','白底商品图','仅将背景改为干净白底，商品完整，保留自然阴影与商品细节。'),option('cleanup','去杂物','移除商品以外的背景杂物，保留商品本体及已有文字。'),option('lighting','光线优化','优化曝光、明暗层次与自然阴影，保留原构图和颜色。'),option('volume','立体展示','把商品设计成有立体体积的展示，可用隐形支撑；保持款式结构，不虚构背面和内部细节，不默认加真人。')]},
  {key:'modelType',label:'模特类型',goals:['tryon'],type:'select',default:'auto',options:[option('auto','AI 规划','按商品与用户需求规划成年模特。'),option('female','成年女性','使用成年女性模特。'),option('male','成年男性','使用成年男性模特。'),option('faceless','不露脸穿搭','使用成年模特，构图不显示完整面部，重点呈现服装。')]},
  {key:'pose',label:'动作',goals:['tryon'],type:'select',default:'auto',options:[option('auto','AI 变化','从自然动作中选择一个连贯动作。'),option('walk','自然行走','自然行走与放松摆臂，衣服自然垂坠。'),option('turn','侧身回眸','身体轻微侧转并回眸，动作放松。'),option('adjust','整理袖口','用一只手自然整理袖口，不遮挡主要商品细节。'),option('relaxed','放松站姿','自然重心与不对称手臂姿态，避免双臂平伸。')]},
  {key:'angle',label:'拍摄角度',goals:['tryon'],type:'select',default:'auto',options:[option('auto','AI 规划','选择能清晰展示商品的拍摄角度。'),option('front','正面','正面拍摄，姿势自然。'),option('threequarter','斜前方','四分之三斜前方拍摄，呈现服装立体感。'),option('side','侧面','侧面拍摄，保留可见的商品结构。'),option('closeup','上身近景','上身近景，衣服关键部位完整，避免裁掉主要细节。')]},
  {key:'scene',label:'场景',goals:['tryon'],type:'select',default:'auto',options:[option('auto','AI 变化','规划简洁真实的穿搭场景。'),option('street','城市街拍','有纵深且简洁的城市步道或街道。'),option('park','绿植步道','自然绿植步道与柔和日光。'),option('indoor','室内生活','通透自然光的简洁室内生活场景。'),option('studio','摄影棚','背景简洁的摄影棚穿搭展示。')]},
  {key:'detailFocus',label:'希望突出的真实细节',goals:['details'],type:'textarea',maxLength:300,placeholder:'例如：领口、袖口、拉链。可留空让 AI 从图片中选择。'},
  {key:'colors',label:'真实颜色清单',goals:['colors','suite'],type:'textarea',maxLength:800,placeholder:'例如：图1浅蓝、图2浅粉、图3米白。可留空由已上传的多色图确认。'},
  {key:'measurements',label:'实际尺码数据（含单位）',goals:['size','suite'],type:'textarea',maxLength:2400,placeholder:'例如：单位 cm；M 胸围96、衣长65；L 胸围100、衣长67。套图可留空，不生成尺码图。'},
  {key:'suiteCount',label:'套图张数',goals:['suite'],type:'select',default:5,options:[2,3,4,5,6,7].map(value=>option(value,value+' 张',''))}
];
export function creativeOptions(value={},goal='auto'){
  const fail=message=>{throw Object.assign(new Error(message),{status:400});};
  if(!value||typeof value!=='object'||Array.isArray(value))fail('创作细选项格式无效');
  const fields=creativeOptionFields.filter(field=>field.goals.includes(goal)),result={};
  for(const key of Object.keys(value)){
    const field=fields.find(item=>item.key===key);if(!field)fail('当前创作目标的选项无效：'+key);
    const raw=value[key];
    if(field.type==='select'){if(!field.options.some(item=>item.value===raw))fail(field.label+'选项无效');result[key]=raw;}
    else{if(typeof raw!=='string'||raw.length>field.maxLength)fail(field.label+'选项过长或格式无效');result[key]=raw.trim();}
  }
  return result;
}
export function creativeOptionNotes(context){
  const selected=context.goalOptions||{},lines=[];
  for(const field of creativeOptionFields.filter(field=>field.goals.includes(context.creativeGoal))){
    const value=selected[field.key];if(value===undefined||value==='')continue;
    if(field.type==='select'){const item=field.options.find(item=>item.value===value);lines.push(field.label+'：'+item.label+(item.guidance?'。'+item.guidance:''));}
    else lines.push(field.label+'（用户提供）：'+value);
  }
  return lines.length?'【创作细选项】\n'+lines.join('\n')+'\n明确的原始需求与禁止项优先；以上具体选择优先于通用创作建议与随机构思。':'';
}
export function assertCreativeInputs(context){
  const options=context.goalOptions||{},fail=message=>{throw Object.assign(new Error(message),{status:400});};
  if(context.creativeGoal==='suite'&&context.mode==='batch_image')fail('详情套图用于普通文生图或图生图，请先退出批量换装模式');
  if(context.creativeGoal==='size'||context.creativeGoal==='suite'&&options.measurements){
    if(!options.measurements||!/[0-9]/.test(options.measurements)||!/(?:cm|mm|厘米|毫米|英寸|\bin\b)/i.test(options.measurements))fail('请填写实际尺码尺寸数值与单位，例如：M 胸围96cm、衣长65cm');
  }
  if(options.marketingStyle==='promotion'&&!options.offer)fail('促销排版需要填写实际价格或优惠信息');
  if(context.creativeGoal==='colors'&&context.referenceCount<2&&!options.colors)fail('请上传多色商品图，或填写真实颜色清单');
}
