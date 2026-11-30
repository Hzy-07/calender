@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "C:\Users\PC\tools\node\node.exe" set "PATH=C:\Users\PC\tools\node;%PATH%"

echo.
echo   日程 Agent - 本地启动
echo   ----------------------------------------

rem 1) 3000 上已经是本应用：直接开窗口，不重复起服务
powershell -NoProfile -Command "try { $r = Invoke-WebRequest 'http://127.0.0.1:3000' -UseBasicParsing -TimeoutSec 2; if ($r.Content -match 'Web Demo') { exit 0 } } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 (
  echo   检测到服务已在 3000 运行，直接打开应用窗口。
  start "" msedge --app=http://localhost:3000 --window-size=1320,900
  exit /b 0
)

rem 2) 3000 被别的程序占了就顺延（最多试到 3010），窗口跟着真实端口走
for /f %%p in ('powershell -NoProfile -Command "$p=3000; while ((Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) -and $p -lt 3010) { $p++ }; $p" 2^>nul') do set "AGENT_PORT=%%p"
if not defined AGENT_PORT set "AGENT_PORT=3000"

echo   端口: %AGENT_PORT%
echo   服务就绪后会自动弹出一个应用窗口（Edge 应用模式）
echo   关闭这个黑色窗口 = 停止服务
echo.

start "" /b node "%~dp0scripts\open-when-ready.mjs"
call npm run dev -- -p %AGENT_PORT%

echo.
echo   服务已停止。按任意键关闭窗口。
pause >nul
