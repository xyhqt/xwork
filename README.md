# Xwork 前端

公开网站：[https://xyhqt.github.io/xwork/](https://xyhqt.github.io/xwork/)。本仓库只维护和发布前端页面、登录界面及浏览器 SDK。

图片下载后端已迁到私有仓库 [xyhqt/xwork-image-api](https://github.com/xyhqt/xwork-image-api)，需要仓库访问权限。后端继续运行在现有 Cloudflare Worker，无须自行搭建服务器。前端通过 `image-config.js` 中的 HTTPS 接口访问后端。

## 本地预览与发布

在本仓库根目录执行：

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

打开 `http://127.0.0.1:4173`。文本、日期等工具可直接使用；图片下载器仅在登录且服务端确认权限后展示。正式接口的来源白名单为线上网站，本地联调需按私有后端仓库的说明启动开发接口。

推送 `main` 会运行 GitHub Pages workflow，只发布其明确列出的前端文件和 `vendor/`。后端从私有仓库单独部署，不能再将后端代码加入本仓库。

## 更新登录 SDK

当前固定使用 Supabase JavaScript SDK `2.120.0`。前端构建工具保留在本仓库，不依赖私有后端：

```sh
npm ci
npm run vendor:auth
```

`image-config.js` 只允许包含公开的项目 URL、publishable key 和接口地址。SMTP 密码、管理员密钥、账号白名单和其他私密配置应保存在平台后台或私有本地配置中，不能写入前端或提交到本仓库。
