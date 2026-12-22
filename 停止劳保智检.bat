@echo off
chcp 65001 >nul
title 停止劳保智检
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c=Get-NetTCPConnection -LocalPort 46800 -State Listen -ErrorAction SilentlyContinue; if($c){$c.OwningProcess | Select-Object -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue; Write-Host ('已停止进程 ' + $_) }} else { Write-Host '没有发现正在运行的劳保智检服务。' }"
echo.
echo 按任意键关闭窗口。
pause >nul
