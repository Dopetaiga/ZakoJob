## MODIFIED Requirements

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
