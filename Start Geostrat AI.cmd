@echo off
setlocal
set "GEOSTRAT_NODE=node.exe"
where node.exe >nul 2>nul
if errorlevel 1 set "GEOSTRAT_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%GEOSTRAT_NODE%" "%~dp0local-chat-server.cjs" --open
if errorlevel 1 pause

