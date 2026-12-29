@echo off
setlocal
cd /d "%~dp0"
set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if defined ANDROID_HOME set "ADB=%ANDROID_HOME%\platform-tools\adb.exe"
if not exist "%ADB%" (
  echo Android SDK platform-tools could not be found. Set ANDROID_HOME.
  goto fail
)
set "APK=app\build\outputs\apk\debug\app-debug.apk"
if not exist "%APK%" (
  echo Build the debug APK first with gradlew.bat assembleDebug
  goto fail
)
echo Checking the portal on this PC...
powershell.exe -NoProfile -Command "try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 20; if ($health.db -ne 'connected') {exit 1} } catch {exit 1}"
if errorlevel 1 (
  echo Start the database and run npm.cmd run dev -- -H 127.0.0.1 -p 3000
  echo from the Joyous project folder. Then run this file again.
  goto fail
)
"%ADB%" devices -l
"%ADB%" -d get-state >nul 2>nul
if errorlevel 1 (
  echo Connect one Android phone with a USB data cable. Enable USB debugging on
  echo the phone and accept the prompt for this trusted computer, then retry.
  goto fail
)
"%ADB%" -d install -r "%APK%"
if errorlevel 1 goto fail
"%ADB%" -d reverse tcp:3000 tcp:3000
if errorlevel 1 goto fail
echo Ready. Open Joyous Employee on the phone. Keep the USB cable connected.
echo Run this again after reconnecting. Use HTTPS setup only once hosted.
pause
exit /b 0
:fail
pause
exit /b 1
