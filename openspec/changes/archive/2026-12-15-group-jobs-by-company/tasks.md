# Tasks

## 1. 分组纯逻辑与公司标记复用

- [x] 1.1 在 `src/ui/types.ts` 新增 `CompanyBoardEntry` 类型，在 `src/ui/format.ts` 实现 `normalizeCompanyGroupKey` 与 `buildCompanyBoardEntries`（同公司去空格忽略大小写且数量 `>= 2` 归组，单岗位与缺公司名保持直出，按活跃优先 → 星标优先 → 新投递在前稳定排序），并从 `src/ui/components/job-identity.ts` 导出 `createCompanyMark`；在 `tests/ui/workspace.test.ts` 补充纯函数分组与排序单测并运行通过。

## 2. 双端公司折叠分组组件与工作台联动

- [x] 2.1 扩展 `src/ui/components/desktop-job-card.ts` 与 `src/ui/components/mobile-job-card.ts` 支持 `groupByCompany`、`expandedCompanyKeys` 与 `onToggleCompanyGroup`，渲染默认折叠的 `.zj-company-group`（含首字标、公司名、星标标识、岗位数、状态摘要、展开箭头与 `aria-expanded` / `data-focus-key`），展开时渲染子卡片且不破坏桌面 4 列表头末节点对齐。
- [x] 2.2 在 `src/ui/workspace/app.ts` 新增「按公司分组」开关（`.zj-group-toggle-btn`，默认关闭，经 `localStorage` 键 `zakojob.ui.groupByCompany` 持久化并做安全兜底）、`expandedCompanyKeys` 状态管理，以及日程定位（月历/时间线/近期安排）与新建岗位归入折叠公司时的自动展开联动；在 `src/ui/styles/board.css` 补充桌面与手机（320px/390px 44px 触控与零整页溢出）样式。

## 3. 文档同步、自动化测试与全量回归

- [x] 3.1 同步更新 `AGENTS.md` 与 `docs/design/DESIGN.md`，补充可选「按公司分组（多岗位默认折叠）」交互说明。
- [x] 3.2 在 `tests/ui/workspace.test.ts` 与 `tests/browser/edge-layout.spec.ts` 补充单测与真实浏览器用例，覆盖：默认关闭与开启持久化、多岗位默认折叠与点击展开/收起、单岗位与缺公司名不套折叠壳、全组已结束沉底排序、从月历定位折叠公司岗位自动展开、新建岗位归入折叠公司自动展开、键盘焦点保持、桌面展开末节点对齐与 320px/390px 手机 44px 触控零溢出。
- [x] 3.3 确认未改动 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker / D1 后端存储且保留 `demo.html` / `schedule-demo.html` 演示功能；顺序运行 `npm run typecheck`、`npm test`、`npx playwright test -c tests/browser/playwright.config.ts`、`npx tsx --test tests/status-actions/feedback-banner-layout.spec.ts tests/status-actions/schedule-demo.spec.ts tests/status-actions/schedule-sync.spec.ts tests/status-actions/indexeddb-status-actions.spec.ts tests/status-actions/sites-status-actions.spec.ts` 与 `openspec validate --all --strict`，确认全部通过。

## Workflow follow-up

- 实施完成后回报主审会话进行代码审查、独立复测与实景样式展示，确认无误后再归档、提交并统一更新 GitHub 主仓库与私有 Codex Site。
