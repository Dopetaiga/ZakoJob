# Design

## Context

本设计对应 `refine-card-actions-and-sidebar` 提案（动机与范围见 [proposal.md](proposal.md)，新增行为约束见 [workspace-ux-consistency/spec.md](specs/workspace-ux-consistency/spec.md)）。
本次全部改动集中在 `src/ui/`、`docs/design/`、`AGENTS.md`、`openspec/changes/present-job-board/` 文档与既有测试适配，不涉及 `src/domain/` 或 `src/data/` 持久化契约变更。

## Goals / Non-Goals

**Goals:**
- 将宽桌面侧栏改为「月历在上、选中日安排任务线在下」，稳定月历位置并去除顶部空白占位。
- 为手机端卡面动作按钮恢复清晰边框与内边距，并以低饱和红样式区分外置「已挂」按钮。
- 全端统一精简卡面与菜单按钮文案，在 `aria-label` 中保留完整无障碍语义。
- 在所有跟进中岗位卡面直接外置「已挂」按钮，将低频「已拒」留在「更多」菜单内。
- 在纯前端层实现「跟进中在前、已结束沉底 → 组内星标优先 → 新投递/新建在上」排序，零存储迁移成本。
- 新增 5 个互斥的粗粒度状态自动分类筛选标签（`全部` / `投递中` / `面试中` / `Offer` / `已结束`），笔试归入「面试中」。

**Non-Goals:**
- 不修改领域状态机、`JobCommand` 类型、IndexedDB 或 Cloudflare Worker / D1 存储逻辑。
- 不做自定义标签或新建表单额外分类字段（保持零维护自动归类）。
- 不改变「笔试截止」「答复截至」等期限语义标签与现有焦糖暖白状态色系。
- 不改动 `demo.html` / `schedule-demo.html` 与 `src/ui/demo/` 的演示能力。

## Decisions

### 1. 宽桌面侧栏顺序改为「月历在上、选中日安排在下」
- **决策**：
  - 在 `src/ui/components/schedule-views.ts` 的 `createCalendarView` 中，统一按 `root.append(head, grid, agenda)` 挂载，移除 `busiestDay` 与 `--zj-agenda-rows` 占位计算。
  - 在 `src/ui/styles/schedule.css` 中，`.zj-calendar-view.is-sidebar .zj-cal-agenda` 改为 `border-top: 1px solid var(--zj-line); padding-top: 18px;`，移除 `border-bottom`、`grid-template-rows` 固定行高与 `@media (max-height: ...)` 的 `--visible-events` 规则，由外层 `.zj-workspace-calendar`（`position: sticky; top: 0; max-height: 100dvh; overflow-y: auto;`）统一滚动。

### 2. 手机端卡面动作按钮恢复清晰边框与视觉区分
- **决策**：
  - 在 `src/ui/styles/board.css` 中，将 `.zj-mobile-board .zj-card-action-btn` 从 `padding: 6px 3px; border: 0;` 恢复为 `padding: 6px 12px; border: 1px solid var(--zj-line); background: var(--zj-panel);`（保持 `min-height: var(--zj-touch-target)` = `44px` 与 `border-radius: var(--zj-radius-control-mobile)`）。
  - 为主动作按钮 `.zj-card-action-btn.is-primary` 提供清晰焦糖描边与高对比文字（`color: var(--zj-accent); border-color: color-mix(in srgb, var(--zj-accent) 34%, var(--zj-line));`，悬停进入 `var(--zj-accent-bg)`），为外置「已挂」按钮 `.zj-card-action-btn.is-danger` 设置 `color: var(--zj-red-text); border-color: color-mix(in srgb, var(--zj-red) 35%, var(--zj-line));`，悬停进入 `var(--zj-red-bg)`。

### 3. 统一精简卡面与菜单冗余文案
- **决策**：
  - **卡面动作（`src/ui/format.ts`）**：`已投递`、`笔试`、`面试`、`笔试完成`、`${round}已面`（如 `二面已面`）、`下轮面试`、`OC`、`书面 Offer`、`答复期限`、`已挂`、`恢复跟进`、`更正结果`。`getCompleteActionLabel` 同步返回 `${round}已面` 与 `笔试完成`。
  - **「更多」与「结果」菜单（`src/ui/components/progress-menu.ts`）**：`其他进展`、`答复期限`、`撤回${primary}`、`补资料` / `编辑资料`、`已挂`（`aria-label="已挂，招聘方结束"`）、`已拒`（`aria-label="已拒，我主动拒绝"`）；副标题精简为 `${formatStepInlineText(latestStep)}` / `已挂` / `已拒` / `未登记进展`。

### 4. 「已挂」外置卡面、「已拒」留置菜单内
- **决策**：
  - 在 `src/ui/types.ts` 的 `ContextualQuickAction` 中新增 `{ kind: 'set-result'; actionId: 'set-result-rejected'; result: 'rejected'; label: '已挂'; primary: false; danger: true }`。
  - `getContextualJobActions(job)` 在 `job.result === null` 时于常规进展按钮后追加该「已挂」动作；`createCardActionsGroup` 渲染带 `is-danger` 类与 `data-action="set-result-rejected"`、`aria-label="已挂 · ${displayName}"` 的按钮并调用 `callbacks?.onSetResult?.(job, 'rejected')`（复用既有 `pendingJobIds` 防连点锁）。
  - `createMoreMenu` 中，跟进中岗位（`!ended`）的「申请结果」分组仅保留「已拒」，避免与卡面外置「已挂」重复；已结束岗位（`ended`）保留「已挂」「已拒」「恢复跟进」以便更正。

### 5. 列表排序升级：跟进中在前、已结束沉底、星标优先、新投递在上
- **决策**：
  - **新投递在上（`src/ui/workspace/app.ts`）**：
    - `readBoard()` 从 `store.listJobs()` 读取旧→新列表后通过 `.reverse()` 转为新→旧存入 `jobs`；
    - `handleCommandOutcome()` 确认新增岗位（`!exists`）时前插 `[updatedCard, ...jobs]`，更新已有岗位时保持原位不跳动。
  - **活跃优先 + 星标优先（`src/ui/format.ts` 的 `sortJobsByStar`）**：
    - 保持现有函数名 `sortJobsByStar` 兼容全部调用方与测试，内部按 4 个稳定桶拼接：`activeStarred` → `activeNormal` → `endedStarred` → `endedNormal`（桶内保留原顺序，工作台中即新投递在上）。
- **理由**：零改动 D1/IndexedDB 存储与导出备份格式，对线上已有 3 条及后续新增岗位立即生效。

### 6. 粗粒度状态自动分类筛选（5 类互斥，笔试归入「面试中」）
- **决策**：
  - 在 `src/ui/types.ts` 新增 `JobCategoryFilter = 'all' | 'applying' | 'interviewing' | 'offer' | 'ended'`。
  - 在 `src/ui/format.ts` 新增纯函数 `getJobCategory(job: JobCardData): Exclude<JobCategoryFilter, 'all'>` 与 `filterJobsByCategory(jobs, category)`：
    - `job.result !== null` → `'ended'`（已结束：已挂 / 已拒）
    - 最新节点为 `oc` 或 `written_offer` → `'offer'`（Offer）
    - 最新节点为 `assessment` 或 `interview` → `'interviewing'`（面试中：笔试及全部面试轮次，不区分待完成/已完成或待面/已面）
    - 无节点或最新节点为 `applied` → `'applying'`（投递中：仅收藏 / 已投递）
  - 在 `src/ui/workspace/app.ts` 维护当前页筛选状态 `activeCategoryFilter: JobCategoryFilter = 'all'`：
    - 仅当 `jobs.length > 0` 时在「岗位进展」标题行下方渲染轻量 `.zj-category-bar`（`role="tablist"` 或 `role="group"` + `aria-pressed`，按钮带 `data-focus-key="category:${id}"` 与分类计数，切换后保留焦点）。
    - 当 `filteredJobs.length === 0` 且 `jobs.length > 0` 时展示简洁空分类提示（`当前分类暂无岗位` + `查看全部` 按钮）。
    - 当 `handleScheduleSelect(jobId, stepId)` 从月历或跨岗位时间线跳转回看板时，若目标岗位不在当前 `activeCategoryFilter` 中，自动将 `activeCategoryFilter` 重置为 `'all'` 再定位高亮。
    - 手机端 `.zj-category-bar` 支持自身横向滚动（`overflow-x: auto; scrollbar-width: none`），每个标签 `min-height: var(--zj-touch-target)`（44px），保证零整页横向溢出。

## Risks / Trade-offs

- **[Risk] 既有大量单测与端到端测试断言旧按钮文案（如 `标记二面已面`、`标记笔试已完成`、`收到下轮面试`、`登记其他进展`）及旧列表顺序** → **Mitigation**：逐文件同步更新 `tests/ui/workspace.test.ts`、`tests/browser/`、`tests/status-actions/`、`tests/workspace-browser/`，并跑通全部套件。
- **[Risk] 已投递状态卡面同时有「笔试」「面试」「已挂」「更多」四个控件，窄桌面与 320px 手机需防拥挤或溢出** → **Mitigation**：按钮文案已大幅精简（2~4 字），配合 `flex-wrap: wrap` 与 `edge-layout.spec.ts` 新增 320px / 390px / 1200px / 1440px 布局与边框断言验证零溢出、零覆盖时间线。
