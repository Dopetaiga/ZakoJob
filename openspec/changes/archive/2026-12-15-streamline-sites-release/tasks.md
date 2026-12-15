# Tasks

## 1. 私有站点发布准备脚本与包命令

- [x] 1.1 核对 `src/`、`worker/`、`vite.config.ts`、`scripts/build-sites.mjs` 的构建输入路径，新增 `scripts/prepare-sites-release.mjs`（导出 `prepareSitesRelease` 与 CLI 入口）并在 `package.json` 添加 `"sites:sync": "node scripts/prepare-sites-release.mjs"`：实现白名单同步与孤立源码清理、`.openai/hosting.json` 硬保护与默认 `project_id` 校验（`--init` 可跳过）、忽略 CRLF 差异的存储敏感路径比对（输出 `schemaChanged` / `backupRequired` / `schemaChangedFiles` / `changedFiles`）、`--dry-run` / `--skip-build` / `--json` 参数，以及执行 `npm run build:sites` 后校验 `dist/client/index.html` 与 `dist/server/index.js`。

## 2. 自动化测试与部署文档更新

- [x] 2.1 新增 `tests/sites/prepare-sites-release.test.ts`，在临时目录覆盖：纯前端变更返回 `schemaChanged: false` / `backupRequired: false`、敏感路径（`drizzle/`、`worker/`、`src/data/contract.ts`）变更返回 `backupRequired: true`、忽略纯 CRLF 差异、目标 `.openai/hosting.json` 完整保留、缺失 `project_id` 时未带 `--init` 报错拒绝、`--dry-run` 不修改磁盘、以及白名单目录中删除的旧文件会被清理；运行 `npx tsx --test tests/sites/prepare-sites-release.test.ts` 验证通过。
- [x] 2.2 更新 `docs/sites.md`：记录 `npm run sites:sync` 一键准备用法、明确区分「无存储结构变更更新（免手工备份）」与「含迁移/数据结构变更更新（须先导出 JSON 备份）」的分级规则，以及推送站点专属仓库时使用 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=` 避免 Windows 弹出凭据框的注意事项。

## 3. 全量回归验证

- [x] 3.1 确认未改动 `src/domain/`、`src/data/`、`src/ui/`、IndexedDB 或 Worker / D1 运行时业务代码，且未修改真实的 `.sites-local/zako-job-release/`；顺序运行 `npm run typecheck`、`npm test`、`npm run sites:sync -- --dry-run --json`（验证真实部署副本只读预检正常且不改盘）与 `openspec validate --all --strict`，确认全部通过。

## Workflow follow-up

- 实施完成后交由主审会话审查与复测，确认通过后同步 `sites-release-automation` 主规范、归档并直接推送至 `origin/main`。
