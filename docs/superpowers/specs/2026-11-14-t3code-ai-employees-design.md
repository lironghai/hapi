# 基于 T3 Code 的 AI 员工：架构与最小闭环设计

日期：2026-11-14。状态：供评审的设计方案，尚未实施。用户目标是以各角色自己的电脑和 Codex/Claude 执行工作，由 Web/飞书组织项目并自动推进需求开发与验收。

本方案的接口依据见 [T3 MCP 源码核查](../../research/2026-11-14-t3code-employee-integration-evidence.md)，阶段任务见 [MVP 落地计划](../plans/2026-11-14-t3code-ai-employees-mvp.md)，组件图见 [交互架构图](../../research/assets/t3code-ai-employees-architecture/architecture.html)。文档中的新增接口、状态及报告格式是拟开发协议，不是 T3 现成功能。

## 1. 推荐方案与假设

采用独立项目协调服务，作为 MCP 客户端分别连接员工电脑上的 T3 `/mcp`。首版复用 T3，不修改其核心，不依赖 Linked environments Beta，也不通过私有 WebSocket RPC 控制终端。

用户已确认按内网/VPN 可互通设计：协调服务直接访问各员工电脑的 T3 `/mcp`，非 loopback MCP 配置 HTTPS。MVP 不开发本地 Connector；阶段 0 仍需实测地址可达、TLS 和 OAuth 授权。第 11 节的仅外连方案保留为未来网络条件改变时的备选，不进入当前排期。

首版选择一个内部试点团队、一个 GitHub 测试仓库、一个绑定飞书群和一条同时推进的需求；角色固定为产品、前端、后端、测试。各角色有独立 T3 环境，角色绑定属于项目配置；同一个项目在不同电脑上的 T3 projectId 可以不同。实际仓库若使用 GitLab，应在开工前替换 Git Provider/CI 适配，避免同时开发两套。

各电脑已有可用 Codex/Claude 及账号、仓库读写权限和开发环境。首次配对、飞书应用发布和本地 CI Runner 注册需要相应管理员完成；本次规划不表示这些前提已经具备。

| 路径 | 作用与代价 | 本次选择 |
| --- | --- | --- |
| 协调服务逐机调用外部 MCP | 项目状态独立持久化，角色与机器映射明确；需要开发适配和固定流程 | 推荐，作为 MVP 主路径 |
| 主 Agent 使用 Linked environments | 可快速试验跨机委派；属于 Beta，项目流程仍要定义 | 可做对照实验，首版不依赖 |
| 电脑 Connector 主动领任务 | 适合中心无法访问电脑的网络；多维护一个本地程序 | 当前不采用，未来网络条件改变时再评估 |

## 2. 组件归属与部署

```mermaid
flowchart TD
    F[飞书企业自建应用机器人] -->|消息事件| C[项目协调服务：API + Worker]
    W[后续项目 Web] -->|同一业务 API| C
    C --> D[(SQLite：项目与执行状态)]
    C --> M[MCP 适配模块：每环境独立 OAuth]
    M --> P[电脑 A：T3 + 本地 Claude / 产品]
    M --> FE[电脑 B：T3 + 本地 Codex / 前端]
    M --> BE[电脑 C：T3 + 本地 Claude / 后端]
    M --> QA[电脑 D：T3 + 本地 Codex / 测试与集成]
    FE --> G[Git 角色分支与需求 PR]
    BE --> G
    G --> R[电脑 D：self-hosted CI Runner]
    C -->|读取候选 SHA 对应的 Checks 与报告| G
```

组件图表达控制和验收路径；开发电脑之间的源码交换使用 Git，不使用聊天记录同步工作目录。

| 组件 | 部署与职责 | 明确边界 |
| --- | --- | --- |
| 飞书接入模块 | 随协调服务运行；官方 SDK 长连接接收 @消息，调用 IM API 发送/更新状态卡 | 只处理业务指令和身份映射，不在消息回调中等待模型 |
| 项目协调服务 | 一台常驻机器；TypeScript、Node.js LTS、Hono、SQLite；API 与后台 Worker 为一个部署单元 | 保存状态、调用本地 Agent、验证交付证据；模型账号留在员工电脑，中心不启动 Codex/Claude |
| MCP 适配模块 | 协调服务内模块，每个 environment 独立客户端和授权记录 | 仅使用经核查的外部 MCP；不是独立微服务或通用远程 shell |
| 员工电脑 T3 服务 | Linux/macOS/Windows 的 T3 后台服务及其本地 Agent | 管理会话、进程、工具、工作树和本机凭据 |
| 产品角色 | 本地 Claude 形成需求规格、验收标准、接口契约与开发任务建议 | 模型提出计划；协调服务负责校验和执行状态迁移 |
| 测试角色 | 本地 Codex 集成角色分支，核对验收标准并分析测试报告 | 不能用一句“通过”覆盖缺失或失败的检查 |
| 本地 CI Runner | 测试电脑 D 的独立工作目录，复用 GitHub Actions self-hosted runner | 执行固定验证流程；测试实际在本地电脑运行，检查记录/日志由 Git 托管系统提供 |
| 项目 Web | MVP 之后增加需求看板、角色在线状态与验收详情 | 原生工具审批、逐条对话和终端继续使用 T3 Web |

协调服务的 SQLite 不替代各电脑的 T3 SQLite：前者记录业务需求、任务、执行映射和证据；后者管理本地原生会话与运行状态。首版不引入 Redis、消息中间件、多实例调度或 Kubernetes。

中心仍需保存飞书应用、Git API 和各 T3 环境的授权凭据；项目配置/SQLite 业务记录只放凭据引用，实际值由协调服务的受保护凭据存储读取，不写入任务正文、日志或 Git。它们与员工的 Codex/Claude 模型账号是不同对象。

## 3. 直接复用与新增开发

| 能力 | 处理方式 |
| --- | --- |
| 本地 Codex/Claude、模型和账号管理、聊天、工作树、权限 UI | 复用各电脑的 T3；按版本与 provider 能力验收 |
| 外部启动、排队发送、读取、等待、停止、用户问题读取/回答 | 复用 T3 外部 MCP，新增本方类型适配与错误归类 |
| 启动/发送幂等键 | 复用 `clientRequestId`，本方负责持久化 key、参数和授权代次 |
| 代码分支、PR、检查与产物 | 复用 Git 托管与本地 self-hosted Runner；新增仓库配置及检查结果读取 |
| 飞书长连接、认证、发消息 | 复用飞书官方 SDK；新增指令、群/成员绑定、去重、状态卡和通知 Outbox |
| 员工身份、角色与机器映射 | 新开发；不能用会话标题代替持久角色 |
| 需求阶段、前后端依赖、返工与验收门禁 | 新开发固定状态机；首版无需通用工作流编辑器 |
| 结果报告、验收标准及证据绑定 | 新开发 JSON 协议和校验；模型报告是交付声明，不是独立测试事实 |
| 机器离线、未知结果、重授权和过期任务处理 | 新开发协调器恢复逻辑，复用 T3 本地会话状态和幂等能力 |
| 通用出站完成回调、任意本地文件下载 | 本次未确认 T3 原生支持；首版用 wait/read + Git/CI 产物，不承诺已有回调或文件接口 |

## 4. 角色配置与数据对象

每个角色绑定 `{projectId, roleId, employeeId, environmentId, t3ProjectId, providerInstanceId, modelId, runtimeMode, promptProfile, maxConcurrency}`。角色为长期配置，每个需求/执行尝试使用独立 thread/worktree。runtimeMode 显式配置并受员工 OAuth 授权上限限制，不继承不明确的应用默认值。MVP 不允许自动把离线员工任务转给另一台电脑的另一个账号。

Provider instance 和 model ID 从 `orchestrator_capabilities` 获取，不把 `codex` 或 `claude` 驱动名当作账号实例 ID。项目配置记录各电脑的仓库副本与 T3 projectId，并核对 environmentId，避免同名环境或项目误派。

| 业务对象/表 | 必需信息与约束 |
| --- | --- |
| `projects` | 仓库标识、基线分支、飞书 tenant/chat 绑定、允许成员、必需检查名、流程策略 |
| `employees` / `role_bindings` | 员工、角色、环境地址与 ID、provider instance/model、并发上限、凭据引用 |
| `requirements` | 需求 ID、原始输入、规格版本、验收标准、base SHA、当前阶段、revision |
| `tasks` / `task_dependencies` | 角色、输入规格版本、预期交付、依赖、当前 attempt、状态 |
| `task_attempts` | attemptId、employeeId、authGeneration、threadId/runId/messageId、cursor、幂等 key、payloadHash、租约、候选/输出 SHA |
| `artifacts` / `acceptance_runs` | branch/commit/PR、CI run/check ID、报告位置、test counts、候选 SHA、AC 对应结果 |
| `inbox_events` | 飞书 event_id 与 message_id、actor、接收时间、业务处理结果；原子去重 |
| `outbox` / `workflow_events` | 待派工/待通知操作、重试时间、聚合版本与状态迁移记录 |
| `questions` | 需求澄清或原生 user question、task attempt/requestId、目标成员、问题版本、有效状态 |

一次状态迁移与对应 Outbox 在同一 SQLite 事务提交。Worker 领取任务也在事务内完成；初期只运行一个 Worker，任务表租约仍用于重启恢复和防止过期 attempt 继续影响项目状态。

## 5. 飞书与 Web 怎么联动

使用企业自建应用机器人，绑定一个试点群。首版仅接收用户 @机器人的文本，并忽略机器人自己或其它 bot 的消息，避免通知反复触发任务。无需先读取群内所有聊天内容。

```text
@AI员工 创建需求 DEMO：任务列表增加按状态筛选
@AI员工 进度 REQ-0001
@AI员工 回复 REQ-0001/Q-1：只需要待办、进行中和完成三种状态
@AI员工 取消 REQ-0001
@AI员工 业务确认 REQ-0001
```

消息以 `(tenant, app, message_id)` 做业务去重，同时记录 event_id；仅对 `创建需求` 意图创建新需求。回复、进度和取消都必须匹配已有需求。回调中只校验、持久化并返回，目标在 1 秒内完成，不能跨越飞书的 3 秒处理时限等待模型。

长连接使用 SDK 的认证通道；若改为 HTTP 事件接收，使用 SDK 的验签/解密流程。卡片显示需求阶段、角色状态、阻塞原因、候选 SHA、PR/报告和 T3 thread 链接。MVP 卡片以展示为主，业务操作使用上面的文本命令；后续交互按钮仍调用同一个业务动作处理器。

`tenant + open_id` 映射本方用户；项目群和可创建/取消/确认需求的成员由配置授权。不能根据消息正文里出现的名字判定操作者。原生 user question 经 `t3_pending_request` 对接飞书；工具权限审批不通过该工具批准，通知员工打开 T3 Web 处理。只有已授权执行、无权限阻塞的步骤可以无人值守推进。

项目 Web 后续复用拟开发的 `/api/requirements`、`/api/tasks`、`/api/requirements/:id/actions` 和项目事件 SSE。新 Web 不复制 T3 的终端和完整聊天 UI；精细操作跳转 T3。Web 和飞书共享同一需求状态机、权限与审计记录。

## 6. 最小业务闭环

试点需求固定为“任务列表支持按 todo/doing/done 筛选”。测试仓库预置可运行的任务列表、API、固定测试命令和 self-hosted CI 基础。

1. 飞书消息入库，生成 `REQ-0001`，发送“已接收”状态卡；重复消息不创建第二条需求。
2. 协调服务向产品电脑派发规划任务。产品输出结构化规格、AC 编号、接口契约和前后端任务；含歧义时建立 Q 编号，通过飞书澄清。
3. 协调服务校验规格：角色必须来自配置，任务只属于该仓库，AC 必须可验证，依赖无环。冻结 specVersion、contractHash 和 base SHA，并通过 Git Provider 创建 `ai/REQ-0001/base` 远端基线分支指向该 SHA。明确的请求自动推进；新增范围或无法量化的验收项进入澄清，不由模型擅自扩大。
4. 同时向前端、后端电脑派发任务。都从相同 base SHA 创建独立 worktree；前端依照冻结契约可使用 mock 开发。每个角色只改其负责部分，共享契约变化必须回到产品阶段修订。
5. 开发角色提交并推送 `ai/REQ-0001/frontend/a1`、`ai/REQ-0001/backend/a1`，返回 branch、commit SHA 和结构化报告。协调服务通过 Git API 核对仓库和对应 ref，不通过 MCP 读取任意本地路径。
6. 在测试电脑创建独立集成工作树，先合前端、后合后端到 `ai/REQ-0001/candidate/r1`，记录 candidate SHA 并建立需求 PR。冲突进入明确的集成修复任务，不强推覆盖其他角色分支。
7. GitHub Actions 的 self-hosted Runner 在测试电脑独立目录运行固定 lint/typecheck/unit/API/E2E 检查，保存日志与报告。验收工作流及验收用例读取固定的受信 ref，候选代码 checkout 到另一个目录；用例修订必须经过规格版本变更，不能只修改候选分支的测试命令来削弱门禁。
8. 测试角色读取相同 candidate SHA 的 CI 证据，并逐条核对 AC。失败结果产生包含复现步骤和证据的缺陷，派给对应开发角色；修复创建新 attempt/候选 SHA，旧结果不再推进当前验收。
9. 协调服务要求全部必需 Checks 为 success、报告完整且 SHA/specVersion 匹配、每条 AC 有明确结果，才通过技术验收。配置无需额外业务确认时标记 `Accepted`；配置要求业务确认时进入 `AwaitingBusinessAcceptance`，由已授权提交人对当前候选确认后再 Accepted。
10. 技术验收自动完成；试点的五条可量化 AC 默认无需额外业务确认。体验类条件可在规格阶段配置人工业务确认。MVP 结束交付物为“已验收候选提交 + PR + 测试报告”，合并主分支与部署不自动执行。

试点 AC：未传 status 返回全部；合法 status 只返回对应任务；非法值返回 400；前端筛选器发送正确请求且页面仅显示匹配任务；失败/空结果有可识别状态。每条 AC 对应 API 或 E2E 断言，不只对应自然语言评价。

## 7. 状态与恢复规则

需求主阶段：`Received → Planning → Developing → Integrating → Verifying → Accepted`。歧义进入 `NeedsClarification`；业务确认进入 `AwaitingBusinessAcceptance`；无法继续进入 `Blocked`；明确取消进入 `Cancelled`。

任务/attempt 状态：`Queued → Dispatching → Running → Succeeded|Failed|Cancelled`，另有 `WaitingInput`、`Offline`、`Unknown`。原生 run completed 只表示一次运行结束；必须读取最终报告并校验 Git/CI 后，才能推进业务状态。

| 情况 | 必须行为 |
| --- | --- |
| 飞书重复或通知重试 | 重复 inbox 不重复建需求；通知失败只重试通知 Outbox，不重跑 Agent |
| 启动/发送超时 | 同一授权代次、同一操作复用原 `clientRequestId` 和参数；先对账再恢复，不换 key 另起一个任务 |
| OAuth 到期/撤销 | 员工状态 `AuthRequired`，暂停新派工；重新授权后 authGeneration 变化，旧 Unknown 操作不盲重试 |
| 电脑离线 | 记录 Offline、退避探测、保留需求和任务；不能把离线当成测试失败 |
| 服务重启 | 从 DB 恢复未终结 attempts、thread/run/cursor 与 Outbox；先 read 对账，不批量重新 launch |
| user question / permission | 读取 pending request 区分问题；问题可转飞书，权限操作给 T3 UI 链接；等待期间不标成功 |
| 取消/切换 attempt | 专属 thread 上调用 `t3_thread_interrupt(stop:true)` 后 read 确认；未确认停止时保留 Unknown 和员工占用，不启动可能并行写入的新 attempt |
| 迟到报告 | 只有 current attempt、当前 specVersion/candidate SHA 的报告可改变当前流程；旧报告仅归档 |
| 验收失败 | 定向返工，MVP 最多两轮自动返工；仍失败进入 Blocked，附失败证据和需要人决定的问题 |

MCP 外部 OAuth 会话目前为 30 天，未实现 refresh token；不能把 T3 Connect 的自动续期能力套到该外部客户端。需要为员工维护重新授权入口与到期状态。幂等域跟随 OAuth sessionId，网络重连与重新授权须区别处理。

## 8. MCP 接入契约

连接员工电脑后先核对 `t3_environment_read`，分页调用 `t3_project_list`，读取 `orchestrator_capabilities` 和 `tools/list`。保存已验证的版本/工具 schema 指纹，升级前跑契约检查。下面是方案级调用示例，`call` 是拟开发的适配包装。

```ts
const started = await call("t3_thread_launch", {
  projectId: binding.t3ProjectId,
  title: `[${task.id}/${attempt.id}] ${task.title}`,
  message: validatedTaskEnvelope,
  modelSelection: { instanceId: binding.providerInstanceId, model: binding.modelId },
  runtimeMode: binding.runtimeMode,
  interactionMode: "default",
  workspaceStrategy: {
    type: "worktree", baseRef: approvedBaseRef,
    branch: plannedBranch, startFromOrigin: true
  },
  clientRequestId: attempt.launchKey
});
// 先持久化 threadId/runId；没有 runId 时对账，不直接判断执行成功。
await call("t3_thread_wait", {
  threadId: started.threadId, runId: started.runId,
  timeoutMs: 30000, untilDelegatedWorkSettled: true
});
await call("t3_thread_read", {
  threadId: started.threadId, view: "activity", afterPosition: attempt.cursor,
  limit: 100, runLimit: 50, maxCharsPerItem: 4000
});
```

`baseRef` 使用在远端存在的需求基线分支，如 `ai/REQ-0001/base`；Coordinator 及每个本地任务开始时核对其 SHA，不允许角色修改该 ref。不要在需求执行期间以移动中的默认分支替代冻结基线。worker 进行有界 wait，同时读取 pending 状态；不是让一次 HTTP 请求等到整个需求完成。读取需翻页、续读长文本并定位 resultRun，不能只抓最后一小段摘要。

后续消息用 `t3_thread_send(mode:"queue", clientRequestId)`。外部 user question 用 `t3_pending_request`。终止用 `t3_thread_interrupt`，没有 `t3_thread_stop`。外部客户端不能直接使用仅内部线程可调用的 `delegate_task`。完成结果由协调服务主动读取，首版不假设 T3 会向中心推送任意 completion webhook。

## 9. 结果与验收协议

```json
{
  "requirementId": "REQ-0001",
  "taskId": "TASK-FE-001",
  "attemptId": "ATT-FE-001",
  "specVersion": 1,
  "outcome": "completed",
  "summary": "完成状态筛选器并接入 API",
  "repositoryId": "demo/tasks",
  "branch": "ai/REQ-0001/frontend/a1",
  "commitSha": "0123456789abcdef0123456789abcdef01234567",
  "checks": [{ "name": "frontend-unit", "exitCode": 0 }],
  "blockers": []
}
```

上述格式是本方新增的 `JobReport`，T3 不会原生强制模型按它输出。协调服务严格校验 ID、版本和结果字段；报告丢失或无效时可以发一次独立幂等的“重新给出报告”消息，不能因此重复执行原开发任务。示例 SHA 仅为格式演示，真实值必须来自该仓库对应远端 ref。

技术验收记录另存 `{requirementId,specVersion,candidateSha,workflowRef,checkRunIds,checkConclusions,artifactRefs,acResults,qaAttemptId}`。Coordinator 从 Git API 独立读取检查，不把 JobReport.checks 当权威事实。只接受配置白名单里的检查来源与名称；missing、skipped、neutral、cancelled、timed_out 都不能视作必需检查通过。

验收工作流从配置的受信固定 tag/ref 运行，该工作流同时需存在于默认分支以支持 workflow_dispatch。调用输入包含 `acceptanceId`、`candidateSha`、`specVersion`，持久记录返回的 `workflow_run_id`；当前 GitHub API 已返回运行 ID。丢响应时先按 acceptanceId 对账，不换 ID 另发验收请求。

Coordinator 按记录的 workflow run/job 读取检查和 artifact，核对 workflow 来源、run attempt、实际 checkout SHA 和报告中的 SHA；不能简单查询候选 SHA 下的 check-runs 来替代这层关联。workflow head SHA 是工作流定义所在 ref，可能与候选代码 SHA 不同。测试及受信验收用例在 self-hosted 本地 Runner 的独立目录执行。

## 10. MVP 的完成标准

- 真实飞书请求能唯一建单，并完整记录产品、前端、后端、测试四类任务与 T3 thread/run 映射。
- 前后端在各自电脑执行，中心无模型凭据或 Codex/Claude 执行进程；源码通过 Git 汇合。
- 一个试点需求自动到达 Accepted，具备候选 SHA、PR、必需检查结果和逐条 AC 证据。
- 刻意注入一次前端或 API 缺陷，能够自动退回、修复并对新 SHA 重验；超过两轮进入 Blocked。
- 重复飞书消息、launch 丢响应、电脑离线、协调器重启不会静默重复派工或错误验收。
- 旧 attempt/旧 SHA 的成功报告、缺失检查、原生权限等待、授权过期均不能被当作成功。

## 11. MVP 之后的接入与扩展

项目看板、飞书按钮、多个项目、多条需求并行、角色替补、跨仓库任务和成本统计按阶段增加；多实例调度只有在单进程容量或高可用需求明确后引入。

未来若出现只能主动外连的电脑，可另行增加本地 Connector：它经 HTTPS 长轮询中心领取绑定给自己的任务，再调用 `localhost` 的 T3 MCP，并上传受限结果。中心仍保存 task/attempt，Connector 保存待上报结果 Outbox；它不提供任意 shell 接口。该模式需要新增程序分发、升级与恢复验证，预计额外 3–5 人日；已确认的当前内网/VPN 方案无需该程序及额外工作量。

worktree 和 MCP runtime-mode ceiling 不能作为 OS 沙箱或项目 ACL。若一个员工环境同时持有不相关项目或高权限凭据，要按实际需求配置独立 OS 账号/VM；本方项目白名单只约束协调器自身请求，不能声称限制宿主上的任意命令。

## 12. 官方来源与证据边界

- [T3 外部 MCP](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/outside-agents.md)：工具调用范围与 OAuth 方式。更细字段与固定源码见本文开头的集成证据文档。
- [T3 本地后台服务](https://github.com/pingdotgg/t3code/blob/f313d0a6cb843551fb60e57a454a71e71a3a8c04/docs/user/background-service.md)：各电脑服务生命周期。
- [飞书官方 Node SDK](https://github.com/larksuite/node-sdk)：长连接、消息事件与发送接口；首版仅依赖已核实的事件接收与消息 API。
- [飞书长连接事件要求](https://open.feishu.cn/document/ukTMukTMukTM/uYDNxYjL2QTM24iN0EjN/event-subscription-configure-)：企业自建应用、3 秒时限与集群投递。
- [飞书事件幂等说明](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/event-subscription-guide)：事件可能重复；业务层另外以 message_id 建唯一约束。
- [GitHub self-hosted runners](https://docs.github.com/en/actions/concepts/runners/self-hosted-runners)：测试可在自管电脑执行。
- [GitHub Checks API](https://docs.github.com/en/rest/checks/runs)：检查读取与结论；本方案由 Actions 产生检查，协调服务只读，不伪造成功 Check。
- [GitHub Workflow dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)：支持指定 ref/inputs，当前返回 workflow_run_id。

本次完成的是源码依据、设计、架构图和阶段计划。没有真实配对员工电脑、创建飞书应用、安装依赖、调用模型、注册 Runner、提交代码或部署服务。
