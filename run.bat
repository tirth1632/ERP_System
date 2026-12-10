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
  echo        Open http://localhost:3000/hrm in your browser.
  echo.
  pause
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

echo Syncing database schema and seeding demo data...
call npx prisma db push
if errorlevel 1 (
  echo [ERROR] prisma db push failed.
  pause
  exit /b 1
)

call npm run db:seed
if errorlevel 1 (
  echo [ERROR] Database seed failed.
  pause
  exit /b 1
)

where python >nul 2>nul
if %errorlevel%==0 (
  powershell -NoProfile -Command "try { $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 8765); $c.Close(); exit 0 } catch { exit 1 }"
  if errorlevel 1 (
    echo Starting InsightFace ArcFace service on port 8765...
    start "Joyous FaceService" /min cmd /c "python face\service.py"
  )
)

echo.
echo Starting Joyous Industries HRM at http://localhost:3000 ...
echo Press Ctrl+C to stop the server.
echo.
call npm run dev

endlocal
