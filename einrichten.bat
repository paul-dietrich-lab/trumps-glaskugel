@echo off
REM Einmalige Einrichtung: virtuelle Umgebung mit Python 3.13 und Pakete installieren.
cd /d "%~dp0"
py -3.13 -m venv .venv || (echo Python 3.13 nicht gefunden. & pause & exit /b 1)
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r requirements.txt
echo.
echo Fertig. Starten mit start.bat
pause
