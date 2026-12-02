# Nightly PostgreSQL backup into backups\ (keeps 14 days). Wheel King owns backups of the environment (SOW Part A, 2).
$App = (Resolve-Path "$PSScriptRoot\..\..").Path
$url = (Get-Content "$App\.env" | Where-Object { $_ -match '^DATABASE_URL=' }) -replace '^DATABASE_URL=', ''
$pgDir = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory | Sort-Object { [int]$_.Name } -Descending | Select-Object -First 1
New-Item -ItemType Directory -Force "$App\backups" | Out-Null
& (Join-Path $pgDir.FullName 'bin\pg_dump.exe') --dbname=$url -Fc -f "$App\backups\wkmail-$(Get-Date -Format yyyyMMdd-HHmm).dump"
Get-ChildItem "$App\backups\*.dump" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item
