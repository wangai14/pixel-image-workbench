import {samplePromptPlan} from './prompt-plan.mjs';
export function suiteFixture(){const single=samplePromptPlan();return {version:2,product:single.product,design:single.design,shots:[
  {...single.shot,type:'hero',name:'营销主图',scene:'浅灰台面展示',composition:'商品在左、右侧留白'},
  {...single.shot,type:'detail',name:'杯耳细节',scene:'展示可见的杯耳连接位置',composition:'连接处近景，保留整体小图'},
  {...single.shot,type:'colors',name:'真实颜色',scene:'按提供的颜色展示同款',composition:'商品横向排列，下方颜色标签'}
]};}
