#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js 20 或 22+。"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
NODE_MINOR="$(node -p "process.versions.node.split('.')[1]")"

if [ ! -d node_modules ]; then
  echo "首次运行，正在自动安装依赖..."
  if [ -f package-lock.json ]; then
    npm ci
  else
    npm install
  fi
fi

if [ ! -f dist/index.html ] || [ -n "$(find src index.html -newer dist/index.html 2>/dev/null | head -n 1)" ]; then
  echo "正在构建前端静态资源..."
  npm run build
fi

export NODE_ENV=production
export PORT="${PORT:-3000}"

echo "正在启动马斯克动态志 -> http://localhost:${PORT}"
echo "网络模式将自动检测（直连 / 系统代理 / 本地代理端口 7890/7897/10809 等）。"

if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 6 ]; }; then
  exec node server.ts
else
  exec npx tsx server.ts
fi
