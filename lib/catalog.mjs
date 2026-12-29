import {randomUUID} from 'node:crypto';

function fail(status,message){throw Object.assign(new Error(message),{status});}

export function createCatalog(db){
  db.exec(`CREATE TABLE IF NOT EXISTS creative_profiles (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, sku TEXT NOT NULL,
    notes TEXT NOT NULL, dna TEXT NOT NULL, refs TEXT NOT NULL,
    owner TEXT NOT NULL REFERENCES users(id), version INTEGER NOT NULL, updated TEXT NOT NULL
  )`);
  function list(){
    return db.prepare('SELECT p.*,u.name AS author FROM creative_profiles p JOIN users u ON u.id=p.owner ORDER BY updated DESC')
      .all().map(row=>({...row,refs:JSON.parse(row.refs)}));
  }
  function save(user,b){
    if(!['product','model'].includes(b?.kind))fail(400,'请选择商品或模特');
    const field=(key,max)=>{
      const str=b[key]??'';
      if(typeof str!=='string'||str.length>max)fail(400,'档案字段类型或长度错误');
      return str.trim();
    };
    const id=field('id',64),name=field('name',80),sku=field('sku',60),notes=field('notes',1000),dna=field('dna',1000);
    if(!name)fail(400,'请填写档案名称');
    const old=id?db.prepare('SELECT * FROM creative_profiles WHERE id=?').get(id):null;
    if(id){
      if(!old)fail(404,'档案已移除');
      if(user.id!==old.owner&&user.role!=='admin')fail(403,'仅创建人或管理员可修改档案');
      if(old.version!==b.version||old.kind!==b.kind)fail(409,'档案已有更新，请刷新后重新编辑');
      if(b.remove===true){
        db.prepare('DELETE FROM creative_profiles WHERE id=?').run(id);
        return {removed:true};
      }
    }else if(b.remove||db.prepare('SELECT count(*) AS n FROM creative_profiles').get().n>=500)fail(400,'请检查档案编号或清理闲置档案（上限 500）');
    if(!Array.isArray(b.refs)||!b.refs.length||b.refs.length>(b.kind==='model'?1:12))fail(400,'请选择商品实拍（1–12 张）或模特图（1 张）');
    const refs=b.refs.map((ref,i)=>{
      if(typeof ref?.id!=='string'||!db.prepare("SELECT id FROM assets WHERE id=? AND kind='upload' AND archived=0").get(ref.id))
        fail(400,'档案仅支持仍可用的上传素材，不收录生成结果');
      if(b.kind==='model'?ref.role!=='model':!(ref.role==='product'||i>0&&ref.role==='detail'))fail(400,'首图须为商品实拍或模特，请检查分工');
      return {id:ref.id,role:ref.role};
    });
    if(new Set(refs.map(r=>r.id)).size!==refs.length)fail(400,'同一档案请勿重复选图');
    const key=id||randomUUID(),updated=new Date().toISOString();
    if(old)db.prepare('UPDATE creative_profiles SET name=?,sku=?,notes=?,dna=?,refs=?,updated=?,version=version+1 WHERE id=?')
      .run(name,sku,notes,dna,JSON.stringify(refs),updated,key);
    else db.prepare('INSERT INTO creative_profiles(id,kind,name,sku,notes,dna,refs,owner,version,updated) VALUES(?,?,?,?,?,?,?,?,1,?)')
      .run(key,b.kind,name,sku,notes,dna,JSON.stringify(refs),user.id,updated);
    return {id:key};
  }
  return {list,save};
}

export function parseVariants(answer,count){
  let result;
  try{result=JSON.parse(answer.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{}
  if(!Array.isArray(result)||result.length!==count||result.some(p=>typeof p!=='string'||!p.trim()||p.length>1600)
    ||new Set(result.map(p=>p.trim())).size!==count)fail(502,'创意数量、内容或格式不符，原草稿已保留。请重新规划或使用本地方案。');
  return result.map(p=>p.trim());
}
