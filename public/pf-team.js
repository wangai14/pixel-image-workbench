/* Original PixelForge UI integration. Service credentials never enter browser storage. */
var pfTeamState = { user: null, csrf: '', configured: false, preview: location.pathname === '/preview' };
var pfSharedAssets = [];
var pfReferenceCache = new Map();
var pfNodeCheckResult = null, pfNodeChecking = false, pfNodeRevision = 0;
var pfModelScope = '', pfSyncingModels = false;
var pfSavedTextSettings = null, pfTextBusy = false;
var pfPoolChecks=new Map(),pfPoolChecking=new Set(),pfPoolSaving=false;
var pfPromptDraft=null,pfPromptUndo=null,pfPromptRequest=null;
var pfPlatformScope=null,pfLanguageScope=null,pfGoalScope=null,pfGridPickers=new Set();
function pfModelName(value) { return typeof value==='string'&&/^[a-zA-Z0-9._:/-]{1,120}$/.test(value); }
function pfImageProtocolLabel(protocol){return protocol==='gemini'?'Gemini / CPA':protocol==='openai-images'?'OpenAI 图片接口':'自动识别模型';}
function pfDefaultModelScope() {
  return pfTeamState.user&&!pfTeamState.preview?[pfTeamState.user.id,pfTeamState.baseUrl].join('|'):'';
}
function pfSavedDefaultModel() {
  const scope=pfDefaultModelScope();if(!scope)return '';
  try{
    const saved=JSON.parse(localStorage.getItem('pf_team_model_default'));
    const ids=[pfTeamState.model,...(Array.isArray(pfTeamState.imageModels)?pfTeamState.imageModels:[])];
    return saved?.scope===scope&&pfModelName(saved.model)&&ids.includes(saved.model)?saved.model:'';
  }catch{return '';}
}
function pfRenderModelDefault() {
  const controls=document.getElementById('pfModelDefaultControls');if(!controls)return;
  controls.hidden=!pfTeamState.user||pfTeamState.preview||!pfTeamState.configured;
  if(controls.hidden)return;
  const name=document.getElementById('pfModelDefaultName'),button=document.getElementById('pfSetDefaultModel');
  name.textContent=DEFAULT_MODEL;name.title=DEFAULT_MODEL;
  button.disabled=!pfModelName(selectedModel?.baseValue)||selectedModel.baseValue==='team-image'||selectedModel.baseValue===DEFAULT_MODEL;
  button.textContent=selectedModel?.baseValue===DEFAULT_MODEL?'已是默认':'设为默认';
  document.getElementById('pfResetDefaultModel').hidden=!pfSavedDefaultModel();
}
function pfSaveModelDefault() {
  if(!pfRequireLogin()||!pfTeamState.configured)return;
  const model=selectedModel?.baseValue;
  if(!pfModelName(model)||model==='team-image'||!getAllModels('gpt25').some(m=>m.baseValue===model))return;
  try{localStorage.setItem('pf_team_model_default',JSON.stringify({scope:pfDefaultModelScope(),model}));}
  catch{showToast('浏览器无法保存默认模型，请检查存储权限后重试。','error');return;}
  pfSyncModels();showToast('已将 '+model+' 设为此账号在当前浏览器的默认模型。','success');
}
function pfResetModelDefault() {
  if(!pfRequireLogin()||!pfSavedDefaultModel())return;
  try{
    localStorage.setItem('pf_team_model_choice',JSON.stringify({scope:pfModelScope,model:pfTeamState.model}));
    localStorage.removeItem('pf_team_model_default');
  }catch{showToast('浏览器无法保存默认模型，请检查存储权限后重试。','error');return;}
  pfModelScope='';pfSyncModels();showToast('已恢复使用团队默认模型。','success');
}
function pfRememberModel(model) {
  if(!pfSyncingModels&&pfTeamState.configured&&pfModelScope&&model!=='team-image'){
    try{localStorage.setItem('pf_team_model_choice',JSON.stringify({scope:pfModelScope,model}));}catch{}
  }
  pfRenderModelDefault();
}
function pfSyncModels() {
  const logged=pfTeamState.user&&!pfTeamState.preview;
  const teamDefault=logged&&pfModelName(pfTeamState.model)?pfTeamState.model:'team-image';
  const ids=[...new Set([teamDefault,...(logged&&Array.isArray(pfTeamState.imageModels)?pfTeamState.imageModels:[])])].filter(pfModelName);
  const savedDefault=pfSavedDefaultModel(),defaultModel=savedDefault||teamDefault;
  const scope=logged?[pfTeamState.user.id,pfTeamState.baseUrl,teamDefault].join('|'):'';
  let choice=scope===pfModelScope?selectedModel?.baseValue:'';
  if(!ids.includes(choice)){
    if(savedDefault)choice=savedDefault;
    else try{const saved=JSON.parse(localStorage.getItem('pf_team_model_choice'));if(saved?.scope===scope)choice=saved.model;}catch{}
  }
  if(!ids.includes(choice))choice=defaultModel;
  pfModelScope=scope;DEFAULT_MODEL=defaultModel;currentProvider='gpt25';
  const provider=getProviderData('gpt25');provider.defaultModel=defaultModel;
  provider.groups=[{group:'当前节点的生图模型',models:ids.map(id=>({label:id==='team-image'?'自有 API':id,baseValue:id,tag:id===defaultModel?'默认':'',variants:{'1K':id,'2K':id,'4K':id}}))}];
  pfSyncingModels=true;
  try{applyModel(findModelByBaseValue(choice,'gpt25').model);}finally{pfSyncingModels=false;}
}
function pfModelSuggestions(models) {
  const list=document.getElementById('pfModelSuggestions');list.replaceChildren();
  for(const model of models.filter(pfModelName)){const option=document.createElement('option');option.value=model;list.append(option);}
}
function pfInitRatioPicker(opts){
  return pfInitGridPicker({...opts,triggerIconId:'pfRatioTriggerIcon',columns:2,popupWidth:352,optionClass:'pf-ratio-option',drawIcon(icon,option){
    const [width,height]=option.value.split(':').map(Number),longest=Math.max(width,height)||1;icon.className='pf-ratio-icon';
    icon.style.setProperty('--pf-ratio-width',Math.round(14*width/longest)+'px');icon.style.setProperty('--pf-ratio-height',Math.round(14*height/longest)+'px');
  }});
}
function pfInitGridPicker(opts){
  const picker=document.getElementById(opts.pickerId),trigger=document.getElementById(opts.triggerId),menu=document.getElementById(opts.dropdownId);
  const name=document.getElementById(opts.nameId),hidden=document.getElementById(opts.hiddenId),triggerIcon=document.getElementById(opts.triggerIconId);
  let options=opts.options,current=opts.defaultValue,columns=opts.columns;
  document.body.append(menu);menu.classList.add('pf-grid-dropdown');
  function render(){
    menu.replaceChildren();
    for(const option of options){
      const button=document.createElement('button');button.type='button';button.className='pf-grid-option '+opts.optionClass;button.dataset.value=option.value;
      button.setAttribute('role','option');button.setAttribute('aria-selected',String(option.value===current));button.tabIndex=option.value===current?0:-1;
      const icon=document.createElement('span');icon.setAttribute('aria-hidden','true');opts.drawIcon(icon,option);
      const label=document.createElement('span');label.textContent=option.label;button.append(icon,label);menu.append(button);
    }
  }
  function close(restoreFocus=false){
    menu.hidden=true;picker.classList.remove('open');trigger.setAttribute('aria-expanded','false');
    if(restoreFocus)trigger.focus();
  }
  function apply(value){
    const option=options.find(item=>item.value===value)||options.find(item=>item.value===opts.defaultValue)||options[0];if(!option)return;
    current=option.value;hidden.value=current;name.textContent=option.label;opts.drawIcon(triggerIcon,option);render();
    if(opts.onChange)opts.onChange(current);if(opts.hiddenId==='ratio')updateResolvedSizeHint();
  }
  function open(focusOption=false){
    for(const other of pfGridPickers)if(other!==close)other();
    for(const other of document.querySelectorAll('.custom-picker.open'))if(other!==picker)other.classList.remove('open');
    columns=Math.min(opts.columns,window.innerWidth<440?2:window.innerWidth<680?3:opts.columns);
    const rect=trigger.getBoundingClientRect(),width=Math.min(opts.popupWidth,Math.max(1,window.innerWidth-24)),rows=Math.ceil(options.length/columns);
    const desiredHeight=rows*40+Math.max(0,rows-1)*2+14,below=window.innerHeight-rect.bottom-18,above=rect.top-18;
    const upwards=below<desiredHeight&&above>below,height=Math.min(desiredHeight,Math.max(40,upwards?above:below));
    menu.style.width=width+'px';menu.style.maxHeight=height+'px';menu.style.gridTemplateColumns='repeat('+columns+', minmax(0, 1fr))';
    menu.style.left=Math.max(12,Math.min(rect.left,window.innerWidth-width-12))+'px';
    menu.style.top=Math.max(12,Math.min(upwards?rect.top-6-height:rect.bottom+6,window.innerHeight-height-12))+'px';
    menu.hidden=false;picker.classList.add('open');trigger.setAttribute('aria-expanded','true');
    if(focusOption)(menu.querySelector('[aria-selected="true"]')||menu.firstElementChild)?.focus();
  }
  picker._setValue=apply;
  picker._updateOptions=(next,value)=>{close();options=next;apply(value);};
  trigger.addEventListener('click',event=>{event.stopPropagation();if(menu.hidden)open();else close();});
  trigger.addEventListener('keydown',event=>{
    if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();open(true);}
    if(event.key==='Escape'){event.preventDefault();close(true);}
  });
  menu.addEventListener('click',event=>{
    const button=event.target.closest('[role="option"]');if(!button)return;apply(button.dataset.value);close(true);
  });
  menu.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();close(true);return;}
    if(event.key==='Tab'){close(true);return;}
    const buttons=[...menu.querySelectorAll('[role="option"]')],index=buttons.indexOf(document.activeElement);
    const steps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns};let next;
    if(event.key==='Home')next=0;else if(event.key==='End')next=buttons.length-1;
    else if(Object.hasOwn(steps,event.key))next=(Math.max(0,index)+steps[event.key]+buttons.length)%buttons.length;
    else if(['Enter',' '].includes(event.key)&&index>=0){event.preventDefault();apply(buttons[index].dataset.value);close(true);return;}
    if(next!==undefined){event.preventDefault();buttons[next]?.focus();}
  });
  document.addEventListener('click',event=>{if(!menu.hidden&&!picker.contains(event.target)&&!menu.contains(event.target))close();},true);
  document.addEventListener('focusin',event=>{if(!menu.hidden&&!picker.contains(event.target)&&!menu.contains(event.target))close();});
  document.addEventListener('scroll',event=>{if(!menu.hidden&&!menu.contains(event.target))close();},true);
  window.addEventListener('resize',()=>close());
  pfGridPickers.add(close);apply(current);close();
}
function pfCurrentTargetPlatform(){
  const value=document.getElementById('targetPlatform')?.value;
  return PF_TARGET_PLATFORMS.some(platform=>platform.value===value)?value:'auto';
}
function pfTargetPlatformLabel(value){return PF_TARGET_PLATFORMS.find(platform=>platform.value===value)?.label||'智能匹配';}
function pfSyncPlatform(){
  const picker=document.getElementById('pfPlatformPicker');if(!picker?._setValue)return;
  const scope=pfTeamState.user&&!pfTeamState.preview?pfTeamState.user.id:'';if(scope===pfPlatformScope)return;
  pfPlatformScope=scope;let value='auto';
  if(scope)try{const saved=localStorage.getItem('pf_target_platform:'+scope);if(PF_TARGET_PLATFORMS.some(platform=>platform.value===saved))value=saved;}catch{}
  picker._setValue(value);
}
function pfInitPlatformPicker(){
  pfInitGridPicker({pickerId:'pfPlatformPicker',triggerId:'pfPlatformPickerTrigger',dropdownId:'pfPlatformPickerDropdown',nameId:'pfPlatformPickerName',hiddenId:'targetPlatform',triggerIconId:'pfPlatformTriggerIcon',options:PF_TARGET_PLATFORMS,defaultValue:'auto',columns:5,popupWidth:648,optionClass:'pf-platform-option',drawIcon(icon,option){
    icon.className='pf-platform-icon';icon.textContent=option.icon;icon.style.setProperty('--pf-platform-color',option.color);
  },onChange(value){
    if(pfTeamState.user&&!pfTeamState.preview)try{localStorage.setItem('pf_target_platform:'+pfTeamState.user.id,value);}catch{}
  }});
  pfSyncPlatform();
}
function pfCurrentOutputLanguage(){
  const value=document.getElementById('outputLanguage')?.value;
  return PF_OUTPUT_LANGUAGES.some(language=>language.value===value)?value:'ja';
}
function pfOutputLanguageLabel(value){return PF_OUTPUT_LANGUAGES.find(language=>language.value===value)?.label||'遵循原文';}
function pfSyncLanguage(){
  const picker=document.getElementById('pfLanguagePicker');if(!picker?._setValue)return;
  const scope=pfTeamState.user&&!pfTeamState.preview?pfTeamState.user.id:'';if(scope===pfLanguageScope)return;
  pfLanguageScope=scope;let value='ja';
  if(scope)try{const saved=localStorage.getItem('pf_output_language:'+scope);if(PF_OUTPUT_LANGUAGES.some(language=>language.value===saved))value=saved;}catch{}
  picker._setValue(value);
}
function pfDrawLanguageFlag(icon,option){
  // Static vector flags stay readable on Windows, without fonts or external image requests.
  const flags={
    cn:'<path fill="#ee1c25" d="M0 0h24v24H0z"/><path fill="#ffde00" d="m7 4 1 3h3L8.6 9l1 3L7 10l-2.6 2 1-3L3 7h3zm7-1 .5 1.5H16l-1.2 1 .5 1.5L14 6l-1.3 1 .5-1.5-1.2-1h1.5zm4 4 .5 1.5H20l-1.2 1 .5 1.5L18 10l-1.3 1 .5-1.5-1.2-1h1.5zm0 6 .5 1.5H20l-1.2 1 .5 1.5L18 16l-1.3 1 .5-1.5-1.2-1h1.5zm-4 4 .5 1.5H16l-1.2 1 .5 1.5L14 20l-1.3 1 .5-1.5-1.2-1h1.5z"/>',
    gb:'<path fill="#012169" d="M0 0h24v24H0z"/><path stroke="white" stroke-width="5" d="m0 0 24 24M24 0 0 24"/><path stroke="#c8102e" stroke-width="2" d="m0 0 24 24M24 0 0 24"/><path stroke="white" stroke-width="8" d="M12 0v24M0 12h24"/><path stroke="#c8102e" stroke-width="4" d="M12 0v24M0 12h24"/>',
    jp:'<path fill="white" d="M0 0h24v24H0z"/><circle fill="#bc002d" cx="12" cy="12" r="5.2"/>',
    kr:'<path fill="white" d="M0 0h24v24H0z"/><circle fill="#cd2e3a" cx="12" cy="12" r="5"/><path fill="#0047a0" d="M7 12a5 5 0 0 0 10 0c0 3-5 3-5 0s-5-3-5 0"/><g stroke="#222" stroke-width="1.1"><path d="m3 7 3-3M4 8l3-3M5 9l3-3M16 18l3-3m-2 4 3-3m-2 4 3-3M4 16l3 3m-4-2 3 3M17 4l3 3m-4-2 3 3"/></g>',
    de:'<path d="M0 0h24v8H0z"/><path fill="#d00" d="M0 8h24v8H0z"/><path fill="#ffce00" d="M0 16h24v8H0z"/>',
    fr:'<path fill="#002395" d="M0 0h8v24H0z"/><path fill="white" d="M8 0h8v24H8z"/><path fill="#ed2939" d="M16 0h8v24h-8z"/>',
    ae:'<path fill="#00732f" d="M0 0h24v8H0z"/><path fill="white" d="M0 8h24v8H0z"/><path d="M0 16h24v8H0z"/><path fill="#f00" d="M0 0h7v24H0z"/>',
    ru:'<path fill="white" d="M0 0h24v8H0z"/><path fill="#0039a6" d="M0 8h24v8H0z"/><path fill="#d52b1e" d="M0 16h24v8H0z"/>',
    th:'<path fill="#a51931" d="M0 0h24v24H0z"/><path fill="#f4f5f8" d="M0 4h24v16H0z"/><path fill="#2d2a4a" d="M0 8h24v8H0z"/>',
    id:'<path fill="#e70011" d="M0 0h24v12H0z"/><path fill="white" d="M0 12h24v12H0z"/>',
    vn:'<path fill="#da251d" d="M0 0h24v24H0z"/><path fill="#ff0" d="m12 5 1.6 5h5.3l-4.3 3.1 1.6 5L12 15l-4.2 3.1 1.6-5L5.1 10h5.3z"/>',
    my:'<path fill="white" d="M0 0h24v24H0z"/><path stroke="#cc0001" stroke-width="2" d="M0 1h24M0 5h24M0 9h24M0 13h24M0 17h24M0 21h24"/><path fill="#010066" d="M0 0h14v14H0z"/><circle fill="#fc0" cx="7" cy="7" r="4"/><circle fill="#010066" cx="8.5" cy="6.5" r="3.5"/><path fill="#fc0" d="m11 4 .6 2h2l-1.6 1.2.6 2L11 8l-1.6 1.2.6-2L8.4 6h2z"/>',
    es:'<path fill="#aa151b" d="M0 0h24v24H0z"/><path fill="#f1bf00" d="M0 6h24v12H0z"/><path fill="#aa151b" d="M7 10h4v5H7z"/><path fill="#eee" d="M8 11h2v2H8z"/>',
    pt:'<path fill="#006600" d="M0 0h10v24H0z"/><path fill="#f00" d="M10 0h14v24H10z"/><circle fill="#ff0" cx="10" cy="12" r="4.5"/><path fill="white" stroke="#c00" stroke-width="1.5" d="M7.5 9h5v5l-2.5 2-2.5-2z"/><path fill="#003399" d="M9 10h2v4H9z"/>',
    br:'<path fill="#009b3a" d="M0 0h24v24H0z"/><path fill="#ffdf00" d="m12 3 11 9-11 9L1 12z"/><circle fill="#002776" cx="12" cy="12" r="5"/><path fill="none" stroke="white" stroke-width="1.2" d="M7.5 10.5q5-1 9 4"/>'
  };
  icon.className='pf-language-flag';icon.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" focusable="false" aria-hidden="true">'+flags[option.flag]+'</svg>';
}
function pfInitLanguagePicker(){
  pfInitGridPicker({pickerId:'pfLanguagePicker',triggerId:'pfLanguagePickerTrigger',dropdownId:'pfLanguagePickerDropdown',nameId:'pfLanguagePickerName',hiddenId:'outputLanguage',triggerIconId:'pfLanguageTriggerIcon',options:PF_OUTPUT_LANGUAGES,defaultValue:'ja',columns:4,popupWidth:600,optionClass:'pf-language-option',drawIcon:pfDrawLanguageFlag,onChange(value){
    if(pfTeamState.user&&!pfTeamState.preview)try{localStorage.setItem('pf_output_language:'+pfTeamState.user.id,value);}catch{}
  }});
  pfSyncLanguage();
}
function pfCurrentCreativeGoal(){
  const value=document.getElementById('pfCreativeGoal')?.value;
  return PF_CREATIVE_GOALS.some(goal=>goal.value===value)?value:'marketing';
}
function pfCreativeGoalLabel(value){return PF_CREATIVE_GOALS.find(goal=>goal.value===value)?.label||'按补充要求判断';}
function pfCreativeGoalHelp(){
  const help=document.getElementById('pfCreativeGoalHelp');if(!help)return;
  const descriptions={marketing:'保留商品，重新设计背景、构图和卖点版式。',retouch:'保留商品细节，按所选范围清理背景、光线或展示方式。',tryon:'保留同款衣服，变化模特、动作、角度和场景，呈现自然褶皱与垂坠；批量换装保留目标模特。',details:'放大真实细节，搭配整体小图与简短卖点，不补造看不清的结构。',colors:'展示已上传或明确提供的真实颜色，不虚构配色或库存。',suite:'先上传商品图，点击 AI 帮写规划整套；逐张确认提示词后，一次提交所有任务。',size:'请填写实际尺寸数值和单位；仅排版提供的数据，不从图片猜测尺码。',auto:'根据补充要求判断；没有明确要求时不添加人物或文案。'};
  descriptions.hook='拆解痛点噱头、真实卖点、实景真人、配色、地区语言和对比区；原文禁中文、禁价格及明确尺寸优先。';
  help.textContent='用于 AI 帮写与提示词优化；'+descriptions[pfCurrentCreativeGoal()];
}
function pfSyncCreativeGoal(){
  const select=document.getElementById('pfCreativeGoal');if(!select)return;
  const scope=pfTeamState.user&&!pfTeamState.preview?pfTeamState.user.id:'';if(scope===pfGoalScope)return;
  pfGoalScope=scope;let value='marketing';
  if(scope)try{const saved=localStorage.getItem('pf_creative_goal:'+scope);if(PF_CREATIVE_GOALS.some(goal=>goal.value===saved))value=saved;}catch{}
  select.value=value;pfCreativeGoalHelp();pfSyncGoalOptions();
}
function pfInitCreativeGoal(){
  document.getElementById('pfCreativeGoal')?.addEventListener('change',()=>{
    if(pfTeamState.user&&!pfTeamState.preview)try{localStorage.setItem('pf_creative_goal:'+pfTeamState.user.id,pfCurrentCreativeGoal());}catch{}
    pfCreativeGoalHelp();pfRenderGoalOptions();pfUpdateSuiteControls();
  });
  pfSyncCreativeGoal();
}
function pfEsc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function pfRandomKey() {
  const buf = new Uint8Array(16);
  (window.crypto || window.msCrypto).getRandomValues(buf);
  const hex = Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20, 32);
}
function pfTeamConfig() { return {apiKey:pfTeamState.configured && pfTeamState.user && !pfTeamState.preview ? 'server-session' : '',baseUrl:location.origin,upstreamBaseUrl:location.origin,usingLocalBridge:true}; }
async function pfApi(url, options = {}) {
  const headers = {...options.headers};
  if(options.method && options.method !== 'GET') headers['X-CSRF-Token'] = pfTeamState.csrf;
  let body = options.body;
  if(body && !(body instanceof Blob)) { headers['Content-Type']='application/json'; body=JSON.stringify(body); }
  const response=await fetch(url,{...options,body,headers,credentials:'same-origin'});
  const data=await response.json();
  if(!response.ok) {
    if(response.status===401 && pfTeamState.user) {pfSyncState({user:null,configured:false,baseUrl:'',model:'',hasKey:false});pfShowAuth(false);}
    throw new Error(data.error || '请求失败');
  }
  return data;
}
function pfRequireLogin() {
  if(pfTeamState.preview){showToast('这是界面预览，请从账号入口登录后使用。','info');return false;}
  if(!pfTeamState.user){pfShowAuth(pfTeamState.setup);return false;}return true;
}
function pfModal(title, body, locked=false) {
  document.querySelector('#pfTeamModal .modal-container').classList.remove('pf-plan-modal');
  document.getElementById('pfTeamTitle').textContent=title;
  document.getElementById('pfTeamBody').innerHTML=body;
  const modal=document.getElementById('pfTeamModal');modal.dataset.locked=locked?'1':'0';
  modal.querySelector('.close-btn').hidden=locked;modal.style.display='flex';modal.classList.add('show');
}
function pfCloseTeam() {const el=document.getElementById('pfTeamModal');if(el.dataset.locked==='1')return;el.classList.remove('show');el.style.display='none';}
function pfShowAuth(setup) {
  pfModal(setup?'创建团队管理员':'登录 PixelForge',`<p class="pf-team-help">使用网站自己的账号密码。${setup?'首次设置后，由管理员创建团队成员。':'登录后可使用共享素材和图片服务。'}</p>
    <form id="pfAuthForm" class="pf-team-form">${setup?'<label>姓名<input name="name" required maxlength="50" autocomplete="name"></label>':''}
    <label>邮箱账号<input name="email" type="email" required autocomplete="username"></label>
    <label>密码<input name="password" type="password" minlength="10" maxlength="128" required autocomplete="${setup?'new-password':'current-password'}"></label>
    ${setup?'<details><summary>服务器初始化口令（本机可留空）</summary><input name="setupToken" type="password" autocomplete="off"></details>':''}
    <p class="pf-team-error" role="alert"></p><button class="btn-save" type="submit">${setup?'创建管理员':'登录'}</button></form>`,true);
}
function pfSyncState(data) {
  if(Object.hasOwn(data,'configured')||Object.hasOwn(data,'user')||Object.hasOwn(data,'imageNodes')){pfNodeCheckResult=null;pfNodeChecking=false;pfNodeRevision++;pfPoolChecks.clear();pfPoolChecking.clear();}
  Object.assign(pfTeamState,data);
  document.getElementById('pfAccountButton').textContent=pfTeamState.preview?'预览 · 登录':(pfTeamState.user?.name||'登录账号');
  pfSyncModels();
  pfSyncPlatform();
  pfSyncLanguage();
  refreshBalance();
  pfSyncCreativeGoal();
  pfRenderNode();
}
function pfGenerationNotice(activity){
  const labels={running:'执行中',completed:'成功',failed:'失败',uncertain:'结果待确认'};
  const describe=t=>{
    const date=t.finished_at||t.started_at||t.created_at;
    const time=date&&!Number.isNaN(Date.parse(date))?new Date(date).toLocaleString('zh-CN',{hour12:false}):'';
    return [t.model,labels[t.status]||'',time].filter(Boolean).join(' · ');
  };
  if(!activity?.lastTask&&!activity?.lastSuccess)return '实际出图：暂无任务记录，尚未验证。';
  return [activity.lastTask?'最近实际任务：'+describe(activity.lastTask):'',activity.lastSuccess?'最近成功出图：'+describe(activity.lastSuccess):'尚无出图成功记录。'].filter(Boolean).join('\n');
}
function pfRenderNode() {
  const card=document.getElementById('pfNodeCard');if(!card)return;
  const logged=!!pfTeamState.user&&!pfTeamState.preview,admin=logged&&pfTeamState.user.role==='admin';
  const configured=logged&&pfTeamState.hasKey&&pfTeamState.baseUrl,result=logged?pfNodeCheckResult:null;
  document.getElementById('pfNodeAddress').textContent=logged?(pfTeamState.baseUrl||'尚未填写 API 地址'):'登录后显示';
  document.getElementById('pfNodeModel').textContent=logged?(pfTeamState.model||'尚未填写图片模型'):'—';
  document.getElementById('pfNodeKey').textContent=logged?(pfTeamState.hasKey?'•••••••• · 已保存在后端':'尚未设置'):'—';
  document.getElementById('pfNodeEditMode').textContent=logged?(pfTeamState.editEnabled?'参考图编辑已启用':'文生图'):'登录后使用';
  document.getElementById('pfNodeConfigure').hidden=!admin;
  for(const button of document.querySelectorAll('[data-team-action="node-check"]')){
    button.hidden=!admin;button.disabled=!configured||pfNodeChecking;
    button.textContent=pfNodeChecking?'检测中…':(button.id==='pfNodeCheck'?'检测目录':'检测已保存节点');
  }
  const tone=pfNodeChecking?'checking':result?(result.ok?(result.modelFound?'ok':'warning'):'error'):'idle';
  card.dataset.state=tone;
  document.getElementById('pfNodeBadge').textContent=pfNodeChecking?'检测中':result?(result.ok?(result.modelFound?'目录正常':'模型待核对'):'连接异常'):(configured?'已配置':logged?'待配置':'未登录');
  const notice=result?[result.status?'HTTP '+result.status:'未连接',Number.isFinite(result.latencyMs)?result.latencyMs+' ms':'',result.checkedAt?new Date(result.checkedAt).toLocaleString('zh-CN',{hour12:false}):''].filter(Boolean).join(' · ')+'\n'+result.message:
    pfNodeChecking?'正在读取已保存节点的模型列表…':!logged?'登录后可查看当前使用的图片服务。':!admin?'当前团队共用此节点，由管理员维护配置。':configured?'检测只读取模型列表，不提交生图任务。':'点击“配置节点”填写地址、模型与密钥。';
  document.getElementById('pfNodeNotice').textContent=notice+(result?'\n本次仅检测模型目录。\n'+pfGenerationNotice(result.activity):'');
  const models=Array.isArray(result?.models)?result.models:[];
  document.getElementById('pfNodeModels').hidden=!models.length;
  const list=document.getElementById('pfNodeModelList');list.replaceChildren();
  for(const model of models){const item=document.createElement('span');item.textContent=model;list.append(item);}
  pfRenderNodePool();
}
function pfPoolNodes(){
  if(!pfTeamState.user||pfTeamState.preview)return [];
  return Array.isArray(pfTeamState.imageNodes)?pfTeamState.imageNodes:[{id:'primary',name:'主节点',baseUrl:pfTeamState.baseUrl,hasKey:pfTeamState.hasKey,enabled:true,editEnabled:pfTeamState.editEnabled,imageModels:pfTeamState.imageModels||[]}];
}
function pfRenderNodePool(){
  const nodes=pfPoolNodes(),admin=!!pfTeamState.user&&!pfTeamState.preview&&pfTeamState.user.role==='admin';
  const enabled=nodes.filter(n=>n.enabled&&n.hasKey&&n.baseUrl).length;
  document.getElementById('pfNodePoolSummary').textContent='生图 API 节点 · '+(nodes.length?'随机使用 '+enabled+' / '+nodes.length+' 个':'登录后查看');
  const toggle=document.getElementById('pfPrimaryToggle'),primary=nodes.find(n=>n.id==='primary');
  toggle.hidden=!admin;toggle.textContent=primary?.enabled?'停用':'启用';toggle.disabled=pfPoolSaving;
  if(primary&&!primary.enabled){document.getElementById('pfNodeBadge').textContent='已停用';document.getElementById('pfNodeCard').dataset.state='disabled';}
  const add=document.getElementById('pfNodeAdd');add.hidden=!admin;add.disabled=pfPoolSaving;
  document.getElementById('pfNodePoolList').innerHTML=nodes.filter(n=>n.id!=='primary').map(n=>{
    const result=pfPoolChecks.get(n.id),checking=pfPoolChecking.has(n.id);
    const status=!n.enabled?'已停用':checking?'检测中…':result?(result.ok?(result.modelFound?'目录正常':'模型待核对'):'连接异常'):'已启用';
    const tone=!n.enabled?'disabled':result?(result.ok?'ok':'error'):'idle';
    return `<section class="pf-node-card" data-state="${tone}"><div class="pf-node-heading"><h3>${pfEsc(n.name)}</h3><span class="pf-node-badge">${status}</span></div><p class="pf-pool-address">${pfEsc(n.baseUrl)}</p><div class="pf-pool-models">${pfEsc(n.imageModels.join(' · '))}<br>${pfImageProtocolLabel(n.protocol)} · ${n.hasKey?'密钥已保存':'未设置密钥'} · ${n.editEnabled?'支持参考图编辑':'仅文生图'}</div>${admin?`<div class="pf-node-actions"><button type="button" data-node-edit="${pfEsc(n.id)}" ${pfPoolSaving?'disabled':''}>修改</button><button type="button" data-node-check="${pfEsc(n.id)}" ${checking||pfPoolSaving?'disabled':''}>检测目录</button><button type="button" data-node-toggle="${pfEsc(n.id)}" ${pfPoolSaving?'disabled':''}>${n.enabled?'停用':'启用'}</button></div>`:''}${result?`<p class="pf-node-notice" role="status">${Number.isFinite(result.latencyMs)?result.latencyMs+' ms · ':''}${pfEsc(result.message)}\n本次仅检测模型目录。\n${pfEsc(pfGenerationNotice(result.activity))}</p>`:''}</section>`;
  }).join('');
}
async function pfCheckPoolNode(id){
  if(!pfRequireLogin()||pfTeamState.user.role!=='admin'||pfPoolChecking.has(id)||pfPoolSaving)return;
  const revision=pfNodeRevision;pfPoolChecking.add(id);pfPoolChecks.delete(id);pfRenderNodePool();
  try{const result=await pfApi('/api/settings/nodes/'+encodeURIComponent(id)+'/check',{method:'POST'});if(revision===pfNodeRevision)pfPoolChecks.set(id,result);}
  catch(e){if(revision===pfNodeRevision)pfPoolChecks.set(id,{ok:false,message:e.message});}
  finally{if(revision===pfNodeRevision){pfPoolChecking.delete(id);pfRenderNodePool();}}
}
async function pfTogglePoolNode(id){
  if(!pfRequireLogin()||pfTeamState.user.role!=='admin'||pfPoolSaving)return;
  const node=pfPoolNodes().find(n=>n.id===id);if(!node)return;
  pfPoolSaving=true;pfRenderNodePool();
  try{pfSyncState(await pfApi('/api/settings/nodes',{method:'POST',body:{id,enabled:!node.enabled}}));showToast(node.enabled?'节点已停用':'节点已启用','success');}
  catch(e){showToast(e.message,'error');}finally{pfPoolSaving=false;pfRenderNodePool();}
}
function pfEditPoolNode(id){
  if(!pfRequireLogin()||pfTeamState.user.role!=='admin'||pfPoolSaving)return;
  const node=pfPoolNodes().find(n=>n.id===id);if(id&&!node)return;
  pfModal(node?'修改生图节点':'添加生图节点',`<p class="pf-team-help">已启用的节点会随机参与生成。修改 API 地址时，请同时填写对应密钥。</p><form id="pfNodeForm" class="pf-team-form" data-node-id="${pfEsc(node?.id||'')}">
    <label>节点名称<input name="name" required maxlength="80" value="${pfEsc(node?.name||'')}"></label>
    <label>API 基础地址<input name="baseUrl" type="url" required maxlength="500" placeholder="https://你的域名/v1" value="${pfEsc(node?.baseUrl||'')}"></label>
    <label>生图接口类型<select name="protocol">${[['auto','自动识别模型'],['openai-images','OpenAI 图片接口（GPT / ChatGPT2API）'],['gemini','Gemini / CPA（谷歌生图）']].map(([id,label])=>`<option value="${id}" ${(node?.protocol||'auto')===id?'selected':''}>${label}</option>`).join('')}</select></label>
    <label>API 密钥<input name="apiKey" type="password" autocomplete="off" maxlength="4096" placeholder="${node?.hasKey?'已保存密钥，留空保留':'填写这个节点的密钥'}" ${node?'':'required'}></label>
    <label>支持的生图模型（每行一个）<textarea name="imageModels" rows="4" required>${pfEsc((node?.imageModels||pfTeamState.imageModels||[pfTeamState.model]).filter(Boolean).join('\n'))}</textarea></label>
    <label class="pf-team-check"><input name="enabled" type="checkbox" ${node?.enabled===false?'':'checked'}>启用并参与随机生成</label>
    <label class="pf-team-check"><input name="editEnabled" type="checkbox" ${node?.editEnabled===false?'':'checked'}>支持参考图编辑</label>
    <p class="pf-team-error" role="alert"></p><button type="submit" class="btn-save">保存节点</button></form>`);
}
async function pfSaveNodeForm(form){
  if(pfPoolSaving)return;
  const fields=form.elements,body={...(form.dataset.nodeId?{id:form.dataset.nodeId}:{}),name:fields.name.value,baseUrl:fields.baseUrl.value,apiKey:fields.apiKey.value,protocol:fields.protocol.value,imageModels:fields.imageModels.value.split(/\r?\n/).map(m=>m.trim()).filter(Boolean),enabled:fields.enabled.checked,editEnabled:fields.editEnabled.checked};
  const button=form.querySelector('button');pfPoolSaving=true;button.disabled=true;
  try{const data=await pfApi('/api/settings/nodes',{method:'POST',body});fields.apiKey.value='';pfSyncState(data);pfCloseTeam();showToast('节点已保存','success');}
  catch(e){form.querySelector('.pf-team-error').textContent=e.message;}finally{pfPoolSaving=false;button.disabled=false;pfRenderNodePool();}
}
async function pfCheckNode() {
  if(!pfRequireLogin())return;
  if(pfTeamState.user.role!=='admin'){showToast('请由管理员检测图片节点。','info');return;}
  if(!pfTeamState.hasKey||!pfTeamState.baseUrl){showToast('请先保存节点地址、密钥和图片模型。','warning');return;}
  if(pfNodeChecking)return;
  const revision=pfNodeRevision;pfNodeChecking=true;pfNodeCheckResult=null;pfRenderNode();
  try{
    const result=await pfApi('/api/settings/check',{method:'POST'});
    if(revision!==pfNodeRevision)return;
    pfNodeCheckResult=result;
    updateRelayStatus(null,'已保存节点：'+result.message);
    showToast(result.message,result.ok&&result.modelFound?'success':'warning');
  }catch(e){
    if(revision!==pfNodeRevision)return;
    pfNodeCheckResult={ok:false,message:e.message};updateRelayStatus(null,e.message);showToast(e.message,'error');
  }finally{if(revision===pfNodeRevision){pfNodeChecking=false;pfRenderNode();}}
}
async function pfOpenSettings() {
  if(pfTextBusy)return;
  if(!pfRequireLogin())return;
  if(pfTeamState.user.role!=='admin'){showToast('图片服务由团队管理员配置。','info');return;}
  try {
    const c=await pfApi('/api/settings');
    document.getElementById('pfTeamName').value=c.teamName;
    baseUrlInput.value=c.baseUrl;apiKeyInput.value='';
    apiKeyInput.placeholder=c.hasKey?'已保存密钥；留空保留':'填写图片服务密钥';
    document.getElementById('pfImageModel').value=c.model;
    const imageModels=Array.isArray(c.imageModels)?c.imageModels:[c.model].filter(Boolean);
    document.getElementById('pfImageModels').value=imageModels.join('\n');pfModelSuggestions(imageModels);
    pfFillTextSettings(c);
    document.getElementById('pfEditEnabled').checked=c.editEnabled;
    updateRelayStatus(null,'密钥留空会保留已有密钥。修改后先保存，再检测连接；检测只读取模型列表。');
    settingsModal.style.display='flex';settingsModal.classList.add('show');
  }catch(e){showToast(e.message,'error');}
}
async function pfSaveSettings() {
  if(pfTextBusy)return;
  const button=settingsModal.querySelector('.btn-save');button.disabled=true;
  pfSetTextBusy(true);
  try {
    const data=await pfApi('/api/settings',{method:'POST',body:{teamName:document.getElementById('pfTeamName').value,baseUrl:baseUrlInput.value,model:document.getElementById('pfImageModel').value,imageModels:document.getElementById('pfImageModels').value.split(/\r?\n/).map(m=>m.trim()).filter(Boolean),...pfTextValues(),apiKey:apiKeyInput.value,editEnabled:document.getElementById('pfEditEnabled').checked}});
    apiKeyInput.value='';document.getElementById('pfTextApiKey').value='';pfSyncState(data);closeModal();showToast('API 设置已保存','success');
  }catch(e){updateRelayStatus(null,e.message);showToast(e.message,'error');}finally{pfSetTextBusy(false);button.disabled=false;}
}
function pfTextValues(){
  return {textBaseUrl:document.getElementById('pfTextBaseUrl').value.trim().replace(/\/+$/,''),textModel:document.getElementById('pfTextModel').value,textApiKey:document.getElementById('pfTextApiKey').value.trim(),textTimeout:Number(document.getElementById('pfTextTimeout').value),textModels:[...document.getElementById('pfTextModel').options].map(o=>o.value).filter(pfModelName)};
}
function pfTextStatus(message,tone='info'){const el=document.getElementById('pfTextStatus');el.textContent=message;el.dataset.tone=tone;}
function pfSetTextBusy(busy){pfTextBusy=busy;document.getElementById('pfTextSettings').disabled=busy;settingsModal.querySelector('.btn-save').disabled=busy;}
function pfTextOptions(models,selected){
  const select=document.getElementById('pfTextModel');select.replaceChildren(new Option('未启用',''));
  for(const model of [...new Set([selected,...models])].filter(pfModelName).slice(0,100))select.append(new Option(model,model));
  select.value=selected||'';
}
function pfFillTextSettings(c){
  document.getElementById('pfTextBaseUrl').value=c.textBaseUrl||'';
  document.getElementById('pfTextTimeout').value=c.textTimeout||120;
  document.getElementById('pfTextApiKey').value='';
  document.getElementById('pfTextApiKey').placeholder=c.hasTextKey?'已保存密钥，留空保留':'独立文字服务的密钥';
  document.getElementById('pfCustomTextModel').value='';
  pfTextOptions(Array.isArray(c.textModels)?c.textModels:[],c.textModel||'');
  pfSavedTextSettings=pfTextValues();
  pfTextStatus(c.textModel?'当前优化模型：'+c.textModel+' · '+(c.textBaseUrl?'独立文字服务':'复用生图节点'):'选择或添加文字模型，保存后即可优化提示词。');
}
function pfAddTextModel(){
  if(pfTextBusy)return;
  const input=document.getElementById('pfCustomTextModel'),model=input.value.trim();
  if(!pfModelName(model)){pfTextStatus('请填写完整的模型 ID，仅支持字母、数字、点、冒号、斜线、下划线和短横线。','error');return;}
  pfTextOptions(pfTextValues().textModels,model);input.value='';pfTextStatus('已选用 '+model+'，保存文字配置后生效。');
}
async function pfSaveTextSettings(){
  if(pfTextBusy||!pfRequireLogin()||pfTeamState.user.role!=='admin')return;
  const values=pfTextValues();pfSetTextBusy(true);pfTextStatus('正在保存文字配置…');
  try{
    const data=await pfApi('/api/settings/text',{method:'POST',body:values});
    document.getElementById('pfTextApiKey').value='';
    if(values.textApiKey)document.getElementById('pfTextApiKey').placeholder='已保存密钥，留空保留';
    pfSavedTextSettings={...values,textApiKey:''};pfSyncState(data);pfTextStatus('文字配置已保存'+(values.textModel?' · '+values.textModel:''),'success');
  }catch(e){pfTextStatus(e.message,'error');}finally{pfSetTextBusy(false);}
}
async function pfTestTextSettings(modelsOnly=false){
  if(pfTextBusy||!pfRequireLogin()||pfTeamState.user.role!=='admin')return;
  const values=pfTextValues();
  if(!pfSavedTextSettings||values.textApiKey||['textBaseUrl','textModel','textTimeout'].some(k=>values[k]!==pfSavedTextSettings[k])){pfTextStatus('请先保存修改后的文字配置，再读取模型或测试连接。','error');return;}
  if(!values.textBaseUrl&&(apiKeyInput.value.trim()||baseUrlInput.value.trim().replace(/\/+$/,'')!==(pfTeamState.baseUrl||'').replace(/\/+$/,''))){pfTextStatus('正在复用生图节点，请先保存生图地址和密钥的修改。','error');return;}
  pfSetTextBusy(true);pfTextStatus(modelsOnly?'正在读取文字模型列表…':'正在测试 '+values.textModel+'，最长等待 '+values.textTimeout+' 秒…');
  try{
    const result=await pfApi('/api/settings/text/'+(modelsOnly?'models':'check'),{method:'POST'});
    if(!result.ok)throw new Error(result.message||'文字接口连接失败');
    if(modelsOnly){
      const models=(result.models||[]).filter(pfModelName);pfTextOptions(models,values.textModel);
      pfTextStatus('已读取 '+models.length+' 个模型，选择后请保存文字配置。','success');
    }else pfTextStatus('文字接口连接正常 · '+result.model+' · '+result.latencyMs+' ms\n'+result.message,'success');
  }catch(e){pfTextStatus(e.message,'error');}finally{pfSetTextBusy(false);}
}
async function pfImportModels() {
  if(!pfRequireLogin()||pfTeamState.user.role!=='admin')return;
  if(baseUrlInput.value.trim().replace(/\/+$/,'')!==(pfTeamState.baseUrl||'').replace(/\/+$/,'')||apiKeyInput.value.trim()){showToast('请先保存修改后的节点地址和密钥，再读取模型。','warning');return;}
  const button=document.querySelector('[data-team-action="import-models"]');button.disabled=true;
  const revision=pfNodeRevision;
  try{
    const result=await pfApi('/api/settings/check',{method:'POST'});if(revision!==pfNodeRevision)return;
    if(!result.ok)throw new Error(result.message);
    const models=(result.models||[]).filter(id=>pfModelName(id)&&(/^(?:codex-)?gpt-image-/i.test(id)||/^gemini-.*image/i.test(id)));
    if(!models.length)throw new Error('节点未返回可识别的生图模型，请按服务文档手动填写模型名称。');
    const current=document.getElementById('pfImageModel').value.trim();if(pfModelName(current)&&!models.includes(current))models.unshift(current);
    document.getElementById('pfImageModels').value=models.join('\n');pfModelSuggestions(models);
    updateRelayStatus(null,'已读取 '+models.length+' 个生图模型，点击“保存设置”后生效。');showToast('已读取模型列表，请保存设置。','success');
  }catch(e){updateRelayStatus(null,e.message);showToast(e.message,'error');}finally{button.disabled=false;}
}
async function pfUpload(file) {
  if(file.size>12*1024*1024)throw new Error('单张图片不能超过 12 MB');
  const response=await pfApi('/api/assets',{method:'POST',headers:{'X-File-Name':encodeURIComponent(file.name||'参考图片')},body:file});
  return response.asset;
}
async function pfReferenceId(source) {
  if(!pfReferenceCache.has(source)) {
    const job=(async()=>{
      const parsed=new URL(source,location.origin);
      if(parsed.origin===location.origin && /^\/media\/[\w-]+$/.test(parsed.pathname)) return parsed.pathname.split('/')[2];
      if(!/^data:image\/(png|jpeg|webp);base64,/i.test(source)&&!source.startsWith('blob:'))throw new Error('参考图片格式无效，请重新上传图片');
      const blob=await (await fetch(source)).blob();return (await pfUpload(blob)).id;
    })();pfReferenceCache.set(source,job);job.catch(()=>pfReferenceCache.delete(source));
  }
  return pfReferenceCache.get(source);
}
async function pfGenerateImage(payload,generation={controllers:new Set()}) {
  const requestModel=payload.model&&payload.model!=='team-image'?payload.model:pfTeamState.model;
  const controller=new AbortController();generation.controllers.add(controller);let taskId=payload.pfServerTaskId||'',submittedAttempt=false,resultId='';
  const abort=()=>{if(taskId)pfApi('/api/tasks/'+taskId+'/cancel',{method:'POST'}).catch(()=>{});};
  controller.signal.addEventListener('abort',abort,{once:true});
  try {
    if(!pfRequireLogin())throw new Error('请先登录账号');
    if(!pfTeamState.configured)throw new Error('请先在右上角配置你的图片 API');
    const sources=Array.isArray(payload.images_base64)?payload.images_base64:(payload.images_base64?[payload.images_base64]:[]);
    if(sources.length&&!pfTeamState.editEnabled)throw new Error('请先由管理员启用图片编辑接口');
    const size=/^\d+x\d+$/.test(payload.finalSize||'')?payload.finalSize:(/^\d+x\d+$/.test(payload.size||'')?payload.size:'auto');
    if(!taskId){
    const references=[];
    for(const source of sources){controller.signal.throwIfAborted();references.push(await pfReferenceId(source));}
    controller.signal.throwIfAborted();
    // Keep waiting for submission acknowledgement even if cancelled, so its task ID can be cancelled safely.
    submittedAttempt=true;
    const resolution=String(payload.resolution||'').toUpperCase();
    const ratio=String(payload.aspect_ratio||payload.ratio||'');
    const submitted=await pfApi('/api/tasks',{method:'POST',body:{prompt:payload.prompt,model:requestModel,size,targetPlatform:payload.target_platform||'auto',outputLanguage:payload.output_language||'',...(['1K','2K','4K'].includes(resolution)?{resolution}:{}),...(/^\d+:\d+$/.test(ratio)?{aspectRatio:ratio}:{}),referenceIds:references,requestKey:pfRandomKey()}});
    taskId=submitted.id;if(controller.signal.aborted){abort();controller.signal.throwIfAborted();}
    }
    let task;
    while(true){
      controller.signal.throwIfAborted();task=(await pfApi('/api/tasks/'+taskId,{signal:controller.signal})).task;
      if(task.status==='completed')break;
      if(['failed','cancelled','uncertain'].includes(task.status))throw new Error((task.status==='uncertain'?'结果待确认：':'')+(task.error||'任务未完成'));
      await new Promise(resolve=>{const timer=setTimeout(finish,1500);function finish(){clearTimeout(timer);controller.signal.removeEventListener('abort',finish);resolve();}controller.signal.addEventListener('abort',finish,{once:true});});
    }
    resultId=task.result_ids[0];const sourceUrl=location.origin+'/media/'+resultId;
    const imageData=await fetchImageAsDataUrl(sourceUrl,controller.signal);
    const dims=await getBase64ImageDimensions(imageData);
    const requested=size.split('x').map(Number),below=requested.length===2&&(dims.width<requested[0]||dims.height<requested[1]);
    return {ok:true,imageData,prompt:payload.prompt,model:task.model,size:payload.aspect_ratio||payload.ratio||size,resolution:payload.resolution,aspect_ratio:payload.aspect_ratio||payload.ratio||'',ratio:payload.ratio||payload.aspect_ratio||'',finalSize:size,width:requested[0]||'',height:requested[1]||'',actualWidth:dims.width,actualHeight:dims.height,sourceUrl,outputBelowRequestedPixels:below,resultWarning:below?'已保留上游实际图片，实际尺寸小于请求尺寸。':''};
  }catch(e){let message=e.message;if(resultId)message='图片已生成并存入团队作品，但当前预览加载失败；请从团队任务下载。';else if(submittedAttempt&&!taskId)message='任务提交结果待确认，请先查看团队任务，避免重复生成。 '+message;return {ok:false,cancelled:e.name==='AbortError',data:{error:e.name==='AbortError'?'已停止等待，上游可能仍在处理；请先核对团队任务。':message,stage:'team_service',generated:!!resultId,errorKind:resultId?'result_fetch':'',sourceUrl:resultId?location.origin+'/media/'+resultId:''}};}
  finally{generation.controllers.delete(controller);controller.signal.removeEventListener('abort',abort);}
}
function pfPromptContext(){
  const mode=currentMode||'t2i',fixed=(fixedReferenceImages||[]).length,targets=(batchReferenceImages||[]).length;
  const batch=mode==='batch_image'?{fixedReferenceCount:fixed,batchImageCount:targets}:{};
  const platform=pfCurrentTargetPlatform();
  const goalOptions=pfCurrentGoalOptions();
  return {imageModel:selectedModel?.baseValue==='team-image'?pfTeamState.model:(selectedModel?.baseValue||pfTeamState.model||''),mode,referenceCount:mode==='batch_image'?fixed+(targets>0?1:0):(referenceImages||[]).length,...batch,aspectRatio:document.getElementById('ratio')?.value||'auto',resolution:currentResolution||'1K',...(platform==='auto'?{}:{targetPlatform:platform}),outputLanguage:pfCurrentOutputLanguage(),creativeGoal:pfCurrentCreativeGoal(),...(Object.keys(goalOptions).length?{goalOptions}:{})};
}
function pfPromptSources(){return currentMode==='batch_image'?[...(fixedReferenceImages||[]),...(batchReferenceImages||[])]:[...(referenceImages||[])];}
function pfWritingSelection(){
  if(currentMode!=='batch_image'){
    const sources=referenceImages||[];return {entries:sources.slice(0,PF_WRITING_IMAGE_LIMIT).map(source=>({source,role:'reference'})),note:'分析当前 '+Math.min(sources.length,PF_WRITING_IMAGE_LIMIT)+' 张参考图。'};
  }
  const fixed=fixedReferenceImages||[],targets=batchReferenceImages||[],limit=PF_WRITING_IMAGE_LIMIT-(targets.length?1:0),products=fixed.slice(0,limit);
  const entries=[...products.map(source=>({source,role:'product'})),...(targets.length?[{source:targets[0],role:'target'}]:[])];
  return {entries,note:'本次分析'+(products.length?' '+products.length+' 张固定产品图':'')+(targets.length?'及首张模特或场景图':'')+'，生成适合逐张处理的提示词。'+(fixed.length>products.length?'固定产品图共 '+fixed.length+' 张，本次仅分析前 '+products.length+' 张；生图时仍使用全部固定产品图。':'')+(targets.length>1?'其他批量图片不会合并分析。':'')};
}
function pfPromptInputsMatch(draft){
  if(draft.userId&&pfTeamState.user?.id!==draft.userId)return false;
  if(document.getElementById('prompt').value!==draft.original||JSON.stringify(pfPromptContext())!==JSON.stringify(draft.context))return false;
  if(draft.sources){const current=pfPromptSources();if(current.length!==draft.sources.length||current.some((source,index)=>source!==draft.sources[index]))return false;}
  return true;
}
function pfWritingReferenceId(source,signal){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=()=>{signal.removeEventListener('abort',abort);reject(new DOMException('Stopped','AbortError'));};
    signal.addEventListener('abort',abort,{once:true});
    pfReferenceId(source).then(id=>{signal.removeEventListener('abort',abort);if(signal.aborted)abort();else resolve(id);},error=>{signal.removeEventListener('abort',abort);reject(error);});
  });
}
function pfPromptTools(){
  const optimize=document.getElementById('pfPromptOptimizeBtn');if(!optimize)return;
  optimize.title='COD 广告方向：商品醒目、强视觉对比、真实卖点；保留商品外观，优化后先对比';
  if(!pfTeamState.optimizing)optimize.textContent='✨ COD 提示词优化';
  const writer=document.getElementById('pfPromptWriteBtn');if(writer){writer.disabled=!!pfTeamState.optimizing;writer.textContent=pfTeamState.optimizing&&pfPromptRequest?.fromImages?'正在看图…':'✧ AI 帮写';}
  if(!document.getElementById('pfPromptUndoBtn')){
    const button=document.createElement('button');button.type='button';button.id='pfPromptUndoBtn';button.className='pf-prompt-tool-btn';button.dataset.teamAction='prompt-undo';button.textContent='↶ 撤销优化';optimize.after(button);
  }
  if(!document.getElementById('pfPromptCancelBtn')){
    const cancel=document.createElement('button');cancel.type='button';cancel.id='pfPromptCancelBtn';cancel.className='pf-prompt-tool-btn';cancel.dataset.teamAction='prompt-cancel';cancel.textContent='停止等待';cancel.hidden=true;optimize.after(cancel);
  }
  if(!document.getElementById('pfPromptPlanViewBtn')){
    const view=document.createElement('button');view.type='button';view.id='pfPromptPlanViewBtn';view.className='pf-prompt-tool-btn';view.dataset.teamAction='prompt-plan-view';view.textContent='查看规划方案';optimize.after(view);
  }
  const view=document.getElementById('pfPromptPlanViewBtn');view.hidden=!pfPromptDraft?.plan;view.disabled=!!pfTeamState.optimizing;
  if(!document.getElementById('pfPromptStatus')){
    const status=document.createElement('p');status.id='pfPromptStatus';status.className='pf-prompt-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;optimize.parentElement.after(status);
  }
  const undo=document.getElementById('pfPromptUndoBtn');undo.hidden=!pfPromptUndo;
  undo.disabled=!!pfPromptUndo&&document.getElementById('prompt').value!==pfPromptUndo.applied;
  undo.title=undo.disabled?'当前内容已修改，保留你的修改':'恢复本次优化前的提示词';
  pfUpdateSuiteControls();
}
function pfPromptStatus(message,tone='info'){
  pfPromptTools();const status=document.getElementById('pfPromptStatus');if(!status)return;
  status.textContent=message;status.dataset.tone=tone;status.hidden=false;
}
function pfCancelPrompt(){if(pfPromptRequest){pfPromptRequest.reason='cancel';pfPromptRequest.controller.abort();}}
function pfReadPromptPlan(){
  if(pfPromptDraft?.plan?.version===2)return pfReadSuitePlan();
  const plan={version:1};
  for(const section of pfEditablePlanSections(pfPromptDraft.plan)){plan[section.key]={};for(const field of section.fields){
    const input=document.getElementById('pfPlan_'+section.key+'_'+field.key);plan[section.key][field.key]=field.type==='number'?(input.value===''?NaN:Number(input.value)):input.value;
  }}
  return plan;
}
function pfPlanStatus(message,tone='info'){
  const el=document.getElementById('pfPlanStatus');if(!el)return;el.textContent=message;el.dataset.tone=tone;
}
function pfPlanDirty(){
  if(!pfPromptDraft?.plan)return false;
  const plan=document.getElementById('pfPromptPlanForm')?pfReadPromptPlan():pfPromptDraft.plan;
  return JSON.stringify(plan)!==pfPromptDraft.compiledPlanKey;
}
function pfPlanControls(){
  if(!pfPromptDraft?.plan)return;
  const compile=document.querySelector('[data-team-action="prompt-plan-compile"]'),apply=document.querySelector('#pfTeamBody [data-team-action="prompt-apply"]');
  if(compile){compile.disabled=!!pfPromptDraft.compiling;compile.textContent=pfPromptDraft.compiling?'正在更新…':'按方案更新提示词';}
  if(apply)apply.disabled=!!pfPromptDraft.compiling||pfPlanDirty();
}
function pfPlanChanged(){
  if(!pfPromptDraft?.plan||!document.getElementById('pfPromptPlanForm'))return;
  pfPromptDraft.plan=pfReadPromptPlan();pfPlanControls();
  pfPlanStatus(pfPlanDirty()?'方案已修改，请先点击“按方案更新提示词”，再采用结果。':'方案与最终提示词已同步。',pfPlanDirty()?'warning':'success');
}
function pfShowPromptPlan(){
  const draft=pfPromptDraft;if(!draft?.plan)return;
  if(!pfPromptInputsMatch(draft)){pfPromptStatus('原文、参考图片或设置已修改，请重新点击 AI 帮写生成规划方案。','warning');return;}
  if(draft.plan.version===2)return pfShowSuitePlan();
  const editable=pfEditablePlanSections(draft.plan),displaySections=draft.plan.hook?[PF_HOOK_PLAN_SECTION,...PF_PROMPT_PLAN_SECTIONS]:editable;
  const sections=displaySections.map((section,index)=>`<details class="pf-plan-section" ${draft.plan.hook?(section.key==='hook'?'open':''):(index!==1?'open':'')}><summary><span>${index+1}</span>${pfEsc(section.label)}</summary><div class="pf-plan-field-grid">${section.fields.map(field=>{
    const id='pfPlan_'+section.key+'_'+field.key,value=draft.plan[section.key][field.key];let control;
    if(field.type==='number')control=`<input type="number" id="${id}" min="${field.min}" max="${field.max}" step="0.1" value="${pfEsc(value)}">`;
    else if(field.type==='select')control=`<select id="${id}">${field.options.map(option=>`<option value="${option.value}"${option.value===value?' selected':''}>${pfEsc(option.label)}</option>`).join('')}</select>`;
    else control=`<textarea id="${id}" rows="2" maxlength="${field.maxLength}"${field.required?' required':''}>${pfEsc(value)}</textarea>`;
    return `<label class="pf-plan-field${field.type==='number'?' pf-plan-number':''}" for="${id}">${pfEsc(field.label)}${control}</label>`;
  }).join('')}</div></details>`).join('');
  const previews=draft.selection.entries.map((entry,index)=>`<figure><img src="${pfEsc(entry.source)}" alt="分析参考图 ${index+1}"><figcaption>${{product:'产品图',target:'模特/场景',reference:'参考图'}[entry.role]} ${index+1}</figcaption></figure>`).join('');
  const effective=draft.generation||{},language=effective.outputLanguage??draft.context.outputLanguage,size=effective.size||draft.context.aspectRatio;
  pfModal('AI 帮写 · 图片规划方案预览',`<div class="pf-plan-context"><span>看图规划 · 单图方案</span><span>${pfEsc(pfCreativeGoalLabel(draft.context.creativeGoal))}</span><span>${pfEsc(pfTargetPlatformLabel(draft.context.targetPlatform||'auto'))}</span><span>${pfEsc(pfOutputLanguageLabel(language))}</span><span>${pfEsc(size)}</span></div><p class="pf-team-help pf-plan-intro">${pfEsc(draft.selection.note)} 左侧方案可修改，右侧是实际填回输入框的提示词。${draft.plan.hook?'噱头拆解中的语言与原文明确尺寸会在采用后用于本次请求，实际输出像素以节点返回为准。 ':''}原始需求、商品外观与无字要求优先；请核对识别结果。</p><div class="pf-plan-layout"><div class="pf-plan-sidebar"><div class="pf-prompt-refstrip">${previews}</div><fieldset id="pfPromptPlanForm" ${draft.compiling?'disabled':''}>${sections}</fieldset></div><div class="pf-plan-output"><label for="pfOptimizedPrompt">最终生图提示词 <span>可继续编辑</span></label><textarea id="pfOptimizedPrompt" maxlength="8000">${pfEsc(draft.lastCompiledPrompt)}</textarea><details class="pf-plan-original"><summary>查看原始补充要求</summary><textarea id="pfOriginalPrompt" readonly>${pfEsc(draft.requirements)}</textarea></details><p id="pfPlanStatus" class="pf-prompt-status" role="status" aria-live="polite"></p></div></div><div class="pf-plan-footer"><button type="button" class="btn-cancel" data-team-action="prompt-plan-compile">按方案更新提示词</button><span>更新方案不调用 AI</span><button type="button" class="btn-save" data-team-action="prompt-apply">使用这段提示词</button><button type="button" class="btn-cancel" data-team-action="close">暂不采用</button></div>`);
  document.querySelector('#pfTeamModal .modal-container').classList.add('pf-plan-modal');
  const output=document.getElementById('pfOptimizedPrompt');output.setSelectionRange(0,0);output.scrollTop=0;
  pfPlanControls();pfPlanStatus(pfPlanDirty()?'方案尚有修改，请更新最终提示词。':'方案与最终提示词已同步，可编辑后采用。',pfPlanDirty()?'warning':'success');
}
async function pfCompilePromptPlan(){
  if(pfPromptDraft?.plan?.version===2)return pfCompileSuitePlan();
  const draft=pfPromptDraft,form=document.getElementById('pfPromptPlanForm');if(!draft?.plan||!form||draft.compiling)return;
  if(!pfPromptInputsMatch(draft)){pfPlanStatus('原文、图片或设置已改变，请重新进行 AI 帮写。','warning');return;}
  const plan=pfReadPromptPlan(),snapshot=JSON.stringify(plan),output=document.getElementById('pfOptimizedPrompt'),previous=output.value;
  draft.plan=plan;draft.compiling=true;form.disabled=true;pfPlanControls();pfPlanStatus('正在根据方案更新提示词，不调用 AI…');
  const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),15000);
  try{
    const compileContext=plan.hook?{...draft.context,outputLanguage:plan.hook.language}:draft.context;
    const result=await pfApi('/api/prompt-plan/compile',{method:'POST',signal:controller.signal,body:{plan,prompt:draft.requirements,context:compileContext}});
    if(pfPromptDraft!==draft||document.getElementById('pfPromptPlanForm')!==form)return;
    if(!pfPromptInputsMatch(draft)||JSON.stringify(pfReadPromptPlan())!==snapshot||output.value!==previous){pfPlanStatus('内容已修改，本次更新未覆盖当前内容，请重新更新。','warning');return;}
    if(!result.plan||typeof result.prompt!=='string'||!result.prompt.trim())throw new Error('网站没有返回完整方案，请重试');
    draft.plan=result.plan;draft.generation=result.generation;draft.compiledPlanKey=JSON.stringify(result.plan);draft.lastCompiledPrompt=result.prompt;draft.compiledPrompt=result.prompt;output.value=result.prompt;output.setSelectionRange(0,0);output.scrollTop=0;
    // Normalization trims text and rounds numeric fields; keep the editor in sync.
    for(const section of pfEditablePlanSections(result.plan))for(const field of section.fields)document.getElementById('pfPlan_'+section.key+'_'+field.key).value=result.plan[section.key][field.key];
    pfPlanStatus('已按方案更新最终提示词，可以采用。','success');
  }catch(error){if(pfPromptDraft===draft&&document.getElementById('pfPromptPlanForm')===form)pfPlanStatus(error.name==='AbortError'?'更新超时，原提示词已保留，请重试。':error.message,'error');}
  finally{clearTimeout(deadline);draft.compiling=false;form.disabled=false;if(pfPromptDraft===draft)pfPlanControls();}
}
function pfUseOptimizedPrompt(){
  if(!pfPromptDraft)return;
  if(pfPromptDraft.plan?.version===2)return pfUseSuitePlan();
  const input=document.getElementById('prompt'),draft=pfPromptDraft;
  if(draft.plan&&(draft.compiling||pfPlanDirty())){pfPlanStatus('方案已修改，请先更新最终提示词，再采用。','warning');return;}
  if(!pfPromptInputsMatch(draft)){
    pfPromptStatus('原文、参考图片或生图设置已修改，请关闭对比后重新分析或优化。','warning');showToast('原文、参考图片或设置已改变，请重新分析或优化。','warning');return;
  }
  const result=document.getElementById('pfOptimizedPrompt').value.trim();
  if(!result||result.length>8000){showToast('请填写 8000 字以内的优化提示词。','warning');return;}
  pfPromptUndo={original:draft.original,applied:result};input.value=result;
  pfRememberHookPlan(draft,result);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  if(draft.plan){draft.original=result;draft.lastCompiledPrompt=result;}else pfPromptDraft=null;
  pfCloseTeam();pfPromptTools();pfPromptStatus(draft.fromImages?'已填入 AI 帮写的提示词，可继续编辑、查看规划方案或撤销。':'已采用优化结果，可点击“撤销优化”恢复原文。','success');showToast('提示词已更新，可继续编辑或撤销。','success');
}
function pfUndoPrompt(){
  const input=document.getElementById('prompt');if(!pfPromptUndo)return;
  if(input.value!==pfPromptUndo.applied){showToast('当前内容已修改，撤销没有覆盖你的修改。','info');return;}
  input.value=pfPromptUndo.original;pfPromptUndo=null;if(pfPromptDraft?.plan)pfPromptDraft.original=input.value;input.dispatchEvent(new Event('input',{bubbles:true}));pfPromptTools();pfPromptStatus('已恢复优化前的原文。','success');showToast('已恢复优化前的原文。','success');
}
function pfWritePrompt(){return pfOptimizePrompt(true);}
async function pfOptimizePrompt(fromImages=false) {
  if(!fromImages&&pfCurrentCreativeGoal()==='suite')return pfWritePrompt();
  if(!fromImages&&pfCurrentCreativeGoal()==='hook'&&pfWritingSelection().entries.length)fromImages=true;
  if(!pfRequireLogin())return;const input=document.getElementById('prompt'),original=input.value;
  if(pfTeamState.optimizing)return;
  const selection=fromImages?pfWritingSelection():null;
  if(fromImages&&!selection.entries.length){pfPromptStatus('请先上传参考图片，再点击 AI 帮写。无需先填写提示词。','warning');showToast('请先上传参考图片','warning');return;}
  if(!fromImages&&!original.trim()){pfPromptStatus('请先输入提示词，再点击优化。也可以上传图片后使用 AI 帮写。','warning');showToast('请先输入提示词','warning');return;}
  if(!pfTeamState.textModel){pfPromptStatus('尚未配置文字模型，请在右上角 API 设置的“提示词优化 · 文字服务”中配置。','warning');showToast('请在 API 设置中填写支持文字接口的优化模型。','warning');return;}
  if(original.length>8000){pfPromptStatus('提示词过长，请控制在 8000 字以内。','warning');showToast('提示词过长，请控制在 8000 字以内。','warning');return;}
  const context=pfPromptContext(),userId=pfTeamState.user.id,button=document.getElementById('pfPromptOptimizeBtn');
  try{pfAssertGoalInputs(context);}catch(error){pfPromptStatus(error.message,'warning');return;}
  // Replan a generated draft from its user brief, without nesting all of the old design constraints.
  // Hand edits are new requirements and must never be silently discarded.
  const previous=pfPromptDraft,brief=fromImages&&previous?.plan&&previous.userId===userId&&original===previous.compiledPrompt?previous.requirements:original;
  const draft={original,context,userId,sources:pfPromptSources(),fromImages};
  pfTeamState.optimizing=true;if(button){button.disabled=true;if(!fromImages)button.textContent='正在优化 COD 广告…';}showToast(fromImages?'正在分析参考图片并编写提示词…':'正在优化 COD 广告提示词…','info');
  const waitingLimit=Math.max(10,Math.min(260,Number(pfTeamState.textTimeout)||120))+15;
  const pending={controller:new AbortController(),reason:'',started:Date.now(),fromImages};pfPromptRequest=pending;
  const progress=()=>pfPromptStatus((fromImages?'正在看图编写提示词。'+selection.note:'正在优化 COD 广告。')+'已等待 '+Math.floor((Date.now()-pending.started)/1000)+' 秒；原文已保留。最长等待 '+waitingLimit+' 秒。');
  progress();document.getElementById('pfPromptCancelBtn').hidden=false;
  const clock=setInterval(progress,1000),deadline=setTimeout(()=>{pending.reason='timeout';pending.controller.abort();},waitingLimit*1000);
  try{
    const references=[];
    if(fromImages)for(const entry of selection.entries){const id=await pfWritingReferenceId(entry.source,pending.controller.signal);references.push({id,role:entry.role});}
    if(!pfPromptInputsMatch(draft)){pfPromptStatus('原文、参考图片或设置已修改，请重新点击 AI 帮写。','warning');return;}
    const r=await pfApi(fromImages?'/api/prompt-write':'/api/prompt-optimize',{method:'POST',signal:pending.controller.signal,body:{prompt:brief,context,...(fromImages?{references,format:'plan'}:{})}});
    pending.controller.signal.throwIfAborted();
    if(pfTeamState.user?.id!==userId)return;
    if(!pfPromptInputsMatch(draft)){pfPromptStatus('原文、参考图片或生图设置已修改，本次结果没有覆盖当前内容，请重新分析或优化。','warning');showToast('你已修改原文、参考图片或设置，本次结果没有覆盖当前内容。','info');return;}
    if(fromImages&&r.referenceImagesAnalyzed!==true)throw new Error('接口未确认图片分析，请检查后端版本与看图模型配置。');
    if(typeof r.prompt!=='string'||!r.prompt.trim())throw new Error('优化结果为空，已保留原文。');
    if(fromImages){
      if(!r.plan)throw new Error('接口未返回规划方案，请更新后端后重试。');
      Object.assign(draft,{requirements:brief,plan:r.plan,generation:r.generation,compiledPlanKey:JSON.stringify(r.plan),selection,lastCompiledPrompt:r.prompt,compiledPrompt:r.prompt,...(r.plan.version===2?{prompts:r.prompts}:{} )});pfPromptDraft=draft;
      pfPromptStatus('看图规划完成，可修改方案、更新提示词，再确认采用。','success');pfShowPromptPlan();return;
    }
    pfPromptDraft=draft;
    pfPromptStatus(fromImages?'AI 帮写完成，请检查并编辑，点击“使用这段提示词”后填入。':'优化完成，请在对比窗口检查，点击“采用优化结果”后生效。','success');
    const help=fromImages?'已向文字模型发送 '+selection.entries.length+' 张图片进行分析。'+selection.note+' 请核对商品细节及图片文字，再采用结果。':'COD 广告方向：商品醒目、强视觉对比、真实卖点清晰，同时保留商品外观和指定文字。只换背景、白底或无字要求会按原文执行。想生成广告文案，可选择语言并在原文补充卖点。'+(context.referenceCount?'COD 优化没有查看参考图；如需看图编写，请使用 AI 帮写。':'');
    const previews=fromImages?'<div class="pf-prompt-refstrip">'+selection.entries.map((entry,index)=>'<figure><img src="'+pfEsc(entry.source)+'" alt="分析参考图 '+(index+1)+'"><figcaption>'+({product:'产品图',target:'模特/场景',reference:'参考图'}[entry.role])+' '+(index+1)+'</figcaption></figure>').join('')+'</div>':'';
    pfModal(fromImages?'AI 帮写 · 根据图片生成提示词':'COD 广告提示词 · 原文对比',`<p class="pf-team-help">${pfEsc(help)}</p>${previews}<div class="pf-prompt-compare"><label>${fromImages?'补充要求（可留空）':'原始提示词'}<textarea id="pfOriginalPrompt" readonly>${pfEsc(original)}</textarea></label><label>${fromImages?'AI 帮写结果（可编辑）':'优化后（可编辑）'}<textarea id="pfOptimizedPrompt" maxlength="8000">${pfEsc(r.prompt)}</textarea></label></div><div class="pf-team-toolbar"><button class="btn-save" data-team-action="prompt-apply">${fromImages?'使用这段提示词':'采用优化结果'}</button><button class="btn-cancel" data-team-action="close">保留原文</button></div>`);
  }catch(e){
    const message=pending.reason==='cancel'?'已停止等待，原文已保留；文字服务可能仍在处理。':pending.reason==='timeout'?'等待文字服务超时，原文已保留。请检查文字接口或稍后重试。':e.message;
    pfPromptStatus(message,pending.reason==='cancel'?'info':'error');showToast(message,pending.reason==='cancel'?'info':'error');
  }finally{clearInterval(clock);clearTimeout(deadline);pfPromptRequest=null;pfTeamState.optimizing=false;document.getElementById('pfPromptCancelBtn').hidden=true;if(button){button.disabled=false;button.textContent='✨ COD 提示词优化';}pfPromptTools();}
}
async function pfShowAssets() {
  if(!pfRequireLogin())return;
  pfSharedAssets=(await pfApi('/api/assets')).assets;
  pfModal('共享素材与团队作品',`<div class="pf-team-toolbar"><label class="btn-save">上传素材<input id="pfSharedUpload" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></label><input id="pfSharedSearch" placeholder="搜索名称" aria-label="搜索素材"></div><p class="pf-team-help">素材仅团队成员可见。生成结果会自动存入这里。</p><div id="pfSharedGrid" class="pf-team-grid"></div>`);
  pfRenderAssets('');
}
function pfRenderAssets(query) {
  const grid=document.getElementById('pfSharedGrid');if(!grid)return;
  grid.innerHTML=pfSharedAssets.filter(a=>a.name.toLowerCase().includes(query.toLowerCase())).map(a=>`<article class="pf-team-card"><img loading="lazy" src="/media/${a.id}" alt="${pfEsc(a.name)}"><strong>${pfEsc(a.name)}</strong><small>${a.width} × ${a.height} · ${pfEsc(a.owner_name)}</small><div class="pf-team-card-actions"><button data-asset-ref="${a.id}">用作参考</button><button data-asset-edit="${a.id}">局部修改</button><a href="/media/${a.id}?download">下载</a></div></article>`).join('')||'<p class="pf-team-help">还没有匹配的素材。</p>';
}
async function pfShowTasks() {
  if(!pfRequireLogin())return;const {tasks}=await pfApi('/api/tasks');
  const labels={waiting:'等待中',running:'执行中',completed:'已完成',failed:'失败',uncertain:'结果待确认',cancelled:'已取消'};
  pfModal('团队任务',`<p class="pf-team-help">已提交到服务器的任务和结果会保留。网页关闭后可在这里找回。</p><button class="btn-cancel" data-team-action="tasks">刷新</button><div class="pf-team-tasks">${tasks.map(t=>`<article class="pf-team-task"><strong>${labels[t.status]||pfEsc(t.status)} · ${pfEsc(t.owner_name)}</strong><p>${pfEsc(t.prompt.slice(0,220))}</p><small>${pfEsc(t.model)} · ${pfEsc(t.size)}</small>${t.node_name?'<p class="pf-node-notice">生图节点：'+pfEsc(t.node_name)+' · '+pfEsc(t.node_base_url)+'</p>':''}${t.error?'<p class="pf-team-error">'+pfEsc(t.error)+'</p>':''}<div class="pf-team-card-actions">${t.result_ids.map(id=>'<a href="/media/'+id+'?download">下载结果</a><button data-task-result="'+id+'">查看结果</button>').join('')}${['waiting','running'].includes(t.status)&&(t.owner_id===pfTeamState.user.id||pfTeamState.user.role==='admin')?'<button data-task-cancel="'+t.id+'">停止等待</button>':''}</div></article>`).join('')||'<p>暂无任务</p>'}</div>`);
  const cards=document.querySelectorAll('#pfTeamBody .pf-team-task');
  tasks.forEach((task,index)=>{
    const values=[task.target_platform&&task.target_platform!=='auto'?'目标平台：'+pfTargetPlatformLabel(task.target_platform):'',task.output_language?'语言要求：'+pfOutputLanguageLabel(task.output_language):''].filter(Boolean);
    if(values.length){const info=document.createElement('p');info.className='pf-node-notice';info.textContent=values.join(' · ');cards[index]?.querySelector('small')?.after(info);}
  });
}
function pfShowAccount() {
  if(pfTeamState.preview){location.href='/';return;}if(!pfRequireLogin())return;
  pfModal('账号与团队',`<p>${pfEsc(pfTeamState.user.name)} · ${pfEsc(pfTeamState.user.email)}</p><div class="pf-team-toolbar">${pfTeamState.user.role==='admin'?'<button class="btn-save" data-team-action="members">管理成员</button>':''}<button class="btn-cancel" data-team-action="logout">退出登录</button></div>
    <form id="pfPasswordForm" class="pf-team-form"><h3>修改密码</h3><label>当前密码<input name="currentPassword" type="password" required autocomplete="current-password"></label><label>新密码<input name="newPassword" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></label><p class="pf-team-error" role="alert"></p><button class="btn-save">更新密码</button></form>`);
}
async function pfShowMembers() {
  if(!pfRequireLogin()||pfTeamState.user.role!=='admin')return;
  const {members}=await pfApi('/api/members');
  pfModal('团队成员',`<p class="pf-team-help">所有成员共享本团队素材、提示词与作品。删除账号会立即撤销登录权限，团队素材和历史任务会保留。</p><div class="pf-team-members">${members.map(m=>`<div class="pf-team-member-row"><span>${pfEsc(m.name)} · ${pfEsc(m.email)} · ${m.role==='admin'?'管理员':'成员'} ${m.disabled?'（已停用）':''}</span>${m.id!==pfTeamState.user.id?`<div class="pf-team-member-actions"><button type="button" data-member-id="${pfEsc(m.id)}" data-disabled="${m.disabled?'0':'1'}">${m.disabled?'启用':'停用'}</button><button type="button" class="pf-member-delete" data-member-delete="${pfEsc(m.id)}" data-member-name="${pfEsc(m.name)}" aria-label="删除成员 ${pfEsc(m.name)}">删除</button></div>`:''}</div>`).join('')}</div>
    <form id="pfMemberForm" class="pf-team-form"><h3>添加成员</h3><label>姓名<input name="name" required maxlength="50"></label><label>邮箱账号<input name="email" type="email" required></label><label>初始密码<input name="password" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></label><label>角色<select name="role"><option value="member">普通成员</option><option value="admin">管理员</option></select></label><p class="pf-team-error" role="alert"></p><button class="btn-save">创建成员</button></form>`);
}

async function pfDeleteMember(button){
  const id=button.dataset.memberDelete;
  if(button.disabled||!id||!pfRequireLogin()||pfTeamState.user.role!=='admin'||id===pfTeamState.user.id)return;
  if(!confirm('确认删除成员“'+button.dataset.memberName+'”？\n该账号将立即失效；团队素材、作品和任务记录会保留。'))return;
  const controls=button.closest('.pf-team-member-row').querySelectorAll('button'),label=button.textContent;
  for(const control of controls)control.disabled=true;button.textContent='删除中…';
  try{
    await pfApi('/api/members/'+encodeURIComponent(id),{method:'DELETE'});
    await pfShowMembers();showToast('成员已删除，团队素材和历史任务已保留。','success');
  }finally{for(const control of controls)control.disabled=false;button.textContent=label;}
}

// A small, restricted dispatcher keeps original UI handlers without eval or inline script permissions.
function pfSplit(code,separator) {
  const parts=[];let start=0,quote='',escaped=false,depth=0;
  for(let i=0;i<code.length;i++){const c=code[i];if(escaped){escaped=false;continue;}if(quote){if(c==='\\')escaped=true;else if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c==='('||c==='[')depth++;if(c===')'||c===']')depth--;if(c===separator&&depth===0){parts.push(code.slice(start,i));start=i+1;}}
  parts.push(code.slice(start));return parts.map(x=>x.trim()).filter(Boolean);
}
function pfArgument(value,element,event) {
  if(value==='this')return element;if(value==='event')return event;if(value==='this.value')return element.value;
  if(value==='this.files && this.files[0]')return element.files&&element.files[0];
  if(value==='true')return true;if(value==='false')return false;if(value==='null')return null;
  if(/^-?\d+(?:\.\d+)?$/.test(value))return Number(value);
  if(/^'(?:[^'\\]|\\.)*'$/.test(value))return value.slice(1,-1).replace(/\\(['\\])/g,'$1');
  if(/^"(?:[^"\\]|\\.)*"$/.test(value))return JSON.parse(value);
  throw new Error('Unsupported UI argument');
}
function pfDispatch(code,element,event) {
  if(code.replace(/\s+/g,'').replace(/;$/,'')===`if(event.target===this||event.target.tagName==='path'||event.target.tagName==='svg'||event.target.className==='upload-text')document.getElementById('imageInput').click()`){
    if(event.target===element||['path','svg'].includes(event.target.tagName)||event.target.className==='upload-text')document.getElementById('imageInput').click();return;
  }
  if(code.startsWith('if(currentImageForEdit){')){if(currentImageForEdit)openInpaintEditor(currentImageForEdit,createSourceId(currentImageForEdit));else showToast('请先点击一张图片','warning');return;}
  for(const statement of pfSplit(code,';')) {
    if(statement==='event.stopPropagation()'){event.stopPropagation();continue;}
    if(statement==='inpaintState.targetText=this.value'){inpaintState.targetText=element.value;continue;}
    if(statement==='inpaintState.textRepairNote=this.value'){inpaintState.textRepairNote=element.value;continue;}
    let m=statement.match(/^document\.getElementById\('([\w-]+)'\)\.click\(\)$/);
    if(m){document.getElementById(m[1]).click();continue;}
    m=statement.match(/^document\.getElementById\('([\w-]+)'\)\.classList\.toggle\('open'\)$/);
    if(m){document.getElementById(m[1]).classList.toggle('open');continue;}
    if(statement==="document.getElementById('prompt').value = ''"){document.getElementById('prompt').value='';continue;}
    m=statement.match(/^([\w$]+)\(([\s\S]*)\)$/);
    if(!m||!Object.hasOwn(pfActionTable,m[1]))throw new Error('Unsupported UI action: '+statement);
    pfActionTable[m[1]](...pfSplit(m[2],',').map(arg=>pfArgument(arg,element,event)));
  }
}
const pfBoundEvents=new WeakMap();
function pfBindEvents(root) {
  for(const type of ['click','dblclick','input','change']){
    const selector='[data-pf-'+type+']';
    const nodes=[...(root.matches?.(selector)?[root]:[]),...root.querySelectorAll(selector)];
    for(const node of nodes){let bound=pfBoundEvents.get(node);if(!bound){bound=new Set();pfBoundEvents.set(node,bound);}if(bound.has(type))continue;bound.add(type);node.addEventListener(type,event=>{try{pfDispatch(node.getAttribute('data-pf-'+type),node,event);}catch(e){console.error('PixelForge UI action:',e.message);showToast('这个操作暂时无法执行，请刷新后重试。','error');}});}
  }
}

document.addEventListener('click',async event=>{
  const el=event.target.closest('button,[data-team-action]');if(!el)return;
  try{
    const action=el.dataset.teamAction;
    if(action==='close')pfCloseTeam();if(action==='assets')await pfShowAssets();if(action==='tasks')await pfShowTasks();if(action==='account')pfShowAccount();if(action==='members')await pfShowMembers();
    if(action==='node-settings')await pfOpenSettings();if(action==='node-check')await pfCheckNode();
    if(action==='node-add')pfEditPoolNode();if(el.dataset.nodeEdit)pfEditPoolNode(el.dataset.nodeEdit);if(el.dataset.nodeCheck)await pfCheckPoolNode(el.dataset.nodeCheck);if(el.dataset.nodeToggle)await pfTogglePoolNode(el.dataset.nodeToggle);
    if(action==='import-models')await pfImportModels();
    if(action==='model-default')pfSaveModelDefault();if(action==='model-default-reset')pfResetModelDefault();
    if(action==='text-model-add')pfAddTextModel();if(action==='text-save')await pfSaveTextSettings();
    if(action==='text-models')await pfTestTextSettings(true);if(action==='text-check')await pfTestTextSettings(false);
    if(action==='prompt-apply')pfUseOptimizedPrompt();if(action==='prompt-undo')pfUndoPrompt();if(action==='prompt-cancel')pfCancelPrompt();
    if(action==='prompt-write')await pfWritePrompt();
    if(action==='prompt-plan-view')pfShowPromptPlan();if(action==='prompt-plan-compile')await pfCompilePromptPlan();
    if(action==='logout'){await pfApi('/api/auth/logout',{method:'POST'});location.reload();}
    if(el.dataset.assetRef||el.dataset.assetEdit){const id=el.dataset.assetRef||el.dataset.assetEdit,a=pfSharedAssets.find(x=>x.id===id),blob=await(await fetch('/media/'+id)).blob();const file=new File([blob],a.name,{type:blob.type});pfCloseTeam();if(el.dataset.assetEdit){const data=await fetchImageAsDataUrl('/media/'+id);openInpaintEditor(data,createSourceId(data));}else if(currentMode==='batch_image'){await handleBatchFiles([file]);}else{updateTabs('i2i');await handleFiles([file]);}}
    if(el.dataset.taskResult){const url=location.origin+'/media/'+el.dataset.taskResult;pfCloseTeam();showImageInResultArea(await fetchImageAsDataUrl(url),{title:'团队任务结果',sourceType:'team'});}
    if(el.dataset.taskCancel){if(!confirm('停止等待后，上游可能继续处理或计费。确认停止等待？'))return;await pfApi('/api/tasks/'+el.dataset.taskCancel+'/cancel',{method:'POST'});await pfShowTasks();}
    if(el.dataset.memberId){await pfApi('/api/members/'+el.dataset.memberId,{method:'PATCH',body:{disabled:el.dataset.disabled==='1'}});await pfShowMembers();}
    if(el.dataset.memberDelete)await pfDeleteMember(el);
  }catch(e){showToast(e.message,'error');}
});
document.addEventListener('input',e=>{if(e.target.id==='pfSharedSearch')pfRenderAssets(e.target.value);if(e.target.id==='prompt')pfPromptTools();if(e.target.closest('#pfPromptPlanForm'))pfPlanChanged();if(e.target.id==='pfOptimizedPrompt'&&pfPromptDraft?.plan)pfPromptDraft.lastCompiledPrompt=e.target.value;});
document.addEventListener('change',e=>{if(e.target.closest('#pfPromptPlanForm'))pfPlanChanged();});
document.addEventListener('change',async e=>{if(e.target.id!=='pfSharedUpload')return;try{for(const file of e.target.files)await pfUpload(file);await pfShowAssets();showToast('素材已上传','success');}catch(error){showToast(error.message,'error');}});
document.addEventListener('submit',async e=>{
  if(e.target.id==='pfNodeForm'){e.preventDefault();await pfSaveNodeForm(e.target);return;}
  const form=e.target;if(!['pfAuthForm','pfPasswordForm','pfMemberForm'].includes(form.id))return;e.preventDefault();const values=Object.fromEntries(new FormData(form)),button=form.querySelector('button');button.disabled=true;
  try{
    if(form.id==='pfAuthForm'){const data=await pfApi('/api/auth/'+(pfTeamState.setup?'setup':'login'),{method:'POST',body:values});pfSyncState(data);pfTeamState.setup=false;document.getElementById('pfTeamModal').dataset.locked='0';pfCloseTeam();showToast('已登录，可以开始使用。','success');}
    if(form.id==='pfPasswordForm'){const data=await pfApi('/api/account/password',{method:'POST',body:values});pfTeamState.csrf=data.csrf;form.reset();showToast('密码已更新','success');}
    if(form.id==='pfMemberForm'){await pfApi('/api/members',{method:'POST',body:values});await pfShowMembers();showToast('成员已创建','success');}
  }catch(error){form.querySelector('.pf-team-error').textContent=error.message;}finally{button.disabled=false;}
});
document.addEventListener('DOMContentLoaded',async()=>{
  pfInitPlatformPicker();
  pfInitLanguagePicker();
  pfInitCreativeGoal();
  pfPromptTools();
  pfBindEvents(document);new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1)pfBindEvents(node);}).observe(document.body,{childList:true,subtree:true});
  try{const state=await pfApi('/api/bootstrap');pfSyncState(state);if(pfTeamState.preview){document.querySelector('.logo-sub').textContent='原版页面预览 · 登录后使用';}else if(!state.user)pfShowAuth(state.setup);}
  catch(e){pfModal('暂时无法连接网站',`<p>${pfEsc(e.message)}</p><p>请确认后端服务正在运行，然后刷新页面。</p>`,true);}
});
