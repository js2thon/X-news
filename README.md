# 马斯克动态志（FxTwitter 工程化服务）

基于 `api.fxtwitter.com` v2 接口构建的全栈 X（原 Twitter）动态阅读与数据代理服务，**拉取即可本地运行，无需手动配置 `.env` 或代理变量**，自动适配中国境内网络环境。

## 一键启动（零配置）

### 方式 1：脚本一键启动（推荐）

- **macOS / Linux**：
  ```bash
  ./start.sh
  ```
- **Windows**：双击 `start.bat`

脚本会自动完成：依赖安装（若缺少 `node_modules`）→ 前端构建（若缺少 `dist/`）→ 自动检测 Node 版本与可用代理 → 启动 `http://localhost:3000`。

### 方式 2：Docker Compose 一键启动

```bash
docker compose up -d --build
```

已内置 `host.docker.internal` 映射与 `./data:/app/data` 持久化缓存目录，容器内也能自动发现宿主机上的本地代理端口。

### 方式 3：手动命令启动

```bash
npm install
NODE_ENV=production npm start
```

即便忘记先执行 `npm run build`，服务在生产模式下检测到缺少 `dist/index.html` 也会自动完成构建后启动。

## 自动化代理检测机制（无需人为干预）

服务端启动及遇到网络波动时，按以下顺序**自动探测并自愈**：

1. **环境变量代理**（若已设置 `OUTBOUND_PROXY_URL` / `HTTPS_PROXY` / `HTTP_PROXY`）
2. **直连上游**（海外网络或已开启 TUN 全局透明代理时自动直连）
3. **操作系统代理**（自动读取 macOS `scutil --proxy`、Windows 注册表系统代理、Linux GNOME 系统代理）
4. **常见本地代理端口探测**（自动扫描 `7890` / `7897` / `10809` / `1087` / `6152` / `1082` / `7891` / `7893` / `8118` / `10808` / `8888` / `8080`，Docker 内同时探测宿主机 `host.docker.internal`）
5. **自动重试与离线兜底**：若启动时还没开代理，之后开启代理并点击「刷新动态」即可自动重新检测并恢复；若上游暂时不可达，会自动回退显示本地磁盘缓存快照。

前端已彻底移除 Google Fonts 外部字体依赖，所有 `twimg.com` 头像、横幅、配图和视频流默认经由同源 `/api/v1/media-proxy` 转发，支持 `Range` 视频拖拽播放。

## API 接口

- `GET /api/v1/health`：健康检查、自动检测网络模式与缓存统计（脱敏，不泄露代理地址）
- `GET /api/v1/profile/:handle`：获取账号档案（支持 `?refresh=1`）
- `GET /api/v1/tweets/:handle?limit=10&includeReplies=false&sort=latest`：获取归一化最新动态（支持 `&raw=1` 与 `&cursor=`）
- `GET /api/v1/media/:handle`：获取含图片/视频的动态列表
- `GET /api/v1/status/:handle/:id`：查询单条动态详情
- `GET /api/v1/search?q=Starship&scope=all&sort=latest&limit=30`：全站 X 关键词检索（支持中英文、多关键词与 `"精确短语"`；优先尝试 FxTwitter `/2/search`，受限时自动启用免密钥全站 X 索引发现 + FxTwitter 详情补全，并以多账号深度时间线与本地快照作为兜底）
- `GET /api/v1/trends`：获取实时 X 热搜话题
- `GET /api/v1/media-proxy?url=<encoded_twimg_https_url>`：代理转发 X 官方图片、头像、横幅与 MP4 视频流

## 架构目录

- `server/proxyAutoDetect.ts`：跨平台代理自动检测、连通性探测与失败自愈切换
- `server/globalDiscovery.ts`：免密钥全站 X 推文发现（Google News `site:x.com` 索引 + 批量解码 + FxTwitter 详情补全）
- `server/search.ts`：三层混合关键词检索引擎（原生搜索优先 + 全站发现 + 多账号时间线与本地快照兜底）
- `server/config.ts`：环境变量与默认参数校验
- `server/validation.ts`：用户名、推文 ID、分页游标与媒体代理域名白名单校验
- `server/cache.ts`：内存（L1）+ 磁盘（L2）双层快照缓存，支持过期离线兜底
- `server/rateLimiter.ts`：按 IP 速率限制中间件
- `server/fxClient.ts`：FxTwitter 客户端（多镜像故障转移、永久 ID 映射、数据归一化）
- `server/mediaProxy.ts`：仅允许 `twimg.com` 的 HTTPS 流式媒体代理（支持 `Range`）
- `server/routes.ts`：版本化 REST API（`/api/v1/*`）与兼容路由（`/api/*`）
- `server.ts`：Express 入口（缺失 `dist/` 时生产模式自动构建）
