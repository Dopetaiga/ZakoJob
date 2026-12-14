# 部署私有 ZakoJob

如果你在电脑上整理投递记录，出门面试时想用手机查时间，可以把 ZakoJob 部署到自己的 Codex Site。两端使用同一个站点地址和站主账号。岗位和布局保存在站点的 D1 数据库里。

只在一台设备上使用时，按 [README](../README.md#本地运行) 启动本地版即可。

## 首次部署

准备一个支持 Sites 发布的 Codex 环境，以及已完成 `npm ci` 的项目副本。为站点单独保留这个部署副本，后续更新会继续用到它。

### 1. 创建站点

用 Sites 的 `create_site` 创建仅站主可访问的站点。将返回的项目 ID 填入部署副本的 [托管配置](../.openai/hosting.json)，保留 D1 绑定名 `DB`。

```json
{
  "project_id": "<本站点的项目 ID>",
  "d1": "DB",
  "r2": null
}
```

每个站点使用独立的数据库。项目 ID、站点源码仓库地址和站主配置只留在部署环境中。临时 Git 凭据通过标准输入交给 Sites 工具，避免写入命令行或文件。

### 2. 构建并发布

在部署副本的项目根目录运行以下命令。

```sh
npm run build:sites
```

构建结果包括前端资源 `dist/client/` 和 Worker 入口 `dist/server/index.js`。普通静态构建也会重写 `dist/`，打包前请确认这两个路径都存在。

用 Sites 的 `site-workflow` 将源码推送到该站点的专属仓库并打包。保留 [drizzle](../drizzle/) 目录，平台会按迁移记录创建或更新数据表。将工具返回的 `project_id`、`commit_sha` 和同一次构建的 `archive` 交给 `save_version_and_deploy_private`，等发布成功后再配置站主。

### 3. 绑定站主账号

1. 用站主账号登录新站，在该站点打开 `/api/session`。返回格式为 `{"userId":"…"}`。
2. 在 Sites 的部署环境中用 `update_environment_variables` 设置 `OWNER_USER_ID`，值取上一步的 `userId`。同一个账号在不同站点的 ID 可能不同。
3. 用 `deploy_private_site_version` 重新部署刚保存的版本，让环境变量生效。
4. 登录后打开 `/api/board/jobs`。新站返回 `{"jobs":[]}` 即可开始使用。

如果要从本地版迁入数据，先[导入备份](../README.md#备份与迁移)，再添加新岗位。可以在电脑上给一个岗位加星，然后在手机上刷新同一站点，确认星标出现。

## 更新已有站点

先导出 JSON 备份。把新版代码同步到原部署副本，保留原有的 `project_id`、D1 绑定和 `OWNER_USER_ID`。重复[构建并发布](#2-构建并发布)，发布后刷新页面，检查原有岗位和日历。站主没有变更时，无需重复绑定。

## 无法读取岗位时

站点通过平台注入的身份判断访问者是否为站主。以下状态码对应岗位接口返回的错误。

| 状态码 | 检查项 |
| --- | --- |
| 401 | 当前请求缺少登录身份。先登录私有站点，再打开 `/api/session`。 |
| 403 | 核对当前账号在本站的 `userId` 与 `OWNER_USER_ID` 是否一致。写入请求还需来自本站。 |
| 503 | 检查部署环境是否已设置 `OWNER_USER_ID`，以及修改后是否重新部署。 |
