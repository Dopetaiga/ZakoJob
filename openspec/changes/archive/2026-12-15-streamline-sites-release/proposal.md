# Proposal

## Why

当前私有 Codex Site 每次发版都需要手工把主仓库构建源码同步到独立部署副本、小心避开 `.openai/hosting.json`，并且在纯前端改动（`drizzle/`、`worker/` 与存储契约零变更）时仍按文档要求先人工登录导出 JSON 备份；此外 Windows 上推送站点专属仓库容易触发系统 Git 凭据管理器弹窗。本变更将私有站点更新流程自动化、标准化并面向所有开源使用者清晰文档化。

## What Changes

- **新增私有站点发布准备脚本**：在 `scripts/prepare-sites-release.mjs` 实现一键同步与校验脚本，并在 `package.json` 暴露 `"sites:sync": "node scripts/prepare-sites-release.mjs"`：
  - 将主仓库构建所需源码与资源按明确白名单同步至指定部署副本目录（通过 `--target <dir>` 指定，默认 `.sites-local/zako-job-release`）；
  - 硬保护部署副本内的 `.openai/hosting.json` 绝不被覆盖或删除，且默认校验其中已配置 `project_id` 与 `d1: "DB"`（首次初始化可通过 `--init` 允许空配置）；
  - 自动比对存储与迁移敏感路径（`drizzle/`、`worker/`、`src/data/contract.ts`、`src/data/backup/`、`src/domain/`）相对目标副本的差异，输出结构化结果（`schemaChanged`、`backupRequired`、`changedFiles`、`buildVerified`），支持 `--dry-run`、`--skip-build` 与 `--json`；
  - 默认在目标副本执行 `npm run build:sites` 并核验 `dist/client/` 与 `dist/server/index.js` 均已生成。
- **更新部署文档与分级备份规则**：修订 `docs/sites.md`，明确区分「无存储结构变更更新（`backupRequired === false` 时可跳过手工登录导出备份，发布后通过只读核验 D1 记录与版本号即可）」与「含存储迁移/数据结构变更更新（仍须先导出 JSON 备份）」；补充一键 `npm run sites:sync` 用法，以及非交互推送参数（`GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`）避免 Windows 弹出凭据输入框。
- **补充自动化单元测试**：在 `tests/sites/prepare-sites-release.test.ts` 验证白名单同步、`.openai/hosting.json` 保护、`schemaChanged` / `backupRequired` 精准判定、`--dry-run` 不写盘与产物校验。

## Capabilities

### New Capabilities

- `sites-release-automation`: 规范私有 Codex Site 更新时的部署副本白名单同步、托管配置保护、存储结构变更检测（分级备份判定）以及构建产物核验行为。

### Modified Capabilities

（无）

## Impact

- 影响文件：`scripts/prepare-sites-release.mjs`（新增）、`package.json`（新增 `sites:sync` 脚本）、`docs/sites.md`、`tests/sites/prepare-sites-release.test.ts`（新增）。
- **明确不在范围内**：不修改 `src/domain/`、`src/data/`、`src/ui/`、IndexedDB 或 Cloudflare Worker / D1 运行时业务代码；不向仓库写入任何个人 `project_id`、站点域名或凭据；不触碰线上站点或修改 `.sites-local/zako-job-release/` 的真实线上状态。
