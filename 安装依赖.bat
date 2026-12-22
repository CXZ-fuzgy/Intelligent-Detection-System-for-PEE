@echo off
chcp 65001 >nul
title 安装/更新前端依赖
cd /d "%~dp0"
where npm >nul 2>nul
if %errorlevel% neq 0 (
  echo 未找到 npm。请先安装 Node.js 20+：https://nodejs.org
  pause
  exit /b 1
)
call npm install
echo.
echo 依赖安装完成。开发运行：npm run dev
pause
