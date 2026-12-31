@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "ELECTRON_EXE=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%ELECTRON_EXE%" (
  echo [ERROR] Electron executable not found: %ELECTRON_EXE%
  echo Please run npm install first.
  pause
  exit /b 1
)
echo [Desktop Pet] Starting in debug console mode...
"%ELECTRON_EXE%" "%~dp0." --enable-logging
pause
