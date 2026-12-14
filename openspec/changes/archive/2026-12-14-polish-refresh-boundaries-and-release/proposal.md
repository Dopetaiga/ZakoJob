# Proposal

## Why

在焦糖暖白清单视觉刷新（`f0e5fa8`）与 README 公开文档更新（`951b268`、`5329c0c`）之后，跨端实测与仓库核查暴露出若干体验边界与发布缺口：桌面侧栏日程悬停反馈近乎隐形、768–1199px 窄桌面日历页多出重复返回条、`<= 680px` 窄桌面容器内时间线与空态仍右对齐、手机卡片含「查看 JD」或链接时首行基线跳变，以及 README 链接的 `LICENSE` 文件尚未落盘。本次变更在不改动领域与存储契约的前提下，收口这些视觉、交互与开源发布细节。

## What Changes

- **补齐开源许可与包元信息**：在仓库根目录新增 MIT `LICENSE` 文件，使 [README.md](../../../README.md) 的许可证链接有效；在 `package.json` 补充 `"license": "MIT"`（保留 `"private": true` 防止误发 npm）。
- **修复桌面侧栏日程悬停反馈**：调整 `.zj-schedule-event-btn:hover` 在看板底色（`--zj-board-bg`）上的背景变量，使其与日历格子悬停态保持一致的清晰对比。
- **消除窄桌面日历页重复导航头**：在 768–1199px（桌面设备且无侧栏月历）切换到「日历」页时，与「时间线」页一致，仅在手机端渲染页内「返回岗位看板」头栏，避免与顶栏视图切换重复。
- **修复 `<= 680px` 窄桌面容器折行对齐**：当 4 列表头隐藏、时间线折行独占整行时，将桌面时间线节点与空态提示复位为左对齐，不再被推至右侧空白区。
- **稳定手机卡片含链接 /「查看 JD」时的头部垂直节奏**：保持手机端所有链接与「查看 JD」按钮 `>= 44×44px` 触控高度，同时消除其与职位行同排基线对齐导致的标题间距跳变与过度留白。
- **清理滞后注释、无样式类名与配色细节**：更新 `board.css` 两处旧圆角注释；清理无样式且无测试引用的 `.zj-step-sub`；微调 `--zj-star` 提升浅底图形对比度至 `>= 3:1`；将未启用的 `[data-theme="dark"]` 候选块同步为暖焦糖暗色变量。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `workspace-ux-consistency`: 补充看板底色下侧栏悬停反馈、窄桌面日历页无冗余返回条、桌面窄容器折行左对齐、手机元数据含交互按钮时垂直节奏稳定以及图形对比度与样式卫生约束。

## Impact

- 影响范围：`LICENSE`、`package.json`、`docs/design/tokens.css`、`src/ui/workspace/app.ts`、`src/ui/components/job-timeline.ts`、`src/ui/styles/board.css`、`src/ui/styles/schedule.css`，以及对应单元与浏览器回归测试（`tests/ui/workspace.test.ts`、`tests/browser/edge-layout.spec.ts`）。
- **明确不在范围内**：不修改 `src/domain/`、`src/data/contract.ts`、IndexedDB 存储结构或 Cloudflare Worker/D1 后端；完整保留 `demo.html` / `schedule-demo.html` 与 `src/ui/demo/` 现有演示功能；不启用深色主题。
