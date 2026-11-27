import { DatabaseSync } from 'node:sqlite';
import { mkdirSync,existsSync,readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

// Diagnostics must never run schema migrations, create keys or recover task states.
export function openStoreReadOnly(directory){
  directory=path.resolve(directory);
  const key=readFileSync(path.join(directory,'.master-key'));
  const db=new DatabaseSync(path.join(directory,'pixelroom.sqlite'),{readOnly:true});
  db.exec('PRAGMA busy_timeout=5000;');
  return {db,key,directory};
}

export function openStore(directory){
  mkdirSync(directory,{recursive:true});mkdirSync(path.join(directory,'assets'),{recursive:true});
  const keyPath=path.join(directory,'.master-key');if(!existsSync(keyPath))writeFileSync(keyPath,randomBytes(32),{mode:0o600,flag:'wx'});const key=readFileSync(keyPath);
  const db=new DatabaseSync(path.join(directory,'pixelroom.sqlite'));db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','member')),disabled INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),csrf TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1),team_name TEXT NOT NULL DEFAULT '我的团队',base_url TEXT NOT NULL DEFAULT '',api_key TEXT NOT NULL DEFAULT '',model TEXT NOT NULL DEFAULT '',edit_enabled INTEGER NOT NULL DEFAULT 0);
    INSERT OR IGNORE INTO settings(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,mime TEXT NOT NULL,ext TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,bytes INTEGER NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,created_at TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,prompt TEXT NOT NULL,model TEXT NOT NULL,size TEXT NOT NULL,reference_ids TEXT NOT NULL,status TEXT NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id),result_ids TEXT NOT NULL DEFAULT '[]',error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,started_at TEXT,finished_at TEXT,request_key TEXT UNIQUE NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks(status,created_at);
    CREATE INDEX IF NOT EXISTS idx_assets_kind_created ON assets(archived,kind,created_at);
    CREATE TABLE IF NOT EXISTS rate_limits(id TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL);
    PRAGMA user_version=1;
  `);
  if(!db.prepare('PRAGMA table_info(settings)').all().some(c=>c.name==='text_model'))db.exec("ALTER TABLE settings ADD COLUMN text_model TEXT NOT NULL DEFAULT ''");
  if(!db.prepare('PRAGMA table_info(settings)').all().some(c=>c.name==='image_models'))db.exec("ALTER TABLE settings ADD COLUMN image_models TEXT NOT NULL DEFAULT '[]'");
  const columns=new Set(db.prepare('PRAGMA table_info(settings)').all().map(c=>c.name));
  for(const [name,type] of [['text_base_url',"TEXT NOT NULL DEFAULT ''"],['text_api_key',"TEXT NOT NULL DEFAULT ''"],['text_timeout','INTEGER NOT NULL DEFAULT 120'],['text_models',"TEXT NOT NULL DEFAULT '[]'"]]){
    if(!columns.has(name))db.exec('ALTER TABLE settings ADD COLUMN '+name+' '+type);
  }
  if(!columns.has('image_nodes'))db.exec("ALTER TABLE settings ADD COLUMN image_nodes TEXT NOT NULL DEFAULT '[]'");
  if(!columns.has('image_primary_enabled'))db.exec('ALTER TABLE settings ADD COLUMN image_primary_enabled INTEGER NOT NULL DEFAULT 1');
  const taskColumns=new Set(db.prepare('PRAGMA table_info(tasks)').all().map(c=>c.name));
  if(!taskColumns.has('output_options'))db.exec("ALTER TABLE tasks ADD COLUMN output_options TEXT NOT NULL DEFAULT '{}' ");
  for(const name of ['node_id','node_name','node_base_url'])if(!taskColumns.has(name))db.exec("ALTER TABLE tasks ADD COLUMN "+name+" TEXT NOT NULL DEFAULT ''");
  for(const name of ['resolution','aspect_ratio'])if(!taskColumns.has(name))db.exec("ALTER TABLE tasks ADD COLUMN "+name+" TEXT NOT NULL DEFAULT ''");
  if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='deleted_at'))db.exec("ALTER TABLE users ADD COLUMN deleted_at TEXT NOT NULL DEFAULT ''");
  if(!taskColumns.has('target_platform'))db.exec("ALTER TABLE tasks ADD COLUMN target_platform TEXT NOT NULL DEFAULT 'auto'");
  if(!taskColumns.has('output_language'))db.exec("ALTER TABLE tasks ADD COLUMN output_language TEXT NOT NULL DEFAULT ''");
  // v12: failure category recorded when a task fails (see failureKind in node-routing.mjs); empty for older tasks.
  if(!taskColumns.has('sent_prompt'))db.exec("ALTER TABLE tasks ADD COLUMN sent_prompt TEXT");
  if(!taskColumns.has('owner_hidden'))db.exec("ALTER TABLE tasks ADD COLUMN owner_hidden INTEGER NOT NULL DEFAULT 0");
  if(!taskColumns.has('error_kind'))db.exec("ALTER TABLE tasks ADD COLUMN error_kind TEXT NOT NULL DEFAULT ''");
  const assetColumns=new Set(db.prepare('PRAGMA table_info(assets)').all().map(c=>c.name));
  for(const [name,type] of [['storage',"TEXT NOT NULL DEFAULT 'local'"],['source_url',"TEXT NOT NULL DEFAULT ''"],['preview_expires_at','INTEGER NOT NULL DEFAULT 0']])if(!assetColumns.has(name))db.exec('ALTER TABLE assets ADD COLUMN '+name+' '+type);
  db.exec(`CREATE TABLE IF NOT EXISTS prompt_plans(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS prompt_plan_versions(plan_id TEXT NOT NULL REFERENCES prompt_plans(id) ON DELETE CASCADE,version INTEGER NOT NULL,payload TEXT NOT NULL,editor_id TEXT NOT NULL REFERENCES users(id),created_at TEXT NOT NULL,PRIMARY KEY(plan_id,version));
    CREATE INDEX IF NOT EXISTS idx_prompt_plans_updated ON prompt_plans(updated_at DESC,id); PRAGMA user_version=13;`);
  db.prepare("UPDATE tasks SET status='uncertain', error='服务重启时任务尚未结束，请核对上游记录后决定是否重试', finished_at=? WHERE status='running'").run(new Date().toISOString());
  return {db,key,directory};
}
