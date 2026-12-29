# 面试邮件离线样本与评测流程

本目录全部 15 封邮件均为测试编写，使用 2031 年的虚构场景（保留 v0.3 的 8 封基线 `mail-a`–`mail-h`，分开追加 v0.4 的 7 封扩展场景 `mail-i`–`mail-o`）。没有连接真实邮箱，也没有使用真实邮件、联系人或岗位。地址、链接和图片仅使用 `.example.test` 子域。将正文视为不可信文本，**不跟随链接、不加载图片、不执行 HTML 或 `<script>`**。

## 文件分工

| 文件 | 角色 | 说明 |
|---|---|---|
| [messages.json](messages.json) | 只读输入 | 15 封虚构邮件数组，每条含 `id`、`thread`、`direction`、`subject`、`from`、`sentAt`、`dateHeader`、`parts` |
| [expected.json](expected.json) | 独立人工金标 | 按 `id` 关联，仅供离线评分器对照，**严禁传给待测提取程序** |
| [baseline-predictions.json](baseline-predictions.json) | 一份虚构预测 | 由独立离线基线提取器仅读取 `messages.json`（stdin）生成，可随时复跑比对 |
| [EVAL-REPORT.md](EVAL-REPORT.md) | 离线评测报告 | 区分独立预测成绩、评分器自检与未测私有集缺口，仅记录统计、匿名编号与真实限制 |

## 样本覆盖

### v0.3 基线 8 封（`mail-a`–`mail-h`）

| 邮件 | 核对重点 | 分类 | 处理决定 |
|---|---|---|---|
| `mail-a`、`mail-b` | 同公司、同标题、不同岗位；分别使用北京时间与洛杉矶当地时间（发件头偏移均为 `+0800`），均未写轮次；多链接非首位入口（下标 2、1） | `invitation` | `propose` |
| `mail-c` | 满意度问卷复述 `mail-a` 的岗位与时间 | `survey` | `ignore` |
| `mail-d`、`mail-f` | 求职者发出的改期请求和追问（含引用历史） | `reschedule_request` / `clarification` | `ignore` |
| `mail-e`、`mail-g` | 同一线程的来信；原场次未明确，备选时间尚未确认 | `clarification` / `reschedule_request` | `review` |
| `mail-h` | 标题与邀请相同，正文说明为自动转发测试 | `forward_test` | `ignore` |

### v0.4 追加 7 封（`mail-i`–`mail-o`）

| 邮件 | 核对重点 | 分类 | 处理决定 |
|---|---|---|---|
| `mail-i` | **明确换入口**的改期确认（同 `thread-a`，旧链接失效，新入口下标 2；与 `mail-j` 同标题不同岗位） | `reschedule_confirmed` | `propose` |
| `mail-j` | **明确沿用**旧入口的改期确认（同 `thread-b`，洛杉矶时间，双表示正文，无新会议链接，`entryLinkIndex: null`） | `reschedule_confirmed` | `propose` |
| `mail-k` | **未说明入口**的改期确认（写明二面，仅含确认与须知链接，`entryLinkIndex: null`） | `reschedule_confirmed` | `propose` |
| `mail-l` | **线下现场面试**（写明一面与签到地址，含地图与确认链接，`format: "onsite"`，`entryLinkIndex: null`） | `invitation` | `propose` |
| `mail-m` | **纯 HTML** 富文本邀请（无 `text/plain`，含 `<script>`、表格、多图、落款、免责声明与 5 个锚点：确认/拒绝/改期/入会/调研，仅下标 3 为入口） | `invitation` | `propose` |
| `mail-n` | **重复投递**（与 `mail-a` 同线程、同正文，晚 6 分钟到达） | `duplicate_delivery` | `ignore` |
| `mail-o` | **迟到通知**（邮件到达时刻晚于面试开始时刻近 8 小时，不得直接登记） | `late_notification` | `review` |

只有 `decision: "propose"` 的 7 条候选带 `interview`（其中 4 条新邀请可用于预填往返测试，3 条改期确认需编辑原节点而非追加预填），其余均为 `null`。按 HTML 正文（移除注释、`<script>`、`<style>`）顺序对所有 `a[href]` 从 0 编号，`entryLinkIndex` 仅标记唯一合法的 HTTPS 会议入口；包住图片的锚点计一次，图片的 `src` 不计。确认、拒绝、改期、地图、指南与调研链接绝不能作为入会入口。

## 独立预测与离线评分接口

1. **通用本机离线基线提取器**（[scripts/interview-mail-baseline-extractor.mjs](../../../scripts/interview-mail-baseline-extractor.mjs)）
   - 仅使用 Node.js 标准库，零网络请求、零模型调用、不读取金标、不按 `id` 或样本定制答案。
   - **stdin**（或 `--input <file>`）：JSON 数组，每条 `{ id, thread, direction, subject, from, sentAt, dateHeader, parts: [{ type, text }] }`。
   - **stdout**：唯一 JSON 数组，每条 `{ id, classification, decision, interview: null | { company, position, date, time, timeZone, round, format, entryLinkIndex } }`。
2. **离线评分器**（[scripts/interview-mail-eval.mjs](../../../scripts/interview-mail-eval.mjs)）
   - 仅支持 `--predictions <file>` 与 `--extractor <script.mjs>`（直接调用 Node，无 shell 任意命令执行）。运行 `--extractor` 时只向子进程 stdin 传入只读输入 JSON，不暴露金标路径。
   - 评分输出（JSON 或 Markdown）**只包含统计数字、固定错误标签与匿名编号**，严禁输出正文、标题、发件人、公司、职位、日期时刻、时区、链接或未受信预测文本；匿名 ID 严格与输入列表一一对应，遇到非匿名 ID（如含邮箱域名的 `Message-ID`）自动脱敏为 `anon-001` 等匿名编号，且任何异常都不会在 stderr 中泄露 JSON 原文片段。

## 可复跑离线命令

在仓库根目录执行（纯离线，零网络请求）：

```sh
# 1. 单独运行本机离线基线提取器（stdin -> stdout，Linux / macOS / Git Bash）
node scripts/interview-mail-baseline-extractor.mjs < tests/fixtures/interview-mail/messages.json

# 1b. Windows PowerShell 建议使用 --input 或 cmd 重定向以避免编码转换
node scripts/interview-mail-baseline-extractor.mjs --input tests/fixtures/interview-mail/messages.json

# 2. 端到端隔离评测（只读输入 -> 独立预测 -> 对照金标评分，输出仅含统计与匿名编号）
node scripts/interview-mail-eval.mjs \
  --input tests/fixtures/interview-mail/messages.json \
  --expected tests/fixtures/interview-mail/expected.json \
  --extractor scripts/interview-mail-baseline-extractor.mjs \
  --format markdown

# 3. 仅评分已有预测文件（验证评分器可复跑）
node scripts/interview-mail-eval.mjs \
  --expected tests/fixtures/interview-mail/expected.json \
  --predictions tests/fixtures/interview-mail/baseline-predictions.json \
  --format json

# 4. 回归测试与类型检查
node --import tsx --test tests/sites/interview-mail-fixtures.test.ts
npm --offline run typecheck
```

## 边界说明

- [专项测试](../../sites/interview-mail-fixtures.test.ts)同时覆盖两类验证，并在报告中严格区分：
  1. **样本一致性、预填往返与评分器自检**：核对 15 封虚构样本结构、多链接下标、零网络请求，并用故意误判问卷、漏掉邀请、选错链接的构造预测确认评分器分别计错且无敏感信息泄漏。此类自检**不是**真实提取准确率。
  2. **独立预测评估**：用只读输入驱动无金标访问权限的离线基线提取器，产出独立预测后再评分。详细结果、历史误判与已知规则限制见 [EVAL-REPORT.md](EVAL-REPORT.md)。
- 私人真实样本评估**不在本公开仓库内执行或提交**；如需在用户授权的本机环境评测私有样本，可复用上述离线 CLI，在本地生成匿名统计后再汇总，禁止上传或提交私人原文。
