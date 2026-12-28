## MODIFIED Requirements

### Requirement: 面向大众的多 Agent 问答式部署与更新剧本

Agent SHALL 先自查能力，需求明确时零提问，必要时最多两问。默认静态 IndexedDB，复用已有地址和配置，支持私有 Sites，交付地址、存储位置与更新指令。独立 setup.html 提供复制指令、步骤、验收与存储说明。README.md 和 AGENTS.md 指向 docs/agent-setup.md，禁止将个人配置或凭据写入仓库。

#### Scenario: 固定来源安装和更新
- **WHEN** 两种不同环境依据同一入口首次安装、录入虚构岗位并升级
- **THEN** 本地 dev 和 preview 均使用 http://localhost:5173，占用即报错。同源刷新和更新可读回，独立浏览器数据隔离。仅浏览环境说明缺失能力。


#### Scenario: 任意支持静态 Sites 的 Agent 承接用户首次部署与后续更新
- **WHEN** 用户将仓库地址发给 Muse、Gemini、Antigravity 或 ZCode 等具备静态站点部署能力的 Agent 并要求部署或更新
- **THEN** Agent 经 `AGENTS.md` / `README.md` 读到 `docs/agent-setup.md`，以不超过 2 个通俗问题确认运行方式与数据存放预期，使用 `npm run build` 构建 `dist/`（不误走 `build:sites` 或要求配置 D1），并在后续更新时覆盖同一域名静态产物以保留浏览器本地 IndexedDB 数据

#### Scenario: 支持 D1 私有站点的 Agent 承接首次部署与分级更新
- **WHEN** 用户在支持 D1 与站主身份注入的平台（如 Codex Sites）要求 Agent 首次部署或更新私有看板
- **THEN** Agent 按 `docs/agent-setup.md` 与 `docs/sites.md` 引导最小化站主登录绑定，并在后续更新时通过 `npm run sites:sync -- --dry-run --json` 判断 `backupRequired`，纯前端更新免手工导出备份且不暴露任何 `project_id` 或临时凭据
