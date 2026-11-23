@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   日程 Agent - 本地启动
echo   ----------------------------------------
echo   服务启动后浏览器会自动打开 http://localhost:3000
echo   关闭这个黑色窗口 = 停止服务
echo.
start "" cmd /c "timeout /t 10 >nul & start http://localhost:3000"
call npm run dev
echo.
echo   服务已停止。按任意键关闭窗口。
pause >nul
