# Tasks

## 1. 桌面侧栏月历置顶

- [x] 1.1 修改 `src/ui/components/schedule-views.ts`（`createCalendarView` 统一按 `head, grid, agenda` 顺序挂载，移除 `busiestDay` 与 `--zj-agenda-rows` 占位）及 `src/ui/styles/schedule.css`（`.zj-calendar-view.is-sidebar .zj-cal-agenda` 改为上方细线分隔与自然高度滚动）；在 `tests/ui/workspace.test.ts` 与 `tests/browser/edge-layout.spec.ts` 补充断言验证 1200px+ 侧栏月历位于选中日安排之上且切换日期时月历顶边不偏移，运行对应测试验证通过。

## 2. 精简文案、外置「已挂」与手机按钮边线

- [x] 2.1 在 `src/ui/types.ts`、`src/ui/format.ts` 与 `src/ui/components/progress-menu.ts` 中精简卡面与菜单文案（「二面已面」「笔试完成」「笔试」「面试」「下轮面试」「OC」「书面 Offer」「答复期限」「其他进展」「补资料/编辑资料」「撤回X」「已挂」「已拒」），在 `getContextualJobActions` 为所有跟进中岗位（`result === null`）外置 `set-result-rejected`（「已挂」）按钮，并在 `createMoreMenu` 对跟进中岗位仅在「申请结果」分组保留「已拒」（已结束岗位仍保留「已挂 / 已拒 / 恢复跟进」）；保留完整读屏 `aria-label`。
- [x] 2.2 在 `src/ui/styles/board.css` 中恢复 `.zj-mobile-board .zj-card-action-btn` 清晰边框与水平内边距（`border: 1px solid var(--zj-line); padding: 6px 12px`），为主动作 `.is-primary` 与外置「已挂」`.is-danger` 提供明确视觉区分与高对比度，并复核桌面 `1440 / 1200 / 1024 / 768 / 680px` 与手机 `320 / 390px` 下多按钮（如「笔试 + 面试 + 已挂 + 更多」）不溢出、不压住时间线且手机触控 `>= 44px`。

## 3. 排序升级与粗粒度状态自动分类筛选

- [x] 3.1 升级 `src/ui/format.ts` 的 `sortJobsByStar` 为「跟进中在前、已结束沉底 → 组内星标优先 → 保留组内顺序」，并在 `src/ui/workspace/app.ts` 中将 `readBoard()` 读取结果倒序、新建岗位前插 `[updatedCard, ...jobs]`（编辑已有岗位保持原位），确保新投递/新建岗位排在顶部、已结束自动沉底；在 `tests/ui/workspace.test.ts` 补充排序与新增置顶/标记已挂沉底单测验证。
- [x] 3.2 在 `src/ui/types.ts` 与 `src/ui/format.ts` 实现 5 类互斥自动归类（`all` 全部、`applying` 投递中、`interviewing` 面试中含笔试及全部面试轮次、`offer` Offer、`ended` 已结束），在 `src/ui/workspace/app.ts` 与 `src/ui/styles/board.css` 渲染带计数的轻量 `.zj-category-bar`、空分类提示（含「查看全部」按钮）、切换分类焦点保持、从日程定位跨分类岗位时自动切回「全部」，以及手机端 44px 触控与零整页溢出；补充单测与 Playwright 浏览器断言验证。

## 4. 文档与测试全量同步及回归验证

- [x] 4.1 同步更新 `AGENTS.md`、`docs/design/DESIGN.md`、`docs/design/DESIGN-RATIONALE.md`、`openspec/changes/present-job-board/design.md` 与 `openspec/changes/present-job-board/proposal.md` 的口径描述，覆盖侧栏月历置顶、精简文案、手机按钮边框、「已挂」外置/「已拒」留菜单、新投递置顶与已结束沉底排序，以及 5 类粗粒度状态筛选。
- [x] 4.2 同步更新并补充 `tests/ui/workspace.test.ts`、`tests/browser/desktop.spec.ts`、`tests/browser/mobile.spec.ts`、`tests/browser/edge-layout.spec.ts`、`tests/status-actions/flows.ts`、`tests/status-actions/indexeddb-status-actions.spec.ts`、`tests/status-actions/sites-status-actions.spec.ts`、`tests/status-actions/schedule-sync.spec.ts`、`tests/workspace-browser/indexeddb-workspace.test.ts` 与 `tests/workspace-browser/sites-workspace.test.ts`。
- [x] 4.3 确认未改动 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker / D1 存储结构且保留 `demo.html` / `schedule-demo.html` 与 `src/ui/demo/` 演示能力；顺序运行 `npm run typecheck`、`npm test`、`npx playwright test -c tests/browser/playwright.config.ts`、`npx tsx --test tests/status-actions/feedback-banner-layout.spec.ts tests/status-actions/schedule-demo.spec.ts tests/status-actions/schedule-sync.spec.ts tests/status-actions/indexeddb-status-actions.spec.ts tests/status-actions/sites-status-actions.spec.ts` 与 `openspec validate --all --strict`，确认全部通过。

## Workflow follow-up

- 实施完成后交由主审会话进行代码审查、独立复测与最新实景样式预览，经用户确认后再同步主规范、归档、提交并同步外部仓库/站点。
