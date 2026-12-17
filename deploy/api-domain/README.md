# Xwork 域名与发布

推送到 `main` 后，静态站点工作流将公开文件仅发布到 Cloudflare Pages 项目 `xyh-xwork-tools`。手动重跑时选择 main。仓库的 Actions Secret `CLOUDFLARE_PAGES_TOKEN` 仅需域名账户的 Pages 编辑权限。不要把令牌写入仓库。

`tools.xyh.com.de` 使用 `api.xyh.com.de`，通过域名 Worker 转发到原始 workers.dev 地址。当前目录的 Worker 部署在域名账户，单独发布。它只向固定的图片服务转发请求。图片服务仍在原账户中校验来源、用户和额度。发布前确认两个前端来源均在该服务的 ALLOWED_ORIGINS 中。

修改入口 Worker 时，在当前目录用域名账户执行 `wrangler deploy`。检查 `https://api.xyh.com.de/health` 返回 200，未登录的 tools 来源访问 `/api/me` 返回 401，未知来源返回 403。入口故障时可撤回 image-config.js 的域名分支并重新发布前端。

## 聊天服务

R4S 上的 xwork-lite-tunnel 通过 Cloudflare Tunnel 接入 chat.xyh.com.de。xwork-lite-gateway 处理 /v2/chat/，并将旧版图片和 AI 管理请求转发给本机服务。图片 Worker 的 CHAT_ADMIN_URL 使用 https://chat.xyh.com.de。旧版授权、登录与新会话入口均已关闭。保持 xwork-chat-tunnel（ngrok）停用，保留 xwork-lite-tunnel 和 xwork-lite-gateway。

## Pages 默认域名

`functions/_middleware.js` 对 `xyh-xwork-tools.pages.dev` 及其下的部署地址和分支别名返回 403。主站和本地预览继续执行原有路由。历史部署保留当时的代码，需使用项目级 Cloudflare Access 限制访问。发布时保留项目根目录下的 functions 目录，避免仅上传静态文件导致限制失效。发布后检查主站首页、聊天页、后台和脚本返回 200，主站旧授权地址返回 410，默认域名返回 403，新部署地址返回 403 或要求 Access 身份验证。
