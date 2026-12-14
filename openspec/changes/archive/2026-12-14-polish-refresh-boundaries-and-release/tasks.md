# Tasks

## 1. 仓库开源许可与包元信息

- [x] 1.1 在仓库根目录新增标准 MIT `LICENSE` 文件（版权归属 `Copyright (c) 2026 Dopetaiga`），并在 `package.json` 补充 `"license": "MIT"`（保留 `"private": true`）；核对文件存在、JSON 解析正常且与 `README.md` 许可说明一致。

## 2. 桌面侧栏悬停、窄桌面导航与窄容器左对齐修复

- [x] 2.1 在 `src/ui/styles/schedule.css` 将 `.zj-schedule-event-btn:hover` 背景调整为 `var(--zj-subtle)`；在 `src/ui/workspace/app.ts` 的 `!inlineCalendar && navState.activePage === 'calendar'` 分支仅在 `activeDevice === 'mobile'` 时渲染 `createSchedulePageHeader`；在 `tests/ui/workspace.test.ts` 补充用例验证窄桌面（`desktop` + `inlineCalendar = false`）日历页不渲染 `.zj-schedule-page-head` 且手机端仍保留，并运行 `npx tsx --test tests/ui/workspace.test.ts` 验证通过。
- [x] 2.2 在 `src/ui/styles/board.css` 的 `@container (max-width: 680px)` 块内复位 `.zj-desktop-card .zj-timeline`（`justify-content: flex-start`）、`.zj-desktop-card .zj-step:last-child`（`width: max-content; max-width: 194px; padding-right: 0`）与 `.zj-collection-empty`（`justify-self: start; width: auto`）；在 `tests/browser/edge-layout.spec.ts` 补充浏览器断言验证 `<= 680px` 窄桌面卡内单节点与空态左对齐且宽桌面（768/1024/1200/1366/1440px）末节点对齐不受影响，运行 `npx playwright test -c tests/browser/playwright.config.ts` 验证通过。

## 3. 手机卡片元数据节奏、配色变量与代码卫生

- [x] 3.1 在 `src/ui/styles/board.css` 将 `.zj-mobile-heading .zj-meta-line` 拆分为 `:not(:has(a, button))`（保持 `display: contents`）与 `:has(a, button)`（独立行 `flex-basis: 100%; margin-top: 2px; gap: 0 10px`），同时保持 `.zj-inline-link` 与「查看 JD」按钮 `>= 44×44px` 触控高度且不重叠；在 `tests/browser/edge-layout.spec.ts` 补充 390px / 320px 真浏览器用例验证短职位含「查看 JD」或原链接时公司与职位垂直间距不跳变、交互目标 `>= 44px` 且无横向溢出，并运行 Playwright 回归验证通过。
- [x] 3.2 在 `docs/design/tokens.css` 将浅色 `--zj-star` 调整为 `#C0851B`（对比 `#FFFEFA` 达 `>= 3:1`）并同步未启用的 `[data-theme="dark"]` 候选块为暖焦糖暗色变量（`#F0A37E` / `#E88F67` / `#422B22` / `#E58C65` / `#22140E`）；更新 `src/ui/styles/board.css` 两处旧圆角注释（底部面板 `14px`、弹窗 `10px / 12px`）；清理 `src/ui/components/job-timeline.ts` 无样式残留类名 `.zj-step-sub` 并保持时间线标题文本与可访问名称不变；运行 `npm run typecheck` 与 `npx tsx --test tests/ui/workspace.test.ts` 验证通过。

## 4. 全量回归验证

- [x] 4.1 确认未改动 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker/D1 后端且保留 `demo.html` / `schedule-demo.html` 演示能力；顺序运行 `npm run typecheck`、`npm test`、`npx playwright test -c tests/browser/playwright.config.ts`、`npx tsx --test tests/status-actions/feedback-banner-layout.spec.ts tests/status-actions/schedule-demo.spec.ts tests/status-actions/schedule-sync.spec.ts tests/status-actions/indexeddb-status-actions.spec.ts tests/status-actions/sites-status-actions.spec.ts` 与 `openspec validate --all --strict`，确认全部通过。

## Workflow follow-up

- 实施完成后交由主审会话进行代码审查与独立复测；确认无误后同步 `workspace-ux-consistency` 主规范并归档本变更。
