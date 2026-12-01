# T3 Code AI 员工：最小闭环落地计划

> 执行说明：这是分阶段施工与验收计划，当前未执行。实施时按阶段交付；可使用 superpowers:executing-plans。若用户另行授权并行开发，再按独立文件责任使用 superpowers:subagent-driven-development。当前计划不授权提交、推送或部署。

**目标：** 飞书提交一条需求后，产品规划、前后端在各自电脑开发、独立集成测试、自动返工与技术验收形成可追踪闭环。

**架构：** 独立协调服务逐机调用 T3 外部 MCP；SQLite 保存项目状态与执行映射，Git 保存交付代码，本地 self-hosted Runner 产生验收证据。首版不依赖 T3 Linked environments Beta。

**已确认网络条件：** 按内网/VPN 可互通设计，协调服务直接访问员工电脑的 HTTPS `/mcp`。当前 MVP 不开发或部署本地 Connector。

**技术栈：** TypeScript、Node.js LTS、Hono、SQLite、Zod、MCP TypeScript SDK、飞书官方 Node SDK；复用 T3 和 GitHub/self-hosted Actions。实现前通过阶段 0 验证所选锁定版本，不能把源码核查算作运行通过。

设计依据：[架构与业务规则](../specs/2026-11-14-t3code-ai-employees-design.md)，[MCP 精确契约](../../research/2026-11-14-t3code-employee-integration-evidence.md)。

## 开发位置与交付边界

建议新代码建立独立仓库 `D:/project/node/ai-workforce`；这是建议位置，当前未创建。HAPI 保留现状，本仓库只存本次方案资料；T3 使用固定版本安装与标准接口，不维护 fork。

建议目录职责如下，路径均相对未来新仓库，不能误当作 HAPI 中已存在的模块。

```text
apps/coordinator/src/
  main.ts                        # API、单 Worker 与飞书连接生命周期
  config/projectConfig.ts        # 项目、群、角色、机器、检查策略校验
  store/schema.sql               # 业务表、唯一约束、租约与迁移
  store/transactions.ts          # 状态变更与 Outbox 原子提交
  domain/requirements.ts         # 需求状态机和规格修订
  domain/tasks.ts                # 任务、attempt、并发和取消
  domain/reports.ts              # JobReport/PlanReport/QAReport 校验
  workflows/development.ts       # 产品→前后端→集成→验收→返工
  integrations/t3/auth.ts        # 每员工 OAuth 凭据与 authGeneration
  integrations/t3/client.ts      # MCP 连接、工具发现、类型适配
  integrations/t3/reconcile.ts   # run、结果分页与 Unknown 对账
  integrations/feishu/inbound.ts # 消息标准化、身份与去重
  integrations/feishu/commands.ts # 中文指令到业务动作
  integrations/feishu/cards.ts   # 状态卡与通知重试
  integrations/git/github.ts     # ref、PR、CI run 与报告元数据
  acceptance/gates.ts            # SHA/specVersion/Checks/AC 门禁
  workers/outbox.ts              # 持久副作用、退避和重启恢复
  api/routes.ts                 # 后续 Web 复用的业务 API
config/projects/demo.yaml
roles/product.md
roles/frontend.md
roles/backend.md
roles/qa.md
tests/contract/t3.contract.test.ts
tests/integration/feishu-intake.test.ts
tests/integration/workflow-recovery.test.ts
tests/acceptance/requirement-loop.test.ts
```

业务状态、MCP 适配、飞书适配、Git/验收分别有独立接口与测试替身。阶段验收同时包括确定性自动检查和真实双机/四角色演练；模型输出速度不纳入固定时间承诺。

## 阶段 0：先证实可接入，0.5–1 人日

**交付：** 两台电脑的环境清单、固定版本、授权绑定和运行验收记录。此阶段可先用两台电脑验证，不要求四角色全部就绪。

- [ ] 按已确认的内网/VPN 直连方案，实测协调服务可访问两台 T3 `/mcp` HTTPS 地址，确认 TLS 和 OAuth 登录路径可用。
- [ ] 两台电脑各启动一个 T3 后台服务，确认各自 Codex/Claude 登录；记录 environmentId/serverVersion/t3ProjectId/providerInstanceId/modelId。
- [ ] 完成每台电脑独立的 OAuth public client + PKCE 配对；验证撤销和重新授权会使本方 authGeneration 改变。
- [ ] 读取 tools/list，确认 launch/send/wait/read/interrupt/pending_request 及字段；保存 schema 指纹。
- [ ] 从协调侧 launch 一个只读小任务，read 完整结果并记录 threadId/runId；跨电脑分别成功一次。
- [ ] 模拟 launch 响应丢失，同授权、同 clientRequestId 重试，确认只产生一个业务执行；再验证 stop 后确实结束。
- [ ] 验证一个 user question 可以经 pending_request 回答；一个工具审批能识别并跳转 T3 UI，不能被误报成功。

**准出：** 上述真实操作有记录；主路径不需要改 T3 或访问内部 RPC。若任何关键能力在发行版中缺失，本阶段停止扩建，明确锁定可用版本或调整适配，不能把它留到最终联调才处理。

## 阶段 1：持久派工和角色绑定，1–2 人日

**责任模块：** config、store、domain/tasks、integrations/t3、workers/outbox；测试落在 contract 与 recovery 文件。

- [ ] 定义项目/员工/角色配置，启动时校验 repo、environmentId、provider instance、model 与并发上限；错误绑定禁止派工。
- [ ] 建立 requirements/tasks/attempts/inbox/outbox/events 表；唯一约束覆盖消息建单、task current attempt 与操作 key。
- [ ] 把 launch key、原参数和 payloadHash 先持久化，再进行网络调用；响应中的 thread/run 映射及时落盘。
- [ ] 实现 30 秒有界 wait、增量 read、长文本续读和 resultRun 读取；并行检查原生问题/权限阻塞，不用无限阻塞 HTTP 请求等待。
- [ ] 实现同授权幂等重试、Unknown 对账、AuthRequired、Offline 和取消确认；旧执行未确认停止时不释放角色写入占用。
- [ ] 启动单 Worker，重启恢复已有 attempts/Outbox；通过 API 或测试 CLI 创建一个任务并返回持久 taskId。

**确定性测试：** 丢 launch 响应后同 key；返回 null runId；read 分页/长文本；token 撤销；重授权后的 Unknown；stop 丢响应；旧 attempt 迟到。预期均不得重复创建工作或标记成功。

**准出：** API 发起任务→本地 Agent 执行→中心读到报告可用；中心重启后继续跟踪同一个 thread/run。

## 阶段 2：飞书提需求与结果回写，1–2 人日

**责任模块：** integrations/feishu、api/routes、domain/requirements；测试落在 feishu-intake。

- [ ] 创建并发布试点企业自建应用，开启机器人和消息事件；配置单个群与允许操作者，先只接收群 @用户消息。
- [ ] 用官方 SDK 长连接收消息；handler 只做校验和 inbox/业务 Outbox 事务，目标 1 秒内返回。重型工作交 Worker。
- [ ] 实现创建需求、进度、回复问题、取消、业务确认五种文本指令；群、操作者、需求和问题必须正确关联。
- [ ] 按 tenant/app/message_id 防重复建单并记录 event_id；过滤 bot 消息；发卡失败重试不会触发重新开发。
- [ ] 展示已接收/规划中/开发中/等待输入/验收/返工/已验收等状态卡，包含 thread/PR/报告链接。
- [ ] 对 user question 校验 requestId、attempt 和问题版本后回答；权限审批只回 T3 UI 链接。

**准出：** 真实飞书 @消息唯一生成需求，能够派发一个任务并回写结果；同一消息重放不建第二单，旧问题回复不进入新任务。首版暂不接 card.action.trigger，避免让交互卡片阻塞业务主链路。

## 阶段 3：四角色开发与独立验收，2–3 人日

**责任模块：** workflows/development、domain/reports、integrations/git/github、acceptance/gates、roles 配置；测试落在 requirement-loop。

- [ ] 准备任务列表试点仓库，预置页面/API、test 命令和五条固定 AC；接入四角色电脑，或先在两台电脑上用隔离配置验证角色逻辑，再完成四电脑验证。
- [ ] 产品角色输出 PlanReport；校验角色范围、AC、接口契约和任务依赖，冻结 specVersion/contractHash/base SHA；Git Provider 创建需求基线分支并核对远端 SHA。
- [ ] 前后端从同一冻结基线创建独立 worktree/branch。配置模块所有权，前端按契约 mock，禁止依赖私下共享目录。
- [ ] 解析 JobReport，核对 task/attempt/spec 和远端 ref SHA；无效报告只请求补报告，不重跑原开发任务。
- [ ] 测试角色创建候选分支，按固定顺序合并两个角色提交并记录 candidate SHA，创建需求 PR；冲突定向返工。
- [ ] 在测试电脑注册仓库级 self-hosted Runner；验收工作流及用例来自固定受信 ref，候选代码 checkout 到另一目录，执行 lint/typecheck/unit/API/E2E 并保存含 SHA 的结果 artifact。
- [ ] Git 适配用 acceptanceId/candidateSha/specVersion 触发 workflow_dispatch，持久保存返回的 workflow_run_id；丢响应先对账。按 run/job 读取检查，核对来源、run attempt、输入/报告 candidate SHA，不把 workflow 自身 head SHA 混同候选 SHA。
- [ ] QA 按 AC 分析同一候选的结果；Coordinator 独立读取 Checks 和报告并决定通过，不根据自然语言“通过”放行。
- [ ] 对失败 AC 产生可复现缺陷和定向修复任务，新 attempt 产生新候选；默认最多两轮自动返工。
- [ ] 技术验收通过后按项目策略 Accepted 或 AwaitingBusinessAcceptance；试点可量化 AC 默认自动 Accepted。回写飞书 PR、候选 SHA、CI、AC 结果，首版不自动合并/部署。

**准出：** 一条真实小需求从飞书自动到 Accepted；故意注入的错误至少经历一次失败→定向返工→新 SHA 重验。前后端代码执行和测试实际都发生在本地电脑，中心无模型执行进程。

## 阶段 4：恢复与异常验收，2–3 人日

**责任模块：** reconcile、transactions、outbox、acceptance/gates；不新增通用调度平台。

- [ ] 回放重启时点：inbox 提交后、launch 发出后但回包前、开发完成但卡片未更新、CI 通过但门禁未提交。
- [ ] 验证电脑离线后重连继续跟踪；没有确认结束的旧 attempt 不会与新 attempt 并行写入同一工作树。
- [ ] 验证 OAuth 到期/撤销会显示 AuthRequired；重授权后 Unknown 旧请求先对账，不能借新 namespace 重放。
- [ ] 验证取消、旧问题回答、旧 candidate SHA 报告、缺失/skipped 检查和“报告成功但 CI 失败”均不误验收。
- [ ] 连续完成三个独立试点需求，至少包含一次真实返工；检查任务、代码、检查和消息关联完整。
- [ ] 记录到期授权、角色离线、长期等待、两轮返工失败的运营处置方式，交付启动/停止/备份/恢复操作文档。

**准出：** 最小闭环可重复运行，有失败原因和恢复入口。此阶段通过后再允许同时推进多条需求；当前版本仍限制每角色 maxConcurrency=1。

## 后续阶段，不进入首版范围

| 阶段 | 新增交付 | 建议进入条件 |
| --- | --- | --- |
| 项目 Web，2–4 人日 | 角色/机器、需求看板、时间线、验收证据、重新授权入口；复用同一 API | 阶段 4 通过，已有稳定业务状态和真实用户反馈 |
| 飞书交互按钮，0.5–1 人日 | 澄清、取消、业务确认按钮，校验 actor/revision/操作去重 | 锁定 SDK 并实测回调通道；复用文本指令的动作处理器 |
| 仅外连电脑 Connector，额外 3–5 人日 | 出站领任务、本地 MCP 调用、受限产物上传、结果 Outbox | 当前不实施；未来网络条件改变时再评估 |
| 多项目与并行需求 | 项目授权、隔离工作树、角色容量、替补与调度 | 最小闭环稳定且已有并发需求 |

## 总体验收演练

```text
飞书：@AI员工 创建需求 DEMO：任务列表增加状态筛选
期望：一个 REQ 编号 → 产品规格 → 前后端两个独立执行
      → 各自 commit → 候选分支/PR → 本地 CI → QA 对应 AC
      → 注入缺陷时返工 → 新候选重验 → Accepted 状态卡
```

验收时同时提交需求时间线、角色绑定、T3 thread/run 映射、实际 commit/candidate SHA、PR、CI run/报告、逐条 AC、至少一次异常恢复记录。计划和静态测试替身通过，不能替代上述真实闭环。

阶段 0–4 粗估 7–11 人日；按一名熟悉 TypeScript 的开发者、现成可用的电脑/账号/仓库和受控试点计算，当前不包含 Connector 开发。排期以每阶段准出为准；飞书管理员发布、账号授权、网络配置和模型等待时间不作固定承诺。真实项目接入先完成阶段 0 的直连与授权实测；实际仓库若使用 GitLab，再替换 Git Provider 适配。
