@echo off
setlocal
title Orbitune - Local Studio (http://127.0.0.1:5173)
cd /d "%~dp0frontend"

rem Internal helper mode: wait until Vite answers, then open the browser.
if /i "%~1"=="--wait-open" goto wait_open
rem Internal helper mode: run the local neural separation API.
if /i "%~1"=="--api" goto api

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on PATH.
  echo Install Node.js 20 LTS from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Setup] Installing frontend dependencies. This happens once.
  call npm install
  if errorlevel 1 (
    echo.
    echo [ERROR] npm install failed. Check your network connection and try again.
    echo.
    pause
    exit /b 1
  )
)

echo.
echo  Orbitune - offline stem studio
echo  Address : http://127.0.0.1:5173
echo  Browser opens by itself as soon as the server is ready.
echo.
echo  Keep this window open while you use Orbitune.
echo  Close this window or press Ctrl+C to stop the server.
echo.

rem Local AI: start the Python API so real source separation is available.
set "APIPY=%~dp0backend\.venv\Scripts\python.exe"
if exist "%APIPY%" (
  curl -s -o NUL --max-time 2 http://127.0.0.1:8000/api/health
  if errorlevel 1 (
    echo [Setup] Starting the separation API on port 8000.
    start "Orbitune API" /min cmd /c ""%~f0" --api"
  ) else (
    echo [Setup] Separation API already running on port 8000.
  )
) else (
  echo [Note] No Python environment in backend\.venv - Local AI stays off, Browser DSP only.
)

start "" /min cmd /c ""%~f0" --wait-open"
call npm run dev

echo.
echo [Orbitune] Server stopped. Press any key to close this window.
pause
exit /b 0

:wait_open
for /l %%i in (1,1,90) do (
  curl -s -o NUL --max-time 2 http://127.0.0.1:5173/
  if not errorlevel 1 goto open_browser
  ping -n 2 127.0.0.1 >NUL
)
exit /b 0

:open_browser
start "" http://127.0.0.1:5173/
exit /b 0

:api
cd /d "%~dp0backend"
".venv\Scripts\python.exe" -m uvicorn main:app --host 127.0.0.1 --port 8000
exit /b 0
