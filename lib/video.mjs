import {randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {checkUpstreamUrl,checkTextUpstreamUrl,seal,unseal,safeRequest,imageInfo,digest} from './security.mjs';
// Relay IDs can include CJK characters, spaces and full-width punctuation.
const validVideoModel=v=>typeof v==='string'&&v.trim()===v&&v.length<=180&&/^[\p{L}\p{N} ._:/()+（）【】@%-]+$/u.test(v);

export const videoProtocols={
  json:'JSON · /videos · 通用或 Muse2API 自动适配',
  form:'表单 · /videos · seconds + size + input_reference',
  size:'表单 · /videos · size + input_reference（时长由节点决定）',
  generations:'JSON · /videos/generations · duration + ratio + images'
};
// Keep existing saved nodes and job history. A relay can list both dialects on one URL.
const museModel=(protocol,model)=>protocol==='json'&&/^muse-video(?:-2\.0)?$/i.test(model);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const str=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const taskId=value=>typeof value==='string'&&/^[a-zA-Z0-9][\w.:-]{0,199}$/.test(value)?value:'';
function baseUrl(raw){
  try{
    const url=checkTextUpstreamUrl(checkUpstreamUrl(str(raw,500)).href);
    if(/\/(models|videos|videos\/generations|images\/generations)\/?$/i.test(url.pathname))throw Error();
    return url.origin+(url.pathname==='/'?'/v1':url.pathname.replace(/\/+$/,''));
  }catch{fail(400,'请填写公网 HTTPS 基础地址（443 端口，如 https://域名/v1），不要填写具体接口路径或查询参数');}
}
function credential(input,old,key){
  const base=baseUrl(input.baseUrl);
  if(input.apiKey!==undefined&&(typeof input.apiKey!=='string'||input.apiKey.length>4096||/[\r\n]/.test(input.apiKey)))fail(400,'密钥格式无效');
  const secret=input.apiKey?.trim();
  if(!secret&&(!old||old.base!==base))fail(400,'新增节点或更换地址时请重新填写视频密钥');
  return {base,secret:secret?seal(secret,key):old.secret};
}
export function videoPayload(protocol,params,images){
  const {model,prompt,ratio,duration,resolution}=params;
  if(museModel(protocol,model)){
    if(images.length>1)fail(400,'Muse2API 暂仅支持单张参考图，不指定尾帧');
    if(!Number.isInteger(duration)||duration<1||duration>30)fail(400,'Muse2API 视频时长请选 1–30 整秒');
    const data={model,prompt,size:ratio,duration,resolution};
    // Muse appends extra to its execution brief. Keep the user's prompt intact.
    if(params.museDirect===true)data.extra='请直接执行生成，过程中无需发送进度文字或交付预告。成功时仅返回本次生成的完整视频附件，失败时说明原因。';
    if(images.length)data.images=images.map(img=>({url:'data:'+img.mime+';base64,'+img.data.toString('base64')}));
    return {type:'application/json',body:Buffer.from(JSON.stringify(data))};
  }
  if(protocol==='json'||protocol==='generations'){
    const data={model,prompt,ratio,duration,resolution};
    if(images.length)data.images=images.map(({mime,data})=>'data:'+mime+';base64,'+data.toString('base64'));
    if(images.length===2)data.function_mode='first_last_frames';
    return {type:'application/json',body:Buffer.from(JSON.stringify(data))};
  }
  const boundary='pf-'+randomUUID();
  const dims={'480p':[854,480],'720p':[1280,720],'1080p':[1920,1080]}[resolution];
  if(ratio==='9:16')dims.reverse();
  if(ratio==='1:1')dims[0]=dims[1];
  const parts=[];
  for(const [name,value] of Object.entries({model,prompt,size:dims.join('x'),...(protocol==='form'?{seconds:duration}:{})})){
    parts.push(Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+value+'\r\n'));
  }
  if(images.length){
    const {ext,mime,data}=images[0];
    parts.push(Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="input_reference"; filename="first.'+ext+'"\r\nContent-Type: '+mime+'\r\n\r\n'),data,Buffer.from('\r\n'));
  }
  parts.push(Buffer.from('--'+boundary+'--\r\n'));
  return {type:'multipart/form-data; boundary='+boundary,body:Buffer.concat(parts)};
}

// Only return known categories. Upstream errors may contain account details or prompt echoes.
function failureMessage(value,payload){
  const details=[value?.error,value?.last_error,value?.message,payload?.error,payload?.last_error]
    .map(v=>typeof v==='string'?v:v?.message).filter(v=>typeof v==='string').join(' ');
  const reasons=[];
  if(/未出现媒体附件|未收到视频附件|no media attachment/i.test(details)){
    reasons.push('上游等待视频附件超时，未收到成片。');
    if(/正在生成|生成好了.{0,20}发你/.test(details))
      reasons.push('上游可能把进度回复误判为完成，请先在上游媒体库核对成片，避免重复付费。');
  }
  if(/暂无未冷却的可用视频账号|无可用视频账号|no available video accounts/i.test(details))
    reasons.push('上游暂无可用视频账号，请在节点后台检查账号冷却、额度和视频权限，恢复后再生成。');
  return reasons.join('')||'上游任务失败或已取消，请查看节点记录。';
}

function parseResult(payload,priorId='',museBase=''){
  const value=(Array.isArray(payload?.data)?payload.data[0]:payload?.data)||payload;
  const upstream=taskId(value?.task_id||value?.video_id||value?.id||payload?.task_id||payload?.id)||priorId;
  const state=String(value?.status||payload?.status||value?.state||'').toLowerCase();
  if(['failed','error','cancelled','canceled','expired','rejected'].includes(state))return {status:'failed',upstream,error:failureMessage(value,payload)};
  const url=value?.video_url||value?.url||value?.result?.url||value?.result?.video_url||value?.output?.url||value?.content?.video_url||value?.videos?.[0]?.url||value?.video?.url;
  let link='';
  if(typeof url==='string'&&url){
    try{
      const relative=museBase&&url.startsWith('/v1/media/');
      const target=checkUpstreamUrl(relative?new URL(url,museBase).href:url);
      if(relative&&(target.origin!==new URL(museBase).origin||!target.pathname.startsWith('/v1/media/')))throw Error();
      link=target.href;
    }catch{if(!upstream)throw Error('无可用的视频地址');}
  }
  if(['pending','queued','running','processing','in_progress'].includes(state))link='';
  if(!upstream&&!link)throw Error('缺少任务编号或视频地址');
  const done=!!link||['succeeded','success','done','completed','finished'].includes(state);
  if(museBase&&done&&!link)return {upstream,status:'uncertain',error:'上游标记完成，但没有可用的视频附件。请查询原任务，勿重复提交。'};
  const percent=Number.parseInt(value?.progress??payload?.progress,10);
  return {upstream,link,status:done?'completed':'running',progress:done?100:Math.max(0,Math.min(99,percent||0))};
}

export function createVideoRoutes({db,key,results,body,send,auditRate,request=safeRequest}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_nodes(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,base TEXT NOT NULL,secret TEXT NOT NULL,
      protocol TEXT NOT NULL,models TEXT NOT NULL,enabled INTEGER NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS video_jobs(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL,node TEXT NOT NULL,request_key TEXT UNIQUE NOT NULL,
      params TEXT NOT NULL,status TEXT NOT NULL,upstream TEXT DEFAULT '',link TEXT DEFAULT '',
      progress INTEGER DEFAULT 0,error TEXT DEFAULT '',created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS video_owner ON video_jobs(owner,created);
    UPDATE video_jobs SET status='uncertain',error='服务重启，提交结果待核对，请勿重复付费' WHERE status='submitting';
  `);
  const nodeById=id=>db.prepare('SELECT * FROM video_nodes WHERE id=?').get(str(id,80));
  const getJob=(id,owner)=>db.prepare('SELECT * FROM video_jobs WHERE id=? AND owner=?').get(id,owner);
  const nodeView=({secret,models,...rest})=>{
    const ids=JSON.parse(models);
    const museModels=ids.filter(id=>museModel(rest.protocol,id));
    return {...rest,enabled:!!rest.enabled,models:ids,museModels,supportsMuseDirect:museModels.length>0};
  };
  const jobView=({id,node,status,upstream,progress,error,created,params})=>({id,node,status,upstream,progress,error,created,...JSON.parse(params)});
  const headers=node=>({Authorization:'Bearer '+unseal(node.secret,key),Accept:'application/json'});
  const active=new Set();
  async function api(node,path,payload,token){
    const options={method:payload?'POST':'GET',headers:headers(node),maxBytes:2*1024*1024,timeout:payload?120000:25000};
    if(payload){
      options.body=payload.body;options.headers['Content-Type']=payload.type;options.headers['Idempotency-Key']=token;
    }
    let response;
    try{response=await request(node.base+path,{...options,signal:AbortSignal.timeout(options.timeout),noRedirect:true});}
    catch{fail(502,'视频节点请求超时或连接异常，请核对地址');}
    if(response.status<200||response.status>=300){
      const code=response.status;
      const hint=({400:'请核对模型、协议和参数',401:'请核对密钥',403:'请检查账号与模型权限',404:'请核对 API 路径或任务 ID',422:'请检查帧、尺寸和时长',429:'请求频繁或额度不足'})[code]||'请核对上游记录';
      throw Object.assign(new Error('视频接口 HTTP '+code+'，'+hint),{status:502,rejected:[400,401,403,404,405,413,415,422,429].includes(code)});
    }
    try{return JSON.parse(response.body.toString('utf8'));}catch{fail(502,'视频接口未返回有效 JSON');}
  }
  function update(id,result){
    db.prepare('UPDATE video_jobs SET status=?,upstream=?,link=?,progress=?,error=? WHERE id=?')
      .run(result.status,result.upstream||'',result.link?seal(result.link,key):'',result.progress||0,result.error||'',id);
  }

  async function content(job,node,req,res,download){
    if(job.status!=='completed')fail(409,'视频尚未生成完成');
    const direct=job.link?unseal(job.link,key):'';
    const url=direct||node.base+'/videos/'+encodeURIComponent(job.upstream)+'/content';
    const range=req.headers.range;
    if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))fail(416,'视频分段范围无效');
    // Only the configured content endpoint gets the key, never a returned media link.
    const auth=direct?{}:{Authorization:headers(node).Authorization};
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    let file;
    try{
      file=await request(url,{method:'GET',stream:true,headers:{...auth,...(range?{Range:range}:{})},signal:controller.signal,timeout:60000});
    }catch{fail(502,'读取视频失败，请刷新任务或到上游查看');}
    const type=file.headers?.['content-type']?.split(';')[0]?.trim().toLowerCase();
    if(![200,206].includes(file.status)||!['video/mp4','video/webm','video/quicktime','application/octet-stream'].includes(type)){
      file.stream?.destroy();fail(502,'视频尚不可用或地址已过期，请重新查询任务');
    }
    const ext=type==='video/webm'?'webm':type==='video/quicktime'?'mov':'mp4';
    res.setHeader('Content-Type',type==='application/octet-stream'?'video/mp4':type);
    res.setHeader('Content-Disposition',(download?'attachment':'inline')+'; filename="video-'+job.id+'.'+ext+'"');
    res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'");
    for(const name of ['content-length','content-range','accept-ranges']){
      const v=file.headers?.[name];if(v&&/^[0-9*/ bytes-]+$/.test(v))res.setHeader(name,v);
    }
    res.writeHead(file.status);
    if(file.stream)await pipeline(file.stream,res);else res.end(file.body);
  }

  return async function handle({req,res,p,method,u,url}){
    const admin=u.role==='admin',owner=u.id;
    if(method==='GET'&&p==='/api/video/nodes'){
      const nodes=db.prepare('SELECT * FROM video_nodes ORDER BY rowid').all().filter(n=>admin||n.enabled).map(nodeView);
      return send(res,200,{nodes,protocols:videoProtocols});
    }
    if(method==='POST'&&['/api/video/nodes','/api/video/catalog'].includes(p)){
      if(!admin)fail(403,'仅管理员可管理视频节点');
      const b=await body(req),old=b?.id?nodeById(b.id):null;
      if(!b||b.id&&!old)fail(400,'视频节点不存在');
      const {base,secret}=credential(b,old,key);
      if(p.endsWith('/catalog')){
        auditRate('video-catalog:'+owner,15);
        const data=await api({base,secret},'/models');
        const rows=Array.isArray(data)?data:data?.data||data?.models;
        if(!Array.isArray(rows))fail(502,'模型目录格式无效，请手动填写模型');
        const all=[...new Set(rows.map(r=>typeof r==='string'?r:r?.id).filter(validVideoModel))];
        const likely=all.filter(id=>/video|sora|kling|veo|seedance|wan[.\d-]|hailuo|pixverse|vidu|dreamina|grok.*imagine|happyhorse|视频|可灵|海螺|^(?:zl-|T渠道-).*sd2/i.test(id));
        return send(res,200,{count:all.length,models:likely.slice(0,100)});
      }
      const name=str(b.name,60),protocol=b.protocol;
      if(!name||typeof protocol!=='string'||!Object.hasOwn(videoProtocols,protocol))fail(400,'请填写节点名称并选择视频协议');
      if(!Array.isArray(b.models)||b.models.length>100||!b.models.length||!b.models.every(validVideoModel))fail(400,'请填写 1–100 个有效视频模型 ID');
      if(old&&old.revision!==b.revision)fail(409,'节点已修改，请刷新后操作');
      if(old&&(old.base!==base||old.protocol!==protocol)&&db.prepare('SELECT 1 FROM video_jobs WHERE node=? LIMIT 1').get(old.id))fail(409,'该节点已有视频记录，更换地址或协议请新增节点，保留原节点用于取回视频');
      if(!old&&db.prepare('SELECT count(*) n FROM video_nodes').get().n>=30)fail(409,'视频节点数已达到 30 个');
      const id=old?.id||randomUUID(),models=JSON.stringify([...new Set(b.models)]);
      db.prepare('INSERT OR REPLACE INTO video_nodes(id,name,base,secret,protocol,models,enabled,revision) VALUES(?,?,?,?,?,?,?,?)')
        .run(id,name,base,secret,protocol,models,b.enabled===false?0:1,(old?.revision||0)+1);
      return send(res,200,{node:nodeView(nodeById(id))});
    }
    if(method==='GET'&&p==='/api/video/jobs'){
      const page=Math.max(1,Math.min(Number.parseInt(url.searchParams.get('page'),10)||1,100000));
      const jobs=db.prepare('SELECT * FROM video_jobs WHERE owner=? ORDER BY created DESC,rowid DESC LIMIT 21 OFFSET ?').all(owner,(page-1)*20);
      return send(res,200,{jobs:jobs.slice(0,20).map(jobView),more:jobs.length>20,page});
    }
    const match=p.match(/^\/api\/video\/jobs\/([\w-]+)\/(refresh|content)$/);
    if(match){
      const job=getJob(match[1],owner);
      if(!job)fail(404,'视频任务不存在');
      const node=nodeById(job.node);
      if(method==='GET'&&match[2]==='content')return content(job,node,req,res,url.searchParams.has('download'));
      if(method==='POST'&&match[2]==='refresh'){
        if(!job.upstream||!['running','completed','failed','uncertain'].includes(job.status)||active.has(job.id))return send(res,200,{job:jobView(job)});
        auditRate('video-query:'+owner,120);
        active.add(job.id);
        try{
          const raw=await api(node,'/videos/'+encodeURIComponent(job.upstream));
          let result;
          const isMuse=museModel(node.protocol,JSON.parse(job.params).model);
          try{result=parseResult(raw,job.upstream,isMuse?node.base:'');}catch{fail(502,'查询结果无效，原任务已保留');}
          if(result.upstream!==job.upstream)fail(502,'视频任务 ID 不匹配，请核对节点');
          if(job.status!=='completed'||result.status==='completed'&&result.link)update(job.id,result);
          return send(res,200,{job:jobView(getJob(job.id,owner))});
        }finally{active.delete(job.id);}
      }
    }

    if(method==='POST'&&p==='/api/video/jobs'){
      const b=await body(req);
      if(typeof b?.requestKey!=='string'||!/^[-\w]{12,100}$/.test(b.requestKey))fail(400,'缺少有效的提交标识');
      const token=digest('video:'+owner+':'+b.requestKey);
      const find=()=>db.prepare('SELECT * FROM video_jobs WHERE request_key=? AND owner=?').get(token,owner);
      const existing=find();if(existing)return send(res,200,{job:jobView(existing)});
      const node=nodeById(b.node);
      if(!node?.enabled||node.revision!==b.revision)fail(409,'视频节点已变更或已停用，请刷新配置');
      const prompt=str(b.prompt,8000),{model,ratio,resolution,duration,referenceIds=[]}=b;
      if(!prompt||!JSON.parse(node.models).includes(model))fail(400,'请填写 8000 字内的视频提示词并选择节点支持的模型');
      if(!['9:16','16:9','1:1'].includes(ratio)||!['480p','720p','1080p'].includes(resolution))fail(400,'视频画幅或分辨率无效');
      if(node.protocol!=='size'&&(!Number.isInteger(duration)||duration<1||duration>60))fail(400,'视频时长需为 1–60 整秒');
      const isMuse=museModel(node.protocol,model);
      if(isMuse&&duration>30)fail(400,'Muse2API 视频时长请选 1–30 整秒');
      if(isMuse&&referenceIds?.length>1)fail(400,'Muse2API 暂仅支持单张参考图，不指定尾帧');
      if(!Array.isArray(referenceIds)||referenceIds.length>(node.protocol==='json'?2:1)||referenceIds.some(id=>typeof id!=='string'))fail(400,'请按协议选择首帧或首尾帧');
      if(b.confirmed!==true)fail(400,'请确认提交视频任务');
      auditRate('video-submit:'+owner,20);
      const images=[];
      for(const id of referenceIds){
        const asset=db.prepare('SELECT * FROM assets WHERE id=? AND archived=0').get(id);
        if(!asset)fail(400,'参考帧不存在，请重新上传');
        const data=await results.read(asset);if(data.length>9*1024*1024)fail(413,'每张参考帧最多 9 MB');
        images.push({...imageInfo(data),data});
      }
      const params={model,prompt,ratio,resolution,duration:node.protocol==='size'?null:duration,referenceIds,nodeName:node.name};
      if(isMuse&&b.museDirect===true)params.museDirect=true;
      const payload=videoPayload(node.protocol,params,images);
      if(nodeById(node.id)?.revision!==node.revision)fail(409,'视频节点配置已改变，请重新核对');
      const id=randomUUID();
      const inserted=db.prepare("INSERT OR IGNORE INTO video_jobs(id,owner,node,request_key,params,status,created) VALUES(?,?,?,?,?,'submitting',?)")
        .run(id,owner,node.id,token,JSON.stringify(params),new Date().toISOString());
      if(!inserted.changes)return send(res,200,{job:jobView(find())});
      try{
        const path=node.protocol==='generations'?'/videos/generations':'/videos';
        const result=parseResult(await api(node,path,payload,token),'',isMuse?node.base:'');
        update(id,result);
      }catch(e){
        update(id,{status:e.rejected?'failed':'uncertain',error:e.rejected?e.message:'提交结果待确认，请先核对上游账单和任务，勿重复提交。'+(e.status===502?e.message:'')});
      }
      return send(res,201,{job:jobView(find())});
    }
    fail(404,'视频接口不存在');
  };
}
