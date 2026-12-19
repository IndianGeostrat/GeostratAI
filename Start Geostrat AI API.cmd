@echo off
setlocal
py -3 "%~dp0geostrat_api.py" --start-workspace
if errorlevel 1 pause
