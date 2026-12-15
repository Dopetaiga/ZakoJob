# Proposal

## Why

当求职者在同一家公司同时投递多个岗位（如不同部门或不同岗位方向）时，平铺列表会拉长页面并增加扫读成本。提供一个可选的「按公司分组」视图开关，在开启时将多岗位公司默认折叠为紧凑汇总行，既能保留默认平铺清单的零门槛体验，又能在多投同一公司时显著压缩浏览高度。

## What Changes

- **新增可选「按公司分组」开关**：在「岗位进展」控制栏（分类筛选条右侧）提供轻量开关按钮「按公司分组」（默认关闭，通过浏览器 `localStorage` 记住开关状态，不修改 D1 / IndexedDB 表结构与 JSON 备份格式）。
- **多岗位公司默认折叠、单岗位/缺公司名保持直出**：开启分组后，同一公司（去首尾空格、忽略大小写）存在 2 个及以上岗位时归并为公司分组并**默认折叠**，折叠头显示公司首字标、公司名、岗位数、状态摘要（如「2 跟进中 · 1 已结束」）与展开/收起图标；仅有 1 个岗位的公司及缺公司名的仅链接岗位直接平铺展示，不套多余折叠壳。
- **沿用统一排序与跨视图联动**：分组与单岗位按「含跟进中在前、全组已结束沉底 → 含星标优先 → 新投递在前」统一排序；从月历、跨岗位时间线或近期安排定位到已折叠公司内的岗位时，自动展开该公司分组并高亮定位；新建岗位归入某个多岗位公司时自动展开该公司分组，确保新投递立即可见。
- **双端视觉与无障碍一致**：桌面与手机均采用暖白细线风格与 44px 手机触控目标，分组头支持键盘操作、`aria-expanded` 与局部重绘焦点保持，展开后桌面卡仍保持与 4 列表头末节点对齐。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `workspace-ux-consistency`: 新增可选「按公司分组」开关、多岗位公司默认折叠、单岗位直出、分组排序、新建/日程定位自动展开以及无障碍焦点与手机触控约束。

## Impact

- 影响代码：`src/ui/types.ts`、`src/ui/format.ts`、`src/ui/components/job-identity.ts`（导出 `createCompanyMark` 供分组头复用）、`src/ui/components/desktop-job-card.ts`、`src/ui/components/mobile-job-card.ts`、`src/ui/workspace/app.ts`、`src/ui/styles/board.css`。
- 影响文档：`AGENTS.md`、`docs/design/DESIGN.md`。
- 影响测试：`tests/ui/workspace.test.ts` 与 `tests/browser/edge-layout.spec.ts` 新增分组折叠、排序、跨视图自动展开、焦点保持与双端布局回归测试。
- **明确不在范围内**：不修改 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker / D1 存储结构与备份协议；完整保留 `demo.html` / `schedule-demo.html` 与 `src/ui/demo/` 现有演示功能。
