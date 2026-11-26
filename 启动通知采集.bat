@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "C:\Users\PC\tools\node\node.exe" set "PATH=C:\Users\PC\tools\node;%PATH%"

echo.
echo   日程 Agent - 通知采集
echo   ----------------------------------------
echo   采集 Windows 通知中心的新通知（QQ / 微信 / 钉钉等）
echo   网页端点顶栏「通知」即可看到，并一键解析成日程
echo   关闭本窗口 = 停止采集
echo.

rem 通知桥没起就先起一个（后台最小化）
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 3101 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
if errorlevel 1 start "通知桥" /min cmd /c "node scripts\win\notify-bridge.mjs"

powershell -ExecutionPolicy Bypass -NoProfile -File "scripts\win\notification-collector.ps1"

echo.
echo   采集已停止。按任意键关闭窗口。
pause >nul
