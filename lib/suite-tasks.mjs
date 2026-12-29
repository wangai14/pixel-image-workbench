import {outputOptions} from './output-options.mjs';
import {randomUUID} from 'node:crypto';
import {availableImageNodes,allImageModels,selectImageNode} from './image-nodes.mjs';
import {validModelName} from './models.mjs';
import {targetPlatform} from './platforms.mjs';
import {outputLanguage} from './languages.mjs';
import {nodeHistory} from './node-routing.mjs';

export function submitSuiteTasks(db,config,userId,body,{auditRate,randomNodeIndex}={}){
  const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
  if(!availableImageNodes(config).length||!config.model)fail(409,'请先配置并启用图片节点');
  const ads=body.kind==='variants';
  if(!Array.isArray(body.prompts)||body.prompts.length<2||body.prompts.length>(ads?10:7))fail(400,ads?'广告裂变需要 2–10 张图片':'套图必须包含 2–7 张图片');
  if(ads&&(!Array.isArray(body.referenceIds)||!body.referenceIds.length||body.referenceIds.length>12))fail(400,'广告裂变需要 1–12 张参考图');
  const prompts=body.prompts.map(item=>{
    if(!item||typeof item.name!=='string'||!item.name.trim()||item.name.length>100||typeof item.prompt!=='string'||!item.prompt.trim()||item.prompt.length>8000)fail(400,'套图名称或提示词无效');
    return {name:item.name.trim(),prompt:item.prompt.trim()};
  });
  if(new Set(prompts.map(item=>item.prompt)).size!==prompts.length)fail(400,'每张套图需要不同的提示词');
  if(typeof body.requestKey!=='string'||!/^[a-zA-Z0-9-]{16,70}$/.test(body.requestKey))fail(400,'套图请求标识无效');
  const prefix=(ads?'variants:':'suite:')+userId+':'+body.requestKey+':';
  const existing=db.prepare('SELECT id,request_key FROM tasks WHERE owner_id=? AND substr(request_key,1,?)=? ORDER BY request_key').all(userId,prefix.length,prefix);
  if(existing.length){
    if(existing.length!==prompts.length)fail(409,'该请求已提交其他张数的套图，请查看团队任务');
    return {tasks:existing.map((item,index)=>({id:item.id,name:prompts[index].name})),count:existing.length,alreadySubmitted:true};
  }
  const output=outputOptions(body);const model=body.model||config.model;
  if(!validModelName(model)||!allImageModels(config).includes(model))fail(400,'所选套图模型尚未配置');
  const size=body.size,dimensions=typeof size==='string'?size.split('x').map(Number):[];
  if(size!=='auto'&&(typeof size!=='string'||!/^\d{2,5}x\d{2,5}$/.test(size)||dimensions.some(n=>n<64||n>8192)||dimensions[0]*dimensions[1]>40_000_000))fail(400,'套图尺寸无效');
  const resolution=body.resolution||'',ratio=body.aspectRatio||'';
  if(resolution&&!['1K','2K','4K'].includes(resolution))fail(400,'套图分辨率无效');
  if(ratio&&(typeof ratio!=='string'||!/^\d{1,4}:\d{1,4}$/.test(ratio)||ratio.split(':').some(n=>Number(n)<1)))fail(400,'套图比例无效');
  const platform=targetPlatform(body.targetPlatform).value,language=outputLanguage(body.outputLanguage)?.value||'';
  if(!Array.isArray(body.referenceIds)||body.referenceIds.some(id=>typeof id!=='string'||!db.prepare('SELECT 1 FROM assets WHERE id=? AND archived=0').get(id)))fail(400,'套图参考素材无效');
  const references=[...new Set(body.referenceIds)],created=new Date().toISOString(),tasks=[];
  db.exec('BEGIN IMMEDIATE');
  try{
    if(db.prepare("SELECT count(*) n FROM tasks WHERE status IN ('waiting','running')").get().n+prompts.length>100)fail(429,'队列空间不足，请等待任务完成后提交整套图片');
    for(const [index,item] of prompts.entries()){
      auditRate?.('generate:'+userId,40);
      const node=selectImageNode(config,model,!!references.length,randomNodeIndex,nodeHistory(db,config,model,!!references.length),output),id=randomUUID();
      const prompt=(ads?'【广告创意 ':'【套图 ')+(index+1)+'/'+prompts.length+'：'+item.name+'】\n仅生成当前这一张独立图片，不拼接其他任务，不把套图序号画入图片。\n'+item.prompt;
      db.prepare("INSERT INTO tasks(id,prompt,model,size,reference_ids,status,owner_id,created_at,request_key,node_id,node_name,node_base_url,resolution,aspect_ratio,target_platform,output_language) VALUES(?,?,?,?,?,'waiting',?,?,?,?,?,?,?,?,?,?)").run(id,prompt,model,size,JSON.stringify(references),userId,created,prefix+index,node.id,node.name,node.base_url,resolution,ratio,platform,language);
      db.prepare('UPDATE tasks SET output_options=? WHERE id=?').run(JSON.stringify(output),id);tasks.push({id,name:item.name});
    }
    db.exec('COMMIT');return {tasks,count:tasks.length,alreadySubmitted:false};
  }catch(error){db.exec('ROLLBACK');throw error;}
}
