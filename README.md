# PixelForge 原版页面 · 团队改造版

这个版本直接基于你提供的 `PixelForge_v4.4.7_提示词优化版.html` 修改，保留原来的三栏布局、视觉样式、提示词预设、批量参考图、画布、局部修改与历史记录。之前另做的 PixelRoom 页面已从网站入口撤下，不作为当前界面。

原始 HTML 保存在 `reference/PixelForge_v4.4.7.original.html`，微信目录中的原文件未修改。当前页面是 `public/pixelforge.html`，服务接入代码是 `public/pf-team.js`。

## 直接使用

1. 双击本目录的 **启动 PixelForge.cmd**。需要 Node.js 24.14 或更高的 24.x 版本；运行网站不需要安装 npm 包。
2. 浏览器打开 http://127.0.0.1:4187/ ，创建管理员邮箱账号和密码。此后用这个账号登录。
3. 点原页面右上角齿轮，填写自己的 **API 基础地址、图片模型名称、密钥**。支持图片编辑时勾选对应选项。想使用提示词 AI 优化，再填写文字模型名称。

左侧 **生图模型** 下方有默认收起的 **生图 API 节点** 区域，点击标题展开，显示已保存的地址、图片模型、密钥是否已保存，以及启用和参考图编辑状态。管理员可添加、修改、启停和检测节点；密钥留空保留已有密钥，更换地址时需要同时填写新节点的密钥。普通成员可查看节点信息，配置和检测由管理员操作。

每个任务在提交后端时，从支持所选模型、满足文生图/参考图要求的已启用节点中等概率随机选择一个。随机结果可能连续重复；不是轮流排队。模型和节点同时记录到任务中，“团队任务”显示实际节点。节点选定后不会自动切换或重投；生图队列未结束时禁止修改节点配置，文字配置仍可单独保存。

点“检测连接”会由后端读取已保存节点的 `/v1/models`，显示 HTTP 状态、耗时、检测时间和返回的模型列表。检测不提交出图任务，也不统计账号池、额度或生成成功率；“连接正常”只表示模型目录可访问且包含当前模型。保存修改后会清除旧检测结果，刷新页面后可重新检测。

只看原版界面：http://127.0.0.1:4187/preview 。预览不能提交生成或保存配置。

设置保存不产生生图费用。本机实例在原 Fivio 节点基础上增加 DNS4535、HaoluoAI、Kejidao、Love4535 和 Sosove，共 6 个已启用节点；默认图片模型为 `gpt-image-2.5-sunburst`，都配置了参考图编辑。5 个新增节点的模型目录均返回 HTTP 200，并包含默认模型。密钥仅加密保存在本机数据目录。配置和连接验证只读取模型目录，没有提交真实出图或编辑任务。重新部署到其他电脑时需要重新配置节点和密钥。

## 后台常驻与开机自启（Windows）

双击 **启动 PixelForge.cmd** 时，服务是那个命令行窗口的子进程，窗口一关服务就跟着结束，所以这种方式不适合长期使用。要让面板在后台常驻、登录后自动启动，用计划任务托管：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-panel-task.ps1
```

脚本注册名为 `PixelForge Panel` 的计划任务。执行链路是 `wscript.exe → scripts\run-panel.cmd → node server.mjs`，窗口隐藏，进程属于 Windows 任务计划程序服务，关掉终端或结束对话都不会影响面板。

- 触发条件：用户登录、系统启动，以及每 2 分钟的保活检查；4187 已在监听时保活检查直接退出。
- 异常恢复：包装脚本把 node 的退出码回传给计划任务，退出码非 0 时 1 分钟后自动重启，最多 999 次。
- 日志：`logs\server.log` 记录启动、跳过和退出码，`logs\server-error.log` 记录 node 的标准错误。
- 查看状态：`Get-ScheduledTask -TaskName 'PixelForge Panel' | Select-Object TaskName,State`。
- 重启面板：`Stop-ScheduledTask -TaskName 'PixelForge Panel' -Force; Start-ScheduledTask -TaskName 'PixelForge Panel'`。
- 取消常驻：`Unregister-ScheduledTask -TaskName 'PixelForge Panel' -Confirm:$false`。

计划任务跟随当前登录用户运行：注销 Windows 会停止面板，下次登录自动恢复。`run-panel-hidden.vbs` 与 `run-panel.cmd` 的注释保持纯 ASCII，因为 wscript 按 ANSI 读取脚本、cmd 按本地代码页读取批处理，中文注释会导致解析失败或日志乱码。

## 原页面保留与新增

- 保留文生图、图生图、固定产品参考图搭配模特图逐张批量处理、数量、比例、分辨率选择。批量模式的固定产品图支持连续上传多张，不设前端数量上限；每个模特图任务会携带全部产品参考图。
- 保留内置分类预设、自定义预设、图片预览、下载、局部涂抹和数字标记工具。
- 右上角新增“共享素材”“团队任务”“账号”。这些功能在原页面弹窗中操作。
- 管理员在“账号 → 管理成员”创建、启用和停用成员；所有成员共用本实例素材、作品与任务记录。
- API 密钥由服务器加密保存，成员浏览器不持有图片服务密钥。所有生成请求均由本站后端发送，不再请求原作者的固定中转站。
- “共享素材”内上传会立即入库。普通工作台的参考图会在提交生成时上传入库，结果完成后自动存入团队作品。
- 原页面右侧队列显示本页任务；刷新后可从“团队任务”找回已提交后端的任务与结果。还在浏览器等待、尚未提交后端的任务不会自动恢复。

工作台的“生图模型”下拉框和局部修改的模型下拉框都显示当前节点已配置的生图模型。默认使用 `gpt-image-2.5-sunburst`，也可选择 `gpt-image-2`、`gpt-image-2.5`、`gpt-image-2.5-flare`。手动选择会在当前浏览器记住；更换节点或调整团队默认模型后使用新的默认值。每个任务保存提交时的模型，之后切换不会改变已排队任务。管理员可在“配置节点”维护默认模型和可选模型列表，也可点“读取节点模型”导入 GPT Image 系列，保存后供团队选择。原作者的 R/S/G/C 渠道名称和价格不适用于你的服务，当前不显示费用估算。尺寸选项代表请求值，接口能否支持由模型决定；结果保留实际返回像素，不会通过放大冒充高清。

## API 协议

- 基础地址可填 `https://你的域名` 或 `https://你的域名/v1`；没有 `/v1` 时会自动补上。
- 文生图：`POST /v1/images/generations`，JSON：`model`、`prompt`、`size`、`n:1`、`response_format:b64_json`。
- 参考图与局部修改：`POST /v1/images/edits`，multipart：`model`、`prompt`、`size`、`n:1`、`response_format:b64_json`。单图字段为 `image`，多图为 `image[]`。
- 图片响应：`data[0].b64_json` 或 `data[0].url`。本站下载图片后保存，页面不依赖会过期的上游链接。
- 提示词优化：可选 `POST /v1/chat/completions`，非流式请求。管理员在“API 设置 → 提示词优化 · 文字服务”填写独立地址、模型、密钥与超时（10–260 秒，默认 120 秒）；支持读取模型目录、自定义模型和单独保存文字配置。地址留空则复用生图节点及其密钥。只处理文字，不会假装识别未提供的图片。
- 鉴权均使用 `Authorization: Bearer ...`，仅在后端发往管理员设置的站点。
- 生图接口只接受公网 HTTPS 443；独立文字接口支持公网 HTTP(S) 和自定义端口。两者都校验 DNS 并拒绝本机或私有网络目标；文字接口拒绝重定向。Gemini 原生协议和异步任务接口需要按文档另行适配。

“保存文字配置”只修改文字服务，可在生图任务运行时使用。修改地址必须同时填写对应密钥；相同地址下密钥留空会保留已保存值。密钥分别加密保存在后端。读取模型不会提交生成请求；“测试连接”会用已保存的配置发送一条简短文字请求。当前文字服务已配置为 `deepseek-v4.1-flash`，调用成功；生图默认模型保持 `gpt-image-2.5-sunburst`。

局部修改沿用原版的“干净原图＋蓝色引导图＋参考图＋提示词”方式。编辑器和请求流程已接入；它不是原生 mask 接口，不能保证遮罩外像素完全不变，真实编辑能力仍取决于你的模型。

## 已修复的问题

- 启动时不会再因为历史里出现 Base64 字符串而删除整个历史索引。
- 历史图片先写入 IndexedDB，成功后再提交元数据；元数据不保存大尺寸 data URL。
- 批量自动保存同时支持 File/Blob 和 data URL 参考图片。
- 局部修改也会执行文件夹自动保存。
- 局部编辑结果不再使用整图平均差异去否定小范围修改。
- 服务端保留任务和结果；不确定是否执行的请求标记为“结果待确认”，不会自动重投。停止网页等待不代表上游停止计费。
- 原版 116 处静态/模板事件属性改成受限的事件绑定，保留按钮功能，不开放任意内联脚本或 eval。

## 数据、备份与部署

数据在 `data/`（可用 `DATA_DIR` 修改）：SQLite 数据库、`assets/` 图片及 `.master-key`。停服后备份整个目录，数据库、图片和密钥文件必须一起备份。不要把数据目录作为静态网页目录公开。

这是一个单团队、单进程部署版本，不支持多个实例共享同一 SQLite 数据目录。共享界面暂展示最新 300 张图片和 200 个任务，旧数据仍保留在数据库中；浏览器本地历史保持原版的 30 条限制。没有自助注册、邮件验证、找回密码、素材删除和费用统计。

运行环境配置见 `.env.example`。当前服务进程在本机，用户已通过 `https://xs.sosove.ggff.net` 映射访问。`.env` 已配置该 HTTPS 来源，并允许本机 `127.0.0.1:4187` 与 `localhost:4187` 访问。其他部署示例：

```dotenv
HOST=127.0.0.1
PORT=4187
PUBLIC_ORIGIN=https://你的域名
ALLOWED_ORIGINS=http://127.0.0.1:4187,http://localhost:4187
COOKIE_SECURE=0
SETUP_TOKEN=替换为长随机初始化口令
DATA_DIR=./data
GENERATION_CONCURRENCY=2
```

用反向代理转发到 `127.0.0.1:4187`，保留原始 Host，外网只开放 HTTPS。远程首次创建管理员需填写 `SETUP_TOKEN`；完成后移除初始化口令并重启。`PUBLIC_ORIGIN` 必须与浏览器中的协议、域名和端口一致。额外访问地址通过 `ALLOWED_ORIGINS` 明确列出，用逗号分隔；更换映射域名后修改配置并重启。HTTPS 地址自动使用 Secure Cookie；同时保留本机 HTTP 访问时保持 `COOKIE_SECURE=0`，设为 1 会强制所有地址使用 Secure Cookie。后端仍严格校验 Host、Origin 与 CSRF，不通过任意转发头推断公网来源。

Docker 单实例部署使用 `Dockerfile` 和 `compose.yaml`，具体迁移、备份及维护步骤见 [Docker 部署说明](docs/deploy-docker.md)。Compose 挂载宿主机 `data/` 到 `/app/data`，以非 root 用户运行，包含健康检查、日志轮转和自动重启配置。

Linux 服务器上的完整迁移（systemd 常驻、frp 公网转发、日志轮转与迁移自检）见 `docs/deploy-linux.md`。2026-09-23 已按该文档把本项目部署到 `3.149.240.104:4187`：项目在 `/vol1/pixelforge`，由 `pixelforge.service` 常驻，`pixelforge-frp.service` 把 4187 转发到公网，迁移了 5 个账号、47 张素材与 5 个生图节点。迁移自检用 `node scripts/check-data.mjs` 和 `node scripts/check-nodes.mjs`。

## 开发与检查

```powershell
# 仅开发和测试需要安装这些开发依赖；生产运行没有第三方依赖。
npm ci --ignore-scripts
npm run build:original
npm test
```

`build:original` 从保留的原始 HTML 生成适配版，不改动原始文件。修改接入层请编辑 `public/pf-team.js`；修改原版修复逻辑请编辑 `scripts/build-pixelforge.mjs`，再重新生成。

35 项自动化检查通过，涵盖原样式与控件保留、页面初始化、模式切换、预设、节点显示与修改、随机节点分配与任务固定、模型/编辑能力筛选、折叠区域和启停控件、模型选择及任务模型传递、连接检测权限、HTTPS 映射与本机登录、Cookie 和来源校验、账号权限、共享图片、密钥、持久任务、历史保存和批量文件夹保存，以及独立文字配置、凭据隔离、文字超时和模型控件。DOM 测试使用模拟 Canvas、IndexedDB 和接口；自动化测试没有使用真实 API 或产生出图费用。另用已保存的真实文字配置读取到 16 个模型，并用 `deepseek-v4.1-flash` 优化一条陶瓷杯提示词，约 4.7 秒返回中文结果。本轮没有进行真实浏览器视觉或实际出图验收。

## 文件结构

- `reference/`：原始 HTML 与构建来源校验记录。
- `public/pixelforge.html`、`pixelforge.css`、`pixelforge.js`：原版页面的适配产物。
- `public/pf-team.js`、`pf-team.css`、`pf-actions.js`：团队功能、接口适配与原按钮绑定。
- `server.mjs`、`lib/`：账号、权限、任务队列、存储和上游接口。
- `scripts/build-pixelforge.mjs`：可重复的原版改造过程。
- `scripts/install-panel-task.ps1`、`run-panel-hidden.vbs`、`run-panel.cmd`：Windows 后台常驻与开机自启。
- `tests/`：不调用真实服务的回归检查。
