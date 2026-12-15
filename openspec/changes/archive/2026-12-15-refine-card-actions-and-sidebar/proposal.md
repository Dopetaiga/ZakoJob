# Proposal

## Why

线上真机肉眼走查与日常使用反馈暴露出六处高频体验痛点：宽桌面右侧栏将随日期变动的「安排任务线」放在固定尺寸的「月历」上方，导致视觉重心倒置；手机端卡面动作按钮缺少边线，难以识别为按钮；卡面与菜单按钮文案存在「标记」「收到」「（招聘方结束）」等冗余前后缀；高频「已挂」操作藏在菜单内；新投递岗位排在列表底部且已结束岗位混在活跃岗位中；随着投递数量增多，缺少轻量的粗粒度状态分类筛选。

## What Changes

- **桌面侧栏月历置顶**：宽桌面（1200px+）右侧栏改为先固定展示「岗位月历」，下方再自然展开与滚动「选中日安排任务线」。
- **手机端动作按钮恢复清晰边线**：为 `.zj-mobile-board .zj-card-action-btn` 恢复可见边框与水平内边距，清晰区分主进展按钮与低饱和红「已挂」按钮，保持 `>= 44×44px` 触控高度。
- **统一精简卡面与菜单冗余文案**：去掉「标记」「收到」「添加」「（招聘方结束）」「（我主动拒绝）」等冗余前后缀（如「二面已面」「笔试完成」「笔试」「面试」「下轮面试」「OC」「书面 Offer」「答复期限」「其他进展」「补资料/编辑资料」「撤回X」「已挂」「已拒」），在读屏 `aria-label` 中保留完整语义。
- **「已挂」外置卡面、「已拒」留置菜单内**：所有跟进中岗位（`result === null`）在桌面与手机卡面直接显示低饱和红「已挂」快捷按钮；「已拒」留在「更多」菜单的「申请结果」分组中；已结束岗位卡面保留「恢复跟进」与「更正结果」。
- **列表排序升级（新投递在上、已结束沉底）**：纯前端统一排序为「跟进中在前、已结束沉底 → 组内星标优先 → 同组内新投递/新建岗位在上方」，不修改 D1 / IndexedDB 表结构。
- **粗粒度状态自动分类筛选**：在「岗位进展」标题行下方新增轻量分类条，按最新状态自动归入 5 个互斥分类：`全部`（默认）、`投递中`（仅收藏/已投递）、`面试中`（笔试及任意轮次面试）、`Offer`（OC/书面 Offer）、`已结束`（已挂/已拒），每项带计数；从日程定位到被当前分类过滤掉的岗位时自动切回「全部」。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `workspace-ux-consistency`: 更新宽桌面侧栏顺序、手机按钮可见边线、精简文案口径、卡面外置「已挂」/菜单保留「已拒」、新投递置顶与已结束沉底排序，以及粗粒度 5 类自动状态筛选规范。

## Impact

- 影响代码：`src/ui/types.ts`、`src/ui/format.ts`、`src/ui/components/progress-menu.ts`、`src/ui/components/schedule-views.ts`、`src/ui/workspace/app.ts`、`src/ui/styles/board.css`、`src/ui/styles/schedule.css`。
- 影响文档：`AGENTS.md`、`docs/design/DESIGN.md`、`docs/design/DESIGN-RATIONALE.md`、`openspec/changes/present-job-board/design.md`、`openspec/changes/present-job-board/proposal.md`。
- 影响测试：`tests/ui/workspace.test.ts`、`tests/browser/`、`tests/status-actions/`、`tests/workspace-browser/` 既有文案/排序断言同步及新行为回归测试。
- **明确不在范围内**：不修改 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker / D1 存储结构；保留 `demo.html` / `schedule-demo.html` 与 `src/ui/demo/` 演示功能。
