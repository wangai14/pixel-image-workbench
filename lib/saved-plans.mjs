import {randomUUID} from 'node:crypto';
import {optimizationContext,optimizationResult} from './prompt-optimizer.mjs';
import {compilePromptPlan} from './prompt-plan.mjs';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const positive=(raw,max)=>{if(!/^[1-9]\d{0,6}$/.test(String(raw))||Number(raw)>max)fail(400,'页码或版本参数无效');return Number(raw);};
const meta=(db,id)=>db.prepare('SELECT p.*,u.name AS owner_name,(SELECT max(version) FROM prompt_plan_versions WHERE plan_id=p.id) AS latestVersion FROM prompt_plans p JOIN users u ON u.id=p.owner_id WHERE p.id=?').get(id);
export function listPlans(db,params){
 const page=positive(params.get('page')||1,1000000),q=(params.get('q')||'').trim();if(q.length>100)fail(400,'搜索文字过长');
 const where='WHERE p.name LIKE ?',values=['%'+q+'%'],total=db.prepare('SELECT count(*) n FROM prompt_plans p '+where).get(...values).n;
 const pages=Math.max(1,Math.ceil(total/20)),current=Math.min(page,pages);
 const plans=db.prepare('SELECT p.id,p.name,p.owner_id,u.name AS owner_name,p.updated_at,(SELECT max(version) FROM prompt_plan_versions WHERE plan_id=p.id) AS latestVersion FROM prompt_plans p JOIN users u ON u.id=p.owner_id '+where+' ORDER BY p.updated_at DESC,p.id DESC LIMIT 20 OFFSET ?').all(...values,(current-1)*20);
 return {plans,pagination:{page:current,pages,total,pageSize:20}};
}
export function readPlan(db,id,version){
 const record=meta(db,id);if(!record)fail(404,'方案不存在或已删除');
 const selected=version===null||version===undefined?record.latestVersion:positive(version,100);
 const row=db.prepare('SELECT payload FROM prompt_plan_versions WHERE plan_id=? AND version=?').get(id,selected);if(!row)fail(404,'方案版本不存在');
 const revision=JSON.parse(row.payload),references=revision.references.map(ref=>{
  const a=db.prepare('SELECT id,name,storage,archived FROM assets WHERE id=?').get(ref.id);
  return {...ref,name:a?.name||'已移除的参考图',available:!!a&&!a.archived&&a.storage!=='transient'};
 });
 return {...record,version:selected,revision:{...revision,references},versions:db.prepare('SELECT v.version,v.created_at,u.name AS editor_name FROM prompt_plan_versions v JOIN users u ON u.id=v.editor_id WHERE plan_id=? ORDER BY version DESC').all(id)};
}
export function savePlan(db,user,body,id){
 if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'方案内容格式无效');
 if(typeof body.name!=='string'||!body.name.trim()||body.name.trim().length>100)fail(400,'请填写100字以内的方案名称');
 if(typeof body.requirements!=='string'||body.requirements.length>8000)fail(400,'原始需求须为8000字以内的文字');
 const context=optimizationContext(body.context),compiled=compilePromptPlan(body.plan,body.requirements,context);
 const refs=body.references;if(!Array.isArray(refs)||refs.length>1000)fail(400,'参考图编号列表无效');
 const references=refs.map(ref=>{
  if(!ref||typeof ref.id!=='string'||!/^[\w-]{1,100}$/.test(ref.id)||!['reference','product','target'].includes(ref.role))fail(400,'参考图编号或角色无效');
  const asset=db.prepare('SELECT storage FROM assets WHERE id=? AND archived=0').get(ref.id);if(!asset)fail(400,'部分参考素材已移除，请重新选择');
  if(asset.storage==='transient')fail(400,'临时预览不适合长期绑定，请上传原图后保存方案');
  return {id:ref.id,role:ref.role};
 });
 if(new Set(references.map(r=>r.id)).size!==references.length)fail(400,'参考图编号重复');
 if(context.mode==='batch_image'){
  const fixed=references.filter(r=>r.role==='product').length,targets=references.filter(r=>r.role==='target').length;
  if(references.some(r=>r.role==='reference')||fixed!==context.fixedReferenceCount||targets!==context.batchImageCount||context.referenceCount!==fixed+(targets?1:0))fail(400,'批量参考图与保存的设置不一致');
 }else if(references.length!==context.referenceCount||references.some(r=>r.role!=='reference'))fail(400,'参考图数量与保存的设置不一致');
 const prompts=body.prompts??(compiled.prompts?compiled.prompts.map(p=>p.prompt):[compiled.prompt]),count=compiled.prompts?.length||1;
 if(!Array.isArray(prompts)||prompts.length!==count||prompts.some(p=>typeof p!=='string'||!p.trim()||p.length>8000))fail(400,'最终提示词数量或内容无效');
 for(const prompt of prompts)try{optimizationResult(prompt,body.requirements);}catch(error){fail(400,error.message);}
 if(new Set(prompts).size!==prompts.length)fail(400,'套图每张需要不同的提示词');
 const payload=JSON.stringify({requirements:body.requirements,context,plan:compiled.plan,prompts,references,...(compiled.generation?{generation:compiled.generation}:{})});
 if(Buffer.byteLength(payload)>110*1024)fail(413,'方案内容过大，请精简');
 const timestamp=new Date().toISOString();let version=1;
 db.exec('BEGIN IMMEDIATE');try{
  if(id){const record=meta(db,id);if(!record)fail(404,'方案不存在或已删除');if(record.owner_id!==user.id&&user.role!=='admin')fail(403,'仅创建者或管理员可更新，请另存为自己的方案');
   if(body.baseVersion!==record.latestVersion)fail(409,'方案已有新版本，请重新打开或另存，避免覆盖他人修改');version=record.latestVersion+1;if(version>100)fail(409,'版本已达100个，请另存新方案');
   db.prepare('UPDATE prompt_plans SET name=?,updated_at=? WHERE id=?').run(body.name.trim(),timestamp,id);
  }else{if(db.prepare('SELECT count(*) n FROM prompt_plans').get().n>=500)fail(409,'团队方案已达500个，请先清理旧方案');id=randomUUID();db.prepare('INSERT INTO prompt_plans VALUES(?,?,?,?,?)').run(id,body.name.trim(),user.id,timestamp,timestamp);}
  db.prepare('INSERT INTO prompt_plan_versions VALUES(?,?,?,?,?)').run(id,version,payload,user.id,timestamp);db.exec('COMMIT');return {id,version};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function deletePlan(db,user,id){const record=meta(db,id);if(!record)fail(404,'方案不存在或已删除');if(record.owner_id!==user.id&&user.role!=='admin')fail(403,'仅创建者或管理员可删除方案');db.prepare('DELETE FROM prompt_plans WHERE id=?').run(id);return {ok:true};}
