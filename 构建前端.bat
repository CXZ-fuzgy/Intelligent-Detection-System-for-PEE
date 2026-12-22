@echo off
chcp 65001 >nul
title 构建劳保智检前端
cd /d "%~dp0"
where npm >nul 2>nul
if %errorlevel% neq 0 (
  echo 未找到 npm。请先安装 Node.js 20+：https://nodejs.org
  pause
  exit /b 1
)
call npm run build:web
echo.
echo 构建完成，输出目录：dist\public
echo 双击“启动劳保智检.bat”即可运行。
pause
