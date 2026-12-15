# Proposal

## Why

当前 ZakoJob 已具备零部署静态版（IndexedDB）与私有 Codex Site 自动化准备脚本，但普通大众用户若使用 Muse、Gemini、Antigravity、ZCode、Codex 或其他带站点部署能力的 AI Agent，将仓库交给 Agent 后仍缺少一份统一的「问答式部署与更新剧本」，且 README 首屏简介与 AGENTS 入口未显式引导各类 Agent 自动承接首次部署和后续升级。

## What Changes

- **新增多 Agent 问答式部署与更新剧本（`docs/agent-setup.md`）**：
  - 保持**零部署静态版为主线**，同时清晰覆盖三类路径：路径 A（本机零部署 `npm run dev`）、路径 B（任意支持静态站点部署的 Agent / 平台，如 Muse、Gemini、Antigravity、ZCode Sites、Vercel、Cloudflare Pages 等，明确要求使用 `npm run build` 打包 `dist/` 并在同一域名覆盖更新以保留浏览器 IndexedDB 数据）、路径 C（支持 D1 + 站主身份的私有 Sites，如 Codex Sites，复用 `docs/sites.md` 与 `npm run sites:sync` 分级备份流程）。
  - 规定 Agent 接到请求后的极简 1~2 问交互、能力自查、安全红线（不泄露个人 `project_id`/token/凭据，Windows 推送传 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`）及面向普通用户的简洁交付清单。
- **升级 `README.md` 首屏简介与「交给 AI Agent 部署或更新」入口**：
  - 在首屏简介直接点明零部署主线并支持把仓库发给 Codex、Muse、Gemini、Antigravity、ZCode 等各类 Agent 问答式安装、部署与更新；
  - 将快捷链接与提示词区块升级为直接可复制的「首次安装/部署」与「拉取更新」两条中文指令。
- **联动 `AGENTS.md` 与 `docs/sites.md`**：
  - 在 `AGENTS.md` 顶部增加指向 `docs/agent-setup.md` 的触发指引，使读取仓库的各类 Agent 自动进入问答部署/更新流程；
  - 在 `docs/sites.md` 增加与 `docs/agent-setup.md` 的互链，确保文档体系一致且无死链。
- **仓库外链与门面同步（主审收尾阶段）**：验收推送后同步更新 GitHub 仓库 About 简介与 topics（`ai-agent`、`indexeddb`）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `sites-release-automation`: 扩展多 Agent 问答式部署与更新剧本约束，明确零部署静态主线、任意 Agent 静态 Sites 路径与私有 D1 Sites 路径的分流与安全红线。

## Impact

- 影响文件：`docs/agent-setup.md`（新增）、`README.md`、`AGENTS.md`、`docs/sites.md`。
- **明确不在范围内**：不修改 `src/`、`worker/`、`drizzle/`、`scripts/` 业务或构建代码（保持零代码侵入）；不触碰 `.sites-local/zako-job-release/` 与线上站点；不在仓库中写入任何个人 `project_id`、域名或凭据。
