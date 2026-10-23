import {outputLanguages,outputLanguage} from './languages.mjs';

const field=(key,label,required=false,maxLength=500)=>({key,label,type:'text',required,maxLength});
export const hookPlanSection={key:'hook',label:'噱头需求拆解',fields:[
  field('painPoint','用户痛点 / 问题',true),field('mainHook','核心噱头 / 视觉钩子',true),field('benefits','已提供的卖点'),
  field('audience','人物 / 使用人群'),field('scene','实景与人物动作',true),field('visualStyle','摄影、肤质与色调',true),field('region','目标地区',false,100),
  {key:'language',label:'新增文案语言（原文优先）',type:'select',options:[{value:'',label:'遵循原文'},...outputLanguages.map(({value,label})=>({value,label}))]},
  field('requestedSize','原文明确请求尺寸（如 750x1000）',false,24),field('comparison','对比图内容与位置'),field('restrictions','无字 / 禁中文 / 禁价格等限制'),field('evidence','卖点来源与待核对信息')
]};
export const hookPromptGuidance='噱头营销图按“一个真实痛点或问题钩子 → 商品和已有卖点 → 实景真人或使用动作 → 醒目短标题与版式 → 对比区和禁用项”组织，不堆砌多个噱头。必须逐项识别原文的商品、噱头、已提供卖点、人物、场景、纪实摄影与真实肤质、拒绝CGI/蜡质感、配色、地区、语言、尺寸、对比图位置、禁止中文及禁止价格等要求。原文未指定的部分才参考面板选项；地区不等于文案语言，泰国地区不能自动推断为泰语。原文明确全泰语时，新增标题、短句和对比标签都用自然泰语，不能夹中文，也不能被默认日语覆盖；商品原有标识按参考图保留。原文指定750*1000等尺寸必须记录，不把尺寸画进图片。用户提供的功效是待核对素材，不能仅凭产品图推出成分、治疗效果、确定时效、认证或保证；不得将“舒缓护理”升级成治愈疾病或增加任何百分比。用户要求对比时保留其位置与目的；有真实、获授权的对照素材才按其呈现效果对照，没有前后素材时采用真实质地、涂抹动作或使用场景对比，不生成冒充实证的皮肤病变/治愈前后图、假医生或认证。内部待核对信息不变成画面免责声明。';
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
export function hookConstraints(original='',context={}){
  let language=context.outputLanguage||'';
  const aliases={'zh-CN':'简体中文|中文','zh-TW':'繁体中文','en':'英语|英文','ja':'日语|日文','ko':'韩语|韩文','de':'德语|德文','fr':'法语|法文','ar':'阿拉伯语','ru':'俄语|俄文','th':'泰语|泰文','id':'印尼语','vi':'越南语','ms':'马来语','es':'西班牙语','pt':'葡萄牙语','pt-BR':'巴西葡萄牙语'};
  let last=-1;
  for(const [code,alias] of Object.entries(aliases)){
    const re=new RegExp('(?:全部(?:使用|用)?|全(?:部)?为|全用|只用|仅用|使用|改成|改为|翻译成|翻译为|用|文案[：:]|语言[：:])\\s*(?:'+alias+')','g');
    for(const match of original.matchAll(re)){
      if(/(?:不|不要|禁止|避免|不用|别)\s*$/.test(original.slice(Math.max(0,match.index-5),match.index)))continue;
      if(match.index>=last){language=code;last=match.index;}
    }
  }
  const match=original.match(/(?:尺寸|大小|像素|画布)\s*[:：]?\s*(\d{2,5})\s*[*xX×]\s*(\d{2,5})/);
  let size;
  if(match){const [w,h]=[Number(match[1]),Number(match[2])];if(w<64||h<64||w>8192||h>8192||w*h>40_000_000)fail('原文请求尺寸须在 64–8192 像素且不超过 4000 万像素');size=w+'x'+h;}
  return {outputLanguage:language,...(size?{size}:{}),noChinese:/(?:不要|禁止|不得|不)\s*(?:出现|添加|使用|有)?\s*中文/.test(original),noPrice:/(?:不要|禁止|不得|不)\s*(?:出现|添加|展示|标注|有)?\s*价格/.test(original)};
}
export function normalizeHookBrief(value,status=400){
  if(!value||typeof value!=='object'||Array.isArray(value))fail('噱头图缺少完整的噱头需求拆解，请重新 AI 帮写',status);
  const result={};
  for(const field of hookPlanSection.fields){
    const raw=value[field.key];
    if(field.type==='select'){if(!field.options.some(option=>option.value===raw))fail('噱头解析的文案语言无效',status);result[field.key]=raw;}
    else {if(typeof raw!=='string'||raw.length>field.maxLength||field.required&&!raw.trim())fail('请填写 '+field.maxLength+' 字以内的“'+field.label+'”',status);result[field.key]=raw.trim();}
  }
  if(result.requestedSize){const s=result.requestedSize.replace(/\s/g,'').replace(/[×*X]/g,'x');if(!/^\d{2,5}x\d{2,5}$/.test(s))fail('噱头解析的请求尺寸格式无效',status);result.requestedSize=s;}
  return result;
}
export function prepareHookPlan(plan,original,context){
  const h=normalizeHookBrief(plan.hook),c=hookConstraints(original,context);
  if(h.requestedSize&&h.requestedSize!==c.size)fail('噱头解析的请求尺寸与原文不一致，请核对原始需求');
  h.requestedSize=c.size||'';h.language=c.outputLanguage;outputLanguage(h.language);plan.hook=h;
  const copy=[plan.shot.headline,plan.shot.subtitle,plan.shot.body].join('\n');
  // Japanese uses Han characters too; a script check only proves a conflict for non-CJK output languages.
  if(c.noChinese&&!['ja','zh-CN','zh-TW'].includes(c.outputLanguage)&&/[\p{Script=Han}]/u.test(copy))fail('原文禁止中文，但画面文案仍包含中文，请修改标题与正文');
  if(c.noPrice&&/(?:ราคา|价格|售价|[$¥￥฿€£]\s*\d|\d[\d,.]*\s*(?:บาท|元|THB|USD))/i.test(copy))fail('原文禁止价格，但画面文案包含价格信息，请修改方案');
  if(c.outputLanguage==='th'&&plan.shot.copyMode!=='none'&&copy.trim()&&!/\p{Script=Thai}/u.test(copy))fail('原文要求泰语，但方案没有泰语画面文案，请重新帮写或修改');
  const generation={outputLanguage:c.outputLanguage};
  if(c.size){const [w,h]=c.size.split('x').map(Number);const gcd=(a,b)=>b?gcd(b,a%b):a,d=gcd(w,h);Object.assign(generation,{size:c.size,aspectRatio:w/d+':'+h/d});}
  return {constraints:c,generation};
}
