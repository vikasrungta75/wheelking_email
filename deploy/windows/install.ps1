<#
  Wheel King Mail Intelligence: one-time install (or repair) on Wheel King's Windows server (SOW Schedule 2:
  4 vCPU, 16 GB RAM, 200 GB SSD, PostgreSQL 15+ on the same server).
  Needs Node.js 22 LTS and PostgreSQL 15+ installed first. Run in PowerShell as administrator from the app folder:
      powershell -ExecutionPolicy Bypass -File deploy\windows\install.ps1
  Creates the database, writes .env (if missing), installs packages, builds the web app, registers a Windows
  scheduled task that starts the app at boot and restarts it, and a nightly database backup.
#>
$ErrorActionPreference = 'Stop'
$App = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $App
Write-Host "App folder: $App"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22 LTS from https://nodejs.org and run this again.' }
$pgDir = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue | Sort-Object { [int]$_.Name } -Descending | Select-Object -First 1
if (-not $pgDir) { throw 'Install PostgreSQL 15 or later from https://www.postgresql.org/download/windows/ and run this again.' }
$psql = Join-Path $pgDir.FullName 'bin\psql.exe'
Write-Host "Node $(node -v), PostgreSQL $($pgDir.Name)"

if (-not (Test-Path "$App\.env")) {
  $pg = Read-Host 'Password of the PostgreSQL "postgres" user' -AsSecureString
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pg))
  $dbPass = -join ((48..57) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  if ((& $psql -U postgres -h localhost -tAc "select 1 from pg_roles where rolname='wkmail'") -match '1') { & $psql -U postgres -h localhost -c "alter user wkmail with password '$dbPass';" | Out-Null }
  else { & $psql -U postgres -h localhost -c "create user wkmail with password '$dbPass';" | Out-Null }
  if ((& $psql -U postgres -h localhost -tAc "select 1 from pg_database where datname='wkmail'") -notmatch '1') { & $psql -U postgres -h localhost -c "create database wkmail owner wkmail;" | Out-Null }
  Remove-Item Env:\PGPASSWORD

  $admin = Read-Host 'Email of the first administrator'
  $adminPass = Read-Host 'Password for that administrator (10+ characters)'
  $hex = { param($n) -join ((1..$n) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) }) }
  $text = Get-Content "$App\.env.example" -Raw
  $set = { param($k, $v) $script:text = [regex]::Replace($script:text, "(?m)^$k=.*$", "$k=$v") }
  & $set 'DATABASE_URL' "postgres://wkmail:$dbPass@localhost:5432/wkmail?sslmode=disable"
  & $set 'JWT_SECRET' (& $hex 32)
  & $set 'ENCRYPTION_KEY' (& $hex 32)
  & $set 'ADMIN_EMAIL' $admin
  & $set 'ADMIN_PASSWORD' $adminPass
  Set-Content -Path "$App\.env" -Value $text -Encoding UTF8
  Write-Host '.env written. Enter the Microsoft 365 and AI details in the app under Settings.'
} else { Write-Host '.env already exists: kept.' }

npm ci --no-audit --no-fund
npm run build
npm run migrate

$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$App\deploy\windows\start.cmd`"" -WorkingDirectory $App
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
Register-ScheduledTask -TaskName 'Wheel King Mail Intelligence' -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null

$bAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-ExecutionPolicy Bypass -File `"$App\deploy\windows\backup.ps1`"" -WorkingDirectory $App
Register-ScheduledTask -TaskName 'Wheel King Mail Intelligence backup' -Action $bAction -Trigger (New-ScheduledTaskTrigger -Daily -At 02:30) -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable) -User 'SYSTEM' -Force | Out-Null

Start-ScheduledTask -TaskName 'Wheel King Mail Intelligence'
Start-Sleep -Seconds 8
Write-Host 'Running: open http://localhost:8888 on the server (put an HTTPS reverse proxy with the DNS name in front for other users).'
