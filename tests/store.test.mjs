import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm,readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { openStore,openStoreReadOnly } from '../lib/store.mjs';

async function temporaryStore(fn){
  const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pixelforge-store-'));
  try{await fn(directory);}finally{
    assert.equal(path.dirname(path.resolve(directory)),tempRoot);
    assert.ok(path.basename(directory).startsWith('pixelforge-store-'));
    await rm(directory,{recursive:true,force:true});
  }
}

test('read-only stores and diagnostic scripts preserve in-flight tasks and reject database writes',async()=>{
  await temporaryStore(async directory=>{
    const store=openStore(directory);
    store.db.prepare('INSERT INTO users(id,email,name,password,role,created_at) VALUES(?,?,?,?,?,?)').run('user','audit@example.test','Audit','test-only','admin',new Date().toISOString());
    store.db.prepare('INSERT INTO tasks(id,prompt,model,size,reference_ids,status,owner_id,created_at,request_key) VALUES(?,?,?,?,?,?,?,?,?)').run('task','test','test-model','1024x1024','[]','running','user',new Date().toISOString(),'test-only-request-key');
    store.db.close();
    const key=await readFile(path.join(directory,'.master-key'));
    const read=openStoreReadOnly(directory);
    assert.equal(read.db.prepare('SELECT status FROM tasks').get().status,'running');
    assert.throws(()=>read.db.prepare("UPDATE tasks SET status='failed'").run(),/readonly|read.only/i);
    assert.deepEqual(read.key,key);read.db.close();
    for(const script of ['check-data.mjs','check-nodes.mjs']){
      const result=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/'+script,import.meta.url))],{cwd:new URL('../',import.meta.url),env:{...process.env,DATA_DIR:directory,NODE_NO_WARNINGS:'1'},encoding:'utf8',timeout:10000});
      assert.equal(result.status,0,result.stderr);
      const after=new DatabaseSync(path.join(directory,'pixelroom.sqlite'),{readOnly:true});
      assert.equal(after.prepare('SELECT status FROM tasks').get().status,'running',script);after.close();
    }
    assert.deepEqual(await readFile(path.join(directory,'.master-key')),key);
  });
});

test('read-only diagnostics never initialize missing databases or regenerate missing encryption keys',async()=>{
  await temporaryStore(async directory=>{
    const missing=path.join(directory,'missing');
    assert.throws(()=>openStoreReadOnly(missing));assert.equal(existsSync(missing),false);
    await mkdir(path.join(directory,'no-key'));
    const database=new DatabaseSync(path.join(directory,'no-key','pixelroom.sqlite'));database.close();
    assert.throws(()=>openStoreReadOnly(path.join(directory,'no-key')));assert.equal(existsSync(path.join(directory,'no-key','.master-key')),false);
  });
});
