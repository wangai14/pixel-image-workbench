import {samplePromptPlan} from './prompt-plan.mjs';
export const hookExample='依据【轻松止痒】皮肤舒缓霜植物护理膏产品图，生成电商噱头图，噱头：皮肤红痒越抓越肿？草本乳霜快速舒缓，清爽不黏腻！质地清爽，涂完不粘衣服袖子，夏天用也舒服。天然草本温和护理。实景背景和真人模特，人物纪实摄影真实肤质，拒绝CGI蜡质感，标题醒目有设计感，画面丰富有张力，绿色调，泰国地区，全部用泰语，不要出现中文，不要出现价格，尺寸750*1000，右下角放一组对比图';
export function hookFixture(){
  const p=samplePromptPlan();
  p.product={description:'参考图中的皮肤护理霜和包装。',anchors:'包装轮廓、绿色配色与现有标识以参考图为准。',preserve:'保留产品容器、标签、容量与原有标识。',referenceRules:'第1张为商品依据；未提供真实疗效前后素材。',uncertain:'用户提供的植物护理与舒缓描述需核对依据，不从包装照片推断临床效果。'};
  p.design.palette='绿色背景与清晰白色泰语标题';p.design.typography='泰语标题分层清晰';
  Object.assign(p.shot,{name:'噱头营销图',objective:'围绕皮肤不适痛点突出护理霜',scene:'真实成年人在自然绿植背景中展示护理动作，皮肤有真实纹理',composition:'左上大标题、右侧人物，下方商品完整，右下角为乳霜质地与涂抹场景对比',copyMode:'new',textShare:20,headline:'ผิวแดงคัน ยิ่งเกายิ่งบวม?',subtitle:'ครีมบำรุงผิว',body:'เนื้อสัมผัสบางเบา',copyArea:'左上标题，右下角短标签',restrictions:'不要中文，不要价格，不虚构医疗前后疗效图，不用CGI蜡质皮肤。'});
  p.hook={painPoint:'皮肤红痒与抓挠困扰，以问题引起注意。',mainHook:'皮肤不适场景加护理霜的清爽使用感。',benefits:'用户提供：质地清爽、不黏袖口、夏天使用；不补充承诺。',audience:'泰国地区的成年消费者',scene:'实景绿植与成年真人纪实摄影',visualStyle:'真实肤质，拒绝CGI蜡质感，标题醒目，绿色调',region:'泰国',language:'th',requestedSize:'750x1000',comparison:'右下角放乳霜质地与涂抹场景对比；没有真实前后素材，不伪造疗效',restrictions:'全泰语新增文案，不出现中文或价格',evidence:'仅一张产品图；功效是用户提供的待核对信息，无疗效对照材料'};
  return p;
}
