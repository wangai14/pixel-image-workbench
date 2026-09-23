import { safeRequest,safeTextRequest } from './security.mjs';

// This check reads the model catalog only; it never submits an image or text task.
export async function checkCompatibleService(config,request=safeRequest){
  const base=config.base_url.replace(/\/+$/,'');const prefix=/\/v1$/.test(base)?base:base+'/v1';
  const started=Date.now();
  const finish=data=>({...data,latencyMs:Date.now()-started,checkedAt:new Date().toISOString()});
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
    return finish({ok:true,status:result.status,modelFound,models:models.slice(0,100),message:modelFound?'模型目录可访问，已找到当前模型。实际出图以任务结果为准。':'节点已连接，但模型列表未包含当前模型，请核对模型名称。'});
  }catch{
    return finish({ok:false,status:null,modelFound:false,models:[],message:'连接失败或超时，请检查节点地址和网络后重试。'});
  }
}

export async function checkCompatibleTextService(config,request=safeTextRequest){
  const result=await checkCompatibleService({...config,model:config.text_model},request);
  if(result.ok)result.message=result.modelFound?'文字模型目录可访问，已找到当前模型。':'文字节点已连接，但目录未包含当前模型，请核对名称。';
  return result;
}

export async function optimizeCompatiblePrompt(config,prompt,request=safeTextRequest){
  const base=config.base_url.replace(/\/+$/,'');const prefix=/\/v1$/.test(base)?base:base+'/v1';
  const timeout=Math.max(10,Math.min(260,Number(config.text_timeout)||120))*1000;
  let result;try{result=await request(prefix+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'},body:Buffer.from(JSON.stringify({model:config.text_model,stream:false,messages:[{role:'system',content:'你是图片提示词编辑助手。保留用户意图，清楚描述主体、构图、光线、材质和需要保持的要素。只返回优化后的中文提示词，不虚构未提供的参考图片细节，不添加开场解释。'},{role:'user',content:prompt}]})),timeout,signal:AbortSignal.timeout(timeout),maxBytes:1024*1024});}catch(e){if(e.name==='AbortError'||e.name==='TimeoutError'||/超时/.test(e.message))throw new Error('文字接口超时，可在设置中调整超时时间后重试');throw e;}
  let json;try{json=JSON.parse(result.body.toString('utf8'));}catch{throw new Error('文字接口响应无法解析，请核对服务文档');}
  if(result.status<200||result.status>=300)throw new Error('文字接口返回 HTTP '+result.status+'，请核对模型和接口权限');
  const content=json.choices?.[0]?.message?.content;if(typeof content!=='string'||!content.trim())throw new Error('文字接口没有返回可用提示词');
  return content.trim().slice(0,8000);
}

// Explicit adapter: only used after an administrator selects and configures a compatible service.
// Request inline image data so generation does not depend on the upstream public file URL.
export async function generateCompatibleImage(config,task,references,signal,request=safeRequest){
  const base=config.base_url.replace(/\/+$/,'');
  const prefix=/\/v1$/.test(base)?base:base+'/v1';
  const headers={Authorization:'Bearer '+config.apiKey};let body;let endpoint;
  if(references.length){
    if(!config.edit_enabled)throw Object.assign(new Error('管理员尚未启用图片编辑接口'),{definitive:true});
    endpoint=prefix+'/images/edits';const form=new FormData();
    for(const [i,ref] of references.entries())form.append(references.length===1?'image':'image[]',new Blob([ref.data],{type:ref.mime}),'reference-'+i+'.'+ref.ext);
    form.append('model',task.model);form.append('prompt',task.prompt);form.append('size',task.size);form.append('n','1');form.append('response_format','b64_json');
    const encoded=new Response(form);headers['Content-Type']=encoded.headers.get('content-type');body=Buffer.from(await encoded.arrayBuffer());
  }else{endpoint=prefix+'/images/generations';headers['Content-Type']='application/json';body=JSON.stringify({model:task.model,prompt:task.prompt,size:task.size,n:1,response_format:'b64_json'});}
  const result=await request(endpoint,{method:'POST',headers,body,signal});
  let json;try{json=JSON.parse(result.body.toString('utf8'));}catch{throw new Error('接口没有返回可解析的数据，请核对上游任务记录');}
  if(result.status<200||result.status>=300){const message=typeof json?.error?.message==='string'?json.error.message:'图片接口返回 HTTP '+result.status;throw Object.assign(new Error(message.slice(0,600)),{definitive:result.status>=400&&result.status<500&&![408,409].includes(result.status)});}
  const item=json.data?.[0];if(item?.b64_json)return Buffer.from(item.b64_json,'base64');
  if(item?.url){const image=await request(new URL(item.url,base+'/').href,{signal,maxBytes:20*1024*1024});if(image.status>=200&&image.status<300)return image.body;throw new Error('图片已生成，但下载失败，请先到接口后台核对结果');}
  throw new Error('接口已响应但没有图片，请核对文档是否使用异步任务接口');
}
