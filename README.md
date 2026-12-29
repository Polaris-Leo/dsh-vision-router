# 视觉路由

为 DeepSeek Harness 的文本模型提供 `vision_describe` 工具。支持本轮图片问答、多图对比和可选的 JSON 对象响应。安装后默认关闭，不含模型、服务商目录、本地 OCR、更新检查或后台探测。

## 使用

1. 移除或停用其他注册了 `vision_describe` 的插件，避免工具重名。在 DSH 的插件管理页安装 `@nakiripolaris/dsh-vision-router@0.1.1`，或执行 `dsh plugin --profile web add @nakiripolaris/dsh-vision-router@0.1.1`。
2. 在「设置 → Vision Router」选择「添加视觉模型 → 手动接入」，填写 OpenAI Chat Completions 兼容接口的完整地址（含路径，如 `/v1/chat/completions`）、模型 ID 和可选的 Bearer 密钥。地址不会自动拼接。远程仅支持 HTTPS，本机回环 IP 也可用 HTTP。不接受地址中的账号、查询参数和锚点。
3. 点击「添加并保存」，确认「启用视觉识别」已打开。保存不会联网。向支持工具调用的会话模型上传图片并提问，例如「请调用 vision_describe 比较两张图里的按钮文字」。在 DSH 审批提示中核对目标和工具参数后决定是否允许本次发送。

## 数据范围

- 仅当工具被调用且 DSH 审批返回单次允许时，插件向保存的接口发送一次 POST。请求包含模型 ID、工具问题、选中图片及必要的协议字段。接口可选用密钥认证。无重定向、自动重试、备用接口或链接下载。无审批能力或拒绝时停止。
- 限最新一批本轮用户图片，使用 DSH 存储的规范化副本，最多 4 张、合计 16 MiB。省略 `attachmentIds` 时选择该批全部图片。不能传文件路径或远程图片地址。接口超时 60 秒，响应上限 1 MiB。设置 `json: true` 需接口支持 JSON 对象模式。
- 配置按本机 profile 保存。密钥以明文存入 `polaris-vision-router/settings.json`，创建文件时权限为 0600。设置页只返回是否已保存。更改接口需重新填写密钥，取消启用会保留配置，可单独清除密钥。
- 插件不改写 DSH 主模型请求。原生多模态模型仍可能按宿主设置接收图片，工具问题由会话模型生成，识图结果会返回会话。若只希望视觉接口收到图片，请选择纯文本主模型，并核对宿主及其他插件的设置。

本分支基于 ysr666/dsh-vision-router 3.8.2（d7dade93），保留 MIT 声明与工具调用约定。以 DSH 0.4.0-rc.1 验证。无需构建或安装依赖，运行 `npm test` 可执行本机回环测试。
