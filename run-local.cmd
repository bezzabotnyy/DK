@echo off
rem Run "Dorozhny Kontrol" on Windows without Docker. Options are passed through, e.g. run-local.cmd -Port 8080
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run-local.ps1" %*
if errorlevel 1 pause
