# 多 Agent 问答式部署与更新剧本

本剧本面向 **Codex、Muse、Gemini、Antigravity、ZCode、T3 Code** 及其他具备终端或站点部署能力的 AI Agent。当用户只发来仓库地址并要求「帮我安装 / 部署 / 更新 ZakoJob」时，Agent 遵循本剧本，以**零部署静态版（IndexedDB）为主线**，用最少 1~2 个通俗问题完成分流与交付。

- 普通用户快速入口见 [README 交给 AI Agent 部署或更新](../README.md#交给-ai-agent-部署或更新)
- 需要多设备实时同步且平台支持 D1 数据库时，联动 [私有站点部署指南](sites.md)

---

## 第 1 步 · 能力自查与极简问答

在向用户提问前，Agent 先内部检查当前环境与可用工具（不要把技术检测细节直接抛给用户）：

1. **本地执行能力**：是否有本机终端、Git 与 Node.js（需要 `22.12` 或更高版本）。
2. **静态 Sites 部署能力**：是否可将前端构建产物 `dist/` 发布为静态网页（如 Muse、Gemini、Antigravity、ZCode Sites、Vercel、Cloudflare Pages 等）。
3. **私有 D1 + 站主鉴权能力**：是否同时支持 D1 数据库绑定、Worker 部署与平台登录身份注入（如 Codex Sites 的 `create_site`、`site-workflow`、`save_version_and_deploy_private`、`update_environment_variables`）。

### 最多问 2 个通俗问题

若用户在首句话里已经说清需求，则跳过对应问题，不要重复确认。

1. **问题 1（运行方式）**：你想在「自己电脑本地打开」，还是「部署成一个在线网址」（方便在手机或浏览器书签里随时打开）？
2. **问题 2（仅在用户选择部署成在线网址时追问）**：
   - 如果当前平台**只支持静态站点**：向用户确认站点名称/可见范围，并直接说明「数据保存在各设备浏览器的本地存储中，不需要注册账号，换设备可通过备份文件导入导出」。
   - 如果当前平台**同时支持 D1 私有站点**（如 Codex Sites）：追问「只需要在当前设备使用（最简单，数据存浏览器本地），还是需要手机和电脑登录同一账号自动同步（私有 D1 站点）？」以及本次是首次建站还是更新已有站点。

> 如果用户明确要求多设备实时同步，但当前平台不支持 D1 与站主身份注入，Agent 应如实说明限制，并建议改走**路径 B（静态 Sites）+ 界面内 JSON 导入导出迁移**，不要强行模拟后端或伪造鉴权。

---

## 第 2 步 · 按环境分流执行

### 路径 A：本机零部署（默认主线）

适合只在当前电脑使用、不发布公网网址的场景。

#### 首次启动

1. 检查 Node.js 版本是否达到 `22.12` 及以上；若尚未拉取代码，先克隆仓库并进入目录：
   ```sh
   git clone https://github.com/Dopetaiga/ZakoJob.git
   cd ZakoJob
   ```
2. 安装依赖并启动本地看板：
   ```sh
   npm ci
   npm run dev
   ```
3. 本机启动与构建预览共用 `http://localhost:5173`，一次运行一个。若端口占用，报告冲突并确认是否已有 ZakoJob 实例。端口可用后在原址重试。若用户想先看示例数据，可在同一地址打开 `/schedule-demo.html?scene=dense-month`。
4. **必须提醒**：数据保存在当前浏览器的 IndexedDB 中，**请固定使用同一个浏览器和同一个地址（含端口）打开**，换浏览器或换端口会看到空白看板。

#### 后续更新

1. 先提醒用户可在旧版页面打开「设置 → 备份与恢复 → 导出备份」保存一份 JSON（详见 [备份与迁移](../README.md#备份与迁移)）。
2. 在项目目录拉取最新代码并重装启动：
   ```sh
   git pull
   npm ci
   npm run dev
   ```
3. 确认继续使用原来的浏览器和访问地址打开，核对原有岗位记录仍在。

---

### 路径 B：任意平台静态 Sites 部署（Muse / Gemini / Antigravity / ZCode Sites 等）

适合需要在线网址、或由具备静态网站发布能力的 Agent 托管的场景。

> **关键约束**：本路径走纯前端静态构建，**必须使用 `npm run build` 生成 `dist/`**。**严禁误跑 `npm run build:sites`**，也**不要强行配置 D1 数据库、`OWNER_USER_ID` 或 `.openai/hosting.json`**。

#### 首次部署

1. 确认 Node.js 22.12+ 并安装依赖：
   ```sh
   npm ci
   ```
2. 执行静态构建（可选先用 `npm run preview` 预检）：
   ```sh
   npm run build
   ```
   确认产物目录 `dist/`（含 `dist/index.html`）已完整生成。
3. 将 `dist/` 作为静态站点根目录发布到当前平台，获取访问网址。
4. 向用户说明数据存放在各设备自己的浏览器 IndexedDB 中，无需账号注册；跨设备迁移使用界面中的「设置 → 备份与恢复」导出/导入 JSON（见 [数据存在哪里](../README.md#数据存在哪里)）。

#### 后续更新（保数据关键规则）

1. 拉取最新代码并重新安装与构建：
   ```sh
   git pull
   npm ci
   npm run build
   ```
2. **必须在原有同一站点与同一域名下覆盖发布新的 `dist/`**，不要每次创建新域名或新站点 ID——浏览器 IndexedDB 按站点源（协议 + 域名 + 端口）隔离，同域名覆盖更新即可直接保留用户原有岗位数据。
3. 如用户担心跨环境迁移或需要更换域名，发布前先提示用户在原网址「设置 → 备份与恢复 → 导出备份」保存 JSON 文件。

---

### 路径 C：支持 D1 + 站主鉴权的私有 Sites（如 Codex Sites）

适合手机和电脑登录同一站主账号、需要服务端自动同步数据，且当前平台明确提供 D1 绑定与站主身份注入的场景。详细参数与故障排查见 [私有站点部署指南](sites.md)。

#### 首次部署

1. 按 [首次部署](sites.md#首次部署) 准备一个独立的站点部署副本并完成 `npm ci`（勿与主仓库混用）。
2. 使用 `create_site` 创建**仅站主可访问**的私有站点，将返回的 `project_id` 写入部署副本本地的 `.openai/hosting.json`（保留 `"d1": "DB"` 与 `"r2": null`）。
3. 在部署副本运行 `npm run build:sites`，确认 `dist/client/` 与 `dist/server/index.js` 存在，保留 `drizzle/` 目录，通过 `site-workflow` 推送站点专属仓库并调用 `save_version_and_deploy_private` 发布。
4. **最小化站主绑定**（见 [绑定站主账号](sites.md#3-绑定站主账号)）：
   - 请用户用站主账号登录新站点并打开 `/api/session` 获取 `userId`；
   - 通过 `update_environment_variables` 设置 `OWNER_USER_ID` 后，调用 `deploy_private_site_version` 重新部署使其生效；
   - 打开 `/api/board/jobs` 确认返回 `{"jobs":[]}` 即完成建站。

#### 后续更新（分级备份 + 自动化同步）

1. 先在主仓库根目录执行**只读预检**，判断是否涉及数据结构或迁移变更：
   ```sh
   npm run sites:sync -- --dry-run --json
   ```
   > Windows PowerShell 5.1 会截断裸 `--`，请改用 `npm run sites:sync '--' --dry-run --json` 或 `node scripts/prepare-sites-release.mjs --dry-run --json`。
2. 读取预检输出的 `schemaChanged` 与 `backupRequired`（规则见 [按变更级别决定是否备份](sites.md#2-按变更级别决定是否备份)）：
   - **`backupRequired: false`**（仅前端页面、样式或静态资源改动）：**免手工导出 JSON 备份**，可直接继续同步并发布；上线后请用户打开站点只读核对已有岗位与日程即可。
   - **`backupRequired: true`**（命中 `drizzle/`、`worker/`、`src/data/contract.ts`、`src/data/backup.ts`、`src/data/backup/` 或 `src/domain/`）：**发布前必须先请用户登录线上站点「设置 → 备份与恢复 → 导出备份」保存 JSON**，确认备份完成后再发布。
3. 执行同步并自动完成构建校验（脚本严格保留目标副本的 `.openai/hosting.json`、`.git/` 与 `node_modules/`）：
   ```sh
   npm run sites:sync -- --target <你的部署副本路径>
   ```
4. 推送至站点专属仓库并发布新版本。**在 Windows 环境自动化推送时，必须传入 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`（临时 Git 凭据经标准输入传递）**，防止弹出 Windows Git Credential Manager 凭据框。站主未变更时无需重复配置 `OWNER_USER_ID`。

---

## 第 3 步 · 安全红线与 3 项交付清单

### 安全红线

1. **绝不把个人配置或凭据写入仓库**：严禁将任何用户的 `project_id`、私有站点域名、站点专属 Git 地址、`OWNER_USER_ID`、Git 临时凭据/Token 或用户导出的备份 JSON 内容写入主仓库文件、提交历史或公开聊天输出。临时凭据只通过标准输入交给 Sites 工具，不落盘、不拼进命令行参数。
2. **严禁混淆构建命令**：静态 Sites（路径 B）只用 `npm run build` 发布 `dist/`；私有 D1 Sites（路径 C）只用 `npm run sites:sync` 与 `npm run build:sites`，禁止绕过同步脚本直接覆盖目标副本的 `.openai/hosting.json`。
3. **Windows 推送防弹窗**：在 Windows 上推送站点仓库时，始终设置 `GIT_TERMINAL_PROMPT=0` 与 `-c credential.helper=`。

### 3 项交付清单

每次安装、部署或更新完成后，Agent 用简洁通俗的语言向用户逐项确认以下 3 件事即可：

1. **访问地址**：现在从哪个网址（或本机端口）打开 ZakoJob。
2. **数据存在哪里**：明确告知数据保存位置（当前浏览器的 IndexedDB / 各设备浏览器本地 / 个人私有站点 D1 数据库），以及需要注意的事项（如固定同一浏览器和地址，或静态更新需保持同一域名）。
3. **下次一句话怎么更新**：告知用户下次需要升级时，可直接复制 [README 中的「拉取更新」指令](../README.md#交给-ai-agent-部署或更新) 发给 Agent，即会自动保数据升级。
