# HAPI 与 T3 Code：官方源码核查与场景比较

核查日期：2026-11-13，Asia/Shanghai。

## 核查范围与证据等级

- T3 Code 官方仓库：[`pingdotgg/t3code`](https://github.com/pingdotgg/t3code)。核查基线为 `main` 的提交 [`f313d0a6cb843551fb60e57a454a71e71a3a8c04`](https://github.com/pingdotgg/t3code/commit/f313d0a6cb843551fb60e57a454a71e71a3a8c04)，提交时间 `2026-11-13T14:40:55Z`，即北京时间 22:40:55；提交标题为 `fix(server): stop device daemon alongside slow hub shutdown (#33566)`。
- 以下 T3 链接固定到该提交。服务端 `package.json` 中的版本为 `0.1.9`；这是所查源码的版本标记，不能据此断言所有发行渠道已发布同样能力。[服务端清单](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/package.json#L1-L5)
- “源码确认”表示找到实现入口、协议或测试，并进行了静态阅读；“官方文档”表示官方声明或使用说明。此次没有安装 T3、运行模型、连接手机、测试远程网络或进行性能基准，因此不把静态证据写成运行验收。
- 不使用星标数、下载量或未测量的性能宣传作为优劣依据。比较应以当前 HAPI 本地源码和本次 T3 固定提交为基线，而不是两个项目早期的功能印象。

## 当前 HAPI 的核查基线

- 本地项目为 `D:/project/node/hapi`，分支 `main`，HEAD `f11f7097ef6f8b42f95b23c56885a6599e8c493e`，提交时间 `2026-11-11 10:03:57 +0800`。CLI 版本 `0.34.5`，许可证标记 `AGPL-3.0-only`。[CLI 清单](../../cli/package.json)，[根许可证](../../LICENSE)
- 工作区原本已有 `cli/src/modules/common/cursorModelsPrewarm.ts` 及其测试的未提交修改；本次没有更改它们。版本号描述所读源码，不代表已核实这台机器正在运行的服务版本。
- 本报告仅新增研究文档；T3 源码克隆到独立临时目录供只读核查，未安装依赖、启动或升级服务，未提交、推送或部署。

## 对比结论

以下定位是基于实现与功能组织方式作出的判断：HAPI 更偏向保留原生 Agent CLI 工作流，再提供集中式远程控制；T3 更偏向以应用 thread 为中心，把 Agent、工作树、代码审查和交付操作放在统一工作台。两者在手机、多 Agent、自托管和远程访问方面高度重合。

| 维度 | 当前本地 HAPI | 本次核查的 T3 Code |
| --- | --- | --- |
| 执行与存储拓扑 | 一个 Hub 持久保存会话与机器状态，多台 Runner/CLI 连接 Hub；Hub 可与工作机器分开部署。[架构](../guide/how-it-works.md)，[分离部署](../guide/installation.md) | 每个 environment 的 server 拥有本机进程、文件、Git 和数据；客户端连接和聚合多个环境。[架构](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md) |
| 通信与技术栈 | TypeScript、Bun、Hono、SQLite；CLI 使用 Socket.IO，普通客户端使用 REST + SSE。Web 为 React，原生 iOS 为 SwiftUI/UIKit、Android 为 Kotlin/Compose。[Hub](../../hub/README.md)，[iOS](../../ios/README.md)，[Android](../../android/README.md) | TypeScript/Effect、类型化 RPC、WebSocket、SQLite；Electron 桌面、React Native/Expo 手机，共享 client-runtime。[架构](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md)，[手机包](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/mobile/package.json) |
| 原生终端衔接 | 包装原生 CLI。Codex 0.154+ 的官方 TUI 与 HAPI 客户端明确共享同一个 app-server；原始终端退出仍会结束其拥有的执行，独立常驻要使用 Runner 发起的执行。[共享会话与生命周期](../guide/codex-shared-sessions.md) | 应用内管理 thread；已有原生 CLI 会话的扫描、导入与恢复能力。本次未验证与外部原生 TUI 同时共享同一个 live app-server。[导入实现](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/project/AgentSessionImporter.ts#L295-L315) |
| Agent 与上下文 | 支持 Claude、Codex、Cursor、Grok、Copilot、Kimi、OpenCode、DSH、Antigravity、Pi；本次检查的模型切换接口按会话 flavor 工作，跨 Agent 主要通过不同会话和 peer 工具协作。[支持矩阵](../guide/agents.md)，[模型接口](../../hub/src/web/routes/sessions.ts)，[peer 工具](../../cli/src/codex/happyMcpStdioBridge.ts) | 多种内置驱动加 ACP registry；同一个应用 thread 可更换 provider，并以有预算的可移植对话历史交接，不能等同完整原生会话状态迁移。[交接说明](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/portable-handoffs.md) |
| Git 与工程交付 | 已有创建 worktree、查看 Git 状态、文件与 diff 的能力；本次所查 Web/API 没有对应的一体化 commit/push/PR 工作台，仍可让 Agent 或终端执行这些命令。[创建 UI](../../web/src/components/NewSession/SessionTypeSelector.tsx)，[Runner 实现](../../cli/src/runner/worktree.ts)，[Git API](../../hub/src/web/routes/git.ts) | worktree、turn/branch diff、按提供方能力恢复 checkpoint，以及提交、推送、创建与审查 PR 的应用功能覆盖更广。[Source control](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/source-control.md) |
| 跨会话协作与长期任务 | `list_peers` / `inspect_peer` / `ping_peer` / `spawn_peer`，可跨 Runner；另有 Work Graph 持久协作记录及带心跳、退出状态的 session-attached jobs。这些是不同对象，不能合称自动 DAG 调度器。[peer 说明](../guide/how-it-works.md)，[job 合约](../guide/session-jobs.md)，[ledger API](../../hub/src/web/routes/workGraph.ts) | 有内部子 Agent/线程委派、读取和等待，以及供外部助手使用的 HTTP MCP。内部工具与外部 MCP 授权范围不同。[外部 Agent 与工具边界](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md) |
| 交互入口 | Web/PWA、原生 iOS/Android、Telegram Mini App；浏览器终端、语音助手及多种听写后端。原生客户端与 Web 功能并非完全相同。[入口](../../README.md)，[原生边界](../guide/native-apps.md)，[语音配置](../../hub/README.md) | Electron 桌面、Web、原生手机；支持 T3 Connect、LAN/Tailscale 和桌面管理 SSH。两者都有手机和多机能力。[远程指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md) |
| 客户端授权 | 共享基础 `CLI_API_TOKEN`，客户端指定 namespace 后换取 JWT；namespace 做数据分组及查询隔离，但基础令牌持有者可以选择后缀，不能据此推导独立身份或强租户边界。[namespace](../guide/namespace.md)，[认证实现](../../hub/src/web/routes/auth.ts)，[token 解析](../../hub/src/utils/accessToken.ts) | 环境会话可撤销、按 scope 校验 RPC，外部 MCP 有 OAuth/PKCE 和权限上限。默认配对权限仍较广，不能直接评价成完善企业 RBAC。[认证模型](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/environment-auth.md) |
| 许可证 | `AGPL-3.0-only`。[声明](../../cli/package.json)，[条款](../../LICENSE) | MIT。[条款](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/LICENSE) |

### 各自优势与代价

**HAPI 的优势**集中在原生终端衔接、一个 Hub 汇集多台工作机器的会话，以及离席操作入口。已有 CLI 使用习惯、想从手机接着操作同一个 Codex 执行，或偏好“自管中心 Hub + 多台 Runner”的部署方式时，这些实现直接对应需求。Telegram、Web 语音和独立长进程状态也是当前具体可用的功能点；不能仅用“支持远程”概括这些工作方式。[共享会话](../guide/codex-shared-sessions.md)，[部署](../guide/installation.md)，[长期任务](../guide/session-jobs.md)

它的代价是应用内 Git/PR 交付流程相对窄，跨 Agent 主要通过会话协作；iOS、Android、Web 独立 UI 与各 Agent 协议适配也需要分别维护。后一点是根据目录、工具链和适配结构作出的维护成本判断，不是故障率测量。[Git 界面范围](../../web/README.md)，[Agent 集成差异](../guide/agents.md)，[原生平台](../guide/native-apps.md)

**T3 Code 的优势**集中在开发工作台的覆盖面：同一 thread 切换提供方、工作树与代码改动审查、提交/PR 流程、外部 MCP 接入，以及 Electron 桌面和多环境连接管理。希望主要在图形界面组织并交付项目时，这些功能可以减少切换工具。MIT 也是和 HAPI 明确不同的许可条件；涉及产品再分发时应按实际条款选择。[交接](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/portable-handoffs.md)，[交付](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/source-control.md)，[MCP](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md)，[MIT](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/LICENSE)

它的代价是要理解环境归属、领域命令、事件/投影、outbox、副作用 worker 和跨 provider 历史交接等概念；从源码结构判断，后端二次开发的学习面更大。跨提供方上下文有预算及能力边界，桌面内置服务的生命周期也不同于独立后台服务。源码有恢复设计不能替代实际稳定性验收。[架构](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md)，[交接](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/portable-handoffs.md)，[常驻服务](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/background-service.md)

### 场景建议

- **保留终端主工作流，重点是手机接管、审批和自管多机 Hub：** 优先考虑继续使用 HAPI；尤其应按 Codex 的原始终端/Runner 生命周期选择启动方式。
- **希望图形界面覆盖 worktree、跨 Agent 接续、代码审查、提交和 PR：** T3 值得作为主要工作台候选，先核对所选发行版与所用 Agent 的具体能力。
- **继续演进当前 HAPI：** 从本次对比推导，最值得参考的差异是 Git/PR 操作流程、明确的跨 Agent 对话历史交接，以及可撤销且带权限范围的客户端授权。这是设计建议，没有实施变更。
- **只因为模型回答质量而选平台：** 两者都会调用用户所配置的 Agent/模型；本次证据不足以证明某平台让同一模型在相同任务上更准确，需单独设计同条件实测。

## T3 Code 的定位与整体架构

T3 Code 已经是运行于工作机器上的多 Agent 控制平面，具有桌面、浏览器和手机客户端；不应再把它概括成“只支持 Codex 的桌面壳”。README 的定位由实际驱动注册、远程连接和手机工程提供支撑。[README](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/README.md)，[内置驱动](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/provider/builtInDrivers.ts#L34-L46)，[手机工程](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/mobile/package.json)

| 维度 | 核实结果 | 证据与边界 |
| --- | --- | --- |
| 执行归属 | Agent 进程、终端、Git 和工作文件归所在 environment 的 server；客户端发出控制请求。桌面应用内置服务端。 | [架构边界](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md#L3-L18)；远端客户端不会将自己的凭据和文件系统替代工作机器。 |
| 客户端通信 | 类型化 RPC、WebSocket 订阅及 HTTP 资源；Web、Electron renderer、手机共用 `packages/client-runtime` 的连接与状态逻辑。 | [连接运行时](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/connection-runtime.md#L1-L16)，[RPC 合约](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/rpc.ts)，[WebSocket 服务端](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/ws.ts)。 |
| 后端与持久化 | TypeScript/Effect 服务；V2 编排将领域事件、持久投影、命令 receipt、outbox effects 在数据库事务中落盘，提交后再发布订阅事件；副作用由 worker 执行。 | [架构说明](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md#L45-L59)，[EventSink](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/EventSink.ts#L265-L326)。命令确认表示意图已提交，不表示模型调用、checkpoint 等副作用都已完成。 |
| 数据文件 | 服务端配置派生出 `userdata/statev2.sqlite`，并单独管理附件、工作树等路径。 | [路径配置](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/config.ts#L141-L164)。 |
| 事件保留 | 事件流通常保留约一天供重连及重试使用；保留特定锚点、最高水位和 receipt。持久投影才是应用状态权威。 | [维护实现](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/ProjectionMaintenance.ts#L42)，[设计约束](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md#L61-L77)。不能宣称保留永久完整 event log、可完全从日志重建投影。 |
| 桌面技术 | Electron，内置服务端，也能控制其它环境。 | [桌面包清单](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/desktop/package.json)，[远程环境](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md)。 |

这是一种每台工作机器有自身 environment/server、各客户端聚合连接的结构；不应把它自动等同于一个中心服务器统一托管所有机器数据，也不应把连接多个环境误写为已有线程可无损迁移到另一台机器。[远程环境归属](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/remote.md)，[新线程机器选择](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md#L157-L167)

## Agent 适配与同一 thread 切换

源码实际注册了 Codex、Claude、Cursor、Grok、fx、OpenCode、Antigravity、Kiro、Pi、Muse 和 ACP registry 驱动。因此“支持多 Agent”不是单凭 README 得出的结论；但驱动存在也不等于每个 Agent 在每个平台上有完全相同的权限、rollback、工具和历史能力。[驱动注册](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/provider/builtInDrivers.ts#L1-L46)，[提供方能力约束](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/providers.md)

- **同一应用 thread 中可以切换 Agent/provider。** 当前实现选择有预算限制的用户、助手历史消息，并保留所选消息的角色与原文；可包含覆盖范围和遗漏历史的读取线索。默认初始历史预算为 16,000，存在上下文容量、当前输入、附件预留等进一步约束。[用户说明](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/portable-handoffs.md)，[准备实现](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/ContextHandoffService.ts#L529-L564)
- **不复制原生会话全部状态。** 交接不含原生 reasoning、tool-call state 和附件；选中消息在对方原生支持时可注入历史，否则作为带归属的上下文发送。不能称为跨模型无损上下文迁移。[交接边界](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/portable-handoffs.md#L10-L20)，[交付实现](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/ContextHandoffDelivery.ts#L110-L144)
- **发现文档滞后。** `docs/internals/context-handoffs.md` 仍突出 240 字符压缩摘要，但当前 provider handoff 主路径已经调用 `selectHistory`，保存 `history.messages` 并 `renderHistory`。因此本报告以当前用户文档和实现为准，未将所有交接概括成“每条仅 240 字符摘要”。[较旧内部说明](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/context-handoffs.md)，[当前实现](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/ContextHandoffService.ts#L529-L564)

### 原有 CLI 会话：导入、恢复与实时共享要分开

T3 已有 CLI 历史扫描与原生 session 恢复信息，不宜写成“完全不能接入已有 CLI 会话”：

1. `AgentSessionScanner` 枚举 `claudeAgent`、`codex`、`pi` 的本机会话来源。[扫描实现](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/project/AgentSessionScanner.ts#L1579)
2. 导入器记录原生 session ID / Pi 文件路径和 `resumeCursor`，runtime 初始标记 `stopped`；这提供了原生恢复的映射，而不只是复制一段聊天文字。导入的展示历史有数量和大小限制，遗漏早期消息时会写明。[恢复映射](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/project/AgentSessionImporter.ts#L295-L315)，[遗漏提示](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/project/AgentSessionImporter.ts#L440-L452)
3. 支持相关 ACP 能力的 Agent 可以通过 provider 卡片的 **List sessions** 导入原生会话；重复导入定位同一个应用 thread。[ACP 原生会话](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/providers-acp.md#L93-L107)
4. 上述路径不能证明 T3 与另一个正在运行的官方 Codex TUI 同时连接**同一个 live app-server**。本次未找到足以验证该具体共享形态的证据，不据此宣称它一定不支持。终端 RPC 中的 `terminal.attach` 是 T3 终端接口名称，不能凭名称推导成原生 Agent 会话共享。[终端 RPC](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/packages/contracts/src/rpc.ts#L1633-L1672)

## 远程、多机器、认证与加密边界

| 方式或边界 | 核实结果 | 证据 |
| --- | --- | --- |
| LAN / VPN / Tailscale | 支持网络访问开关、单次配对、持久设备会话、多路线和 Tailscale HTTPS。 | [远程指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md#L81-L207) |
| T3 Connect | 官方托管身份与隧道方式，可在另一设备登录后发现环境；主机仍须运行且在线。 | [用户指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md#L6-L27) |
| 桌面管理 SSH | 桌面端可在 SSH 主机启动或复用 server 并管理转发；工作文件和 Agent 凭据留在远端。 | [SSH 条件](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md#L208-L232)；这条托管启动路径的远端限定 Linux 或 Apple Silicon Mac，不能扩大为 T3 整体不支持 Windows。 |
| 环境认证 | 环境自己签发和撤销 session；cookie、bearer、DPoP 适配到同一带 scope 的会话模型。每个 RPC 声明权限，成功握手不代表允许全部方法。 | [认证模型](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/environment-auth.md)，[逐方法授权](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/auth/RpcAuthorization.ts) |
| 默认授权强度 | 默认配对 grant 包括较广的能力。`terminal:operate` 相当于服务端用户的 shell；`orchestration:operate` 可启动 full-access Agent。窄权限需要显式授权。 | [scope 的实际权力](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/environment-auth.md#L8-L18)；不把 scope 菜单直接评价成企业级租户隔离。 |
| 云身份和应用数据 | Connect 使用 Clerk；relay 负责环境关联、bootstrap 凭据和托管隧道。一般应用 HTTP/WS 走环境的 tunnel hostname，relay Worker 本身不代理这些会话。 | [Connect 数据路径](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/t3-connect.md#L1-L12)；“Worker 不代理”不表示整个隧道供应链没有信任。 |
| Broker 信任 | bootstrap 绑定客户端 DPoP key，客户端直接向环境换 session，relay 不拿该 session token；但 relay 持有 mint 请求的签名权，官方明确承认签名密钥失陷仍有影响。 | [明确的信任假设](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/t3-connect.md#L44-L71) |
| 加密结论 | 本次确认了 HTTPS / Tailscale 和凭据绑定、签名校验。不能把 DPoP 或使用隧道直接表述成“整个应用端到端加密，云方无法介入”。 | [Connect 信任模型](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/t3-connect.md#L44-L71)，[明文 HTTP 路线约束](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/remote.md#L45-L54) |

此外，relay 对自动化 webhook 是例外转发路径；默认不保存请求，但启用离线暂存后会在 Durable Object SQLite 中保存原始请求（包括路径中的 hook token），最长约 24 小时。不能用“代码和对话在主机”概括为“云端绝不保存任何用户数据”。[例外及生命周期](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/t3-connect.md#L7-L38)

## 手机、Windows 与长期运行

- **手机是真实工程，不只是响应式网页。** 仓库包含 Expo / React Native 手机包、iOS 与 Android 构建脚本及平台模块，README 链接官方商店。这证明两端工程与分发入口存在；本次未安装验证功能对齐程度或购买价格。[手机 package](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/mobile/package.json)，[移动平台分层](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/mobile-layout.md)，[分发入口](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/README.md)
- **Windows 是官方桌面和 CLI 目标。** 文档提供 PowerShell 安装、winget/Scoop；根脚本包含 Windows x64/arm64 NSIS 打包。Agent 自身的 Windows 支持仍须逐提供方核查。[安装指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/install.md)，[打包脚本](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/package.json)
- **可脱离界面长期运行。** `t3 up`、`t3 serve` 与用户后台服务是正式文档路径；Linux 使用 systemd user service，macOS 与 Windows 服务随用户登录生命周期运行。关闭最后一个桌面窗口会停止桌面内置 local server；需要独立常驻时选择后台服务。[运行指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/background-service.md#L1-L103)，[桌面关闭行为](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/remote-access.md#L23-L28)

## Git、worktree、回滚与 PR

T3 的 Git 集成覆盖创建工作树、查看改动、提交、推送、创建 PR，并有 PR 列表、评论、检查与 review 操作。这些并非都靠让 Agent 在终端运行 `gh`，服务端存在 `GitManager` 及 source-control 集成。各代码托管方所需 token/CLI 和具体动作能力不同。[Source control 指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/source-control.md#L1-L35)，[创建 PR 与 review](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/source-control.md#L178-L245)，[GitManager](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/git/GitManager.ts)

Checkpoint 使用隐藏 Git refs 捕获工作区，不向用户当前分支插入普通提交；恢复要协调文件状态与 provider 会话，提供方不支持会话 rollback 时须先拒绝，不应只改文件制造历史错位。Antigravity 是文档列出的能力差异示例。[Checkpoint 架构](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/overview.md#L79-L92)，[提供方限制](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/providers.md)，[回滚服务](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/orchestration-v2/CheckpointRollbackService.ts)

## MCP、skills 与多 Agent 扩展

- **外部 MCP 客户端接入已存在。** `/mcp` 支持外部 Claude/Codex、ChatGPT 或 MCP bot 读取项目/线程、启动和消息控制；OAuth/PKCE、read-only 或 runtime-mode ceiling 限制其能力。MCP-client 会话被限制在 MCP audience，不能拿去调用一般 WebSocket/RPC。[外部 Agent 指南](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md)，[MCP 认证隔离](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/environment-auth.md#L43-L68)
- **内部也有编排能力。** `delegate_task`、`create_threads`、线程读取/等待及 worktree handoff 等工具有区分调用者的权限；某些能力要求调用方是 T3 启动的线程内 Agent。不能因此把外部 MCP 接入描述为拥有所有内部工具。[调用范围](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md#L83-L101)，[工具实现目录](https://github.com/pingdotgg/t3code/tree/f313d0a6cb843551fb60e57a454a71e71a3a8c04/apps/server/src/mcp/toolkits)
- **skills 主要沿用 provider 能力。** `/` 与 `$` 菜单展示当前 provider 启用的命令和技能；添加或修改 skills、plugins、MCP servers 后可以重启 Agent 刷新。Claude 插件与 `.claude/skills` 是明确案例。这不等于已核查通用 skill 市场、跨 provider skill 语义或集中治理平台。[命令与 skills](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/composer.md#L273-L303)，[Claude skills](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/providers-claude.md#L90-L104)

## 许可证与选择含义

T3 Code 根许可证为 MIT，要求在副本或实质部分中保留版权和许可声明；第三方组件仍有各自许可。这里仅记录仓库许可证事实，不据此替代具体再分发方式的法律评估。[MIT 原文](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/LICENSE)，[第三方许可说明](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/internals/open-source-licenses.md)

针对 HAPI 比较，可靠的讨论轴是“现有原生 CLI 工作流与共享会话方式”和“应用内多 Agent 历史交接、Git/PR 工作台”的工作方式差异；多 Agent、远程、多机器、手机、MCP 都已是 T3 的现有能力，不能单方面作为 HAPI 的独有优势。最终选择仍需结合本地 HAPI 对应源码及用户实际工作流。这里不对未运行的稳定性、速度、资源占用或手机体验作排名。[T3 能力基线](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/README.md)

## 未验证事项

- 当前 main 这些能力在所选稳定版/夜间版、Windows 和手机分发版本中的一致性。
- 多设备真实连接、断线恢复、后台常驻、模型调用与权限交互是否符合文档。
- 与外部官方 Codex TUI 共享同一个 live app-server 的具体支持范围。
- 跨 Agent 交接对于用户长任务的实际保真度；源码只证明有预算和遗漏恢复路径。
- 完整流量抓包、第三方隧道链路和磁盘静态加密审计。
- 两项目同条件下的性能、资源消耗及端到端体验。
