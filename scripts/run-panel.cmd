@echo off
rem PixelForge background launcher, called by run-panel-hidden.vbs (scheduled task) or by hand.
rem Skips the start when port 4187 is already listening. Logs go to logs\server.log and logs\server-error.log.
rem Keep this file ASCII-only: cmd.exe reads it with the local ANSI code page.
setlocal
cd /d "%~dp0.."

set "LOGDIR=%~dp0..\logs"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"

rem ASCII-only timestamp, avoids the localized weekday in %DATE%
set "STAMP="
for /f "tokens=1,2,3 delims=/-." %%a in ("%DATE:/=-%") do set "STAMP=%%a-%%b-%%c"
if not defined STAMP set "STAMP=%DATE%"

netstat -ano -p tcp | findstr /r /c:"LISTENING" | findstr /c:":4187 " >nul 2>nul
if not errorlevel 1 (
  echo [%STAMP% %TIME%] port 4187 already listening, skip.>> "%LOGDIR%\server.log" 2>nul
  exit /b 0
)

echo [%STAMP% %TIME%] starting PixelForge...>> "%LOGDIR%\server.log"
node --disable-warning=ExperimentalWarning --env-file-if-exists=.env server.mjs >> "%LOGDIR%\server.log" 2>> "%LOGDIR%\server-error.log"
rem Capture node's exit code first: the echo below resets %errorlevel% to 0,
rem and the scheduler only restarts the task when the wrapper reports a failure.
set "RC=%errorlevel%"
echo [%STAMP% %TIME%] PixelForge exited with code %RC%.>> "%LOGDIR%\server.log" 2>nul
exit /b %RC%
