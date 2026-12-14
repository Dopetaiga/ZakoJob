# 实施任务清单

## 1. 跨视图语义统一与设计文档同步

- [x] 1.1 在 `src/ui/components/schedule-views.ts` 将 `written_offer` / `答复期限` 的事件语气归类修正为琥珀色 `deadline`、月历摘要文案统一为「答复截至」，并更新 `tests/ui/schedule-events.test.ts` 或对应 UI 用例验证月历、时间线与近期安排颜色及文案一致。
- [x] 1.2 同步修订 `docs/design/DESIGN.md`、`openspec/changes/present-job-board/design.md` 与 `openspec/changes/present-job-board/proposal.md` 中关于「本轮待面试」卡面单按钮与「补资料」触发条件（缺公司或职位）的表述，消除文档间歧义。

## 2. 双端卡片、横向时间线与菜单修复

- [x] 2.1 修复 `src/ui/components/desktop-job-card.ts` 与 `src/ui/components/mobile-job-card.ts` 对「仅链接但含地点/薪资/JD」岗位的 `.zj-meta-line` 隐藏问题，避免无效 URL 产生空 `.zj-meta-line`，并统一仅链接主链接尾部图标为 `arrow-up-right`；补充 `tests/ui/workspace.test.ts` 用例验证。
- [x] 2.2 在 `src/ui/styles/board.css` 修正手机共用时间线待面试时间字号为 `var(--zj-time-size-mobile)`（17px）、桌面第 3 列操作区改为自适应不向左覆盖时间线、超长节点时间防与右侧重叠、`is-latest` 固定靠右、删除重复 `.zj-title-edit-btn:hover` 并修正 `.is-primary-action:hover` 对比度至 >= 4.5:1；清理无用样式与硬编码色值。
- [x] 2.3 在 `src/ui/components/progress-menu.ts` 与 `desktop-job-card.ts` 区分已结束岗位的「更正结果」与「更多」菜单触发器，为菜单头部 `headText` 与 `.zj-menu-title` 添加防溢出换行；清理非工作台/非演示使用的死代码并在 `tests/ui/workspace.test.ts` 校验按钮与菜单开关行为。
- [x] 2.4 解决 `src/ui/workspace/app.ts`（`handleScheduleSelect`）与 `src/ui/components/job-timeline.ts`（`syncAfterLayout`）跳转历史节点时的滚动竞态，并在 `src/ui/components/schedule-views.ts` 为跨岗位时间线窗口外仍有日程的行补充视觉引导；补充测试验证跳回早期节点时保持在目标节点视野。

## 3. 手机底部面板、44px 触控与焦点无障碍

- [x] 3.1 修复 `src/ui/styles/board.css` 中 `.zj-menu-sheet-backdrop` 与 `.zj-menu-sheet` 的底边悬空与安全区适配，并在 `src/ui/components/mobile-job-card.ts` 为底部面板补齐 `aria-modal="true"`、开窗聚焦首项、背景 `inert`/焦点隔离与 `update()` 清理。
- [x] 3.2 在 `src/ui/styles/board.css` 与 `src/ui/styles/schedule.css` 补齐手机端遗漏的 `44×44px` 触控目标（`.zj-view-tab`、`.zj-timeline-nav-btn`、`.zj-meta-line .zj-text-btn`、`.zj-st-job-btn`、`.zj-st-node`、`.zj-st-undated-chip`、`.zj-agenda-title-btn`、`.zj-dialog-heading .zj-icon-btn`、`.zj-feedback-dismiss`、`settings-about` 控件）与手机端设计变量圆角映射（`--zj-radius-card-mobile` / `--zj-radius-control-mobile`）；补充浏览器或布局测试验证。
- [x] 3.3 补全 `src/ui/workspace/app.ts` 全部弹窗入口的 `trigger` 返回聚焦；为 `schedule-navigation.ts`、`schedule-views.ts`、`settings-about.ts`、`desktop-job-card.ts` 与 `mobile-job-card.ts` 的局部重绘补充焦点保持/恢复；补齐日历 `role="row"`/`role="gridcell"` 语义与隐藏文件输入 `tabIndex = -1`，并在表单校验失败时聚焦对应输入项。

## 4. 并发防重、空隐藏兜底与异步状态边界

- [x] 4.1 在 `src/ui/workspace/app.ts` 与 `src/ui/components/feedback-banner.ts` 为同一岗位的卡面快捷命令与横幅「刷新查看」按钮增加提交/读取中防连点锁，并通过单元测试验证连续快速点击不重复发请求。
- [x] 4.2 修复 `src/ui/workspace/app.ts` 在 `>=1200px` 宽桌面隐藏全部开始页模块时月历入口丢失的问题，以及 `settings-about.ts` 恢复共用布局的乐观提示、非空看板导入前置提示、备份导入后 `refresh()` 失败反馈覆盖及部分读取失败提示拼接问题，并补充对应测试验证。

## 5. 全量回归验证

- [x] 5.1 运行 `npm run typecheck`、`npm test` 及前端浏览器验收测试（`npx playwright test -c tests/browser/playwright.config.ts` 与 `tests/status-actions/`、`tests/workspace-browser/` 相关用例），确认全部通过且无新回归。

## Workflow follow-up

- 已完成 `96f3945` 实现与 `f0e5fa8` 视觉刷新后的口径对齐、全量回归复核，同步 `workspace-ux-consistency` 主规范后归档。
