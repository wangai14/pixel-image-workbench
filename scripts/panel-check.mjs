// Local diagnostic only. Do not send credentials, print JSON, or follow redirects.
import {get,createServer} from 'node:http';
import {pathToFileURL} from 'node:url';

const base='http://127.0.0.1:4187';
function read(path,origin=base){
  return new Promise((resolve,reject)=>{
    let connected=false;
    const req=get(origin+path,{agent:false},res=>{
      if(res.statusCode!==200){
        res.resume();
        resolve({status:res.statusCode});
        return;
      }
      let text='';
      res.setEncoding('utf8');
      res.on('data',chunk=>{
        text+=chunk;
        if(text.length>1024*1024)req.destroy(Object.assign(new Error(),{code:'TOO_LARGE'}));
      });
      res.on('error',reject);
      res.on('end',()=>resolve({status:200,text}));
    });
    req.once('socket',socket=>socket.once('connect',()=>{connected=true;}));
    const timer=setTimeout(()=>req.destroy(Object.assign(new Error(),{code:'ETIMEDOUT'})),5000);
    req.on('close',()=>clearTimeout(timer));
    req.on('error',error=>{
      if(error.code==='ETIMEDOUT')error.code=connected?'HTTP_TIMEOUT':'TCP_TIMEOUT';
      reject(error);
    });
  });
}

// Isolate the operating system's loopback path from the app. No access to its database.
async function localControl(){
  const server=createServer((req,res)=>res.end('local-test'));
  try{
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(0,'127.0.0.1',resolve);
    });
    const result=await read('/','http://127.0.0.1:'+server.address().port);
    return result.text==='local-test'?'OK':'BAD_RESPONSE';
  }catch(e){return e.code||'NETWORK_ERROR';}
  finally{server.close();server.closeAllConnections();}
}

export async function diagnose(request=read,log=console.log,control=localControl){
  let ok=true;
  let timedOut=false;
  for(const path of ['/', '/api/bootstrap']){
    let code;
    try{
      const {status,text}=await request(path);
      if(status!==200)code='HTTP_'+status;
      else if(path==='/')code=text.includes('pf-team.js')?'OK':'NOT_PANEL';
      else {
        const state=JSON.parse(text);
        code=typeof state?.setup==='boolean'&&Object.hasOwn(state,'user')?'OK':'NOT_PANEL';
      }
    }catch(e){
      code=e instanceof SyntaxError?'NOT_JSON':e.code||'NETWORK_ERROR';
    }
    if(code==='TCP_TIMEOUT'||code==='HTTP_TIMEOUT')timedOut=true;
    ok=ok&&code==='OK';
    const help={
      OK:'正常', ECONNREFUSED:'连接被拒绝，请确认 PixelForge Panel 计划任务已启动。',
      ETIMEDOUT:'连接超时，请检查本机回环连接。',ECONNRESET:'连接被中断。',
      TCP_TIMEOUT:'5 秒内未建立本机连接。',
      HTTP_TIMEOUT:'已连接端口，但 5 秒内未收到完整响应。',
      HTTP_400:'请核对面板允许的访问地址。',NOT_JSON:'收到的不是 JSON。',NOT_PANEL:'返回内容不是预期的面板数据。'
    };
    log(path+'  '+code+'  '+(help[code]||'请记录此错误码。'));
  }
  if(timedOut){
    const status=await control();
    log('本机对照  '+status+'  '+(status==='OK'?'独立测试正常，请检查 4187 端口或面板服务。':
      '独立测试也异常，问题不只在面板。请检查本机网络过滤或安全软件日志。'));
  }
  return ok;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log('PixelForge  '+base);
  if(await diagnose())console.log('服务响应正常。若浏览器仍报错，请确认使用的是本机浏览器和 HTTP 地址。');
  else{
    console.log('检测未通过，请反馈上面的状态码。');
    process.exitCode=1;
  }
}
