// Workspaces share the panel's existing authentication, image queue and asset uploads.
(()=>{
const get=id=>document.getElementById(id),esc=pfEsc;
const tabs={image:'图片生成',catalog:'商品中心',clone:'爆款复刻',chat:'智能助手',scripts:'视频分镜',video:'视频生成',library:'提示词库',projects:'项目工作台'};
const uses={marketing:'电商主图',hook:'噱头广告',details:'产品细节',tryon:'模特穿搭',suite:'详情套图',retouch:'商品精修'};
const choices=(map,value)=>Object.entries(map).map(([key,label])=>`<option value="${esc(key)}" ${key===value?'selected':''}>${esc(label)}</option>`).join('');
const btn=(action,label,primary=false)=>`<button type="button" data-ws="${action}" class="${primary?'ws-primary':''}">${label}</button>`;
const help=txt=>`<p class="ws-help">${txt}</p>`;
const note=()=>active().notes.trim();
let view='image',catalog,user='',busy=false,changed=0;
let products=[],ads=[],cloneMode='layout',focusSlot='ad',review=null;
const active=()=>catalog.list[catalog.current];
const storeKey=()=>'pf-workspaces-v1:'+user;
function init(){
  if(user===pfTeamState.user?.id&&catalog)return;
  user=pfTeamState.user.id;
  try{catalog=JSON.parse(localStorage.getItem(storeKey()));}catch{catalog=null;}
  if(!catalog?.list?.[catalog.current])catalog={current:0,list:[project('默认项目')],stars:[]};
  clearInputs();
  get('wsMessages').replaceChildren();get('wsThreads').replaceChildren();
}
function persist(){
  if(!user||pfTeamState.user?.id!==user)return false;
  try{localStorage.setItem(storeKey(),JSON.stringify(catalog));return true;}
  catch{showToast('浏览器空间不足，修改仅在当前页面保留','warning');return false;}
}
function project(name){return {name,notes:'',threads:[[]],thread:0,drafts:[]};}
function clearInputs(){
  products=[];ads=[];review=null;changed++;cloneMode='layout';
  for(const id of ['wsBrief','wsAction','wsChatInput','wsVideoInput','wsVideoOutput','wsNotes'])get(id).value='';
  get('wsReport').textContent='';get('wsOverwrite').checked=false;
  get('wsPurpose').value='marketing';get('wsInclude').checked=false;
}
function show(name){
  if(!Object.hasOwn(tabs,name))return;
  if(name!=='image'){
    if(!pfRequireLogin())return;
    init();
  }
  view=name;
  document.querySelectorAll('#pfWorkNav button').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.tab===name)));
  const desk=get('pfWorkDesk');desk.hidden=name==='image';
  document.querySelector('.main-layout').classList.toggle('ws-covered',name!=='image');
  pfVideo.enter(name);
  pfCatalog.enter(name);
  if(desk.hidden)return;
  desk.querySelectorAll('[data-screen]').forEach(el=>el.hidden=el.dataset.screen!==view);
  get('wsCurrent').textContent=active().name;
  get('wsHeading').textContent=tabs[name];
  if(name==='clone')paintClone();
  if(name==='library')paintLibrary();
  if(name==='projects')paintProjects();
  if(name==='chat')paintChat();
  if(name==='scripts')paintDrafts();
  desk.scrollTop=0;
}
function settings(){
  return esc(pfTargetPlatformLabel(pfCurrentTargetPlatform()))+' · '+esc(pfOutputLanguageLabel(pfCurrentOutputLanguage())||'遵循原文');
}
function group(id,title,description){
  return `<div class="ws-group" data-slot="${id}"><div class="ws-row"><strong>${title}</strong><small id="wsCount${id}"></small>${btn('folder:'+id,'选择文件夹')}</div>
    <button class="ws-drop" data-ws="pick:${id}" type="button">＋ 选择、拖入或粘贴图片<small>${description}</small></button>
    <input type="file" hidden multiple accept="image/png,image/jpeg,image/webp" id="wsPick${id}">
    <input type="file" hidden multiple webkitdirectory id="wsFolder${id}">
    <div class="ws-thumbs" id="wsImgs${id}"></div></div>`;
}
function cloneHTML(){
  return `<section data-screen="clone" class="ws-grid">
   <div class="ws-card"><div class="ws-row"><div class="ws-seg">${btn('layout','参考图片复刻')}${btn('style','视觉风格复刻')}</div>${btn('fromImage','带入当前参考图')}</div>
   <p class="ws-help" id="wsCloneHelp"></p>
   ${group('ad','01　参考广告','仅学设计，不沿用对方商品、价格或标志')}
   ${group('product','02　真实商品','第一张为主商品，其余用于补充细节')}
   ${help('共用图生图的 12 张上限。添加素材仅在当前页预览，点击分析后按团队素材上传。')}</div>
   <div class="ws-card"><div class="ws-row"><h3>03　设计要求</h3><span id="wsSettings"></span></div>
    <label>输出用途<select id="wsPurpose">${choices(uses,'marketing')}</select></label>
    <label>补充要求<textarea id="wsBrief" rows="4" maxlength="3800" placeholder="例如：保留黑裙的领口和灯笼袖，换成清晨街拍。不要价格。"></textarea></label>
    <div class="ws-row">${btn('library:clone','从提示词库选择')}${btn('analyze','分析并设计方案',true)}</div>
    ${help('调用看图模型，可能产生费用。只出方案，不自动生图。')}
    <div id="wsReport"></div>
    <label>生图提示词 · 可编辑<textarea id="wsAction" rows="6" maxlength="1800" placeholder="分析后可编辑，或直接编写提示词"></textarea></label>
    <div class="ws-row">${btn('toImage','带入图片生成 →',true)}${btn('resetClone','清空本页')}</div>
   </div></section>`;
}
function invalidate(){
  changed++;
  if(review){get('wsAction').value='';review=null;}
  get('wsReport').textContent='';
}
function paintClone(){
  get('wsSettings').textContent=pfTargetPlatformLabel(pfCurrentTargetPlatform())+' · '+(pfOutputLanguageLabel(pfCurrentOutputLanguage())||'遵循原文');
  get('wsCloneHelp').textContent=cloneMode==='style'?'提取色调、光线与摄影质感，为自己的商品重新构图。':'学习画面分区、视觉层级与商品位置，围绕你的商品重新设计。';
  for(const name of ['layout','style'])document.querySelector('#pfWorkDesk [data-ws="'+name+'"]').setAttribute('aria-pressed',String(cloneMode===name));
  for(const [id,list] of [['ad',ads],['product',products]]){
    get('wsCount'+id).textContent=list.length+' 张';
    get('wsImgs'+id).innerHTML=list.map((src,i)=>`<figure><img src="${esc(src)}" alt="图片 ${i+1}"><button type="button" aria-label="移除图片 ${i+1}" data-ws="remove:${id}:${i}">×</button></figure>`).join('');
  }
}
async function addFiles(slot,files){
  if(busy)return;
  const list=slot==='ad'?ads:products;
  const accepted=Array.from(files).filter(f=>['image/png','image/jpeg','image/webp'].includes(f.type)&&f.size<=12*1024*1024);
  if(!accepted.length||accepted.length!==files.length)throw Error('请使用单张不超过 12 MB 的 PNG、JPEG、WebP');
  if(products.length+ads.length+files.length>12)throw Error('参考广告与商品实拍合计最多 12 张');
  const stamp=changed;
  const sources=[];
  for(const file of accepted){
    const src=await _readFileAsDataURL(file);
    if(!src)throw Error('图片读取失败');
    sources.push(src);
  }
  if(stamp!==changed||user!==pfTeamState.user?.id||busy)throw Error('素材已变化，请重新添加');
  if(new Set([...products,...ads,...sources]).size!==products.length+ads.length+sources.length)throw Error('素材重复，请为广告和商品选择不同图片');
  list.push(...sources);invalidate();paintClone();
}
function loadCurrent(){
  if(currentMode==='batch_image'||!referenceImages.length)throw Error('请先在普通图生图上传参考图，或直接在此选择文件');
  if((ads.length||products.length)&&!confirm('替换复刻页的图片和分析结果？'))return;
  const roles=pfStudioContext().studio?.roles||[];
  ads=referenceImages.filter((_,i)=>['layout','brand','scene'].includes(roles[i]));
  products=referenceImages.filter((_,i)=>!roles.length||['product','detail'].includes(roles[i]));
  invalidate();paintClone();
  if(!ads.length)showToast('已带入商品。请另选参考广告，或在图片生成标记广告版式。','info');
}
function clonePrompt(){
  return [uses[get('wsPurpose').value],cloneMode==='layout'?'参考广告仅借鉴构图和信息层级。':'只借鉴色调和光线，使用原创构图。',get('wsBrief').value.trim()].join(' ');
}
async function analyze(){
  if(!ads.length||!products.length)throw Error('请分别添加参考广告和真实商品');
  if(get('wsAction').value.trim()&&!confirm('重新分析将替换当前复刻提示词，继续吗？'))return;
  const stamp=changed,images=[],kind=cloneMode;
  for(const [list,role] of [[products,'product'],[ads,'layout']])for(const src of list)images.push({id:await pfReferenceId(src),role});
  if(stamp!==changed||user!==pfTeamState.user?.id)return;
  const result=await pfApi('/api/studio/review',{method:'POST',body:{kind,images,prompt:clonePrompt(),notes:note(),targetPlatform:pfCurrentTargetPlatform(),outputLanguage:pfCurrentOutputLanguage()}});
  if(stamp!==changed||user!==pfTeamState.user?.id)throw Error('要求已变化，请重新分析');
  if(!result.action||!result.report)throw Error('未收到完整方案');
  review=result;get('wsReport').textContent=result.report;get('wsAction').value=result.action;
}
async function transfer(){
  if(!products.length||!ads.length)throw Error('请先添加参考广告和商品实拍');
  const action=get('wsAction').value.trim();
  if(!action)throw Error('请填写提示词或先分析方案');
  const prompt=[clonePrompt(),note(),action].filter(Boolean).join('\n');
  if((referenceImages.length||get('prompt').value.trim())&&!confirm('将替换普通图生图的参考图和提示词，原批量素材和队列保留。继续吗？'))return;
  const sources=[...products,...ads],roles=[...products.map(()=>'product'),...ads.map(()=>cloneMode==='style'?'brand':'layout')];
  const stamp=changed;
  const metas=await Promise.all(sources.map(src=>safeReadImageMeta(src)));
  if(stamp!==changed||user!==pfTeamState.user?.id||view!=='clone')return;
  referenceImages=sources;referenceFiles=sources.map(()=>null);referenceImageMetas=metas;
  renderPreviews();updateTabs('i2i');
  const goal=get('pfCreativeGoal');goal.value=get('wsPurpose').value;goal.dispatchEvent(new Event('change',{bubbles:true}));
  pfStudioRestore({skill:cloneMode==='layout'?'layout':'auto',roles,dna:'',layout:''});
  get('pfStudio').open=true;
  replaceInput('prompt',prompt);
  show('image');pfPromptStatus(goal.value==='suite'?'已带入，请点击 AI 帮写规划套图。':'分工与提示词已带入，请核对后生成。','success');
}
function chatHTML(){
  return `<section data-screen="chat" class="ws-grid ws-chat">
   <div class="ws-card"><h3>项目对话</h3>${btn('newChat','＋ 新建对话')}<div id="wsThreads"></div>
   <label>助手技能<select id="wsSkill">${choices({auto:'自动匹配',...Object.fromEntries(Object.entries(PF_STUDIO.skills).map(([k,[name]])=>[k,name]))},'auto')}</select></label>
   <label class="ws-check"><input type="checkbox" id="wsInclude">附带普通图生图参考图</label><div id="wsChatRefs"></div>
   ${help('发送将调用文字模型，并附项目知识和最近至多 6 轮文字。对话保存在本机当前浏览器，图片按勾选状态随本轮发送。')}</div>
   <div class="ws-card"><div id="wsMessages"></div>
    <div class="ws-row">${btn('idea:0','分析商品')}${btn('idea:1','设计主图')}${btn('idea:2','改进创意')}${btn('library:chat','提示词库')}</div>
    <textarea rows="4" id="wsChatInput" maxlength="6000" placeholder="例如：保留衣服版型，改成自然走动的街拍，换一版主图提示词。"></textarea>
    <div class="ws-row"><small id="wsChatSettings"></small>${btn('send','发送给助手',true)}</div>
   </div></section>`;
}
function paintChat(){
  const p=active();
  get('wsChatSettings').innerHTML=settings();
  get('wsThreads').innerHTML=p.threads.map((t,i)=>btn('thread:'+i,esc(t[0]?.question.slice(0,24)||'新对话'),p.thread===i)).join('');
  const log=get('wsMessages');
  log.innerHTML=p.threads[p.thread].map((m,i)=>`<div class="ws-question">${esc(m.question)}</div><article>${esc(m.answer)}</article><div class="ws-row">${btn('answer:'+i,'带入图片生成')}${btn('script:'+i,'作为视频需求')}</div>`).join('')||'<h3>从一款商品开始</h3><p>讨论创意、拆解商品，或让助手把要求整理成生图提示词。</p>';
  log.scrollTop=log.scrollHeight;
  get('wsChatRefs').innerHTML=get('wsInclude').checked?(referenceImages.map((src,i)=>`<img src="${esc(src)}" alt="图 ${i+1}">`).join('')||'请先在图片生成页上传图片'):'';
}
async function ask(mode){
  const p=active(),chat=mode==='chat',thread=p.threads[p.thread];
  const input=get(chat?'wsChatInput':'wsVideoInput'),question=input.value.trim();
  if(!question)throw Error('请先输入要求');
  const images=[],body={mode,images,prompt:question,notes:note(),targetPlatform:pfCurrentTargetPlatform(),outputLanguage:pfCurrentOutputLanguage()};
  if(chat){
    if(thread.length>=40)throw Error('本对话已满 40 轮，请新建对话');
    body.history=thread.slice(-6);body.skill=get('wsSkill').value;
    while(body.history.length&&new TextEncoder().encode(JSON.stringify(body)).length>118000)body.history.shift();
    if(get('wsInclude').checked){
      if(currentMode==='batch_image'||!referenceImages.length)throw Error('请先在普通图生图上传参考图');
      const roles=pfStudioContext().studio?.roles||[];
      const sources=referenceImages.slice();
      for(const [i,src] of sources.entries())images.push({id:await pfReferenceId(src),role:roles[i]||'product'});
    }
  }else{
    if(get('wsVideoOutput').value.trim()&&!confirm('新分镜会替换当前分镜文本，继续吗？'))return;
    body.duration=Number(get('wsDuration').value);body.ratio=get('wsRatio').value;
  }
  if(user!==pfTeamState.user?.id)return;
  const result=await pfApi('/api/workspace/assist',{method:'POST',body});
  if(user!==pfTeamState.user?.id||p!==active())return;
  if(!result.answer)throw Error('模型没有返回可用内容');
  if(chat){
    thread.push({question,answer:result.answer});input.value='';persist();paintChat();
  }else get('wsVideoOutput').value=result.answer;
}
function projectHTML(){
  return `<section data-screen="projects" class="ws-grid ws-chat"><div class="ws-card">
     <h3>我的项目</h3><div id="wsProjects"></div>
     <label>新项目名称<input type="text" id="wsNewName" maxlength="48" placeholder="例如：日本女装"></label>${btn('newProject','＋ 新建项目')}
     ${help('项目按当前账号保存在本机浏览器；会话、知识、视频草稿分开保存。切换项目会清空未提交的工作台输入，图片生成页保持原状。')}</div>
     <div class="ws-card"><h3>已确认的项目知识</h3>
     ${help('填写品牌规范、真实卖点、商品参数、禁止事项。保存后用于爆款复刻、助手和视频分镜；普通图片生成需手动带入。')}
     <textarea id="wsNotes" rows="12" maxlength="2000" placeholder="例：黑色连衣裙，保留 V 领和百褶灯笼袖。不添加腰带、纽扣或虚构的面料成分。"></textarea>
     <div class="ws-row">${btn('saveNotes','保存项目知识',true)}${btn('notesImage','追加到图片提示词')}</div>
     <p id="wsStats"></p></div></section>`;
}
function paintProjects(){
  const p=active();
  get('wsProjects').innerHTML=catalog.list.map((entry,i)=>btn('project:'+i,esc(entry.name),entry===p)).join('');
  get('wsNotes').value=p.notes;get('wsStats').textContent=p.threads.length+' 个对话 · '+p.drafts.length+' 个分镜草稿';
}
function changeProject(index){
  const name=get('wsNewName').value.trim();
  if(index===undefined){
    if(!name||catalog.list.some(p=>p.name===name))throw Error('请输入不重复的项目名称');
    if(catalog.list.length>=50)throw Error('当前浏览器已保存 50 个项目');
  }
  const pending=['wsBrief','wsAction','wsChatInput','wsVideoInput','wsVideoOutput','pvPrompt'].some(id=>get(id).value.trim());
  if((pending||products.length||ads.length||get('wsNotes').value!==active().notes)&&!confirm('切换项目将清除未保存的工作台内容和复刻素材，继续吗？'))return;
  if(index===undefined){index=catalog.list.push(project(name))-1;get('wsNewName').value='';}
  catalog.current=index;pfVideo.reset();
  clearInputs();invalidate();get('wsAction').value='';get('wsSkill').value='auto';persist();show('projects');
}
function scriptsHTML(){
  return `<section data-screen="scripts" class="ws-grid"><div class="ws-card"><h3>短视频策划</h3>
    ${help('调用文字模型生成可编辑分镜。这里不渲染视频，也不提交视频订单。')}
    <div class="ws-row"><label>画幅<select id="wsRatio"><option>9:16</option><option>16:9</option><option>1:1</option></select></label><label>总时长<select id="wsDuration">${[6,10,15,20,30,45,60].map(n=>'<option value="'+n+'" '+(n===15?'selected':'')+'>'+n+' 秒</option>').join('')}</select></label></div>
    <label>商品与拍摄需求<textarea id="wsVideoInput" maxlength="6000" rows="6" placeholder="描述商品、受众、展示动作和真实优惠条件…"></textarea></label>
    <div class="ws-row">${btn('library:scripts','提示词库')}${btn('storyboard','生成分镜',true)}</div>
    <h3>项目草稿</h3><div id="wsDrafts"></div>
   </div><div class="ws-card"><h3>分镜与字幕</h3><textarea id="wsVideoOutput" rows="16" maxlength="8000" placeholder="每段列出时码、商品动作、镜头与字幕"></textarea>
    <div class="ws-row">${btn('toVideo','带入视频生成 →',true)}${btn('saveDraft','保存草稿')}${btn('exportDraft','导出 JSON')}${btn('importDraft','导入 JSON')}<input id="wsDraftFile" hidden type="file" accept=".json"></div></div></section>`;
}
function draft(){return {duration:get('wsDuration').value,ratio:get('wsRatio').value,brief:get('wsVideoInput').value,script:get('wsVideoOutput').value};}
function loadDraft(d){
  if(!d||!['6','10','15','20','30','45','60'].includes(d.duration)||!['9:16','1:1','16:9'].includes(d.ratio)||typeof d.brief!=='string'||d.brief.length>6000||typeof d.script!=='string'||d.script.length>8000)throw Error('分镜草稿格式错误');
  if((draft().brief||draft().script)&&!confirm('用该草稿替换当前分镜？'))return;
  get('wsDuration').value=d.duration;get('wsRatio').value=d.ratio;get('wsVideoInput').value=d.brief;get('wsVideoOutput').value=d.script;
}
function paintDrafts(){
  get('wsDrafts').innerHTML=active().drafts.map((d,i)=>btn('draft:'+i,esc(d.brief.slice(0,30)||'分镜草稿')+' · '+d.duration+' 秒')).join('')||'尚无草稿';
}
const extras=[
 ['服装穿搭','自然走动的街拍','保持商品实拍中的领口、袖形、长短比例和图案。成年模特从街边店铺走向画面左前方，迈步时衣摆自然展开，镜头在腰线高度拍摄全身，午后侧光照亮接缝。人物动作自然，不让包或手臂遮住关键部位。'],
 ['服装穿搭','一件衣服的侧面轮廓','成年模特身体侧转约四分之一，回头望向窗外，手自然下垂。柔光描出肩线与袖口体积，白墙和木色窗框做背景。禁止改变衣服的剪裁和颜色。'],
 ['服装穿搭','袖口和领口双细节','上半身实拍占左侧三分之二，右侧留一处与实物对应的局部放大。利用掠射光展示接缝和褶皱，保持真实面料表面，不添加装饰线。'],
 ['COD 广告','把问题变成一个动作','先选择一个真实使用中的困扰，用人物动作呈现，再让产品在前景给出可见的解决方式。顶部只保留一行疑问式标题，右下放可验证的细节，不写未经确认的数字、折扣或疗效。'],
 ['COD 广告','使用瞬间抓拍','从使用者的肩侧取景，手与商品的接触位置清楚，商品和动作处在同一焦面。利用浅景深压低环境干扰。短标题贴近画面空白处，避免遮挡商品。'],
 ['COD 广告','一个卖点做主视觉','选择一个有实拍证据的卖点，围绕它安排近景。商品占约六成，背景色取自包装的辅助色，主标题与商品错位分布，拒绝无关徽章和虚构背书。'],
 ['商品主图','低机位英雄镜头','保留商品原色、比例和包装字样，置于低矮台面，以低机位和侧逆光勾勒轮廓。背景用柔和渐变引导视线，底部保留自然接触阴影，不添加文案。'],
 ['商品主图','自然光日常场景','把商品放进与其用途有关的真实环境，用窗边散射光和少量生活道具建立尺度感。道具不遮挡商品，不营造额外赠品的错觉。'],
 ['商品主图','材质微距','选择一处可见的结构转折，以侧向柔光拍出细微纹理和厚薄关系。保留能辨认商品的轮廓，避免夸张锐化和塑料光泽。'],
 ['版式复刻','留白与视线','提取参考广告的视觉落点、留白比例和文字层级。以自有商品替换视觉中心，重新设计道具、配色和短标题，不复用对方的 Logo 或价格。'],
 ['版式复刻','色彩氛围迁移','只参考样图的色温、阴影软硬和景深，不复制原图构图。以新商品的真实颜色决定背景明度，按实际轮廓重新布置灯光。'],
 ['视频分镜','从细节走向全貌','前三秒用手部动作引出商品细节，镜头连续拉开呈现商品全貌，再安排真实使用场景。字幕短句与动作对齐，结尾给出明确下一步，价格仅使用已确认信息。']
].map(([category,name,prompt],i)=>({id:'team-'+i,category,name,prompt}));
const templates=()=>[...extras,...getPfAllPresets()].filter(p=>typeof p.name==='string'&&typeof p.prompt==='string');
const destinations={image:'图片生成',clone:'爆款复刻',chat:'智能助手',scripts:'视频分镜',video:'视频生成'};
const fields={image:'prompt',clone:'wsBrief',chat:'wsChatInput',scripts:'wsVideoInput',video:'pvPrompt'};
function libraryHTML(){
  return `<section data-screen="library"><div class="ws-card"><div class="ws-row">
    <input type="search" id="wsQuery" placeholder="搜索标题或提示词" aria-label="搜索提示词">
    <select id="wsCat" aria-label="分类"></select>
    <label class="ws-check">应用至<select id="wsTarget">${choices(destinations,'image')}</select></label>
    <label class="ws-check"><input type="checkbox" id="wsOverwrite">替换原输入</label>
    <small id="wsTotal"></small></div></div><div id="wsCards"></div></section>`;
}
function paintLibrary(){
  const cat=get('wsCat'),items=templates(),q=get('wsQuery').value.trim().toLowerCase();
  const selected=cat.value||'全部';
  cat.innerHTML=[...new Set(['全部','我的收藏',...items.map(p=>p.category)])].map(v=>`<option ${v===selected?'selected':''}>${esc(v)}</option>`).join('');
  let count=0;
  get('wsCards').innerHTML=items.map((p,i)=>{
    const star=catalog.stars.includes(p.id);
    if((cat.value==='我的收藏'?!star:cat.value!=='全部'&&cat.value!==p.category)||!(p.name+p.prompt).toLowerCase().includes(q))return '';
    count++;
    return `<article class="ws-card"><div class="ws-row"><small>${esc(p.category)}</small>${btn('star:'+i,star?'★ 已收藏':'☆ 收藏')}</div>
      <strong>${esc(p.name)}</strong><p>${esc(p.prompt)}</p>${btn('use:'+i,'使用这条提示词')}</article>`;
  }).join('')||'<p>没有匹配的提示词。</p>';
  get('wsTotal').textContent=count+' 条';
}
function replaceInput(id,value){
  const field=get(id);
  if(value.length>(field.maxLength>0?field.maxLength:8000))throw Error('超出目标输入框的长度限制，请先精简内容');
  field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
}
function apply(target,value,replace=false){
  const id=fields[target],old=get(id).value.trim();
  if(replace&&old&&!confirm('替换已有输入？'))return;
  replaceInput(id,replace?value:[old,value].filter(Boolean).join('\n'));
  show(target);get(id).focus();
}
async function run(job){
  if(busy)return;
  busy=true;
  const desk=get('pfWorkDesk');
  const controls=Array.from(desk.querySelectorAll('button,input,textarea,select')).filter(el=>!el.disabled);
  controls.forEach(el=>el.disabled=true);
  get('wsStatus').textContent='正在处理，请稍候…';
  try{await job();}
  catch(error){warn(error);}
  finally{controls.forEach(el=>el.disabled=false);busy=false;get('wsStatus').textContent='';}
}
function warn(error){showToast(error.message||'操作失败，请稍后重试','warning');}
async function action(code){
  const [key,arg,n]=code.split(':'),p=active(),t=p.threads[p.thread];
  switch(key){
    case 'folder':focusSlot=arg;get('wsFolder'+arg).click();break;
    case 'pick':focusSlot=arg;get('wsPick'+arg).click();break;
    case 'remove':(arg==='ad'?ads:products).splice(Number(n),1);invalidate();paintClone();break;
    case 'fromImage':loadCurrent();break;
    case 'layout':case 'style':if(cloneMode!==key){cloneMode=key;invalidate();paintClone();}break;
    case 'analyze':return run(analyze);
    case 'toImage':return run(transfer);
    case 'resetClone':if(confirm('清空复刻页的素材和输入？')){products=[];ads=[];get('wsBrief').value='';get('wsAction').value='';invalidate();paintClone();}break;
    case 'newChat':if(t.length){p.thread=p.threads.push([])-1;persist();paintChat();}break;
    case 'thread':p.thread=Number(arg);persist();paintChat();break;
    case 'idea':apply('chat',['分析商品实拍，区分可见特征和无法确认的信息。','围绕真实商品卖点设计一张营销主图，仅输出生图提示词。','保留真实商品，重新安排动作、镜头与背景，避免和上一版雷同。'][arg]);break;
    case 'answer':apply('image',t[arg].answer);break;
    case 'script':apply('scripts',t[arg].answer);break;
    case 'send':return run(()=>ask('chat'));
    case 'toVideo':if(pfVideo.useScript())show('video');break;
    case 'storyboard':return run(()=>ask('scripts'));
    case 'newProject':changeProject();break;
    case 'project':if(Number(arg)!==catalog.current)changeProject(Number(arg));break;
    case 'saveNotes':p.notes=get('wsNotes').value.trim();invalidate();if(persist())showToast('已保存项目知识','success');break;
    case 'notesImage':if(!note())throw Error('请先保存项目知识');apply('image',note());break;
    case 'saveDraft':if(!draft().brief&&!draft().script)throw Error('请先填写内容');p.drafts.unshift(draft());if(persist())showToast('分镜草稿已保存','success');paintDrafts();break;
    case 'draft':loadDraft(p.drafts[Number(arg)]);break;
    case 'exportDraft':{
      const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(draft(),null,2)],{type:'application/json'}));link.download='分镜草稿.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);break;
    }
    case 'importDraft':get('wsDraftFile').click();break;
    case 'library':get('wsTarget').value=arg;show('library');break;
    case 'star':{
      const id=templates()[arg].id;
      catalog.stars=catalog.stars.includes(id)?catalog.stars.filter(x=>x!==id):[...catalog.stars,id];persist();paintLibrary();break;
    }
    case 'use':apply(get('wsTarget').value,templates()[arg].prompt,get('wsOverwrite').checked);break;
  }
}
document.addEventListener('DOMContentLoaded',()=>{
  const nav=document.createElement('nav');nav.id='pfWorkNav';nav.setAttribute('aria-label','创作工作台');
  nav.innerHTML=Object.entries(tabs).map(([key,label])=>`<button type="button" aria-pressed="${key==='image'}" data-tab="${key}">${label}</button>`).join('');
  const desk=document.createElement('main');desk.id='pfWorkDesk';desk.hidden=true;
  desk.innerHTML=`<div class="ws-inner"><div class="ws-row ws-title"><h2 id="wsHeading"></h2><span id="wsStatus" role="status"></span><span id="wsCurrent"></span>${btn('return','返回图片生成')}</div>${pfCatalog.markup()+cloneHTML()+chatHTML()+scriptsHTML()+pfVideo.markup()+libraryHTML()+projectHTML()}</div>`;
  const libraryButton=document.createElement('button');
  libraryButton.type='button';libraryButton.className='pf-prompt-tool-btn';libraryButton.textContent='提示词库';
  libraryButton.addEventListener('click',()=>nav.querySelector('[data-tab="library"]').click());
  get('pfPromptOptimizeBtn')?.after(libraryButton);
  const layout=document.querySelector('.main-layout');
  layout.before(nav,desk);
  pfVideo.mount();
  pfCatalog.mount(show,replaceInput);
  nav.addEventListener('click',e=>{
    const name=e.target.closest('button')?.dataset.tab;if(!name||busy||name===view)return;
    if(view==='projects'&&get('wsNotes').value.trim()!==note()&&!confirm('项目知识还未保存，离开将丢弃修改。继续吗？'))return;
    if(name==='library'&&fields[view])get('wsTarget').value=view;
    show(name);
  });
  desk.addEventListener('click',e=>{
    const code=e.target.closest('button')?.dataset.ws;
    if(!code||busy)return;
    if(user!==pfTeamState.user?.id){show('image');return;}
    if(code==='return')nav.querySelector('[data-tab="image"]').click();else if(pfRequireLogin())action(code).catch(warn);
  });
  for(const target of desk.querySelectorAll('[data-slot]')){
    const id=target.dataset.slot,input=get('wsPick'+id);
    const folder=get('wsFolder'+id);
    folder.onchange=()=>{const files=Array.from(folder.files).filter(f=>f.type.startsWith('image/'));folder.value='';addFiles(id,files).catch(warn);};
    input.onchange=()=>{const files=Array.from(input.files);input.value='';if(files.length)addFiles(id,files).catch(warn);};
    target.addEventListener('focusin',()=>focusSlot=id);
    target.addEventListener('pointerenter',()=>focusSlot=id);
    target.addEventListener('dragover',e=>e.preventDefault());
    target.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();addFiles(id,e.dataTransfer.files).catch(warn);});
  }
  document.addEventListener('paste',e=>{
    if(view==='image'||!e.clipboardData?.files.length||get('pfTeamModal')?.classList.contains('show'))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(view==='clone')addFiles(focusSlot,e.clipboardData.files).catch(warn);
    else showToast('请到图片生成或爆款复刻页粘贴图片','info');
  },true);
  get('wsQuery').oninput=paintLibrary;get('wsCat').onchange=paintLibrary;
  get('wsInclude').onchange=paintChat;
  get('wsBrief').oninput=invalidate;get('wsPurpose').onchange=invalidate;
  get('wsDraftFile').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';if(!file)return;
    try{if(file.size>100000)throw Error();loadDraft(JSON.parse(await file.text()));}
    catch{showToast('请选择本面板导出的分镜 JSON 文件','warning');}
  };
});
})();
