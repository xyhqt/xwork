# R4S 4GB / OpenWrt：Xwork AI 聊天部署

这是独立 LibreChat 服务的部署模板，不包含后端源码、真实密钥或数据库数据，也不会发布到 GitHub Pages。Xwork 前端仍在现有仓库中维护。

## 本次部署结构

- Xwork：继续运行在 GitHub Pages，沿用当前 Supabase 受邀邮箱验证码登录。
- R4S：通过 Docker 运行一个 LibreChat 容器。使用现有 TF 卡，不要求外接 SSD。
- MongoDB Atlas：外部数据库，保存 LibreChat 用户映射和聊天记录。Supabase 不代替它。
- OpenAI：在远端生成回答，R4S 不运行本地大模型。
- 统一登录：Supabase 作为身份提供方，LibreChat 验证用户后自动关联内部账号。已登录用户无需单独注册、再次输入验证码或手动确认授权。

本模板固定 `v0.8.9` 发布版本及镜像摘要（上游将该发布标记为 prerelease），已确认有 `linux/arm64` 镜像。只启动聊天服务，支持图片、视频、音频、常用文档与压缩包，每条消息的附件合计最多 50 MiB、最多 100 个文件；关闭知识库和全文搜索，使用远端模型自动生成会话标题。容器内存上限 1536 MiB，Node 堆上限 1024 MiB，CPU 上限 2 核。实际负载、固件内核和联网情况仍需在设备上验证。

## 1. 复制模板并检查设备

将本目录复制到 R4S 的一个持久目录，例如 `/root/xwork-chat`。它不需要整个 LibreChat 源码仓库。

在 OpenWrt 终端进入该目录：

```sh
cd /root/xwork-chat
sh check.sh
```

检查脚本只读取 ARM64 架构、Docker 状态、Compose 版本和 Docker 数据目录的可用空间，不安装软件、不格式化磁盘、不改变路由或防火墙。如果当前固件没有 Docker 或 Compose，需要先按该固件的包管理方式安装支持的版本。不要直接执行面向普通 Ubuntu 的 Docker 安装脚本。

模板预留至少 **6 GiB 可用空间**用于镜像解压、更新和容器数据；这是此模板采用的保守余量，不是 LibreChat 官方的最低磁盘规格。请看 Docker 实际数据目录所在分区，不要把 `/tmp` 的内存盘容量当作 TF 卡空间。

### OpenWrt 的存储与网络

这台 R4S 使用独立 ext4 分区挂载 `/overlay`。Docker 数据目录配置为 `/overlay/xwork-docker`，存储驱动为 `overlay2`，可直接使用 TF 卡上的 ext4 文件系统。OpenWrt 的 `/var` 指向 `/tmp`，不要将 Docker 数据放到 `/var/lib/docker` 等内存盘路径。Docker 管理接口仅使用本机 Unix socket。

Compose 的网桥名称固定为 `br-xwork-chat`，便于 OpenWrt 防火墙识别。当前设备的 Docker 区域包含 `docker0` 与这个网桥：只允许容器向 WAN 发起连接、使用路由器的 DNS，并允许相关返回流量；不添加到 LAN 的转发或从 WAN 发起的访问。Docker 的 WAN 阻断规则保留 `RELATED,ESTABLISHED` 返回流量。修改防火墙后应先重载防火墙，再启动 Docker，并实际验证容器 DNS 和 HTTPS 出网。

这些是宿主机配置，复制 Compose 文件本身不会自动设置它们。聊天服务仍只绑定 `127.0.0.1:3080`，之后再接入固定 HTTPS 代理。

本次已在 OpenWrt 25.12.6 / Linux 6.12.112、Docker 29.6.1、Compose 5.1.4 上验证固定 ARM64 镜像：以 UID 1000 运行、数据卷可写、1536 MiB 内存及 2 核 CPU 限制生效。已通过公网 HTTPS 完成两个临时账号的真实 OIDC 登录、`gpt-5.4-mini` 回复、历史记录读取及跨账号读取返回 404 的测试。此部署只有一个容器副本，显式设置 `SCHEDULES_SINGLE_PROCESS=true`；增加副本前需改用共享流存储。

## 2. 准备 MongoDB Atlas

1. 创建 Atlas Free（M0）集群，用于初期文字聊天。
2. 创建只供这个 LibreChat 数据库使用的数据库用户，并配置集群网络访问规则。
3. 获取 `mongodb+srv://...` 连接串，数据库名填写 `LibreChat`。
4. 按 MongoDB 的 URI 规则编码密码里的特殊字符。把连接串只保存到 R4S 的 `.env`。

R4S 的 RK3399 不满足 MongoDB 5.0+ 官方 ARM64 软件包的 ARMv8.2-A 要求，本模板不启动本地 MongoDB，也不降级到过时版本。先确认家庭网络能连接 Atlas，不能连接时需要调整数据库位置或网络方案。

本次已从 R4S 的实际 Docker 网络验证 Atlas 的认证、ping、临时数据写入和读取，并清理测试集合。数据库账号仅有 `LibreChat` 数据库的 `readWrite` 权限，且限定到本次集群。

当前 Atlas 集群使用 `DOMAIN-SUFFIX,jlpaxzt.mongodb.net,DIRECT`，持久化到 `/etc/openclash/custom/openclash_custom_rules.list` 并启用自定义规则。同时将 `+.jlpaxzt.mongodb.net` 加入 `/etc/openclash/custom/openclash_custom_fake_filter.list`，启用 blacklist 语义的自定义 Fake-IP 过滤，保留原有搜索域名例外。仅设置 DIRECT、仍返回 `198.18.*` 合成地址时曾出现间歇性 MongoDB TLS 超时；添加集群 DNS 例外后，容器解析三个副本节点均返回真实 IPv4，连续三次新建主节点连接通过。

当前保持 OpenClash 规则模式，数据库直连出口的精确 IPv4 `/32` 已登记 Atlas，状态为 `ACTIVE`。诊断时发现代理节点出口会随连接重建变化，相关临时代理访问名单已删除。没有开放 `0.0.0.0/0`，也没有关闭 TLS 证书校验。家庭公网 IP 变化后需更新 Atlas 白名单；切换 OpenClash 模式或更换集群后需重新核对连接路径。当前没有自动更新白名单的服务。修改路由和 DNS 前的私有备份保留在设备的 `.mongo-route-backup.*`、`.mongo-dns-backup.*` 和 `.mongo-direct-dns-backup.*`；热加载时保留手动节点选择，只重新建立该集群连接。

生产连接串另设 `connectTimeoutMS=10000`、`socketTimeoutMS=30000`、`serverSelectionTimeoutMS=30000`。网络异常时，连接和数据库请求会在限时内报错，便于重试和排查；直连链路仍可能出现间歇性超时。

## 3. 准备聊天服务的固定 HTTPS 地址

统一登录使用固定回调地址，例如：

```text
聊天地址：https://chat.example.com
回调地址：https://chat.example.com/oauth/openid/callback
```

这里的地址需要替换成你实际可控制的域名。可以用支持流式响应的 HTTPS 反向代理，或固定域名的 Cloudflare Tunnel。模板默认只绑定 R4S 本机 `127.0.0.1:3080`，代理连接这个地址。

- 仅测试设备时，可先完成容器启动和本机健康检查；完整登录需要 HTTPS 地址和正确的 Supabase OAuth 配置。
- 如果代理运行在另一个容器中，`127.0.0.1` 指的是代理容器自身；应接入同一个 Docker 网络，转发至 `librechat:3080`。
- 如果代理在其他设备，可将 `.env` 的 `LIBRECHAT_BIND_ADDRESS` 设置成 R4S 的固定局域网地址，并仅允许代理访问。
- 代理需支持流式返回，关闭响应缓冲，并设置足够的读取超时。
- `TRUST_PROXY=1` 假定只有一层受信任代理，必须与实际网络拓扑相符。

### 没有自己的域名：先用 ngrok 免费固定地址

现有 `https://xyhqt.github.io/xwork/` 继续作为用户首页和登录入口。GitHub Pages 只托管静态前端，LibreChat 使用 ngrok 分配的固定 HTTPS origin。首页的聊天按钮指向该服务。

ngrok Free 提供账号固定的开发域名，重启 agent 后不变；当前免费额度为每月 20,000 次 HTTP 请求、1 GB 出站流量，浏览器访问会显示 ngrok 提示页。适合初期试用，额度用尽会影响访问。统一登录由 LibreChat 与 Supabase 完成，本方案不使用 ngrok 的 OAuth/OIDC 流量策略。

本次采用官方 Linux ARM64 agent `3.39.13`，下载归档 SHA256 为 `fb41ee8f251969f6e399ef03122f791ae537155dfd9ac4c0baf108aca95c17d7`，应核对官方 release archive 后放到 `/root/xwork-chat/bin/ngrok`。该二进制不提交仓库。

1. 在 ngrok Free 账号的 Domains 页面获取分配的域名，将完整 HTTPS origin 写入 `LIBRECHAT_PUBLIC_URL`。
2. 在设备上执行 `sh configure-ngrok.sh`，按提示隐藏输入 ngrok authtoken。不要把含有 token 的完整命令粘贴到终端历史中。
3. 完成下节 Supabase 配置后，再安装启动服务：

   ```sh
   cp xwork-chat-tunnel.init /etc/init.d/xwork-chat-tunnel
   chmod 700 /etc/init.d/xwork-chat-tunnel
   /etc/init.d/xwork-chat-tunnel enable
   /etc/init.d/xwork-chat-tunnel start
   ```

`start-tunnel.sh` 只接受分配的 `ngrok-free.dev` 或 `ngrok-free.app` HTTPS origin；必填应用配置不完整时拒绝启动。它将 authtoken 写入权限 `600` 的 `.ngrok.yml`，关闭 agent 的检查界面、请求检查、远程管理和自动更新检查，只转发 R4S 本机 `http://127.0.0.1:3080`。该方案无需在 WAN 上新增入站端口。配置不为空的检查不能代替实际统一登录与账号隔离测试。

停止公网入口可执行 `/etc/init.d/xwork-chat-tunnel stop`；需要阻止开机启动时再执行 `disable`。这不会删除聊天数据库或 LibreChat 数据卷。

## 4. 开启现有 Supabase 项目的统一登录

这一步需要在现有 Supabase 项目的后台配置，不能只修改前端文件。

1. 确认 Supabase 的全局用户注册关闭，继续由管理员邀请/预建用户；同时保持匿名登录关闭。前端的 `shouldCreateUser: false` 只是额外限制，不替代后台策略。
2. 检查项目使用非对称 JWT 签名密钥（ES256 或 RS256）。OIDC ID token 不能使用 HS256；如需迁移，要同时确认现有私有图片后端支持新的公钥验证方式。
3. 开启 **Authentication → OAuth Server**，关闭动态客户端注册。
4. 配置 Site URL 和 Authorization Path，使最终授权页地址**精确等于**：

   ```text
   https://xyhqt.github.io/xwork/chat-authorize.html
   ```

   本次保留现有首页路径：Site URL 为 `https://xyhqt.github.io/xwork`（无末尾斜杠），Authorization Path 为 `/chat-authorize.html`。检查预览中没有重复斜杠，并在调整后验证现有邮箱验证码登录仍正常。

5. 在 OAuth Apps 创建名为 `Xwork LibreChat` 的 **Confidential** 客户端。
6. Redirect URI 只登记你真实的 `https://聊天域名/oauth/openid/callback`，不要使用通配符。
7. 客户端 token endpoint authentication method 设为 **`client_secret_post`**，与本模板的 LibreChat 配置保持一致。此项可在支持的后台客户端设置或受信任的管理端配置；不要在公开网页中使用管理员密钥。
8. 保存 Client ID 和 Client Secret。Client ID 是公开标识，Secret 仅放在 R4S。

创建客户端后，可在 R4S 上执行 `sh configure-login.sh`，依次隐藏输入 Client ID 和 Client Secret。两个值都填写完成后，再验证统一登录回调。

OAuth Server 当前为 Supabase beta 功能。本次已验证 ES256 签名、PKCE S256、nonce、真实回调和普通用户映射；公开注册及动态客户端注册保持关闭。LibreChat 的 OpenID 首次登录会创建内部用户映射，无需另外注册聊天账号。

## 5. 生成 R4S 本地配置

```sh
sh prepare.sh
```

它创建权限为仅当前用户可读写的 `.env`，生成并保留五项随机密钥；再次执行不会覆盖已有文件。编辑 `.env`，补齐：

| 配置项 | 值 |
| --- | --- |
| `LIBRECHAT_PUBLIC_URL` | 真实聊天 HTTPS origin，无末尾斜杠或路径 |
| `SUPABASE_URL` | 当前项目的 Supabase origin，模板已预填公开地址 |
| `OPENID_CLIENT_ID` | 上一步的 Client ID |
| `OPENID_CLIENT_SECRET` | 上一步的 Client Secret |
| `MONGO_URI` | Atlas 的 `LibreChat` 数据库连接串 |
| `OPENAI_API_KEY` | 开发者的 OpenAI API Key |
| `OPENAI_MODELS` | 你的 API 账号实际可用、兼容 Chat Completions 的文字模型 ID；多个模型用逗号分隔。本模板使用 LibreChat 的 `openAI` 端点 |

值含 `$` 时用单引号包住整个值；密码中的 URI 保留字符需要先编码。真实 `.env` 不要提交到任何公开仓库。不要运行或转发会完整打印密钥的 `docker compose config` 输出；校验使用下面的 `--quiet`。

也可用隐藏输入脚本填写 API Key，避免把密钥写进终端命令历史：

```sh
sh configure.sh
```

看到 `Paste OPENAI_API_KEY (hidden)` 后粘贴完整密钥并回车，输入不会显示。脚本会检查格式、以权限 `600` 原子更新 `.env`，并保留其他值。再次运行可更换该密钥。OpenWrt 若缺少 `stty`，先安装 `apk add coreutils-stty`；本次设备已安装。

其他可填写的项为 `OPENAI_MODELS`、`OPENID_CLIENT_ID`、`OPENID_CLIENT_SECRET` 和 `LIBRECHAT_PUBLIC_URL`，例如 `sh configure.sh OPENID_CLIENT_SECRET`。此脚本只接受不含空白、引号、反斜杠或 `$` 的单行值；遇到其他字符会拒绝保存，应在设备上的受信任编辑器中按 Compose 的 `.env` 规则配置，不要删除密钥中的字符。

## 6. 启动并验证服务

在模板目录执行：

```sh
docker compose config --quiet
docker compose pull
docker compose up -d
docker compose ps
```

健康检查在 R4S 本机执行：

```sh
curl -fsS http://127.0.0.1:3080/health
docker compose logs --tail 60 librechat
```

没有 `curl` 的固件可用 `wget -qO- http://127.0.0.1:3080/health`。`/health` 返回 `OK` 只说明 HTTP 进程在运行，**不证明** Atlas、OpenAI 或统一登录均可用；还需按后面的验收步骤完成一次实际聊天。

配置已关闭 LibreChat 的邮箱登录、公开注册、密码重置和公开匿名分享，只保留 Xwork OpenID 登录。`ALLOW_SOCIAL_REGISTRATION=false` 不阻止已验证 OIDC 身份在 LibreChat 内自动关联/创建用户记录；这是内部数据映射，不向用户开放独立注册。

聊天刷新凭证有效期为 30 天（`REFRESH_TOKEN_EXPIRY=2592000000` 毫秒），访问凭证有效期为 15 分钟并自动续期。已有会话保留原到期时间，重新登录聊天后按新配置签发；单次聊天授权请求的有效期另由 Supabase 管理。

### 同账号快速进入

`chat-config.js` 的 `fastEntry` 开关仅在服务端入口上线后启用。Xwork 用当前 Supabase 访问凭证发起一次受限的跨域身份校验；凭证放在 HTTPS 请求头，跨域请求不带聊天 Cookie。服务端向现有 Supabase 项目核验身份，返回有效期 30 秒、只用一次的随机跳转标识。原生登录 Cookie 使用 SameSite=Strict，首次跨站导航缺少 Cookie 时，先提交一个带 CSP nonce 的轻量聊天域页面，再在同源导航中核验 Cookie，不修改原有 Cookie 策略。服务端用原生刷新凭证签名、数据库会话、到期时间、账号主体及凭证失效状态核对身份。一致时进入 `/c/new`，不会重发或延长登录凭证；缺少会话、换号、会话撤销或校验失败时使用原有 OIDC 流程。未验证的随机链接不会清除现有聊天 Cookie。

入口只允许配置的 Xwork Origin，不向跨域脚本返回聊天凭证或账号信息。一次性标识保存在当前单副本进程内，最多 512 个；重启丢失时回到原授权流程。部署多副本前需共享这些标识或保持请求粘性。服务日志只记录直达、重新授权、身份校验失败及耗时，不记录用户标识和请求凭证。

应用前，将 `chat-entry.cjs`、`prepare-chat-entry.cjs`、`configure-chat-entry.sh`、`compose.entry.yaml` 放到独立暂存目录，并准备 `.chat-entry-settings.json`：`origin` 为 Xwork HTTPS Origin，`supabaseURL`、`publishableKey` 与前端 `image-config.js` 一致。这是公开项目配置，不包含 service role 或客户端密钥。执行：

```sh
sh /root/xwork-chat/入口暂存目录/configure-chat-entry.sh /root/xwork-chat
```

脚本以正在运行的固定版本服务为基础生成入口派生文件，保留后台图片管理挂载。它先验证语法、公开配置和原生认证方法，再备份到 `.chat-entry-backup.*`，通过 `compose.entry.yaml` 重建服务；路由未恢复时回退原文件。后续维护需最后带上 `-f compose.entry.yaml`。`configure-chat-features.sh` 与 `configure-models.sh` 会自动保留现有入口覆盖文件。回退前端时将 `fastEntry` 设为 `false`；单次快速校验不可用也会自动使用正常登录。

源码检查包含同账号、换号、并发窗口、重复点击、退出时的竞争条件、过期/伪造/重放标识、已撤销会话、MFA、来源限制及保留图片管理挂载。浏览器以两个临时普通账号的真实原生会话验证桌面/手机同账号直达、错号转授权与无 Cookie 转授权。2026-12-07 修正 Strict Cookie 的站内接力后，真实 Xwork 账号通过公网 Supabase 核验并命中 `resume`；服务端原生会话核验记录为 571 ms，不代表页面总加载时间。两次隔离测试的临时用户及其会话均已清理，原有 3 个用户、5 个助手保留。

### 侧栏保留主界面

首页手机端的“全部功能”使用最多 320 px、至少留出 56 px 主内容的窄侧栏；选中功能、点击栏外、点击收起按钮或按 Escape 都会关闭。主内容继续可用，点击栏外输入框时不会抢回焦点。桌面端沿用展开栏和 64 px 图标栏，收起状态仍会保存。

聊天使用固定 v0.8.9 已提供的 `mobileDrawerStrip` 设置：移动侧栏保留右侧 20% 的聊天区域，点击该区域关闭；桌面仍使用原生可收起侧栏。`sidebar-layout.js` 在应用脚本运行前迁移一次旧默认值，覆盖原有的全屏默认；之后用户在通用设置中主动调整的偏好会保留。此设置在浏览器本地保存，适用于该浏览器内的所有账号和会话页。

将 `sidebar-layout.js`、`prepare-sidebar.cjs`、`compose.sidebar.yaml`、`configure-sidebar.sh` 放在 R4S 的独立暂存目录，然后执行：

```sh
sh /root/xwork-chat/侧栏暂存目录/configure-sidebar.sh /root/xwork-chat
```

脚本从当前挂载的 HTML 派生入口，保留其他 HTML 定制，备份并验证后只重建聊天容器；启动未恢复时回退。后续管理需在现有所有覆盖文件之后加上 `-f compose.sidebar.yaml`；入口、模型和聊天功能配置脚本会保留此覆盖配置。回退时恢复备份的覆盖文件并重建容器；已迁移的浏览器偏好可在设置中的 “Show chat beside the sidebar on mobile” 调整，服务器回退不会重写浏览器本地偏好。

容器日志按 5 MiB × 2 轮转。LibreChat 自身日志和用户头像等应用数据仍在 Docker volumes 中，应定期检查其占用；不要把轮转限制理解成整个服务的磁盘上限。停止服务使用 `docker compose stop`，保留数据。删除 volumes 会丢失对应应用数据。

### iPhone PWA 键盘与“+”菜单

`mobile-viewport.js` 与 `mobile-viewport.css` 同步 iPhone/iPad 聊天布局的可见视口，处理键盘弹出、收起、横竖屏和返回前台。`mobile-composer.js` 处理原生“+”菜单的焦点：触摸打开时将原生搜索框的自动聚焦转交给菜单本身，不唤起软键盘；正在输入时点击“+”会收起键盘。主动点击菜单搜索框时仍可输入，桌面及硬件键盘打开方式沿用原生聚焦。菜单限制在可见视口内，内容较多时可滚动，不改写草稿、上传逻辑或消息记录。

将 `mobile-viewport.js`、`mobile-viewport.css`、`mobile-composer.js`、`prepare-mobile.cjs`、`compose.mobile.yaml` 和 `configure-mobile.sh` 放到 R4S 的独立暂存目录，再执行：

```sh
sh /root/xwork-chat/移动适配暂存目录/configure-mobile.sh /root/xwork-chat
```

脚本从当前挂载的 HTML 派生，保留已有入口和侧栏定制；若已启用侧栏覆盖，会同步更新两份 HTML，避免后面的挂载遮盖本次修改。先备份、校验并检查部署是否被并发修改，再保留现有 R2、图片管理、快速入口、侧栏和 AI 管理覆盖文件重建容器。启动后验证实际返回的 HTML 和三项适配资源内容版本，失败时恢复文件并重建；备份位于 `.mobile-backup.*`，不删除数据卷。此操作会短暂重启服务，应结束正在生成的回复后执行。

后续重建服务需保留 `-f compose.mobile.yaml` 及其他正在使用的覆盖文件。修改任何适配资源后重新运行脚本，生成新的内容版本号。统一部署后仍需用 iPhone 在 Safari 和主屏幕 PWA 中分别验收：键盘关闭时点击“+”、输入过程中点击“+”、主动搜索、关闭并反复打开菜单、选择/取消上传、多行中文草稿、横竖屏与返回前台。桌面浏览器的视口与焦点模拟不能替代真机软键盘验收。

### 切换聊天模型

聊天页顶部的模型名称是切换入口。模板使用 `librechat.yaml` 的 `modelSpecs` 直接展示四个型号，顺序为 `gpt-6-luna`、`gpt-6.2-sol`、`gpt-5.4`、`gpt-5.4-mini`；新建聊天默认选择 `gpt-6-luna`，仍可手动切换。已有聊天保留自身的模型。R4S `.env` 的后端模型列表保持相同顺序：

```dotenv
OPENAI_MODELS=gpt-6-luna,gpt-6.2-sol,gpt-5.4,gpt-5.4-mini
```

模型必须对当前 API 项目开放，并支持所用接口和参数。本次已在 LibreChat 中逐个发送消息，验证以上四个型号均能回复并保存对应模型标识。仅出现在 OpenAI 模型列表中不代表客户端参数一定兼容。

已有部署可将同目录的 `configure-models.sh` 复制到 R4S，在 `/root/xwork-chat` 执行 `sh configure-models.sh`。脚本先备份 `.env` 与模型配置，使用运行中容器的配置 schema 校验候选文件，再更新基础及已有 R2 派生配置，并带上已有的 R2、图片管理覆盖文件重建聊天容器。校验或启动失败会恢复原配置，备份保留在设备上的 `.model-order-backup.*`。此操作会短暂重启聊天服务，执行前应结束正在生成的回复。完成后刷新聊天页面并新建聊天。

修改其他模型时，需要同步修改 `modelSpecs` 与 `OPENAI_MODELS`。启用 R2 时也需同步更新 `.librechat-r2.yaml`，不能只改未被挂载的基础文件。模型由 OpenAI 执行，切换模型不会在 R4S 下载模型权重。不同模型按各自 API 价格计费。

### 统一聊天、生图、联网搜索与更多服务商

该接入使用现有 v0.8.9 的原生功能，不升级镜像。保留 Luna 默认值及现有四模型顺序、Supabase 登录、R2 图片策略和后台管理覆盖配置。文档知识库与代码执行不在这次接入范围，仍关闭对应入口与 Agent 能力；不会部署 RAG、向量库或代码沙箱。

配置源是同目录的 `chat-features.cjs`，应用脚本为 `configure-chat-features.sh`。将这两个文件、`provision-unified-chat.cjs` 和新版 `configure.sh` 复制到 R4S 的 `/root/xwork-chat`，先完成测试后执行：

```sh
cd /root/xwork-chat
sh configure-chat-features.sh
```

脚本将 `.env`、Compose、基础及已存在的 R2 派生配置备份到仅所有者可访问的 `.chat-features-backup.*`。所有候选配置先经过容器内已安装的 parser/schema 和 Compose 校验；并发修改、配置校验失败时不替换文件。应用时短暂重建聊天容器，启动失败会恢复原配置并重建旧容器。脚本保留 R2 凭据、图片管理密钥和现有登录有效期。

脚本通过 LibreChat 原生模型方法创建或复用四个保留 ID 的通用助手，分别使用现有四个文字模型，并同时配置 `image_gen_oai` 和 `web_search`。默认仍为 Luna；模型菜单直接指向这些助手，用户无需创建或切换到绘图 Agent。首次应用优先使用现有 LibreChat 管理员作为所有者；没有管理员时，使用 `XWORK_CHAT_OWNER_ID=现有用户的内部ID sh configure-chat-features.sh` 指定所有者，不会提升该账号的站点角色。后续执行可复用已建助手的同一所有者。`USER`、`ADMIN` 角色只获得使用所需的 VIEW 权限，不创建匿名公共授权或远程 Agent API 授权。私人助手、用户文件和聊天记录不做迁移。若保留 ID 已被其他配置使用，脚本在写入前停止。

助手创建结果保存在备份目录的 `assistants.json`。若之后容器启动失败，文件配置会回退；新建助手保留供重试复用，脚本不会自动删除可能已被引用的助手。

启用后，刷新页面：

- **默认聊天**：直接发送文字即可讨论、写作和问答；提出搜索、生图、改图要求时，通用助手在同一段对话中按需调用工具。切换现有四个模型仍可使用这些工具。已有历史对话保留原来的配置；新建聊天使用统一入口。
- **聊天标题**：新对话由 `gpt-5.4-mini` 按用户语言自动命名，使用现有 OpenAI Key；临时对话不生成标题。标题请求也使用服务商 API 额度。
- **收藏**：启用原生书签与标签，按当前账号管理；同时避免客户端加载收藏列表时被旧的关闭配置拒绝。
- **联网搜索**：通用助手已挂载 Web Search。没有 Tavily Key 时使用免 Key 的 Keenable 公共搜索和网页提取服务，使用 `Xwork` 作为应用标识；公共服务可能限流。填入 Tavily Key 后重新应用脚本，搜索和提取会一起切换到 Tavily。重排服务保持关闭。
- **Agent**：在 Agents 入口创建私人 Agent，选择现有模型并填写用途和指令。默认仅开放使用与创建，不开启向所有人公开分享。其可用能力限定为原生工具和联网搜索。
- **生图与改图**：直接在默认聊天里要求生成图片，或上传参考图要求修改。原有私人“AI 绘图助手”继续保留，可按个人习惯使用。
- **原图**：生成图片配置为保留 100% 原尺寸，沿用图片存储策略；参考图与同一条消息的其他附件共用 50 MiB 限额。
- **更多模型服务商**：预留 Anthropic（Claude）与 Google（Gemini）的服务端 Key。没有 Key 时，对应菜单和 Agent 提供商都隐藏；配置后由原生模型目录加载可用型号，具体可用性还需按该服务商账号验证。

生图默认模型为 `gpt-image-2.5-flare`。专用图片 Key 留空时，Compose 在服务端复用原有 `OPENAI_API_KEY`；实际生图仍要求该项目具有图片接口权限与可用额度。现有下载计数不会限制生图和搜索，调用预算需要在对应服务商及后续应用限额中单独配置。

以后取得 Key，使用隐藏输入保存，再重新应用配置；不要把 Key 写入公开 YAML 或发到聊天中：

```sh
sh configure.sh TAVILY_API_KEY
sh configure.sh ANTHROPIC_API_KEY
sh configure.sh GOOGLE_KEY
sh configure-chat-features.sh
```

以上三个 Key 都是可选项，只执行已有 Key 对应的命令。需要独立生图 Key 或切换图片模型时，使用 `IMAGE_GEN_OAI_API_KEY` 或 `IMAGE_GEN_OAI_MODEL`。停用可选服务商可执行 `sh configure.sh ANTHROPIC_API_KEY --clear` 后重新应用；清除 Tavily Key 会回到 Keenable，清除专用图片 Key 会回到主 OpenAI Key。启用工具后不要再运行旧的模型排序脚本，它会拒绝覆盖工具菜单；统一使用 `configure-chat-features.sh` 刷新。

本地与 CI 验证：

```sh
node --test deploy/librechat-r4s/chat-features.test.cjs deploy/librechat-r4s/provision-unified-chat.test.cjs
sh -n deploy/librechat-r4s/configure-chat-features.sh
```

CI 额外用固定镜像对应的 `librechat-data-provider@0.8.531` 校验生成配置。部署脚本还会再次使用 R4S 容器中实际安装的 schema；源代码单元测试不能替代真实生图、搜索工具调用及新增厂商 API 联调。

这套配置统一了当前已接入的文字、联网搜索、生图、改图和图片上传。OpenAI API Key 不会自动提供完整的 ChatGPT 网页产品：文档知识库需要 RAG 服务，代码执行需要已配置的沙箱，语音和长期记忆也需要独立配置与验收；这些能力仍未通过本脚本开启。

2026-12-07 统一入口验收：两个临时普通账号均可使用默认共享助手，修改共享助手返回 403，访问原有私人助手返回 403，跨账号读取聊天返回 404。默认 Luna 的同一对话实际完成文字回复、生成蓝色圆形图片、将其改为红色、联网搜索并返回来源链接；刷新及图片签名到期后仍可显示图片。另一个账号在手机尺寸下切换 Sol 并获得回复，四模型菜单没有横向溢出。修正原生标题模板的 `input`/`output` 与 `convo` 两阶段变量后，新对话实际生成中文标题“周末散步推荐”；收藏接口返回 200。源码的 18 项回归检查及固定版本 schema 校验通过。浏览器验证使用 Playwright，当前没有 Browser 插件；新会话创建时两个后台状态轮询会短暂返回 404，回复、历史读取和工具调用正常，刷新后的页面无应用错误。

#### 可选：Xwork 后台的 AI 管理

配套服务端源码和安装步骤在私有图片后端的 `ADMIN.md`、`chat-admin/`，不发布到 Pages。它复用当前 MongoDB、管理员认证及服务间密钥，无需新数据库。界面包含权限、模型与 Key、AI 额度、生图与改图、联网搜索、Agent 与界面、用量统计七类设置。聊天模型可在后台新增、删除、改名、排序、启停及设为默认；新增型号会自动准备通用助手。一般对话默认采用 GPT-6.2 Sol；服务商实际权限仍由对应 API 项目决定。删除只停用后续调用，历史对话与计数保留。默认维持已有功能开放、次数不限；保存后的限制在聊天提交和工具调用前由服务端校验。

安装先完成 R4S 私有模块和 Worker 更新，再发布前端。更新脚本以容器内实际源码生成派生文件，保留已存在的 R2、图片管理、快速入口、手机及侧栏覆盖配置，失败时回退运行文件；数据库设置不会被删除。后续 Compose 管理须把 `compose.ai.yaml` 放在最后。更新入口或手机运行时派生文件后，还需重新运行私有 `configure-ai.sh`，使 AI 派生入口基于最新文件生成。

个人策略可以覆盖默认个人次数，但仍受全站功能开关和全站额度限制。额度为 0 暂停，留空不限，不清空已有次数。聊天额度按已接受的提交计数（含失败和重试），图片及搜索额度按已发起的工具调用计数，每次图片调用限制一张。Token 从原生 transaction 记录汇总，不作为服务商账单或 Token 硬预算；新增工具统计不补算安装前历史。

设置先以版本号保存，再应用原生配置并刷新缓存；应用中断时管理页显示待应用，新调用会拒绝，管理员可重新应用。服务商 Key 用现有 `CREDS_KEY` 派生的密钥加密，保留 `.env` 与 MongoDB 备份；更换该密钥前需安排凭据迁移。默认助手的后台指令会在后续统一助手部署中保留，私人 Agent 不修改。

#### OpenClash Fake-IP 与搜索连接

搜索日志出现 `SSRF protection: api.keenable.ai resolved to blocked address 198.18.*` 时，OpenClash 为搜索域名返回了 Fake-IP，LibreChat 会拦截这个保留地址。应让 `api.keenable.ai` 返回真实 IP，保留 LibreChat 的 SSRF 防护。

本次设备的 `en_mode=fake-ip`、`custom_fakeip_filter=0`，且源配置使用默认 blacklist 语义。先备份 `/etc/config/openclash` 和 `/etc/openclash/custom/openclash_custom_fake_filter.list`，保留原有名单并追加 `api.keenable.ai`，再将 `custom_fakeip_filter` 设为 `1`、`custom_fakeip_filter_mode` 设为 `blacklist`，提交 UCI 并重启 OpenClash。该过滤名单会与原配置合并，见 [OpenClash 配置处理源码](https://github.com/vernesong/OpenClash/blob/master/luci-app-openclash/root/usr/share/openclash/yml_change.sh)。其他设备若使用 whitelist 或 rule 模式，需按其语义处理，不能直接套用本次的模式设置。

设备上的私有备份位于 `/root/xwork-chat/.search-dns-backup.goAGjK`，包含原 OpenClash 配置，不应上传到仓库。重启完成后，实际搜索已返回 5 个网页来源并显示官方文档引用。

2026-12-04 线上验收还验证了当前账号的私人“AI 绘图助手”：调用工具生成 1024×1024 图片、将该图片从蓝色圆形编辑为红色圆形、保存到 R2，并在刷新后恢复显示。外部上传参考图的编辑和新厂商 API 尚未联调；Claude、Gemini 缺少 Key 时继续隐藏。

### 发送聊天附件

手机聊天点「＋ → 上传」，选择「文件」可添加图片、视频或其他文件，选择「文件夹」可一次添加目录中的文件。iPhone 上进入目标文件夹后点「打开」。左侧栏底部可切换浅色和深色模式。每条消息可以附加最多 100 个文件，总计最多 50 MiB。在「我的文件」中默认看到最新 6 项，每点一次「拉取更多」追加至多 10 项。选择完成后点「应用」将文件加入草稿。服务端从视频原件的 10%、50%、90% 处取样，把可读画面随消息交给模型。发送已有视频时会尝试从本地原件补取缺失的画面。画面无法读取时，聊天会提示重新编码。管理服务模块与 PWA 客户端需要配套更新。

基础 Compose 使用本地图片存储，`chat-images` 和 `chat-uploads` 数据卷已挂载。未启用下节 R2 选项时，图片会占用 R4S 的 TF 卡空间，上传和读取也会使用公网入口流量。图片识别由远端模型执行。

将更新后的 `librechat.yaml` 同步到设备上的 `/root/xwork-chat/librechat.yaml` 后执行：

```sh
cd /root/xwork-chat
docker compose config --quiet
docker compose restart librechat
```

此文件通过只读挂载加载；仅修改文件后运行 `docker compose up -d` 不保证重启已有容器。重启后刷新聊天页，验证图片识别、历史图片恢复、超过数量和大小限制的提示，以及跨账号图片访问限制。

50 MiB 按 52,428,800 字节计算。客户端会在上传前校验草稿与本次选择的文件大小，服务端在发送时按当前账号的文件记录复核。

### 可选：聊天图片单独使用 Cloudflare R2

此选项只改变聊天图片存储，使用 LibreChat 原生的 S3 兼容接口。图片放入私有 R2 桶，聊天服务校验用户权限后提供有效期 5 分钟的签名读取链接；浏览器读取图片时直接连接 R2。签名链接在有效期内可以重复使用，获得链接的人也能在到期前访问对应图片。聊天和现有上传请求仍经过 R4S 的公网入口。

R2 需要单独开通订阅。Standard 存储含每月 10 GB-month 存储、100 万次 Class A 和 1000 万次 Class B 操作的免费额度，出站流量不收费；超额存储和操作会计费。R2 没有保证零账单的官方硬上限，预算提醒不能阻止费用产生。不要将自动提醒或应用限额描述成绝对免费保证。

1. 在 Cloudflare 创建只供聊天图片使用的 **Standard 私有桶**，保持公开访问和 `r2.dev` 访问关闭。
2. 为此桶创建仅限对象读写的 R2 S3 凭据。密钥只保存在 R4S，不能放到 Xwork 的公开配置或提交到仓库。
3. 给桶设置 CORS，仅允许实际聊天 HTTPS origin 的 `GET` 和 `HEAD`，以便浏览器下载图片。可暴露 `ETag`、`Content-Type` 和 `Content-Length` 响应头；不需要允许浏览器直接删除或管理桶。
4. 将 `compose.r2.yaml`、`configure-r2.sh`、`prepare-r2-files.cjs`、`r2-refresh.cjs` 和 `migrate-images-r2.cjs` 复制到 `/root/xwork-chat`，在现有服务运行时执行：

   ```sh
   sh configure-r2.sh
   ```

   按提示隐藏输入 S3 endpoint、桶名称、Access Key ID 和 Secret Access Key。脚本使用当前容器里的配置 schema 校验生成结果，创建权限为 `600` 的 `.r2.env`，并从现有 `librechat.yaml` 派生 `.librechat-r2.yaml`；仅设置 `fileStrategies.image: s3`，其他文件类型默认使用本地存储。脚本还生成两个兼容路由文件：`.librechat-r2-files.js` 和 `.librechat-r2-messages.js`。它不会开通云服务、重启聊天、迁移文件或覆盖已经存在的 R2 配置。

   固定的 v0.8.9 只在全局 S3 策略下刷新文件列表链接，并缓存刷新检查 30 分钟；历史消息里的图片引用也不会自动换新。覆盖配置为该版本保留原生授权和用户范围查询，在每次文件列表读取时检查 S3 链接，并在已授权的历史消息响应中，按当前用户的真实文件记录刷新图片地址。原始聊天正文和历史引用不因刷新而重写；签名链接仍为 5 分钟。生成器找不到唯一的预期代码片段时会拒绝生成，升级镜像前必须重新检查兼容性。

5. 在切换前备份现有配置，并先用新凭据验证 R2 的上传、签名读取和对象归属。然后校验并应用可选覆盖配置：

   ```sh
   docker compose -f compose.yaml -f compose.r2.yaml config --quiet
   docker compose -f compose.yaml -f compose.r2.yaml up -d
   ```

   启用后，后续管理该服务时要继续带上这两个 `-f` 参数。如果还启用了管理后台的聊天图片查看与删除，需要额外带上私有后端提供的 `-f compose.admin-images.yaml`，保留管理路由。运行不带覆盖配置的 `docker compose up -d` 会恢复基础部署配置。

切换存储不会自动迁移旧图片。迁移前应盘点数据库中本地图片及其消息引用，备份待修改的元数据；复制并校验对象后，再更新存储来源、路径和实际存在的消息引用。迁移后先验证旧会话、新上传、签名链接到期刷新和账号隔离，保留本地原文件作为回退副本。回退已迁移的数据时，应先恢复文件元数据和消息引用，再撤下 R2 覆盖配置，不能只删除 R2 环境变量。

迁移脚本默认只盘点，`--apply` 才会复制对象、逐个读取并校验 SHA256，再在 MongoDB 事务里更新文件和消息引用。先将脚本复制进持久数据卷：

```sh
docker compose -f compose.yaml -f compose.r2.yaml exec -T librechat node -e 'require("fs").writeFileSync("/app/data/xwork-migrate-images-r2.cjs", require("fs").readFileSync(0), {mode: 0o600})' < migrate-images-r2.cjs
docker compose -f compose.yaml -f compose.r2.yaml exec -T librechat node /app/data/xwork-migrate-images-r2.cjs
# 先确认上一步的盘点结果，并为每次执行使用新的备份目录。
docker compose -f compose.yaml -f compose.r2.yaml exec -T -e XWORK_R2_MIGRATION_DIR=/app/data/r2-migration-YYYYMMDD-HHMMSS librechat node /app/data/xwork-migrate-images-r2.cjs --apply
```

备份目录内的 `before.json` 是迁移前的 BSON EJSON 元数据，`manifest.json` 保存对象键和内容摘要；两者均为权限 `600`。本地原图保留在 `chat-images` 卷，不会由迁移脚本删除。恢复时仅恢复备份中的目标文件记录及对应嵌入引用，不能用旧快照覆盖整个消息或数据库。

普通会话图片没有自动过期清理；删除会话本身不会删除 R2 对象。文件删除接口会校验所有者并删除对象及文件记录；临时会话仍遵循 LibreChat 的留存设置。

2026-12-04 已在 R4S 启用此覆盖配置，将原有 1 张图片（2,166,155 字节）迁移并校验 SHA256，保留原文件及元数据备份。已验证三种格式的新上传、直接签名读取、原会话图片读取和过期链接刷新、跨账号及匿名下载拒绝，以及所有者删图。`gpt-5.4-mini` 的模型接口已直接读取 R2 测试图片并识别颜色；聊天室中的完整带图生成联调受 Atlas 间歇性连接超时影响，未稳定通过，不能以独立模型接口测试代替该项结论。

`.r2.env`、派生配置和本地备份已被 Git 忽略，部署目录不会发布到 GitHub Pages。

## 7. 开通 Xwork 入口

服务和 OAuth 客户端就绪后，编辑 Xwork 仓库中的 `chat-config.js`：

```js
window.XWORK_CHAT = {
    url: 'https://你的聊天域名',
    oauthClientId: '你的Client-ID'
};
```

仅填公开地址和公开 Client ID。前端默认留空，登录后显示“暂未开放”，不会跳转到示例域名。

发布前端后，验证 `chat-authorize.html` 在上述精确地址可访问。Pages workflow 只复制前端白名单文件，不上传本目录、数据库或 `.env`。

## 8. 联调验收

1. 退出 Xwork：桌面和手机的功能列表均不显示 AI 聊天入口。
2. 用受邀邮箱登录：即使没有图片下载权限，也能显示 AI 聊天入口。
3. 点击功能列表中的“AI 聊天”：当前窗口直接进入 LibreChat → Supabase → Xwork 自动连接页，不再展示入口中间页或授权确认按钮。
4. 已登录时，自动连接页验证当前账号、固定客户端、回调地址及 `openid email profile` 范围内的身份权限后自动完成授权并进入聊天；会话过期时需重新登录，连接失败时可重试。
5. 发送一条消息并继续追问，刷新后能看到已保存的会话。
6. 用第二个受邀账号在独立浏览器中测试，不能读取第一个账号的会话。
7. 未受邀邮箱不能注册；直接访问聊天服务也必须通过 Supabase 验证。
8. 验证 R4S 的可用内存、存储和路由功能在聊天时仍正常，再逐步增加使用人数。

当前 Xwork 与 LibreChat 的退出登录各自管理：退出 Xwork 会隐藏主站聊天入口，但不会自动销毁已打开的 LibreChat 会话。共享设备上需要在两个应用中分别退出。本模板没有实现跨应用单点退出，也没有把多个用户映射到一个共享聊天账号。

## 更新与备份

更新前保存 `.env` 和本模板配置，并按 Atlas 能力备份聊天数据库。升级时核对 LibreChat 配置 schema、OIDC 行为与 ARM64 镜像，再修改镜像版本/摘要；不要只切换到浮动 `latest`。同版本重启或更新不要重新生成持久密钥。

## 官方参考

- [R4S 硬件、企业版差异与 FriendlyWrt Docker 支持](https://wiki.friendlyelec.com/wiki/index.php/NanoPi_R4S)
- [LibreChat Docker 部署](https://www.librechat.ai/docs/local/docker)
- [LibreChat Atlas 配置](https://www.librechat.ai/docs/configuration/mongodb/mongodb_atlas)
- [LibreChat OAuth / OIDC 配置](https://www.librechat.ai/docs/configuration/authentication/OAuth2-OIDC)
- [Supabase OAuth Server 设置与授权页](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
- [MongoDB ARM64 要求](https://www.mongodb.com/docs/manual/administration/production-notes/)
- [Atlas 连接问题排查](https://www.mongodb.com/docs/atlas/troubleshoot-connection/)
- [ngrok 固定开发域名](https://ngrok.com/docs/gateway/domains/index)
- [ngrok 免费额度](https://ngrok.com/docs/pricing-limits)
- [ngrok 官方发布归档](https://dl.equinox.io/ngrok/ngrok-v3/stable/archive)
- [LibreChat S3 存储](https://www.librechat.ai/docs/configuration/cdn/s3)
- [Cloudflare R2 计费](https://developers.cloudflare.com/r2/pricing/)
- [Cloudflare R2 签名链接](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)

### 手机 PWA 聊天界面

`build-pwa-client.sh <输出目录>` 在构建机上检出锁定的 LibreChat v0.8.9 源码，应用 `pwa-client.patch` 并生成客户端压缩包和 SHA-256 校验文件。将压缩包、校验文件和同时输出的 `chatgpt-share.cjs` 与本目录的移动端安装模块放在同一个暂存目录，再运行该目录的 `configure-mobile.sh /root/xwork-chat`。它保留侧栏启动脚本，并让原有 Compose 备份继续指向安装前的客户端。配套的私有 AI 管理运行时负责执行每轮搜索工具策略，管理页从运行时能力字段判断是否显示「新对话默认开启联网搜索」。

聊天侧栏的「从链接导入」支持本站分享链接和公开的 `https://chatgpt.com/share/…` 对话。ChatGPT 链接先预览文本和消息数，确认导入后写入当前账号的聊天记录。导入弹窗在触屏上点输入框才唤起键盘，并跟随可见视口调整高度。

手机 PWA 从侧栏头像的「更多」菜单刷新，从聊天输入框的「＋」查看对话用量和切换联网搜索。对话用量达到已知上下文上限的 90% 时，输入栏显示可点开的提醒。搜索开启后可点输入栏的小地球关闭。刷新会尝试保留同一标签页的草稿和已上传附件。

### 聊天图片备份与保留期限

R4S 的 `backup-bin/` 存放已授权的 aliyunpan 客户端和账号配置，目录权限须为 700，配置文件为 600。单图探针在独立的 R2 前缀生成测试 PNG，经云盘私有目录回读比对；两次成功必须在不同的日本日期，结果记录在 `.image-probe/`。R4S 的 cron 每晚调用 `sh /root/xwork-chat/archive-chat-images.sh`。首次和隔天探针通过后才执行历史备份，再按 R2 ETag、文件记录和聊天引用的变化增量上传。`--inspect` 只检查 Mongo 和 R2，不上传或清理。云盘内原图与同目录的版本化 JSON 清单配套保存，清单包含文件编号、原名、R2 路径、SHA-256、文件记录和引用位置。

恢复演练从云盘重新下载原图与清单，使用独立 R2 键和 Mongo 测试记录还原文件及引用位置，验证内容和 R2 条件删除行为。演练通过后可在「管理后台 → 图片管理」选择保留期限。默认永久保留。有限期限从上传时刻计算，只针对启用之后上传的普通聊天图片；切回永久保留后再次开启，会从新启用时间起算。每次清理先检查云盘空间、回读副本与清单、比对当前 R2 版本，再条件删除。云盘副本保留。隔天授权失败或容量不足时，先检查 `.image-probe/nightly.log`，在设备上恢复授权或空间，再运行相同脚本重试。

本地附件备份读取聊天容器挂载的上传数据卷。任务只读原件，排除临时对话和到期待删文件，将普通视频和文件连同文件记录、文件夹相对路径、消息引用写入阿里云盘私有目录 `/Xwork-Chat-Backup/local-attachments`。内容和清单按版本保存并下载校验。首次单图云盘探针通过后，可以执行 `sh archive-chat-images.sh --video-drill`，用一条已有视频在隔离目录和临时数据库记录中验证恢复。`--local-only` 可单独执行所有普通本地附件的增量备份。日常任务沿用隔天授权验证门槛，失败时退避重试，总共最多尝试三次，执行 `sh archive-chat-images.sh --status` 可查看运行状态及最近一次归档统计。本地附件备份不参与图片到期清理。更新时一起安装 `archive-local-files.cjs`、`image-restore-drill.cjs`、`archive-chat-images.cjs` 和 `archive-chat-images.sh`。

PWA 首次安装按需加载流程图和 HEIC 转换器，用过的组件加入离线缓存。将构建输出中的 `maintain-pwa-releases.cjs` 与安装脚本放在同一暂存目录，安装脚本在健康检查通过后核对运行中的挂载和回滚配置。内容与权限一致的历史静态资源通过硬链接共用空间，当前版本与上一个回滚版本保留原文件。未被运行配置或回滚配置引用的旧目录移入 `.pwa-retired/`，可以按原目录名移回。
