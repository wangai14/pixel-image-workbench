# CPA 的 Gemini 生图节点

在“生图模型”下面展开“生图 API 节点”，添加或修改一个节点：

- API 基础地址：CPA 的 API 地址，可填写根地址、`/v1` 或 `/v1beta`。
- 生图接口类型：`Gemini / CPA（谷歌生图）`。
- API 密钥：CPA 配置中的 `api-keys`，不是管理面板登录密码。
- 模型：`gemini-3.1-flash-image`，每行填写一个模型名称。
- 启用节点及参考图编辑，保存后检测连接。

保存后，主页面模型列表会出现该模型。GPT 默认模型保持不变，只在支持所选模型的已启用节点中随机分配任务。

Gemini 使用 `POST /v1beta/models/{model}:generateContent`，文本和参考图一起放入 `contents[].parts`，返回的 `inlineData` 图片存入团队素材库。1K、2K、4K 和常用比例通过 `generationConfig.imageConfig` 传递。Auto 比例不指定时由模型决定；具体图片尺寸以服务返回为准。

自动识别模式会将名称包含 image 的 Gemini 模型交给 Gemini 协议，其他模型使用 OpenAI 图片协议。如果服务商为 Gemini 提供 OpenAI 图片接口，可显式选择 OpenAI 图片接口。

连接检测只读取 `/v1/models`，不消耗生图任务。目录中出现模型并不保证账号有可用额度。401/403 表示鉴权或权限问题；没有返回图片时会显示模型响应的结束原因。生成超时或中断时保留“结果待确认”，不会自动重试，以免重复提交。

Gemini 节点允许公网 HTTP(S) 自定义端口，保留私有地址拒绝、DNS 校验和重定向拒绝。已有 GPT 节点仍使用 HTTPS。

协议参考：[CLIProxyAPI 路由](https://github.com/router-for-me/CLIProxyAPI/blob/main/internal/api/server_routes.go)、[Google GenerateContent](https://ai.google.dev/api/generate-content)。
