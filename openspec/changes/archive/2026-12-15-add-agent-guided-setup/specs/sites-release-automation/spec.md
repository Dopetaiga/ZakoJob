# Spec Delta

## ADDED Requirements

### Requirement: 面向大众的多 Agent 问答式部署与更新剧本
仓库 SHALL 在 `docs/agent-setup.md` 提供面向各类 AI Agent（Codex、Muse、Gemini、Antigravity、ZCode 等）的标准问答式部署与更新剧本，并在 `README.md` 首屏简介与 `AGENTS.md` 入口处提供清晰发现路径。剧本 SHALL 以零部署静态版（IndexedDB）为主线，按环境能力分流本机运行、任意平台静态 Sites（`npm run build` 发布 `dist/`）与支持 D1 站主鉴权的私有 Sites（`npm run sites:sync` 与 `docs/sites.md`），且明确要求不将用户个人配置或凭据写入仓库。

#### Scenario: 任意支持静态 Sites 的 Agent 承接用户首次部署与后续更新
- **WHEN** 用户将仓库地址发给 Muse、Gemini、Antigravity 或 ZCode 等具备静态站点部署能力的 Agent 并要求部署或更新
- **THEN** Agent 经 `AGENTS.md` / `README.md` 读到 `docs/agent-setup.md`，以不超过 2 个通俗问题确认运行方式与数据存放预期，使用 `npm run build` 构建 `dist/`（不误走 `build:sites` 或要求配置 D1），并在后续更新时覆盖同一域名静态产物以保留浏览器本地 IndexedDB 数据

#### Scenario: 支持 D1 私有站点的 Agent 承接首次部署与分级更新
- **WHEN** 用户在支持 D1 与站主身份注入的平台（如 Codex Sites）要求 Agent 首次部署或更新私有看板
- **THEN** Agent 按 `docs/agent-setup.md` 与 `docs/sites.md` 引导最小化站主登录绑定，并在后续更新时通过 `npm run sites:sync -- --dry-run --json` 判断 `backupRequired`，纯前端更新免手工导出备份且不暴露任何 `project_id` 或临时凭据
