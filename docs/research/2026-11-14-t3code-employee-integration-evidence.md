# T3 Code 外部 MCP：AI 员工平台集成证据

核查日期：2026-11-14，Asia/Shanghai。只读源码研究，未安装、启动或调用真实 T3/模型；以下是接口能力与设计推论，不是运行验收。
基线：官方 `pingdotgg/t3code` 的固定提交 `f313d0a6cb843551fb60e57a454a71e71a3a8c04`。当日 `git ls-remote origin HEAD` 返回 `4b316fd5445b8921985b9ac2b1b8075fbe08a688`；以该新提交的官方 raw 文件逐一比对，下列十个文件与基线一致：project/orchestrator/thread 的 `tools.ts`、`orchestratorMcp.ts`、`modelSelection.ts`、`McpOAuth.ts`、`EnvironmentAuth.ts`、`OrchestratorMcpService.ts`、project `handlers.ts`、`McpHttpServer.ts`。其余引用仍只声称固定基线行为；发行包是否包含这些能力需另验。

## 可行性与集成边界

- **可行的 MVP：中心确定性协调器作为 MCP client，分别连接每个员工电脑的 T3 environment `/mcp`。** 官方明确支持外部 bot；用 `t3_thread_launch` 创建顶层线程、`t3_thread_send` 追问、`t3_thread_wait/read` 拉取结果。无需把协调器伪装为内部线程，也无需先接入 Labs 的 Linked environments。此拓扑是设计建议。[外部接口说明][S1]
- `delegate_task`、`create_threads` 等依赖内部 caller thread；对外显示在工具列表中，不代表外部 token 可调用。外部调用必须显式给出目标 `projectId`/`threadId`。可用 `t3_thread_list({allProjects:true})` 跨项目发现线程。[外部限制][S1]
- 采用正式外部 MCP 工具面，连接时校验 `tools/list`；不要把应用 WebSocket RPC 当成已承诺稳定的第三方 API。源码没有提供长期 schema 兼容承诺，需固定 T3 版本、保存 schema 指纹并做升级契约测试。`prompt`、`timeout` 等未声明参数会被拒绝，正确字段是 `message`、`timeoutMs`。[参数拒绝测试][S2]

## 认证、连通性与权限

| 项目 | 已核实的契约及落地影响 |
| --- | --- |
| 地址 | `https://<environment-address>/mcp`；云端协调器需可达该地址。可用 T3 Connect 或本方 HTTPS/VPN 路由；plain HTTP 非 loopback 无法完成普通 MCP 客户端登录。[官方连接指南][S3] |
| OAuth | 动态注册 public client；授权码流、PKCE `S256`、无 client secret。元数据给出 `/oauth/mcp/register`、`authorize`、`token`。只支持 `authorization_code`，**不支持 refresh-token grant**。[OAuth 元数据][S4]、[token 交换][S5] |
| 期限 | 授权码 60 秒且一次性；登录配对码是另一个对象，官方说明为 5 分钟。MCP bearer session 30 天；到期或撤销后需重新授权，不能承诺后台自动续期。[OAuth 常量][S4]、[登录指南][S3]、[会话 TTL][S6]、[官方期限][S7] |
| scopes | 元数据公布 `orchestration:read`、`orchestration:operate`。read-only 只获前者；其他运行级别获两者；**full-access 还获 `settings:write`、`source-control:write`**。[实际授予规则][S8] |
| modes | `approval-required`、`auto-accept-edits`、`auto`、`full-access`；interaction 为 `default`/`plan`。外部批准级别及管理员策略构成运行上限，不能通过请求扩大；`t3-mode-limit` 仅可收紧。[模式定义][S9]、[上限实现][S10] |
| 授权粒度 | 普通外部 OAuth 的线程控制覆盖环境内各项目，并非每个任务/项目独立 ACL。用专用员工 OS 账号/VM、独立凭据和受限工作目录做执行隔离；协调器白名单是自身策略。[官方范围][S1] |

## 准确的工具与字段

以下 `?` 表示可选；每个环境用独立客户端连接，因此 MVP 可全部省略用于 peer forwarding 的 `environmentId`。

| 工具 | 参数和返回值 |
| --- | --- |
| `t3_environment_read` | 输入 `{}`；输出 `environmentId,label,serverVersion,platform,preferences`，用于注册校验。[环境工具][S11] |
| `t3_project_list` / `t3_project_read` | list：`cursor?,limit?`（1–100），输出 `{projects,nextCursor}`；read：`projectId`，返回项目配置/工作目录/脚本。[项目工具][S12] |
| `orchestrator_capabilities` | 输入 `search?`；输出 `providers[]`，每项含 `providerInstanceId,driverKind,displayName,models[{id,label?,options?}],runtimeModes?,constraints` 等。模型列表可能截短；`search` 可找更多。可发现不代表目标项目一定启用，launch 仍可能拒绝。[能力 schema][S13]、[实现][S14] |
| `t3_thread_launch` | 必填 `title`；外部须 `projectId` 或 `scratch:true`；可选 `message,modelSelection,runtimeMode,interactionMode,workspaceStrategy,attachments,clientRequestId`。输出 `{threadId,link?,projectId,modelSelection,runId,status}`；无首条消息时后两项可为 null。[启动 schema][S15] |
| provider 选择 | `modelSelection:{instanceId,model,options?}`；`instanceId` 取能力结果的 `providerInstanceId`，模型取 `models[].id`。不得把驱动名固定当账号实例 ID。[模型 schema][S16] |
| 工作区 | `workspaceStrategy` 为 `{type:"root",branch?}`、`{type:"existing_worktree",worktreePath,branch?}` 或 `{type:"worktree",baseRef,branch?,startFromOrigin?}`。默认 root；scratch 不可同时带 project/workspaceStrategy。existing 路径须是该项目 Git worktree；新 worktree 不复制未提交编辑。[workspace schema][S17]、[启动说明][S15]、[路径校验][S18] |
| `t3_thread_send` | 必填 `threadId,message`；可选 `mode:"auto"|"queue"|"steer"|"restart",freshContext,clientRequestId`。输出 `threadId,link?,messageId,runId,taskId?,status,delivery`；delivery 为 `started/queued/steered/restarted`。[send schema][S19] |
| 同线程后续 | send 继续同一 `threadId`；`auto` 可中途 steer，独立后续轮建议显式 `mode:"queue"`。`freshContext:true` 清除原 provider 上下文。`t3_thread_configure` 可用 modelSelection 改 provider/model，模式不能在此扩大；账号跨家目录的延续另受 provider 限制。[工具行为][S20]、[配置工具][S21] |
| `t3_thread_wait` | `threadId,runId?,timeoutMs?,untilDelegatedWorkSettled?`；输出 `{threadId,runId,status,timedOut,next?,resultRun?}`。不传 runId 选最新；空线程立即返回。timeout 默认 10 分钟、上限 1 小时；协调器宜用 30 秒有界等待。wait 不返回最终正文。[wait schema][S22]、[timeout 实现][S23] |
| `t3_thread_read` | `threadId,view?:"messages"|"activity",afterPosition?,beforePosition?,limit?,runLimit?,maxCharsPerItem?,itemId?,textOffset?`。输出 `{thread,recentRuns,items,nextPosition,hasMore,earlierPosition?}`；thread 含 `pendingRequestCount,activeRunId,latestRunId,branch,worktreePath`；items 含 `runId,itemId,type,status,text,textTruncated,nextTextOffset?`。limit≤100、runLimit≤50、每项文本≤20000 字符；仍受单响应字节预算影响。[read schema][S24] |
| 真正的停止工具 | **不存在 `t3_thread_stop`；使用 `t3_thread_interrupt`**，参数 `threadId,runId?,reason?,stop?,clientRequestId?`。`stop:true` 等同 Stop：停止当前 turn、挂起队列、终止其委派及 PR watches，忽略 runId；普通 interrupt 可指定 runId。返回 `runId`、`interrupt_requested/no_active_run` 或终态，需再读确认。[停止 schema][S25]、[实现][S26] |
| 阻塞和队列 | `t3_pending_request` 的 `action:list/read/respond`，显式 threadId；read/respond 指定 requestId，respond 带 `answers`。仅处理 user questions，**不列出/批准 permission approvals**。`t3_queue` 可 list/read/edit/cancel/reorder/promote_to_steer。[线程工具][S21] |

run status 为 `preparing,queued,starting,running,waiting,completed,interrupted,failed,cancelled,rolled_back`；thread status 另有 `idle`。`completed` 是一次运行结束，不自动表示业务验收通过。[状态定义][S17]
wait 主要等终态；遇到人工问题可能一直等到超时。应在独立 worker 中并行轮询 read 的 pendingRequestCount 和 pending_request，转入 `NeedsHuman`；权限审批由员工在 T3 UI 处理，不把 waiting 误判完成。[wait 实现][S27]、[问题工具][S21]
有内部委派时，`untilDelegatedWorkSettled:true` 可等待其后续/背景工作及完成投递；`resultRun.runId` 是最终答案轮，仍要读取对应消息，而不能只取 initial run 的任意最后一句。[wait schema][S22]、[settle 实现][S27]

## 重试、并发与结果归档

- **launch/send 均有原生幂等 `clientRequestId`**（trimmed nonempty，≤256 字符）；同一操作重试必须复用原 key 和原参数，新操作用新 key。launch 派生固定 thread/message/command IDs；send 同样派生固定 message/command IDs 并重读 durable run。不能在超时后换 key 重发。[key schema][S28]、[launch 幂等][S18]、[send 实现][S29]
- 外部 key namespace 是 `client:<OAuth sessionId>`，不是 TCP/MCP transport session；网络重连可保留幂等，**重新 OAuth 登录建立新授权会话后旧 key 不再具有相同去重域**。协调器应持久保存 `{employeeId,environmentId,authGeneration,taskId,attemptId,operation,key,payloadHash,threadId,runId,messageId,cursor}`；跨授权代次的 uncertain write 先查 ledger/线程，必要时人工对账，不能承诺全局 exactly-once。[认证 namespace][S30]
- API 没有外部业务 task metadata 字典或租约/fencing token；`t3_thread_update` 只改标题。把 taskId/attemptId 写入初始消息和可检索标题作辅助对账，权威映射保存在中心数据库。每个员工/工作树用单写租约；新 attempt 不代表旧进程已停，先 stop/read 核实再调度，拒收过期 attempt 的报告是协调器职责。[启动 schema][S15]、[metadata schema][S31]
- `t3_attachment_prepare_upload` 是入站文件上传；`t3_thread_send_attachments` 明确**没有 retry key**。需要强重试的首条附件可随有 key 的 launch 发送；后续附件投递不可盲重试。[附件工具][S32]、[launch schema][S15]
- MCP 没有已核实的强制 JSON task result schema。可在 message 中要求最后一条回复给出自定义 `JobReport` JSON（taskId/attemptId/summary/checks/blockers/artifacts），中心从 `t3_thread_read.items[].text` 分页读取、解析和验证；这只是应用约定，不能把模型自报测试成功当真实验收。[文本返回 schema][S24]
- 初始全量 read 用 `afterPosition:-1`，继续用返回 nextPosition；长文本按 itemId/textOffset 与 nextTextOffset 续读，不能仅依赖默认最近十项、每项500字符的摘要。结束时重读 final/result run 对应条目并校验完整性。[读取语义][S20]、[预算常量][S23]
- 可返回 commit SHA、branch、PR URL、项目相对路径、哈希等产物引用；**任意本地文件读取/下载和直接 shell 执行不在该 MCP 已注册工具集中**。应用 RPC 的 projects.readFile/terminal.open/write 是另一接口，分别需要 filesystem/terminal scopes；MCP OAuth 并未授予这些 scopes，不应把内部 RPC 示例套进 MCP。[工具注册全集][S33]、[RPC 权限][S34]、[授予规则][S8]
- 官方 webhook 是**入站 scheduled-task 触发**。本次未找到任意外部 completion callback URL 的原生配置；内部 delegated completion 和手机 push 不是可给中心指定的通用回调。MVP 采用 wait/read；若需要可靠二进制归档或出站事件，另设计小型本地 bridge/outbox，通过受限目录读取和认证上传实现，不宣称 T3 已提供。[入站 webhook][S35]、[工具注册全集][S33]
- 运行权限是 provider 策略/审批上限，worktree 只隔离 checkout，不能推导为独立 OS 安全边界；任务仍可按宿主允许的方式执行 Git。Cursor 在 Windows 的特定 restricted modes 甚至无 filesystem isolation。账号隔离要单独配置：Codex 独立 home 与共享 home/shadow 有不同会话语义；Claude config 目录不改变 HOME/系统 keychain；ACP 多实例不保证独立账号。[任务权限边界][S36]、[Cursor Windows][S37]、[Codex 账号][S38]、[Claude][S39]、[ACP][S40]

## 仅使用已核实字段的最小调用序列

`call` 表示协调器的 MCP SDK 包装：检查协议错误与工具错误、解码成功对象；不是 T3 自带函数。project/provider/model/baseRef 必须来自配置及发现，示例变量不是请求字段。

```ts
await call("t3_environment_read", {});
await call("t3_project_list", { limit: 100 }); // 跟 nextCursor 读取剩余页
await call("orchestrator_capabilities", {});
const launched = await call("t3_thread_launch", {
  projectId: configuredProjectId, title: `[${taskId}/${attemptId}] ${title}`,
  message: taskPromptWithReportContract,
  modelSelection: { instanceId: configuredProviderInstanceId, model: discoveredModelId },
  runtimeMode: "approval-required", interactionMode: "default",
  workspaceStrategy: { type: "worktree", baseRef: approvedBaseRef, startFromOrigin: true },
  clientRequestId: persistedLaunchKey,
}); // 先持久保存响应；lost reply 时同一 OAuth session/key/参数重试
if (launched.runId === null) throw new Error("Reconcile launch before waiting");
const waited = await call("t3_thread_wait", {
  threadId: launched.threadId, runId: launched.runId,
  timeoutMs: 30_000, untilDelegatedWorkSettled: true,
}); // 已知有首条 message；未知/空 runId 不能作为已启动接受
const page = await call("t3_thread_read", {
  threadId: launched.threadId, view: "activity", afterPosition: -1,
  limit: 100, runLimit: 50, maxCharsPerItem: 4000,
}); // timedOut 时继续等待并查人工阻塞；按 cursor/textOffset 续读
await call("t3_thread_send", {
  threadId: launched.threadId, message: followup, mode: "queue",
  clientRequestId: persistedFollowupKey,
});
await call("t3_thread_interrupt", {
  threadId: launched.threadId, stop: true, clientRequestId: persistedStopKey,
}); // 仅取消时调用；stop 忽略 runId，会影响该线程当时的最新运行
```

上线前应以真实两台员工 PC 验证：OAuth 到期/撤销与重授权对账、同 key 断网重试、队列及停止、问题/审批阻塞、provider 家目录兼容、长结果分页、离线恢复和旧 attempt 结果拒收。本次只核实源码，不计作这些场景通过。

## 固定源码与官方文档

[S1]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md#L77-L97
[S2]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/McpHttpServer.test.ts#L649-L662
[S3]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md#L8-L52
[S4]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/auth/McpOAuth.ts#L54-L102
[S5]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/auth/McpOAuth.ts#L506-L566
[S6]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/auth/EnvironmentAuth.ts#L78-L79
[S7]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md#L160-L164
[S8]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/auth.ts#L258-L278
[S9]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/providerPolicy.ts#L25-L47
[S10]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/McpInvocationContext.ts#L55-L131
[S11]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/environment/tools.ts#L39-L52
[S12]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/project/tools.ts#L52-L76
[S13]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestratorMcp.ts#L614-L691
[S14]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/OrchestratorMcpService.ts#L2470-L2520
[S15]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/project/tools.ts#L124-L164
[S16]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/modelSelection.ts#L9-L50
[S17]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestrationV2.ts#L620-L700
[S18]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/project/handlers.ts#L73-L163
[S19]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestratorMcp.ts#L537-L561
[S20]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L246-L303
[S21]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/thread/tools.ts#L78-L164
[S22]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestratorMcp.ts#L563-L585
[S23]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/OrchestratorMcpService.ts#L134-L153
[S24]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestratorMcp.ts#L434-L535
[S25]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestratorMcp.ts#L588-L612
[S26]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/OrchestratorMcpService.ts#L3367-L3417
[S27]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/ThreadManagementService.ts#L941-L1023
[S28]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/orchestratorMcp.ts#L49-L57
[S29]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/OrchestratorMcpService.ts#L3262-L3315
[S30]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/auth/McpOAuth.ts#L601-L624
[S31]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/threadMetadataMcp.ts#L43-L57
[S32]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits/attachment/tools.ts#L34-L73
[S33]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/McpHttpServer.ts#L1314-L1327
[S34]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/auth/RpcAuthorization.ts#L152-L192
[S35]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/project-settings.md#L105-L116
[S36]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md#L386-L421
[S37]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/cursor.md#L76-L82
[S38]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/providers-codex.md#L70-L112
[S39]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/providers-claude.md#L7-L38
[S40]: https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/providers-acp.md#L65-L73
