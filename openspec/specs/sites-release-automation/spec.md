# sites-release-automation Specification

## Purpose

为私有 Codex Site 维护者提供可重复、无手工挑文件的发布准备脚本与分级备份规则，在严格保护站点托管配置和线上数据的前提下，消除纯前端更新的重复人工操作与 Windows 凭据弹窗干扰。

## Requirements

### Requirement: 部署副本白名单同步与托管配置硬保护
系统 SHALL 提供私有站点发布准备工具（`npm run sites:sync`），仅将构建与运行所需的主仓库源码和资源同步至目标部署副本目录，同时同步清理目标副本中不再存在于白名单源目录的陈旧源码文件。同步过程 SHALL 严格保留目标副本的 `.openai/hosting.json`、`.git/` 与 `node_modules/`，绝不覆盖或删除既有 `project_id`、`d1`、`r2` 配置。

#### Scenario: 同步最新源码时保留目标副本的 hosting.json 与无关目录
- **WHEN** 维护者对已有部署副本执行发布准备同步，且主仓库新增、修改或删除了前端源码文件
- **THEN** 目标部署副本中的对应源码与主仓库保持一致，且目标副本原有的 `.openai/hosting.json` 内容与 `.git/` 完整保留未被覆盖

#### Scenario: dry-run 模式只输出变更与备份判定而不修改目标目录
- **WHEN** 维护者传入 `--dry-run` 执行发布准备工具
- **THEN** 工具报告待同步变更列表及是否涉及存储结构变更，目标部署副本磁盘文件保持零改动

### Requirement: 基于存储敏感路径的分级备份判定
发布准备工具 SHALL 对比目标部署副本与主仓库在存储与迁移敏感路径（`drizzle/`、`worker/`、`src/data/contract.ts`、`src/data/backup/`、`src/domain/`）上的文件内容差异，明确输出 `schemaChanged` 与 `backupRequired` 判定结果。当且仅当上述敏感路径存在新增、修改或删除时，标记 `backupRequired: true`；纯前端/样式/文案更新标记 `backupRequired: false`。

#### Scenario: 纯前端改动判定免手工备份，迁移或 Worker 改动强制提示备份
- **WHEN** 仅修改 `src/ui/` 或 `docs/design/tokens.css` 后运行发布准备工具
- **THEN** 工具报告 `schemaChanged: false` 与 `backupRequired: false`
- **WHEN** 修改 `drizzle/` 迁移文件或 `worker/` 存储逻辑后运行发布准备工具
- **THEN** 工具报告 `schemaChanged: true`、`backupRequired: true` 并列出具体命中的敏感文件

### Requirement: Sites 构建产物核验与非交互发布指引
未指定 `--skip-build` 与 `--dry-run` 时，发布准备工具 SHALL 在目标部署副本执行 `npm run build:sites` 并核验 `dist/client/` 与 `dist/server/index.js` 均存在且非空，缺失任一产物时以非零退出码失败。部署文档 `docs/sites.md` SHALL 清晰记录分级备份规则、`npm run sites:sync` 用法及禁用交互式 Git 凭据弹窗的参数（`GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`）。

#### Scenario: 正常构建通过产物校验，缺失产物或缺失 project_id 时明确失败
- **WHEN** 部署副本的 `.openai/hosting.json` 缺少 `project_id` 且未传 `--init` 时运行发布准备工具
- **THEN** 工具以非零状态码退出并给出明确错误说明，不覆盖托管配置

### Requirement: 面向大众的多 Agent 问答式部署与更新剧本
仓库 SHALL 在 `docs/agent-setup.md` 提供面向各类 AI Agent（Codex、Muse、Gemini、Antigravity、ZCode 等）的标准问答式部署与更新剧本，并在 `README.md` 首屏简介与 `AGENTS.md` 入口处提供清晰发现路径。剧本 SHALL 以零部署静态版（IndexedDB）为主线，按环境能力分流本机运行、任意平台静态 Sites（`npm run build` 发布 `dist/`）与支持 D1 站主鉴权的私有 Sites（`npm run sites:sync` 与 `docs/sites.md`），且明确要求不将用户个人配置或凭据写入仓库。

#### Scenario: 任意支持静态 Sites 的 Agent 承接用户首次部署与后续更新
- **WHEN** 用户将仓库地址发给 Muse、Gemini、Antigravity 或 ZCode 等具备静态站点部署能力的 Agent 并要求部署或更新
- **THEN** Agent 经 `AGENTS.md` / `README.md` 读到 `docs/agent-setup.md`，以不超过 2 个通俗问题确认运行方式与数据存放预期，使用 `npm run build` 构建 `dist/`（不误走 `build:sites` 或要求配置 D1），并在后续更新时覆盖同一域名静态产物以保留浏览器本地 IndexedDB 数据

#### Scenario: 支持 D1 私有站点的 Agent 承接首次部署与分级更新
- **WHEN** 用户在支持 D1 与站主身份注入的平台（如 Codex Sites）要求 Agent 首次部署或更新私有看板
- **THEN** Agent 按 `docs/agent-setup.md` 与 `docs/sites.md` 引导最小化站主登录绑定，并在后续更新时通过 `npm run sites:sync -- --dry-run --json` 判断 `backupRequired`，纯前端更新免手工导出备份且不暴露任何 `project_id` 或临时凭据
