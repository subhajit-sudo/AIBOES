@echo off
setlocal
cd /d "%~dp0"

echo.
echo  RERF - Online Examination System
echo  ----------------------------------

if not exist ".env" (
  echo Creating .env from .env.example...
  copy /Y ".env.example" ".env" >nul
  if errorlevel 1 (
    echo Could not create .env. Check that .env.example is present.
    pause
    exit /b 1
  )
)

findstr /I "mongodb+srv://" .env >nul 2>nul
if not errorlevel 1 (
  echo Using the MongoDB Atlas connection from .env.
) else (
  where docker >nul 2>nul
  if errorlevel 1 (
    echo Docker was not found. Make sure the MongoDB connection in .env is running.
  ) else (
    echo Starting local MongoDB...
    docker compose up -d mongodb
    if errorlevel 1 (
      echo Could not start MongoDB. Start Docker Desktop and try again.
      pause
      exit /b 1
    )
  )
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating Python virtual environment...
  where py >nul 2>nul
  if errorlevel 1 (
    python -m venv .venv
  ) else (
    py -3 -m venv .venv
  )
  if errorlevel 1 (
    echo Could not create the virtual environment. Install Python 3.10 or newer.
    pause
    exit /b 1
  )
)

echo Preparing a private local signing key...
".venv\Scripts\python.exe" -c "from pathlib import Path; import secrets; p=Path('.env'); lines=p.read_text(encoding='utf-8-sig').splitlines(); lines=[('SECRET_KEY='+secrets.token_urlsafe(64) if line.startswith('SECRET_KEY=') and line.partition('=')[2].strip() in ('','replace-with-a-long-random-secret','dev-only-change-this-secret-before-deployment') else line) for line in lines]; p.write_text('\n'.join(lines)+'\n', encoding='utf-8')"
if errorlevel 1 (
  echo Could not prepare the signing key in .env. Check file permissions.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\.aibo_es_deps_installed" (
  echo Installing Python dependencies. This may take a few minutes the first time...
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto :dependency_error
  type nul > ".venv\Scripts\.aibo_es_deps_installed"
)

echo.
echo Starting RERF at http://127.0.0.1:8000
echo Keep this window open while using the system. Press Ctrl+C to stop it.
echo.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://127.0.0.1:8000'"
".venv\Scripts\python.exe" manage.py runserver
exit /b %errorlevel%

:dependency_error
echo Could not install Python dependencies. Check your internet connection and try again.
pause
exit /b 1
