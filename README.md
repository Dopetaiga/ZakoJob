<h1 align="center">
  <img src="public/icons/job-192.png" width="112" height="112" alt="扎口Job 金发头像">
  <br>
  ZakoJob
</h1>

扎口Job 是一款个人求职看板。按岗位记录投递和面试进展，在同一张日历上查看面试时间、笔试截止日和 Offer 答复期限。

默认在当前浏览器保存，无需注册。把仓库地址发给能运行命令或部署站点的 AI 助手，就能[请它安装](#交给-ai-agent-部署或更新)；想多端同步可[部署私有站点](docs/sites.md)。打开首页直达看板，[安装引导](setup.html)说明存储与更新，接入邮件同步请打开「设置 → 连接 AI 助手」。

> **给 AI 助手（只收到仓库链接时）**：先按链接指向的**同一分支或提交**（含斜线分支如 `/tree/v03/agent-sync-preview`）读 [AGENTS.md](AGENTS.md) 与 [docs/agent-setup.md](docs/agent-setup.md)，核对来源与版本，不要默默改用 `main`。还没说明想做什么时，先问 1 句确认想法（了解项目、安装更新，还是接入已有看板），全程最多问 2 次；不要把收到链接当成发布、开通邮箱、写入或自动任务授权。

<picture>
  <source media="(max-width: 600px)" srcset="docs/images/board-mobile.png">
  <img src="docs/images/board-desktop.png" alt="扎口Job 看板按公司列出岗位进展，青禾科技的二面排在周五 15:00。">
</picture>

[交给 Agent 部署](#交给-ai-agent-部署或更新) · [连接 AI 助手与 L1–L5](#连接-ai-助手与能力分级l1l5) · [安装引导](setup.html) · [桌面截图](docs/images/board-desktop.png) · [手机截图](docs/images/board-mobile.png) · [本地运行](#本地运行) · [备份与迁移](#备份与迁移) · [邮件自动化](docs/agent-mail-sync.md)

## 从收藏到二面

在手机上看到感兴趣的职位，点「添加岗位」，只贴招聘链接就能保存。等有空再补公司、职位、薪资和 JD。

截图里的青禾科技约了周五下午三点的二面。登记一次，岗位和日历里都能看到这场面试。结束后点「二面已面」，原定时间会留在记录里，等收到下一轮通知再往下记。

- **已经到二面了？** 从「更多 → 其他进展」选择面试轮次，无需补齐之前的记录。
- **几家公司撞期了？** 打开「日程 → 日期轴」，按日期对照各家的安排。点进对应记录改期，日历会一起更新。
- **投递变多了怎么扫读？** 列表默认把跟进中与新投递排在上方、已结束自动沉底；可用 `跟进中 / 全部 / 投递中 / 面试中 / Offer / 已结束` 一键筛选，或开启「按公司分组」将同一公司的多个岗位默认折叠。
- **最后是哪一轮？** 卡面可直接点「已挂」记录招聘方淘汰，自己拒绝可在「更多」里记「已拒」，最后一轮面试仍然可见。

## 交给 AI Agent 部署或更新

把仓库地址发给 **Codex、Muse、Gemini、Antigravity、ZCode、T3 Code** 等任意能操作终端或部署站点的 AI Agent，直接发链接或复制下面一句话即可（也可打开 [setup.html](setup.html) 一键复制）。Agent 会先按链接指向的同一分支/提交阅读 [AGENTS.md](AGENTS.md) 与[多 Agent 问答部署剧本](docs/agent-setup.md)；没说明意图时先问 1 句，全程最多 2 问，不会把链接当成发布或写入授权。安装完成后请从看板右上角「设置 → 连接 AI 助手」继续接入；涉及时间时，通知自带可验证源时区会直接保留，时区不明且无已确认默认值时再向你确认。若当前环境只能浏览网页，则会如实说明缺失能力：

**首次安装 / 部署：**

```text
请帮我安装或部署 ZakoJob（https://github.com/Dopetaiga/ZakoJob）。先阅读仓库里的 AGENTS.md 和 docs/agent-setup.md，按本机、静态站点或私有 D1 能力自查后，最多问我 2 个通俗问题确认运行方式，再帮我启动或部署，并告诉我访问地址、数据保存位置和后续更新方法。
```

**拉取更新：**

```text
请帮我把 ZakoJob 更新到最新版本。先阅读仓库里的 AGENTS.md 和 docs/agent-setup.md，按当前运行方式升级：本机运行固定 http://localhost:5173；静态站点覆盖同一协议、主机与端口的构建产物（npm run build）；私有 D1 站点复用原站点实例并先执行 npm run sites:sync -- --dry-run --json 检查是否需要导出备份再发布。
```

## 连接 AI 助手与能力分级（L1–L5）

选择一个主助手，让它连接自己所在平台上的一份看板。你仍可随时手动编辑。优先从「设置 → 连接 AI 助手」复制适合当前看板的指令，也可以直接发送下面这段话。

```text
请帮我连接当前的 ZakoJob 看板（https://github.com/Dopetaiga/ZakoJob）。先读 AGENTS.md、docs/agent-setup.md 和 docs/agent-mail-sync.md。核实看板和邮件环境，让我选择写入策略。未经授权只提供建议。请分别告诉我最高已验证等级、当前策略、运行条件和待验证项。请勿在聊天或链接中写入凭据或站主信息。
```

按当前环境选择一套可用组合。邮箱由助手管理，ZakoJob 只接收岗位和进展信息。

| 选择项 | 可选方式 |
| --- | --- |
| 邮件来源 | 独立邮箱、授权邮箱、外部事件或手动提供 |
| 触发方式 | 来信、云端轮询、本机轮询或手动启动 |
| 看板连接 | 原生 MCP、通用 MCP、受限 HTTP API 或人工预填链接 |
| 授权策略 | 仅建议、每次确认后写入或自动受限写入 |

**最高已验证等级**和**当前策略**分开记录。例如，已验证自动同步后改用「每次确认」，等级仍可保留 L5，后台必须等你确认后才能写入。更换助手、切换实例或授权失效时，受影响的能力标为待重新验证。

| 等级 | 在当前实例实际验证的能力 |
| --- | --- |
| **L1** | 你能在网页手动保存并读回岗位。 |
| **L2** | 助手能生成预填链接，你核对后保存。静态版最高为 L2，后台发送链接也需要你保存。 |
| **L3** | 助手能查询岗位和日程。 |
| **L4** | 助手按你的指令登记进展并读回。可以直接验证这条路径，无需先测预填。 |
| **L5** | 关闭会话后至少两次独立触发，写入、读回、防重、改期保护和失败通知均通过。依赖本机时标明「仅设备在线且 Agent 运行时」。 |

通用 MCP 和 HTTP 接口需要独立的 `AGENT_API_TOKEN`。Sites 原生 MCP 默认关闭，启用条件见[站点指南](docs/sites.md#可选的-agent-连接)。邮箱授权、凭据和站主标识请勿写入仓库、聊天或链接。旧版批量写入和完整命令已停用，迁移示例见[邮件同步剧本](docs/agent-mail-sync.md)。

## 本地运行

需要 Node.js 22.12 或更高版本。

```sh
git clone https://github.com/Dopetaiga/ZakoJob.git
cd ZakoJob
npm ci
npm run dev
```

打开 `http://localhost:5173/`（`npm run dev` 与 `npm run preview` 固定共用该地址；若端口被占用会直接报错，请先确认是否已有实例运行，不要换端口打开以免落入空白存储）。首页直达自己的个人看板；独立引导页在 `/setup.html`。想先试试截图里的示例数据，可在同一地址打开 `/schedule-demo.html?scene=dense-month`。演示页用的是虚构岗位，可以随意改期或重置。

以后在项目目录运行 `npm run dev` 即可。**请固定使用同一个浏览器和 `http://localhost:5173` 打开**，换浏览器、域名或端口都会进入另一份隔离的本地存储。

## 数据存在哪里？

| 使用方式 | 保存位置 | 适合的场景 |
| --- | --- | --- |
| 本地运行或静态托管 | 当前浏览器的 IndexedDB | 在一台设备上使用，无需后端 |
| [私有 Codex Site](docs/sites.md) | 该站点绑定的 D1 数据库 | 手机和电脑登录同一站主账号，刷新后查看最新进展 |

静态托管只需运行 `npm run build`，把 `dist/`（含 `index.html` 与 `setup.html`）发布到静态服务器，访问根路径 `/` 即直达看板。可以先用 `npm run preview`（同样固定在 `http://localhost:5173`）检查构建结果。即使两台设备打开同一个静态网址，岗位数据也各自保存在本机；后续升级时仅在同一浏览器配置、同源（协议、主机、端口一致）覆盖发布 `dist/` 且未清理站点数据时可继续读取原本地记录，重要数据建议先导出 JSON 备份。

## 备份与迁移

**目标看板必须为空。** 已挂和已拒的岗位也计入总数。旧备份中的布局偏好不会改变当前固定双页工作台。

1. 在原看板打开「设置 → 备份与恢复」，点「导出备份」，保存 JSON 文件。
2. 在目标看板的同一位置点「从文件导入」，选择刚保存的文件。
3. 核对岗位记录与星标状态，再清理原浏览器的数据。

## 开发

```sh
npm run typecheck
npm test
npx playwright test -c tests/browser/playwright.config.ts
```

浏览器测试使用本机的 Microsoft Edge。D1 测试运行在本地 Miniflare 中。

[界面设计](docs/design/DESIGN.md) · [岗位追踪规范](openspec/specs/job-application-tracking/spec.md) · [持久化与备份](openspec/specs/job-board-persistence/spec.md) · [Agent 部署剧本](docs/agent-setup.md) · [私有站点部署](docs/sites.md)

## 许可

ZakoJob 使用 [MIT 许可证](LICENSE)。界面字体 [MiSans](https://hyperos.mi.com/font/faq) 由小米提供，字体及其他第三方依赖遵循各自的许可条款。
