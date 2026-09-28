import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const original = readFileSync(path.join(root, 'reference/PixelForge_v4.4.7.original.html'), 'utf8');
let html = original;
let core = '';
html = html.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => {
  writeFileSync(path.join(root, 'public/pixelforge.css'), css);
  return '<link rel="stylesheet" href="/pixelforge.css"><link rel="stylesheet" href="/pf-team.css">';
});
html = html.replace(/<script>([\s\S]*?)<\/script>/, (_, source) => {
  core = source;
  return '<script src="/pixelforge.js"></script><script src="/pf-actions.js"></script><script src="/pf-team.js"></script>';
});
if (!core) throw new Error('Original script not found');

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
replaceFunction('getModelEngineLabel', `function getModelEngineLabel(model) { return model && model.baseValue!=='team-image' ? (model.baseValue===DEFAULT_MODEL?'团队默认模型':'本次使用：'+model.baseValue) : '等待配置自己的图片模型'; }`);
core = core.replace('localStorage.setItem("pf_model_allinone", model.baseValue);', 'localStorage.setItem("pf_model_allinone", model.baseValue); if(window.pfRememberModel) pfRememberModel(model.baseValue);');
replaceFunction('auditHighResolutionModelConfig', `function auditHighResolutionModelConfig() { return []; /* Model capabilities now belong to the configured service. */ }`);
replaceFunction('postGenerateImage', `async function postGenerateImage(payload, apiKey, baseUrl, generation) { return pfGenerateImage(payload,generation); }`);
replaceFunction('localEditFetchOnce', `async function localEditFetchOnce(task,model,generation) {
  var body=task.reqBody||{};
  var result=await pfGenerateImage({model:model||body.model||task.model, prompt:body.prompt||task.prompt, images_base64:body.image||[], size:body.size||task.size, finalSize:body.size||task.size, resolution:task.resolutionPreset||task.quality},generation);
  return result.ok ? {ok:true,resultUrl:result.imageData} : {ok:false,cancelled:result.cancelled,error:result.data.error};
}`);
replaceFunction('optimizeMainPromptWithFallback', `async function optimizeMainPromptWithFallback() { return pfOptimizePrompt(); }`);
replaceFunction('clearLegacyHeavyCacheForLightMode', `function clearLegacyHeavyCacheForLightMode() { /* Preserve history; no destructive heuristic migration. */ }`);

// Save images before publishing metadata. Serialize concurrent history commits.
replaceFunction('saveToHistory', `function saveToHistory(entry) {
  var job=(window.pfHistoryWriteChain||Promise.resolve()).then(async function(){
    var id='img_'+Date.now()+'_'+Math.random().toString(36).slice(2,10);
    if(!historyImageDB) await initHistoryImageDB();
    if(!await putHistoryImage(id,entry.imageData)) { showToast('图片已存入团队作品，但当前浏览器历史保存失败。','warning'); return ''; }
    var meta=Object.assign({},entry,{id:id,timestamp:entry.timestamp||Date.now()});
    delete meta.imageData;
    if(/^data:|^blob:/i.test(meta.sourceUrl||'')) meta.sourceUrl='';
    var all=getHistory();all.unshift(meta);var kept=all.slice(0,30);
    try {localStorage.setItem('pf_history',JSON.stringify(kept));}
    catch(e){await delHistoryImage(id);showToast('浏览器历史空间不足，图片仍在团队作品中。','warning');return '';}
    for(var old of all.slice(30)) if(old&&old.id) await delHistoryImage(old.id);
    return id;
  });
  window.pfHistoryWriteChain=job.catch(function(){});return job;
}`);
core = core.replace('var ext = file.name.split(\'.\').pop() || \'png\';', `if(typeof file==='string') file=await (await fetch(file)).blob();
              if(file && file.blob) file=file.blob;
              var ext=/jpe?g/i.test(file.type)?'jpg':(/webp/i.test(file.type)?'webp':'png');`);
core = core.replace('successes.forEach(function (r, index) {', 'await Promise.all(successes.map(async function (r, index) {');
core = core.replace('entry.historyId = saveToHistory(entry);', 'entry.historyId = await saveToHistory(entry);');
core = core.replace(/(autoSaveJobs\.push\(autoSaveImageToFolder[^\n]+\n\s*}\n\s*)}\);/, '$1}));');
core = core.replace(/          saveToHistory\(\{([\s\S]*?)\n          }\);\n          var doneTip/, `          var localEntry = {$1
          };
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
            <div class="pf-node-actions"><button type="button" id="pfNodeConfigure" data-team-action="node-settings" hidden>配置节点</button><button type="button" id="pfNodeCheck" data-team-action="node-check" disabled hidden>检测连接</button><button type="button" id="pfPrimaryToggle" data-node-toggle="primary" hidden>停用</button><span id="pfNodeEditMode"></span></div>
            <p id="pfNodeNotice" class="pf-node-notice" role="status" aria-live="polite">登录后可查看当前使用的图片服务。</p>
            <details id="pfNodeModels" class="pf-node-models" hidden><summary>节点返回的模型</summary><div id="pfNodeModelList"></div></details>
          </section><div id="pfNodePoolList"></div></div>
          <div class="pf-node-actions"><button type="button" id="pfNodeAdd" data-team-action="node-add" hidden>添加生图节点</button></div>
        </details>`;
html = html.replace('<div class="params-inline">',nodePanel+'\n          <div class="params-inline">');
html = html.replace('<input type="hidden" id="baseUrlInput" value="" />', `<div class="form-group"><label for="pfTeamName">团队名称</label><input id="pfTeamName" maxlength="60"></div>
        <div class="form-group"><label for="baseUrlInput">生图 API 基础地址</label><input id="baseUrlInput" type="url" placeholder="https://你的域名/v1"></div>
        <div class="form-group"><label for="pfImageModel">默认生图模型</label><input id="pfImageModel" list="pfModelSuggestions" placeholder="按服务文档填写模型名称" maxlength="120"><datalist id="pfModelSuggestions"></datalist></div>
        <div class="form-group"><label for="pfImageModels">可选生图模型（每行一个）</label><textarea id="pfImageModels" rows="4" placeholder="填写当前节点支持的生图模型"></textarea><button type="button" class="btn-cancel" data-team-action="import-models">读取节点模型</button><p class="pf-team-help">先保存节点地址与密钥，再读取模型。读取会识别 GPT Image 系列；其他模型可手动填写，保存后团队成员即可选择。</p></div>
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
          <p class="pf-team-help">修改后先保存，再读取模型或测试连接。连接测试会发送一条简短的文字请求。</p>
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
html = html.replace('单渠道锁定：选择后只使用当前渠道，不自动轮询或切换。', '选择本次任务使用的模型；排队后切换模型不影响已提交的任务。');

// Convert original inline event attributes to data attributes; no eval or unsafe-inline scripts.
const handlers=[...original.matchAll(/\s(on(?:click|dblclick|input|change))\s*=\s*(["'])([\s\S]*?)\2/g)].map(m=>m[3]);
const actions=new Set();
for(const code of handlers) for(const m of code.matchAll(/(?:^|[;{}])\s*([A-Za-z_$][\w$]*)\(/g)) if(m[1]!=='if')actions.add(m[1]);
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
