# Design

## Context

本设计对应 `streamline-sites-release` 提案（动机与范围见 [proposal.md](proposal.md)，规范见 [sites-release-automation/spec.md](specs/sites-release-automation/spec.md)）。
主仓库现已直接与公开 GitHub 仓库 `Dopetaiga/ZakoJob` 统一为单一事实源，本地私有站点部署副本位于 `.sites-local/zako-job-release`（已被 `.gitignore` 忽略）。本变更提供通用、零硬编码密钥的发布准备脚本并更新公开文档 `docs/sites.md`，让所有自建私有 Codex Site 的用户都能复现一致的发布体验。

## Goals / Non-Goals

**Goals:**
- 新增纯 Node ESM（零新增第三方依赖）脚本 `scripts/prepare-sites-release.mjs` 与 `npm run sites:sync`。
- 严格白名单同步构建/运行所需文件，镜像清理白名单目录内已删除的旧源码文件，绝不覆盖目标副本的 `.openai/hosting.json`、`.git/`、`node_modules/`。
- 在写入前基于文件内容精确比对存储敏感路径，给出可机读（`--json`）且人类易读的分级备份判定（`schemaChanged` / `backupRequired`）。
- 同步后执行目标副本的 `npm run build:sites`（支持 `--skip-build` 便于快速预演与单测），校验 `dist/client/index.html` 与 `dist/server/index.js`。
- 更新 `docs/sites.md`，清晰说明分级备份规则、一键同步命令与防 Windows Git Credential Manager 弹窗的非交互推送参数。

**Non-Goals:**
- 脚本本身不直接调用云端 Codex Sites API 或执行 `git push`（避免绑定特定托管 CLI 或触碰临时凭据；推送仍由发布环境/Codex Sites 工具执行）。
- 不修改运行时前端、Worker、D1 或领域代码。
- 不修改或提交真实的 `.sites-local/zako-job-release/` 内容。

## Decisions

### 1. 导出可测试核心函数 + CLI 入口（`scripts/prepare-sites-release.mjs`）
- **决策**：采用与 `scripts/build-sites.mjs` 一致的纯 Node ESM（`node:fs/promises`、`node:path`、`node:child_process`），导出 `prepareSitesRelease(options)` 纯异步函数供 `tests/sites/prepare-sites-release.test.ts` 直接调用测试，同时通过 `process.argv[1]` 判断作为 CLI 运行。
- **CLI 参数**：
  - `--target <path>`：目标部署副本目录（默认 `.sites-local/zako-job-release`，也支持环境变量 `SITES_DEPLOY_DIR`）
  - `--init`：允许目标副本尚未存在或 `.openai/hosting.json` 尚未填入 `project_id`（首次建站场景）；未传 `--init` 时若目标 `.openai/hosting.json` 缺失或缺少非空字符串 `project_id` 则拒绝并报错退出
  - `--dry-run`：仅计算变更与 `schemaChanged` / `backupRequired`，不写盘、不构建
  - `--skip-build`：仅同步与比对，跳过 `npm run build:sites`
  - `--json`：输出纯 JSON 摘要便于自动化/agent 消费

### 2. 白名单同步清单与镜像删除规则
- **同步白名单**：
  - 目录（递归镜像同步：复制新增/变更文件，并清理目标同目录下在源目录中已不存在的孤立文件）：`src`、`public`、`drizzle`、`worker`、`scripts`、`docs/design`（仅运行/构建需要 `docs/design/tokens.css` 与字体样式；或精准同步 `docs/design/tokens.css` 以保持部署包最精简——确认 `src/` 仅 import `docs/design/tokens.css`，同步 `docs/design/tokens.css` 单文件最干净！）
  - 根文件：`index.html`、`demo.html`、`schedule-demo.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`drizzle.config.ts`、`LICENSE`、`.gitignore`
- **绝对保护路径（永不覆盖/删除）**：`.openai/`（尤其是 `.openai/hosting.json`）、`.git/`、`node_modules/`、`dist/`（构建时由 `build:sites` 刷新）。
- **验证引用**：实施前核对 `src/`、`worker/`、`vite.config.ts` 是否引用白名单外文件，确保在独立部署副本中 `npm run build:sites` 100% 通过。

### 3. 存储敏感路径与分级备份判定
- **敏感路径列表**：`drizzle/`、`worker/`、`src/data/contract.ts`、`src/data/backup/`、`src/domain/`。
- **判定逻辑**：同步前按字节（忽略 `\r\n` vs `\n` 换行符差异，避免 Windows/Unix 行尾误报！）逐一对比源与目标文件：
  - 任何敏感路径下存在新增、修改或待删除文件 → `schemaChanged = true`，`backupRequired = true`，并在 `schemaChangedFiles` 列出相对路径；
  - 否则 → `schemaChanged = false`，`backupRequired = false`。
- **理由**：忽略纯 CRLF/LF 差异可避免在 Windows 上明明没改 `drizzle/` 却误判需要备份。

### 4. `docs/sites.md` 公开文档升级
- **更新「更新已有站点」章节**：
  - 区分 **纯前端 / 无存储结构变更更新**（`npm run sites:sync` 输出 `backupRequired: false` 时，无需先登录导出备份，发布后刷新核对即可）与 **含存储迁移/数据结构变更更新**（`backupRequired: true` 时先导出 JSON 备份再发布）。
  - 给出一条命令：`npm run sites:sync -- --target <你的部署副本路径>`（及 `--dry-run` 预检）。
  - 补充 Windows 非交互 Git 推送提示：在自动化推送站点专属 Git 仓库时传入 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`（临时凭据经标准输入传递），避免系统弹出 Git Credential Manager 凭据框。

## Risks / Trade-offs

- **[Risk] 白名单漏掉某个构建依赖文件导致部署副本 `build:sites` 失败** → **Mitigation**：单测中验证白名单覆盖 `vite.config.ts` 与 `worker/` 全部引用路径，并在 `prepareSitesRelease` 构建校验中检查 `dist/client/index.html` 与 `dist/server/index.js` 均存在。
- **[Risk] 目标部署副本首次同步后尚未安装 `node_modules`** → **Mitigation**：脚本执行构建前检测目标副本是否存在 `node_modules`，若缺失给出清晰的 `请在目标部署副本先运行 npm ci` 错误提示并以非零码退出（不擅自联网装包）。
