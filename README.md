<h1 align="center">
  <img src="public/icons/job-192.png" width="112" height="112" alt="扎口Job 金发头像">
  <br>
  ZakoJob
</h1>

扎口Job 是一款个人求职看板。按岗位记录投递和面试进展，在同一张日历上查看面试时间、笔试截止日和 Offer 答复期限。

默认在浏览器里保存数据，无需注册。想在手机和电脑上共用一份看板，可以[部署自己的私有站点](docs/sites.md)。

<picture>
  <source media="(max-width: 600px)" srcset="docs/images/board-mobile.png">
  <img src="docs/images/board-desktop.png" alt="扎口Job 看板按公司列出岗位进展，青禾科技的二面排在周五 15:00。">
</picture>

[桌面截图](docs/images/board-desktop.png) · [手机截图](docs/images/board-mobile.png) · [本地运行](#本地运行) · [备份与迁移](#备份与迁移)

## 从收藏到二面

在手机上看到感兴趣的职位，点「添加岗位」，只贴招聘链接就能保存。等有空再补公司、职位、薪资和 JD。

截图里的青禾科技约了周五下午三点的二面。登记一次，岗位和日历里都能看到这场面试。结束后点「二面已面」，原定时间会留在记录里，等收到下一轮通知再往下记。

- **已经到二面了？** 从「更多 → 其他进展」选择面试轮次，无需补齐之前的记录。
- **几家公司撞期了？** 打开「时间线」，按日期对照各家的安排。点进对应记录改期，日历会一起更新。
- **投递变多了怎么扫读？** 列表默认把跟进中与新投递排在上方、已结束自动沉底；可用 `全部 / 投递中 / 面试中 / Offer / 已结束` 一键筛选，或开启「按公司分组」将同一公司的多个岗位默认折叠。
- **最后是哪一轮？** 卡面可直接点「已挂」记录招聘方淘汰，自己拒绝可在「更多」里记「已拒」，最后一轮面试仍然可见。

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

<details>
<summary>用 Codex 或 T3 Code 安装</summary>

把下面这句话发给能操作本机的编程助手。

> 请克隆 https://github.com/Dopetaiga/ZakoJob ，检查 Node.js 版本，运行 npm ci 和 npm run dev，启动本地版后告诉我访问地址。

</details>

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

[界面设计](docs/design/DESIGN.md) · [岗位追踪规范](openspec/specs/job-application-tracking/spec.md) · [持久化与备份](openspec/specs/job-board-persistence/spec.md) · [部署指南](docs/sites.md)

## 许可

ZakoJob 使用 [MIT 许可证](LICENSE)。界面字体 [MiSans](https://hyperos.mi.com/font/faq) 由小米提供，字体及其他第三方依赖遵循各自的许可条款。
