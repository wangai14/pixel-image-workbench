// Node credentials stay on the team server. Changing workspaces only stops GET-style status checks.
const pfVideo=(()=>{
  const $=id=>document.getElementById(id),e=pfEsc;
  const opts=(pairs,value)=>pairs.map(([id,label])=>`<option value="${e(id)}" ${value===id?'selected':''}>${e(label)}</option>`).join('');
  const post=(path,body)=>pfApi('/api/video/'+path,{method:'POST',body});
  const admin=()=>pfTeamState.user?.role==='admin';
  const error=err=>showToast(err.message||'视频请求失败','warning');
  let nodes=[],protocols={},page=1,open=false,submitting=false,version=0,watch=false,timer=0,polling=false;
  let jobs=[],owner='',uploadCache=new WeakMap();
  const current=()=>nodes.find(n=>n.id===$('pvNode').value);
  const wantsDirect=()=>current()?.museModels?.includes($('pvModel').value)&&$('pvMuseDirect').checked;
  function checkDirect(){
    const outdated=wantsDirect()&&current().supportsMuseDirect!==true;
    $('pvDirectWarning').hidden=!outdated;
    $('pvSubmit').disabled=!!outdated;
    return !outdated;
  }
  async function loadNodes(prefer){
    const before=pfTeamState.user?.id;
    const state=await pfApi('/api/video/nodes');
    if(before!==pfTeamState.user?.id||!Array.isArray(state.nodes))throw Error('视频配置读取失败，请刷新');
    nodes=state.nodes;protocols=state.protocols;
    const list=nodes.filter(n=>n.enabled);
    const selected=prefer||$('pvNode').value;
    const old=$('pvModel').value;
    $('pvNode').innerHTML=opts(list.map(n=>[n.id,n.name]),selected);
    $('pvSetup').hidden=!admin();
    $('pvMissing').hidden=!!list.length;
    $('pvMissing').textContent=admin()?'还没有启用的视频节点。先点「配置视频 API」，填写地址和密钥，再同步或手填模型。':'请联系管理员启用视频 API 节点。';
    paintNode(!prefer&&selected===$('pvNode').value?old:'');
  }
  function paintNode(keep){
    const n=current();
    $('pvModel').innerHTML=opts((n?.models||[]).map(id=>[id,id]),keep);
    $('pvForm').hidden=!n;
    paintCapabilities();
  }
  function paintCapabilities(){
    const n=current(),muse=n?.museModels?.includes($('pvModel').value);
    $('pvProtocol').textContent=muse?'Muse2API · 自动使用 size 传画幅，时长 1–30 秒。支持文生视频或单图参考，不指定尾帧。':n?protocols[n.protocol]:'';
    $('pvDuration').max=muse?'30':'60';
    $('pvMuseOptions').hidden=!muse;
    checkDirect();
    $('pvDuration').disabled=n?.protocol==='size';
    $('pvDurationLabel').hidden=n?.protocol==='size';
    const frames=n?.protocol==='json'&&!muse;
    $('pvMode').querySelector('[value="frames"]').disabled=!frames;
    if(!frames&&$('pvMode').value==='frames')$('pvMode').value='first';
    $('pvMode').querySelector('[value="first"]').textContent=muse?'图生视频 · 单图参考':'图生视频 · 首帧';
    $('pvFirstLabel').firstChild.textContent=muse?'参考图':'首帧';
    paintMode();
  }
  function paintMode(){
    const mode=$('pvMode').value;
    $('pvFirstLabel').hidden=mode==='text';
    $('pvLastLabel').hidden=mode!=='frames';
    $('pvFrameHelp').hidden=mode==='text';
    const count=$('pvBatch').checked?$('pvPrompt').value.split(/\r?\n/).filter(line=>line.trim()).length:1;
    $('pvSubmit').textContent='确认生成 · '+count+' 条';
    $('pvBatchHint').hidden=!$('pvBatch').checked;
  }
  async function settings(){
    if(!pfRequireLogin()||!admin())return;
    await loadNodes();
    pfModal('视频 API 设置',`<div class="pv-settings">
      <div class="ws-row"><label>选择视频节点<select id="pvEditNode"></select></label><button type="button" class="btn-cancel" id="pvNew">＋ 新增节点</button></div>
      <fieldset id="pvFields">
        <label>节点名称<input id="pvName" maxlength="60" placeholder="例如：我的视频服务"></label>
        <label>视频 API 基础地址<input id="pvBase" type="url" autocomplete="off" placeholder="https://你的服务域名/v1"></label>
        <label>视频 API 密钥<input id="pvKey" type="password" maxlength="4096" autocomplete="new-password"></label>
        <label>请求协议<select id="pvAdapter">${opts(Object.entries(protocols))}</select></label>
        <p class="pf-team-help">仅限公网 HTTPS。按节点文档选择协议；查询使用 GET /videos/{id}。模型同步只读 /models，不验证付费生成权限。</p>
        <div class="ws-row"><button id="pvCheck" type="button" class="btn-cancel">检测模型目录</button><button id="pvSync" type="button" class="btn-cancel">同步视频模型</button></div>
        <label>可选视频模型 · 每行一个 ID<textarea rows="4" id="pvModels" placeholder="可手动粘贴服务商提供的模型 ID"></textarea></label>
        <label>节点默认模型<select id="pvDefault"></select></label>
        <label class="pv-enabled"><input id="pvEnabled" type="checkbox">启用此节点供团队选择</label>
      </fieldset>
      <p id="pvFeedback" role="status"></p>
      <div class="ws-row"><button class="btn-save" id="pvSave" type="button">保存视频设置</button><button class="btn-cancel" type="button" data-team-action="close">关闭</button></div>
    </div>`);
    const fields=$('pvFields'),feedback=$('pvFeedback'),picker=$('pvEditNode'),key=$('pvKey');
    const models=()=>Array.from(new Set($('pvModels').value.split(/[\r\n,，]+/).map(x=>x.trim()).filter(Boolean)));
    const defaults=()=>{$('pvDefault').innerHTML=opts(models().map(id=>[id,id]),$('pvDefault').value);};
    const editing=()=>nodes.find(n=>n.id===picker.value);
    function fill(){
      const n=editing();
      $('pvName').value=n?.name||'';$('pvBase').value=n?.base||'';
      key.value='';key.placeholder=n?'已保存，留空保留；改地址须重填':'填写独立视频密钥';
      $('pvAdapter').value=n?.protocol||'json';$('pvEnabled').checked=n?.enabled??true;
      $('pvModels').value=n?.models.join('\n')||'';defaults();$('pvDefault').value=n?.models[0]||'';
      feedback.textContent='';
    }
    picker.innerHTML=opts([...nodes.map(n=>[n.id,n.name+(n.enabled?'':'（停用）')]),['','新节点']],current()?.id||nodes[0]?.id||'');
    fill();picker.onchange=fill;$('pvNew').onclick=()=>{picker.value='';fill();};
    $('pvModels').oninput=defaults;
    const revision=pfModalRevision;
    async function submit(kind){
      if(fields.disabled)return;
      const n=editing(),chosen=$('pvDefault').value;
      const data={id:n?.id,revision:n?.revision,name:$('pvName').value.trim(),baseUrl:$('pvBase').value.trim(),apiKey:key.value.trim(),protocol:$('pvAdapter').value,
        models:[...new Set([chosen,...models()].filter(Boolean))],enabled:$('pvEnabled').checked};
      const buttons=[fields,picker,$('pvNew'),$('pvSave')];
      for(const el of buttons)el.disabled=true;
      feedback.textContent=kind==='save'?'正在保存…':'正在读取模型目录…';
      try{
        if(kind==='save'){
          const saved=await post('nodes',data);
          key.value='';await loadNodes(saved.node.id);
          if(revision!==pfModalRevision)return;
          pfCloseTeam();showToast('视频节点已保存，无需再保存图片设置','success');
        }else{
          const result=await post('catalog',data);
          if(revision!==pfModalRevision)return;
          if(kind==='sync'&&result.models.length){
            $('pvModels').value=[...new Set([...models(),...result.models])].join('\n');defaults();
          }
          feedback.textContent='目录可访问，共 '+result.count+' 项，识别出 '+result.models.length+' 个候选视频模型。未验证可用账号或生成额度。'+
            (kind==='check'?'未更改模型列表。':result.models.length?'请核对候选项，选好默认模型后保存。':'未识别的模型请手动填写。');
        }
      }catch(err){feedback.textContent=err.message;}
      finally{for(const el of buttons)el.disabled=false;}
    }
    $('pvCheck').onclick=()=>submit('check');$('pvSync').onclick=()=>submit('sync');$('pvSave').onclick=()=>submit('save');
  }


  function markup(){
    return `<section data-screen="video" class="ws-grid" id="pvPane">
      <div class="ws-card">
        <div class="ws-row"><h3>视频生成设置</h3><button type="button" id="pvSetup">配置视频 API</button></div>
        <p class="ws-help" id="pvMissing" role="status">正在读取视频节点…</p>
        <div id="pvForm" hidden>
          <label>视频节点<select id="pvNode"></select></label>
          <label>生成模型<select id="pvModel"></select></label>
          <p class="ws-help" id="pvProtocol"></p>
          <fieldset id="pvParams">
            <label>素材模式<select id="pvMode"><option value="text">文生视频</option><option value="first">图生视频 · 首帧</option><option value="frames">首尾帧视频 · JSON 节点</option></select></label>
            <label id="pvFirstLabel" hidden>首帧<input type="file" id="pvFirst" accept="image/png,image/jpeg,image/webp"><img hidden alt="首帧预览" id="pvFirstView"></label>
            <label id="pvLastLabel" hidden>尾帧<input type="file" id="pvLast" accept="image/png,image/jpeg,image/webp"><img hidden alt="尾帧预览" id="pvLastView"></label>
            <p id="pvFrameHelp" class="ws-help" hidden>参考帧在确认后上传至团队素材。单张最多 9 MB，PNG、JPEG 或 WebP。</p>
            <div class="ws-row">
              <label>画面比例<select id="pvRatio"><option>9:16</option><option>16:9</option><option>1:1</option></select></label>
              <label>分辨率<select id="pvResolution"><option>480p</option><option selected>720p</option><option>1080p</option></select></label>
              <label id="pvDurationLabel">时长（秒）<input type="number" min="1" max="60" step="1" value="8" id="pvDuration"></label>
            </div>
            <div class="ws-row"><button id="pvUseScript" type="button">导入当前分镜</button><label class="ws-check"><input type="checkbox" id="pvBatch">按行批量</label></div>
            <p id="pvBatchHint" class="ws-help" hidden>每个非空行生成一条，共用相同参数和参考帧，每批最多 10 条。</p>
            <label>视频提示词<textarea id="pvPrompt" rows="6" maxlength="8000" placeholder="描述主体、镜头运动、场景变化，也可以从视频分镜页带入…"></textarea></label>
            <div id="pvMuseOptions" hidden>
              <label class="ws-check"><input type="checkbox" id="pvMuseDirect" checked>Muse · 仅回传成片</label>
              <p id="pvDirectWarning" class="pf-team-error" role="alert" hidden>当前后端尚未支持「仅回传成片」。请重启 PixelForge 后端并刷新页面。为避免重复付费，已暂停此模式的提交。</p>
              <p class="ws-help">额外请求上游省略文字进度，减少提前判定完成的情况。面板仍会查询任务进度。</p>
            </div>
            <p class="ws-help">请按服务商实际支持的时长、尺寸和模式选择。每条独立计费，价格以上游为准，不自动切换节点或重试。</p>
            <button type="button" id="pvSubmit" class="ws-primary">确认生成 · 1 条</button>
          </fieldset>
        </div>
        <p id="pvMsg" role="status"></p>
      </div>
      <div class="ws-card">
        <div class="ws-row"><h3>我的视频任务</h3><button id="pvReload" type="button">刷新记录</button></div>
        <div class="ws-row"><label class="ws-check"><input type="checkbox" id="pvAuto" checked>每 20 秒查询进度</label></div>
        <p class="ws-help">切换页面仅停止查询，上游仍可能计费。成片由节点保管，请及时下载。</p>
        <p class="ws-help" id="pvJobStatus" role="status"></p>
        <video controls playsinline hidden preload="none" id="pvPlayer"></video>
        <div id="pvJobs"></div>
        <div class="ws-row"><button type="button" id="pvPrev">上一页</button><span id="pvPage"></span><button type="button" id="pvNext">下一页</button></div>
      </div>
    </section>`;
  }
  const label={submitting:'提交中',running:'处理中',completed:'已生成',uncertain:'结果待确认',failed:'失败'};
  function paintJobs(){
    $('pvJobs').innerHTML=jobs.map(j=>{
      const path='/api/video/jobs/'+encodeURIComponent(j.id)+'/content';
      const done=j.status==='completed';
      return `<article>
        <div class="ws-row"><strong>${label[j.status]||'待核对'} ${j.status==='running'&&j.progress?j.progress+'%':''}</strong><small>${e(new Date(j.created).toLocaleString())}</small></div>
        <p>${e(j.prompt.slice(0,140))}</p>
        <small>${e(j.nodeName)} · ${e(j.model)} · ${e(j.ratio)} · ${e(j.resolution)} · ${j.duration?j.duration+' 秒':'节点时长'}${j.museDirect?' · 仅回传成片':''}</small>
        <small>任务 ID：${e(j.upstream||j.id)}</small>
        ${j.error?'<p class="pf-team-error">'+e(j.error)+'</p>':''}
        <div class="ws-row">${j.upstream&&['running','completed','failed','uncertain'].includes(j.status)?'<button type="button" data-query="'+e(j.id)+'">查询上游（不重投）</button>':''}
        ${done?'<button type="button" data-play="'+path+'">预览</button><a href="'+path+'?download" download>下载视频</a>':''}</div>
      </article>`;
    }).join('')||'<p class="ws-help">暂无记录。提交后可在此查看进度。</p>';
  }
  let listVersion=0;
  async function reload(){
    const seq=++listVersion;
    const r=await pfApi('/api/video/jobs?page='+page);
    if(!open||seq!==listVersion||owner!==pfTeamState.user?.id)return;
    jobs=r.jobs;$('pvPage').textContent='第 '+page+' 页';$('pvPrev').disabled=page===1;$('pvNext').disabled=!r.more;
    paintJobs();
  }
  async function refresh(id){
    const before=version;
    const {job}=await post('jobs/'+encodeURIComponent(id)+'/refresh',{});
    if(before!==version||!open||owner!==pfTeamState.user?.id)return;
    jobs=jobs.map(j=>j.id===id?job:j);paintJobs();
    $('pvJobStatus').textContent='已查询 · '+new Date().toLocaleTimeString();
  }
  let rotation=0;
  async function tick(){
    if(!open||!watch||polling||document.hidden||owner!==pfTeamState.user?.id)return;
    polling=true;
    try{
      if(jobs.some(j=>j.status==='submitting'))await reload();
      const pending=jobs.filter(j=>j.status==='running');
      if(pending.length)await refresh(pending[rotation++%pending.length].id);
    }catch(err){$('pvJobStatus').textContent=err.message+'，已暂停自动查询。';watch=$('pvAuto').checked=false;}
    finally{polling=false;}
  }
  function useScript(){
    const text=$('wsVideoOutput').value.trim()||$('wsVideoInput').value.trim();
    if(!text)throw Error('请先在视频分镜页填写需求或生成分镜');
    if($('pvPrompt').value.trim()&&!confirm('用当前分镜替换视频提示词？'))return false;
    $('pvPrompt').value=text;$('pvBatch').checked=false;
    $('pvRatio').value=$('wsRatio').value;$('pvDuration').value=$('wsDuration').value;paintMode();
    return true;
  }


  async function submit(){
    if(!pfRequireLogin()||submitting||!checkDirect())return;
    const n=current(),account=pfTeamState.user.id;
    const msg=$('pvMsg'),input=$('pvPrompt').value.trim(),mode=$('pvMode').value;
    const prompts=$('pvBatch').checked?input.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[input];
    const duration=n?.protocol==='size'?null:Number($('pvDuration').value);
    const files=(mode==='frames'?['pvFirst','pvLast']:mode==='first'?['pvFirst']:[]).map(k=>$(k).files[0]);
    const report=text=>{msg.textContent=text;};
    if(!n||!input||prompts.length>10)return report('请选择视频节点、输入提示词，每批最多 10 条。');
    const limit=Number($('pvDuration').max);
    if(duration!==null&&(!Number.isInteger(duration)||duration<1||duration>limit))return report('时长请填写 1–'+limit+' 整秒。');
    if(files.some(f=>!f||f.size>9*1024*1024||!['image/png','image/jpeg','image/webp'].includes(f.type)))return report('请补齐参考帧，支持 9 MB 内 PNG、JPEG、WebP。');
    const params={node:n.id,revision:n.revision,model:$('pvModel').value,ratio:$('pvRatio').value,resolution:$('pvResolution').value,duration,confirmed:true,referenceIds:[]};
    if(wantsDirect())params.museDirect=true;
    const summary=[n.name,params.model,params.ratio,params.resolution,duration?duration+' 秒':'节点时长',files.length+' 张参考帧'].join(' · ');
    if(!confirm('确认提交 '+prompts.length+' 条付费视频任务？\n'+summary+'\n提示词与已选帧将发送给该节点，费用以上游为准。'))return;
    submitting=true;
    const controls=['pvParams','pvSetup','pvNode','pvModel'].map($);
    controls.forEach(el=>el.disabled=true);
    let sent=0,posting=false;
    try{
      for(const file of files){
        report('正在上传参考帧…');
        if(!uploadCache.has(file))uploadCache.set(file,(await pfUpload(file)).id);
        params.referenceIds.push(uploadCache.get(file));
      }
      for(const prompt of prompts){
        if(account!==pfTeamState.user?.id)break;
        report('正在提交 '+(sent+1)+' / '+prompts.length);
        posting=true;
        const {job}=await post('jobs',{...params,prompt,requestKey:pfRandomKey()});
        posting=false;
        if(!['completed','running'].includes(job.status)){
          report('已受理 '+sent+' 条，已停止后续提交。'+(job.error||'请先核对任务记录。'));break;
        }
        sent++;report('已受理 '+sent+' / '+prompts.length+' 条，进度见任务记录。');
      }
    }catch(err){
      report('已受理 '+sent+' 条。'+(posting&&(!err.status||err.status>=500)?'提交结果待确认，请先核对任务和账单，避免重复付费。':err.message));
    }finally{
      submitting=false;controls.forEach(el=>el.disabled=false);
      if(open){page=1;reload().catch(error);}
    }
  }
  function reset(){
    if(submitting)return;
    for(const id of ['pvFirst','pvLast']){
      $(id).value='';
      const img=$(id+'View');if(img.src)URL.revokeObjectURL(img.src);
      img.removeAttribute('src');img.hidden=true;
    }
    $('pvPrompt').value='';$('pvMsg').textContent='';$('pvMode').value='text';$('pvBatch').checked=false;
    uploadCache=new WeakMap();paintMode();
  }
  function enter(name){
    open=name==='video';version++;
    clearInterval(timer);
    if(owner!==pfTeamState.user?.id){
      if(owner)reset();
      owner=pfTeamState.user?.id;page=1;jobs=[];paintJobs();
    }
    if(!open){
      const player=$('pvPlayer');if(player.hasAttribute('src')){player.removeAttribute('src');player.load();player.hidden=true;}
      return;
    }
    watch=$('pvAuto').checked;
    Promise.all([loadNodes(),reload()]).catch(error);
    timer=setInterval(tick,20000);
  }
  function mount(){
    const button=document.createElement('button');button.id='pvSettingsEntry';button.className='btn-cancel';button.type='button';button.textContent='视频 API 设置 · 节点与模型';
    $('pfTeamName').closest('.form-group').before(button);
    button.onclick=$('pvSetup').onclick=()=>settings().catch(error);
    $('pvNode').onchange=()=>paintNode();
    $('pvModel').onchange=paintCapabilities;
    $('pvMuseDirect').onchange=checkDirect;
    $('pvMode').onchange=$('pvBatch').onchange=$('pvPrompt').oninput=paintMode;
    $('pvUseScript').onclick=()=>{try{useScript();}catch(err){error(err);}};
    for(const id of ['pvFirst','pvLast'])$(id).onchange=()=>{
      const file=$(id).files[0],img=$(id+'View');if(img.src)URL.revokeObjectURL(img.src);
      img.hidden=!file;
      if(file)img.src=URL.createObjectURL(file);else img.removeAttribute('src');
    };
    $('pvSubmit').onclick=()=>submit().catch(error);
    $('pvPrev').onclick=()=>{page=Math.max(page-1,1);reload().catch(error);};
    $('pvNext').onclick=()=>{page++;reload().catch(error);};
    $('pvReload').onclick=()=>reload().catch(error);
    $('pvAuto').onchange=()=>{watch=$('pvAuto').checked;};
    $('pvPlayer').onerror=()=>{$('pvJobStatus').textContent='播放失败，请查询上游更新视频地址，或下载后播放。';};
    $('pvJobs').onclick=ev=>{
      const target=ev.target;
      if(target.dataset.query)refresh(target.dataset.query).catch(error);
      if(target.dataset.play){
        const player=$('pvPlayer');player.hidden=false;player.src=target.dataset.play;
        player.scrollIntoView({block:'nearest'});player.play().catch(()=>{});
      }
    };
  }
  return {mount,enter,markup,useScript,reset};
})();
