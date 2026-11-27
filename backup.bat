@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\manara.ps1" -Action Backup %*
exit /b %errorlevel%
