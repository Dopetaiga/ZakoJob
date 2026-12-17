# 扎口Job · Agent 邮件自动化接入与多端直写

## Why

用户希望将「收到招聘邮件 → 手动打开看板填写」升级为「邮件触发 Agent 自动识别并更新看板」，同时通过私有 Sites 实现手机与电脑多端同步查看进度。当前私有 Sites API 强依赖浏览器登录态的 `oai-authenticated-user-id` 请求头，外部 Agent 无法在无 Cookie 场景下调用；纯静态版也缺少供 Agent 降级跳转的预填入口，且仓库尚无面向各类 Agent 的邮件触发/轮询操作剧本。

## What Changes

- **私有 Sites Agent 专用接入 API（直接写入时间线）**：在 `worker/routes.ts`、`worker/index.ts` 与 `worker/env.d.ts` 新增 `/api/agent/*` 路由（`/api/agent/health`、`GET /api/agent/jobs`、`GET /api/agent/jobs/:id`、`GET /api/agent/board` 兼容入口、`POST /api/agent/commands`），使用独立环境变量 `AGENT_API_TOKEN` 做 `Bearer` 鉴权（未配置时返回 `503`，缺失或错误 Token 返回 `401`），复用现有 `submitJobCommand` 直接写入岗位时间线并依赖 `expectedVersion` 与客户端确定性 ID 实现幂等去重与冲突保护。命令支持单条和顺序批量提交。
- **静态版 / 无 API 降级预填入口**：在前端工作台支持 `#prefill=` Base64URL JSON 载荷（及清理地址栏参数），当使用零后端静态 IndexedDB 版或无法直连站点 API 时，Agent 可生成一键确认链接，打开后自动弹出预填好资料或进展的表单供用户点保存入库。
- **多 Agent 邮件同步剧本与文档联动**：新增 `docs/agent-mail-sync.md`（覆盖「自有邮箱如 Dotmail 触发 → 无自有邮箱定时轮询 → 静态预填链接」三级降级策略、安全红线与 API 示例），并在 `AGENTS.md`、`docs/sites.md` 与 `README.md` 建立入口与提示。

## Capabilities

### New Capabilities

- `agent-mail-automation`: 定义私有 Sites Agent Bearer Token 接入接口边界、静态版 URL 预填降级协议，以及多 Agent 邮件触发与定时轮询同步剧本。

### Modified Capabilities

无（不修改 `src/domain/`、`src/data/contract.ts` 或 Drizzle/D1 表结构）。

## Impact

- 影响 `worker/`（`routes.ts`、`index.ts`、`env.d.ts`、测试入口）、`src/ui/`（预填解析、工作台与两个表单）、`docs/`（`agent-mail-sync.md`、`sites.md`）、`AGENTS.md`、`README.md` 及 `tests/sites/`、`tests/ui/` 对应测试。
- **不修改** `src/domain/`、`src/data/contract.ts`、`drizzle/` 数据库迁移与表结构。
