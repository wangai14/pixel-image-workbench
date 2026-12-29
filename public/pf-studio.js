// No persistent browser storage: the current reference set owns its approved notes.
const pfStudioTasks=new Map();
let pfStudioState=null,pfStudioBusy=false;
function pfStudioRecordResult(id,taskId){
  pfStudioTasks.set(id,taskId);
  if(pfStudioTasks.size>500)pfStudioTasks.delete(pfStudioTasks.keys().next().value);
}
function pfStudioData(){
  const sources=pfPromptSources(),user=pfTeamState.user?.id,batch=currentMode==='batch_image';
  const old=pfStudioState;
  if(old&&old.user===user&&old.batch===batch&&old.fixed===fixedReferenceImages.length&&
    old.sources.length===sources.length&&sources.every((s,i)=>old.sources[i]===s))return old;
  const same=old?.user===user&&old?.batch===batch;
  // Keep roles attached to surviving pictures, never to a vacated slot.
  const roles=!batch&&same&&old.roles.length?sources.map(src=>old.roles[old.sources.indexOf(src)]||'product'):[];
  return pfStudioState={sources,user,batch,fixed:fixedReferenceImages.length,roles,
    skill:same?old.skill:'auto',dna:'',layout:''};
}
function pfStudioContext(){
  const {skill,roles,dna,layout}=pfStudioData();
  return skill==='auto'&&!roles.length&&!dna&&!layout?{}:{studio:{skill,roles:[...roles],dna:dna.trim(),layout:layout.trim()}};
}
function pfStudioRestore(studio){
  pfStudioState=null;
  Object.assign(pfStudioData(),studio||{});
  pfStudioRender();
}
function pfStudioValidate(s){
  if(s?.roles.length&&!s.roles.some(role=>role==='product'||role==='detail'))throw Error('请至少指定一张商品实拍或商品细节图。');
}
function pfStudioQueuePrompt(prompt){
  const {studio}=pfStudioContext();
  pfStudioValidate(studio);
  const block=pfStudioBlock(studio,PF_STUDIO.roles);
  if(prompt.includes('【创作约束 · 不作为画面文字】')&&(!block||!prompt.includes(block)))throw Error('参考图或约束已变更，请重新帮写，或先删除旧的创作约束段落。');
  return !block||prompt.includes(block)?prompt:prompt+'\n\n'+block;
}
function pfStudioRender(){
  const host=document.getElementById('pfStudio');if(!host)return;
  const s=pfStudioData(),n=s.sources.length;
  const auto=pfMatchSkill(pfCurrentCreativeGoal(),s.roles,s.batch&&s.fixed&&n>s.fixed,PF_STUDIO.goalSkills);
  const labels=PF_STUDIO.roles;
  const entries=Object.entries(PF_STUDIO.skills);
  const active=PF_STUDIO.skills[s.skill==='auto'?auto:s.skill];
  const cards=s.batch?'<p>固定区为商品实拍，批量区为模特或场景。广告拆解请切换图生图。</p>':
    n?s.sources.map((src,i)=>`<label class="pf-studio-ref"><img src="${pfEsc(src)}" alt="图 ${i+1}"><span>图 ${i+1}</span>
       <select data-studio-ref="${i}" aria-label="图 ${i+1} 的用途">${Object.entries(labels).map(([id,[name]])=>`<option value="${id}" ${(s.roles[i]||'product')===id?'selected':''}>${name}</option>`).join('')}</select></label>`).join(''):'<p>上传商品和参考图后，可逐张指定用途。</p>';
  host.innerHTML=`<summary>创作助手 <small>${s.dna?'DNA 已锁定':'商品 DNA'} · ${s.layout?'已采用版式':'爆款拆解'}</small></summary>
    <div class="pf-studio-body"><label>AI 创作技能 · 帮写与优化<select id="pfStudioSkill"><option value="auto">自动匹配 · ${PF_STUDIO.skills[auto][0]}</option>${entries.map(([id,[name]])=>`<option value="${id}" ${s.skill===id?'selected':''}>${name}</option>`).join('')}</select></label>
    <p>${active[1]}</p>
    <div class="pf-studio-heading">参考图分工 ${s.roles.length?'<button type="button" id="pfStudioReset">恢复自动</button>':''}</div>
    ${cards}
    ${n&&!s.batch?'<p>默认按商品图分析。手动分工后，模特和广告只提供指定信息。拆解请指定一张「广告版式」。</p>':''}
    <div class="pf-studio-actions"><button type="button" data-review="dna" ${!n||pfStudioBusy?'disabled':''}>分析商品 DNA</button><button type="button" data-review="layout" ${!n||s.batch||pfStudioBusy?'disabled':''}>爆款广告拆解</button></div>
    <p>分析会将选中素材发给看图模型，可能计费。确认后用于帮写和生图；换图会清除分析。</p>
    ${['dna','layout'].filter(k=>s[k]).map(k=>`<label>${k==='dna'?'商品 DNA':'原创版式'}<button type="button" data-clear="${k}">移除</button><textarea rows="4" data-note="${k}" maxlength="1000">${pfEsc(s[k])}</textarea></label>`).join('')}
    </div>`;
  host.querySelector('#pfStudioSkill').onchange=e=>{s.skill=e.target.value;pfStudioRender();pfUpdateSuiteControls();};
  const reset=()=>{s.dna=s.layout='';pfStudioRender();pfUpdateSuiteControls();};
  host.querySelector('#pfStudioReset')?.addEventListener('click',()=>{s.roles=[];reset();});
  host.querySelectorAll('[data-studio-ref]').forEach(el=>el.onchange=()=>{
    s.roles=Array.from(host.querySelectorAll('[data-studio-ref]'),node=>node.value);reset();
  });
  host.querySelectorAll('[data-note]').forEach(el=>el.oninput=()=>{s[el.dataset.note]=el.value;pfUpdateSuiteControls();});
  host.querySelectorAll('[data-clear]').forEach(el=>el.onclick=()=>{s[el.dataset.clear]='';pfStudioRender();pfUpdateSuiteControls();});
  host.querySelectorAll('[data-review]').forEach(el=>el.onclick=()=>pfStudioAnalyze(el.dataset.review));
}
function pfStudioAnalyze(kind){
  const s=pfStudioData();
  const items=s.sources.slice(0,s.batch?s.fixed:s.sources.length).map((source,i)=>({source,role:s.roles[i]||'product',index:i+1}))
    .filter(item=>['product','detail'].includes(item.role)||kind==='layout'&&item.role==='layout');
  if(!items.some(r=>r.role!=='layout'))return showToast('请先上传并指定自己的商品实拍或细节图','warning');
  if(kind==='layout'&&!items.some(r=>r.role==='layout'))return showToast('请把同行广告图的用途选为「广告版式」','warning');
  const brief=document.getElementById('prompt').value;
  const stamp=JSON.stringify(pfPromptContext());
  const check=()=>pfStudioData()===s&&JSON.stringify(pfPromptContext())===stamp&&document.getElementById('prompt').value===brief;
  return pfStudioRequest(kind,async signal=>{
    const images=[];
    for(const {source,role} of items.slice(0,12))images.push({id:await pfWritingReferenceId(source,signal),role});
    if(!check())throw Error('图片或设置已变化，请重新分析');
    return {images,prompt:brief,targetPlatform:pfCurrentTargetPlatform(),outputLanguage:pfCurrentOutputLanguage()};
  },check,items);
}
function pfStudioQC(taskId){
  if(!confirm('将本任务的提示词、参考图和生成结果发送给看图模型质检，可能产生文字接口费用。只分析，不会重新生图。继续吗？'))return;
  return pfStudioRequest('qc',async()=>({taskId}),()=>true);
}
async function pfStudioRequest(kind,makeBody,check,items=[]){
  if(pfStudioBusy)return showToast('上一次分析仍在进行中，请稍候','info');
  if(!pfRequireLogin())return;
  if(!pfTeamState.textModel)return showToast('请先配置支持看图的文字模型','warning');
  const qc=kind==='qc',user=pfTeamState.user.id,title={dna:'商品 DNA',layout:'爆款广告拆解',qc:'AI 图片质检'}[kind];
  pfStudioBusy=true;
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),(Math.min(260,Number(pfTeamState.textTimeout)||120)+30)*1000);
  const strip=items.slice(0,12).map(({source,index,role},i)=>`<figure><img src="${pfEsc(source)}" alt="原图 ${index}"><figcaption>${i+1} · ${PF_STUDIO.roles[role][0]}</figcaption></figure>`).join('');
  pfModal(title,`<div class="pf-prompt-refstrip">${strip}</div><p role="status">正在分析${items.length>12?'前 12 张商品素材':''}… 关闭窗口不会自动重试。</p>`);
  const rev=pfModalRevision;
  const visible=()=>pfTeamState.user?.id===user&&pfModalRevision===rev;
  try{
    const body=await makeBody(controller.signal);
    if(!visible())return;
    const r=await pfApi('/api/studio/review',{method:'POST',body:{kind,...body},signal:controller.signal});
    if(!visible())return;
    if(!check())throw Error('图片、分工或提示词已变化，结果未采用。请重新分析。');
    if(r.kind!==kind||typeof r.report!=='string'||typeof r.action!=='string')throw Error('请更新面板后端并核对看图模型');
    const label=qc?'局部修复建议':kind==='dna'?'需保留的商品特征':'本品原创版式';
    pfModal(title,`<section class="pf-review">
      <div class="pf-prompt-refstrip">${strip}</div>
      <p class="pf-team-help">${pfEsc(r.scope)}${items.length>12?' 共有 '+items.length+' 张，仅分析前 12 张。':''} AI 结论请人工核对。</p>
      <div class="pf-review-report">${pfEsc(r.report)}</div>
      ${r.action?`<label>${label} · 可编辑<textarea id="pfReviewAction" rows="5" maxlength="1000">${pfEsc(r.action)}</textarea></label>`:''}
      <div class="pf-team-toolbar">${r.action?`<button class="btn-save" type="button" id="pfReviewApply">${qc?'复制修复建议':kind==='dna'?'确认并锁定商品 DNA':'采用原创版式'}</button>`:''}
      ${qc&&r.action?'<button type="button" class="btn-save" id="pfReviewRepair">带入局部修复 →</button>':''}
      <button class="btn-cancel" type="button" data-team-action="close">关闭</button></div></section>`);
    const repair=document.getElementById('pfReviewRepair'),resultRev=pfModalRevision;
    if(repair)repair.onclick=async()=>{
      const prompt=document.getElementById('pfReviewAction').value.trim();
      if(!prompt)return showToast('请填写修复要求','warning');
      if(document.getElementById('inpaintModal').classList.contains('show')&&!confirm('覆盖当前局部修改草稿？'))return;
      repair.disabled=true;
      const current=()=>user===pfTeamState.user?.id&&resultRev===pfModalRevision;
      try{
        const {task}=await pfApi('/api/tasks/'+encodeURIComponent(body.taskId));
        if(!current())return;
        const id=task?.result_ids?.[0];
        if(!id||task.id!==body.taskId)throw Error('未找到本次质检对应的生成图');
        const src=await pfReadTaskResult(id);
        if(!current())return;
        if(!/^data:image\/(png|jpeg|webp);/i.test(src))throw Error('局部修改仅支持 PNG、JPEG 和 WebP 静态图片');
        pfCloseTeam();
        openInpaintEditor(src,createSourceId(src));
        setEditPurpose('mask_replace');
        document.getElementById('inpaintPrompt').value=prompt;
        showToast('已带入质检原图和建议。请涂抹问题区域，核对后再提交。','info');
      }catch(e){if(current())showToast(e.message,'warning');}
      finally{repair.disabled=false;}
    };
    document.getElementById('pfReviewApply')?.addEventListener('click',async()=>{
      const field=document.getElementById('pfReviewAction'),value=field.value.trim();
      if(!value)return showToast('请先填写执行要求','warning');
      if(qc){
        try{await navigator.clipboard.writeText(value);showToast('已复制，可粘贴到局部修改','success');}
        catch{field.select();showToast('请按 Ctrl+C 复制所选建议','info');}
        return;
      }
      if(!check())return showToast('素材或设置已变化，请重新分析','warning');
      const s=pfStudioData();s[kind]=value;
      if(!s.batch&&!s.roles.length)s.roles=s.sources.map(()=>'product');
      pfStudioRender();pfUpdateSuiteControls();pfCloseTeam();
      pfPromptStatus('已采用'+label+'，点击 AI 帮写生成方案，或输入要求直接生图。','success');
    });
  }catch(e){
    if(visible())pfModal(title,`<p class="pf-team-error" role="alert">${pfEsc(e.name==='AbortError'?'看图超时，请稍后重试':e.message)}</p><p class="pf-team-help">未修改已有内容，未提交生图。</p>`);
  }finally{clearTimeout(timeout);pfStudioBusy=false;pfStudioRender();}
}

document.addEventListener('DOMContentLoaded',()=>{
  const host=document.createElement('details');host.id='pfStudio';
  document.getElementById('pfGoalOptions').after(host);
  pfStudioRender();
  const observe=new MutationObserver(pfStudioRender);
  for(const id of ['batchPanel','pfGoalOptions','previewGrid','fixedImgCount','batchImgCount','selectedImagesArea','batchImagesArea','fixedImageArea']){
    const el=document.getElementById(id);
    if(el)observe.observe(el,{childList:true,attributes:true,attributeFilter:['style']});
  }
  document.getElementById('pfCreativeGoal').addEventListener('change',pfStudioRender);
  const button=document.createElement('button');
  button.id='pfResultQC';button.type='button';button.className='btn-icon btn-example';button.textContent='AI 质检';button.hidden=true;
  document.getElementById('inpaintBtn').before(button);
  const img=document.getElementById('mainImage');
  const resolveTask=async src=>{
    if(!src)return;
    const id=await pfReferenceCache.get(src)||src.match(/^(?:https?:\/\/[^/]+)?\/media\/([\w-]+)$/)?.[1];
    return pfStudioTasks.get(id);
  };
  new MutationObserver(async()=>{
    const src=img.getAttribute('src');
    button.hidden=true;
    try{
      const id=await resolveTask(src);
      if(id&&img.getAttribute('src')===src&&img.style.display!=='none'){
        button.onclick=()=>pfStudioQC(id);button.hidden=false;
      }
    }catch{}
  }).observe(img,{attributes:true,attributeFilter:['src','style']});
});
