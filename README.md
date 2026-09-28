# PixelForge 团队服务层

把一个单文件的图片工作台页面，改造成团队可用的自建网站：账号密码登录、共享素材、持久任务队列、多个生图节点随机分配，以及可选的提示词优化文字服务。

服务端只用 Node.js 内置模块，运行没有第三方依赖；只有开发和测试需要装 npm 包。

## 关于原版页面文件（请先读）

本仓库**不包含**第三方原版 PixelForge v4.4.7 HTML 文件。那是他人作品，许可不明，不能随本仓库分发。

这里只有我们自己写的部分：

- `server.mjs`、`lib/`：后端服务、接口适配、节点分配与存储
- `scripts/build-pixelforge.mjs`：读取你本地的原版 HTML，生成接入后端后的页面
- `scripts/install-panel-task.ps1`、`run-panel-hidden.vbs`、`run-panel.cmd`：用 Windows 计划任务托管后台服务
- `tests/`：不调用真实 API 的自动化检查
- `docs/build-manifest.json`：构建来源校验记录

请先自行取得合法获得的原版 HTML，放到 `reference/PixelForge_v4.4.7.original.html`，再构建：

``powershell
npm install --ignore-scripts
npm run build:original
npm start
``

构建脚本只提取并安全化改造页面（去掉内联事件、修复存储逻辑、注入团队接入层），不会修改你的原文件。生成的 `public/` 产物默认不入库。

## 快速开始

1. 安装 Node.js 24.14.0 或更高的 24.x 版本。
2. 准备原版 HTML 并执行 `npm install --ignore-scripts`、`npm run build:original`。
3. 执行 `npm start`，或双击 `启动 PixelForge.cmd`。
4. 打开 http://127.0.0.1:4187/ ，创建管理员邮箱账号和密码，密码至少 10 位。
5. 在设置里填写你自己的生图 API 地址、模型与密钥。

项目不含任何现成 API 密钥或额度。首次启动会在 `data/` 生成数据库、图片目录和主密钥文件，这个目录不要对外公开。

### 常驻后台运行（Windows）

双击 `启动 PixelForge.cmd` 时，服务是那个命令行窗口的子进程，关掉窗口服务就结束。长期使用请用计划任务托管：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-panel-task.ps1
```

任务名为 `PixelForge Panel`，执行链路是 `wscript.exe → scripts\run-panel.cmd → node server.mjs`，窗口隐藏，进程属于 Windows 任务计划程序服务，关掉终端或结束对话都不会停止面板。用户登录时启动，之后每 2 分钟做一次保活检查（4187 已在监听时直接退出），包装脚本回传的退出码非 0 时 1 分钟后自动重启，日志写入 `logs/`。取消常驻用 `Unregister-ScheduledTask -TaskName 'PixelForge Panel' -Confirm:$false`。

`run-panel-hidden.vbs` 与 `run-panel.cmd` 的注释保持纯 ASCII：wscript 按 ANSI 解析脚本、cmd 按本地代码页解析批处理，中文注释会让它们解析失败或输出乱码。

## 主要功能

左侧**生图模型**下方有默认收起的**生图 API 节点**区域，展开后可添加、修改、启停和检测节点。每个任务从支持所选模型、满足文生图或参考图要求的已启用节点中等概率随机选择一个；随机可能连续重复，不是轮流排队。节点与模型会固化到任务中，任务开始后不切换节点、不自动重投。

“检测连接”只读取已保存节点的 `/v1/models`，显示 HTTP 状态、耗时和模型列表，不提交出图任务。生图队列未结束时禁止修改节点配置，避免排队期间更换地址或密钥。

提示词优化是可选能力，使用独立的文字服务配置（`POST /v1/chat/completions`），与生图密钥分开加密保存，超时可单独配置。

## 安全边界

- API 密钥只在服务端加密保存，浏览器不持有密钥，上游请求全部由服务端发出。
- 出站请求做公网地址校验，拒绝本机、内网与回环地址，并限制响应体大小。
- 严格校验 Host、Origin 与 CSRF，不信任转发头推断来源。
- 上传与生成结果只接受 PNG、JPEG、WebP，并限制像素与体积。
- 任务失败时不自动重试，不确定结果标记为待确认，避免重复计费。

## 部署

配置见 `.env.example`，复制为 `.env` 后按需修改。`PUBLIC_ORIGIN` 必须与浏览器实际访问的协议、域名、端口完全一致；反向代理需要保留原始 Host。

`Dockerfile` 是单实例部署起点，容器目录 `/app/data` 必须挂载持久卷。当前是单团队、单进程部署，不支持多实例共享同一个 SQLite 数据目录。

没有域名、直接用公网 IP 加端口时，可以让应用监听 `0.0.0.0:4187` 再用 frp 之类的隧道把端口转出去；完整步骤（systemd 服务、隧道配置、日志轮转、迁移自检）见 `docs/deploy-linux.md`。迁移后的自检脚本：`node scripts/check-data.mjs` 检查账号、素材、任务数量与 API 密钥能否解开，`node scripts/check-nodes.mjs` 逐个节点请求 `/v1/models`。

在纯 HTTP 部署下，`window.crypto.randomUUID` 不是 secure-context API，会导致任务提交瞬间抛出 `crypto.randomUUID is not a function`。`scripts/build-pixelforge.mjs` 现在会在 HTTP 部署下自动把前端请求键生成替换为 `pfRandomKey()`（基于 `crypto.getRandomValues`，在 HTTP 下也可用），详情见 `docs/patch-http-secure-context.md`。

## 开发

``powershell
npm install --ignore-scripts
npm test
``

测试使用临时数据库、DOM 环境与模拟接口，不会调用真实服务，也不会产生出图费用。

## 许可

本仓库代码采用 MIT 许可，见 `LICENSE`。第三方原版页面文件不在本仓库内，权利归原作者所有，请自行确认你有权使用该文件。
