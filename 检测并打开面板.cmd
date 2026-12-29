@echo off
setlocal
cd /d "%~dp0"
node scripts\panel-check.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
start "" "http://127.0.0.1:4187/"
pause
