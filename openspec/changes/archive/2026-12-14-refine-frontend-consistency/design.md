# 前端一致性与无障碍修正 · 技术设计

## Context

本设计针对 `refine-frontend-consistency` 提案（动机与范围见 [proposal.md](proposal.md)，行为约束见 [workspace-ux-consistency/spec.md](specs/workspace-ux-consistency/spec.md)）。全端代码已具备完整业务实现，本次改动全部收口在 `src/ui/`、`docs/design/` 与 `openspec/changes/present-job-board/` 文档同步及对应测试，不修改领域模型（`src/domain/`）和双端存储契约（`src/data/contract.ts`、IndexedDB、Worker/D1）。

## Goals / Non-Goals

**Goals:**
- 修复跨视图语义分歧（Offer 答复期限色值与文案、文档表差异）与仅链接岗位元数据隐藏问题。
- 消除布局与滚动回归缺陷（手机时间线 17px、底部面板贴底、桌面 `<=850px` 按钮不溢出、从日程跳转历史节点不被 `syncAfterLayout` 拉回）。
- 达到移动端 44×44px 触控目标与弹窗/局部重绘的键盘焦点闭环，清理重复规则、硬编码变量和死代码。
- 补充卡面快捷操作与横幅刷新的并发防重。

**Non-Goals:**
- 不新增「删除岗位」或「清空看板后导入」的领域命令与数据库迁移（`JobCommand` 维持现有 8 类命令）。
- 不重做手机横向时间线之外的历史交互模式（`expand`/`swipe` 仅保留在 `src/ui/demo/` 演示对照需求范围内）。
- 不启用深色主题（仅避免新增硬编码色值破坏现有候选 token）。

## Decisions

### 1. 跨视图语义与设计口径统一
- **Offer 答复期限统一为琥珀色期限语义**：在 `src/ui/components/schedule-views.ts` 中，把 `getEventKindTone` 对 `written_offer` / `答复期限` 的返回值改为 `'deadline'`（而非 `'offer'`），并将 `formatCalendarEventSummary` 的文本从 `'Offer 答复期限'` 改为 `'答复截至'`，使月历、跨岗位时间线与 `deriveUpcomingAgenda` 一致。仅无期限的纯 Offer 展示才保留绿色语义（目前 `listScheduleEvents` 只投影带日期节点，因此书面 Offer 投影条目恒为期限）。
- **设计文档口径同步**：更新 `docs/design/DESIGN.md`、`openspec/changes/present-job-board/design.md` 与 `proposal.md`，明确：
  - 「本轮待面试」卡面直显「标记本轮已面」（单一主按钮，避免未面时误点推进）；其余跳步统一经「更多 → 登记其他进展」；
  - 「补资料」触发条件统一为「缺公司或职位（`!company || !position`）」。

### 2. 卡片元数据与布局溢出修复
- **仅链接岗位元数据可见**：仅贴链接但已填 `location`/`salary`/`jd` 的岗位在 `meta.childNodes.length > 0` 时渲染 `.zj-meta-line`，确保正常展示地点、薪资和「查看 JD」，同时避免无效 URL 产生空 `.zj-meta-line`；仅链接岗位的主链接尾部图标统一为 `arrow-up-right`。（原在 `desktop-job-card.ts` 与 `mobile-job-card.ts` 实现，后续视觉刷新 `f0e5fa8` 将双端身份区统一抽离至 `src/ui/components/job-identity.ts` 并保持相同契约。）
- **桌面操作区自适应列宽与按钮不覆盖**：`board.css` 初始实现将第 3 列改为 `minmax(128px, max-content)` / `<= 850px` 断点 `minmax(112px, max-content)` 并允许长文案折行；后续焦糖清单刷新 `f0e5fa8` 进一步演进为表头与卡片共享 `--identity-width` / `--latest-width` / `--actions-width` 并在 `<= 930px` / `<= 780px` 断点内垂直堆叠操作按钮，持续满足不向左压住 `.zj-timeline-shell`。
- **时间线超长节点防重叠**：`.zj-step-time` 允许在节点最大宽度约束下安全折行（`overflow-wrap: anywhere`），保持时间主体 `font-variant-numeric: tabular-nums`。
- **「回到最新」固定靠右与菜单长标题换行**：`.zj-timeline-nav-btn.is-latest` 添加 `margin-left: auto`；`createMoreMenu` 的 `headText` 添加 `min-width: 0`，`.zj-menu-title` 添加 `overflow-wrap: anywhere`。

### 3. 手机时间线字号、底部面板与日程跳转定位竞态
- **手机共用时间线字号**：在 `board.css` 为 `.zj-mobile-board .zj-step-time` 设置 `font-size: var(--zj-time-size-mobile);`（17px），历史已发生时间（`.is-past`）保持次要字号与中性色。
- **底部面板贴底与焦点/模态隔离**：
  - `.zj-menu-sheet-backdrop` 取消底边 `padding: 12px`（改为 `padding: 12px 0 0` 或仅水平按需留白，使 `.zj-menu-sheet` 的直角底边紧贴视口底部），`.zj-menu-sheet` 增加 `padding-bottom: calc(14px + env(safe-area-inset-bottom, 0px))`。
  - `mobile-job-card.ts` 打开 `sheet`（及 `inline`）菜单时设置 `aria-modal="true"`（sheet 模式），并将焦点移入菜单首按钮；当打开 `sheet` 时将列表容器设为 `inert`（或捕获焦点循环），保证 `Tab` 不穿出背幕；`mobileBoard.update()` 时同步清理失效菜单状态。
- **修复从日历/时间线跳转历史节点的滚动竞态**：
  - 为 `createJobTimeline` 与 `createDesktopJobBoard` / `createMobileJobBoard` 提供明确的目标节点定位机制（例如按 `locateTarget: { jobId, stepId }` 或 `locateStepInTimeline` 写入 `scrollStates` 目标偏移 / 标记 `skipInitialRestore`），使得 `handleScheduleSelect` 切回看板并定位早期节点时，紧随挂载的 `syncAfterLayout` 不会把 `scrollLeft` 重置回 `0`（最新端）。
- **跨岗位时间线窗口外提示**：在 `createScheduleTimelineView` 中，当某个 `datedJob` 的所有日期都落在当前 `[timelineWindowStart, rangeEnd]` 之外时，在该行或工具提示中给出可辨识线索（如「视野外有日程」/ 快捷跳至最近安排日期按钮），避免空行无从判断。

### 4. 无障碍、触控尺寸与焦点保持
- **全量补齐 44×44px 触控区**：在 `@media (max-width: 767px)`（及 `.zj-mobile-board`）下，统一将 `.zj-view-tab`、`.zj-timeline-nav-btn`、`.zj-meta-line .zj-text-btn`、`.zj-meta-line .zj-inline-link`、`.zj-st-job-btn`、`.zj-st-node`、`.zj-st-undated-chip`、`.zj-agenda-title-btn`、`.zj-dialog-heading .zj-icon-btn`、`.zj-feedback-dismiss`（宽高均 44px）、`.zj-scope-tab`、`.zj-module-row .zj-text-btn` 及演示模式下的辅助按钮调整为 `min-height: var(--zj-touch-target)`（图标按钮宽高 `44px`）。
- **局部重绘保留焦点 & 弹窗返回焦点**：
  - 抽离共享焦点工具 `src/ui/focus.ts`（`getActiveFocusElement`、`captureCardFocus`、`restoreCardFocus`、`captureFocusKey`、`restoreFocusKey`、`handleFocusTrapTab`）。
  - `app.ts` 中 `onRequestEditDetails`、`onInspectDetails`、`onRequestAddStep`、`onRequestEditStep` 接受或解析当前 `document.activeElement` / 传入 `trigger` 并交给各 Dialog `open*`，确保关闭后返回焦点。
  - `schedule-navigation.ts`（`navBar.update`）、`schedule-views.ts`（月历切月/选日/今日、时间线翻页）、`settings-about.ts`（范围切换/复选框/上下移动）在局部重绘后，通过 `data-focus-key` 保持键盘焦点不落回 `<body>`；`desktop-job-card.ts` / `mobile-job-card.ts` 在普通命令更新后若焦点仍在某张卡的动作/星标按钮上，按 `[data-job-id][data-action]` 恢复焦点。
  - 日历 `.zj-cal-grid` 补充 `role="row"` 包裹每 7 天及外层 `role="gridcell"` 语义，保证辅助技术可读。
  - `settings-about.ts` 隐藏的 `<input type="file" class="zj-sr-only">` 设置 `tabIndex = -1`。

### 5. 并发防重、菜单触发器去重与样式清理
- **操作防连点与刷新防重**：
  - `app.ts` 维护 `pendingJobIds: Set<string>`，对同一 `jobId` 的卡面快捷命令（星标、完成当前环节、直接推进、设置/清除结果）在上一笔未返回前拦截并发提交并标记 `aria-busy="true"`；
  - `app.ts` 通过 `activeRefresh` 合并进行中的刷新请求，导入确认时若存在旧刷新先等待旧刷新结束再触发新一轮 `refresh()`，并与 `feedback-banner.ts` 的 `setRefreshing(boolean)` 联动禁用刷新按钮。
- **「更正结果」与「更多」去重**：
  - `progress-menu.ts` 中，`correct-result` 按钮改用独立 `data-action="open-outcome-menu"`（打开精简 `createOutcomeMenu`），与 `data-action="open-more-menu"` 各自独立管理 `aria-expanded`、开关切换与返回聚焦。
- **全隐藏模块时宽桌面日历兜底**：
  - `app.ts` 中宽桌面（`inlineCalendar === true`）即使开始页模块全部隐藏，仍保留右侧「岗位月历」侧栏（左侧显示隐藏提示与设置入口），确保用户无需额外切换即可查看日历。
- **异步反馈修正 & 死代码清理**：
  - `settings-about.ts` 中「恢复沿用共用布局」等待 `await commitScopedLayout(null)` 成功后才展示成功提示；`jobCount > 0` 时保留「从文件导入」按钮可点击（维持存储层非空导入拒绝校验路径）并在入口处通过 `.zj-backup-limit-hint` 提前明示限制；`app.ts` 中 `handleImportBackup` 仅在后续 `refresh()` 也成功时才展示 `'备份已恢复'` 横幅；`refresh()` 仅在 `jobsRes.ok && prefsRes.ok` 时触发 `onRefreshAcknowledge`。
  - 清理 `board.css` 重复的 `.zj-title-edit-btn:hover`、硬编码 `#b3bac7`、零散硬编码圆角和未使用的样式类/死代码（`createProgressMenu`、`badgeIcon`）；补充 `.zj-menu-action.is-primary-action:hover` 背景对比度至 >= 4.5:1。

## Risks / Trade-offs

- **卡片高度与桌面操作列略增宽**：第 3 列使用 `minmax(112px, max-content)` 后，极端长自定义轮次名称的卡片会把该卡时间线略微收窄 → 仅针对长按钮生效，常规「标记二面已面」仍维持约 112–128px。
- **局部重绘焦点恢复依赖唯一选择器**：如「标记二面已面」保存后该按钮文案变为「收到下轮面试」，原按钮已不存在 → 当原 `data-action` 按钮消失时，将焦点平稳降级到同一张卡的下一顺位快捷按钮或「更多」按钮。
- **触控区扩大至 44px 对手机紧凑度的影响**：部分次要链接（如标题下方「查看 JD」）可用 `padding` / 伪元素或 `min-height: 44px; display: inline-flex; align-items: center` 达标，避免视觉行距过度膨胀。
