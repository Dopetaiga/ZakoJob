<h1 align="center">
  <img src="public/icons/job-192.png" width="112" height="112" alt="扎口Job 金发头像">
  <br>
  ZakoJob
</h1>

扎口Job 是一款个人求职看板。按岗位记录投递和面试进展，在同一张日历上查看面试时间、笔试截止日和 Offer 答复期限。

默认在浏览器本地保存数据，零配置、无需注册。已部署地址打开首页（`/`）即直达看板，独立安装与能力分级引导页位于 [setup.html](setup.html)（`/setup.html`）。直接把本仓库发给任意具备终端或站点部署能力的 AI Agent（例如 Codex、Muse、Gemini、Antigravity、ZCode、T3 Code 等，不绑定特定厂商），需求明确时零提问，否则回答 1~2 个问题就能帮你本地启动、部署静态站点或自动更新（见[多 Agent 问答部署剧本](docs/agent-setup.md)）；想在手机和电脑上共用一份实时看板，也可[部署私有站点](docs/sites.md)。每个主 AI 助手在自身环境对应一个独立实例，你始终可在网页端手动管理岗位；希望接入 AI 同步招聘邮件，可在看板右上角「设置 → 连接 AI 助手」复制通用指令，或阅读[多 Agent 邮件同步剧本](docs/agent-mail-sync.md)。私有站点 Agent API 需要在部署环境单独配置 `AGENT_API_TOKEN`；请勿将 Token 或站主标识写入仓库、聊天或公开链接。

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

把仓库地址发给 **Codex、Muse、Gemini、Antigravity、ZCode、T3 Code** 等任意能操作终端或部署站点的 AI Agent，直接复制下面对应的一句话发送即可（也可打开 [setup.html](setup.html) 一键复制并查看验收与存储说明）。Agent 会先阅读 [AGENTS.md](AGENTS.md) 与[多 Agent 问答部署剧本](docs/agent-setup.md)，需求明确时直接执行，否则用不超过 2 个通俗问题确认你的使用方式后自动完成；若当前环境只有网页浏览能力，则会直接说明缺失的能力边界：

**首次安装 / 部署：**

```text
请帮我安装或部署 ZakoJob（https://github.com/Dopetaiga/ZakoJob）。先阅读仓库里的 AGENTS.md 和 docs/agent-setup.md，按本机、静态站点或私有 D1 能力自查后，最多问我 2 个通俗问题确认运行方式，再帮我启动或部署，并告诉我访问地址、数据保存位置和后续更新方法。
```

**拉取更新：**

```text
请帮我把 ZakoJob 更新到最新版本。先阅读仓库里的 AGENTS.md 和 docs/agent-setup.md，按当前运行方式升级：本机运行固定 http://localhost:5173；静态站点覆盖同一协议、主机与端口的构建产物（npm run build）；私有 D1 站点复用原站点实例并先执行 npm run sites:sync -- --dry-run --json 检查是否需要导出备份再发布。
```

## 连接 AI 助手与能力分级（L1–L5）

ZakoJob 按**单主 Agent 对应自身环境一个实例**运行，业务规则不绑定厂商名单，网页手动管理始终独立可用。打开看板右上角「设置 → 连接 AI 助手」即可获取适配当前实例的通用指令（不含凭据、邮箱账号或站主标识），也可直接复制下方指令发给你的主 AI 助手：

```text
请帮我连接当前的 ZakoJob 看板（仓库：https://github.com/Dopetaiga/ZakoJob），网页仍由我手动管理。先读仓库里的 AGENTS.md、docs/agent-setup.md 与 docs/agent-mail-sync.md，核实当前是静态版还是私有站点，再按当前环境的实际工具核对四项组合（邮件来源、触发方式、看板连接、授权策略），未实测前先仅提供建议或人工预填。请按实测回报最高已验证等级（L1–L5）、当前策略、限制条件与待验证项；勿在聊天或链接中写入凭据或站主信息。
```

同步能力由**四项独立维度**组合决定，而非固定厂商菜单或单一降级链：

- **邮件来源**：独立邮箱 / 授权邮箱 / 外部事件 / 手动提供（邮箱凭据留在你的 Agent，不传给 ZakoJob）。
- **触发方式**：来信触发 / 云端轮询 / 本机轮询 / 手动触发。
- **看板连接**：原生 MCP / 通用 MCP / HTTP 受限 API / `#prefill=` 人工预填链接（静态版仅支持人工预填）。
- **用户授权策略**：自动受限写入 / 每次确认后写入 / 仅建议（只读）。

Agent 须将**最高已验证等级（L1–L5）**、**当前启用策略**与**实际限制**分开报告（详见 [docs/agent-setup.md](docs/agent-setup.md) 与 [setup.html](setup.html)）：

| 等级 | 含义 | 关键定级与限制口径 |
| --- | --- | --- |
| **L1** | 已部署可手动使用 | 未接入自动化或尚未实测任何连接时停在 L1，不宣称支持直写或自动同步。 |
| **L2** | 解析并预填供人保存 | 静态版最高为 L2；即使能后台收信并发送 `#prefill=` 链接，只要写入仍由你打开网页保存就仍标 **L2（注明后台提醒）**，禁止宣称已录入。 |
| **L3** | 直接查询岗位与日程 | 私有实例实测可直查岗位与日程，尚无写入能力或未验证写入。 |
| **L4** | 按用户指令受限写入并读回 | 私有实例实测按指令受限写入并读回即可报 **L4**，允许跳过未使用的预填路径；后台未验证时不得报 L5。 |
| **L5** | 实测可无人值守同步 | 关闭会话后实测后台触发、读回、防重、改期保护与失败通知才可报 L5；用户主动改为「每次确认后写入」时**最高仍报 L5**，同时写明后台确认前不得写入；仅本机定时实测通过须标明「**L5，仅设备在线且 Agent 运行时**」，不得承诺关机期间仍会处理。 |

一旦发生**授权失效、切换部署实例或更换 Agent**，受影响能力立即标为**不可用或待重新验证**，禁止沿用历史等级当作当前可用能力。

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
