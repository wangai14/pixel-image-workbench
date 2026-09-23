# Linux 服务器部署（systemd + frp 公网转发）

本文记录把 PixelForge 团队版完整迁移到一台 Linux 服务器（已在 Debian 12 / arm64 的 fnOS NAS 上验证）的做法。不含任何真实密钥；`auth.token`、`PUBLIC_ORIGIN` 等按自己的环境替换。

## 目录规划

| 路径 | 用途 |
| --- | --- |
| `/vol1/pixelforge` | 应用目录（把大分区放在数据盘上，避免写满系统盘） |
| `/vol1/pixelforge/data` | 数据库、`assets/` 图片、`.master-key` 主密钥，**必须一起迁移** |
| `/vol1/pixelforge/runtime/node-vX.Y.Z-linux-arm64` | 项目自带的 Node 运行时 |
| `/vol1/pixelforge/logs` | 服务与隧道日志 |
| `/vol1/pixelforge/frp` | 公网转发用的 frpc 及其配置 |

`.master-key` 丢了，数据库里加密的 API 密钥就再也解不开；`data/` 与代码一样要备份。

## 1. 上传项目

排除 `node_modules`（生产运行不需要第三方依赖）和 `logs`，其余全部上传，包含 `data/`：

```bash
mkdir -p /vol1/pixelforge
# 用 scp / rsync / SFTP 上传项目内容到 /vol1/pixelforge
```

## 2. 安装 Node 运行时

项目要求 Node.js 24.14+（24.x）。arm64 与 x86_64 分别取对应包：

```bash
APP=/vol1/pixelforge
NODE_VER=v24.21.0
mkdir -p $APP/runtime && cd $APP/runtime
curl -fL -o node.tar.gz "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-arm64.tar.gz"
tar -xzf node.tar.gz && rm -f node.tar.gz
$APP/runtime/node-$NODE_VER-linux-arm64/bin/node -v
```

## 3. 配置 `.env`

`PUBLIC_ORIGIN` 必须与浏览器实际访问的地址完全一致，否则服务会返回“访问地址与网站配置不一致”。没有域名、直接用公网 IP 加端口时：

```ini
HOST=0.0.0.0
PORT=4187
PUBLIC_ORIGIN=http://<公网IP>:4187
ALLOWED_ORIGINS=http://<公网IP>:4187,http://127.0.0.1:4187,http://localhost:4187
COOKIE_SECURE=0
```

走 HTTPS 域名时把两个地址都换成 `https://域名`，并把 `COOKIE_SECURE=1`。

## 4. systemd 服务

`/etc/systemd/system/pixelforge.service`：

```ini
[Unit]
Description=PixelForge image workbench
After=network-online.target
Wants=network-online.target
RequiresMountsFor=/vol1

[Service]
Type=simple
WorkingDirectory=/vol1/pixelforge
ExecStart=/vol1/pixelforge/runtime/node-v24.21.0-linux-arm64/bin/node --env-file-if-exists=.env server.mjs
Restart=always
RestartSec=3
StandardOutput=append:/vol1/pixelforge/logs/server.log
StandardError=append:/vol1/pixelforge/logs/server-error.log

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now pixelforge.service
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4187/
```

`Restart=always` 让进程被杀死或崩溃后自动拉起；数据目录在独立分区时用 `RequiresMountsFor=` 保证挂载完成后再启动。

## 5. 公网可达（frp）

服务只监听内网时，用一台公网服务器上的 frps 转发。**不要改现有 frpc 应用的配置**，另起一个独立实例，避免影响其它已发布的隧道：

```bash
cp /vol1/@appcenter/frpc/app/frpc /vol1/pixelforge/frp/frpc
```

`/vol1/pixelforge/frp/frpc-panel.toml`（`serverAddr`、`serverPort`、`auth.token` 用你那台 frps 的值）：

```toml
serverAddr = "<frps 地址>"
serverPort = 8055
auth.token = "<frps token>"
loginFailExit = true

transport.tcpMux = true
transport.protocol = "tcp"
transport.heartbeatInterval = 30
transport.heartbeatTimeout = 90

[[proxies]]
name = "pixelforge-panel-4187"
type = "tcp"
localIP = "127.0.0.1"
localPort = 4187
remotePort = 4187
```

```bash
/vol1/pixelforge/frp/frpc verify -c /vol1/pixelforge/frp/frpc-panel.toml
```

对应 `pixelforge-frp.service`（与上面同样的 `[Unit]`/`[Install]` 写法）：

```ini
[Service]
Type=simple
ExecStart=/vol1/pixelforge/frp/frpc -c /vol1/pixelforge/frp/frpc-panel.toml
Restart=always
RestartSec=10
StandardOutput=append:/vol1/pixelforge/logs/frpc.log
StandardError=append:/vol1/pixelforge/logs/frpc.log
```

日志里出现 `start proxy success` 表示公网端口已经绑定；随后 `http://<公网IP>:4187/` 应返回 200。

## 6. 日志轮转

`/etc/logrotate.d/pixelforge`：

```text
/vol1/pixelforge/logs/*.log {
    daily
    rotate 7
    missingok
    notifempty
    compress
    delaycompress
    copytruncate
    su root root
}
```

`copytruncate` 不需要重启服务，适合 systemd 直接接管的标准输出文件。

## 7. 迁移后的自检

项目自带两个只读脚本，从项目根目录运行：

```bash
node scripts/check-data.mjs    # 用户/素材/任务数量，以及 API 密钥能否用主密钥解开
node scripts/check-nodes.mjs   # 逐个节点请求 /v1/models，输出 HTTP 状态与模型数量
```

`check-data.mjs` 输出 `KEY DECRYPT FAILED` 说明 `data/.master-key` 与数据库不匹配，需要重新迁移这一对文件。

## 8. 已知限制

- 只用 IP + 端口时没有 TLS，登录密码与 Cookie 在公网上是明文传输；有域名时建议换成 HTTPS 域名，或走 Cloudflare 隧道。
- 服务是单团队、单进程部署，同一个 `data/` 不能同时被多个实例写入。
- 复制 `data/` 时若有任务正在运行，迁移后的首次启动会把它们标记为“结果待确认”，需要人工核对上游记录。
