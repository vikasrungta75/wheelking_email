@echo off
cd /d "%~dp0\..\.."
if not exist logs mkdir logs
call npx tsx server/main.ts >> logs\wkmail.log 2>&1
