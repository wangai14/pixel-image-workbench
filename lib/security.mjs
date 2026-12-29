import { randomBytes, scrypt, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import https from 'node:https';
import http from 'node:http';

const derive = promisify(scrypt);
export const token = () => randomBytes(32).toString('hex');
export const digest = value => createHash('sha256').update(String(value)).digest('hex');
export function equal(a, b) { const x=Buffer.from(String(a)), y=Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x,y); }
export function checkPassword(value) { if (typeof value !== 'string' || value.length < 10 || value.length > 128) throw Object.assign(new Error('密码需要 10–128 个字符'), {status:400}); }
export async function hashPassword(value) { checkPassword(value); const salt=token(); const hash=await derive(value,salt,64,{N:32768,maxmem:64*1024*1024}); return salt+':'+hash.toString('hex'); }
export async function verifyPassword(value, encoded) { if(typeof value!=='string'||value.length>128)return false; const [salt,expected]=encoded.split(':'); return equal((await derive(value,salt,64,{N:32768,maxmem:64*1024*1024})).toString('hex'),expected); }
export function seal(value,key) { const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',key,iv); const data=Buffer.concat([c.update(value,'utf8'),c.final()]); return [iv,c.getAuthTag(),data].map(x=>x.toString('base64')).join('.'); }
export function unseal(value,key) { if(!value)return ''; const [iv,tag,data]=value.split('.').map(x=>Buffer.from(x,'base64')); const c=createDecipheriv('aes-256-gcm',key,iv);c.setAuthTag(tag);return Buffer.concat([c.update(data),c.final()]).toString('utf8'); }
export function publicAddress(address) {
  if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&[0,168].includes(b)||a===100&&b>=64&&b<=127||a===198&&[18,19].includes(b));}
  // Only global IPv6 unicast; reject embedded IPv4 and documentation ranges too.
  return isIP(address)===6 && /^[23][0-9a-f]{3}:/i.test(address) && !/^(2001:(db8|0*):|2002:)/i.test(address) && !address.includes('.');
}
export function checkUpstreamUrl(value) { let url;try{url=new URL(value);}catch{throw new Error('接口地址不是有效的网址');}if(url.protocol!=='https:'||url.username||url.password||url.hash)throw new Error('接口必须使用不含用户名、密码或片段的 HTTPS 地址');if(url.port && url.port!=='443')throw new Error('当前版本仅连接 HTTPS 443 端口');return url; }
export function checkTextUpstreamUrl(value) {
  let url;try{url=new URL(value);}catch{throw new Error('文字接口地址不是有效的网址');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash||url.search)throw new Error('文字接口需填写 HTTP(S) 基础地址，不含用户名、密码、查询参数或片段');
  const hostname=url.hostname.replace(/^\[|\]$/g,'');
  if(hostname==='localhost'||isIP(hostname)&&!publicAddress(hostname))throw new Error('不能连接本机或私有网络地址');
  return url;
}
export async function safeRequest(value, options={}, redirects=0) {
  return requestPublic(value,options,redirects,false);
}
export async function safeTextRequest(value,options={}) {
  return requestPublic(value,options,0,true);
}
// CPA may expose Gemini on a public HTTP port. Keep DNS pinning and private-address
// rejection; this does not grant access to local services or follow redirects.
export const checkGeminiUpstreamUrl=value=>checkTextUpstreamUrl(value);
export async function safeGeminiRequest(value,options={}) {
  return requestPublic(value,options,0,true);
}
async function requestPublic(value,options,redirects,textService) {
  const url=(textService?checkTextUpstreamUrl:checkUpstreamUrl)(value);const hostname=url.hostname.replace(/^\[|\]$/g,'');const records=isIP(hostname)?[{address:hostname,family:isIP(hostname)}]:await lookup(hostname,{all:true});
  if(!records.length||records.some(x=>!publicAddress(x.address)))throw new Error('不能连接本机或私有网络地址');
  const chosen=records[0]; const response=await new Promise((resolve,reject)=>{
    const req=(url.protocol==='http:'?http:https).request(url,{method:options.method||'GET',headers:options.headers||{},signal:options.signal,lookup:(_host,opts,cb)=>opts.all?cb(null,[chosen]):cb(null,chosen.address,chosen.family)},res=>{
      if(options.stream){
        const response={status:res.statusCode,headers:res.headers,stream:res};
        if([301,302,303,307,308].includes(res.statusCode))res.resume();
        resolve(response);return;
      }
      let length=0;const parts=[];res.on('data',part=>{length+=part.length;if(length>(options.maxBytes||24*1024*1024)){req.destroy(new Error('接口返回内容过大'));return;}parts.push(part);});res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));res.on('error',reject);
    });req.setTimeout(options.timeout||180000,()=>req.destroy(new Error('接口等待超时，服务端可能已生成，请先核对结果')));req.on('error',reject);if(options.body)req.write(options.body);req.end();
  });
  if([301,302,303,307,308].includes(response.status)){if(options.noRedirect||textService||options.method&&options.method!=='GET')throw new Error('接口发生重定向，请填写最终 API 地址');if(redirects>=3)throw new Error('图片重定向过多');return safeRequest(new URL(response.headers.location,url).href,{...options,headers:{}},redirects+1);}
  return response;
}

export function imageInfo(data) {
  let width=0,height=0,mime='',ext='';
  if(data.length>=24&&data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){mime='image/png';ext='png';width=data.readUInt32BE(16);height=data.readUInt32BE(20);}
  else if(data.length>12&&data[0]===255&&data[1]===216){mime='image/jpeg';ext='jpg';let p=2;while(p+8<data.length){if(data[p++]!==255)continue;const type=data[p++];if(type===0xd8||type===0xd9||type>=0xd0&&type<=0xd7)continue;if(p+2>data.length)break;const n=data.readUInt16BE(p);if(n<2||p+n>data.length)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(type)){height=data.readUInt16BE(p+3);width=data.readUInt16BE(p+5);break;}p+=n;}}
  else if(data.length>=30&&data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP'){mime='image/webp';ext='webp';const type=data.toString('ascii',12,16);if(type==='VP8X'){width=1+data.readUIntLE(24,3);height=1+data.readUIntLE(27,3);}else if(type==='VP8 '){width=data.readUInt16LE(26)&0x3fff;height=data.readUInt16LE(28)&0x3fff;}else if(type==='VP8L'){const bits=data.readUInt32LE(21);width=(bits&0x3fff)+1;height=((bits>>>14)&0x3fff)+1;}}
  if(!mime||!width||!height||width>8192||height>8192||width*height>40_000_000)throw Object.assign(new Error('请选择 PNG、JPEG 或 WebP 图片，最长边不超过 8192 像素'),{status:400});
  return {mime,ext,width,height};
}
