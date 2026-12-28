@echo off
setlocal
rem ARC-09-C389: with Node.js 20 or later the installer starts here, without PowerShell: a script policy that a company sets with Group
rem Policy wins over -ExecutionPolicy Bypass and stops bootstrap.ps1. An older Node.js, or none, still goes to PowerShell, which finishes
rem design-only without Node.js. `-h` is answered there too: the Node.js side has long flags only. `node.exe` by its whole name: a
rem `node.cmd` on PATH would not come back here without `call`.
rem The jump stands on the line of Node.js: cmd has read it before the installer starts, which may put this very file back.
if /i "%~1"=="-h" goto :powershell
where node.exe >nul 2>nul || goto :powershell
node.exe -e "process.exit(+process.versions.node.split('.')[0]>=20?0:1)" >nul 2>nul || goto :powershell
for %%I in ("%~dp0.") do set "CLAUDE_PROJECT_DIR=%%~fI"
node.exe "%~dp0tools\snowarch\bin\snowarch.mjs" bootstrap %* & goto :done
:powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bootstrap.ps1" %*
:done
set "RC=%ERRORLEVEL%"
echo %CMDCMDLINE% | find /i "%~nx0" >nul && if "%~1"=="" pause
endlocal & exit /b %RC%
