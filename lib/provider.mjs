import { safeRequest,safeTextRequest,safeGeminiRequest } from './security.mjs';
import { imageProtocol,geminiImageConfig } from './image-protocol.mjs';
import { optimizationMessages,optimizationResult } from './prompt-optimizer.mjs';
import { writingMessages } from './prompt-writer.mjs';
import { planningMessages,normalizePromptPlan } from './prompt-plan.mjs';
import { resultUrl } from './result-storage.mjs';
import {taskOutputOptions} from './output-options.mjs';

// This check reads the model catalog only; it never submits an image or text task.
export async function checkCompatibleService(config,request){
  request??=imageProtocol(config,config.model)==='gemini'?safeGeminiRequest:safeRequest;
  const base=config.base_url.replace(/\/+$/,'').replace(/\/v1beta$/,'');const prefix=/\/v1$/.test(base)?base:base+'/v1';
  const started=Date.now();
  const finish=data=>({...data,checkType:'catalog',latencyMs:Date.now()-started,checkedAt:new Date().toISOString()});
  try{
    const result=await request(prefix+'/models',{headers:{Authorization:'Bearer '+config.apiKey},timeout:20000,signal:AbortSignal.timeout(20000),maxBytes:1024*1024});
    if(result.status<200||result.status>=300){
      const message=[401,403].includes(result.status)?'鉴权未通过，请核对密钥和接口权限':result.status===404?'找不到模型列表接口，请核对 API 基础地址':'模型列表接口返回 HTTP '+result.status;
      return finish({ok:false,status:result.status,modelFound:false,models:[],message});
    }
    let data;try{data=JSON.parse(result.body.toString('utf8'));}catch{}
    if(!Array.isArray(data?.data))return finish({ok:false,status:result.status,modelFound:false,models:[],message:'响应不是兼容的模型列表，请核对 API 基础地址'});
    const models=[...new Set(data.data.map(m=>m?.id).filter(id=>typeof id==='string'&&/^[a-zA-Z0-9._:/-]{1,120}$/.test(id)&&!id.includes(config.apiKey)))];
    const modelFound=models.includes(config.model);
    return finish({ok:true,status:result.status,modelFound,models:models.slice(0,500),catalogTotal:models.length,catalogTruncated:models.length>500,message:modelFound?'模型目录可访问，已找到当前模型。实际出图以任务结果为准。':'节点已连接，但模型列表未包含当前模型，请核对模型名称。'});
  }catch{
    return finish({ok:false,status:null,modelFound:false,models:[],message:'连接失败或超时，请检查节点地址和网络后重试。'});
  }
}

export async function checkCompatibleTextService(config,request=safeTextRequest){
  const result=await checkCompatibleService({...config,model:config.text_model},request);
  if(result.ok)result.message=result.modelFound?'文字模型目录可访问，已找到当前模型。':'文字节点已连接，但目录未包含当前模型，请核对名称。';
  return result;
}

function textUpstreamError(result,json,apiKey){
  const detail=[json?.error?.message,json?.error,json?.detail?.message,json?.detail,json?.message,json?.msg].find(value=>typeof value==='string'&&value.trim())||'';
  const clean=(apiKey?detail.split(apiKey).join('[已隐藏]'):detail).replace(/Bearer\s+[^\s"']+/gi,'Bearer [已隐藏]').replace(/[\u0000-\u001f\u007f]+/g,' ').trim();
  const prefix='文字接口返回 HTTP '+result.status;
  const accountRestricted=[json?.code,json?.error?.code,json?.detail?.code].some(code=>String(code)==='11140')||/\b11140\b/.test(clean);
  if(result.status===403&&accountRestricted)return prefix+'：上游文字服务账号受限（11140）。请在文字服务管理端查看账号状态，并通过服务方申诉或解限流程恢复；恢复后再测试连接。重复提交或修改提示词不会解除该限制。';
  if(/(?:not support|unsupported|does not support|不支持).*(?:image|vision|图片|图像)|(?:image|vision).*(?:not support|unsupported)/i.test(clean))return prefix+'：当前文字模型不支持图片理解，请在文字服务中选用支持看图的模型。';
  if(/11135|image not recognized|replace the image/i.test(clean))return prefix+'：上游未能识别图片，请换用清晰的 PNG、JPEG 或 WebP 图片后重试。';
  if(/conversation id missing|failed channel verification|渠道校验/i.test(clean))return prefix+'：上游渠道校验未通过（conversation id missing）。请更换文字模型或联系文字服务提供方修复渠道。';
  return clean?prefix+'：'+clean.slice(0,350):prefix+'，请核对模型和接口权限';
}

export async function optimizeCompatiblePrompt(config,prompt,request=safeTextRequest,context={}){
  return completePrompt(config,prompt,optimizationMessages(prompt,context),request);
}

export async function writeCompatiblePrompt(config,prompt,references,context={},request=safeTextRequest){
  return completePrompt(config,prompt,writingMessages(prompt,context,references),request);
}

export async function planCompatiblePrompt(config,prompt,references,context={},request=safeTextRequest){
  return normalizePromptPlan(await completeText(config,planningMessages(prompt,context,references),request),502);
}

async function completePrompt(config,prompt,messages,request){
  return optimizationResult(await completeText(config,messages,request),prompt);
}

export async function completeText(config,messages,request=safeTextRequest){
  const base=config.base_url.replace(/\/+$/,'');const prefix=/\/v1$/.test(base)?base:base+'/v1';
  const timeout=Math.max(10,Math.min(260,Number(config.text_timeout)||120))*1000;
  let result;try{result=await request(prefix+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'},body:Buffer.from(JSON.stringify({model:config.text_model,stream:false,temperature:0.3,messages})),timeout,signal:AbortSignal.timeout(timeout),maxBytes:1024*1024});}catch(e){if(e.name==='AbortError'||e.name==='TimeoutError'||/超时/.test(e.message))throw new Error('文字接口超时，可在设置中调整超时时间后重试');throw e;}
  if(result.status===429)throw new Error('文字接口繁忙或额度已用尽（HTTP 429），请稍后重试或检查文字服务额度');
  let json;try{json=JSON.parse(result.body.toString('utf8'));}catch{}
  if(result.status<200||result.status>=300)throw new Error(textUpstreamError(result,json,config.apiKey));
  if(!json)throw new Error('文字接口响应无法解析，请核对服务文档');
  const choice=json.choices?.[0];
  if(choice?.finish_reason==='length')throw new Error('文字模型输出被截断，已保留原文，请精简需求后重试');
  if(choice?.message?.refusal)throw new Error('文字模型未完成本次优化，已保留原文');
  const content=choice?.message?.content;
  if(typeof content!=='string'||!content.trim())throw new Error('文字接口没有返回可用提示词');
  return content;
}

// Short plain-text excerpt of a non-JSON upstream body, with markup, control characters and credentials removed.
function responseExcerpt(body,apiKey){
  let value=body.subarray(0,4096).toString('utf8').replace(/<(script|style)[\s\S]*?(<\/\1>|$)/gi,' ').replace(/<[^>]*>/g,' ').replace(/[\u0000-\u001f\u007f�]+/g,' ').replace(/\s+/g,' ').trim();
  if(apiKey)value=value.split(apiKey).join('[已隐藏]');
  return value.replace(/Bearer\s+[^\s"']+/gi,'Bearer [已隐藏]').slice(0,160);
}

// Explicit adapter: only used after an administrator selects and configures a compatible service.
// The panel requests upstream-owned URLs. Inline-only adapters remain usable
// through the bounded memory preview, without creating another image file.
export async function generateCompatibleImage(config,task,references,signal,request){
  const output=taskOutputOptions(task);
  if(output.output_format==='svg'&&references.length)throw Object.assign(new Error('SVG 输出仅用于文生图，请移除参考图或选择其他格式'),{definitive:true});
  if(imageProtocol(config,task.model)==='gemini'&&output.output_format)throw Object.assign(new Error('当前格式扩展用于 ChatGPT2API 节点，Gemini 请选自动格式'),{definitive:true});
  if(imageProtocol(config,task.model)==='gemini')return generateGeminiImage(config,task,references,signal,request||safeGeminiRequest);
  request??=safeRequest;
  const base=config.base_url.replace(/\/+$/,'');
  const prefix=/\/v1$/.test(base)?base:base+'/v1';
  const headers={Authorization:'Bearer '+config.apiKey};let body;let endpoint;
  const format=config.result_storage==='upstream'?'url':'b64_json';
  if(references.length){
    if(!config.edit_enabled)throw Object.assign(new Error('管理员尚未启用图片编辑接口'),{definitive:true});
    endpoint=prefix+'/images/edits';const form=new FormData();
    for(const [i,ref] of references.entries())form.append(references.length===1?'image':'image[]',new Blob([ref.data],{type:ref.mime}),'reference-'+i+'.'+ref.ext);
    form.append('model',task.model);form.append('prompt',task.prompt);form.append('size',task.size);form.append('n','1');form.append('response_format',format);
    for(const [name,value]of Object.entries(output))form.append(name,String(value));
    const encoded=new Response(form);headers['Content-Type']=encoded.headers.get('content-type');body=Buffer.from(await encoded.arrayBuffer());
  }else{endpoint=prefix+'/images/generations';headers['Content-Type']='application/json';body=JSON.stringify({model:task.model,prompt:task.prompt,size:task.size,n:1,response_format:format,...output});}
  const result=await request(endpoint,{method:'POST',headers,body,signal});
  const rejected=result.status>=400&&result.status<500&&![408,409].includes(result.status);
  let json;try{json=JSON.parse(result.body.toString('utf8'));}catch{
    // Gateways answer with an HTML or plain-text error page; keep the status and a redacted excerpt for diagnosis.
    const excerpt=responseExcerpt(result.body,config.apiKey);
    throw Object.assign(new Error('图片接口返回 HTTP '+result.status+'，响应不是 JSON'+(excerpt?'（'+excerpt+'）':'')+'，请核对上游任务记录'),{upstreamStatus:result.status,failureKind:result.status>=200&&result.status<300?'unknown':rejected&&![401,403,429].includes(result.status)?'request':'service',definitive:rejected});
  }
  if(result.status<200||result.status>=300){const message=typeof json?.error?.message==='string'?json.error.message:'图片接口返回 HTTP '+result.status;throw Object.assign(new Error(message.slice(0,600)),{upstreamStatus:result.status,definitive:rejected});}
  const item=json.data?.[0];
  if(config.result_storage==='upstream'&&item?.url)return {url:resultUrl(item.url,base+'/')};
  if(item?.b64_json)return Buffer.from(item.b64_json,'base64');
  if(item?.url){const image=await request(new URL(item.url,base+'/').href,{signal,maxBytes:20*1024*1024});if(image.status>=200&&image.status<300)return image.body;throw new Error('图片已生成，但下载失败，请先到接口后台核对结果');}
  throw new Error('接口已响应但没有图片，请核对文档是否使用异步任务接口');
}

export async function generateGeminiImage(config,task,references,signal,request=safeGeminiRequest){
  if(references.length&&!config.edit_enabled)throw Object.assign(new Error('管理员尚未启用参考图编辑'),{definitive:true});
  const base=config.base_url.replace(/\/+$/,'').replace(/\/v1(?:beta)?$/,'');
  const parts=[{text:task.prompt},...references.map(ref=>({inlineData:{mimeType:ref.mime,data:ref.data.toString('base64')}}))];
  const payload={contents:[{role:'user',parts}],generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:geminiImageConfig(task)}};
  const timeout=240000;
  const result=await request(base+'/v1beta/models/'+encodeURIComponent(task.model)+':generateContent',{
    method:'POST',headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'},body:JSON.stringify(payload),
    timeout,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout),maxBytes:28*1024*1024
  });
  let json;try{json=JSON.parse(result.body.toString('utf8'));}catch{}
  if(result.status<200||result.status>=300){
    const detail=typeof json?.error?.message==='string'?json.error.message:typeof json?.error==='string'?json.error:'';
    throw Object.assign(new Error('Gemini 接口返回 HTTP '+result.status+(detail?'：'+detail.slice(0,500):'')),{upstreamStatus:result.status,definitive:result.status>=400&&result.status<500&&![408,409].includes(result.status)});
  }
  if(!json)throw new Error('Gemini 接口响应无法解析，请先核对 CPA 任务记录');
  const candidates=Array.isArray(json.candidates)?json.candidates:[];
  for(const candidate of candidates)for(const part of candidate.content?.parts||[]){
    const item=part.inlineData||part.inline_data;
    if(!part.thought&&typeof item?.data==='string'&&item.data&&(item.mimeType||item.mime_type||'').startsWith('image/')){
      const data=Buffer.from(item.data,'base64');
      if(data.length>20*1024*1024)throw Object.assign(new Error('Gemini 返回图片超过 20 MB，请降低分辨率'),{definitive:true});
      return data;
    }
  }
  const reason=json.promptFeedback?.blockReason||candidates[0]?.finishReason;
  throw Object.assign(new Error('Gemini 已响应但没有返回图片'+(reason?'（'+String(reason).slice(0,80)+'）':'')+'，请检查 CPA 模型权限或调整提示词'),{definitive:true});
}
