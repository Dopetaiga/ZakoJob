# 扎口Job · 前端一致性、无障碍与交互健壮性修正

## Why

全端前端审查发现，当前工作台在跨视图语义颜色、手机端字号与底部面板、卡面操作并发锁、键盘焦点管理以及部分设计文档规则之间存在偏差，影响日常高频使用与可访问性。本变更在不改动存储与领域接口的前提下，系统性修复已确认的 P0/P1/P2 前端体验缺陷并统一设计规范口径。

## What Changes

- **跨视图语义与文案对齐**：统一书面 Offer 答复期限在「近期安排」「岗位月历」「跨岗位时间线」中的琥珀色期限语义与「答复截至」文案；对齐文档间「本轮待面试」按钮数量与「补资料」触发条件口径。
- **双端卡片与横向时间线修复**：修复「仅链接但含地点/薪资/JD」岗位被隐藏元数据与「查看 JD」入口的问题；让手机共用时间线待面试时间使用 17px；修正桌面中等宽度与侧栏并排断点下操作列不覆盖时间线、已结束岗位重复菜单触发器、时间线「回到最新」跳位、超长节点文本防重叠，以及从日历/时间线跳回历史节点时被初始化重置滚动位置的问题。
- **手机底部面板与触控/焦点无障碍**：修复底部面板底边悬空 12px 与安全区适配，补齐打开聚焦、`aria-modal` 与 `inert`/Tab 隔离；将手机遗漏按钮与导航标签补齐至 44×44px 触控目标；为全量重绘组件与弹窗调用补全焦点保留与返回聚焦，补齐日历 `grid` ARIA 结构与隐藏文件输入 `tabIndex="-1"`。
- **并发防重与布局状态边界**：为卡面快捷动作与横幅刷新按钮增加防连点提交锁；修复宽桌面全隐藏模块时丢失月历入口、菜单长标题挤压、设置面板乐观成功提示与导入反馈时序问题；清理重复 `:hover` 规则、硬编码颜色/圆角变量及非演示用的遗留菜单/样式死代码。

## Capabilities

### New Capabilities

- `workspace-ux-consistency`: 规范工作台跨视图语义一致、时间线跳转定位稳定性、双端操作防重、44px 触控与键盘焦点闭环及设计变量严格对齐。

### Modified Capabilities

无（待主规范归档同步后合并；本变更与 [前端设计基底](../../../docs/design/DESIGN.md) 同步修订）。

## Impact

- 影响 `src/ui/` 共享焦点工具（`focus.ts`）、组件（`desktop-job-card.ts`、`mobile-job-card.ts`、`job-timeline.ts`、`progress-menu.ts`、`schedule-views.ts`、`agenda-section.ts`、`feedback-banner.ts`、`job-form-dialog.ts`、`step-form-dialog.ts`、`settings-about.ts`）、工作台控制（`app.ts`、`schedule-navigation.ts`）、样式表（`board.css`、`schedule.css`）及对应测试（后续视觉刷新提交 `f0e5fa8` 将双端身份区抽离至 `job-identity.ts` 并更新配色/圆角变量，保留本变更全部一致性与无障碍契约）。
- 涉及设计口径同步更新 [正式设计基底](../../../docs/design/DESIGN.md)、[前端设计](../../present-job-board/design.md) 与 [前端提案](../../present-job-board/proposal.md)。
- **不修改** `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker/D1 存储结构（"删除岗位以清空看板恢复导入"需跨存储契约，保留为后续独立领域/数据提案，本变更仅在设置导入区优化非空看板时的前置提示与可用性反馈）。
