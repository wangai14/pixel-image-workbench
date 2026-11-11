import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { checkUpstreamUrl,publicAddress,safeRequest,imageInfo,seal,unseal } from './security.mjs';
import {resultInfo} from './result-info.mjs';

export function resultUrl(value,base){
  const invalid=()=>Object.assign(new Error('生图接口已返回结果，但图片链接未通过校验。请将生图服务的图片外部地址设为有效的 HTTPS 地址（无用户名、密码或片段），并到该服务核对已有图片，避免重复生成。'),{code:'RESULT_URL_INVALID'});
  try{
    if(typeof value!=='string'||!value.trim())throw invalid();
    const url=new URL(value,base);
    // Reverse proxies can make the upstream advertise its own image URLs as
    // HTTP. Upgrade only the exact configured HTTPS host and default HTTP port;
    // never send an HTTP request, rewrite other hosts, or forward API credentials.
    if(url.protocol==='http:'&&base){
      const configured=checkUpstreamUrl(base);
      if(url.hostname===configured.hostname&&!url.port)url.protocol='https:';
    }
    checkUpstreamUrl(url.href);
    const host=url.hostname.replace(/^\[|\]$/g,'');
    if(url.href.length>8192||host==='localhost'||isIP(host)&&!publicAddress(host))throw invalid();
    return url.href;
  }catch{throw invalid();}
}

// No persistent image cache: URLs are encrypted metadata; inline-only results
// have a bounded, short-lived preview. Legacy and uploaded assets stay intact.
export function createResultStorage({db,key,directory,request=safeRequest,clock=Date.now,maxBytes=128*1024*1024,ttlMs=30*60*1000}){
  const previews=new Map();let memoryBytes=0;
  function remove(id){const entry=previews.get(id);if(entry){memoryBytes-=entry.data.length;previews.delete(id);}}
  function prune(){for(const [id,item] of previews)if(item.expires<=clock())remove(id);}
  const timer=setInterval(prune,30000);timer.unref();
  const view=asset=>{const {source_url,...rest}=asset;return {...rest,previewAvailable:asset.storage!=='transient'||!!previews.get(asset.id)&&previews.get(asset.id).expires>clock()};};
  function save(result,name,owner){
    const id=randomUUID(),remote=!Buffer.isBuffer(result)&&typeof result?.url==='string';
    let source='',info={mime:'',ext:'',width:0,height:0},bytes=0,expires=0;
    if(remote)source=seal(resultUrl(result.url),key);
    else{
      if(!Buffer.isBuffer(result)||result.length>20*1024*1024)throw new Error('上游图片内容无效或超过 20 MB，请到生图服务核对结果');
      info=resultInfo(result);bytes=result.length;expires=clock()+ttlMs;prune();
      if(bytes>maxBytes)throw new Error('图片超过内存预览容量，请到生图服务查看结果');
      while(memoryBytes+bytes>maxBytes&&previews.size)remove(previews.keys().next().value);
    }
    db.prepare('INSERT INTO assets(id,name,mime,ext,width,height,bytes,owner_id,kind,created_at,storage,source_url,preview_expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,name,info.mime,info.ext,info.width,info.height,bytes,owner,'result',new Date(clock()).toISOString(),remote?'upstream':'transient',source,expires);
    if(!remote){previews.set(id,{data:result,expires});memoryBytes+=bytes;}
    return db.prepare('SELECT * FROM assets WHERE id=?').get(id);
  }
  async function read(asset,signal){
    if(!asset.storage||asset.storage==='local')return readFile(path.join(directory,'assets',asset.id+'.'+asset.ext));
    if(asset.storage==='transient'){
      prune();const item=previews.get(asset.id);
      if(!item)throw Object.assign(new Error('临时预览已到期或服务已重启；本面板未保存图片副本，请到生图服务查看或重新下载已有结果。'),{status:410,definitive:true});
      return item.data;
    }
    try{
      const url=resultUrl(unseal(asset.source_url,key));
      const timeout=AbortSignal.timeout(30000);
      const response=await request(url,{signal:signal?AbortSignal.any([signal,timeout]):timeout,timeout:30000,maxBytes:20*1024*1024});
      if(response.status<200||response.status>=300)throw new Error('remote status');
      if(response.body.length>20*1024*1024)throw new Error('remote size');
      const info=resultInfo(response.body);
      if(!asset.width)db.prepare('UPDATE assets SET mime=?,ext=?,width=?,height=?,bytes=? WHERE id=?').run(info.mime,info.ext,info.width,info.height,response.body.length,asset.id);
      return response.body;
    }catch{
      throw Object.assign(new Error('上游原图暂时不可读取，可能链接已过期、被清理或网络异常；本面板未保留副本，请到生图服务核对，不要重复生成。'),{status:502,definitive:true});
    }
  }
  return {save,read,view,close(){clearInterval(timer);previews.clear();memoryBytes=0;}};
}
