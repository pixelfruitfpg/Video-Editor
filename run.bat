
@echo off
title Fruit Playground Server

cd /d "%~dp0"

echo Activating virtual environment...
call venv_tts\Scripts\activate.bat

echo Starting server...
python server.py

pause
