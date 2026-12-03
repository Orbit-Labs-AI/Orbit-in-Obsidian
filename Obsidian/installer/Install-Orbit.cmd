@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "status=%ERRORLEVEL%"
echo.
pause
exit /b %status%
