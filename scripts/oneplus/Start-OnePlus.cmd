@echo off
powershell.exe -NoProfile -File "%~dp0stage.ps1" -Action Start
if errorlevel 1 pause
