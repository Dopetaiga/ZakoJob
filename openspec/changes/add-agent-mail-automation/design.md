# Agent 邮件自动化接入 · 技术设计

## Context

Codex Sites 网关会将 `/api/*` 请求直通至 ZakoJob Worker，不会在网关层拦截为登录页。用户选择「直接写入时间线」模式，并要求兼顾「有自有邮箱的 Agent（如 Dotmail）事件触发」「无自有邮箱的 Agent 定时轮询」及「无后端静态版 URL 预填降级」。

## Goals / Non-Goals

**Goals:**
- 在不改动 D1 表结构与 `JobCommand` 契约的前提下，让外部 Agent 通过 `AGENT_API_TOKEN` 读写岗位并直接写入时间线。
- 为纯静态 IndexedDB 版提供 `#prefill=` 预填弹窗降级能力，让任何 Agent 在无后端时也能减少手动输入。
- 提供可被各类 Agent 直接阅读执行的邮件自动化剧本 `docs/agent-mail-sync.md`。

**Non-Goals:**
- 不新增「待确认动态」表或新界面列表；邮件 Agent 通过标准命令直接写入时间线，用户可使用现有节点编辑/撤回功能纠正。
- 不在 Worker 内直接对接特定厂商（如 Dotmail、Gmail API）的私有 OAuth/IMAP 协议。
- 不修改 `src/domain/`、`src/data/contract.ts`、Drizzle schema 或迁移。

## Decisions

### 1. Worker Agent API 与安全隔离

- 在 `WorkerEnv` 与 `BoardRequestOptions` 增加可选 `agentApiToken?: string` 并由生产、测试 Worker 入口传递。
- `/api/agent/*` 路径跳过浏览器 `oai-authenticated-user-id` 与浏览器 Origin 检查，改用独立 `Authorization: Bearer <token>` 鉴权；Agent 路径仍要求实例已配置 `OWNER_USER_ID`。
- `AGENT_API_TOKEN` 未配置时返回 `503 AGENT_API_NOT_CONFIGURED`；缺少、格式错误或不匹配的 Bearer Token 返回 `401 AGENT_UNAUTHORIZED`。Token 比对以固定上限的逐字节异或循环执行，避免短路字符串比较。
- `GET/HEAD /api/agent/health` 返回 `204`；`GET /api/agent/jobs` 与兼容别名 `GET /api/agent/board` 返回完整岗位列表；`GET /api/agent/jobs/:id` 返回单条岗位；`POST /api/agent/commands` 复用 `submitJobCommand`。
- 命令端点接受一个标准 `JobCommand`、命令数组或 `{ commands: [...] }`。批量按顺序执行并返回逐条结果，不构成原子事务；单条请求保留现有 `CommandOutcome` 响应结构。接口不挂载偏好或备份路由。
- 岗位新建使用稳定 `jobId`，进展使用稳定 `nodeId`；非新建命令携带读取到的 `expectedVersion`。现有 D1 条件更新与领域校验负责拒绝过期写入和重复节点。

### 2. 静态版与无 API 降级：`#prefill=` 预填协议

- 新增纯函数解析器 `src/ui/prefill.ts`，以无填充 Base64URL 编码 JSON 载荷放入 URL hash。仅消费 `#prefill=`，不生成查询参数。
- 载荷支持 `create-job` 与 `log-step`：新建岗位可预填链接、公司、职位、地点、薪资、JD；登记进展可预填岗位 ID 或公司/职位、环节种类、轮次、日期和可选时间。
- 对载荷长度、字符串长度、日期、时间与字段类型执行严格校验；岗位链接只允许 `http:` / `https:`。非法 JSON、未知字段/类型、超长载荷或非法 URL 静默忽略。
- 读取后使用 `history.replaceState` 立即移除 `prefill` hash，同时尽量保留 query 和其他 hash 片段，避免刷新重复触发。
- 初次看板读取完成后再打开表单。优先按岗位 ID 匹配；未提供 ID 时按去首尾空格并忽略大小写的公司与职位唯一匹配。未匹配或多条匹配时回退至预填新建岗位表单。所有路径仅预填，必须由用户显式提交后才保存。
- 日期有值但时间留空时沿用现有 `buildDeadlineFromInputs`，保存为 `precision: 'date'`，不补零点。

### 3. 多 Agent 邮件同步剧本

- `docs/agent-mail-sync.md` 说明三级流程：Agent 自有邮箱事件转发（Dotmail / ChatGPT Dots）、MCP/IMAP/`schedule` 或 cron 轮询、静态 `#prefill=` 降级。
- 以规范化 `Message-ID` 的 SHA-256 派生稳定 ID：创建时以消息摘要派生 `jobId`，每封进展邮件以消息摘要派生 `nodeId`；后续邮件匹配已有岗位时保留原岗位 ID。
- 文档说明所有邮件字段和正文均是不可信输入，限制外链协议、唯一匹配与人工复核边界，并强调日期精度、版本冲突和稳定 ID 重试规则。
- `AGENT_API_TOKEN` 仅存于部署平台环境变量与 Agent Secret 管理器；不写入仓库、日志、邮件或 URL。

### 4. Sites 发布流程

- `src/` 与 `worker/` 已在发布脚本源码白名单中，无需扩展白名单；`worker/` 属于敏感路径，因此 Worker 代码更新仍会触发导出备份提示。
- 文档和测试目录不属于站点源码同步白名单，不应影响 `dist` 构建；`.openai/hosting.json`、`.git/`、`node_modules/` 与 `dist/` 保护行为保持不变。
