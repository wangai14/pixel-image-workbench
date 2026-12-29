import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { targetPlatforms } from '../lib/platforms.mjs';
import { outputLanguages } from '../lib/languages.mjs';
import { creativeGoals,creativeOptionFields } from '../lib/creative-goals.mjs';
import { MAX_WRITING_IMAGES } from '../lib/prompt-writer.mjs';
import { promptPlanSections,suiteShotTypes } from '../lib/prompt-plan.mjs';
import {roles,skills,goalSkills,studioBlock,matchSkill} from '../lib/studio.mjs';
import {hookPlanSection} from '../lib/hook-plan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const original = readFileSync(path.join(root, 'reference/PixelForge_v4.4.7.original.html'), 'utf8');
let html = original;
let core = '';
html = html.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => {
  writeFileSync(path.join(root, 'public/pixelforge.css'), css);
  return '<link rel="stylesheet" href="/pixelforge.css"><link rel="stylesheet" href="/pf-team.css"><link rel="stylesheet" href="/pf-workspace.css">';
});
html = html.replace(/<script>([\s\S]*?)<\/script>/, (_, source) => {
  core = source;
  return '<script src="/pixelforge.js"></script><script src="/pf-actions.js"></script><script src="/pf-team.js"></script><script src="/pf-goals.js"></script><script src="/pf-studio.js"></script><script src="/pf-catalog.js"></script><script src="/pf-workspace.js"></script><script src="/pf-video.js"></script>';
});
if (!core) throw new Error('Original script not found');
core='const PF_TARGET_PLATFORMS='+JSON.stringify(targetPlatforms)+';\n'+core;
core='const PF_OUTPUT_LANGUAGES='+JSON.stringify(outputLanguages)+';\n'+core;
core='const PF_CREATIVE_GOALS='+JSON.stringify(creativeGoals.map(({value,label})=>({value,label})))+';\n'+core;
core='const PF_CREATIVE_OPTION_FIELDS='+JSON.stringify(creativeOptionFields)+';\nconst PF_SUITE_SHOT_TYPES='+JSON.stringify(suiteShotTypes)+';\n'+core;
core='const PF_WRITING_IMAGE_LIMIT='+MAX_WRITING_IMAGES+';\n'+core;
core='const PF_PROMPT_PLAN_SECTIONS='+JSON.stringify(promptPlanSections)+';\n'+core;
core='const PF_HOOK_PLAN_SECTION='+JSON.stringify(hookPlanSection)+';\n'+core;

function replaceFunction(name, replacement) {
  const pattern = new RegExp('^      (?:async )?function '+name+'\\([^]*?^      }', 'm');
  if (!pattern.test(core)) throw new Error('Missing function: '+name);
  core = core.replace(pattern, () => replacement);
}

// Keep the source layout, editor, presets and queue. Only replace service integration.
core = core.replace(/const DEFAULT_MODEL = "[^"]+";/, 'let DEFAULT_MODEL = "team-image";');
core = core.replace(/const modelProviders = \[[\s\S]*?\n      \];/, `const modelProviders = [{
  provider: 'gpt25', label: '我的图片服务', short: '自有 API', family: 'gpt', defaultModel: 'team-image',
  groups: [{group: '管理员配置的图片模型', models: [{label: '自有 API', baseValue: 'team-image', tag: '团队共用', variants: {'1K':'team-image','2K':'team-image','4K':'team-image'}}]}]
}];`);
core = core.replace('var m = String(model || "");', 'var m = String(model || ""); if (isAllowedModelValue(m)) return "gpt25";');
const ratioChoices=[
  ['1:1','1:1 正方形'],['2:3','2:3 竖版'],['3:2','3:2 横版'],['3:4','3:4 竖版'],
  ['4:3','4:3 横版'],['4:5','4:5 竖版'],['5:4','5:4 横版'],['9:16','9:16 手机竖版'],
  ['16:9','16:9 宽屏'],['21:9','21:9 超宽屏']
].map(([value,label])=>({value,label}));
core = core.replace(/const ratioOptions = \[[\s\S]*?\n      \];/, 'const ratioOptions = '+JSON.stringify(ratioChoices)+';');
replaceFunction('getCurrentRatioOptions', `function getCurrentRatioOptions() {
  var model=(selectedModel&&selectedModel.baseValue)||DEFAULT_MODEL;
  var sizes=getSizeMapForModel(model);
  return ratioOptions.filter(function(option){return !!sizes[option.value];});
}`);
replaceFunction('switchRatioForProvider', `function switchRatioForProvider() {
  var picker=document.getElementById('ratioPicker');if(!picker||!picker._updateOptions)return;
  var options=getCurrentRatioOptions(),current=document.getElementById('ratio').value;
  picker._updateOptions(options,options.some(function(option){return option.value===current;})?current:'3:4');
  updateResolutionButtons();
}`);
core = core.replace('function initCustomPicker(opts) {', 'function initCustomPicker(opts) {\n        if(opts.hiddenId==="ratio")return pfInitRatioPicker(opts);');
core = core.replace(/(options: getCurrentRatioOptions\(\),\s*defaultValue:) "auto"/, '$1 "3:4"');
core = core.replace('var payload = {', 'var payload = {\n          ...pfOutputOptions(),\n          target_platform: pfCurrentTargetPlatform(),\n          output_language: pfCurrentOutputLanguage(),');
core = core.replace('payload: payload,', 'payload: payload,\n          target_platform: payload.target_platform,\n          output_language: payload.output_language,');
for (const name of ['migrateUnifiedApiKey','migrateLegacyGpt2Selection','migrateLegacyGpt25CSelection','migrateGpt25DefaultChannelToS']) {
  replaceFunction(name, `function ${name}() { return ''; }`);
}
replaceFunction('getConfig', `function getConfig() { return window.pfTeamConfig ? window.pfTeamConfig() : {apiKey:'',baseUrl:location.origin}; }`);
replaceFunction('getStoredActiveApiBaseUrl', `function getStoredActiveApiBaseUrl() { return location.origin; }`);
replaceFunction('normalizeConfiguredApiBaseUrl', `function normalizeConfiguredApiBaseUrl() { return location.origin; }`);
replaceFunction('openModal', `function openModal() { return pfOpenSettings(); }`);
replaceFunction('saveModalConfig', `function saveModalConfig() { return pfSaveSettings(); }`);
replaceFunction('testConnection', `function testConnection() { return pfCheckNode(); }`);
replaceFunction('refreshBalance', `function refreshBalance() { var el=document.getElementById('balanceText'); if(el) el.textContent=(window.pfTeamState && pfTeamState.configured)?'已配置':'待配置'; }`);
replaceFunction('isAllowedModelValue', `function isAllowedModelValue(model) { return getAllModels('gpt25').some(function(m){return m.baseValue===String(model);}); }`);
replaceFunction('getAutoQueueByPrice', `function getAutoQueueByPrice() { return [DEFAULT_MODEL]; }`);
replaceFunction('getLocalEditAutoQueue', `function getLocalEditAutoQueue() { return [DEFAULT_MODEL]; }`);
replaceFunction('getModelPrice', `function getModelPrice() { return null; }`);
replaceFunction('getModelEngineLabel', `function getModelEngineLabel(model) { return model && model.baseValue!=='team-image' ? (model.baseValue===DEFAULT_MODEL?(window.pfSavedDefaultModel&&pfSavedDefaultModel()?'我的默认模型':'团队默认模型'):'本次使用：'+model.baseValue) : '等待配置自己的图片模型'; }`);
core = core.replace('localStorage.setItem("pf_model_allinone", model.baseValue);', 'localStorage.setItem("pf_model_allinone", model.baseValue); if(window.pfRememberModel) pfRememberModel(model.baseValue);');
replaceFunction('auditHighResolutionModelConfig', `function auditHighResolutionModelConfig() { return []; /* Model capabilities now belong to the configured service. */ }`);
replaceFunction('postGenerateImage', `async function postGenerateImage(payload, apiKey, baseUrl, generation) { return pfGenerateImage(payload,generation); }`);
replaceFunction('generateImage', `function generateImage() {
  if(pfCurrentCreativeGoal()==='suite')return pfGenerateSuite();
  if(currentMode==='batch_image')enqueueBatchTasks();else enqueueGenerationTask();
}`);
replaceFunction('setGenerateButtonIdle', `function setGenerateButtonIdle(btn) {
  btn.disabled=false;btn.classList.remove('is-cancel');
  btn.innerHTML=getGenerateButtonHtml('生成 ('+currentCount+'张)');
  if(window.pfUpdateSuiteControls)pfUpdateSuiteControls();
}`);
replaceFunction('localEditFetchOnce', `async function localEditFetchOnce(task,model,generation) {
  var body=task.reqBody||{};
  var result=await pfGenerateImage({...pfPayloadOutputOptions(body),model:model||body.model||task.model, prompt:body.prompt||task.prompt, images_base64:body.image||[], size:body.size||task.size, finalSize:body.size||task.size, resolution:task.resolutionPreset||task.quality},generation);
  return result.ok ? {ok:true,resultUrl:result.imageData,sourceUrl:result.sourceUrl} : {ok:false,cancelled:result.cancelled,error:result.data.error,errorKind:result.data.errorKind,sourceUrl:result.data.sourceUrl};
}`);
// If one tile already has an output or an ambiguous acknowledgement, never offer a paid group retry.
core=core.replace('var firstFailureData = fails[0] && fails[0].data ? fails[0].data : {};','var firstFailureData = (fails.find(function(f){return ["result_fetch","team_uncertain"].includes(f?.data?.errorKind);})||fails[0])?.data||{};');
// Keep result retrieval and uncertain submissions separate from paid generation retries.
core=core.replace('setTaskGenerationError(task, pollResult.error, "局部修改失败");','setTaskGenerationError(task, pollResult.error, "局部修改失败"); if(pollResult.errorKind){task.errorKind=pollResult.errorKind;task.sourceUrl=pollResult.sourceUrl||"";}');
core=core.replace('(task.errorKind === "result_fetch" && task.sourceUrl\n                ?', '(["result_fetch","team_uncertain"].includes(task.errorKind)\n                ?').replace('onclick="openQueueTaskSource(\' + task.id + \', event)" title="打开上游返回的原图地址">↗','onclick="retryQueueTask(\' + task.id + \')" title="不重新提交生图">\' + (task.errorKind==="result_fetch"?"仅重取原图":"查看任务状态") + \'').replace('(canRetry\n                ?', '(canRetry && !["result_fetch","team_uncertain"].includes(task.errorKind)\n                ?');
replaceFunction('optimizeMainPromptWithFallback', `async function optimizeMainPromptWithFallback() { return pfOptimizePrompt(); }`);
core=core.replace('reqBody: req.body,','reqBody: Object.assign({},req.body,pfOutputOptions()),');
replaceFunction('downloadImage', `function downloadImage(dataUrl,filename) {
  var mime=String(dataUrl).match(/^data:image\\/(png|jpeg|webp|gif|svg\\+xml)[;,]/i),ext=mime?({jpeg:'jpg','svg+xml':'svg'}[mime[1]]||mime[1]):'png';
  var a=document.createElement('a');a.href=dataUrl;a.download=(filename?filename.replace(/\\.[^.]+$/,''):'PixelForge_'+Date.now())+'.'+ext;document.body.appendChild(a);a.click();a.remove();
}`);
replaceFunction('syncPromptPlaceholderByMode', `function syncPromptPlaceholderByMode(mode) {
  var input=document.getElementById('prompt');if(!input)return;
  var batch=(mode||getCurrentSourceMode())==='batch_image';
  input.placeholder=batch?'上传固定产品图与批量模特图，点击「AI 帮写」生成逐张处理的提示词。\\n\\n可补充：替换哪件产品、人物与场景需要保留什么、是否添加文字等。':'上传参考图片后，点击右上角「AI 帮写」即可看图生成提示词。\\n\\n也可补充：产品名称、真实卖点、使用人群、需要修改或保留的细节、画面文字等。';
  var help=document.getElementById('pfPromptWriteHelp');if(help)help.textContent=batch?'AI 帮写分析固定产品图与首张模特图，每次最多 12 张；生成结果可编辑。':'无需先写提示词；上传图片后点击 AI 帮写，生成结果可编辑。';
}`);
replaceFunction('clearLegacyHeavyCacheForLightMode', `function clearLegacyHeavyCacheForLightMode() { /* Preserve history; no destructive heuristic migration. */ }`);

// Store only authenticated media pointers, never another copy of image pixels.
replaceFunction('saveToHistory', `function saveToHistory(entry) {
  var job=(window.pfHistoryWriteChain||Promise.resolve()).then(async function(){
    var source;try{source=new URL(entry.sourceUrl,location.origin);}catch(e){return '';}
    if(source.origin!==location.origin||!/^\\/media\\/[\\w-]+$/.test(source.pathname))return '';
    var id='img_'+Date.now()+'_'+Math.random().toString(36).slice(2,10);
    var meta={id:id,timestamp:entry.timestamp||Date.now(),sourceUrl:source.pathname};
    ['prompt','model','modelGroup','sourceMode','sourceModeLabel','size','resolution','finalSize','width','height','actualWidth','actualHeight','taskId','imageIndex','totalCount'].forEach(function(key){if(typeof entry[key]==='string'||typeof entry[key]==='number')meta[key]=entry[key];});
    var all=getHistory();all.unshift(meta);var kept=all.slice(0,30);
    try {localStorage.setItem('pf_history',JSON.stringify(kept));}
    catch(e){showToast('历史索引保存失败，请从团队任务查看结果。','warning');return '';}
    return id;
  });
  window.pfHistoryWriteChain=job.catch(function(){});return job;
}`);
core=core.replace('function getHistoryImage(id) {',`function getHistoryImage(id) {
        var entry=getHistory().find(function(item){return item.id===id;});
        if(entry&&typeof entry.sourceUrl==='string'&&/^\\/media\\/[\\w-]+$/.test(entry.sourceUrl))return Promise.resolve(entry.sourceUrl);`);
replaceFunction('initAutoSave',`async function initAutoSave() { autoSaveEnabled=false;updateAutoSaveUI(); }`);
replaceFunction('toggleAutoSave',`async function toggleAutoSave() { autoSaveEnabled=false;updateAutoSaveUI();showToast('原图由生图服务保存，面板只记录地址；需要副本时请手动下载。','info'); }`);
replaceFunction('selectAutoSaveFolder',`async function selectAutoSaveFolder() { return toggleAutoSave(); }`);
replaceFunction('autoSaveImageToFolder',`async function autoSaveImageToFolder() { return false; }`);
replaceFunction('updateAutoSaveUI',`function updateAutoSaveUI() {
  autoSaveEnabled=false;
  ['autoSaveFolderName','autoSaveFolderNameLeft'].forEach(function(id){var el=document.getElementById(id);if(el){el.textContent='原图由生图服务保存';el.title='面板不重复保存原图；仅返回图片内容的节点使用短时内存预览。';}});
  ['autoSaveToggleIcon','autoSaveToggleIconLeft'].forEach(function(id){var el=document.getElementById(id);if(el)el.hidden=true;});
  var button=document.getElementById('selectFolderBtn');if(button){button.disabled=true;button.textContent='不重复保存原图 · 可手动下载';}
}`);
core = core.replace('var ext = file.name.split(\'.\').pop() || \'png\';', `if(typeof file==='string') file=await (await fetch(file)).blob();
              if(file && file.blob) file=file.blob;
              var ext=/jpe?g/i.test(file.type)?'jpg':(/webp/i.test(file.type)?'webp':'png');`);
core = core.replace('successes.forEach(function (r, index) {', 'await Promise.all(successes.map(async function (r, index) {');
core = core.replace('entry.historyId = saveToHistory(entry);', 'entry.historyId = await saveToHistory(entry);');
core = core.replace(/(autoSaveJobs\.push\(autoSaveImageToFolder[^\n]+\n\s*}\n\s*)}\);/, '$1}));');
core = core.replace(/          saveToHistory\(\{([\s\S]*?)\n          }\);\n          var doneTip/, `          var localEntry = {$1
          };
          localEntry.sourceUrl = pollResult.sourceUrl;
          localEntry.historyId = await saveToHistory(localEntry);
          if(autoSaveEnabled&&autoSaveDirectoryHandle) {
            var localSaved=await autoSaveImageToFolder(resultUrl,localEntry,(task.reqBody||{}).image||[],0);
            if(!localSaved) showToast('局部修改已完成，但文件夹副本未保存；可从团队作品下载。','warning');
          }
          var doneTip`);
// Credentials in this edition are exclusively managed by the authenticated server.
core = core.replace(/localStorage\.getItem\("pf_api_key"\)/g, '""');
core = core.replace(/http:\/\/47\.116\.107\.120:3000/g, '/api');
core = core.replace(/47\.116\.107\.120:3000/g, '团队图片服务');
core = core.replace(/const PIXELFORGE_DEFAULT_API_BASE_URL = "\/api";/, 'const PIXELFORGE_DEFAULT_API_BASE_URL = location.origin;');
core = core.replace('const PIXELFORGE_RELAY_CANDIDATES = Object.freeze([\n        { id: "primary", label: "统一中转站", baseUrl: "/api" },\n      ]);', 'const PIXELFORGE_RELAY_CANDIDATES = Object.freeze([]);');

html = html.replace(/<title>[^<]+<\/title>/, '<title>PixelForge · 我的团队图片工作台</title>');
html = html.replace('PixelForge v4.0 · 图片专版', 'PixelForge v4.4.7 · 团队版');
html = html.replace(/<a\s+class="header-pill beginner-manual-btn"[\s\S]*?<\/a>/, `<button class="header-pill" data-team-action="assets">共享素材</button>
        <button class="header-pill" data-team-action="tasks">团队任务</button>
        <button class="header-pill" data-team-action="account" id="pfAccountButton">登录账号</button>`);
html = html.replace('余额:', '接口:').replaceAll('点击刷新余额','图片服务状态');
html = html.replace('<label class="control-label">输入提示词</label>', `<div class="pf-prompt-heading"><label class="control-label" for="prompt">输入提示词</label><button type="button" id="pfPromptWriteBtn" data-team-action="prompt-write" title="分析已上传的图片，生成可编辑的提示词"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m3 16 9-9 3 3-9 9zM13 2v3m-1.5-1.5h3M5 4v4M3 6h4m9 7v4m-2-2h4"/></svg>AI 帮写</button></div>`);
html = html.replace('placeholder="描述你想要生成的图片...&#10;例如：极具电影感的赛博朋克城市，霓虹灯倒影在积水中，8k分辨率..."', 'placeholder="上传参考图片后，点击右上角「AI 帮写」即可看图生成提示词。&#10;&#10;也可补充：产品名称、真实卖点、使用人群、需要修改或保留的细节、画面文字等。"');
html = html.replace(/(<textarea\s+id="prompt"[\s\S]*?<\/textarea>)/, '$1<p class="pf-prompt-help" id="pfPromptWriteHelp">无需先写提示词；上传图片后点击 AI 帮写，生成结果可编辑。</p>');
html = html.replace('<div class="left-panel-scroll">', `<div class="left-panel-scroll">
        <div class="pf-market-fields">
          <div class="pf-platform-field">
            <label class="control-label" id="pfPlatformLabel" for="pfPlatformPickerTrigger">目标平台</label>
            <div class="custom-picker" id="pfPlatformPicker">
              <button type="button" class="custom-picker-trigger" id="pfPlatformPickerTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="pfPlatformPickerDropdown" aria-labelledby="pfPlatformLabel pfPlatformPickerName">
                <span class="pf-platform-icon" id="pfPlatformTriggerIcon" aria-hidden="true">AI</span><span class="custom-picker-name" id="pfPlatformPickerName">智能匹配</span>
                <span class="custom-picker-arrow" aria-hidden="true"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></span>
              </button>
              <div class="custom-picker-dropdown" id="pfPlatformPickerDropdown" role="listbox" aria-label="目标平台" hidden></div>
            </div>
            <input type="hidden" id="targetPlatform" value="auto"/>
          </div>
          <div class="pf-language-field">
            <label class="control-label" id="pfLanguageLabel" for="pfLanguagePickerTrigger">语言要求</label>
            <div class="custom-picker" id="pfLanguagePicker">
              <button type="button" class="custom-picker-trigger" id="pfLanguagePickerTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="pfLanguagePickerDropdown" aria-labelledby="pfLanguageLabel pfLanguagePickerName" title="用于需要新增的图片文案；原文指定的语言、保留文字及无字要求优先">
                <span class="pf-language-flag" id="pfLanguageTriggerIcon" aria-hidden="true"></span><span class="custom-picker-name" id="pfLanguagePickerName">日语</span>
                <span class="custom-picker-arrow" aria-hidden="true"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></span>
              </button>
              <div class="custom-picker-dropdown" id="pfLanguagePickerDropdown" role="listbox" aria-label="语言要求" hidden></div>
            </div>
            <input type="hidden" id="outputLanguage" value="ja"/>
          </div>
        </div>
        <div class="pf-goal-field">
          <label class="control-label" for="pfCreativeGoal">AI 创作目标</label>
          <select id="pfCreativeGoal" aria-describedby="pfCreativeGoalHelp">${creativeGoals.map(goal=>'<option value="'+goal.value+'">'+goal.label+'</option>').join('')}</select>
          <p class="pf-prompt-help" id="pfCreativeGoalHelp">用于 AI 帮写与提示词优化；保留商品，重新设计背景、构图和卖点版式。</p>
          <div id="pfGoalOptions" class="pf-goal-options"></div>
          <p id="pfSuiteReady" class="pf-suite-ready" role="status" hidden></p>
          <p id="pfHookSettings" class="pf-suite-ready" role="status" hidden></p>
        </div>`);
html = html.replace('<div id="modelEngineHint"', `<div id="pfModelDefaultControls" class="pf-model-default" hidden>
          <button type="button" id="pfSetDefaultModel" data-team-action="model-default" title="将当前选择保存为下次登录此账号时使用的模型">设为默认</button>
          <button type="button" id="pfResetDefaultModel" data-team-action="model-default-reset" hidden>恢复团队默认</button>
          <small>仅当前账号与浏览器</small>
          <span class="pf-model-default-value">默认：<strong id="pfModelDefaultName"></strong></span>
        </div><div id="modelEngineHint"`);
const nodePanel = `<details class="pf-node-pool" id="pfNodePool">
          <summary><span id="pfNodePoolSummary">生图 API 节点 · 点击展开</span></summary>
          <p class="pf-team-help">每个任务随机选择一个支持当前模型的已启用节点，实际节点可在“团队任务”中查看。</p>
          <div class="pf-node-pool-scroll">
          <section class="pf-node-card" id="pfNodeCard" aria-labelledby="pfNodeTitle">
            <div class="pf-node-heading"><h3 id="pfNodeTitle">主生图节点</h3><span id="pfNodeBadge" class="pf-node-badge">加载中</span></div>
            <dl class="pf-node-info">
              <div><dt>地址</dt><dd id="pfNodeAddress">登录后显示</dd></div>
              <div><dt>默认模型</dt><dd id="pfNodeModel">—</dd></div>
              <div><dt>密钥</dt><dd id="pfNodeKey">—</dd></div>
            </dl>
            <div class="pf-node-actions"><button type="button" id="pfNodeConfigure" data-team-action="node-settings" hidden>配置节点</button><button type="button" id="pfNodeCheck" data-team-action="node-check" disabled hidden>检测目录</button><button type="button" id="pfPrimarySync" data-node-sync="primary" disabled hidden>同步模型</button><button type="button" id="pfPrimaryToggle" data-node-toggle="primary" hidden>停用</button><span id="pfNodeEditMode"></span></div>
            <p id="pfNodeNotice" class="pf-node-notice" role="status" aria-live="polite">登录后可查看当前使用的图片服务。</p>
            <details id="pfNodeModels" class="pf-node-models" hidden><summary>节点返回的模型</summary><div id="pfNodeModelList"></div></details>
          </section><div id="pfNodePoolList"></div></div>
          <div class="pf-node-actions"><button type="button" id="pfNodeAdd" data-team-action="node-add" hidden>添加生图节点</button></div>
        </details>`;
html = html.replace('<div class="params-inline">',nodePanel+'\n          <div class="params-inline">');
html = html.replace('<input type="hidden" id="baseUrlInput" value="" />', `<div class="form-group"><label for="pfTeamName">团队名称</label><input id="pfTeamName" maxlength="60"></div>
        <div class="form-group"><label for="baseUrlInput">生图 API 基础地址</label><input id="baseUrlInput" type="url" placeholder="https://你的域名/v1"></div>
        <div class="form-group"><label for="pfImageModel">默认生图模型</label><input id="pfImageModel" list="pfModelSuggestions" placeholder="按服务文档填写模型名称" maxlength="120"><datalist id="pfModelSuggestions"></datalist></div>
        <div class="form-group"><label for="pfImageModels">可选生图模型（每行一个）</label><textarea id="pfImageModels" rows="4" placeholder="填写当前节点支持的生图模型"></textarea><button type="button" class="btn-cancel" data-team-action="import-models">读取节点模型</button><p class="pf-team-help">先保存节点地址与密钥，再读取模型。支持识别 GPT Image、Codex GPT Image 和 Gemini 生图模型；其他模型可手动填写，保存后团队成员即可选择。</p></div>
        <label class="pf-team-check"><input id="pfEditEnabled" type="checkbox">支持 OpenAI 兼容图片编辑接口</label>
        <p class="pf-team-help">生成采用 /images/generations；参考图采用 /images/edits。局部修改沿用原版的蓝色引导图与提示词方式，效果取决于模型。</p>`);
html = html.replace('placeholder="sk-..."', 'placeholder="首次填写；留空保留服务器已有密钥"');
html = html.replace('<label>访问密钥</label>', '<label for="apiKeyInput">生图 API 密钥</label>');
html = html.replace('<div class="modal-footer">', `<fieldset id="pfTextSettings" class="pf-text-settings">
          <legend>提示词优化 · 文字服务</legend>
          <div class="form-group"><label for="pfTextBaseUrl">文字 API 地址</label><input id="pfTextBaseUrl" type="url" maxlength="500" placeholder="https://你的文字接口/v1"><p class="pf-team-help">可独立配置；地址留空时复用生图节点及其密钥。</p></div>
          <div class="pf-text-model-row">
            <div class="form-group"><label for="pfTextModel">优化模型</label><select id="pfTextModel"><option value="">未启用</option></select></div>
            <div class="form-group"><label for="pfTextTimeout">超时（秒）</label><input id="pfTextTimeout" type="number" min="10" max="260" step="1" value="120"></div>
          </div>
          <div class="form-group"><label for="pfCustomTextModel">自定义模型名称</label><div class="pf-text-custom"><input id="pfCustomTextModel" type="text" maxlength="120" placeholder="输入完整模型 ID"><button type="button" class="btn-cancel" data-team-action="text-model-add">添加并选用</button></div></div>
          <div class="form-group"><label for="pfTextApiKey">文字 API 密钥</label><input id="pfTextApiKey" type="password" maxlength="4096" autocomplete="off" placeholder="已保存时留空保留"></div>
          <p class="pf-team-help">AI 帮写复用此服务，所选模型需支持图片理解；COD 优化使用纯文字。修改后先保存，再读取模型或测试连接。连接测试会发送一条简短的文字请求。</p>
          <div class="pf-text-actions"><button type="button" class="btn-cancel" data-team-action="text-models">读取模型</button><button type="button" class="btn-cancel" data-team-action="text-check">测试连接</button><button type="button" class="btn-cancel pf-text-save" data-team-action="text-save">保存文字配置</button></div>
          <p id="pfTextStatus" class="pf-text-status" role="status" aria-live="polite"></p>
        </fieldset>
        <div class="modal-footer">`);
html = html.replace('统一中转站：http://47.116.107.120:3000', '密钥仅保存在服务器。配置保存不发起付费生成。');
html = html.replace('>验证并保存</button>', '>保存设置</button>');
html = html.replace('<button class="btn-cancel" onclick="closeModal()">取消</button>', '<button type="button" class="btn-cancel" data-team-action="node-check">检测已保存节点</button><button class="btn-cancel" onclick="closeModal()">取消</button>');
html = html.replace('<!-- Image Details Modal -->', `<div class="modal-overlay" id="pfTeamModal" role="dialog" aria-modal="true" aria-label="团队操作"><div class="modal-container pf-team-modal"><div class="modal-header"><h2 id="pfTeamTitle">团队</h2><button class="close-btn" data-team-action="close">×</button></div><div id="pfTeamBody"></div></div></div>
    <!-- Image Details Modal -->`);
html = html.replaceAll('原像素锁定', '请求保持原像素');
html = html.replace('<label class="control-label">模型组</label>', '<label class="control-label">生图模型</label>');
html = html.replace(/<label class="control-label">比例<\/label>\s*<div class="custom-picker" id="ratioPicker">[\s\S]*?<input type="hidden" id="ratio" value="auto"\s*\/>/, `<label class="control-label" id="pfRatioLabel" for="ratioPickerTrigger">尺寸比例</label>
              <div class="custom-picker" id="ratioPicker">
                <button type="button" class="custom-picker-trigger" id="ratioPickerTrigger" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="ratioPickerDropdown" aria-labelledby="pfRatioLabel ratioPickerName">
                  <span class="pf-ratio-icon" id="pfRatioTriggerIcon" aria-hidden="true"></span><span class="custom-picker-name" id="ratioPickerName">3:4 竖版</span>
                  <span class="custom-picker-arrow" aria-hidden="true"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg></span>
                </button>
                <div class="custom-picker-dropdown pf-ratio-dropdown" id="ratioPickerDropdown" role="listbox" aria-label="尺寸比例" hidden></div>
              </div>
              <input type="hidden" id="ratio" value="3:4"/>`);
html = html.replace('单渠道锁定：选择后只使用当前渠道，不自动轮询或切换。', '选择本次任务使用的模型；排队后切换模型不影响已提交的任务。');

// Convert original inline event attributes to data attributes; no eval or unsafe-inline scripts.
const handlers=[...original.matchAll(/\s(on(?:click|dblclick|input|change))\s*=\s*(["'])([\s\S]*?)\2/g)].map(m=>m[3]);
const actions=new Set();
for(const code of handlers) for(const m of code.matchAll(/(?:^|[;{}])\s*([A-Za-z_$][\w$]*)\(/g)) if(m[1]!=='if')actions.add(m[1]);
core='const PF_STUDIO='+JSON.stringify({roles,skills,goalSkills})+';\nconst pfStudioBlock='+studioBlock.toString()+';\nconst pfMatchSkill='+matchSkill.toString()+';\n'+core;
const promptLine='var promptStr = document.getElementById("prompt").value.trim();';
if(!core.includes(promptLine))throw Error('Missing queue prompt');
core=core.replace(promptLine,promptLine+'\n        if(promptStr){try{promptStr=pfStudioQueuePrompt(promptStr);}catch(error){showToast(error.message,"warning");return null;}}');
const convert=s=>s.replace(/(?<![.\w])on(click|dblclick|input|change)\s*=/g,'data-pf-$1=');
html=convert(html);core=convert(core);
new Script(core,{filename:'pixelforge.js'});
writeFileSync(path.join(root,'public/pixelforge.js'),core);
writeFileSync(path.join(root,'public/pixelforge.html'),html);
writeFileSync(path.join(root,'public/pf-actions.js'),'const pfActionTable={\n'+[...actions].map(name=>JSON.stringify(name)+':(...args)=>'+name+'(...args)').join(',\n')+'\n};\n');
  // HTTP-only deployments cannot use window.crypto.randomUUID; substitute pfRandomKey at build time.
  try {
    const envFile = readFileSync(path.join(root, '.env'), 'utf8');
    const isHttps = /(^|\n)PUBLIC_ORIGIN\s*=\s*https:/i.test(envFile) || /(^|\n)COOKIE_SECURE\s*=\s*1/i.test(envFile);
    if (!isHttps) {
      const pfRandomKey = "function pfRandomKey(){var b=new Uint8Array(16);(window.crypto||window.msCrypto).getRandomValues(b);var h=Array.prototype.map.call(b,function(x){return ('0'+x.toString(16)).slice(-2);}).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);}";
      team = team.replace(/requestKey:crypto\.randomUUID\(\)/g, 'requestKey:pfRandomKey()');
      if (!team.includes('function pfRandomKey')) {
        team = pfRandomKey + '\n' + team;
      }
    }
  } catch {}
writeFileSync(path.join(root,'reference/build-manifest.json'),JSON.stringify({source:'PixelForge_v4.4.7.original.html',sha256:createHash('sha256').update(original).digest('hex'),preserved:'Original layout, styles, canvas editors, presets, file workflows and preview panels',inlineHandlersConverted:handlers.length},null,2));
console.log('Built original PixelForge UI with team integration; '+handlers.length+' event attributes adapted.');
