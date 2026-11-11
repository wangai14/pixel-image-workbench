const cooldownMs=5*60*1000;
// Wording that points at the request, the result link or a local stop rather than at the channel.
const notService=/(?:链接|下载|已停止等待|服务重启|内容|提示词|敏感|审核|policy|prompt|moderation|safety)/i;
// Wording that points at the channel. Also the only signal for tasks stored before error_kind existed.
const serviceWording=/(?:HTTP\s*(?:401|403|408|429|5\d\d)|invalid api key|unauthorized|quota|rate.?limit|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|socket|certificate|image generation tool encountered an error|没有返回可解析|响应不是 JSON|超时|连接失败|网络异常|额度|鉴权)/i;
const serviceFailure=t=>['failed','uncertain'].includes(t.status)&&(t.error_kind?t.error_kind==='service':!notService.test(t.error||'')&&serviceWording.test(t.error||''));

// Classify a generation failure when it happens, from what the adapter observed
// (HTTP status, network/TLS error code), so routing no longer depends on message text alone.
//   service — the channel itself failed; counts toward cooldown and weighting
//   request — the request, prompt or node setup was rejected; not a health signal
//   result  — the image was produced but its link could not be accepted
//   unknown — nothing conclusive
export function failureKind(error){
  const message=String(error?.message||'');
  if(error?.code==='RESULT_URL_INVALID')return 'result';
  if(notService.test(message))return 'request';
  if(['service','request','result','unknown'].includes(error?.failureKind))return error.failureKind;
  if(serviceWording.test(message))return 'service';
  const status=Number(error?.upstreamStatus)||0;
  if(status)return status>=500||[401,403,408,429].includes(status)?'service':'request';
  if(error?.definitive)return 'request';
  // Node network and TLS errors carry an upper-case code (ECONNREFUSED, EAI_AGAIN, DEPTH_ZERO_SELF_SIGNED_CERT…).
  if(typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{3,}$/.test(error.code)&&error.code!=='ABORT_ERR')return 'service';
  if(error?.name==='TimeoutError')return 'service';
  return 'unknown';
}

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
  for(const node of nodes)history[node.id]=db.prepare(`SELECT status,error,error_kind,finished_at FROM tasks
    WHERE (node_id=? OR (node_id='' AND ?='primary')) AND node_base_url=? AND model=?
    AND (reference_ids!='[]')=? AND started_at IS NOT NULL AND finished_at>=?
    AND status IN ('completed','failed','uncertain') ORDER BY finished_at DESC,rowid DESC LIMIT 20`)
    .all(node.id,node.id,node.base_url,model,hasReferences?1:0,new Date(now-86400000).toISOString());
  return {history,now};
}
