@echo off
setlocal
rem Run "Dorozhny Kontrol" on Windows without Docker. Options are passed through, e.g. run-local.cmd -Port 8080
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run-local.ps1" %*
set "dk_exit_code=%errorlevel%"
if not "%dk_exit_code%"=="0" pause
exit /b %dk_exit_code%
