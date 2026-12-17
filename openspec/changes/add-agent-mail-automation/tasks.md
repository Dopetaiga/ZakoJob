# 实施任务清单

## 1. 私有 Sites Agent 接入 API

- [x] 1.1 在 `worker/env.d.ts`、`worker/index.ts` 与 `worker/routes.ts` 增加 `AGENT_API_TOKEN` 环境变量传递与恒定时间 `Bearer` 鉴权守卫，实现 `/api/agent/health`、`GET /api/agent/jobs`、`GET /api/agent/jobs/:id`、`GET /api/agent/board` 与 `POST /api/agent/commands`，确保未配置 Token 返回 `503`、缺失/错误 Token 返回 `401`，且不暴露偏好与备份接口。
- [x] 1.2 在 `tests/sites/` 新增 Miniflare Worker/D1 集成测试，验证 `/api/agent/*` 无 Cookie 携带有效 Bearer Token 可查询岗位与直接写入时间线，未配置 Token、错误 Token、版本冲突与重复 `nodeId` 均符合规范，且原有 `/api/board/*` 守卫不受影响。

## 2. 静态版与无 API 降级 URL 预填入口

- [x] 2.1 新增纯解析与校验辅助 `src/ui/prefill.ts`，并在两个表单与 `src/ui/workspace/app.ts` 接入 `#prefill=` 读取、岗位匹配、弹窗预填及 `history.replaceState` 清理逻辑（保持 URL 仅限 HTTP(S)、日期精度不补零点）。
- [x] 2.2 在 `tests/ui/` 补充单元与工作台测试，验证 `#prefill=` 解析、恶意 URL/非法载荷拦截、新建岗位预填、匹配已有岗位登记进展预填、无唯一匹配回退及地址栏清理。

## 3. 多 Agent 邮件自动化剧本与文档联动

- [x] 3.1 新增 `docs/agent-mail-sync.md`，说明三级降级路径、`GET/POST /api/agent/*` 调用约定、基于 `Message-ID` 的幂等 ID 生成与防邮件提示词注入安全边界。
- [x] 3.2 更新 `docs/sites.md`（补充 `AGENT_API_TOKEN` 配置说明与保密要求）、`AGENTS.md`（挂载邮件自动化触发指引）及 `README.md` 对应说明。

## 4. 全量回归验证

- [x] 4.1 运行 `npm run typecheck`、`npm test` 及 `openspec validate --all --strict`，确认全部通过且无新回归。

## Workflow follow-up

- 由主审会话完成最终验收审查、归档变更并统一推送；本 worktree 不推送远程仓库。
