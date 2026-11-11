const cooldownMs=5*60*1000;
const serviceFailure=t=>['failed','uncertain'].includes(t.status)&&!/(?:链接|下载|已停止等待|服务重启|内容|提示词|敏感|审核|policy|prompt|moderation|safety)/i.test(t.error||'')&&/(?:HTTP\s*(?:401|403|429|5\d\d)|invalid api key|unauthorized|quota|rate.?limit|ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|socket|超时|连接失败|网络异常|额度|鉴权)/i.test(t.error||'');

export function routingState(rows=[],now=Date.now()){
  // Unknown/content errors break a consecutive service-failure run; they are
  // not evidence of channel health and do not affect the reliability score.
  const recent=rows.filter(t=>!t.finished_at||Date.parse(t.finished_at)>=now-86400000).slice(0,20);
  let consecutive=0;for(const task of recent){if(!serviceFailure(task))break;consecutive++;}
  const until=consecutive>=3?Date.parse(recent[0].finished_at)+cooldownMs:0;
  const good=recent.filter(t=>t.status==='completed').length,bad=recent.filter(serviceFailure).length;
  return {cooling:until>now,cooldownUntil:until>now?new Date(until).toISOString():'',weight:Math.max(1,Math.round(10*(good+2)/(good+bad+4))),successes:good,serviceFailures:bad};
}

export function nodeHistory(db,config,model,hasReferences,now=Date.now()){
  const nodes=[{id:'primary',base_url:config.base_url},...JSON.parse(config.image_nodes||'[]')];
  const history={};
  for(const node of nodes)history[node.id]=db.prepare(`SELECT status,error,finished_at FROM tasks
    WHERE (node_id=? OR (node_id='' AND ?='primary')) AND node_base_url=? AND model=?
    AND (reference_ids!='[]')=? AND started_at IS NOT NULL AND finished_at>=?
    AND status IN ('completed','failed','uncertain') ORDER BY finished_at DESC,rowid DESC LIMIT 20`)
    .all(node.id,node.id,node.base_url,model,hasReferences?1:0,new Date(now-86400000).toISOString());
  return {history,now};
}
