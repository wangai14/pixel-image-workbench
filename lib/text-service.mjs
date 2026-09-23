import { checkTextUpstreamUrl,seal,unseal } from './security.mjs';
import { validModelName } from './models.mjs';

export const textConfigured=c=>!!(c.text_model&&(c.text_base_url?c.text_api_key:c.base_url&&c.api_key));

// An independent endpoint must never inherit the image service's credential.
export function textServiceConfig(c,key){
  return {base_url:c.text_base_url||c.base_url,apiKey:unseal(c.text_base_url?c.text_api_key:c.api_key,key),text_model:c.text_model,text_timeout:c.text_timeout||120};
}

export function updatedTextSettings(body,current,key){
  const fail=message=>{throw Object.assign(new Error(message),{status:400});};
  const string=(name,fallback,max)=>{
    if(body[name]===undefined)return fallback;
    if(typeof body[name]!=='string'||body[name].length>max)fail('文字服务配置格式无效');
    return body[name].trim();
  };
  const base=string('textBaseUrl',current.text_base_url,500).replace(/\/+$/,'');
  if(base){try{checkTextUpstreamUrl(base);}catch(e){fail(e.message);}}
  const model=string('textModel',current.text_model,120);
  if(model&&!validModelName(model))fail('文字模型名称格式无效，请填写完整模型 ID');
  const timeout=body.textTimeout===undefined?current.text_timeout:body.textTimeout;
  if(!Number.isInteger(timeout)||timeout<10||timeout>260)fail('文字接口超时需为 10–260 秒的整数');
  const rawKey=string('textApiKey','',4096);
  if(base&&base!==(current.text_base_url||'').replace(/\/+$/,'')&&!rawKey)fail('更换文字接口地址时，请填写对应的新密钥');
  if(!base&&rawKey)fail('填写独立文字密钥时，请同时填写文字 API 地址');
  let models=current.text_models;
  if(body.textModels!==undefined){
    if(!Array.isArray(body.textModels)||body.textModels.length>100||body.textModels.some(m=>!validModelName(m)))fail('文字模型列表格式无效，最多可配置 100 个模型');
    models=JSON.stringify([...new Set(body.textModels)]);
  }else if(base!==current.text_base_url)models='[]';
  return {base,model,timeout,secret:base?(rawKey?seal(rawKey,key):current.text_api_key):'',models};
}
