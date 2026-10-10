# Docker Compose 部署

项目支持 amd64 和 arm64。生产镜像只包含运行代码，不包含账号、图片或密钥。
账号、任务、素材和加密主密钥一起保存在宿主机的 `data/` 目录；环境配置保存在 `.env`。

批量生图的固定产品参考图可在前端连续添加多张，服务端不再用固定的 12 张上限截断；实际可用数量仍受浏览器内存、请求体大小和上游图片接口限制影响。

## 首次部署

从 `.env.example` 创建 `.env`，设置 `PUBLIC_ORIGIN` 为实际访问地址。
通过 FRP 或反向代理访问时，默认仅向宿主机 `127.0.0.1:4187` 发布端口。
需要直接开放端口时，在 `.env` 设置 `PIXELFORGE_BIND_IP=0.0.0.0`。
宿主机端口可以用 `PIXELFORGE_PORT` 修改，容器内部固定使用 4187。

同时允许公网和局域网访问时，保留公网 `PUBLIC_ORIGIN`，在 `.env` 的
`ALLOWED_ORIGINS` 中追加 `http://<局域网IP>:4187`（逗号分隔），并设置
`PIXELFORGE_BIND_IP=0.0.0.0`。修改后等待生成队列结束，执行
`docker compose up -d --wait` 重新创建容器；仅执行 `restart` 不会应用新的端口和环境配置。

```bash
mkdir -p data
sudo chown -R 1000:1000 data
sudo chmod 700 data
docker compose build
docker compose up -d --wait
docker compose ps
```

镜像以 `node` 用户（UID/GID 1000）运行。Compose 强制数据库路径为 `/app/data`，
不受旧 `.env` 中 `DATA_DIR=./data` 的影响。
健康检查使用配置的公网 Host，通过容器内回环地址访问，不依赖公网转发。

## 从直接运行迁移

1. 先构建镜像，此时原面板可以继续运行。
2. 等待所有生图任务结束，停止并禁用旧的 Node/systemd 启动方式。
3. 在停止状态下备份整个 `data/`、`.env` 和原服务配置。
4. 将数据目录属主设为 1000:1000，启动 Compose，确认健康状态。
5. 确認公网访问、原账号登录、素材与历史记录，以及 API 配置可读取。

`data/pixelroom.sqlite` 与 `data/.master-key` 必须一起保存，不得单独更换主密钥。
同一个数据目录只能由一个应用实例使用。
如现有 FRP 单元的 `Wants` 或 `Requires` 包含旧应用服务，应解除这个依赖，避免重启后又启动旧进程。
FRP 仍连接宿主机 `127.0.0.1:4187`，无需更换公网地址。

## 日常维护

```bash
docker compose ps
docker compose logs --tail 100 app
docker compose restart app
```

更新代码后，等待生成队列结束，再执行：

```bash
docker compose up -d --build --wait
```

容器退出会自动恢复；正常运行的容器会在 Docker 重启后恢复。
手动停止的容器会保持停止，需要再次执行 `docker compose up -d`。
健康检查用于显示状态，本身不会重启仍存活但不健康的进程。
日志最多保存 3 份，每份 10 MB。

备份时先等待队列结束，再 `docker compose stop app`，完整备份 `data/` 和 `.env` 后重新启动。
`docker compose down` 不会删除宿主机绑定的 `data/`，但不要删除该目录。
凭据、备份和运行数据不要提交到公开仓库。

配置参考：[Docker Compose 服务配置](https://docs.docker.com/reference/compose-file/services/)。
