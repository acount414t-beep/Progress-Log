@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo.
echo  ==========================================
echo   Progress Logs - Android APK
echo   Requires: Node.js, Java JDK 21, Android SDK
echo   (the same setup that built Column Log)
echo  ==========================================
echo.

where node >nul 2>&1 || (
    echo  ERROR: Node.js not found. Install from https://nodejs.org
    pause & exit /b 1
)
echo  Node.js: & node -v

rem Point Gradle at the Android SDK if local.properties is missing
if not exist "android\local.properties" (
    set "SDK=%ANDROID_HOME%"
    if "!SDK!"=="" set "SDK=%LOCALAPPDATA%\Android\Sdk"
    if not exist "!SDK!" (
        echo  ERROR: Android SDK not found at !SDK!
        echo  Install Android Studio, or set ANDROID_HOME to your SDK folder.
        pause & exit /b 1
    )
    set "SDKESC=!SDK:\=\\!"
    echo sdk.dir=!SDKESC!> "android\local.properties"
    echo  Android SDK: !SDK!
)

if not exist "node_modules" (
    echo.
    echo  Installing dependencies...
    call npm install
    if !ERRORLEVEL! neq 0 ( echo  npm install failed & pause & exit /b 1 )
)

echo.
echo  Building the app...
call npm run build
if !ERRORLEVEL! neq 0 ( echo  Web build failed. & pause & exit /b 1 )

call npx cap sync android
if !ERRORLEVEL! neq 0 ( echo  cap sync failed. & pause & exit /b 1 )

echo.
echo  Building APK...
pushd android
call gradlew.bat assembleDebug
set "GRADLE_ERR=!ERRORLEVEL!"
popd
if not "!GRADLE_ERR!"=="0" ( echo  Android build failed. & pause & exit /b 1 )

if not exist "dist-android" mkdir dist-android
copy /Y "android\app\build\outputs\apk\debug\app-debug.apk" "dist-android\Progress-Logs.apk" >nul

echo.
echo  BUILD COMPLETE - dist-android\Progress-Logs.apk
echo  Copy it to the phone and open it to install.
echo  (Installs alongside Column Log - it has its own app ID.)
echo.
explorer "dist-android"
pause
