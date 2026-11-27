export function taskHistory(db,params,view,viewer){
  const invalid=message=>{throw Object.assign(new Error(message),{status:400});};
  const integer=(key,fallback,max)=>{const raw=params.get(key);if(raw===null)return fallback;if(!/^[1-9]\d{0,6}$/.test(raw)||Number(raw)>max)invalid('分页参数无效');return Number(raw);};
  let page=integer('page',1,1000000);const pageSize=integer('pageSize',30,100),where=[],values=[];
  if(viewer){
    if(params.get('visibility')==='hidden'){where.push('t.owner_id=? AND t.owner_hidden=1');}
    else where.push('(t.owner_id<>? OR t.owner_hidden=0)');
    values.push(viewer);
  }
  const status=params.get('status')||'';
  if(status&&!['waiting','running','completed','failed','uncertain','cancelled'].includes(status))invalid('任务状态无效');
  for(const [key,column]of [['status','status'],['owner','owner_id'],['model','model']]){
    const value=params.get(key)||'';if(value.length>120)invalid('筛选条件过长');
    if(value){where.push('t.'+column+'=?');values.push(value);}
  }
  const dates={};
  for(const key of ['from','to']){
    const raw=params.get(key)||'';if(!raw)continue;
    const stamp=Date.parse(raw+'T00:00:00+08:00');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(raw)||!Number.isFinite(stamp)||new Date(stamp+8*3600000).toISOString().slice(0,10)!==raw)invalid('日期格式无效');
    dates[key]=stamp;
    where.push(key==='from'?'t.created_at>=?':'t.created_at<?');values.push(new Date(stamp+(key==='to'?86400000:0)).toISOString());
  }
  if(dates.from!==undefined&&dates.to!==undefined&&dates.from>dates.to)invalid('开始日期应早于或等于结束日期');
  const clause=where.length?' WHERE '+where.join(' AND '):'';
  const total=db.prepare('SELECT count(*) n FROM tasks t'+clause).get(...values).n,pages=Math.max(1,Math.ceil(total/pageSize));page=Math.min(page,pages);
  const tasks=db.prepare('SELECT t.*,u.name AS owner_name FROM tasks t JOIN users u ON u.id=t.owner_id'+clause+' ORDER BY t.created_at DESC,t.id DESC LIMIT ? OFFSET ?').all(...values,pageSize,(page-1)*pageSize).map(view);
  return {tasks,pagination:{page,pageSize,total,pages},filters:{models:db.prepare('SELECT DISTINCT model FROM tasks ORDER BY model').all().map(t=>t.model),members:db.prepare('SELECT DISTINCT u.id,u.name FROM tasks t JOIN users u ON u.id=t.owner_id ORDER BY u.name,u.id').all()}};
}
