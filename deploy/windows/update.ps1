# Update to a new release: stop, get the code, install, build, migrate, start.
$App = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $App
Stop-ScheduledTask -TaskName 'Wheel King Mail Intelligence' -ErrorAction SilentlyContinue
git pull
npm ci --no-audit --no-fund
npm run build
npm run migrate
Start-ScheduledTask -TaskName 'Wheel King Mail Intelligence'
