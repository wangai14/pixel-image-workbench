export const validModelName=value=>typeof value==='string'&&/^[a-zA-Z0-9._:/-]{1,120}$/.test(value);

export function configuredImageModels(config){
  let models;try{models=JSON.parse(config.image_models||'[]');}catch{models=[];}
  return [...new Set([config.model,...(Array.isArray(models)?models:[])])].filter(validModelName).slice(0,100);
}
export const configuredTextModels=config=>configuredImageModels({model:config.text_model,image_models:config.text_models});
