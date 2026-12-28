# ZakoJob v0.2

## Why
个人看板需要稳定的访问地址和统一的 Agent 安装步骤。日常操作围绕跟进岗位和处理日程，旧模块布局和重复入口增加了切换成本。

## What Changes
- 固定本机地址，统一安装指南，增加独立引导页。
- **BREAKING** 取消自定义首页与旧导航，岗位和日程为主入口，资料与历史集中到详情。个人岗位记录保留。
- **BREAKING** 删除 Agent board 别名，统一写入时间精度与时区。预填等待确认，结果支持撤销。

## Capabilities
### New Capabilities
- 无
### Modified Capabilities
- `sites-release-automation` 统一安装、更新与验证
- `agent-mail-automation` 固定 API 和预填处理
- `job-board-persistence` 固定存储、布局重置与时间约定
- `job-board-workspace` 两页导航与详情
- `job-schedule` 日程子视图与定位
- `workspace-ux-consistency` 跟进筛选、撤销与焦点

## Impact
涉及 Vite、Worker、静态版和私有站共用 UI、自动化文档与回归测试。开发使用隔离数据。
