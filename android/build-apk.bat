@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem ---------- 1) JDK 21 ----------
if not defined JAVA_HOME if exist "%USERPROFILE%\tools\jdk-21\bin\java.exe" set "JAVA_HOME=%USERPROFILE%\tools\jdk-21"
if not defined JAVA_HOME (
  echo [错误] 找不到 JDK 21。请设置 JAVA_HOME，或把 JDK 解压到 %USERPROFILE%\tools\jdk-21。
  exit /b 1
)

rem ---------- 2) Android SDK ----------
if not defined ANDROID_HOME if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
if not defined ANDROID_HOME if exist "D:\Android\sdk\platform-tools\adb.exe" set "ANDROID_HOME=D:\Android\sdk"
if not defined ANDROID_HOME if not exist "local.properties" (
  echo [错误] 找不到 Android SDK：设置 ANDROID_HOME，或在 android\local.properties 里写 sdk.dir=...
  exit /b 2
)

echo   JAVA_HOME    = %JAVA_HOME%
if defined ANDROID_HOME echo   ANDROID_HOME = %ANDROID_HOME%

rem ---------- 3) WebView 静态产物 ----------
if not exist "app\src\main\assets\index.html" (
  echo [1/3] 生成 WebView 静态产物 ...
  call node "..\scripts\build-webview.mjs"
  if errorlevel 1 exit /b 3
) else (
  echo [1/3] WebView 静态产物已存在，跳过（要更新先 npm run build:webview）
)

echo [2/3] 打包 debug APK ...
call gradlew.bat assembleDebug %*
if errorlevel 1 exit /b 4

echo [3/3] 产物：%CD%\app\build\outputs\apk\debug\app-debug.apk
endlocal
