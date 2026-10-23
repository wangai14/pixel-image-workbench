export function samplePromptPlan(){return {
  version:1,
  product:{description:'红色杯子，右侧带杯耳。',anchors:'红色杯身；右侧半圆杯耳；保持原比例。',preserve:'保留颜色、轮廓和现有标记。',referenceRules:'参考图为唯一商品外观依据，不混合不同款式。',uncertain:'材质成分无法确认，不作推测。'},
  design:{style:'简洁商品摄影',background:'浅灰背景，主体清晰',palette:'背景浅灰，商品维持参考图颜色',lighting:'柔和侧光，保留自然阴影',typography:'不新增文字',consistency:'保持商品颜色、轮廓与部件一致',safeMargin:5},
  shot:{name:'商品主视觉',objective:'完整清晰展示商品',sellingPoint:'展示原有外观',scene:'简洁台面商品展示',composition:'主体居中完整入镜，四周留白',productShare:65,textShare:0,copyMode:'none',copyArea:'',headline:'',subtitle:'',body:'',restrictions:'不改变颜色与结构，不新增文字、配件或功能。'}
};}
