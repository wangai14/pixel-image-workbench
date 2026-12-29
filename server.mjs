import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile,writeFile,unlink,stat } from 'node:fs/promises';
import { randomUUID,createHash } from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { openStore } from './lib/store.mjs';
import { token,digest,equal,hashPassword,verifyPassword,seal,unseal,checkUpstreamUrl,imageInfo } from './lib/security.mjs';
import {createVideoRoutes} from './lib/video.mjs';
import {workspaceRequest} from './lib/workspace.mjs';
import {createCatalog,parseVariants} from './lib/catalog.mjs';
import { reviewMessages,parseReview,roles as studioRoles } from './lib/studio.mjs';
import { completeText,generateCompatibleImage,optimizeCompatiblePrompt,writeCompatiblePrompt,planCompatiblePrompt,checkCompatibleService,checkCompatibleTextService } from './lib/provider.mjs';
import { configuredImageModels,configuredTextModels,validModelName } from './lib/models.mjs';
import { textConfigured,textServiceConfig,updatedTextSettings } from './lib/text-service.mjs';
import { optimizationContext,optimizationResult } from './lib/prompt-optimizer.mjs';
import { targetPlatform,withTargetPlatformPrompt } from './lib/platforms.mjs';
import { outputLanguage,withOutputLanguagePrompt } from './lib/languages.mjs';
import { writingReferences,MAX_WRITING_BYTES } from './lib/prompt-writer.mjs';
import { normalizePromptPlan,compilePromptPlan } from './lib/prompt-plan.mjs';
import { assertCreativeInputs } from './lib/creative-goals.mjs';
import { submitSuiteTasks } from './lib/suite-tasks.mjs';
import { createResultStorage } from './lib/result-storage.mjs';
import {nodeHistory,failureKind} from './lib/node-routing.mjs';
import {uploadStore,listAssets,nodeReport,planDispatch,comparison} from './lib/operations.mjs';
import {taskHistory} from './lib/task-history.mjs';
import {listPlans,readPlan,savePlan,deletePlan} from './lib/saved-plans.mjs';
import {outputOptions} from './lib/output-options.mjs';
import {resultInfo} from './lib/result-info.mjs';
import { imageNodes,availableImageNodes,allImageModels,imageNodeViews,selectImageNode,updatedImageNodes } from './lib/image-nodes.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
const gzip=promisify(zlib.gzip);
const now=()=>new Date().toISOString();
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const text=(value,max=200)=>typeof value==='string'?value.trim().slice(0,max):'';
const userView=u=>({id:u.id,email:u.email,name:u.name,role:u.role,disabled:!!u.disabled});
async function bytes(req,max=16*1024*1024){const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>max)fail(413,'文件过大，请控制在 12 MB 以内');chunks.push(chunk);}return Buffer.concat(chunks);}
// Page files read once, compressed once, and reloaded when the file on disk changes (e.g. after a rebuild).
const staticFiles=new Map();
async function staticFile(filename){
  const file=path.join(root,'public',filename),info=await stat(file),cached=staticFiles.get(filename);
  if(cached&&cached.mtimeMs===info.mtimeMs&&cached.size===info.size)return cached;
  const raw=await readFile(file),hash=createHash('sha256').update(raw).digest('base64url').slice(0,22);
  const entry={mtimeMs:info.mtimeMs,size:info.size,raw,gzip:await gzip(raw),etag:'"'+hash+'"',etagGzip:'"'+hash+'-gz"'};
  staticFiles.set(filename,entry);return entry;
}
// Unexpected errors go to the error log in full; credentials that may appear in a message are masked.
const logError=(label,error)=>console.error('['+new Date().toISOString()+'] [PixelRoom] '+label+'\n'+String(error?.stack||error).replace(/Bearer\s+[^\s"']+/gi,'Bearer [hidden]').slice(0,4000));
async function body(req,max=128*1024){try{return JSON.parse((await bytes(req,max)).toString('utf8'));}catch(e){if(e.status)throw e;fail(400,'请求内容无效');}}

export function createApplication(options={}){
  const origin=options.origin??process.env.PUBLIC_ORIGIN??'';const secure=options.secure??process.env.COOKIE_SECURE==='1';const setupToken=options.setupToken??process.env.SETUP_TOKEN??'';
  const extraOrigins=options.allowedOrigins??(process.env.ALLOWED_ORIGINS||'').split(',');
  const allowedOrigins=[...new Set([origin,...extraOrigins].filter(value=>value.trim()).map(value=>{
    const url=new URL(value.trim());
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('PUBLIC_ORIGIN 和 ALLOWED_ORIGINS 必须是完整的 HTTP(S) 来源地址，不含路径、查询参数或密码');
    return url.origin;
  }))];
  const store=openStore(options.dataDir||path.resolve(process.env.DATA_DIR||path.join(root,'data')));const {db,key,directory}=store;
  const results=createResultStorage({db,key,directory,request:options.requestMedia,clock:options.resultStorageClock});
  const active=new Map();const concurrency=Math.max(1,Math.min(5,Number(options.concurrency||process.env.GENERATION_CONCURRENCY)||2));let stopped=false;
  const generate=options.generate||generateCompatibleImage;
  const config=()=>db.prepare('SELECT * FROM settings WHERE id=1').get();
  // Bind a catalog preview to the exact saved node address and encrypted credential.
  const nodeConfigVersion=node=>digest(JSON.stringify([node.id,node.base_url,node.api_key,node.protocol||'auto']));
  function nodeActivity(id){
    const match="(node_id=? OR (node_id='' AND ?='primary'))";
    const lastTask=db.prepare("SELECT model,status,created_at,started_at,finished_at FROM tasks WHERE "+match+" AND (started_at IS NOT NULL OR status='completed') AND status IN ('running','completed','failed','uncertain') ORDER BY COALESCE(finished_at,started_at,created_at) DESC,rowid DESC LIMIT 1").get(id,id)||null;
    const lastSuccess=db.prepare("SELECT model,created_at,finished_at FROM tasks WHERE "+match+" AND status='completed' ORDER BY COALESCE(finished_at,created_at) DESC,rowid DESC LIMIT 1").get(id,id)||null;
    return {lastTask,lastSuccess};
  }
  const publicConfig=()=>{const c=config(),nodes=availableImageNodes(c);return {teamName:c.team_name,configured:!!(nodes.length&&c.model),baseUrl:c.base_url,hasKey:!!c.api_key,model:c.model,imageModels:allImageModels(c),imageNodes:imageNodeViews(c),textModel:c.text_model,textTimeout:c.text_timeout||120,textConfigured:textConfigured(c),editEnabled:nodes.some(n=>n.edit_enabled)};};
  const saveText=c=>db.prepare('UPDATE settings SET text_base_url=?,text_model=?,text_timeout=?,text_api_key=?,text_models=? WHERE id=1').run(c.base,c.model,c.timeout,c.secret,c.models);
  async function readVisionImages(selected){
    let bytes=0;
    const assets=selected.map(entry=>{
      const asset=db.prepare('SELECT * FROM assets WHERE id=? AND archived=0').get(entry.id);
      if(!asset)fail(400,'分析图片不可用，请重新上传或选择参考图');
      bytes+=asset.bytes;
      return {asset,entry};
    });
    if(bytes>MAX_WRITING_BYTES)fail(413,'分析图片合计不能超过 24 MB，请压缩图片或减少分析数量');
    const images=[];bytes=0;
    for(const {asset,entry} of assets){
      const data=await results.read(asset);bytes+=data.length;
      if(bytes>MAX_WRITING_BYTES)fail(413,'分析图片合计超过 24 MB，请减少数量或压缩后重试');
      images.push({...imageInfo(data),...entry,data});
    }
    return images;
  }
  async function optimizeText(c,prompt,context={}){
    const service=textServiceConfig(c,key);
    try{return optimizationResult(await (options.optimize?options.optimize(service,prompt,context):optimizeCompatiblePrompt(service,prompt,undefined,context)),prompt);}
    catch(e){let message=String(e.message||'请核对服务配置');if(service.apiKey)message=message.split(service.apiKey).join('[已隐藏]');fail(502,'提示词优化失败：'+message.slice(0,500));}
  }
  function taskView(t,detail=false){const {sent_prompt,owner_hidden,...summary}=t;const resultIds=typeof t.result_ids==='string'?JSON.parse(t.result_ids):t.result_ids;const a=resultIds.length?db.prepare('SELECT * FROM assets WHERE id=?').get(resultIds[0]):null;return {...summary,...(detail===true?{sent_prompt}:{}),reference_ids:typeof t.reference_ids==='string'?JSON.parse(t.reference_ids):t.reference_ids,result_ids:resultIds,...(a?{result_storage:a.storage,...(detail===true?{result_width:a.width,result_height:a.height,result_mime:a.mime}:{}),preview_expires_at:a.preview_expires_at,preview_available:results.view(a).previewAvailable}:{})};}
  const tasks=()=>db.prepare('SELECT t.*,u.name AS owner_name FROM tasks t JOIN users u ON u.id=t.owner_id ORDER BY t.created_at DESC LIMIT 200').all().map(taskView);
  function auditRate(id,max){db.prepare('DELETE FROM rate_limits WHERE expires<=?').run(Date.now());const row=db.prepare('SELECT * FROM rate_limits WHERE id=?').get(id);if(!row){db.prepare('INSERT INTO rate_limits VALUES(?,1,?)').run(id,Date.now()+15*60*1000);return;}if(row.count>=max){const retryAfterSeconds=Math.max(1,Math.ceil((row.expires-Date.now())/1000));throw Object.assign(new Error('已达到面板操作频率限制，请在 '+retryAfterSeconds+' 秒后重试；这不是上游接口鉴权失败。'),{status:429,code:'LOCAL_RATE_LIMIT',retryAfterSeconds});}db.prepare('UPDATE rate_limits SET count=count+1 WHERE id=?').run(id);}
  function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
  function session(req){const raw=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('pixelroom='))?.slice(10);if(!raw)return null;const row=db.prepare('SELECT s.csrf,s.expires,u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=?').get(digest(raw));return row&&row.expires>Date.now()&&!row.disabled&&!row.deleted_at?row:null;}
  function setSession(res,user,secureCookie){const value=token(),csrf=token();db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(digest(value),user.id,csrf,Date.now()+7*86400000);res.setHeader('Set-Cookie','pixelroom='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'+(secureCookie?'; Secure':''));return csrf;}
  async function saveAsset(data,name,owner,kind){if(data.length>20*1024*1024)fail(413,'图片过大');const info=imageInfo(data),id=randomUUID();const file=path.join(directory,'assets',id+'.'+info.ext);await writeFile(file,data,{flag:'wx',mode:0o600});try{db.prepare('INSERT INTO assets(id,name,mime,ext,width,height,bytes,owner_id,kind,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,text(name,160)||'未命名图片',info.mime,info.ext,info.width,info.height,data.length,owner,kind,now());}catch(e){await unlink(file).catch(()=>{});throw e;}return db.prepare('SELECT * FROM assets WHERE id=?').get(id);}
  const upload=uploadStore(db,directory,saveAsset);
  async function run(task,controller){let secret='';try{
    const c=config(),node=imageNodes(c).find(n=>n.id===(task.node_id||'primary'));
    if(!node?.api_key||!node.base_url)throw Object.assign(new Error('任务指定的图片节点未配置，请联系管理员'),{definitive:true});
    secret=unseal(node.api_key,key);
    const refs=[];for(const id of JSON.parse(task.reference_ids)){const asset=db.prepare('SELECT * FROM assets WHERE id=? AND archived=0').get(id);if(!asset)throw Object.assign(new Error('参考素材已被移出素材库，请重新选择'),{definitive:true});const data=await results.read(asset,controller.signal);refs.push({...results.view(asset),...imageInfo(data),data});}
    const requestTask={...task,prompt:withOutputLanguagePrompt(withTargetPlatformPrompt(task.prompt,task.target_platform),task.output_language)};
    db.prepare("UPDATE tasks SET sent_prompt=? WHERE id=? AND status='running'").run(requestTask.prompt,task.id);
    const data=await generate({base_url:node.base_url,apiKey:secret,edit_enabled:node.edit_enabled,protocol:node.protocol||'auto',model:task.model,result_storage:'upstream'},requestTask,refs,controller.signal);
    if(controller.signal.aborted)return;
    const asset=results.save(data,'生成结果 · '+task.prompt.slice(0,30),task.owner_id);
    db.prepare("UPDATE tasks SET status='completed',result_ids=?,finished_at=?,error='' WHERE id=? AND status='running'").run(JSON.stringify([asset.id]),now(),task.id);
  }catch(e){if(!controller.signal.aborted){const state=e.definitive?'failed':'uncertain';let message=String(e.message||'生成失败');if(secret)message=message.split(secret).join('[已隐藏]');if(Number.isInteger(e.upstreamStatus)&&e.upstreamStatus>=100&&e.upstreamStatus<=599&&!/HTTP\s*\d{3}\b/i.test(message))message='上游 HTTP '+e.upstreamStatus+'：'+message;db.prepare('UPDATE tasks SET status=?,error=?,error_kind=?,finished_at=? WHERE id=? AND status=\'running\'').run(state,message.slice(0,700),failureKind(e),now(),task.id);}}
  finally{active.delete(task.id);if(!stopped)pump();}}
  let wake;
  function pump(){
    clearTimeout(wake);
    if(stopped||active.size>=concurrency)return;
    const waiting=db.prepare("SELECT * FROM tasks WHERE status='waiting' ORDER BY created_at,rowid LIMIT 100").all();
    let delay=Infinity;
    const c=config(),historyCache=new Map();
    for(const next of waiting){
      if(active.size>=concurrency)break;
      const {node,wait}=planDispatch(db,c,next,options.randomNodeIndex,historyCache);
      if(wait){delay=Math.min(delay,wait);continue;}
      if(node)Object.assign(next,{node_id:node.id,node_name:node.name,node_base_url:node.base_url});
      const changed=db.prepare("UPDATE tasks SET status='running',started_at=?,node_id=?,node_name=?,node_base_url=? WHERE id=? AND status='waiting'")
        .run(now(),next.node_id,next.node_name,next.node_base_url,next.id);
      if(!changed.changes)continue;
      const controller=new AbortController();active.set(next.id,controller);void run(next,controller);
    }
    if(Number.isFinite(delay))wake=setTimeout(pump,delay).unref();
  }
  const handleVideo=createVideoRoutes({db,key,results,body,send,auditRate,request:options.videoRequest});
  const catalog=createCatalog(db);
  const server=options.server??http.createServer();
  server.on('request',async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try{
      // Match the configured external origin by Host; do not trust client-supplied forwarded headers.
      const matchingOrigins=allowedOrigins.filter(value=>new URL(value).host===req.headers.host);
      if(allowedOrigins.length&&!matchingOrigins.length)fail(400,'访问地址与网站配置不一致');
      const actualOrigin=matchingOrigins.find(value=>value===req.headers.origin)||matchingOrigins[0]||'http://'+req.headers.host;
      const validHost=new URL(actualOrigin).host;if(req.headers.host!==validHost)fail(400,'访问地址与网站配置不一致');
      const secureCookie=secure||actualOrigin.startsWith('https://');
      const url=new URL(req.url,actualOrigin),p=url.pathname,method=req.method;
      if(['POST','PATCH','DELETE'].includes(method)&&req.headers.origin!==actualOrigin)fail(403,'请求来源校验失败，请从网站页面操作');
      const u=session(req);
      if(p==='/api/bootstrap'&&method==='GET'){const setup=!db.prepare('SELECT 1 FROM users LIMIT 1').get();return send(res,200,{setup,user:u?userView(u):null,csrf:u?.csrf||null,...(u?publicConfig():{})});}
      if(p==='/api/auth/setup'&&method==='POST'){
        auditRate('setup:'+req.socket.remoteAddress,10);if(db.prepare('SELECT 1 FROM users LIMIT 1').get())fail(409,'管理员已创建');
        const b=await body(req);const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&['127.0.0.1','localhost','[::1]'].includes(new URL(actualOrigin).hostname);
        if(setupToken?!equal(b.setupToken||'',setupToken):!local)fail(403,'请在服务器本机创建管理员，或填写部署时设置的初始化口令');
        const email=text(b.email,254).toLowerCase(),name=text(b.name,50);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name)fail(400,'请填写姓名和有效邮箱');const hash=await hashPassword(b.password);const id=randomUUID();
        db.exec('BEGIN IMMEDIATE');try{if(db.prepare('SELECT 1 FROM users LIMIT 1').get())fail(409,'管理员已创建');db.prepare('INSERT INTO users(id,email,name,password,role,disabled,created_at) VALUES(?,?,?,?,?,0,?)').run(id,email,name,hash,'admin',now());db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
        const created=db.prepare('SELECT * FROM users WHERE id=?').get(id);return send(res,201,{user:userView(created),csrf:setSession(res,created,secureCookie),...publicConfig()});
      }
      if(p==='/api/auth/login'&&method==='POST'){
        const b=await body(req);const email=text(b.email,254).toLowerCase();auditRate('login-ip:'+req.socket.remoteAddress,40);auditRate('login-email:'+digest(email),12);
        const found=db.prepare("SELECT * FROM users WHERE email=? AND deleted_at=''").get(email);if(!found||found.disabled||!await verifyPassword(b.password,found.password))fail(401,'邮箱或密码不正确');
        const current=db.prepare("SELECT * FROM users WHERE id=? AND deleted_at=''").get(found.id);if(!current||current.disabled||current.password!==found.password)fail(401,'邮箱或密码不正确');
        db.prepare('DELETE FROM rate_limits WHERE id=?').run('login-email:'+digest(email));return send(res,200,{user:userView(current),csrf:setSession(res,current,secureCookie),...publicConfig()});
      }
      if(p.startsWith('/api/')||p.startsWith('/media/')){
        if(!u)fail(401,'请先登录');if(['POST','PATCH','DELETE'].includes(method)&&!equal(req.headers['x-csrf-token']||'',u.csrf))fail(403,'会话校验失败，请刷新页面');
      }
      if(p.startsWith('/api/video/'))return await handleVideo({req,res,p,method,u,url});
      if(p==='/api/catalog'&&method==='GET')return send(res,200,{profiles:catalog.list()});
      if(p==='/api/catalog'&&method==='POST'){
        auditRate('catalog:'+u.id,40);
        return send(res,200,catalog.save(u,await body(req)));
      }
      if(p==='/api/auth/logout'&&method==='POST'){const value=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('pixelroom='))?.slice(10);if(value)db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(value));res.setHeader('Set-Cookie','pixelroom=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+(secureCookie?'; Secure':''));return send(res,200,{ok:true});}
      if(p==='/api/assets'&&method==='GET')return send(res,200,listAssets(db,url.searchParams,results.view));
      if(p==='/api/node-report'&&method==='GET')return send(res,200,{rows:nodeReport(db,config(),Number(url.searchParams.get('days')||7)),active:active.size,waiting:db.prepare("SELECT count(*) n FROM tasks WHERE status='waiting'").get().n});
      if(p==='/api/assets'&&method==='POST'){const data=await bytes(req,12*1024*1024);let name;try{name=decodeURIComponent(req.headers['x-file-name']||'图片');}catch{fail(400,'文件名无效');}const saved=await upload(data,name,u.id);return send(res,saved.reused?200:201,{...saved,asset:results.view(saved.asset)});}
      if(/^\/media\/[\w-]+$/.test(p)&&method==='GET'){const a=db.prepare('SELECT * FROM assets WHERE id=?').get(p.split('/')[2]);if(!a)fail(404,'素材不存在');const data=await results.read(a),info=resultInfo(data);res.setHeader('Content-Type',info.mime);if(info.ext==='svg')res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'; style-src 'unsafe-inline'");if(url.searchParams.has('download'))res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(a.name+'.'+info.ext));res.end(data);return;}
      if(/^\/api\/tasks\/[\w-]+$/.test(p)&&method==='GET'){
        const task=db.prepare('SELECT t.*,u.name AS owner_name FROM tasks t JOIN users u ON u.id=t.owner_id WHERE t.id=?').get(p.split('/')[3]);if(!task)fail(404,'任务不存在');return send(res,200,{task:taskView(task,true)});
      }
      if(p==='/api/prompt-optimize'&&method==='POST'){
        const c=config();if(!textConfigured(c))fail(409,'请由管理员配置提示词优化模型');const b=await body(req);
        if(typeof b.prompt==='string'&&b.prompt.length>8000)fail(400,'提示词过长，请控制在 8000 字以内');
        const prompt=text(b.prompt,8000);if(!prompt)fail(400,'请先输入提示词');
        const context=optimizationContext(b.context,c.model);
        assertCreativeInputs(context);
        if(b.context?.imageModel&&!allImageModels(c).includes(context.imageModel))fail(400,'所选生图模型尚未配置，请刷新模型列表');
        auditRate('optimize:'+u.id,15);
        return send(res,200,{prompt:await optimizeText(c,prompt,context),context,referenceImagesAnalyzed:false});
      }
      if(p==='/api/workspace/assist'&&method==='POST'){
        const c=config();if(!textConfigured(c))fail(409,'请先配置文字模型');
        const action=workspaceRequest(await body(req));
        auditRate('optimize:'+u.id,15);
        const messages=action.messages(await readVisionImages(action.selected));
        const service=textServiceConfig(c,key);
        try{
          const answer=await (options.assist?options.assist(service,messages):completeText(service,messages));
          if(typeof answer!=='string'||!answer.trim()||answer.length>8000)fail(502,'请让模型精简回答至 8000 字以内');
          return send(res,200,action.variantCount?{variants:parseVariants(answer,action.variantCount)}:{answer:answer.trim()});
        }catch(e){
          let message=String(e.message||'文字模型未返回内容');
          if(service.apiKey)message=message.split(service.apiKey).join('[已隐藏]');
          fail(502,'智能助手：'+message.slice(0,500));
        }
      }
      if(p==='/api/studio/review'&&method==='POST'){
        const c=config();if(!textConfigured(c))fail(409,'请先配置支持图片理解的文字模型');
        const b=await body(req),kind=b.kind;
        if(!['dna','layout','style','qc','compare'].includes(kind))fail(400,'请选择分析类型');
        let selected,brief,scope;
        if(kind==='compare'){
          ({selected,brief,scope}=comparison(db,u.id,b.taskIds));
        }else if(kind==='qc'){
          if(typeof b.taskId!=='string')fail(400,'请选择已完成的任务');
          const t=db.prepare("SELECT * FROM tasks WHERE id=? AND status='completed'").get(b.taskId);
          if(!t)fail(404,'没有找到已完成的任务');
          const ids=JSON.parse(t.reference_ids),resultId=JSON.parse(t.result_ids)[0];
          if(!resultId)fail(400,'任务缺少生成结果');
          // Reserve the last slot for the actual output, and keep the target of a batch job.
          selected=ids.map((id,i)=>({id,label:'任务参考图 '+(i+1)}));
          if(ids.length>11)selected=[...selected.slice(0,10),selected.at(-1)];
          scope=ids.length>11?'仅比较前 10 张及最后一张参考图与结果。':ids.length?'比较本次任务的 '+ids.length+' 张参考图与结果。':'本次没有参考图，仅核对提示词。';
          selected.push({id:resultId,label:'生成结果（待质检）'});
          brief={要求:t.sent_prompt||t.prompt,范围:scope};
        }else{
          if(!Array.isArray(b.images)||!b.images.length||b.images.length>12)fail(400,'请选择 1–12 张分析素材');
          selected=b.images.map(entry=>{
            if(!entry||typeof entry.id!=='string'||!['product','detail','layout'].includes(entry.role))fail(400,'请核对图片角色');
            return {id:entry.id,label:entry.role==='layout'&&kind==='style'?'风格参考（非商品）':studioRoles[entry.role][0]};
          });
          if(!b.images.some(e=>['product','detail'].includes(e.role)))fail(400,'请先指定商品实拍或商品细节');
          if((kind!=='dna')!==b.images.some(e=>e.role==='layout'))fail(400,'请核对广告版式参考图');
          scope='分析 '+selected.length+' 张选定素材，图号按本次分析顺序。';
          brief={补充要求:text(b.prompt,8000),已确认的项目要求:text(b.notes,2000),平台:targetPlatform(b.targetPlatform).label,画面语言:outputLanguage(b.outputLanguage)?.label||'遵循原文'};
        }
        auditRate('optimize:'+u.id,15);
        const images=await readVisionImages(selected);
        const service=textServiceConfig(c,key),messages=reviewMessages(kind,images,brief);
        try{
          const raw=await (options.review?options.review(service,messages):completeText(service,messages));
          return send(res,200,{...parseReview(raw,kind),scope,kind,analyzedImageCount:images.length});
        }catch(e){
          let message=String(e.message||'模型未返回分析');
          if(service.apiKey)message=message.split(service.apiKey).join('[已隐藏]');
          fail(502,'视觉分析失败：'+message.slice(0,500));
        }
      }
      if(p==='/api/prompt-write'&&method==='POST'){
        const c=config();if(!textConfigured(c))fail(409,'请由管理员配置支持图片理解的文字模型');const b=await body(req);
        if(b.format!==undefined&&b.format!=='plan')fail(400,'帮写输出格式无效');
        if(b.prompt!==undefined&&typeof b.prompt!=='string')fail(400,'补充需求格式无效');
        if(b.prompt?.length>8000)fail(400,'补充需求过长，请控制在 8000 字以内');
        const prompt=text(b.prompt,8000),context=optimizationContext(b.context,c.model);
        assertCreativeInputs(context);
        if(b.context?.imageModel&&!allImageModels(c).includes(context.imageModel))fail(400,'所选生图模型尚未配置，请刷新模型列表');
        const references=await readVisionImages(writingReferences(b.references,context));
        auditRate('optimize:'+u.id,15);
        const service=textServiceConfig(c,key);let result;
        try{
          if(b.format==='plan'){
            const plan=normalizePromptPlan(await (options.planPrompt?options.planPrompt(service,prompt,references,context):planCompatiblePrompt(service,prompt,references,context)),502);
            result=compilePromptPlan(plan,prompt,context);
          }else result={prompt:optimizationResult(await (options.writePrompt?options.writePrompt(service,prompt,references,context):writeCompatiblePrompt(service,prompt,references,context)),prompt)};
        }
        catch(e){let message=String(e.message||'请核对看图模型配置');if(service.apiKey)message=message.split(service.apiKey).join('[已隐藏]');fail(502,'AI 帮写失败：'+message.slice(0,500));}
        return send(res,200,{...result,context,referenceImagesAnalyzed:true,analyzedImageCount:references.length});
      }
      if(p==='/api/prompt-plan/compile'&&method==='POST'){
        const b=await body(req),context=optimizationContext(b.context,config().model);
        if(b.prompt!==undefined&&typeof b.prompt!=='string')fail(400,'原始需求格式无效');
        const result=compilePromptPlan(b.plan,b.prompt??'',context);
        return send(res,200,{...result,context,usesAI:false});
      }
      if(p==='/api/plans'&&method==='GET')return send(res,200,listPlans(db,url.searchParams));
      if(p==='/api/plans'&&method==='POST'){auditRate('save-plan:'+u.id,40);return send(res,201,savePlan(db,u,await body(req)));}
      if(/^\/api\/plans\/[\w-]+$/.test(p)){
        const id=p.split('/')[3];
        if(method==='GET')return send(res,200,readPlan(db,id,url.searchParams.get('version')));
        if(method==='POST'){auditRate('save-plan:'+u.id,40);return send(res,200,savePlan(db,u,await body(req),id));}
        if(method==='DELETE')return send(res,200,deletePlan(db,u,id));
      }
      if(p==='/api/tasks'&&method==='GET')return send(res,200,{...(url.search?taskHistory(db,url.searchParams,taskView,u.id):{tasks:tasks()}),...publicConfig()});
      if(p==='/api/tasks/history-visibility'&&method==='POST'){
        const b=await body(req);
        if(typeof b.hidden!=='boolean'||!Array.isArray(b.ids)||!b.ids.length||b.ids.length>100||b.ids.some(id=>typeof id!=='string'||!/^[-\w]{1,80}$/.test(id)))fail(400,'请选择本页任务');
        const changed=db.prepare("UPDATE tasks SET owner_hidden=? WHERE owner_id=? AND status IN ('completed','failed','cancelled') AND id IN ("+b.ids.map(()=>'?').join(',')+")").run(Number(b.hidden),u.id,...b.ids).changes;
        return send(res,200,{changed});
      }
      if(p==='/api/tasks/suite'&&method==='POST'){
        const result=submitSuiteTasks(db,config(),u.id,await body(req,384*1024),{auditRate,randomNodeIndex:options.randomNodeIndex});
        send(res,result.alreadySubmitted?200:201,result);pump();return;
      }
      if(p==='/api/tasks'&&method==='POST'){
        const b=await body(req),c=config();if(!availableImageNodes(c).length||!c.model)fail(409,'请让管理员先配置并启用图片节点');const prompt=text(b.prompt,24000);if(!prompt)fail(400,'请输入画面要求');
        const platform=targetPlatform(b.targetPlatform).value;
        const language=outputLanguage(b.outputLanguage)?.value||'';
        const size=text(b.size,30);const dims=size.split('x').map(Number);if(size!=='auto'&&(!/^\d{2,5}x\d{2,5}$/.test(size)||dims.some(n=>n<64||n>8192)||dims[0]*dims[1]>40000000))fail(400,'图片尺寸须在 64–8192 像素内，且总像素不超过 4000 万');
        const resolution=text(b.resolution,10).toUpperCase(),aspectRatio=text(b.aspectRatio,10);
        if(resolution&&!['1K','2K','4K'].includes(resolution))fail(400,'分辨率请选择 1K、2K 或 4K');
        if(aspectRatio&&(!/^\d{1,4}:\d{1,4}$/.test(aspectRatio)||aspectRatio.split(':').some(n=>Number(n)<1)))fail(400,'请选择有效的图片比例');
        // 批量生图的固定产品图不设数量上限；请求体仍受 body 上限约束，且上游接口可能有自己的图片数量限制。
        const ids=Array.isArray(b.referenceIds)?[...new Set(b.referenceIds)]:[];if(ids.some(id=>typeof id!=='string'||!db.prepare('SELECT 1 FROM assets WHERE id=? AND archived=0').get(id)))fail(400,'参考图无效');
        const requestKey=text(b.requestKey,100);if(requestKey.length<16)fail(400,'请求标识无效');const existing=db.prepare('SELECT id FROM tasks WHERE request_key=? AND owner_id=?').get(requestKey,u.id);if(existing)return send(res,200,existing);
        const model=b.model===undefined||b.model===''||b.model==='team-image'?c.model:b.model;
        if(!validModelName(model)||!allImageModels(c).includes(model))fail(400,'所选模型不在已配置的生图模型列表中，请刷新页面或联系管理员');
        const output=outputOptions(b);const node=selectImageNode(c,model,!!ids.length,options.randomNodeIndex,nodeHistory(db,c,model,!!ids.length),output);
        auditRate('generate:'+u.id,40);if(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status IN ('waiting','running')").get().n>=100)fail(429,'队列已满，请等待任务完成');
        const id=randomUUID();db.prepare('INSERT INTO tasks(id,prompt,model,size,reference_ids,status,owner_id,created_at,request_key,node_id,node_name,node_base_url,resolution,aspect_ratio,target_platform,output_language) VALUES(?,?,?,?,?,\'waiting\',?,?,?,?,?,?,?,?,?,?)').run(id,prompt,model,size,JSON.stringify(ids),u.id,now(),requestKey,node.id,node.name,node.base_url,resolution,aspectRatio,platform,language);db.prepare('UPDATE tasks SET output_options=? WHERE id=?').run(JSON.stringify(output),id);send(res,201,{id});pump();return;
      }
      if(/^\/api\/tasks\/[\w-]+\/cancel$/.test(p)&&method==='POST'){const id=p.split('/')[3],t=db.prepare('SELECT * FROM tasks WHERE id=?').get(id);if(!t)fail(404,'任务不存在');if(t.owner_id!==u.id&&u.role!=='admin')fail(403,'只能取消自己的任务');if(t.status==='waiting')db.prepare("UPDATE tasks SET status='cancelled',finished_at=?,error='尚未提交到图片服务，已取消' WHERE id=?").run(now(),id);else if(t.status==='running'){db.prepare("UPDATE tasks SET status='uncertain',finished_at=?,error='已停止等待，上游可能继续处理；再次生成前请先核对上游记录' WHERE id=?").run(now(),id);active.get(id)?.abort();}return send(res,200,{ok:true});}
      if(p==='/api/settings'&&method==='GET'){if(u.role!=='admin')fail(403,'仅管理员可查看接口设置');const c=config();return send(res,200,{...publicConfig(),imageModels:configuredImageModels(c),editEnabled:!!c.edit_enabled,textBaseUrl:c.text_base_url,textTimeout:c.text_timeout,textModels:configuredTextModels(c),hasTextKey:!!c.text_api_key});}
      if(p==='/api/settings/nodes'&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可修改生图节点');
        const b=await body(req);if(active.size||db.prepare("SELECT 1 FROM tasks WHERE status IN ('waiting','running') LIMIT 1").get())fail(409,'请等待生图队列结束后再修改节点');
        const updated=updatedImageNodes(config(),b,key);
        db.prepare('UPDATE settings SET image_nodes=?,image_primary_enabled=? WHERE id=1').run(JSON.stringify(updated.nodes),updated.primaryEnabled);return send(res,200,publicConfig());
      }
      if(/^\/api\/settings\/nodes\/[\w-]+\/check$/.test(p)&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可检测生图节点');
        const c=config(),node=imageNodes(c).find(n=>n.id===p.split('/')[4]);if(!node)fail(404,'节点不存在');
        if(!node.base_url||!node.api_key)fail(409,'请先保存节点地址与密钥');auditRate('node-check:'+u.id+':'+node.id,15);
        const result=await(options.checkService||checkCompatibleService)({base_url:node.base_url,apiKey:unseal(node.api_key,key),protocol:node.protocol||'auto',model:node.image_models.includes(c.model)?c.model:node.image_models[0]});return send(res,200,{...result,checkType:'catalog',nodeId:node.id,configVersion:nodeConfigVersion(node),activity:nodeActivity(node.id)});
      }
      if(/^\/api\/settings\/nodes\/[\w-]+\/models$/.test(p)&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可同步生图模型');
        const b=await body(req),id=p.split('/')[4];
        if(!Array.isArray(b.models)||!b.models.length||b.models.length>100||b.models.some(m=>!validModelName(m)))fail(400,'请选择有效的模型名称，单次最多 100 个');
        db.exec('BEGIN IMMEDIATE');let addedCount=0;
        try{
          if(active.size||db.prepare("SELECT 1 FROM tasks WHERE status IN ('waiting','running') LIMIT 1").get())fail(409,'请等待生图队列结束后再同步模型');
          const c=config(),node=imageNodes(c).find(n=>n.id===id);if(!node)fail(404,'节点不存在，请刷新页面');
          if(!node.base_url||!node.api_key)fail(409,'请先保存节点地址与密钥');
          if(typeof b.configVersion!=='string'||b.configVersion!==nodeConfigVersion(node))fail(409,'节点地址或密钥已变化，请重新读取模型目录');
          let current;
          if(id==='primary'){
            let raw;try{raw=JSON.parse(c.image_models||'[]');}catch{fail(409,'现有模型列表格式异常，请先检查节点设置');}
            if(!Array.isArray(raw)||raw.some(m=>!validModelName(m)))fail(409,'现有模型列表格式异常，请先检查节点设置');
            current=[...new Set([c.model,...raw].filter(validModelName))];
          }else{
            if(!Array.isArray(node.image_models)||node.image_models.some(m=>!validModelName(m)))fail(409,'现有模型列表格式异常，请先检查节点设置');
            current=[...new Set(node.image_models)];
          }
          const merged=[...new Set([...current,...b.models])];if(merged.length>100)fail(400,'合并后超过 100 个模型，请减少选择或精简原列表');
          addedCount=merged.length-current.length;
          if(id==='primary')db.prepare('UPDATE settings SET image_models=? WHERE id=1').run(JSON.stringify(merged));
          else{const nodes=imageNodes(c).slice(1),index=nodes.findIndex(n=>n.id===id);nodes[index]={...nodes[index],image_models:merged};db.prepare('UPDATE settings SET image_nodes=? WHERE id=1').run(JSON.stringify(nodes));}
          db.exec('COMMIT');
        }catch(e){db.exec('ROLLBACK');throw e;}
        return send(res,200,{...publicConfig(),nodeId:id,addedCount});
      }
      if(p==='/api/settings/text'&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可修改文字服务');
        saveText(updatedTextSettings(await body(req),config(),key));return send(res,200,publicConfig());
      }
      if(['/api/settings/text/check','/api/settings/text/models'].includes(p)&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可检测文字服务');
        const c=config();if(!textConfigured(c))fail(409,'请先保存完整的文字接口地址、密钥和模型');
        auditRate('text-check:'+u.id,15);
        if(p.endsWith('/models'))return send(res,200,await(options.checkTextService||checkCompatibleTextService)(textServiceConfig(c,key)));
        const started=Date.now();await optimizeText(c,'白色背景上的陶瓷杯，柔和自然光。请用一句中文优化，控制在 60 字以内。');
        return send(res,200,{ok:true,model:c.text_model,message:'文字接口已成功返回优化提示词',latencyMs:Date.now()-started,checkedAt:now()});
      }
      if(p==='/api/settings/check'&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可检测图片节点');
        const c=config();if(!c.base_url||!c.api_key||!c.model)fail(409,'请先保存完整的节点地址、密钥和图片模型');
        auditRate('node-check:'+u.id+':primary',15);
        const result=await(options.checkService||checkCompatibleService)({...c,apiKey:unseal(c.api_key,key)});
        return send(res,200,{...result,checkType:'catalog',activity:nodeActivity('primary')});
      }
      if(p==='/api/settings'&&method==='POST'){
        if(u.role!=='admin')fail(403,'仅管理员可修改接口设置');
        const b=await body(req);if(active.size||db.prepare("SELECT 1 FROM tasks WHERE status='waiting' LIMIT 1").get())fail(409,'请等待队列结束后再修改接口');
        const c=config(),baseUrl=text(b.baseUrl,500),model=text(b.model,120);
        if(model&&!validModelName(model))fail(400,'模型名只能包含字母、数字、点、冒号、斜线、下划线和短横线');
        if(baseUrl){try{if(checkUpstreamUrl(baseUrl).search)fail(400,'API 基础地址不能包含查询参数，请将密钥填写在密钥栏');}catch(e){fail(400,e.message);}}
        if(b.imageModels!==undefined&&(!Array.isArray(b.imageModels)||b.imageModels.length>100||b.imageModels.some(m=>!validModelName(m))))fail(400,'生图模型列表格式无效，最多可配置 100 个模型');
        const imageModels=b.imageModels===undefined?(baseUrl===c.base_url?c.image_models:'[]'):JSON.stringify([...new Set(b.imageModels)]);
        const secret=typeof b.apiKey==='string'&&b.apiKey.trim()?seal(b.apiKey.trim(),key):c.api_key;
        if(baseUrl!==c.base_url&&c.api_key&&!text(b.apiKey,1000))fail(400,'更换接口地址时需要同时填写对应的新密钥');
        const textSettings=updatedTextSettings(b,c,key);
        db.exec('BEGIN IMMEDIATE');try{
          db.prepare('UPDATE settings SET team_name=?,base_url=?,model=?,api_key=?,edit_enabled=?,image_models=? WHERE id=1').run(text(b.teamName,60)||'我的团队',baseUrl,model,secret,b.editEnabled?1:0,imageModels);
          saveText(textSettings);db.exec('COMMIT');
        }catch(e){db.exec('ROLLBACK');throw e;}
        return send(res,200,publicConfig());
      }
      if(p==='/api/members'&&method==='GET'){if(u.role!=='admin')fail(403,'仅管理员可管理成员');return send(res,200,{members:db.prepare("SELECT * FROM users WHERE deleted_at='' ORDER BY created_at").all().map(userView)});}
      if(p==='/api/members'&&method==='POST'){if(u.role!=='admin')fail(403,'仅管理员可创建成员');const b=await body(req),email=text(b.email,254).toLowerCase(),name=text(b.name,50);if(!name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'请填写姓名和有效邮箱');if(db.prepare('SELECT 1 FROM users WHERE email=?').get(email))fail(409,'邮箱已存在');const hashed=await hashPassword(b.password);db.prepare('INSERT INTO users(id,email,name,password,role,disabled,created_at) VALUES(?,?,?,?,?,0,?)').run(randomUUID(),email,name,hashed,b.role==='admin'?'admin':'member',now());return send(res,201,{ok:true});}
      if(/^\/api\/members\/[\w-]+$/.test(p)&&method==='PATCH'){if(u.role!=='admin')fail(403,'仅管理员可操作');const id=p.split('/')[3];if(id===u.id)fail(400,'不能停用当前账号');const b=await body(req);const result=db.prepare("UPDATE users SET disabled=? WHERE id=? AND deleted_at=''").run(b.disabled?1:0,id);if(!result.changes)fail(404,'成员不存在或已删除');if(b.disabled)db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);return send(res,200,{ok:true});}
      if(/^\/api\/members\/[\w-]+$/.test(p)&&method==='DELETE'){
        if(u.role!=='admin')fail(403,'仅管理员可删除成员');const id=p.split('/')[3];if(id===u.id)fail(400,'不能删除当前登录账号');
        // Keep ownership references so shared assets and in-flight tasks remain valid.
        db.exec('BEGIN IMMEDIATE');try{
          const result=db.prepare("UPDATE users SET deleted_at=?,disabled=1,email=?,password='' WHERE id=? AND deleted_at=''").run(now(),'deleted:'+id,id);
          if(!result.changes)fail(404,'成员不存在或已删除');
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);db.exec('COMMIT');
        }catch(e){db.exec('ROLLBACK');throw e;}
        return send(res,200,{ok:true});
      }
      if(p==='/api/account/password'&&method==='POST'){const b=await body(req);auditRate('password:'+u.id,10);if(!await verifyPassword(b.currentPassword,u.password))fail(400,'当前密码不正确');const hashed=await hashPassword(b.newPassword);db.prepare('UPDATE users SET password=? WHERE id=?').run(hashed,u.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);return send(res,200,{csrf:setSession(res,u,secureCookie)});}
      const files={'/':'pixelforge.html','/preview':'pixelforge.html','/pixelforge.js':'pixelforge.js','/pixelforge.css':'pixelforge.css','/pf-team.js':'pf-team.js','/pf-goals.js':'pf-goals.js','/pf-studio.js':'pf-studio.js','/pf-catalog.js':'pf-catalog.js','/pf-workspace.js':'pf-workspace.js','/pf-video.js':'pf-video.js','/pf-workspace.css':'pf-workspace.css','/pf-team.css':'pf-team.css','/pf-actions.js':'pf-actions.js','/favicon.svg':'favicon.svg'};
      if(method==='GET'&&files[p]){const filename=files[p];
        if(filename==='pixelforge.html')res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; font-src 'self' https://cdnjs.cloudflare.com; img-src 'self' blob: data:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");res.setHeader('Content-Type',filename.endsWith('.js')?'text/javascript; charset=utf-8':filename.endsWith('.css')?'text/css; charset=utf-8':filename.endsWith('.svg')?'image/svg+xml':'text/html; charset=utf-8');
        // Page files are public and identical for everyone: let the browser keep them and revalidate
        // with the ETag on every load (304 when unchanged), and compress what does get sent.
        const entry=await staticFile(filename),compressed=/\bgzip\b/.test(String(req.headers['accept-encoding']||''));
        const etag=compressed?entry.etagGzip:entry.etag;
        res.setHeader('Cache-Control','no-cache');res.setHeader('Vary','Accept-Encoding');res.setHeader('ETag',etag);
        if(String(req.headers['if-none-match']||'').split(',').some(value=>value.trim().replace(/^W\//,'')===etag)){res.writeHead(304);res.end();return;}
        if(compressed)res.setHeader('Content-Encoding','gzip');
        res.end(compressed?entry.gzip:entry.raw);return;}
      fail(404,'页面或接口不存在');
    }catch(e){if(!res.headersSent){const limited=e.code==='LOCAL_RATE_LIMIT';if(limited)res.setHeader('Retry-After',String(e.retryAfterSeconds));send(res,e.status||500,{error:e.status?e.message:'操作失败，请稍后重试',...(limited?{code:e.code,retryAfterSeconds:e.retryAfterSeconds}:{})});}else res.end();if(!e.status)logError(req.method+' '+String(req.url).split('?')[0],e);}
  });
  server.requestTimeout=120000;server.headersTimeout=15000;
  return {server,store,pump,async close(){stopped=true;clearTimeout(wake);for(const c of active.values())c.abort();await new Promise(r=>server.close(r));while(active.size)await new Promise(r=>setTimeout(r,10));results.close();db.close();}};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  // A stray rejection is logged and the panel keeps serving; an uncaught exception leaves the process
  // in an unknown state, so log it and exit non-zero for the scheduler, systemd or Docker to restart.
  process.on('unhandledRejection',reason=>logError('unhandledRejection',reason));
  process.on('uncaughtException',error=>{logError('uncaughtException',error);process.exit(1);});
  // Bind first: openStore performs recovery and must not touch another instance's active jobs.
  const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT)||4187;
  const server=http.createServer();
  function bindError(error){
    if(error.code!=='EADDRINUSE')throw error;
    console.error('地址 '+host+':'+port+' 已有服务监听，未打开数据库或启动第二个实例。');
    process.exitCode=process.argv.includes('--desktop')&&host==='127.0.0.1'&&port===4187?20:1;
  }
  server.once('error',bindError);
  server.listen(port,host,()=>{
    server.off('error',bindError);
    const app=createApplication({server});
    console.log('PixelForge: http://'+host+':'+port);
    app.pump();
    for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{app.close().then(()=>process.exit(0));});
  });
}


