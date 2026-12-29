@echo off
setlocal
cd /d "%~dp0.."
node --disable-warning=ExperimentalWarning --env-file-if-exists=.env server.mjs --desktop
if not "%errorlevel%"=="20" goto done
node scripts\panel-check.mjs
if errorlevel 1 goto done
start "" "http://127.0.0.1:4187/"
exit /b 0
:done
pause
