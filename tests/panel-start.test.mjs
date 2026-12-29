import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {diagnose} from '../scripts/panel-check.mjs';

test('port conflict must not initialize or recover the database',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'pf-bind-test-'));
  const other=createServer();
  try{
    await new Promise((resolve,reject)=>{
      other.once('error',reject);
      other.listen(0,'127.0.0.1',resolve);
    });
    const r=spawnSync(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{
      env:{...process.env,DATA_DIR:dir,HOST:'127.0.0.1',PORT:String(other.address().port)},timeout:5000,encoding:'utf8'
    });
    assert.equal(r.status,1,r.stderr);
    assert.match(r.stderr,/已有服务监听/);
    assert.deepEqual(await readdir(dir),[]);
  }finally{other.close();await rm(dir,{force:true,recursive:true});}
});

test('timeout stages and control results are shown without exposing session data',async()=>{
  for(const stage of ['TCP_TIMEOUT','HTTP_TIMEOUT']){
    let count=0;
    const messages=[];
    const ok=await diagnose(async path=>{
      if(path==='/')throw Object.assign(new Error(),{code:stage});
      return {status:200,text:JSON.stringify({setup:false,user:null,csrf:'do-not-print'})};
    },message=>messages.push(message),async()=>{count++;return 'OK';});
    assert.equal(ok,false);
    assert.equal(count,1);
    assert.ok(messages[0].includes(stage));
    assert.match(messages[2],/本机对照  OK/);
    assert.doesNotMatch(messages.join(''),/do-not-print/);
  }
});
