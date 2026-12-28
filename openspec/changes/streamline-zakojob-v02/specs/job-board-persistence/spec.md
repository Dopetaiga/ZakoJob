## REMOVED Requirements

### Requirement: 保存共用及分端的开始页偏好
**Reason**: 固定导航取代模块自定义。
**Migration**: 忽略布局偏好，保留岗位数据。

## ADDED Requirements

### Requirement: 固定工作台与时间存储

工作台 SHALL 按固定布局展示，忽略旧共用和分端模块偏好，保留岗位与备份。IndexedDB 固定 zakoujob-board 版本 1，站主使用 /api/session 与 /api/board/*。新增或修改的具体时刻须携带有效 IANA 时区，纯日期保持原精度。

#### Scenario: 升级自隐藏布局
- **WHEN** 原有岗位、时间和隐藏全部的偏好存在
- **THEN** 原岗位可继续操作，布局设置退出工作台，纯日期无零点。
