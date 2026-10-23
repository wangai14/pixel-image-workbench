// Creative preferences, not a catalogue of platform publishing or review policies.
export const targetPlatforms=Object.freeze([
  {value:'auto',label:'智能匹配',icon:'AI',color:'#4263ff',guidance:'依据原文已经明确的平台和图片用途组织画面；没有明确平台时沿用通用商品展示或 COD 广告方向，不凭空指定平台。'},
  {value:'1688',label:'1688',icon:'淘',color:'#ff6900',guidance:'偏向清楚展示商品实物、结构与已提供的规格信息，便于对照产品细节；不补造工厂资质、起批量或批发价格。'},
  {value:'alibaba',label:'阿里国际站',icon:'阿',color:'#ff6a00',guidance:'偏向清晰的产品展示和采购信息层级，只组织用户已提供的规格、用途及细节，不虚构认证或生产能力。'},
  {value:'taobao',label:'淘宝',icon:'淘',color:'#ff6a00',guidance:'突出商品外观与一个已提供的卖点，主体、细节和文字层级清楚，保留用户明确的图片用途。'},
  {value:'tmall',label:'天猫',icon:'猫',color:'#e60012',guidance:'偏向整洁的商品展示与统一的视觉层级，保留品牌和商品真实细节，不额外添加品牌标识或认证。'},
  {value:'pinduoduo',label:'拼多多',icon:'拼',color:'#f5222d',guidance:'让商品和一个真实卖点简洁醒目；只有用户提供价格或优惠并要求展示时才组织相应信息。'},
  {value:'jd',label:'京东',icon:'京',color:'#e1251b',guidance:'偏向清楚、利落的商品展示，强调轮廓和真实结构细节；规格、功能及文字仅采用原文提供的信息。'},
  {value:'douyin',label:'抖音',icon:'♪',color:'#161823',guidance:'偏向滑动浏览时易辨认的主视觉和简短信息层级，使用场景仅按原文安排，不增加人物或虚构演示效果。'},
  {value:'amazon',label:'亚马逊',icon:'a',color:'#253244',guidance:'偏向商品清晰、背景干净、细节易辨认的展示；主图、场景图或广告图仍按原文用途处理，不强行改为白底或增加文案。'},
  {value:'temu',label:'TEMU',icon:'T',color:'#fb7701',guidance:'偏向商品轮廓醒目、真实卖点一眼可读的移动端展示，不凭空添加价格、优惠或功能。'},
  {value:'ebay',label:'eBay',icon:'e',color:'#3666cc',guidance:'偏向完整、清楚的商品展示和实物细节，保留原有颜色、结构及已有文字，不补造商品状态或配件。'},
  {value:'shein',label:'SHEIN',icon:'S',color:'#111111',guidance:'服饰任务优先保持版型、颜色、纹理和款式细节，人物及搭配仅按原文安排；其他商品仍按其原品类展示。'},
  {value:'shopee',label:'Shopee',icon:'S',color:'#ee4d2d',guidance:'偏向移动端清楚的商品与文案层级，突出一个已提供的卖点，不自行选择国家、语言或优惠信息。'},
  {value:'lazada',label:'Lazada',icon:'L',color:'#5b2dff',guidance:'偏向商品醒目、层次简洁的移动端展示，保留品牌与产品外观；原文的场景、文案及语言优先。'},
  {value:'tiktok',label:'TikTok',icon:'♪',color:'#161823',guidance:'偏向滑动浏览中清楚醒目的商品主视觉，核心信息放在易辨认区域；不新增原文未要求的人物、字幕、场景或演示效果。'},
  {value:'ozon',label:'Ozon',icon:'O',color:'#2465ff',guidance:'偏向清晰的商品和细节展示，规格及信息分层简洁；不根据平台自动切换为俄语。'},
  {value:'aliexpress',label:'速卖通',icon:'速',color:'#e62e04',guidance:'偏向商品、结构与真实用途清楚可辨的展示，减少无关装饰，不编造功能、文案语言或价格。'},
  {value:'independent',label:'独立站',icon:'袋',color:'#8bbd32',guidance:'围绕一个真实卖点安排商品视觉与简洁信息层级；用户要求 COD 广告时强化商品与背景对比，优惠和支付承诺只使用已提供信息。'},
  {value:'mercadolibre',label:'美客多',icon:'M',color:'#e5b500',guidance:'偏向完整、清楚的商品展示和易读的信息层级，不根据平台擅自添加西班牙语、葡萄牙语或促销承诺。'},
  {value:'xiaohongshu',label:'小红书',icon:'小',color:'#ff2442',guidance:'用户要求生活方式或分享场景时偏向自然、真实的商品呈现；具体编辑仍按原文范围，不虚构体验评价或增加人物。'},
  {value:'kuaishou',label:'快手',icon:'快',color:'#ff5000',guidance:'偏向商品和一个核心信息直观醒目的主视觉，场景、人物及文案按用户原文，不补造评价或使用效果。'}
].map(Object.freeze));

export function targetPlatform(value='auto'){
  const platform=typeof value==='string'&&targetPlatforms.find(item=>item.value===value);
  if(!platform)throw Object.assign(new Error('目标平台无效，请从平台列表选择'),{status:400});
  return platform;
}

export function withTargetPlatformPrompt(prompt,value='auto'){
  const platform=targetPlatform(value);
  if(platform.value==='auto')return prompt;
  return prompt+'\n\n【目标平台创作偏好：'+platform.label+'】\n'+platform.guidance+'\n用户明确的商品细节、编辑范围、已有文案、语言及所选尺寸优先。平台选择不推断文案语言，不新增平台 Logo、促销或商品细节，不把平台名称当成画面文字。';
}
