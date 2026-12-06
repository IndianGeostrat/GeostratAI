@echo off
setlocal
set "GEOSTRAT_NODE=node.exe"
where node.exe >nul 2>nul
if errorlevel 1 set "GEOSTRAT_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
echo Keep the Local AI workspace running on this computer.
echo Open the Wi-Fi address below and enter your Local AI access code.
"%GEOSTRAT_NODE%" "%~dp0local-access.cjs" --lan
if errorlevel 1 pause
