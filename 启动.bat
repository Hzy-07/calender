@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "C:\Users\PC\tools\node\node.exe" set "PATH=C:\Users\PC\tools\node;%PATH%"

echo.
echo   日程 Agent - 本地启动
echo   ----------------------------------------
echo   服务就绪后会自动弹出一个应用窗口（Edge 应用模式）
echo   关闭这个黑色窗口 = 停止服务
echo.

rem 后台等 3000 端口就绪，再用 Edge 应用模式打开（无地址栏）
start "" /b node "%~dp0scripts\open-when-ready.mjs"

call npm run dev

echo.
echo   服务已停止。按任意键关闭窗口。
pause >nul
