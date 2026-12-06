@echo off
setlocal
set "GEOSTRAT_TASK=Geostrat AI Local Workspace"
schtasks.exe /Query /TN "%GEOSTRAT_TASK%" >nul 2>nul
if errorlevel 1 goto direct
schtasks.exe /Run /TN "%GEOSTRAT_TASK%" >nul 2>nul
if errorlevel 1 goto direct
powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "for ($i=0; $i -lt 18; $i++) { try { $null=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8787/' -TimeoutSec 1; exit 0 } catch { Start-Sleep -Milliseconds 650 } }; exit 1"
if errorlevel 1 goto direct
start "" "http://127.0.0.1:8787/"
exit /b 0

:direct
set "GEOSTRAT_NODE=node.exe"
where node.exe >nul 2>nul
if errorlevel 1 set "GEOSTRAT_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%GEOSTRAT_NODE%" "%~dp0local-chat-server.cjs" --open
if errorlevel 1 pause

