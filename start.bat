@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装 Node.js 20 或 22+。
  pause
  exit /b 1
)

if not exist node_modules (
  echo 首次运行，正在自动安装依赖...
  if exist package-lock.json (
    call npm ci
  ) else (
    call npm install
  )
)

if not exist dist\index.html (
  echo 正在构建前端静态资源...
  call npm run build
)
rem 若拉取新代码导致 src\ 更新，server.ts 启动时会自动重新构建 dist\

set NODE_ENV=production
if "%PORT%"=="" set PORT=3000

echo 正在启动马斯克动态志 -^> http://localhost:%PORT%
echo 网络模式将自动检测（直连 / 系统代理 / 本地代理端口 7890/7897/10809 等）。

for /f "tokens=1,2 delims=." %%a in ('node -p "process.versions.node"') do (
  set NODE_MAJOR=%%a
  set NODE_MINOR=%%b
)

if !NODE_MAJOR! GTR 22 (
  node server.ts
) else if !NODE_MAJOR! EQU 22 if !NODE_MINOR! GEQ 6 (
  node server.ts
) else (
  call npx tsx server.ts
)
