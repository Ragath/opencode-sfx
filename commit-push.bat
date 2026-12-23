@echo off
setlocal
cd /d "%~dp0"

if "%~1"=="" (
  echo Usage: commit-push.bat "commit message"
  exit /b 1
)

call npm run typecheck || exit /b 1
call npm run build:dist || exit /b 1

git add -A || exit /b 1
git commit -m %1 -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>" || exit /b 1
git push
