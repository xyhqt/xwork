# 开发与发布约定

- `main` 对应正式网站，`dev` 用于集中集成与验收；日常功能从最新 `dev` 创建 `codex/<功能名>` 分支。
- 默认完成实现、本地预览、检查和提交，并通过 PR 合入 `dev`。只有用户明确要求发布时，才将验收通过的 `dev` 合入 `main`。推送 `main` 会发布 GitHub Pages。
- 本地开发使用 `npm ci` 和 `npm run dev`。HTML、JS、CSS 修改自动刷新，Tailwind 自动编译。不要为了预览修改而发布正式站点。
- 合并前运行 `npm run verify`；发布验收使用 `npm run build` 后的 `npm run preview`。新增公开资源需更新 `scripts/public-files.js`，开发和部署共用该白名单。
- 原有工作区存在未提交改动时，优先使用独立 worktree，不覆盖、暂存或提交无关改动。
- 图片后端与 R4S 聊天服务独立维护。前端分支不隔离后端数据；涉及登录、图片读写和聊天的真实联调，需按 README 配置开发服务及来源/OAuth 地址。
- 生产紧急修复可从最新 `main` 创建功能分支，经检查后发版，并将修复同步回 `dev`。
