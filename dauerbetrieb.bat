@echo off
REM Dauerbetrieb: startet die Glaskugel und startet sie nach einem Absturz neu.
REM Wird vom Windows-Autostart minimiert aufgerufen. Beenden: Fenster schliessen.
title Trumps Glaskugel
cd /d "%~dp0"
set PYTHONUTF8=1
:loop
.venv\Scripts\python.exe -m glaskugel
if errorlevel 3 exit /b 0
echo Glaskugel beendet. Neustart in 60 Sekunden ...
timeout /t 60 /nobreak >nul
goto loop
