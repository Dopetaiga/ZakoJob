# 部署私有 ZakoJob

如果你在电脑上整理投递记录，出门面试时想用手机查时间，可以把 ZakoJob 部署到自己的 Codex Site（或支持 D1 与站主身份注入的私有 Sites 平台）。两端使用同一个站点地址和站主账号。岗位和布局保存在站点的 D1 数据库里。

- 只在一台设备上使用时，按 [README 本地运行](../README.md#本地运行) 启动本地版即可。
- 如果你想让 **Codex、Muse、Gemini、Antigravity、ZCode** 等 AI Agent 问答式引导安装与更新，或只需纯前端静态 Sites 托管（无需 D1），请看[多 Agent 问答式部署与更新剧本](agent-setup.md)（本指南对应其中的私有 D1 站点路径）。

## 首次部署

准备一个支持 Sites 发布的 Codex 环境，以及已完成 `npm ci` 的项目副本。为站点单独保留这个部署副本，后续更新会继续用到它。

### 1. 创建站点

用 Sites 的 `create_site` 创建仅站主可访问的站点。将返回的项目 ID 填入部署副本的 [托管配置](../.openai/hosting.json)，保留 D1 绑定名 `DB`。

```json
{
  "project_id": "<本站点的项目 ID>",
  "d1": "DB",
  "r2": null
}
```

每个站点使用独立的数据库。项目 ID、站点源码仓库地址和站主配置只留在部署环境中。临时 Git 凭据通过标准输入交给 Sites 工具，避免写入命令行或文件。

### 2. 构建并发布

在部署副本的项目根目录运行以下命令。

```sh
npm run build:sites
```

构建结果包括前端资源 `dist/client/` 和 Worker 入口 `dist/server/index.js`。普通静态构建也会重写 `dist/`，打包前请确认这两个路径都存在。

用 Sites 的 `site-workflow` 将源码推送到该站点的专属仓库并打包。在 Windows 环境中自动推送时，传入 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`（临时 Git 凭据经标准输入传递），避免弹出 Git Credential Manager 凭据框。保留 [drizzle](../drizzle/) 目录，平台会按迁移记录创建或更新数据表。将工具返回的 `project_id`、`commit_sha` 和同一次构建的 `archive` 交给 `save_version_and_deploy_private`，等发布成功后再配置站主。

### 3. 绑定站主账号

1. 用站主账号登录新站，在该站点打开 `/api/session`。返回格式为 `{"userId":"…"}`。
2. 在 Sites 的部署环境中用 `update_environment_variables` 设置 `OWNER_USER_ID`，值取上一步的 `userId`。同一个账号在不同站点的 ID 可能不同。
3. 用 `deploy_private_site_version` 重新部署刚保存的版本，让环境变量生效。
4. 登录后打开 `/api/board/jobs`。新站返回 `{"jobs":[]}` 即可开始使用。

如需外部邮件 Agent 直接读取和登记岗位，可在 Sites 部署环境另行设置 `AGENT_API_TOKEN`，随后重新部署使配置生效。使用高熵随机值，并仅保存在部署平台的环境变量管理器与受信任的 Agent Secret 存储中；不要写入 `.env`、源码、仓库 Issue、邮件或 URL。接口只开放岗位读取与标准岗位命令，不提供偏好或备份访问。详见[多 Agent 邮件同步剧本](agent-mail-sync.md)。

如果要从本地版迁入数据，先[导入备份](../README.md#备份与迁移)，再添加新岗位。可以在电脑上给一个岗位加星，然后在手机上刷新同一站点，确认星标出现。

## 更新已有站点

在主仓库根目录使用发布准备脚本同步白名单源码并核验构建产物。脚本会严格保留目标部署副本内的 `.openai/hosting.json`（原有的 `project_id`、D1 绑定与 `r2` 配置）、`.git/` 与 `node_modules/`，并清理白名单目录中已删除的旧源码文件。

### 1. 预检与同步部署副本

```sh
# 只读预检：检查待同步文件与是否需要手工导出备份（不改盘、不构建）
npm run sites:sync -- --dry-run --json

# 同步到指定部署副本并执行构建校验（默认目标为 .sites-local/zako-job-release 或 $SITES_DEPLOY_DIR）
npm run sites:sync -- --target <你的部署副本路径>
```

- 首次建站尚未填入 `project_id` 时可追加 `--init`；跳过构建仅同步时可追加 `--skip-build`。
- 在 Windows PowerShell 5.1 中传递 `--target` 等脚本参数时，`--` 会被 PowerShell 截断，请改用 `npm run sites:sync '--' --target <你的部署副本路径>` 或直接运行 `node scripts/prepare-sites-release.mjs --target <你的部署副本路径>`。

### 2. 按变更级别决定是否备份

脚本会自动对比 `drizzle/`、`worker/`、`src/data/contract.ts`、`src/data/backup.ts`（及 `src/data/backup/`）与 `src/domain/`，忽略纯 `CRLF` / `LF` 换行差异并输出 `schemaChanged` 与 `backupRequired`：

- **无存储结构变更更新（`backupRequired: false`）**：仅涉及前端界面、样式或静态资源调整，不涉及数据迁移或存储契约改动时，**可跳过手工登录导出 JSON 备份**。同步并发布后，打开站点只读核验原有岗位记录、日程与界面版本号即可。
- **含迁移或数据结构变更更新（`backupRequired: true`）**：命中上述任一存储或迁移敏感路径的新增、修改或删除时，**发布前仍须先登录线上站点导出 JSON 备份**，再推送并部署新版本。

### 3. 推送与发布

同步完成后（脚本已校验 `dist/client/index.html` 与 `dist/server/index.js`），按[构建并发布](#2-构建并发布)推送站点专属仓库并部署。自动化推送时请继续设置 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`（临时凭据通过标准输入提供），防止 Windows 弹出系统凭据窗口。站主没有变更时，无需重复绑定 `OWNER_USER_ID`。

## 无法读取岗位时

站点通过平台注入的身份判断访问者是否为站主。以下状态码对应岗位接口返回的错误。

| 状态码 | 检查项 |
| --- | --- |
| 401 | 当前请求缺少登录身份。先登录私有站点，再打开 `/api/session`。 |
| 403 | 核对当前账号在本站的 `userId` 与 `OWNER_USER_ID` 是否一致。写入请求还需来自本站。 |
| 503 | 检查部署环境是否已设置 `OWNER_USER_ID`，以及修改后是否重新部署。 |

Agent API 另有独立配置错误：`503 AGENT_API_NOT_CONFIGURED` 表示缺少 `AGENT_API_TOKEN`；`401 AGENT_UNAUTHORIZED` 表示 Bearer Token 缺失或不匹配。设置或轮换 Token 后都需要重新部署。
