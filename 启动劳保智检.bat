@echo off
chcp 65001 >nul
title 劳保智检 PEE4.0.0 - 本机启动
cd /d "%~dp0"
set "NODE_EXE="
where node >nul 2>nul
if %errorlevel%==0 set "NODE_EXE=node"
if defined NODE_EXE goto runNode
if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if defined NODE_EXE goto runNode
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if defined NODE_EXE goto runNode
if exist "D:\Noje.js\node.exe" set "NODE_EXE=D:\Noje.js\node.exe"
if defined NODE_EXE goto runNode

where python >nul 2>nul
if %errorlevel%==0 goto runPython
where py >nul 2>nul
if %errorlevel%==0 goto runPy

echo.
echo 未找到 Node.js 或 Python，无法启动本机服务。
echo 请安装 Node.js 20 及以上版本（https://nodejs.org），或安装 Python 3.10+。
echo.
pause
goto end

:runNode
"%NODE_EXE%" "启动服务.mjs"
goto end

:runPython
python "启动服务.py"
goto end

:runPy
py -3 "启动服务.py"
goto end

:end
echo.
echo 劳保智检服务已停止。按任意键关闭窗口。
pause >nul
