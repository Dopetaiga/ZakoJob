# Design

## Context

本设计对应 `group-jobs-by-company` 提案（动机与范围见 [proposal.md](proposal.md)，新增行为约束见 [workspace-ux-consistency/spec.md](specs/workspace-ux-consistency/spec.md)）。
工作台已完成 5 类粗粒度自动筛选与「活跃优先、星标优先、新投递置顶」排序。本次纯前端叠加可选「按公司分组」展示模式，不修改 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Worker / D1。

## Goals / Non-Goals

**Goals:**
- 提供轻量、默认关闭的「按公司分组」开关，使用 `localStorage`（带安全兜底）记住本机视图偏好。
- 将当前筛选结果中同公司（去首尾空格、忽略大小写）且数量 `>= 2` 的岗位归组并**默认折叠**，单岗位公司与缺公司名岗位保持直接平铺。
- 分组排序与平铺排序规则完全一致（活跃优先 → 星标优先 → 新投递在前），并在日程定位、新建岗位时自动展开对应分组。
- 桌面展开后的子卡片保持既有 4 列时间线末节点对齐，手机端分组头与开关均满足 `>= 44px` 触控目标且零整页横向溢出。

**Non-Goals:**
- 不将分组开关写入 D1 / IndexedDB 同步偏好或 JSON 备份文件。
- 不支持手动拖拽排序或自定义文件夹分组。
- 不改动 `demo.html` / `schedule-demo.html` 的既有默认展示与测试契约。

## Decisions

### 1. 纯函数分组与排序（`src/ui/types.ts`、`src/ui/format.ts`）
- **决策**：
  - 在 `src/ui/types.ts` 定义 `CompanyBoardEntry`：
    - `{ kind: 'single'; job: JobCardData }`
    - `{ kind: 'group'; key: string; company: string; jobs: JobCardData[]; activeCount: number; endedCount: number; hasStarred: boolean; allEnded: boolean }`
  - 在 `src/ui/format.ts` 新增 `normalizeCompanyGroupKey(company: string): string`（`company.trim().toLocaleLowerCase()`）与 `buildCompanyBoardEntries(jobs: readonly JobCardData[]): CompanyBoardEntry[]`：
    - 先对输入 `jobs` 调用 `sortJobsByStar(jobs)` 确保每个桶及组内均满足「跟进中在前、已结束沉底 → 星标优先 → 新投递在前」；
    - 统计非空 `normalizeCompanyGroupKey(job.company)` 的出现次数：出现次数 `>= 2` 的合并为 `'group'`，出现次数 `=== 1` 或公司名为空的保留为 `'single'`；
    - 对最终的 `CompanyBoardEntry[]` 按 4 桶稳定排序：`activeStarred` → `activeNormal` → `endedStarred` → `endedNormal`（其中 group 的活跃性为 `!allEnded`、星标性为 `hasStarred`，single 为 `job.result === null` 与 `job.starred`）。

### 2. 开关位置与本地偏好存储（`src/ui/workspace/app.ts`）
- **决策**：
  - 将 `.zj-category-bar` 与「按公司分组」开关按钮（`.zj-group-toggle-btn`，`aria-pressed`，`data-action="toggle-group-by-company"`，`data-focus-key="toggle-group-by-company"`）包在 `.zj-board-controls` 容器中（桌面同一行左右排布，手机可自动换行或独立紧凑行，保持 44px 触控）。
  - 通过 `localStorage` 键 `'zakojob.ui.groupByCompany'` 读写 `'1' | '0'`，全程 `try/catch` 兜底，在无 `localStorage` 的测试/无痕环境下安全回退为内存态（默认 `false`）。
  - 维护 `expandedCompanyKeys = new Set<string>()`，初始为空，因此开启分组时所有多岗位公司**默认折叠**。

### 3. 桌面与手机分组渲染（`job-identity.ts`、`desktop-job-card.ts`、`mobile-job-card.ts`、`board.css`）
- **决策**：
  - 从 `src/ui/components/job-identity.ts` 导出 `createCompanyMark(company: string)` 供公司分组头复用，保持首字标颜色与圆角完全一致。
  - 为 `createDesktopJobBoard` 与 `createMobileJobBoard` 的 options 新增可选参数：
    `groupByCompany?: boolean`、`expandedCompanyKeys?: ReadonlySet<string>`、`onToggleCompanyGroup?: (companyKey: string) => void`。
  - 未传或 `groupByCompany === false` 时行为与 DOM 结构 100% 保持原样（零影响现有单测与 `demo.html`）。
  - `groupByCompany === true` 时按 `buildCompanyBoardEntries(jobs)` 渲染：
    - `'single'` 渲染原卡片；
    - `'group'` 渲染 `.zj-company-group` 容器：
      - 头部按钮 `.zj-company-group-header`（`type="button"`、`aria-expanded`、`data-action="toggle-company-group"`、`data-company-key`、`data-focus-key="company-group:${entry.key}"`），展示首字标、公司名、可选星标小图标、`N 个岗位`、简短摘要（如 `2 跟进中 · 1 已结束` / `2 跟进中` / `2 已结束`）及展开/折叠箭头；
      - 展开时渲染 `.zj-company-group-body`，内含该公司的各张完整卡片（桌面保持与 `.zj-list-columns` 完全同宽、无额外水平 padding，确保展开后的卡片末节点左边缘依然与「最新进展」列头精确对齐！）。

### 4. 日程定位、新建岗位与焦点闭环
- **决策**：
  - `handleScheduleSelect(jobId, stepId)` 与 `agendaSection.onSelectJob(jobId)`：定位目标岗位时，若 `groupByCompany` 开启且目标岗位有非空公司名，自动 `expandedCompanyKeys.add(normalizeCompanyGroupKey(targetJob.company))` 再重新渲染并高亮定位。
  - `handleCommandOutcome` 新建岗位成功（`!exists`）：若 `groupByCompany` 开启且新岗位有非空公司名，自动 `expandedCompanyKeys.add(normalizeCompanyGroupKey(updatedCard.company))`，确保新建岗位立即可见。
  - `renderModules()` 既有 `captureFocusKey` / `restoreFocusKey` 自动覆盖 `toggle-group-by-company` 与 `company-group:${key}`，保证键盘切换开关或展开/收起分组后焦点不丢失。

## Risks / Trade-offs

- **[Risk] 桌面展开公司分组后，如果 `.zj-company-group-body` 加了左缩进或内边距，会破坏 4 列表头「最新进展」末节点对齐** → **Mitigation**：`.zj-company-group-body` 保持与 `.zj-desktop-list` 零水平缩进，改用分组容器顶部连贯头部 + 柔和左边框强调归属关系，并在 `edge-layout.spec.ts` 校验展开后末节点对齐。
- **[Risk] 手机 320px 宽度下「分类筛选条 + 按公司分组开关」可能产生横向溢出** → **Mitigation**：`.zj-board-controls` 在手机端纵向或换行排布，`.zj-category-bar` 独立横向滚动，`.zj-group-toggle-btn` 保持 `min-height: 44px` 且不溢出视口，在 `edge-layout.spec.ts` 覆盖 320px / 390px 断言。
