# 国内原站 API

杭州单实例运行 Node 24。沿用原站的 SSR、登录、微信小程序、支付宝签名验签和订单对账函数。构建仍使用 Vite，进程通过模块钩子提供本地绑定。读者站自己的订单、数据库和回调路径独立。

1. 从已提交版本执行 `npm ci`、`npm run build:api` 和 `npm test`。运行配置取自本机的 `.env`。`dist/api-release/config.json` 含密钥，只能通过受保护的通道安装在静态目录以外，避免将整个 dist 作为公开构建产物。
2. 安装 `dist/api-release/site` 到服务工作目录。把 `dist/client/pdfjs` 同步到主站静态目录下的 `pdfjs`，为旧版小程序提供中文字符映射。配置只读挂载，数据目录单独持久化。升级时保留数据目录，对 app.sqlite 和 sessions 中的 SQLite 文件使用在线备份或停机一致性备份。
3. 运行 `node api/server.mjs`，设置 `CONFIG_FILE`、`DATA_DIR`、`PORT`、`APEX_HOST`。只监听回环，Tunnel 传递原站与根域名 Host。根域名保留原始路径和查询参数并跳转到 www。仅正式实例设置 `RECONCILE=1`，上一次支付宝对账结束一分钟后再次执行。
4. 数据目录须包含已迁移的 `app.sqlite` 和 `sessions/`。会话文件名采用原有用户、线程和请求三元组 JSON 的 SHA-256。数据库变更在本地 SQLite 副本验证后再按 migrations 顺序应用。Cloudflare 上的旧 D1 仅用于迁移前备份。
5. 切换前确认首页及其静态资源、配置、登录状态、无效支付通知和历史会话。检查定时任务日志。回退应用版本时保留最新账本，避免覆盖新订单。

本地 SQLite 适用于一个写入进程。不要启动多个共享同一数据目录的副本。
