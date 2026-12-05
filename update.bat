@echo off
rem Copies the behavior pack and resource pack into Minecraft's development folders
rem and builds dist\UntamedWilds.mcaddon.
rem Usage: update.bat            (pauses at the end when double-clicked)
rem        update.bat --no-pause
setlocal

set "ROOT=%~dp0"
set "SRC_BP=%ROOT%bedrock\UW_BP"
set "SRC_RP=%ROOT%bedrock\UW_RP"
set "BP_NAME=Untamed Wilds BP"
set "RP_NAME=Untamed Wilds RP"
set "ADDON_NAME=UntamedWilds_v1.0.1"

rem Bedrock 1.21.120+ (GDK) location first, older UWP location as fallback
set "MOJANG=%APPDATA%\Minecraft Bedrock\Users\Shared\games\com.mojang"
if not exist "%MOJANG%" set "MOJANG=%LOCALAPPDATA%\Packages\Microsoft.MinecraftUWP_8wekyb3d8bbwe\LocalState\games\com.mojang"
if not exist "%MOJANG%" (
  echo [ERROR] Could not find the Minecraft Bedrock com.mojang folder.
  set "FAILED=1"
  goto :end
)

echo Minecraft folder: %MOJANG%
echo.

rem Regenerate the packs from the Java mod sources (tools\build.js)
where node >nul 2>nul && (
  node "%ROOT%tools\build.js" >nul
  if errorlevel 1 (
    echo [ERROR] tools\build.js failed
    set "FAILED=1"
    goto :end
  )
)

call :sync "%SRC_BP%" "%MOJANG%\development_behavior_packs\%BP_NAME%" || goto :end
call :sync "%SRC_RP%" "%MOJANG%\development_resource_packs\%RP_NAME%" || goto :end

rem The .mcaddon is only built on request: update.bat --no-pause --mcaddon
echo %* | "%SystemRoot%\System32\find.exe" /i "--mcaddon" >nul || goto :done
echo Building dist\%ADDON_NAME%.mcaddon ...
if not exist "%ROOT%dist" mkdir "%ROOT%dist"
rem Windows' tar writes zip entries with "/" separators; PowerShell 5.1 Compress-Archive writes "\",
rem which Minecraft on mobile and consoles may fail to import.
set "STAGE=%TEMP%\%ADDON_NAME%_mcaddon"
if exist "%STAGE%" rmdir /s /q "%STAGE%"
call :sync "%SRC_BP%" "%STAGE%\%BP_NAME%" || goto :end
call :sync "%SRC_RP%" "%STAGE%\%RP_NAME%" || goto :end
if exist "%ROOT%dist\%ADDON_NAME%.mcaddon" del /q "%ROOT%dist\%ADDON_NAME%.mcaddon"
"%SystemRoot%\System32\tar.exe" -a -cf "%ROOT%dist\%ADDON_NAME%.zip" -C "%STAGE%" "%BP_NAME%" "%RP_NAME%"
if errorlevel 1 (
  echo [ERROR] Failed to build the .mcaddon
  set "FAILED=1"
  goto :end
)
move /y "%ROOT%dist\%ADDON_NAME%.zip" "%ROOT%dist\%ADDON_NAME%.mcaddon" >nul
rmdir /s /q "%STAGE%"

:done
echo.
echo Done. In game: run /reload for script/function changes, or re-open the world
echo for entity, resource pack, or manifest changes.
goto :end

:sync
echo Syncing %~nx1 -^> %~2
robocopy "%~1" "%~2" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo [ERROR] robocopy failed for %~1
  set "FAILED=1"
  exit /b 1
)
exit /b 0

:end
if /i not "%~1"=="--no-pause" pause
if defined FAILED exit /b 1
exit /b 0
