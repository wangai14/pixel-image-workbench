export const imageProtocols=['auto','openai-images','gemini'];
export const isGeminiImageModel=model=>typeof model==='string'&&/^gemini-.*image/i.test(model);
export const imageProtocol=(config,model)=>config.protocol&&config.protocol!=='auto'?config.protocol:(isGeminiImageModel(model)?'gemini':'openai-images');
export const geminiAspectRatios=['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9','1:4','4:1','1:8','8:1'];

export function geminiImageConfig(task){
  const dims=/^\d+x\d+$/.test(task.size||'')?task.size.split('x').map(Number):null;
  const imageSize=task.resolution||(!dims?'1K':Math.max(...dims)>=3000?'4K':Math.max(...dims)>=1600?'2K':'1K');
  if(!['1K','2K','4K'].includes(imageSize))throw Object.assign(new Error('Gemini 分辨率请选择 1K、2K 或 4K'),{definitive:true});
  let aspectRatio=task.aspect_ratio;
  if(!aspectRatio&&dims){
    const ratio=dims[0]/dims[1];
    aspectRatio=geminiAspectRatios.reduce((best,next)=>Math.abs(Math.log(ratio/(next.split(':')[0]/next.split(':')[1])))<Math.abs(Math.log(ratio/(best.split(':')[0]/best.split(':')[1])))?next:best);
    const [w,h]=aspectRatio.split(':').map(Number);
    if(Math.abs(ratio/(w/h)-1)>0.04)throw Object.assign(new Error('当前尺寸比例不受 Gemini 支持，请选择常用比例后生成'),{definitive:true});
  }
  if(aspectRatio&&!geminiAspectRatios.includes(aspectRatio))throw Object.assign(new Error('当前比例不受 Gemini 支持'),{definitive:true});
  return {imageSize,...(aspectRatio?{aspectRatio}:{})};
}
