import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApplication } from '../server.mjs';

test('HTTPS tunnel login and local login both work with exact origin checks and secure public cookies',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pixelforge-origin-'));
  const publicOrigin='https://workbench.example.test',localOrigin='http://localhost:4187';
  const app=createApplication({dataDir:directory,origin:publicOrigin,allowedOrigins:[localOrigin],secure:false});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const port=app.server.address().port;
  function request(route,{origin=publicOrigin,host=new URL(origin).host,method='GET',body,headers={}}={}){
    return new Promise((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{Host:host,Origin:origin,'Content-Type':'application/json',...headers}},res=>{
        const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,data:JSON.parse(Buffer.concat(chunks).toString())}));res.on('error',reject);
      });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
    });
  }
  const credentials={email:'origin-test@example.test',password:'test-origin-password'};
  try{
    const setup=await request('/api/auth/setup',{origin:localOrigin,method:'POST',body:{...credentials,name:'Origin Test'}});
    assert.equal(setup.status,201,'local setup must stay available alongside the public tunnel');
    assert.doesNotMatch(setup.headers['set-cookie'][0],/; Secure/);
    const login=await request('/api/auth/login',{method:'POST',body:credentials});assert.equal(login.status,200);
    const cookie=login.headers['set-cookie'][0];assert.match(cookie,/; Secure/);assert.match(cookie,/; HttpOnly/);assert.match(cookie,/; SameSite=Strict/);
    const auth={Cookie:cookie.split(';')[0],'X-CSRF-Token':login.data.csrf};
    assert.equal((await request('/api/bootstrap',{headers:auth})).data.user.email,credentials.email);
    assert.equal((await request('/api/settings',{headers:auth})).status,200);
    assert.equal((await request('/api/settings',{method:'POST',body:{},headers:{...auth,'X-CSRF-Token':'wrong'}})).status,403);
    assert.equal((await request('/api/auth/login',{method:'POST',origin:'https://evil.example.test',host:new URL(publicOrigin).host,body:credentials})).status,403);
    assert.equal((await request('/api/auth/login',{method:'POST',origin:'http://workbench.example.test',body:credentials})).status,403);
    assert.equal((await request('/api/auth/login',{method:'POST',origin:publicOrigin,host:'localhost:4187',body:credentials})).status,403);
    assert.equal((await request('/api/bootstrap',{host:'evil.example.test',headers:{'X-Forwarded-Host':'workbench.example.test','X-Forwarded-Proto':'https'}})).status,400);
    const password=await request('/api/account/password',{method:'POST',headers:auth,body:{currentPassword:credentials.password,newPassword:'test-new-origin-password'}});
    assert.equal(password.status,200);assert.match(password.headers['set-cookie'][0],/; Secure/);
    const refreshed={Cookie:password.headers['set-cookie'][0].split(';')[0],'X-CSRF-Token':password.data.csrf};
    assert.equal((await request('/api/bootstrap',{headers:auth})).data.user,null);
    const logout=await request('/api/auth/logout',{method:'POST',headers:refreshed});assert.equal(logout.status,200);assert.match(logout.headers['set-cookie'][0],/; Secure/);
    assert.equal((await request('/api/bootstrap',{headers:refreshed})).data.user,null);
    const local=await request('/api/auth/login',{origin:localOrigin,method:'POST',body:{...credentials,password:'test-new-origin-password'}});
    assert.equal(local.status,200);assert.doesNotMatch(local.headers['set-cookie'][0],/; Secure/);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
