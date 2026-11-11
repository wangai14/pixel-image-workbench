# 反向代理节点返回 HTTP 图片地址

Status: resolved

## 症状与证据
- 最近任务的接口基础地址为正确的 HTTPS，仍在数十秒后标记结果待确认，错误为接口必须使用 HTTPS。
- 只读查询 Kejidao、Sosove、Love4535 的已有图片列表，三者均返回本节点同域名的 HTTP 图片链接；图库有本次任务时间附近的新图片。
- 使用模拟响应驱动真实 generateCompatibleImage 适配器，复现完全相同的校验异常。问题在回图 URL 校验，不在密钥、模型目录或生成请求的基础地址。
- ChatGPT2API 生成图片地址依据外部地址配置或请求协议，见 https://github.com/yukkcat/chatgpt2api/blob/main/api/support.py 和 https://github.com/yukkcat/chatgpt2api/blob/main/services/image_storage_service.py 。本地节点行为以上述实测为准。

## 修复边界
- 仅将与已配置 HTTPS 节点完全相同主机名、默认 HTTP 端口的结果链接提升为 HTTPS。保留路径和查询参数。
- 不发送 HTTP 图片请求，不把其他域名映射到节点，不放行私网、用户名密码、片段、任意端口，不携带 API 密钥下载图片。
- 上游链接校验错误改为明确的图片链接提示，不再冒充 API 配置错误；保留 uncertain 状态，避免自动重跑和重复计费。
- 仍只持久化加密后的上游图片链接，不新增图片文件。历史待确认任务不自动改状态、不重新生成。

## 验证
- 回归测试先红后绿，覆盖文生图、参考图编辑、默认端口、外域和私网拒绝；完整任务链覆盖 completed、鉴权预览、重启读取及磁盘无图片副本。
- 三个受影响节点的已有图片经 HTTPS 读取，均 HTTP 200、PNG 1086×1448。仅内存读取用于验证，无新生图请求、无本地图片文件。
- npm test：112 项通过、无跳过。
