// Team catalog stores references to uploads, not copies of generated images.
const pfCatalog=(()=>{
  const $=id=>document.getElementById(id),esc=pfEsc;
  const warn=e=>showToast(e.message||'操作失败','warning');
  const media=id=>location.origin+'/media/'+encodeURIComponent(id);
  const ideas=[
    ['痛点噱头','从一个使用困扰切入，前景动作和商品特写给出回应，标题留在上方。'],
    ['日常随拍','自然窗光，真实居家使用动作，手机视角，保留生活痕迹。'],
    ['细节证据','斜侧光下展示可见工艺，以局部微距呼应完整商品，突出真实纹理。'],
    ['户外街拍','城市步道抓拍，自然使用动作，轻微低机位和纵深。'],
    ['场景对照','同款商品两种真实使用场景左右呼应，不做虚构功效对比。'],
    ['品牌大片','低饱和纯色影棚，轮廓光勾勒外形，大面积干净留白。'],
    ['俯拍搭配','俯拍构图，用少量场景道具提示用途，明确区分非随附配件。'],
    ['使用步骤','在一个画面内按动作顺序展示关键用法，不捏造功能。'],
    ['开箱视角','以第一人称取出商品的瞬间作为主视觉，不编造包装与赠品。'],
    ['促销海报','对角线强色块和大标题，只有提供真实优惠时才加入相应信息。']
  ];
  const btn=(key,name,primary=false)=>`<button type="button" data-cat="${key}" class="${primary?'ws-primary':''}">${name}</button>`;
  const modes={
    mix:ideas,
    headline:[['痛点问句','用一个具体的使用困扰提问。'],['细节直述','标题点明实拍可见的商品细节。'],['场景代入','标题写出使用时刻。'],['简短指令','用动词引导注意真实细节。']],
    scene:[['窗边','背景为清晨窗边。'],['影棚','背景为浅色无缝影棚。'],['露台','背景为开阔露台。'],['街景','背景为虚化街景。']]
  };
  const rules={
    mix:'',
    headline:'单变量测试：仅改变主标题，固定商品、模特、动作、背景、光线、镜头、排版和其他文案。',
    scene:'单变量测试：仅改变场景背景，固定商品、模特、动作、构图、光线方向、排版和文案。'
  };
  const directions=(axis='mix')=>modes[axis].map(([name,hint],i)=>`<label class="ws-check" title="${hint}"><input type="checkbox" value="${i}" ${i<3?'checked':''}>${name}</label>`).join('');
  function markup(){
    return `<section class="ws-grid" data-screen="catalog" id="pcRoot">
      <div class="ws-card">
        <div class="ws-row"><div class="ws-seg">${btn('product','商品档案')+btn('model','固定模特')}</div>${btn('new','＋ 新建档案',true)}</div>
        <input type="search" id="pcSearch" aria-label="搜索档案" placeholder="搜索名称或 SKU">
        <div id="pcList"></div>
        <p class="ws-help">团队共享上传素材及档案。只有创建人或管理员能编辑、移除。模特图请使用已获同意的素材。</p>
        <div class="ws-row">${btn('reload','刷新档案')}${btn('tasks','查看团队任务')}</div>
      </div>
      <div class="ws-card">
        <div class="ws-row"><h3>本次创作</h3>${btn('use','带入图生图 →')}</div>
        <div id="pcSelection"></div>
        <div class="ws-row"><h3>广告创意裂变</h3><small id="pcCount"></small></div>
        <label>测试方式<select id="pcAxis"><option value="mix">多方向创意</option><option value="headline">A/B · 只换标题</option><option value="scene">A/B · 只换背景</option></select></label>
        <div id="pcIdeas">${directions()}</div>
        <label>共同要求<textarea rows="3" id="pcBrief" maxlength="1200" placeholder="例如：面向泰国市场，突出袖口设计，不加价格或中文。"></textarea></label>
        <small id="pcOptions"></small>
        <div class="ws-row">${btn('local','本地起稿')+btn('ai','AI 看图规划',true)}</div>
        <p class="ws-help">至少选 2 个方向。A/B 用提示词约束变量，不保证像素一致。AI 规划会把所选图片与要求发给看图模型，可能计费；本地起稿不调用模型。确认前不生图。</p>
        <div id="pcDraft"></div>
        <div class="ws-row"><small id="pcSaveNote" role="status"></small>${btn('forget','清空草稿')}</div>
        <p role="status" id="pcStatus"></p>
      </div>
    </section>`;
  }
  let profiles=[],kind='product',chosen={},user,loading=0,draft=null,busy=false,go,replaceInput;
  const find=id=>profiles.find(p=>p.id===id);
  const byKind=k=>find(chosen[k]);
  function options(){
    const c=pfPromptContext(),ratio=c.aspectRatio==='auto'?'3:4':c.aspectRatio;
    const size=getResolvedImageSize(c.imageModel,ratio,c.resolution);
    return {model:c.imageModel,targetPlatform:c.targetPlatform||'auto',outputLanguage:c.outputLanguage,
      aspectRatio:size.ratio,resolution:c.resolution,size:size.size,...pfOutputOptions()};
  }
  function describe(o){
    return [pfTargetPlatformLabel(o.targetPlatform),pfOutputLanguageLabel(o.outputLanguage)||'遵循原文',o.model||'未配置模型',o.aspectRatio,o.resolution,o.size,o.output_format].join(' · ');
  }
  function count(){
    $('pcCount').textContent=selected().length+' / '+modes[$('pcAxis').value].length+' 个方向';
    $('pcOptions').textContent='沿用图片生成设置（自动比例按 3:4）：'+describe(options());
  }
  const selected=()=>Array.from($('pcIdeas').querySelectorAll('input:checked'),el=>modes[$('pcAxis').value][Number(el.value)]);
  function paint(){
    count();
    for(const k of ['product','model'])$('pcRoot').querySelector('[data-cat="'+k+'"]').setAttribute('aria-pressed',String(kind===k));
    const q=$('pcSearch').value.trim().toLowerCase();
    const rows=profiles.filter(p=>p.kind===kind&&(p.name+' '+p.sku).toLowerCase().includes(q));
    $('pcList').innerHTML=rows.map(p=>{
      const active=chosen[kind]===p.id;
      return `<article><button type="button" class="pc-item" aria-pressed="${active}" data-cat="select:${p.id}">
        <img loading="lazy" src="${media(p.refs[0].id)}" alt=""><span><strong>${esc(p.name)}</strong>
        <small>${esc(p.sku||p.author)} · ${p.refs.length} 图 ${p.dna?'· DNA':''}</small></span>${active?'✓':''}</button>
        ${p.owner===user||pfTeamState.user.role==='admin'?btn('edit:'+p.id,'编辑'):''}</article>`;
    }).join('')||`<p class="ws-help pc-empty">${q?'未找到匹配档案。':kind==='product'?'新建商品档案，上传实拍图或从图生图带入。':'新建模特档案后，选中即可搭配当前商品。'}</p>`;
    $('pcSelection').innerHTML=['product','model'].map(k=>{
      const p=byKind(k);
      return `<div><small>${k==='product'?'商品':'模特'}</small>${p?`<img src="${media(p.refs[0].id)}" alt=""><b>${esc(p.name)}</b>${btn('clear:'+k,'移除选择')}`:`<span>${k==='product'?'请先选择商品':'可选 · 选中后以模特图为人物与姿势参考'}</span>`}</div>`;
    }).join('');
  }
  function key(){return 'pf.adDraft.v1.'+user;}
  let ready=false;
  function persist(){
    if(!ready||!user||user!==pfTeamState.user?.id)return;
    const note=$('pcSaveNote');
    try{
      if(!draft||draft.done){
        sessionStorage.removeItem(key());note.textContent='';return;
      }
      const ids=['product','model'].map(k=>byKind(k)).filter(Boolean).map(p=>[p.kind,p.id,p.version??null]);
      const prompts=Array.from($('pcDraft').querySelectorAll('textarea'),e=>e.value);
      const checked=Array.from($('pcDraft').querySelectorAll('input'),e=>e.checked);
      const indices=Array.from($('pcIdeas').querySelectorAll('input:checked'),e=>e.value);
      const {common,options,brief,pending}=draft;
      sessionStorage.setItem(key(),JSON.stringify({ids,axis:$('pcAxis').value,indices,prompts,checked,common,options,brief,requestKey:pending?.requestKey}));
      note.textContent='当前标签页已暂存 · 刷新可恢复';
    }catch{note.textContent='草稿暂存失败，请先复制提示词';}
  }
  function restore(){
    if(ready)return;
    ready=true;
    try{
      const s=JSON.parse(sessionStorage.getItem(key()));
      if(!s)return;
      if(!Object.hasOwn(modes,s.axis)||!Array.isArray(s.ids)||!s.ids.length||
         s.ids.some(([k,id,v])=>find(id)?.kind!==k||(find(id).version??null)!==v))throw Error();
      chosen=Object.fromEntries(s.ids.map(([k,id])=>[k,id]));
      $('pcBrief').value=s.brief;
      $('pcAxis').value=s.axis;
      $('pcIdeas').innerHTML=directions(s.axis);
      $('pcIdeas').querySelectorAll('input').forEach(e=>e.checked=s.indices.includes(e.value));
      const picks=selected();
      if(picks.length<2||picks.length!==s.prompts.length||picks.length!==s.checked.length||typeof s.common!=='string')throw Error();
      draft={common:s.common,options:s.options,brief:s.brief,picks,images:selection().images,done:false};
      renderDraft(s.prompts);
      $('pcDraft').querySelectorAll('input').forEach((e,i)=>e.checked=s.checked[i]);
      if(s.requestKey){
        draft.pending=payload(s.requestKey);
        $('pcDraft').querySelector('[data-cat="submit"]').textContent='核对原请求';
      }
      updateLock();
      $('pcStatus').textContent=s.requestKey?'上次提交待确认，请先查看团队任务。':'已恢复上次草稿，请核对后提交。';
    }catch{
      clear();chosen={};
      $('pcStatus').textContent='档案已变化或暂存不可用，请检查团队任务后重新规划。';
    }
  }
  function clear(){
    draft=null;$('pcDraft').replaceChildren();persist();$('pcStatus').textContent='';
  }
  function discard(){
    return !draft||draft.done||confirm(draft.pending?'上次提交结果待确认，请先核对团队任务。仍要放弃本次核对并清空草稿吗？':'将替换当前创意草稿，继续吗？');
  }
  async function load(pick){
    const stamp=++loading;
    const data=await pfApi('/api/catalog');
    if(stamp!==loading||user!==pfTeamState.user?.id)return;
    profiles=data.profiles;restore();
    if(pick&&find(pick)){kind=find(pick).kind;chosen[kind]=pick;$('pcSearch').value='';}
    paint();
  }
  function enter(name){
    if(name!=='catalog')return;
    if(user!==pfTeamState.user.id){
      ready=false;user=pfTeamState.user.id;profiles=[];kind='product';chosen={};clear();
      $('pcAxis').value='mix';$('pcSearch').value=$('pcBrief').value='';$('pcIdeas').innerHTML=directions();
    }
    paint();
    if(!busy&&!draft)load().catch(warn);
  }
  function editor(p){
    const model=kind==='model',max=model?1:12,owner=user;
    let refs=p?p.refs.map(r=>({...r})):[],working=false;
    pfModal((p?'编辑':'新建')+(model?'固定模特':'商品档案'),`<div class="pf-team-form" id="pcForm">
      <label>名称<input type="text" id="pcName" maxlength="80" value="${esc(p?.name)}" placeholder="${model?'如：通勤街拍 · 侧身':'如：黑色百褶连衣裙'}"></label>
      ${model?'':`<label>SKU（选填）<input type="text" id="pcSku" maxlength="60" value="${esc(p?.sku)}"></label>`}
      <label>${model?'人物与姿势参考 · 1 张':'实拍图 · 首张为主图，最多 12 张'}<input type="file" accept="image/png,image/jpeg,image/webp" id="pcFile" ${model?'':'multiple'}></label>
      <button type="button" class="btn-cancel" id="pcImport">从图生图带入${model?'模特图':'商品及已确认 DNA'}</button>
      <div id="pcPics"></div>
      <label>${model?'模特与姿态说明':'真实卖点、颜色、尺码及限制'}<textarea id="pcNotes" rows="3" maxlength="1000">${esc(p?.notes)}</textarea></label>
      ${model?'':`<label>商品 DNA · 保存前核对<textarea rows="4" id="pcDNA" maxlength="1000" placeholder="保留领口、袖型、拼接位置等，勿添加未见的装饰。">${esc(p?.dna)}</textarea></label><button class="btn-cancel" type="button" id="pcAnalyze">AI 分析商品 DNA</button>`}
      <p class="pf-team-help">新增图片在保存或 AI 分析时上传至团队素材库。移除档案不会删除素材。</p>
      <div role="status" id="pcMsg"></div>
      <div class="pf-team-toolbar"><button type="button" id="pcSave" class="btn-save">保存档案</button>${p?'<button type="button" id="pcDelete" class="btn-cancel">移除档案</button>':''}</div>
    </div>`);
    const rev=pfModalRevision,valid=()=>rev===pfModalRevision&&owner===pfTeamState.user?.id;
    const reset=()=>{if(!model)$('pcDNA').value='';};
    const error=e=>{$('pcMsg').textContent=e.message;};
    function pictures(){
      $('pcPics').innerHTML=refs.map((r,i)=>`<figure><img src="${esc(r.id?media(r.id):r.src)}" alt="图 ${i+1}"><button type="button" aria-label="移除图 ${i+1}" data-remove="${i}">×</button>
      ${i?`<select aria-label="图 ${i+1} 用途"><option value="product">实拍</option><option value="detail" ${r.role==='detail'?'selected':''}>细节</option></select>`:model?'模特':'主图'}</figure>`).join('');
      $('pcPics').querySelectorAll('select').forEach((el,i)=>el.onchange=()=>{refs[i+1].role=el.value;reset();});
      $('pcPics').querySelectorAll('button').forEach(el=>el.onclick=()=>{
        refs.splice(Number(el.dataset.remove),1);if(refs.length&&!model)refs[0].role='product';reset();pictures();
      });
    }
    pictures();
    async function run(job){
      if(working||!valid())return;
      working=true;const controls=$('pcForm').querySelectorAll('input,textarea,button,select');
      controls.forEach(el=>el.disabled=true);$('pcMsg').textContent='正在处理…';
      try{await job();if(valid())$('pcMsg').textContent='';}
      catch(e){if(valid())error(e);}
      finally{working=false;controls.forEach(el=>el.disabled=false);}
    }
    $('pcFile').onchange=e=>{
      const files=Array.from(e.target.files);e.target.value='';
      if(!files.length)return;
      run(async()=>{
        if(files.length+refs.length>max)throw Error('最多 '+max+' 张，请先移除多余图片');
        if(files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>12*1024*1024))throw Error('仅支持单张最多 12 MB 的 PNG、JPEG、WebP');
        const added=await Promise.all(files.map(async f=>({src:await _readFileAsDataURL(f),role:kind})));
        if(!valid())return;
        if(added.some(r=>!r.src))throw Error('图片读取失败');
        refs.push(...added);reset();pictures();
      });
    };
    $('pcImport').onclick=()=>run(async()=>{
      if(currentMode==='batch_image'||!referenceImages.length)throw Error('请先在普通图生图上传素材并分配用途');
      const s=pfStudioData();
      const rows=referenceImages.map((src,i)=>({src,role:s.roles[i]||(model&&referenceImages.length===1?'model':'product')}))
        .filter(r=>model?r.role==='model':['product','detail'].includes(r.role));
      if(!rows.length||rows.length>max)throw Error('请在创作助手中正确标记商品或单张模特图');
      if(refs.length&&!confirm('替换本档案的参考图和 DNA？'))return;
      refs=rows;if(!model){refs[0].role='product';$('pcDNA').value=s.dna;}
      pictures();
    });
    async function uploaded(){
      if(!refs.length)throw Error('请先添加图片');
      const images=[];
      for(const r of refs){
        if(!valid())throw Error('操作已取消');
        r.id=r.id||await pfReferenceId(r.src);
        images.push({id:r.id,role:r.role});
      }
      return images;
    }
    if(!model)$('pcAnalyze').onclick=()=>run(async()=>{
      if(!confirm('将所选图片上传至团队并发送给看图模型，替换 DNA 草稿，可能产生文字费用。继续吗？'))return;
      const images=await uploaded();if(!valid())return;
      const r=await pfApi('/api/studio/review',{method:'POST',body:{kind:'dna',images,prompt:$('pcNotes').value}});
      if(valid()&&r.action)$('pcDNA').value=r.action;
    });
    function save(remove=false){
      if(!discard()||remove&&!confirm('从团队移除档案？上传素材与历史任务保留。'))return;
      run(async()=>{
        const name=$('pcName').value.trim();if(!remove&&!name)throw Error('请填写档案名称');
        const body=remove?{id:p.id,name:p.name,version:p.version,kind,remove}:{name,id:p?.id,version:p?.version,kind,sku:$('pcSku')?.value,notes:$('pcNotes').value,dna:$('pcDNA')?.value,refs:await uploaded()};
        if(!valid())return;
        const r=await pfApi('/api/catalog',{method:'POST',body});
        if(!valid())return;
        pfCloseTeam();clear();showToast(remove?'已移除档案':'已保存并选中','success');load(r.id).catch(warn);
      });
    }
    $('pcSave').onclick=()=>save();
    if(p)$('pcDelete').onclick=()=>save(true);
  }

  function selection(){
    const product=byKind('product'),model=byKind('model');
    if(!product)throw Error('请先新建或选择商品档案');
    const images=[...product.refs,...(model?.refs||[])];
    if(images.length>12)throw Error('商品与模特合计最多 12 张，请减少商品参考图');
    if(new Set(images.map(r=>r.id)).size!==images.length)throw Error('商品与模特请使用不同图片');
    const studio={roles:images.map(r=>r.role),dna:product.dna,layout:'',skill:model?'fashion':'auto'};
    const brief=['商品：'+product.name,product.notes,model?'保留模特参考的人物与姿态，只替换商品。'+model.notes:'',$('pcBrief').value.trim()].filter(Boolean).join('\n');
    return {images,studio,brief,model};
  }
  async function transfer(text){
    const {images,studio,brief,model}=selection();
    if((referenceImages.length||$('prompt').value.trim())&&!confirm('用所选素材和要求替换普通图生图草稿？批量素材与已提交任务保留。'))return;
    const content=[brief,text].filter(Boolean).join('\n'),limit=$('prompt').maxLength;
    if(limit>0&&content.length>limit)throw Error('提示词过长，请精简后再带入');
    const sources=images.map(r=>media(r.id)),owner=user;
    const metas=await Promise.all(sources.map(s=>safeReadImageMeta(s)));
    if(owner!==pfTeamState.user?.id||$('pcRoot').hidden)return;
    if(metas.some(m=>!m.width))throw Error('图片读取失败，请检查团队素材');
    pfPromptDraft=pfPromptUndo=pfSuiteReady=pfHookAdoption=null;
    referenceImages=sources;referenceFiles=sources.map(()=>null);referenceImageMetas=metas;
    renderPreviews();updateTabs('i2i');
    $('pfCreativeGoal').value=model?'tryon':'marketing';
    $('pfCreativeGoal').dispatchEvent(new Event('change',{bubbles:true}));
    pfStudioRestore(studio);$('pfStudio').open=true;
    replaceInput('prompt',content);
    go('image');pfPromptStatus('已带入商品与参考分工，请核对后再生成。','success');
  }
  async function plan(ai){
    const {images,studio,brief}=selection(),picks=selected(),o=options();
    if(picks.length<2)throw Error('请至少选择两个创意方向');
    if(!discard())return;
    const axis=$('pcAxis').value;
    const common=[brief,rules[axis],'实拍商品为准，保留结构、颜色、标识和材质；不虚构价格、功效、认证或赠品。'+
      '平台：'+pfTargetPlatformLabel(o.targetPlatform)+'。画面文字：'+(pfOutputLanguageLabel(o.outputLanguage)||'遵循原文')+'，无字要求优先。',pfStudioBlock(studio,PF_STUDIO.roles)].join('\n');
    let prompts=picks.map(([name,hint])=>name+'：'+hint);
    if(ai){
      if(!pfTeamState.textModel)throw Error('请先配置支持看图的文字模型');
      if(!confirm('发送 '+images.length+' 张参考图与商品说明，规划 '+picks.length+' 个创意？仅调用文字模型，可能计费。'))return;
      $('pcStatus').textContent='正在看图规划广告…';
      const result=await pfApi('/api/workspace/assist',{method:'POST',body:{mode:'variants',images,prompt:common,
        axis,directions:prompts,targetPlatform:o.targetPlatform,outputLanguage:o.outputLanguage}});
      if(user!==pfTeamState.user?.id)return;
      prompts=result.variants;
      if(!Array.isArray(prompts)||prompts.length!==picks.length)throw Error('未收到完整的创意方案');
    }
    draft={common,images,options:o,picks,brief:$('pcBrief').value,done:false};
    renderDraft(prompts);
    $('pcStatus').textContent='请核对创意和公共要求，可逐条编辑或取消勾选。';
  }
  function renderDraft(prompts){
    const {picks,options:o,common}=draft;
    $('pcDraft').innerHTML=`<details><summary>共同要求与商品约束 · 每张自动附带</summary><p>${esc(common)}</p></details>
      ${prompts.map((v,i)=>`<article><div class="ws-row"><label class="ws-check"><input type="checkbox" checked>${picks[i][0]}</label>${btn('single:'+i,'单张带入')}</div>
      <textarea rows="4" maxlength="1600" aria-label="${picks[i][0]}提示词">${esc(v)}</textarea></article>`).join('')}
      <small>按勾选方向各生成 1 张。${esc(describe(o))}。确认后提交。</small>
      ${btn('submit','确认并批量生成',true)}`;

  }
  function getPrompt(i){
    const text=$('pcDraft').querySelectorAll('textarea')[i].value.trim();
    if(!text)throw Error('请填写「'+draft.picks[i][0]+'」的提示词');
    return text;
  }
  function payload(requestKey){
    const prompts=draft.picks.flatMap(([name],i)=>$('pcDraft').querySelectorAll('input')[i].checked?[{name,prompt:getPrompt(i)+'\n'+draft.common}]:[]);
    return {...draft.options,kind:'variants',referenceIds:draft.images.map(r=>r.id),prompts,requestKey};
  }
  async function submit(){
    if(!draft||draft.done)return;
    if(!pfTeamState.configured)throw Error('请先配置图片 API');
    const reconciling=!!draft.pending;
    if(!draft.pending){
      const request=payload(pfRandomKey()),{prompts}=request;
      if(prompts.length<2)throw Error('批量最少两张；一张请点「单张带入」');
      if(JSON.stringify(options())!==JSON.stringify(draft.options))throw Error('图片设置已变更，请重新规划或恢复原设置');
      if(!confirm('确认提交 '+prompts.length+' 张付费图片？\n'+describe(draft.options)+'\n'+prompts.map(p=>p.name).join('、')+'\n结果在「团队任务」中查看。'))return;
      draft.pending=request;persist();
    }else if(!confirm('将按相同请求编号核对，若此前未被受理则会提交原任务。继续吗？'))return;
    const d=draft;
    $('pcStatus').textContent='正在提交整组任务…';
    try{
      const r=await pfApi('/api/tasks/suite',{method:'POST',body:d.pending});
      if(d!==draft||user!==pfTeamState.user?.id)return;
      if(r.tasks?.length!==d.pending.prompts.length)throw Error('返回信息不完整');
      d.done=true;
      $('pcStatus').textContent='已提交 '+r.tasks.length+' 张，请到「团队任务」查看进度和结果。';
      $('pcDraft').querySelector('[data-cat="submit"]').textContent='已提交';
      showToast('已提交，请在团队任务查看','success');
    }catch(e){
      if(d!==draft||user!==pfTeamState.user?.id)return;
      if(!reconciling&&e.status>=400&&e.status<500)d.pending=null;
      else{
        $('pcDraft').querySelector('[data-cat="submit"]').textContent='核对原请求';
        throw Error('受理状态待确认。请先查看团队任务，再用原请求核对。');
      }
      throw e;
    }
  }
  function updateLock(){
    const pending=!!draft?.pending;
    $('pcRoot').querySelectorAll('button,textarea,input,select').forEach(el=>{
      el.disabled=busy||pending&&el.closest('#pcDraft')&&!(el.dataset.cat==='submit'&&!draft.done||el.dataset.cat?.startsWith('single:'));
    });
  }
  async function action(key,arg){
    if(key==='tasks')return pfShowTasks();
    if(['product','model'].includes(key)){kind=key;$('pcSearch').value='';paint();return;}
    if(key==='edit'||key==='new')return editor(key==='edit'?find(arg):null);
    if(key==='use')return transfer();
    if(key==='single')return transfer(getPrompt(Number(arg)));
    if(key==='local'||key==='ai')return plan(key==='ai');
    if(key==='submit')return submit();
    if(!discard())return;
    clear();
    if(key==='forget'){$('pcBrief').value='';return;}
    if(key==='reload')return load();
    if(key==='select')chosen[kind]=chosen[kind]===arg?'':arg;
    if(key==='clear')chosen[arg]='';
    paint();
  }
  function mount(show,replace){
    go=show;replaceInput=replace;
    $('pcSearch').oninput=paint;
    $('pcDraft').addEventListener('input',persist);
    $('pcDraft').addEventListener('change',persist);
    $('pcAxis').onchange=()=>{
      if(!discard()){$('pcAxis').value=Object.keys(modes).find(k=>modes[k].includes(draft.picks[0]));return;}
      clear();$('pcIdeas').innerHTML=directions($('pcAxis').value);count();
    };
    $('pcBrief').oninput=()=>{
      if(!draft)return;
      if(!discard())$('pcBrief').value=draft.brief;
      else clear();
    };
    $('pcIdeas').onchange=e=>{
      if(!discard())e.target.checked=!e.target.checked;
      else clear();
      count();
    };
    $('pcRoot').addEventListener('click',async e=>{
      const code=e.target.closest('button')?.dataset.cat;
      if(!code||busy||!pfRequireLogin()||pfTeamState.user.id!==user)return;
      busy=true;updateLock();
      try{await action(...code.split(':'));}
      catch(e){$('pcStatus').textContent=e.message;warn(e);}
      finally{busy=false;updateLock();persist();}
    });
  }
  return {markup,enter,mount};
})();
