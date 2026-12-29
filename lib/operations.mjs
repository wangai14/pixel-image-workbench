import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {imageNodes,selectImageNode} from './image-nodes.mjs';
import {nodeHistory,routingState} from './node-routing.mjs';
const invalid=message=>{throw Object.assign(new Error(message),{status:400});};

// One writer per byte length. Never touch generated previews, even if they match.
export function uploadStore(db,directory,save){
  const locks=new Map();
  db.exec('CREATE INDEX IF NOT EXISTS idx_upload_size ON assets(kind,archived,bytes)');
  return async(data,name,owner)=>{
    const key=data.length,previous=locks.get(key);
    const job=(async()=>{
      if(previous)await previous.catch(()=>{});
      const candidates=db.prepare("SELECT * FROM assets WHERE kind='upload' AND archived=0 AND storage='local' AND bytes=? ORDER BY created_at DESC").all(key);
      for(const a of candidates){
        let old;
        try{old=await readFile(path.join(directory,'assets',a.id+'.'+a.ext));}
        catch(e){if(e.code==='ENOENT')continue;throw e;}
        if(data.equals(old))return {asset:a,reused:true};
      }
      return {asset:await save(data,name,owner,'upload'),reused:false};
    })();
    locks.set(key,job);
    try{return await job;}finally{if(locks.get(key)===job)locks.delete(key);}
  };
}

export function listAssets(db,params,view){
  const kind=params.get('kind')||'',q=(params.get('q')||'').trim().slice(0,100);
  const pageSize=params.has('page')?36:300;
  let page=Number(params.get('page')??1);
  if(!['','upload','result'].includes(kind)||!Number.isSafeInteger(page)||page<1)invalid('素材筛选条件无效');
  const where=['a.archived=0'],args=[];
  if(kind){where.push('a.kind=?');args.push(kind);}
  if(q){where.push('(instr(lower(a.name), lower(?))>0 OR instr(lower(u.name),lower(?))>0)');args.push(q,q);}
  const clause=' FROM assets a JOIN users u ON u.id=a.owner_id WHERE '+where.join(' AND ');
  const {total,localBytes}=db.prepare("SELECT count(*) total,coalesce(sum(CASE WHEN storage='local' THEN bytes ELSE 0 END),0) localBytes"+clause).get(...args);
  const pages=Math.max(1,Math.ceil(total/pageSize));page=Math.min(pages,page);
  const rows=db.prepare('SELECT a.*,u.name AS owner_name'+clause+' ORDER BY a.created_at DESC,a.rowid DESC LIMIT ? OFFSET ?').all(...args,pageSize,(page-1)*pageSize);
  return {assets:rows.map(view),pagination:{total,page,pages,pageSize,localBytes}};
}

export function nodeReport(db,config,days,now=Date.now()){
  if(![1,7,30].includes(days))invalid('请选择统计周期');
  const nodes=imageNodes(config),from=new Date(now-days*86400000).toISOString();
  const rows=db.prepare(`SELECT node_id,node_base_url,model,reference_ids!='[]' AS editing,
    count(*) total,sum(status='completed') completed,sum(status='failed') failed,
    sum(status='uncertain') uncertain,sum(error LIKE '%HTTP 503%') unavailable,
    round(avg(CASE WHEN status='completed' THEN (julianday(finished_at)-julianday(started_at))*86400 END),1) seconds
    FROM tasks WHERE created_at>=? AND status IN ('completed','failed','uncertain')
    GROUP BY node_id,node_base_url,model,editing ORDER BY count(*) DESC`).all(from);
  const cache=new Map();
  return rows.map(({node_base_url,node_id,...stats})=>{
    const node=nodes.find(n=>n.id===(node_id||'primary')&&n.base_url===node_base_url);
    const k=JSON.stringify([stats.model,stats.editing]);
    if(node&&!cache.has(k))cache.set(k,nodeHistory(db,config,stats.model,!!stats.editing,now));
    const state=node?routingState(cache.get(k).history[node.id],now):null;
    return {...stats,name:node?.name||'历史节点',enabled:!!(node?.enabled&&node.api_key&&node.image_models.includes(stats.model)&&(!stats.editing||node.edit_enabled)),until:state?.cooldownUntil||''};
  });
}

// A queued task has never been sent. Never move running or uncertain requests.
export function planDispatch(db,config,t,randomIndex,cache=new Map()){
  if(t.status!=='waiting'||t.started_at)return {};
  const editing=t.reference_ids!=='[]',key=JSON.stringify([t.model,editing]);
  if(!cache.has(key))cache.set(key,nodeHistory(db,config,t.model,editing));
  const routing=cache.get(key);
  const state=routingState(routing.history[t.node_id||'primary'],routing.now);
  if(!state.cooling)return {};
  try{
    const node=selectImageNode(config,t.model,editing,randomIndex,routing,JSON.parse(t.output_options||'{}'));
    return {node};
  }catch(e){
    if(e.status!==409)throw e;
    return {wait:Math.min(30000,Math.max(1000,Date.parse(state.cooldownUntil)-routing.now))};
  }
}

export function comparison(db,user,ids){
  if(!Array.isArray(ids)||ids.length<2||ids.length>6||ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length)invalid('请选择 2–6 个不同的已完成任务');
  const tasks=ids.map(id=>db.prepare("SELECT reference_ids,result_ids,prompt FROM tasks WHERE id=? AND owner_id=? AND status='completed' AND owner_hidden=0").get(id,user));
  if(tasks.some(t=>!t||!JSON.parse(t.result_ids)[0]))invalid('仅可比较自己可见的已完成图片');
  if(tasks.some(t=>t.reference_ids!==tasks[0].reference_ids))invalid('请选同一组参考图、顺序一致的作品进行对比');
  const refs=JSON.parse(tasks[0].reference_ids);
  if(refs.length+ids.length>12)invalid('参考图与候选合计最多 12 张，请减少勾选');
  const selected=refs.map((id,i)=>({id,label:'共同参考图 '+(i+1)}));
  tasks.forEach((t,i)=>selected.push({id:JSON.parse(t.result_ids)[0],label:'候选 '+(i+1)}));
  return {selected,brief:{候选要求:tasks.map((t,i)=>[i+1,t.prompt.slice(0,2400)])},scope:'已核对 '+refs.length+' 张共同参考与 '+ids.length+' 张候选。'};
}
