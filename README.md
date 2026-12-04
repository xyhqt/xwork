# Xwork 前端

公开网站：[https://xyhqt.github.io/xwork/](https://xyhqt.github.io/xwork/)。本仓库只维护和发布前端页面、登录界面及浏览器 SDK。

图片下载后端已迁到私有仓库 [xyhqt/xwork-image-api](https://github.com/xyhqt/xwork-image-api)，需要仓库访问权限。后端继续运行在现有 Cloudflare Worker，无须自行搭建服务器。前端通过 `image-config.js` 中的 HTTPS 接口访问后端。

## 本地预览与发布

在本仓库根目录执行：

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

打开 `http://127.0.0.1:4173`。文本、日期等工具可直接使用；图片下载器仅在登录且服务端确认权限后展示。正式接口的来源白名单为线上网站，本地联调需按私有后端仓库的说明启动开发接口。

功能顺序、文件夹和侧栏状态保存在当前浏览器。默认顺序为 AI 聊天第一、图片下载器第二，其余功能随后展示；这两个入口仍按登录和下载权限显示。已有浏览器排序首次加载此版本时会将这两个入口移到主目录前两位，保留其余功能和文件夹，之后仍可手动调整顺序。刷新后会在登录及权限恢复后按保存的顺序选中第一个可用功能；若已经手动切换功能或开始输入，则保留当前操作。AI 聊天排第一时可默认选中，但只有点击入口才跳转聊天。

推送 `main` 会运行 GitHub Pages workflow，只发布其明确列出的前端文件和 `vendor/`。后端从私有仓库单独部署，不能再将后端代码加入本仓库。

## 更新登录 SDK

当前固定使用 Supabase JavaScript SDK `2.120.0`。前端构建工具保留在本仓库，不依赖私有后端：

```sh
npm ci
npm run vendor:auth
```

`image-config.js` 只允许包含公开的项目 URL、publishable key 和接口地址。SMTP 密码、管理员密钥、账号白名单和其他私密配置应保存在平台后台或私有本地配置中，不能写入前端或提交到本仓库。

## 管理后台

后台地址：`https://xyhqt.github.io/xwork/admin/`。复用主站的 Supabase 邮箱验证码登录；服务端确认管理员身份后，主站右上角才显示“管理后台”入口。知道后台地址不会获得管理权限。

第一版提供资源总览、图片下载权限名单、今日请求及最近 30 天的每日统计、个人/全站每日额度、最近 100 条操作记录。修改额度不清空已有下载计数，设置为 0 会暂停对应范围的下载；停用下载权限不会注销账号或停止聊天登录。尚未接入监控的外部服务会如实标示，并提供对应控制台入口。

管理员邮箱仅配置在私有图片后端的 `ADMIN_EMAILS` secret 中，不写进网页。权限、额度及操作记录保存在原有 `DOWNLOAD_QUOTA` Durable Object，不新增数据库。具体配置与接口见私有后端仓库的 `ADMIN.md`。

用户列表是初始下载权限名单与图片接口识别过的账号，不是完整的 Supabase 用户目录。原有个人计数保留，账号下次访问图片服务后会自动关联邮箱。创建新的 Supabase 受邀账号需要在后端额外配置 `SUPABASE_SERVICE_ROLE_KEY`；未配置时可管理已有账号的下载权限，新账号仍从 Supabase 控制台创建。后台不会主动发送邀请邮件。

本地预览使用 `http://127.0.0.1:4173/admin/`，实际数据操作需要按私有后端说明运行本地 API，并临时调整前端公开接口地址。Pages 发布白名单包含 `admin/` 和 `admin-entry.js`；管理接口源码及真实 secret 继续只在私有仓库中维护。

## AI 聊天与 R4S 部署

前端已提供登录后可见的 AI 聊天入口。登录后点击功能列表中的 AI 聊天，会在当前窗口直接连接聊天；`chat-authorize.html` 复用现有 Supabase 会话，校验账号、固定客户端、回调地址及身份权限后自动完成授权，无需再次点击确认。未登录时先登录，连接失败时才显示重试。聊天入口与图片下载权限分开管理，不增加公开注册。`chat-config.js` 仅保存公开服务地址和 Client ID，服务未配置时显示暂未开放。

正常连接时只显示简短的加载提示，不展示账号卡片或授权页面；仅在需要重新登录或连接失败时显示处理面板。主站白名单登录与 LibreChat 的独立账号会话仍通过统一登录连接，确保聊天始终对应当前 Xwork 账号。

独立 LibreChat 服务的配置模板与操作步骤位于 [`deploy/librechat-r4s/README.md`](deploy/librechat-r4s/README.md)，面向 R4S 4GB / OpenWrt / 现有 TF 卡，数据库使用外部 MongoDB Atlas。该目录只保存无密钥的部署模板，不包含后端源码，也不会发布到 Pages。

需要完成 R4S 的 Docker/存储检查、HTTPS 地址、Atlas 和 Supabase OAuth 客户端配置，再填写 `chat-config.js` 的公开服务地址和 Client ID。OpenAI Key、数据库连接串和 Client Secret 只保存在 R4S 的 `.env`；真实 `.env` 已被 Git 忽略。线上统一登录、实际聊天和设备负载需在配置完成后验证。
