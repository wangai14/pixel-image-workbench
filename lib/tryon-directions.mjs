import {randomInt} from 'node:crypto';

// Suggestions vary presentation, never garment identity. The user's brief and
// batch target constraints take precedence over these optional creative cues.
const directions=Object.freeze([
  '街拍行走：成年模特沿明亮城市步道自然迈步，身体略侧向镜头，手臂一前一后放松摆动；平视中景，背景为有纵深的街道。衣摆与袖子随动作自然垂坠，避免双臂平伸和僵硬正面站姿。',
  '侧身回眸：成年模特在绿植步道转身看向镜头，一侧肩膀靠近相机，重心自然落在一条腿上；斜前方拍摄，柔和日光与背景虚化，清楚展示服装前侧和袖部。',
  '室内生活：成年模特靠近有自然光的室内窗边，身体轻微侧转，一只手整理袖口，另一只手自然放松；腰部以上中景，清爽生活化背景，领口、门襟与袖口细节清楚。',
  '轻松通勤：成年模特在简洁建筑入口缓步前行，一只手轻触衣领或门襟，另一只手自然摆动；四分之三侧面视角，强调穿着后的立体层次，背景保持简洁。',
  '自然转身：成年模特在开阔庭院轻轻转动上身，目光看向画面外，一只手自然弯曲；略低但不过度夸张的机位，衣袖与衣摆呈现合乎重力的弧度与褶皱。',
  '休闲街角：成年模特在有柔和树影的街角停步，身体略侧向相机、双肩放松，双手在身前自然交错且不遮住主要商品细节；中近景，柔和背景与真实穿着纹理。'
]);
let last=-1;

export function tryonPlanningHint(context){
  if(context.creativeGoal!=='tryon'||context.mode==='batch_image')return {};
  let index=randomInt(directions.length-(last>=0?1:0));
  if(last>=0&&index>=last)index++;
  last=index;
  return {穿搭构思:directions[index]+' 该构思仅用于未被用户明确指定的模特、动作、角度和场景；原文指定的内容及禁止项优先。'};
}
