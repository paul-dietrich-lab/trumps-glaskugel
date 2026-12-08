@echo off
REM Startet Trumps Glaskugel. Fenster offen lassen, solange das Tool laufen soll.
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist .venv\Scripts\python.exe (
  echo Die Umgebung fehlt noch. Bitte zuerst einrichten.bat ausfuehren.
  pause
  exit /b 1
)
.venv\Scripts\python.exe -m glaskugel %*
pause
