/* Creative controls and independently planned image suites. No API keys live here. */
var pfGoalOptionsScope=null,pfGoalValues={},pfSuiteReady=null,pfSuiteSubmitting=false,pfHookAdoption=null;
function pfEditablePlanSections(plan){return [...PF_PROMPT_PLAN_SECTIONS,...(plan?.hook?[PF_HOOK_PLAN_SECTION]:[])];}
function pfRememberHookPlan(draft,prompt){
  pfHookAdoption=draft.plan?.hook&&draft.generation?{userId:draft.userId,prompt,contextKey:JSON.stringify(draft.context),sourcesKey:JSON.stringify(draft.sources),generation:{...draft.generation}}:null;
}
function pfHookMatches(){return !!pfHookAdoption&&pfCurrentCreativeGoal()==='hook'&&pfTeamState.user?.id===pfHookAdoption.userId&&document.getElementById('prompt').value===pfHookAdoption.prompt&&JSON.stringify(pfPromptContext())===pfHookAdoption.contextKey&&JSON.stringify(pfPromptSources())===pfHookAdoption.sourcesKey;}
function pfUpdateHookSettings(){
  const notice=document.getElementById('pfHookSettings');if(!notice)return;
  notice.hidden=pfCurrentCreativeGoal()!=='hook'||!pfHookAdoption;
  if(notice.hidden)return;
  notice.textContent=pfHookMatches()?'已采用噱头方案：'+pfOutputLanguageLabel(pfHookAdoption.generation.outputLanguage)+(pfHookAdoption.generation.size?' · 请求 '+pfHookAdoption.generation.size+' 像素（实际以节点返回为准）':''):'原文、图片或设置已修改，已采用的噱头参数已过期；请重新分析并采用，当前按面板参数请求。';
}
var pfBuildQueueTaskOriginal=buildQueueTask;
buildQueueTask=function(){
  const task=pfBuildQueueTaskOriginal();if(!task||!pfHookMatches())return task;
  const g=pfHookAdoption.generation;task.output_language=g.outputLanguage;task.payload.output_language=g.outputLanguage;
  if(g.size&&/^\d{2,5}x\d{2,5}$/.test(g.size)){
    const [width,height]=g.size.split('x').map(Number);
    Object.assign(task,{size:g.aspectRatio,ratio:g.aspectRatio,finalSize:g.size,width,height});
    Object.assign(task.payload,{size:g.size,finalSize:g.size,width,height,image_size:g.size,aspect_ratio:g.aspectRatio,ratio:g.aspectRatio,requested_ratio:g.aspectRatio});
  }
  return task;
};
function pfSyncGoalOptions(){
  const scope=pfTeamState.user&&!pfTeamState.preview?pfTeamState.user.id:'';
  if(scope===pfGoalOptionsScope)return;
  pfGoalOptionsScope=scope;pfGoalValues={};pfSuiteReady=null;pfHookAdoption=null;
  if(scope)try{const value=JSON.parse(localStorage.getItem('pf_goal_options:'+scope));if(value&&typeof value==='object'&&!Array.isArray(value))pfGoalValues=value;}catch{}
  pfRenderGoalOptions();pfUpdateSuiteControls();
}
function pfCurrentGoalOptions(){
  const result={};
  for(const field of PF_CREATIVE_OPTION_FIELDS.filter(field=>field.goals.includes(pfCurrentCreativeGoal()))){
    const value=pfGoalValues[field.key];
    if(field.type==='select')result[field.key]=field.options.some(option=>option.value===value)?value:field.default;
    else if(typeof value==='string'&&value.trim())result[field.key]=value.trim().slice(0,field.maxLength);
  }
  return result;
}
function pfRenderGoalOptions(){
  const area=document.getElementById('pfGoalOptions');if(!area)return;
  const values=pfCurrentGoalOptions();
  area.innerHTML=PF_CREATIVE_OPTION_FIELDS.filter(field=>field.goals.includes(pfCurrentCreativeGoal())).map(field=>{
    const id='pfGoal_'+field.key,value=values[field.key]??'';
    const control=field.type==='select'?`<select id="${id}" data-goal-option="${field.key}">${field.options.map(option=>`<option value="${pfEsc(option.value)}"${option.value===value?' selected':''}>${pfEsc(option.label)}</option>`).join('')}</select>`:`<textarea id="${id}" data-goal-option="${field.key}" rows="2" maxlength="${field.maxLength}" placeholder="${pfEsc(field.placeholder)}">${pfEsc(value)}</textarea>`;
    return `<label class="pf-goal-option ${field.type==='textarea'?'pf-goal-wide':''}" for="${id}">${pfEsc(field.label)}${control}</label>`;
  }).join('');
  if(pfCurrentCreativeGoal()==='hook')area.innerHTML='<details class="pf-hook-options"'+(Object.keys(values).length?' open':'')+'><summary>补充噱头、卖点和对比要求（可选）</summary>'+area.innerHTML+'</details>';
}
function pfAssertGoalInputs(context){
  const o=context.goalOptions||{};
  if(context.creativeGoal==='suite'&&context.mode==='batch_image')throw new Error('商品详情套图请在文生图或图生图使用；批量换装仍逐张处理模特图。');
  if(context.creativeGoal==='size'||context.creativeGoal==='suite'&&o.measurements){
    if(!o.measurements||!/[0-9]/.test(o.measurements)||!/(?:cm|mm|厘米|毫米|英寸|\bin\b)/i.test(o.measurements))throw new Error('请先填写实际尺寸数值和单位，例如：M 胸围96cm、衣长65cm。');
  }
  if(o.marketingStyle==='promotion'&&!o.offer)throw new Error('请填写实际价格或优惠信息，再使用促销排版。');
  if(context.creativeGoal==='colors'&&context.referenceCount<2&&!o.colors)throw new Error('请上传多色商品图，或填写真实颜色清单。');
}
function pfSuiteMatches(ready){return !!ready&&pfTeamState.user?.id===ready.userId&&document.getElementById('prompt').value===ready.summary&&JSON.stringify(pfPromptContext())===ready.contextKey&&JSON.stringify(pfPromptSources())===ready.sourcesKey;}
function pfUpdateSuiteControls(){
  const suite=pfCurrentCreativeGoal()==='suite',notice=document.getElementById('pfSuiteReady'),button=document.getElementById('generateBtn');
  const optimize=document.getElementById('pfPromptOptimizeBtn');
  if(optimize&&!pfTeamState.optimizing){optimize.textContent=pfCurrentCreativeGoal()==='hook'?'✨ 噱头图优化':'✨ COD 提示词优化';optimize.title=pfCurrentCreativeGoal()==='hook'?'上传产品图后点击，分析图片并拆解噱头、文案、场景和对比布局':'COD 广告方向：商品醒目、强视觉对比、真实卖点；保留商品外观，优化后先对比';}
  if(notice){notice.hidden=!suite;notice.textContent=!suite?'':pfSuiteMatches(pfSuiteReady)?(pfSuiteReady.submitted?'本套图已提交，请从队列或团队任务查看，不会重复提交。':pfSuiteReady.pendingBody?'上次提交结果待确认；再次点击会核对同一组任务。':'已采用 '+pfSuiteReady.prompts.length+' 张独立方案，点击生成提交整套任务。'):'先上传商品图 → AI 帮写 → 核对并采用每张方案。套图按这里的张数生成，不使用普通数量。';}
  if(button&&suite&&!button.classList.contains('is-cancel')){button.dataset.suite='1';button.innerHTML=getGenerateButtonHtml(pfSuiteSubmitting?'正在提交整套…':'生成整套 ('+(pfCurrentGoalOptions().suiteCount||5)+'张)');button.disabled=pfSuiteSubmitting;}
  else if(button&&!suite&&button.dataset.suite){delete button.dataset.suite;button.innerHTML=getGenerateButtonHtml('生成 ('+currentCount+'张)');button.disabled=false;}
  pfUpdateHookSettings();
}
function pfSuiteField(field,id,value){
  let control;
  if(field.type==='number')control=`<input id="${id}" type="number" min="${field.min}" max="${field.max}" step="0.1" value="${pfEsc(value)}">`;
  else if(field.type==='select')control=`<select id="${id}">${field.options.map(option=>`<option value="${option.value}"${value===option.value?' selected':''}>${pfEsc(option.label)}</option>`).join('')}</select>`;
  else control=`<textarea id="${id}" rows="2" maxlength="${field.maxLength}"${field.required?' required':''}>${pfEsc(value)}</textarea>`;
  return `<label class="pf-plan-field${field.type==='number'?' pf-plan-number':''}" for="${id}">${pfEsc(field.label)}${control}</label>`;
}
function pfReadSuitePlan(){
  const plan={version:2};
  const read=(fields,prefix)=>Object.fromEntries(fields.map(field=>{const input=document.getElementById(prefix+field.key);return [field.key,field.type==='number'?(input.value===''?NaN:Number(input.value)):input.value];}));
  for(const section of PF_PROMPT_PLAN_SECTIONS.slice(0,2))plan[section.key]=read(section.fields,'pfPlan_'+section.key+'_');
  plan.shots=pfPromptDraft.plan.shots.map((_shot,index)=>({type:document.getElementById('pfSuite_'+index+'_type').value,...read(PF_PROMPT_PLAN_SECTIONS[2].fields,'pfSuite_'+index+'_')}));
  return plan;
}
function pfSuiteOutputValues(){return pfPromptDraft.plan.shots.map((shot,index)=>({name:shot.name,type:shot.type,prompt:document.getElementById('pfSuitePrompt_'+index).value}));}
function pfShowSuitePlan(){
  const d=pfPromptDraft;
  if(!Array.isArray(d.prompts)||d.prompts.length!==d.plan.shots.length){pfPromptStatus('网站未返回完整的逐张提示词，请重新进行 AI 帮写。','error');return;}
  const common=PF_PROMPT_PLAN_SECTIONS.slice(0,2).map((section,index)=>`<details class="pf-plan-section" ${index===0?'open':''}><summary><span>${index+1}</span>${pfEsc(section.label)} · 全套共用</summary><div class="pf-plan-field-grid">${section.fields.map(field=>pfSuiteField(field,'pfPlan_'+section.key+'_'+field.key,d.plan[section.key][field.key])).join('')}</div></details>`).join('');
  const shots=d.plan.shots.map((shot,index)=>`<details class="pf-plan-section" ${index===0?'open':''}><summary><span>${index+1}</span>${pfEsc(shot.name)}</summary><div class="pf-plan-field-grid"><label class="pf-plan-field">图片用途<select id="pfSuite_${index}_type">${PF_SUITE_SHOT_TYPES.map(type=>`<option value="${type.value}"${shot.type===type.value?' selected':''}>${pfEsc(type.label)}</option>`).join('')}</select></label>${PF_PROMPT_PLAN_SECTIONS[2].fields.map(field=>pfSuiteField(field,'pfSuite_'+index+'_'+field.key,shot[field.key])).join('')}</div></details>`).join('');
  const outputs=d.prompts.map((item,index)=>`<details class="pf-suite-output" ${index===0?'open':''}><summary>第 ${index+1} 张 · ${pfEsc(item.name)}</summary><label for="pfSuitePrompt_${index}">本张最终提示词 · 可编辑</label><textarea id="pfSuitePrompt_${index}" data-suite-prompt="${index}" maxlength="8000">${pfEsc(item.prompt)}</textarea></details>`).join('');
  const refs=d.selection.entries.map((entry,index)=>`<figure><img src="${pfEsc(entry.source)}" alt="商品参考图 ${index+1}"><figcaption>参考图 ${index+1}</figcaption></figure>`).join('');
  pfModal('AI 帮写 · 商品详情套图方案',`<div class="pf-plan-context"><span>${d.plan.shots.length} 张独立方案</span><span>${pfEsc(pfTargetPlatformLabel(d.context.targetPlatform||'auto'))}</span><span>${pfEsc(pfOutputLanguageLabel(d.context.outputLanguage))}</span><span>${pfEsc(d.context.aspectRatio)}</span></div><p class="pf-team-help pf-plan-intro">${pfEsc(d.selection.note)} 全套共用商品与视觉规范，每张有自己的用途、构图和提示词。修改左侧方案后先更新提示词；采用后点击生成才会提交任务。</p><div class="pf-plan-layout"><div class="pf-plan-sidebar"><div class="pf-prompt-refstrip">${refs}</div><fieldset id="pfPromptPlanForm">${common}${shots}</fieldset></div><div class="pf-plan-output">${outputs}<details class="pf-plan-original"><summary>原始补充要求</summary><textarea readonly>${pfEsc(d.requirements)}</textarea></details><p id="pfPlanStatus" class="pf-prompt-status" role="status" aria-live="polite"></p></div></div><div class="pf-plan-footer"><button class="btn-cancel" data-team-action="prompt-plan-compile">按方案更新提示词</button><span>不调用 AI · 每张单独编译</span><button class="btn-save" data-team-action="prompt-apply">采用整套 ${d.plan.shots.length} 张方案</button><button class="btn-cancel" data-team-action="close">暂不采用</button></div>`);
  document.querySelector('#pfTeamModal .modal-container').classList.add('pf-plan-modal');pfPlanControls();pfPlanStatus(pfPlanDirty()?'方案已修改，请先更新每张提示词。':'每张提示词已就绪，请核对商品、文案与尺码数据。',pfPlanDirty()?'warning':'success');
}
async function pfCompileSuitePlan(){
  const d=pfPromptDraft,form=document.getElementById('pfPromptPlanForm');if(!form||d.compiling)return;
  if(!pfPromptInputsMatch(d)){pfPlanStatus('图片或设置已改变，请重新进行 AI 帮写。','warning');return;}
  const plan=pfReadSuitePlan(),snapshot=JSON.stringify(plan),outputs=JSON.stringify(pfSuiteOutputValues());
  d.plan=plan;d.compiling=true;form.disabled=true;pfPlanControls();pfPlanStatus('正在更新每张提示词，不调用 AI…');
  const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),15000);
  try{
    const r=await pfApi('/api/prompt-plan/compile',{method:'POST',signal:controller.signal,body:{plan,prompt:d.requirements,context:d.context}});
    if(pfPromptDraft!==d||document.getElementById('pfPromptPlanForm')!==form)return;
    if(!pfPromptInputsMatch(d)||snapshot!==JSON.stringify(pfReadSuitePlan())||outputs!==JSON.stringify(pfSuiteOutputValues())){pfPlanStatus('内容已修改，本次更新没有覆盖你的编辑，请重新更新。','warning');return;}
    if(r.plan?.version!==2||!Array.isArray(r.prompts)||r.prompts.length!==plan.shots.length||r.prompts.some(item=>typeof item.prompt!=='string'||!item.prompt.trim()))throw new Error('套图方案返回不完整，请重试。');
    d.plan=r.plan;d.prompts=r.prompts;d.compiledPlanKey=JSON.stringify(r.plan);d.compiling=false;pfShowSuitePlan();pfPlanStatus('已逐张更新提示词，可以采用整套方案。','success');
  }catch(e){if(pfPromptDraft===d&&document.getElementById('pfPromptPlanForm')===form)pfPlanStatus(e.name==='AbortError'?'更新超时，你的编辑已保留。':e.message,'error');}
  finally{clearTimeout(deadline);d.compiling=false;form.disabled=false;if(pfPromptDraft===d)pfPlanControls();}
}
function pfUseSuitePlan(){
  const d=pfPromptDraft;if(d.compiling||pfPlanDirty()){pfPlanStatus('方案有修改，请先更新每张提示词。','warning');return;}
  if(!pfPromptInputsMatch(d)){pfPlanStatus('原文、图片或设置已改变，请重新进行 AI 帮写。','warning');return;}
  const prompts=pfSuiteOutputValues().map(item=>({...item,prompt:item.prompt.trim()}));
  if(prompts.some(item=>!item.prompt||item.prompt.length>8000)||new Set(prompts.map(item=>item.prompt)).size!==prompts.length){pfPlanStatus('每张需要不同的非空提示词，且不超过 8000 字。','warning');return;}
  // A short adoption receipt keeps the original brief distinct from the individual prompts.
  const summary='【已采用商品详情套图 · '+prompts.length+' 张】\n'+prompts.map((item,index)=>(index+1)+'. '+item.name).join('\n')+'\n\n每张使用独立提示词；点击「查看规划方案」可继续编辑。修改商品、设置或这段内容后，请重新规划并采用。';
  const identity=JSON.stringify({prompts,userId:d.userId,context:d.context,sources:d.sources});
  if(pfSuiteReady?.identity!==identity)pfSuiteReady={prompts,userId:d.userId,summary,contextKey:JSON.stringify(d.context),sourcesKey:JSON.stringify(d.sources),identity,requestKey:pfRandomKey(),submitted:false};
  const input=document.getElementById('prompt');if(input.value!==summary)pfPromptUndo={original:d.original,applied:summary};input.value=summary;
  d.original=summary;d.compiledPrompt=summary;d.prompts=prompts;input.dispatchEvent(new Event('input',{bubbles:true}));pfCloseTeam();pfPromptStatus('已采用 '+prompts.length+' 张方案。点击生成会一次提交整套独立任务，完成后存入团队作品。','success');
}
async function pfGenerateSuite(){
  if(pfSuiteSubmitting||!pfRequireLogin())return;
  const ready=pfSuiteReady;
  try{
    pfAssertGoalInputs(pfPromptContext());
    if(!pfSuiteMatches(ready))throw new Error('请先点击 AI 帮写，核对并采用套图方案；修改图片或设置后需要重新规划。');
    if(ready.submitted){showToast('这套方案已提交，请查看队列或团队任务。','info');return;}
    if(!pfTeamState.configured)throw new Error('请先配置图片 API。');
    pfSuiteSubmitting=true;pfUpdateSuiteControls();
    if(!ready.pendingBody){
      const base=buildQueueTask();if(!base)throw new Error('请核对生图设置。');
      const refs=[];for(const source of base.payload.images_base64||[])refs.push(await pfReferenceId(source));
      if(!pfSuiteMatches(ready))throw new Error('上传期间图片或设置已修改，整套任务尚未提交，请重新规划。');
      const payload=base.payload,resolution=String(payload.resolution||'').toUpperCase(),ratio=String(payload.aspect_ratio||payload.ratio||'');
      ready.baseTask=base;ready.pendingBody={...pfPayloadOutputOptions(payload),prompts:ready.prompts.map(({name,prompt})=>({name,prompt:pfStudioQueuePrompt(prompt)})),requestKey:ready.requestKey,model:payload.model,size:/^\d+x\d+$/.test(payload.finalSize||'')?payload.finalSize:/^\d+x\d+$/.test(payload.size||'')?payload.size:'auto',referenceIds:refs,targetPlatform:payload.target_platform||'auto',outputLanguage:payload.output_language||'',...(['1K','2K','4K'].includes(resolution)?{resolution}:{}),...(/^\d+:\d+$/.test(ratio)?{aspectRatio:ratio}:{})};
    }
    const result=await pfApi('/api/tasks/suite',{method:'POST',body:ready.pendingBody});
    if(!Array.isArray(result.tasks)||result.tasks.length!==ready.prompts.length||result.tasks.some(item=>!item.id))throw new Error('返回结果不完整，请先核对团队任务；再次点击会核对同一组任务。');
    ready.submitted=true;
    // Server jobs already exist. Browser queue entries only watch their IDs and save results locally.
    if(pfTeamState.user?.id===ready.userId){
      for(const [index,remote] of result.tasks.entries()){
        if(generationQueue.some(task=>task.payload?.pfServerTaskId===remote.id))continue;
        const base=ready.baseTask,item=ready.prompts[index];
        generationQueue.push({...base,id:queueTaskId++,count:1,title:(index+1)+'/'+ready.prompts.length+' '+item.name,prompt:item.prompt,pfSuiteRemote:true,payload:{...base.payload,prompt:item.prompt,pfServerTaskId:remote.id},status:'waiting',progress:0,finished:0,createdAt:new Date(),startedAt:null,completedAt:null,previewUrl:'',imageUrls:[]});
      }
      renderQueue();processGenerationQueue();pfPromptStatus('整套 '+result.tasks.length+' 个任务已提交服务器，关闭网页后仍会继续；结果可在团队任务中查看。','success');
    }
  }catch(e){pfPromptStatus((ready?.pendingBody&&!ready.submitted?'提交结果待确认，请先查看团队任务；再次点击会核对同一组，不会重复创建。 ':'')+e.message,'error');}
  finally{pfSuiteSubmitting=false;pfUpdateSuiteControls();}
}
// Waiting suite entries are already server jobs, unlike ordinary unsent queue entries.
var pfCancelQueueOriginal=cancelQueue,pfRetryQueueOriginal=retryQueueTask,pfRemoveQueueOriginal=removeQueueTask;
cancelQueue=function(){
  const waiting=generationQueue.filter(task=>task.pfSuiteRemote&&task.status==='waiting');
  pfCancelQueueOriginal();
  waiting.forEach(task=>{task.cancellationWarning='已请求服务器取消；上游可能仍在处理，请核对团队任务。';pfApi('/api/tasks/'+task.payload.pfServerTaskId+'/cancel',{method:'POST'}).catch(()=>showToast('取消请求未确认，请查看团队任务。','warning'));});
};
retryQueueTask=async function(id){const task=generationQueue.find(item=>item.id===id);
  if(task?.errorKind==='team_uncertain'){await pfShowTasks();return;}
  if(task?.errorKind==='result_fetch'){
    if(task.pfReading)return;
    task.pfReading=true;
    try{
      const url=new URL(task.sourceUrl,location.origin);
      if(url.origin!==location.origin||!/^\/media\/[\w-]+$/.test(url.pathname)||url.search||url.hash){await pfShowTasks();return;}
      const data=await pfReadTaskResult(url.pathname.slice(7));
      if(!generationQueue.includes(task))return;
      if(Number(task.count||1)===1){
        Object.assign(task,{status:'completed',previewUrl:data,imageUrls:[data],errorKind:'',errorMessage:'',progress:100,finished:1});
        if(task.taskType==='local_edit')Object.assign(task,{resultImage:data,resultPreviewUrl:data,queueThumbUrl:data});
      }
      showImageInResultArea(data,{title:'已取回原图',sourceType:'team',prompt:task.prompt,model:task.model});renderQueue();
      showToast('已读取原图，没有重新生成。','success');
    }catch(e){showToast(e.message,'warning');}finally{task.pfReading=false;}return;
  }
  if(task?.pfSuiteRemote){showToast('请先在团队任务核对结果；重新生成需要重新规划并采用新方案。','warning');return;}return pfRetryQueueOriginal(id);};
removeQueueTask=function(id){const task=generationQueue.find(item=>item.id===id);if(task?.pfSuiteRemote&&task.status==='waiting'){showToast('整套任务已在服务器排队，请先取消任务或在团队任务查看。','info');return;}return pfRemoveQueueOriginal(id);};
document.addEventListener('input',e=>{
  const key=e.target.dataset.goalOption;
  if(key){const field=PF_CREATIVE_OPTION_FIELDS.find(item=>item.key===key);pfGoalValues[key]=key==='suiteCount'?Number(e.target.value):e.target.value;if(pfGoalOptionsScope)try{localStorage.setItem('pf_goal_options:'+pfGoalOptionsScope,JSON.stringify(pfGoalValues));}catch{}pfUpdateSuiteControls();}
  if(e.target.dataset.suitePrompt!==undefined&&pfPromptDraft?.plan?.version===2)pfPromptDraft.prompts[Number(e.target.dataset.suitePrompt)].prompt=e.target.value;
});
document.addEventListener('change',e=>{if(e.target.dataset.goalOption!==undefined)e.target.dispatchEvent(new Event('input',{bubbles:true}));});
