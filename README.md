<h1 align="center">
  <img src="public/icons/job-192.png" width="112" height="112" alt="扎口Job 金发头像">
  <br>
  ZakoJob
</h1>

扎口Job 是一款个人求职看板。按岗位记录投递和面试进展，在同一张日历上查看面试时间、笔试截止日和 Offer 答复期限。

默认在浏览器本地保存数据，零配置、无需注册。直接把本仓库发给 **Codex、Muse、Gemini、Antigravity、ZCode** 等任意 AI Agent，回答 1~2 个问题就能帮你本地启动、部署静态站点或自动更新（见[多 Agent 问答部署剧本](docs/agent-setup.md)）；想在手机和电脑上共用一份实时看板，也可[部署私有站点](docs/sites.md)。希望从招聘邮件自动登记进展，可阅读[多 Agent 邮件同步剧本](docs/agent-mail-sync.md)。私有站点 Agent API 需要在部署环境单独配置 `AGENT_API_TOKEN`；请勿将 Token 写入仓库或发到公开链接。

<picture>
  <source media="(max-width: 600px)" srcset="docs/images/board-mobile.png">
  <img src="docs/images/board-desktop.png" alt="扎口Job 看板按公司列出岗位进展，青禾科技的二面排在周五 15:00。">
</picture>

[交给 Agent 部署](#交给-ai-agent-部署或更新) · [桌面截图](docs/images/board-desktop.png) · [手机截图](docs/images/board-mobile.png) · [本地运行](#本地运行) · [备份与迁移](#备份与迁移) · [邮件自动化](docs/agent-mail-sync.md)

## 从收藏到二面

在手机上看到感兴趣的职位，点「添加岗位」，只贴招聘链接就能保存。等有空再补公司、职位、薪资和 JD。

截图里的青禾科技约了周五下午三点的二面。登记一次，岗位和日历里都能看到这场面试。结束后点「二面已面」，原定时间会留在记录里，等收到下一轮通知再往下记。

- **已经到二面了？** 从「更多 → 其他进展」选择面试轮次，无需补齐之前的记录。
- **几家公司撞期了？** 打开「时间线」，按日期对照各家的安排。点进对应记录改期，日历会一起更新。
- **投递变多了怎么扫读？** 列表默认把跟进中与新投递排在上方、已结束自动沉底；可用 `全部 / 投递中 / 面试中 / Offer / 已结束` 一键筛选，或开启「按公司分组」将同一公司的多个岗位默认折叠。
- **最后是哪一轮？** 卡面可直接点「已挂」记录招聘方淘汰，自己拒绝可在「更多」里记「已拒」，最后一轮面试仍然可见。

## 交给 AI Agent 部署或更新

把仓库地址发给 **Codex、Muse、Gemini、Antigravity、ZCode、T3 Code** 等任意能操作终端或部署站点的 AI Agent，直接复制下面对应的一句话发送即可。Agent 会先阅读 [AGENTS.md](AGENTS.md) 与[多 Agent 问答部署剧本](docs/agent-setup.md)，用 1~2 个通俗问题确认你的使用方式后自动完成：

**首次安装 / 部署：**

```text
请帮我安装或部署 ZakoJob（https://github.com/Dopetaiga/ZakoJob）。先阅读仓库里的 AGENTS.md 和 docs/agent-setup.md，用不超过 2 个通俗问题跟我确认运行方式，再帮我完成本地启动或站点部署，并告诉我访问地址、数据保存位置和后续更新方法。
```

**拉取更新：**

```text
请帮我把 ZakoJob 更新到最新版本。先阅读仓库里的 AGENTS.md 和 docs/agent-setup.md，按我当前的运行方式执行更新：本地或静态站点请在原地址/同一域名下覆盖发布以保留浏览器数据；私有 D1 站点请先用 npm run sites:sync -- --dry-run --json 检查是否需要导出备份再发布。
```

## 本地运行

需要 Node.js 22.12 或更高版本。

```sh
git clone https://github.com/Dopetaiga/ZakoJob.git
cd ZakoJob
npm ci
npm run dev
```

打开终端显示的地址。首页是自己的空看板。想先试试截图里的数据，在同一地址打开 `/schedule-demo.html?scene=dense-month`。演示页用的是虚构岗位，可以随意改期或重置。

以后在项目目录运行 `npm run dev` 即可。**请用同一个浏览器和地址打开**，换浏览器、域名或端口都会进入另一份本地存储。

## 数据存在哪里？

| 使用方式 | 保存位置 | 适合的场景 |
| --- | --- | --- |
| 本地运行或静态托管 | 当前浏览器的 IndexedDB | 在一台设备上使用，无需后端 |
| [私有 Codex Site](docs/sites.md) | 该站点绑定的 D1 数据库 | 手机和电脑登录同一站主账号，刷新后查看最新进展 |

静态托管只需运行 `npm run build`，把 `dist/` 发布到静态服务器。可以先用 `npm run preview` 检查构建结果。即使两台设备打开同一个静态网址，岗位数据也各自保存在本机。

## 备份与迁移

**目标看板必须为空。** 已挂和已拒的岗位也计入总数。单独调整过布局不影响导入。

1. 在原看板打开「设置 → 备份与恢复」，点「导出备份」，保存 JSON 文件。
2. 在目标看板的同一位置点「从文件导入」，选择刚保存的文件。
3. 核对岗位记录和桌面、手机的布局偏好，再清理原浏览器的数据。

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
