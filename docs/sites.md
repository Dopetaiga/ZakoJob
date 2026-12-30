# 部署私有 ZakoJob

如果你在电脑上整理投递记录，出门面试时想用手机查时间，可以把 ZakoJob 部署到自己的 Codex Site（或支持 D1 与站主身份注入的私有 Sites 平台）。两端使用同一个站点地址和站主账号。岗位、偏好和单独保存的邀请都留在本站 D1。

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

只在网页手动管理时，到这一步即可。需要让当前 Agent 连接本站时，按下面的条件选择一种入口。邮件来源、触发与写入策略见[邮件同步剧本](agent-mail-sync.md)。

如果要从本地版迁入数据，先[导入备份](../README.md#备份与迁移)，再添加新岗位。可以在电脑上给一个岗位加星，然后在手机上刷新同一站点，确认星标出现。

## 可选的 Agent 连接

每个实例独立授权。三种入口共用同一套受限操作，站主仍可在网页手动管理岗位。

| 入口 | 部署条件 | 每次请求的身份 |
| --- | --- | --- |
| HTTP `/api/agent/*` | 设置 `OWNER_USER_ID` 和 `AGENT_API_TOKEN` | 独立的 `Authorization: Bearer <token>` |
| 通用 MCP `POST /api/agent/mcp` | 与 HTTP 共用上述两项配置 | 同一 Bearer，网页登录身份不能替代 |
| Sites 原生 MCP `POST /mcp` | 仅限可信身份注入的私有实例，另需站主显式启用 | 平台注入的 `oai-authenticated-user-id` 必须等于本站 `OWNER_USER_ID`，Bearer 不能替代 |

**通用连接**。使用 HTTPS 和高熵随机令牌。仅在部署平台环境变量管理器与受信任的 Agent Secret 存储中保存。设置、轮换或移除后重新部署，再做[健康检查](#核对-agent-连接)。保持站点私有。

私有 ChatGPT Sites 上，后台宿主使用 HTTP 或通用 MCP 时要区分两层凭据。

| 由谁验证 | 宿主发往本站的请求头 | 作用 |
| --- | --- | --- |
| Sites 平台 | `OAI-Sites-Authorization: Bearer <本站服务凭据>` | 若 `get_site` 提供 `siwc_bypass_bearer_token`，仅向该站发送。平台验证并消费此头，不提供访客身份。 |
| ZakoJob Worker | `Authorization: Bearer <AGENT_API_TOKEN>` | 验证本实例的应用令牌，只授予受限 Agent 操作。 |

需要两层凭据时，由可信宿主在同一请求中分别注入。禁止将两者合并、互换、随重定向转发，或放进浏览器、源码、URL、日志和连接指令。宿主无法安全提供本站服务访问时，核实原生连接条件或使用人工预填。不要复制登录 Cookie 或自行构造站主身份头。

**原生连接默认关闭**。站主明确授权后，先在隔离实例完成以下核对。

1. 确认平台会验证访问者、覆盖外部传入的身份头并阻止绕过平台直达 Worker。用该实例的 `/api/session` 绑定站主。无法确认可信注入时保持关闭。
2. 仅在目标部署副本的 `.openai/hosting.json` 将 `"mcp"` 加入 `capabilities` 数组，保留其他配置。这项声明用于平台发现和连接插件。另在该实例的部署环境设置 `SITES_MCP_ENABLED=true`，让 Worker 接受原生请求，并按站点流程发布。只配置站主或声明能力时，Worker 仍返回 `503 SITES_MCP_DISABLED`。开关只控制原生入口，开启后仍逐次验证站主。
3. 在当前实例的原生插件里验证发现、查询和授权范围。缺少身份返回 401，其他用户返回 403。关闭时停止后台任务，移除开关并重新部署，按需取消托管声明和插件授权。同步源码会保留目标托管配置。

两条 MCP 路径均使用单条 JSON-RPC POST，响应为 JSON，无服务端会话。采用 [2026-07-28 发现协议](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) 的客户端可发送 `server/discover`，按 [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) 携带请求元数据、版本和方法头，调用工具时还要带匹配的 `Mcp-Name`。兼容 [旧版握手](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) 的客户端使用 `initialize`、`notifications/initialized`。随后用 `tools/list` 获取参数结构，`tools/call` 每次执行一项。请求带有 `Origin` 时必须与本站同源。独立 GET 事件流返回 405。

- 读取可用 `search_jobs`、`get_job`、`get_schedule`。保存可用 `create_job`、`update_job`（仅补空缺）、`record_progress`、`reschedule_step`。不提供批量、撤回、结果、星标、标记完成、偏好或备份操作。原生站主身份也受此限制。
- 工具的 `structuredContent` 与文本 JSON 保留业务结果。`confirmed` 表示操作已确认，`alreadyRecorded` 表示已登记。`rejected` 和 `needsConfirmation` 携带 `isError: true`，应检查原因和候选。未收到有效结果时，按原岗位和稳定节点 ID 重读核对，禁止换 ID 重发。
- 未绑定专属连接时，普通岗位操作沿用既有权限。站主在「设置 → 隐私」绑定当前实例的主 Agent 后，分别选择能否保存邀请资料和邮件原文，两项默认关闭。只有可验证的专属连接能随新面试或明确改期提交获准内容。共用 Bearer 和站主身份各自都不足以证明专属绑定。
- 仅建议时关闭直写。逐次确认时，每次写入都要核对一次性确认与目标、内容、版本和有效期，旧命令不能绕过。无法核验时，建档或新增场次只提供普通业务预填，改期请打开原节点手动编辑。原文和会议入口不能放进预填、备注或 JD。
- 私有详情只供站主按场次查看。Agent 可通过 `get_invitation_status` 或 HTTP `POST /api/agent/invitation-status` 核对当前权限和本绑定的单个事件回执。响应丢失后先按原事件键核对资料和原文各自的状态。时间相同无法证明原文已保存。不得换键补发。

### 验收范围

在项目根目录运行 `node --import tsx --test tests/sites/mcp-transport.test.ts tests/sites/mcp.test.ts`。本地测试使用虚构岗位、独立 Miniflare D1 和模拟身份头，对照 HTTP 与两条 MCP 路径的权限、读写、冲突、歧义和重试。它无法证明真实平台的身份注入、Dot 插件可用性或后台授权。

每个实际环境都须单独验证。用隔离实例查询岗位和日程后才能记录 L3，按用户指令登记并读回才记录 L4。验证 L5 还需关闭交互会话后至少两次独立触发，核对防重、手动改期保护和可见的失败通知，记录设备在线等运行条件。缺少相应证据时标为待验证。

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

### 3. v0.4 数据库迁移与回退

先在隔离站点用虚构岗位演练。运行 `npx tsx --test "tests/sites/invitation-store*.test.ts"` 可在本机 Miniflare D1 复测。正式站点需先获得发布授权，并按上一步导出业务备份。普通 v1 备份保留面试和晋级关系，**不包含邀请资料、邮件原文、会议入口、事件回执或授权**。需要恢复这些数据时应提前核实平台对本站 D1 的恢复能力。

1. 确认部署包同时包含迁移 SQL 和 [迁移日志](../drizzle/meta/_journal.json)。空库依次应用 `0000_init`、`0001_board_guard`、`0002_interview_invitations`。已有 0001 的站点只追加 [0002](../drizzle/0002_interview_invitations.sql)。保留已有的迁移历史、岗位、偏好和空板导入守卫。隔离测试按同样顺序逐项补齐表、索引与触发器。
2. 先完成托管迁移，再开放新版写入。核对岗位版本、顺序、原时区及偏好。首次升级时应无信封，邀请资料与原文自动保存均关闭。用虚构岗位手动保存一封邀请，重新检查迁移后再读回，确认岗位版本、资料和授权未被重置。迁移失败时停止切换，修复后重试，禁止以删表、删库或导入普通备份代替修复。
3. 需要回退时，暂停 Agent 任务并解除专属绑定，保留已经升级的 D1 和支持 0002 的兼容 Worker。通过已授权的本站 D1 管理入口执行下方暂停语句，确认设置页无法新增授权，新增邀请及随命令附带邀请均被拒绝。仅回退展示层或切到已验证的兼容构建。旧版 Worker 缺少改期停用与撤回清理逻辑，不能接管写入。

   ```sql
   INSERT INTO invitation_write_pause (id) VALUES (1) ON CONFLICT DO NOTHING;
   ```

4. 在隔离站确认无邀请字段的旧命令仍能改期，未明确沿用的入口变为待核对。撤回有邀请的末节点仍须确认清理，删除不影响邮箱原件。再次升级并复核 0002 后，确认旧地址没有重新启用，再执行下方恢复语句。需要自动保存时，由站主重新绑定并选择各项权限。

   ```sql
   DELETE FROM invitation_write_pause WHERE id = 1;
   ```

### 4. 推送与发布

同步完成后（脚本已校验 `dist/client/index.html` 与 `dist/server/index.js`），按[构建并发布](#2-构建并发布)推送站点专属仓库并部署。自动化推送时请继续设置 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`（临时凭据通过标准输入提供），防止 Windows 弹出系统凭据窗口。站主没有变更时，无需重复绑定 `OWNER_USER_ID`。

## 无法读取岗位时

站点通过平台注入的身份判断访问者是否为站主。以下状态码对应岗位接口返回的错误。

| 状态码 | 检查项 |
| --- | --- |
| 401 | 当前请求缺少登录身份。先登录私有站点，再打开 `/api/session`。 |
| 403 | 核对当前账号在本站的 `userId` 与 `OWNER_USER_ID` 是否一致。写入请求还需来自本站。 |
| 503 | 检查部署环境是否已设置 `OWNER_USER_ID`，以及修改后是否重新部署。 |

## 核对 Agent 连接

通过实际执行任务的宿主请求本站 `GET /api/agent/health`，关闭自动重定向。该接口不读取岗位。当前 Worker 在成功和鉴权失败时均设置 `X-ZakoJob-Endpoint: agent-health-v1` 与 `Cache-Control: no-store`。老版本或中间层可能没有此标记，应结合 JSON 的 `code` 和同一时刻的 Worker 日志判断。

| 健康检查结果 | 下一步 |
| --- | --- |
| 204 | 应用认证通过。仍须按授权单独验证查询、写入和读回。 |
| 401 `AGENT_UNAUTHORIZED` | Worker 判断应用令牌已配置，但未收到匹配的应用 Bearer。核对宿主是否单独传递 `Authorization`。 |
| 503 `AGENT_API_NOT_CONFIGURED` | Worker 未配置应用令牌。站主配置有效时，停用后预期为此结果。 |
| 503 `OWNER_NOT_CONFIGURED` | 先核对当前实例的站主配置。 |
| 403、登录跳转或 HTML | 此健康接口的应用鉴权不返回 403。核对目标站点、平台服务访问和 Worker 日志。其他业务接口也可能因操作越权返回 403。 |

移除应用令牌前停止自动任务。重新部署后，从原宿主保留平台服务访问、去掉应用 Bearer，再查健康接口。如果仍收到 `401 AGENT_UNAUTHORIZED`，核对站点、已发布源码、环境变量的 `revision` 与成功部署的 `env_set_revision`。两者一致仍有差异时，保留时间、状态码、错误码和部署版本，交由平台核查运行时绑定。此时无法确认停用成功，也不能据此判断旧令牌仍可用。不要为诊断恢复旧令牌或发送写请求。
