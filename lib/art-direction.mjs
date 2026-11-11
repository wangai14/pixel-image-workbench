// Creative choices belong to the planner; they are not a fixed poster template
// and are not copied wholesale into the image-generation prompt.
export function artDirectionGuidance(context,{images=false}={}){
  if(['retouch','size'].includes(context.creativeGoal))return '视觉处理服从精修范围或真实尺码表达；不为了创意扩展编辑区域、添加卖点或打乱尺寸对应关系。';
  if(!['marketing','hook','tryon','details','colors','suite'].includes(context.creativeGoal))return '只有原文明示营销或创意重设计时才规划新视觉；其余按实际编辑范围执行。';
  const evidence=images?'实际图片中确认的轮廓、结构、颜色关系或可见纹理，以及原文已提供的用途':'原文明确提供的商品特征与用途；未看到图片的细节保持未指定';
  return `视觉构思：不要从通用广告模板开始。以${evidence}为依据，先构思三个不同的视觉方向，再按“与商品有关、第一眼重点明确、可执行、符合用户限制”选一个，不输出候选列表或思考过程。方向差异应在镜头、空间关系、动作或视觉叙事上，而不是只换背景色或形容词。
选中的构思必须回答：哪个真实商品特征值得第一眼看见；通过怎样的角度、位置、前后层次或已获准的动作让它突出。只确定一个主视觉重点、至多一个辅助细节；构图要形成明确的观看顺序，而非默认居中商品加左右圆形细节框、三枚卖点图标和渐变背景。
做“换成另一件商品”检查：若这套描述原封不动也适用于无关商品，说明创意过于通用，要回到具体商品特征重写。所有新设计放在展示方式、背景和信息层级上，不改造产品、不创造不存在的材质/部件/功效；没有授权的人物、用途、价格或效果对比不添加。
场景须有具体空间和拍摄关系；光线写明方向及照亮的部位，不只写高级感、电影感、震撼。获准新增的标题与所选主视觉讲同一件事，不套万能促销口号；没有足够事实时减少文案。保留原文指定的风格、构图、人物和无字要求，不为追求新鲜感抵消这些要求。`;
}
