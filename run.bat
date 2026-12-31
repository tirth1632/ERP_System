@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================
echo   Joyous Industries CRM - Windows Launcher
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  pause
  exit /b 1
)

if not exist ".env" (
  if exist ".env.example" (
    echo Creating .env from .env.example...
    copy /Y ".env.example" ".env" >nul
  ) else (
    echo [ERROR] Missing .env and .env.example.
    pause
    exit /b 1
  )
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install --legacy-peer-deps
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo Checking if server is already running on port 3000...
powershell -NoProfile -Command "try { $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 3000); $c.Close(); exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  echo.
  echo [INFO] Server is already running at http://localhost:3000
  if /i "%~1"=="demo" (
    echo [INFO] Demo mode did not start. The existing server is still running.
    echo If demo logins are missing, close the existing server with Ctrl+C,
    echo then open run-demo.bat again and restart Phone sync.
    pause
    exit /b 1
  )
  echo For Wi-Fi pairing, open Phone sync in the admin header.
  exit /b 0
)

echo Generating Prisma Client...
call npx prisma generate
if errorlevel 1 (
  echo [ERROR] prisma generate failed.
  pause
  exit /b 1
)

echo Ensuring PostgreSQL database is running...
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\ensure-db.ps1"
if errorlevel 1 (
  echo.
  echo [WARNING] Could not connect to PostgreSQL automatically.
  echo           Check DATABASE_URL in .env and re-run run.bat.
  echo.
  pause
  exit /b 1
)

echo Syncing database schema...
call npx prisma db push
if errorlevel 1 (
  echo [ERROR] prisma db push failed.
  pause
  exit /b 1
)

node scripts\sync-company-schemas.mjs
if errorlevel 1 (
  echo [ERROR] Could not sync additional company schemas.
  pause
  exit /b 1
)

if /i "%~1"=="demo" (
  call npm run db:seed
  if errorlevel 1 (
    echo [ERROR] Demo seed failed.
    pause
    exit /b 1
  )
)

echo.
echo Starting Joyous Industries HRM at http://localhost:3000 ...
echo Website contact form: http://127.0.0.1:5173/contact
set "JOYOUS_LOCAL_WEBSITE=1"
echo For Wi-Fi pairing, open Phone sync in the admin header.
echo Press Ctrl+C to stop the server.
echo.
if /i "%~1"=="demo" (
  set "JOYOUS_LOCAL_BUILD="
  echo Demo mode - use Phone sync and Generate admin code for admin access.
  goto startPortal
)
node scripts\local-build.mjs
if errorlevel 1 (
  echo [ERROR] Build failed. Fix the error above or use run-demo.bat for development.
  pause
  exit /b 1
) else (
  set "JOYOUS_LOCAL_BUILD=1"
)
:startPortal
node scripts\dev-with-face.mjs -H 127.0.0.1 -p 3000

endlocal
