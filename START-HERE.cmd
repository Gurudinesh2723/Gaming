@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install Node 24 from https://nodejs.org & pause & exit /b 1)
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" || (echo Node 24 or newer is needed. & node -v & pause & exit /b 1)
if not exist backend\node_modules\.package-lock.json (
  echo Installing packages, this takes a few minutes...
  call npm run install:all || (echo Install failed. & pause & exit /b 1)
) else if not exist frontend\node_modules\.package-lock.json (
  echo Installing frontend packages, this takes a few minutes...
  call npm run install:all || (echo Install failed. & pause & exit /b 1)
)
echo Starting ProxPlay. Open http://localhost:5173 when it says ready.
call npm run dev
pause
