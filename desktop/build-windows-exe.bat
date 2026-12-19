@echo off
setlocal
echo ======================================================
echo   DIPEN SYSTEM - Windows Installer (.exe) Builder
echo   Supports Node.js 22 / 24+
echo ======================================================
echo.

node -v
if errorlevel 1 (
  echo ERROR: Node.js is not installed or not in PATH.
  goto :error
)

set CSC_IDENTITY_AUTO_DISCOVERY=false
cd /d "%~dp0\.."

echo.
echo [1/4] Installing web app dependencies...
call npm install --no-audit --no-fund
if errorlevel 1 goto :error

echo.
echo [2/4] Building web frontend (dist)...
call npm run build
if errorlevel 1 goto :error

echo.
echo [3/4] Installing Electron desktop packager...
cd desktop
call npm install --no-audit --no-fund
if errorlevel 1 goto :error

echo.
echo [4/4] Building Windows installer (.exe)...
call npm run build:win
if errorlevel 1 goto :error

echo.
echo SUCCESS! Your installer is ready at:
echo   desktop\release\DIPEN-SYSTEM-Setup-1.0.0.exe
echo.
pause
exit /b 0

:error
echo.
echo BUILD FAILED. Please review the error above.
pause
exit /b 1
