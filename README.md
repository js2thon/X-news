# 马斯克动态志（FxTwitter 工程化服务）

基于 `api.fxtwitter.com` v2 接口构建的全栈 X（原 Twitter）动态阅读与数据代理服务，默认面向中国境内网络访问优化。

## 架构目录

- `server/config.ts`：统一环境变量与默认参数校验
- `server/validation.ts`：用户名、推文 ID、分页游标与媒体代理域名白名单校验
- `server/cache.ts`：内存（L1）+ 磁盘（L2）双层快照缓存，支持过期离线兜底
- `server/rateLimiter.ts`：轻量级按 IP 速率限制中间件
- `server/fxClient.ts`：FxTwitter 客户端（支持多上游故障转移、出站代理、数字 ID 映射、数据归一化）
- `server/mediaProxy.ts`：仅允许 `pbs.twimg.com`、`video.twimg.com`、`abs.twimg.com` 的 HTTPS 流式媒体代理（支持 `Range` 视频拖拽与内容类型白名单）
- `server/routes.ts`：版本化 REST API（`/api/v1/*`）与兼容路由（`/api/*`）
- `server.ts`：Express 服务入口（开发环境挂载 Vite，生产环境托管 `dist/`）

## API 接口

- `GET /api/v1/health`：健康检查、公开运行摘要与缓存统计
- `GET /api/v1/profile/:handle`：获取账号档案（支持 `?refresh=1`）
- `GET /api/v1/tweets/:handle?limit=10&includeReplies=false&sort=latest`：获取归一化后的最新动态（支持 `&raw=1` 返回原始 FxTwitter 结构、`&cursor=` 分页）
- `GET /api/v1/media/:handle`：获取含图片/视频的动态列表
- `GET /api/v1/status/:handle/:id`：查询单条动态详情
- `GET /api/v1/media-proxy?url=<encoded_twimg_https_url>`：代理转发图片、头像、横幅与 MP4 视频流

## 中国境内稳定访问方案

前端已彻底移除 Google Fonts 外部字体依赖，所有 `twimg.com` 头像、配图、横幅和视频默认经由本服务 `/api/v1/media-proxy` 同源转发。

按你的部署位置选择其一：

1. **推荐：海外节点直接部署（香港 / 新加坡 / 日本 / 欧美）**
   - 直接运行本项目并绑定自己的 HTTPS 域名（或配合国内 CDN 仅缓存静态资源），服务器直连 `api.fxtwitter.com` 与 `twimg.com`，国内用户只需访问你的域名即可。
2. **境内服务器 + 出站代理**
   - 在环境变量设置 `OUTBOUND_PROXY_URL=http://your-proxy:port`（亦兼容 `HTTPS_PROXY` / `HTTP_PROXY`），服务端的 FxTwitter 请求和媒体流代理会自动走该出站代理。
3. **境内服务器 + 自建上游镜像**
   - 在海外部署反向代理节点后，配置 `FXTWITTER_BASE_URLS=https://mirror1.example.com,https://api.fxtwitter.com`，主节点不可用时自动切换下一节点，全部失败时自动回退至磁盘缓存快照。

## 本地与 Docker 运行

```bash
# 本地开发
npm install
npm run dev

# 生产构建与启动
npm run build
NODE_ENV=production npm start

# Docker 部署（挂载缓存目录实现重启保留快照）
docker build -t musk-dispatch .
docker run -d -p 3000:3000 -v $(pwd)/data:/app/data --env-file .env musk-dispatch
```
