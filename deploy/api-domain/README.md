# Xwork 域名与发布

推送到 `main` 后，静态站点工作流将同一份公开文件发布到 GitHub Pages 和 Cloudflare Pages 项目 `xyh-xwork-tools`。手动重跑时选择 main。仓库的 Actions Secret `CLOUDFLARE_PAGES_TOKEN` 仅需域名账户的 Pages 编辑权限。不要把令牌写入仓库。

`tools.xyh.com.de` 使用 `api.xyh.com.de`，GitHub Pages 保留原始 workers.dev 地址。当前目录的 Worker 部署在域名账户，单独发布。它只向固定的图片服务转发请求。图片服务仍在原账户中校验来源、用户和额度。发布前确认两个前端来源均在该服务的 ALLOWED_ORIGINS 中。

修改入口 Worker 时，在当前目录用域名账户执行 `wrangler deploy`。检查 `https://api.xyh.com.de/health` 返回 200，未登录的 tools 来源访问 `/api/me` 返回 401，未知来源返回 403。入口故障时可撤回 image-config.js 的域名分支并重新发布前端。

## 聊天服务切换

先在 R4S 现有 .chat-entry-settings.json 内保留 origin，增加 additionalOrigins 数组，仅填入另一个受信任的完整 HTTPS 来源。生产来源为 `https://xyhqt.github.io` 和 `https://tools.xyh.com.de`。验证预检、账号匹配和错误账号回退后再改聊天入口。

在 R4S 的 /root/xwork-chat 下安装官方 ARM64 cloudflared 和权限为 600 的 .cloudflared-token。用 xwork-cloudflared.init 作为独立 procd 服务，与 ngrok 并行。仅将 chat.xyh.com.de 指向 http://127.0.0.1:3080。先为原 OAuth 客户端添加精确回调 https://chat.xyh.com.de/oauth/openid/callback，保留旧回调，再同步 LibreChat 对外地址和 chat-config.js。原授权页与新站的浏览器登录状态独立，需要核对 Supabase 授权页所在域名。回退时同步恢复对外地址和前端配置。
