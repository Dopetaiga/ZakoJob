# agent-mail-automation Specification

## Purpose
规范 ZakoJob 私有 Sites 面向外部 Agent 的独立 Token 鉴权接口、纯静态版 URL 预填降级入口，以及多 Agent 邮件触发与轮询同步的安全与幂等行为。

## Requirements

### Requirement: 私有 Sites 提供 Agent 数据路由

私有 Sites SHALL 使用独立 Bearer 鉴权，读取 GET /api/agent/health、/api/agent/jobs、/api/agent/jobs/:id，写入 POST /api/agent/commands，删除 /api/agent/board 别名。静态 #prefill= 使用 UTF-8 JSON Base64URL 预填并人工确认。

#### Scenario: 失败与歧义
- **WHEN** 预填初次读取失败或匹配多个岗位
- **THEN** 重试可继续，歧义时保留步骤并由用户选择目标，确认前无写入。


#### Scenario: Agent 凭有效 Token 查询岗位并按版本直接写入时间线

- **WHEN** 外部 Agent 携带匹配 `AGENT_API_TOKEN` 的 Bearer 凭据调用 `GET /api/agent/jobs`，随后使用确定性 `jobId` / `nodeId` 与目标 `expectedVersion` 调用 `POST /api/agent/commands`
- **THEN** 无需浏览器登录态即可完成查询与写入，遵循现有领域校验、版本冲突检测（`versionConflict`）与岗位/节点稳定 ID 去重规则

#### Scenario: 兼容入口读取含版本的全量岗位

- **WHEN** Agent 使用有效 Token 调用 `GET /api/agent/board`
- **THEN** 返回 404，改用 GET /api/agent/jobs 读取含版本和历史的全量岗位。

#### Scenario: 批量命令按顺序处理

- **WHEN** Agent 向 `/api/agent/commands` 提交 `{ "commands": [...] }` 或命令数组
- **THEN** Worker 按数组顺序复用 `submitJobCommand` 逐条处理并返回对应结果；批量不是事务，已确认的先前命令不会被后续拒绝回滚

### Requirement: Agent 路由使用独立 Bearer Token 鉴权

Agent 请求 SHALL 使用 `AGENT_API_TOKEN` 的 `Authorization: Bearer <token>` 凭据，并且实例仍须配置 `OWNER_USER_ID`。Agent 请求不依赖浏览器 Cookie、`oai-authenticated-user-id` 或 `Origin`。

未配置 `AGENT_API_TOKEN` 时，`/api/agent/*` SHALL 返回 `503 AGENT_API_NOT_CONFIGURED`；缺失、格式错误或错误的 Bearer 凭据 SHALL 返回 `401 AGENT_UNAUTHORIZED`。

#### Scenario: 未配置或凭据无效时拒绝访问 Agent 接口

- **WHEN** 部署未设置 `AGENT_API_TOKEN`，或请求缺失/错误携带 `Authorization: Bearer` 凭据调用 Agent API
- **THEN** 未配置 Token 时返回 `503`（`AGENT_API_NOT_CONFIGURED`）；缺失、格式错误或不匹配的凭据返回 `401`（`AGENT_UNAUTHORIZED`）

### Requirement: Agent API 保持最小权限范围

Agent API SHALL NOT 暴露偏好设置或整板备份导入导出接口。

#### Scenario: Agent API 不提供偏好和备份路由

- **WHEN** Agent 请求 `/api/agent/preferences`、`/api/agent/backup` 或 `/api/agent/backup/import`
- **THEN** 请求返回 `404`，且不会读取或修改偏好和备份数据

### Requirement: 纯静态版与无 API 场景支持 URL 预填降级入口

前端工作台 SHALL 支持在初次加载完成且非阻塞弹窗态时读取 URL hash 中的 `#prefill=<base64url(JSON)>` 结构化载荷，按「新建岗位」或「为匹配岗位登记进展」自动打开并预填对应表单字段，读取失败时允许重试，表单接管后清理地址栏中的 `prefill` 参数以避免刷新重复触发。载荷无效或超出安全限制时 SHALL 安全忽略而不破坏看板渲染。

#### Scenario: 通过预填链接打开预填的登记进展弹窗

- **WHEN** 用户打开携带合法 `#prefill=`（指定 `mode: "log-step"`、唯一匹配岗位与环节日期时间）的静态或 Sites 看板链接
- **THEN** 工作台读取并清除 URL 中的 `prefill` 参数，自动弹出已预填环节、轮次、日期与可选时间的登记弹窗；用户点击确认后才保存至当前存储（IndexedDB 或 D1）

#### Scenario: 无唯一匹配岗位时回退至新建岗位

- **WHEN** `log-step` 载荷的 `jobId` 不存在或公司/职位匹配零条或多条岗位
- **THEN** 保留待填步骤并让用户明确选择目标。零匹配可新建岗位，用户确认后再继续登记，禁止静默写入。

#### Scenario: 恶意 URL 或非法载荷被忽略

- **WHEN** 载荷包含无效 JSON、超长字段、不合法日期/时间或非 HTTP(S) 招聘链接
- **THEN** 清理一次性 `prefill` hash 后忽略载荷，正常渲染看板且不提交数据

### Requirement: 多 Agent 邮件同步遵循三级降级与防注入安全边界

仓库 SHALL 提供面向多 Agent 的邮件自动化剧本（`docs/agent-mail-sync.md`），明确「自有邮箱事件触发（如 Dotmail）→ 定时轮询用户邮箱 → 静态版预填链接」三级降级路径、基于邮件 `Message-ID` 的确定性 ID 幂等规则、只填日期不补零点的精度规则，以及将邮件正文视为不可信数据的防提示词注入红线。

#### Scenario: 同一封招聘邮件重复触发不产生重复节点

- **WHEN** Agent 因转发重试或定时轮询重复读取同一封带 `Message-ID` 的面试邀约邮件
- **THEN** Agent 使用基于该 `Message-ID` 派生的稳定 `nodeId` 提交命令；若节点已存在则命中稳定 ID 校验或版本冲突而不重复追加节点
