# 飞书机器人配置

HAPI Hub 通过飞书应用机器人的长连接接收私聊和项目群提问。私聊支持账号绑定、选择会话和审批。每个项目群可以映射到一个专用 Codex 会话，群成员在群中 @ 机器人发问。

## 配置应用并启动 Hub

1. 在飞书开放平台创建企业自建应用，启用机器人。申请 `im:message.p2p_msg:readonly`（获取发给机器人的单聊消息）、`im:message:send_as_bot`（以应用身份发消息）和 `im:message.reactions:write_only`（发送、删除消息表情回复）。已有应用新增表情权限后需发布新版本，使权限生效。
2. 在运行 Hub 的终端设置应用凭据。在 Windows PowerShell 中运行以下命令，将占位符换成自己的值。国际版 Lark 另设 `FEISHU_BASE_URL=https://open.larksuite.com`，国内版默认使用 `https://open.feishu.cn`。
3. 从仓库根目录启动 Hub，等待日志出现 `[FeishuBot] WebSocket connected`。
4. 在开放平台「事件与回调」中，为事件和回调分别选择长连接。添加接收消息事件 `im.message.receive_v1` 和卡片交互回调 `card.action.trigger`，发布应用版本，并确保自己的账号在应用可用范围内。[飞书官方配置示例](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/quick-start)

```powershell
$env:FEISHU_APP_ID = "<应用 App ID>"
$env:FEISHU_APP_SECRET = "<应用 App Secret>"
bun run --cwd hub start
```

Hub 首次读取环境变量时，会将尚未配置的值保存到 `$HAPI_HOME/settings.json`，默认目录为 `~/.hapi`。也可以直接维护该文件，其中 `feishuAppId`、`feishuAppSecret` 对应上述两个变量。更新凭据后重启 Hub。

## 配置项目群

1. 为飞书应用开通 `im:message.group_at_msg:readonly`（接收群聊中 @ 机器人的消息），发布新版本。将**同一个应用机器人**加入项目群，确保它有发言权限。事件订阅仍使用 `im.message.receive_v1`。
2. 在飞书输入框通过 @ 菜单选中机器人，然后发送 `@机器人 /groupid`。它会回复当前群的 `oc_...` ID；首次配置前也可使用此命令。
3. 在 HAPI 网页的目标项目目录中**新建并启动一个专用 Codex 会话**。复制页面地址 `/sessions/<sessionId>` 中的完整 HAPI 会话 ID，也可以在已绑定的机器人私聊中发 `/sessions` 查看。已有私人会话包含个人历史上下文，请为群单独创建会话。
4. 编辑运行 Hub 所用的 `settings.json`。本机文件是 `D:\data\HapiLocal\data\settings.json`。将下面的字段合并到已有 JSON 顶层并替换示例值，保留原有凭据和其他字段：

```json
{
  "feishuGroupBindings": [
    {
      "chatId": "oc_替换为项目群ID",
      "namespace": "default",
      "sessionId": "替换为完整的HAPI会话ID"
    }
  ]
}
```

5. 使用该会话实际所属的命名空间，并保持飞书通知开启（`feishuNotification` 默认为 `true`）。保存配置并重启 Hub 后生效。HapiLocal 可在会话空闲时从 `D:\data\HapiLocal` 依次执行 `.\Stop-Hapi.ps1` 和 `.\Start-Hapi.ps1`。每个群 ID 和专用会话 ID 都只能出现一次；缺省或空数组表示没有配置项目群。
6. 群成员发送 `@机器人 请总结这个项目`。机器人给原提问加 `OnIt`，最终回答引用该消息回到原群。群内普通聊天、@其他人，以及专用会话里来自网页的独立提问，都不会触发群内回答。若专用会话已离线，先在 HAPI 重新打开它。

群成员可以使用专用会话获准的工具。建立群问答会话时，按项目选择工作目录、审批模式和 MCP 权限；只读排障应使用只读凭据。账号绑定、工具审批与需要人工回答的通知继续发往私聊。在专用会话所属命名空间内，至少应有一位负责人通过私聊完成 `/bind` 以接收审批。

## 发送图片或图文

开通 `im:message:readonly`（读取单聊、群聊消息）并发布版本，以便机器人下载收到的消息图片。仅需接收 @ 消息时，群事件订阅可保持上述范围。[飞书消息资源接口及可用权限](https://open.feishu.cn/document/server-docs/im-v1/message/get-2.md)

- **私聊**：直接发送图片，或把截图和问题放在同一条图文消息里，例如「这张截图中的错误是什么原因？」。
- **群聊**：在**同一条图文消息**内通过 @ 菜单选中机器人，再粘贴截图、输入问题并发送。单独发图、再另发一条 @ 消息，属于两条事件，机器人不会借用另一条消息里的图片。
- 每条消息最多 4 张图，每张上限 10 MiB，合计上限 20 MiB，支持 PNG、JPEG、GIF 和 WebP。Codex 通过图像输入接收图片。所选模型和第三方模型服务均须支持视觉输入。

## 在私聊中验证

1. 向机器人发送 `/help`，确认机器人可以收发消息。
2. 发送 `/bind <CLI_API_TOKEN>` 绑定默认命名空间，或用 `/bind <CLI_API_TOKEN>:<namespace>` 绑定指定命名空间。此令牌用于访问 Hub，仅在自己管理的机器人私聊中输入。
3. 在同一命名空间启动 HAPI 会话，发送 `/sessions` 获取会话 ID，再发送 `/send <会话ID> <消息>`。后续普通消息会沿用选中的活跃会话。
4. 会话有待审批的工具调用时，在私聊卡片上允许或拒绝。需要填写内容的请求在 HAPI 会话中回答。

机器人选定目标会话后，会异步给原消息添加 `OnIt` 表情。表情接口失败时，提问仍会正常投递。

从飞书私聊发给 Codex 的问题，回答正文会以「回复」的形式引用对应的原消息。来自网页或终端的提问，以及无法确定原消息的回答，仍作为普通通知显示。投递失败时机器人会回复错误提示。Codex 提供消息阶段标记时，只有最终回答会发到飞书；推理、流式片段和带阶段标记的进度说明都会被过滤。旧版或第三方提供方缺少阶段标记时，已完成的助手文本仍会转发。

回答中的 Markdown 使用飞书富文本显示，支持加粗、代码和表格。[飞书消息格式说明](https://open.feishu.cn/document/server-docs/im-v1/message-content-description/create_json?lang=zh-CN)

将 `FEISHU_NOTIFICATION` 设为 `false` 可以关闭主动通知，同时保留私聊命令。将 `FEISHU_ENABLED` 设为 `false` 可以关闭整个机器人。两个开关均在重启 Hub 后生效。
