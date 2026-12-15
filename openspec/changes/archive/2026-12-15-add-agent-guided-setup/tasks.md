# Tasks

## 1. 新增多 Agent 问答式部署与更新剧本

- [x] 1.1 新增 `docs/agent-setup.md`，完整覆盖：Agent 环境自查与最多 2 问极简交互、路径 A（本机零部署）、路径 B（Muse / Gemini / Antigravity / ZCode Sites 等任意静态 Sites 路径，强调使用 `npm run build` 发布 `dist/` 与同域名覆盖更新保数据）、路径 C（Codex Sites 等带 D1 私有站点路径，联动 `docs/sites.md` 与 `npm run sites:sync` 分级备份与防 Windows GCM 弹窗），以及安全红线与 3 项交付清单；核查文中所有相对链接有效。

## 2. 升级 README、AGENTS 与部署文档入口

- [x] 2.1 更新 `README.md` 首屏简介、快捷链接与「交给 AI Agent 部署或更新」小节（提供可直接复制的「首次安装/部署」与「拉取更新」中文提示词，保留手动命令行本地运行说明，并确保与 `docs/agent-setup.md`、`docs/sites.md` 互链正确）。
- [x] 2.2 更新 `AGENTS.md`（顶部新增用户请求安装/部署/更新时优先读取 `docs/agent-setup.md` 的触发规则）与 `docs/sites.md`（补充与 `docs/agent-setup.md` 的互链），保持项目根目录清爽不新增多余引导文件。

## 3. 链接核查与回归验证

- [x] 3.1 确认未改动 `src/`、`worker/`、`drizzle/`、`scripts/` 与 `.sites-local/zako-job-release/`，核查 `README.md`、`AGENTS.md`、`docs/agent-setup.md`、`docs/sites.md` 全部本地相对链接目标真实存在，并运行 `npm run typecheck` 与 `openspec validate --all --strict` 确认全部通过。

## Workflow follow-up

- 实施完成后交由主审审查，确认通过后同步 `sites-release-automation` 主规范、归档、推送至 `origin/main`，并同步更新 GitHub 仓库 About 简介与 topics。
