import { randomInt,randomUUID } from 'node:crypto';
import { checkUpstreamUrl,checkGeminiUpstreamUrl,seal } from './security.mjs';
import { configuredImageModels,validModelName } from './models.mjs';
import { imageProtocols,imageProtocol } from './image-protocol.mjs';
import {routingState} from './node-routing.mjs';

export function imageNodes(config){
  const extra=JSON.parse(config.image_nodes||'[]');
  return [{id:'primary',name:'主节点',base_url:config.base_url,api_key:config.api_key,image_models:configuredImageModels(config),enabled:config.image_primary_enabled!==0,edit_enabled:!!config.edit_enabled},...extra];
}
export const availableImageNodes=c=>imageNodes(c).filter(n=>n.enabled&&n.base_url&&n.api_key&&n.image_models.length);
export const allImageModels=c=>[...new Set([...configuredImageModels(c),...availableImageNodes(c).flatMap(n=>n.image_models)])];
export const imageNodeViews=c=>imageNodes(c).map(n=>({id:n.id,name:n.name,baseUrl:n.base_url,hasKey:!!n.api_key,imageModels:n.image_models,protocol:n.protocol||'auto',enabled:!!n.enabled,editEnabled:!!n.edit_enabled,formatEnabled:!!n.format_enabled,gifPaused:!!n.gif_paused,modelFormats:n.model_formats||{}}));

export function selectImageNode(config,model,hasReferences,randomIndex=randomInt,routing,output={}){
  if(output.output_format==='svg'&&hasReferences)throw Object.assign(new Error('SVG 仅用于文生图'),{status:400});
  const candidates=availableImageNodes(config).filter(n=>n.image_models.includes(model)&&(!hasReferences||n.edit_enabled)&&(!output.output_format||(n.format_enabled===true&&(output.output_format!=='gif'||!n.gif_paused)&&imageProtocol(n,model)!=='gemini'&&(!Object.keys(n.model_formats||{}).length||n.model_formats[model]?.includes?.(output.output_format)))));
  if(output.output_format==='gif'&&!candidates.length)throw Object.assign(new Error('当前模型没有可用的 GIF 节点；请检查节点的格式扩展、GIF 暂停状态与模型格式规则。尚未提交生图。'),{status:409});
  if(output.output_format&&!candidates.length)throw Object.assign(new Error('没有声明支持输出格式扩展的当前模型节点；请在节点修改中启用该能力，或选择自动格式'),{status:409});
  if(!candidates.length)throw Object.assign(new Error('没有已启用且支持当前模型'+(hasReferences?'及参考图编辑':'')+'的生图节点，请联系管理员调整节点配置'),{status:409});
  if(!routing)return candidates[randomIndex(candidates.length)];
  const usable=candidates.map(node=>({node,...routingState(routing.history[node.id],routing.now)})).filter(node=>!node.cooling);
  if(!usable.length)throw Object.assign(new Error('支持当前任务的节点均在短时冷却，请约 5 分钟后重试或检查节点；尚未提交生图。'),{status:409});
  let index=randomIndex(usable.reduce((sum,node)=>sum+node.weight,0));
  for(const entry of usable){if(index<entry.weight)return entry.node;index-=entry.weight;}
  return usable.at(-1).node;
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
  if(body.formatEnabled!==undefined){if(typeof body.formatEnabled!=='boolean')fail('格式扩展开关无效');node.format_enabled=body.formatEnabled;}
  if(body.gifPaused!==undefined){if(typeof body.gifPaused!=='boolean')fail('GIF 暂停开关无效');node.gif_paused=body.gifPaused;}
  node.protocol=body.protocol??node.protocol??'auto';
  try{const url=(node.protocol==='gemini'?checkGeminiUpstreamUrl:checkUpstreamUrl)(node.base_url);if(url.search)fail('API 基础地址不能包含查询参数');node.base_url=url.href.replace(/\/+$/,'');}catch(e){fail(e.message);}
  if(imageNodes(config).some(n=>n.id!==node.id&&n.base_url.replace(/\/+$/,'')===node.base_url))fail('这个 API 地址已经存在');
  if(body.apiKey!==undefined&&(typeof body.apiKey!=='string'||body.apiKey.length>4096))fail('密钥格式无效');
  const raw=(body.apiKey||'').trim();
  if(node.base_url!==old?.base_url&&!raw)fail('新增或更换节点地址时，需要填写对应密钥');
  if(raw)node.api_key=seal(raw,key);
  if(!node.api_key)fail('请填写节点密钥');
  if(body.imageModels!==undefined){if(!Array.isArray(body.imageModels)||!body.imageModels.length||body.imageModels.length>100||body.imageModels.some(m=>!validModelName(m)))fail('请填写有效的生图模型列表，最多 100 个');node.image_models=[...new Set(body.imageModels)];}
  if(body.modelFormatRules!==undefined){
    if(typeof body.modelFormatRules!=='string'||body.modelFormatRules.length>18000)fail('模型格式规则无效');
    const rules=Object.create(null);
    for(const line of body.modelFormatRules.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
      const match=/^([^=\s]+)\s*=\s*([a-z, ]+)$/.exec(line),formats=match?.[2].split(',').map(s=>s.trim());
      if(!match||!node.image_models.includes(match[1])||Object.hasOwn(rules,match[1])||formats.some(f=>!['png','jpeg','webp','gif','svg'].includes(f)))fail('每行填写一个已配置模型及其格式，如 model-a=png,gif；请检查重复行或格式名称');
      rules[match[1]]=[...new Set(formats)];
    }
    node.model_formats=rules;
  }
  if(!node.image_models.length)fail('请填写节点支持的生图模型');
  for(const [field,target] of [['enabled','enabled'],['editEnabled','edit_enabled']])if(body[field]!==undefined){if(typeof body[field]!=='boolean')fail('节点开关格式无效');node[target]=body[field];}
  if(old)nodes[nodes.findIndex(n=>n.id===node.id)]=node;else{if(nodes.length>=20)fail('最多配置 20 个附加节点');nodes.push(node);}
  return {nodes,primaryEnabled:config.image_primary_enabled===0?0:1};
}
