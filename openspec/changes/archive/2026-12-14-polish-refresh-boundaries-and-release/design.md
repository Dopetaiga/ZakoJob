# Design

## Context

本设计针对 `polish-refresh-boundaries-and-release` 变更（动机与范围见 [proposal.md](proposal.md)，新增行为约束见 [workspace-ux-consistency/spec.md](specs/workspace-ux-consistency/spec.md)）。
在 `f0e5fa8` 视觉刷新与 `951b268` / `5329c0c` 文档更新之后，全端功能与测试基线均已通过，但存在若干高确定性的样式边界、导航重复与开源发布缺口。本变更全部收口在前端样式、少量视图渲染条件、设计变量与仓库发布元数据，不触及领域逻辑和持久化存储。

## Goals / Non-Goals

**Goals:**
- 补齐 MIT `LICENSE` 与 `package.json` 许可声明，消除 `README.md` 死链。
- 修复 4 处已实测复现的视觉与交互边界（侧栏日程 hover 对比、窄桌面日历页重复返回头栏、`<= 680px` 窄桌面容器右偏移、手机卡片含链接/JD 时的基线跳变）。
- 清理滞后注释与无样式类名，补足星标图形 `>= 3:1` 对比度，并让未启用的候选暗色 token 与暖焦糖主题色系保持一致。
- 补充单元与真实浏览器（Edge / Playwright）回归用例防止再次退化。

**Non-Goals:**
- 不修改 `src/domain/`、`src/data/contract.ts`、IndexedDB 或 Cloudflare Worker / D1 后端存储。
- 不启用或正式交付深色主题（仅更新 `[data-theme="dark"]` 候选块色值，保留未验证注释）。
- 不改动 `demo.html` / `schedule-demo.html` 与 `src/ui/demo/` 既有交互功能。
- 不改变普通无链接/无 JD 手机卡片（如 `docs/images/board-mobile.png`）的现有紧凑排版。

## Decisions

### 1. 仓库开源许可与包元信息
- **决策**：在仓库根目录新增标准 MIT `LICENSE` 文件（版权行：`Copyright (c) 2026 Dopetaiga`，与 Git 历史作者及 `README.md` 仓库地址一致）；在 `package.json` 补充 `"license": "MIT"`，同时**保留 `"private": true`**。
- **理由与取舍**：ZakoJob 是独立部署/本地运行的 Web 应用，不是待发布到 npm registry 的库包；保留 `"private": true` 可避免误执行 `npm publish`，而 `"license": "MIT"` + 根目录 `LICENSE` 可使仓库和工具链准确识别开源协议，并修复 `README.md:83` 指向 `/blob/main/LICENSE` 的链接。

### 2. 侧栏日程悬停表面色对齐 `--zj-subtle`
- **决策**：在 `src/ui/styles/schedule.css` 中，将 `.zj-schedule-event-btn:hover` 的背景从 `var(--zj-soft)`（`#F6F4EE`）调整为 `var(--zj-subtle)`（`#EFECE4`）。
- **理由与取舍**：看板页底色 `--zj-board-bg` 为 `#F6F3EC`，`--zj-soft` 与之仅差 1~2 阶 RGB 几乎不可见；`--zj-subtle` 已用于 `.zj-cal-cell:hover .zj-cal-day-num` 及日历翻页按钮悬停态，在 `#F6F3EC`（看板侧栏）和 `#FFFEFA`（独立日历页）上均有清晰且柔和的反馈，同时文本对比度仍维持 `>= 4.64:1`。

### 3. 窄桌面（768–1199px）日历页与时间线页统一隐藏页内返回头栏
- **决策**：在 `src/ui/workspace/app.ts` 的 `!inlineCalendar && navState.activePage === 'calendar'` 分支中，将 `page.append(createSchedulePageHeader(() => switchPage('board')))` 改为仅在 `activeDevice === 'mobile'` 时执行，与 `navState.activePage === 'timeline'` 分支保持完全一致。
- **理由与取舍**：768–1199px 桌面宽度下，`navBar` 始终位于顶栏并完整展示「岗位 / 日历 / 时间线」三标签；手机端（`<= 767px`）导航位于底部，页面顶部的「← 返回岗位看板」仍有快速回退价值。统一判断条件后可消除桌面端冗余导航且不影响手机端和现有 `schedule-sync` / `schedule-demo` 用例（需检查既有测试是否依赖 1024px 日历页返回按钮，如有则同步核实）。

### 4. `@container (max-width: 680px)` 桌面卡折行复位左对齐
- **决策**：在 `src/ui/styles/board.css` 的 `@container (max-width: 680px)` 块内补充：
  - `.zj-desktop-card .zj-timeline { justify-content: flex-start; }`
  - `.zj-desktop-card .zj-step:last-child { width: max-content; max-width: 194px; padding-right: 0; }`
  - `.zj-collection-empty { justify-self: start; width: auto; }`
- **理由与取舍**：宽桌面对齐末节点依赖 4 列表头 `.zj-list-columns`；当容器 `<= 680px` 时表头已 `display: none` 且时间线折至第二行跨满整卡，继续右对齐反而制造大片左侧空白。复位后单节点、多节点与空态均从左侧自然展开，且不影响 `> 680px`（含 768 / 1024 / 1200 / 1366 / 1440px）的末节点对齐断言。

### 5. 手机卡片使用 `:has(a, button)` 区分纯文本元数据与含交互元数据
- **决策**：在 `src/ui/styles/board.css` 中，将 `.zj-mobile-heading .zj-meta-line { display: contents; }` 细化为：
  - `.zj-mobile-heading .zj-meta-line:not(:has(a, button)) { display: contents; }`（纯地点/薪资继续与职位同行，像素级保留当前手机排版）；
  - `.zj-mobile-heading .zj-meta-line:has(a, button) { flex-basis: 100%; margin-top: 2px; gap: 0 10px; }`（包含原链接或「查看 JD」时独立成行）。
- **理由与取舍**：
  - 备选方案是对 `.zj-text-btn` / `.zj-inline-link` 加负垂直外边距（如 `margin-block: -10px`），但在原链接较长折成两行时会导致相邻 44px 触控区重叠 20px、引发误触。
  - 采用 `:has(a, button)`（与项目 `board.css` / `schedule.css` 既有 `:has()` 用法一致）无需改动 DOM 结构，既完整保留普通卡片紧凑排布，又彻底避免 44px 交互按钮抬高 `.zj-mobile-role` 基线，且各交互控件触控区互不重叠。

### 6. 配色微调、候选暗色变量同步与代码/注释卫生
- **决策**：
  - `docs/design/tokens.css`：将浅色 `--zj-star` 从 `#D49A32`（`2.46:1`）微调为 `#C0851B`（对 `#FFFEFA` 对比度 **`3.15:1`**，保持温暖金色且满足 WCAG 1.4.11 非文本图形 `>= 3:1`）。
  - `docs/design/tokens.css`：将未启用的 `[data-theme="dark"]` 候选块同步为暖焦糖暗色变量（`--zj-accent: #F0A37E`、`--zj-accent-mark: #E88F67`、`--zj-accent-bg: #422B22`、`--zj-primary-fill: #E58C65`、`--zj-primary-ink: #22140E`，实测文本对比度均 `>= 6.1:1`），保留 `Candidate only` 注释且不启用暗色切换。
  - `src/ui/styles/board.css`：修正两处旧圆角注释（底部面板顶部圆角改为 `14px`、弹窗改为 `10px / 12px`）。
  - `src/ui/components/job-timeline.ts`：清理无样式规则且无任何测试引用的 `.zj-step-sub` 包裹元素（直接拼接 `parts.substatus` 到 `titleEl.textContent`，不改变文本输出与可访问名称）。

## Risks / Trade-offs

- **[Risk] 既有测试可能在 768–1199px 桌面宽度下点击了日历页的 `.zj-schedule-back-btn`** → **Mitigation**：实施前检索 `tests/` 中所有 `.zj-schedule-back-btn` / `返回岗位看板` 用例，确认只用于手机端或按规范更新对应测试。
- **[Risk] 清理 `.zj-step-sub` 节点后若有测试依赖 `titleEl.childNodes` 结构可能受影响** → **Mitigation**：已检索全仓仅 `job-timeline.ts:75` 出现一次，实施后通过 `npm test` 与全量 Playwright 套件验证节点标题与文本内容断言全部通过。
- **[Risk] 手机卡片含原链接+JD 独立成行后，在极窄 320px 下长链接折行需防横向溢出** → **Mitigation**：保留 `.zj-inline-link` 的 `max-width: 100%; overflow-wrap: anywhere`，并在 `edge-layout.spec.ts` 新增 320px / 390px 含链接与 JD 的手机卡片回归断言（验证间距无跳变、触控 `>= 44px` 且无横向溢出）。
