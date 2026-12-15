# Design

## Context

本设计对应 `add-agent-guided-setup` 提案（动机见 [proposal.md](proposal.md)，规范见 [sites-release-automation/spec.md](specs/sites-release-automation/spec.md)）。
ZakoJob 已统一为公开单一主仓库，且已具备零部署静态版（`npm run build`）与私有 Codex Site 同步脚本（`npm run sites:sync`）。本次仅通过高可读性文档与入口引导，让仓库对所有主流 AI Agent 开箱即用，不改动任何运行时代码。

## Goals / Non-Goals

**Goals:**
- 编写清晰、无行话、可直接被任意 Agent 遵循的 `docs/agent-setup.md` 问答式部署与更新剧本。
- 在 `README.md` 首屏简介与主体区块提供「交给 AI Agent 部署或更新」的直达入口与两句可复制中文提示词（首次安装/部署 & 后续更新）。
- 在 `AGENTS.md` 顶部建立自动发现入口，确保用户只说「帮我部署/更新这个项目」时 Agent 也会自动读取 `docs/agent-setup.md`。
- 在 `docs/sites.md` 补充与 `docs/agent-setup.md` 的互链，保证文档内全部相对链接有效。

**Non-Goals:**
- 不在根目录新增多个平台专用文件（如 `CLAUDE.md`、`GEMINI.md`），统一通过标准 `AGENTS.md` + `README.md` + `docs/agent-setup.md` 保持仓库根目录整洁。
- 不修改 `src/`、`worker/`、`drizzle/`、`scripts/` 或测试业务代码。
- 实施阶段不调用 `gh repo edit`、`git commit` 或 `git push`（由主审验收通过后统一执行）。

## Decisions

### 1. `docs/agent-setup.md` 三步剧本结构
- **第 1 步 · 能力自查与极简问答**：Agent 先自检是否具备本机终端、静态 Sites 部署工具（如 ZCode Sites / Muse / Gemini / Antigravity / Vercel / Cloudflare Pages）或带 D1 绑定的私有 Sites 能力（如 Codex Sites）；用最多 2 个通俗问题向用户确认「本地运行还是发布成网址」及「若发布成网址，站点名称/可见范围与数据存储位置预期」。
- **第 2 步 · 三条清晰路径**：
  - **路径 A（默认主线 · 本地零部署）**：检查 Node 22.12+ → `npm ci` → `npm run dev`，给出本机访问地址并提醒固定使用同一浏览器与地址；更新时 `git pull && npm ci && npm run dev`。
  - **路径 B（任意 Agent 静态 Sites 部署）**：明确指示跑 `npm run build` 发布 `dist/`（**严禁误跑 `npm run build:sites` 或强行配置 D1 / `OWNER_USER_ID`**），告知数据保存在各设备浏览器 IndexedDB、跨设备通过设置内 JSON 备份迁移；更新时保持**同一站点域名**重新构建覆盖 `dist/` 即可保留原浏览器数据。
  - **路径 C（支持 D1 + 站主鉴权的私有 Sites，如 Codex Sites）**：首次部署按 [docs/sites.md](sites.md) 建私有站与独立部署副本并完成一次性站主绑定；后续更新先跑 `npm run sites:sync -- --dry-run --json` 判定 `backupRequired`（`false` 免手工导出备份，`true` 先请用户导出 JSON 备份），推送时在 Windows 传 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=` 防弹凭据框。
- **第 3 步 · 安全红线与交付清单**：严禁将 `project_id`、token、备份内容写入仓库或聊天日志；交付时只向用户清晰说明三件事（访问地址、数据保存位置、下次一句话如何更新）。

### 2. `README.md` 与 `AGENTS.md` 面向大众的首屏与入口升级
- `README.md` 抬头两段简明点出「默认在浏览器本地保存，无需注册」及「直接把仓库发给 Codex、Muse、Gemini、Antigravity、ZCode 等 AI Agent，问答 1~2 步即可本地启动、部署到 Sites 或更新」。
- 截图下方快捷链接首位放 `[交给 Agent 部署](#交给-ai-agent-部署或更新)`；将原 `<details>用 Codex 或 T3 Code 安装</details>` 升级为独立小节 `## 交给 AI Agent 部署或更新`，给出可直接复制的两段中文指令（首次部署 / 后续更新），同时保留手动命令行 `## 本地运行` 供开发者使用。
- `AGENTS.md` 第一条即写明：当用户请求安装、部署或更新 ZakoJob 时，先读 `docs/agent-setup.md` 按问答流程执行。

## Risks / Trade-offs

- **[Risk] 文档内相对路径链接拼写错误导致 GitHub 404** → **Mitigation**：实施后核查 `README.md`、`AGENTS.md`、`docs/agent-setup.md`、`docs/sites.md` 全部内部相对链接指向的真实文件与锚点均存在。
