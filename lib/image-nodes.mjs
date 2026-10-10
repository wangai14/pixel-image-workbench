import { randomInt,randomUUID } from 'node:crypto';
import { checkUpstreamUrl,checkGeminiUpstreamUrl,seal } from './security.mjs';
import { configuredImageModels,validModelName } from './models.mjs';
import { imageProtocols } from './image-protocol.mjs';

export function imageNodes(config){
  const extra=JSON.parse(config.image_nodes||'[]');
  return [{id:'primary',name:'主节点',base_url:config.base_url,api_key:config.api_key,image_models:configuredImageModels(config),enabled:config.image_primary_enabled!==0,edit_enabled:!!config.edit_enabled},...extra];
}
export const availableImageNodes=c=>imageNodes(c).filter(n=>n.enabled&&n.base_url&&n.api_key&&n.image_models.length);
export const allImageModels=c=>[...new Set([...configuredImageModels(c),...availableImageNodes(c).flatMap(n=>n.image_models)])];
export const imageNodeViews=c=>imageNodes(c).map(n=>({id:n.id,name:n.name,baseUrl:n.base_url,hasKey:!!n.api_key,imageModels:n.image_models,protocol:n.protocol||'auto',enabled:!!n.enabled,editEnabled:!!n.edit_enabled}));

export function selectImageNode(config,model,hasReferences,randomIndex=randomInt){
  const candidates=availableImageNodes(config).filter(n=>n.image_models.includes(model)&&(!hasReferences||n.edit_enabled));
  if(!candidates.length)throw Object.assign(new Error('没有已启用且支持当前模型'+(hasReferences?'及参考图编辑':'')+'的生图节点，请联系管理员调整节点配置'),{status:409});
  return candidates[randomIndex(candidates.length)];
}

export function updatedImageNodes(config,body,key){
  const fail=message=>{throw Object.assign(new Error(message),{status:400});};
  const nodes=imageNodes(config).slice(1);
  if(body.id==='primary'){
    if(typeof body.enabled!=='boolean')fail('请指定主节点的启用状态');
    return {nodes,primaryEnabled:body.enabled?1:0};
  }
  if(body.id!==undefined&&(typeof body.id!=='string'||!nodes.some(n=>n.id===body.id)))fail('节点不存在，请刷新页面');
  const old=nodes.find(n=>n.id===body.id),node=old?{...old}:{id:randomUUID(),name:'',base_url:'',api_key:'',image_models:[],enabled:true,edit_enabled:true};
  for(const [field,target,max] of [['name','name',80],['baseUrl','base_url',500]])if(body[field]!==undefined){if(typeof body[field]!=='string'||body[field].length>max)fail('节点名称或地址格式无效');node[target]=body[field].trim();}
  if(!node.name||!node.base_url)fail('请填写节点名称和 API 地址');
  if(body.protocol!==undefined&&!imageProtocols.includes(body.protocol))fail('请选择有效的生图接口类型');
  node.protocol=body.protocol??node.protocol??'auto';
  try{const url=(node.protocol==='gemini'?checkGeminiUpstreamUrl:checkUpstreamUrl)(node.base_url);if(url.search)fail('API 基础地址不能包含查询参数');node.base_url=url.href.replace(/\/+$/,'');}catch(e){fail(e.message);}
  if(imageNodes(config).some(n=>n.id!==node.id&&n.base_url.replace(/\/+$/,'')===node.base_url))fail('这个 API 地址已经存在');
  if(body.apiKey!==undefined&&(typeof body.apiKey!=='string'||body.apiKey.length>4096))fail('密钥格式无效');
  const raw=(body.apiKey||'').trim();
  if(node.base_url!==old?.base_url&&!raw)fail('新增或更换节点地址时，需要填写对应密钥');
  if(raw)node.api_key=seal(raw,key);
  if(!node.api_key)fail('请填写节点密钥');
  if(body.imageModels!==undefined){if(!Array.isArray(body.imageModels)||!body.imageModels.length||body.imageModels.length>100||body.imageModels.some(m=>!validModelName(m)))fail('请填写有效的生图模型列表，最多 100 个');node.image_models=[...new Set(body.imageModels)];}
  if(!node.image_models.length)fail('请填写节点支持的生图模型');
  for(const [field,target] of [['enabled','enabled'],['editEnabled','edit_enabled']])if(body[field]!==undefined){if(typeof body[field]!=='boolean')fail('节点开关格式无效');node[target]=body[field];}
  if(old)nodes[nodes.findIndex(n=>n.id===node.id)]=node;else{if(nodes.length>=20)fail('最多配置 20 个附加节点');nodes.push(node);}
  return {nodes,primaryEnabled:config.image_primary_enabled===0?0:1};
}
