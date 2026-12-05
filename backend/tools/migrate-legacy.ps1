<#
  Moves the old Lead to Doctor data (SQLite on Railway) into the new Motfried MySQL, as one company.

  The old service is only READ: two `railway ssh` reads of its files, nothing written there.
  The new database gets one new company ("Lead to Doctor") and its rows, in ONE transaction that is checked before
  it is kept: a failure leaves nothing behind. A dry run (everything, then rolled back) always runs first.

  Needs, on this machine:
    - Railway CLI, signed in:            npm i -g @railway/cli ; railway login
    - Node 22.5 or newer (node:sqlite)
    - the backend's packages:            cd backend ; npm ci
  Run from the backend folder:
    powershell -ExecutionPolicy Bypass -File tools\migrate-legacy.ps1
  Optional: -OwnerEmail you@x.com   (a real email for the old super admin; must not be used by another account)
#>
param([string]$OwnerEmail = '', [string]$CompanyName = 'Lead to Doctor')
$ErrorActionPreference = 'Stop'

# the old app (read only)
$OldProject = '3b6cfcc5-6622-49b2-8b9c-26a5c43cc9ec'
$OldEnv     = '9a552857-b33e-4272-bf70-813b9e417345'
$OldService = '5d6f393e-23c7-41ec-9604-14e0ccd8afe5'
# the new MySQL
$NewProject = 'ed0d50f0-6f17-4e77-b4bf-7723a917f2a6'
$NewEnv     = 'ec7a840e-b31a-4a01-af6a-a2daffd4fab5'
$NewMysql   = 'b119e01c-7932-4d6b-aa70-eccf3618a3e0'

$v = [version](node -p "process.versions.node")
if ($v -lt [version]'22.5.0') { throw "Node $v is too old: 22.5 or newer is needed (node:sqlite)." }

$work = Join-Path (Get-Location) ("legacy-migration-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $work | Out-Null
Write-Host "Working folder: $work (holds customers' phone numbers: delete it when done)"

function Get-OldFile([string]$name, [switch]$Optional) {
  Write-Host "Downloading /data/$name from the old service (read only)..."
  $b64 = railway ssh --project $OldProject --environment $OldEnv --service $OldService "if [ -f /data/$name ]; then base64 /data/$name; fi" 2>$null
  $text = ($b64 | Out-String).Trim()
  if (-not $text) { if ($Optional) { return }; throw "Could not read /data/$name from the old service." }
  [IO.File]::WriteAllBytes((Join-Path $work $name), [Convert]::FromBase64String($text))
}

# 1. the old database, and its write-ahead log so the newest rows come too
Get-OldFile 'data.sqlite'
Get-OldFile 'data.sqlite-wal' -Optional
node tools/checkpoint-legacy.js $work
if ($LASTEXITCODE -ne 0) { throw 'The downloaded database did not pass the integrity check; run the script again.' }

# 2. SQLite -> one JSON file
$json = Join-Path $work 'legacy-export.json'
node tools/export-legacy.js (Join-Path $work 'data.sqlite') $json
if ($LASTEXITCODE -ne 0) { throw 'Export failed.' }

# 3. the new database's public address (from Railway, never saved to a file)
$vars = railway variables --project $NewProject --environment $NewEnv --service $NewMysql --kv
$url = ($vars | Where-Object { $_ -like 'MYSQL_PUBLIC_URL=*' } | Select-Object -First 1) -replace '^MYSQL_PUBLIC_URL=', ''
if (-not $url) { throw 'MYSQL_PUBLIC_URL not found on the MySQL service (turn on its public networking / TCP proxy).' }
$env:DATABASE_URL = $url

# 4. the company the data goes into (perpetual internal plan; safe to run twice)
$out = npx ts-node src/cli/create-founding-company.ts --name $CompanyName --industry clinic
$out | ForEach-Object { Write-Host $_ }
$companyId = (($out | Where-Object { $_ -like 'COMPANY_ID=*' }) -replace '^COMPANY_ID=', '').Trim()
if (-not $companyId) { throw 'The company was not created.' }

$importArgs = @('ts-node', 'src/cli/import-legacy.ts', '--file', $json, '--company', $companyId)
if ($OwnerEmail) { $importArgs += @('--owner-email', $OwnerEmail) }

# 5. dry run: everything, checks included, then rolled back
Write-Host "`n=== DRY RUN (nothing is saved) ===" -ForegroundColor Cyan
npx @args --dry-run
if ($LASTEXITCODE -ne 0) { throw 'The dry run failed: nothing was saved. Send the output above.' }

$answer = Read-Host "`nThe dry run passed. Import for real into company $companyId? (yes/no)"
if ($answer -ne 'yes') { Write-Host 'Stopped. Nothing was saved.'; exit 0 }

# 6. the real import (one transaction)
Write-Host "`n=== IMPORT ===" -ForegroundColor Green
npx @args
if ($LASTEXITCODE -ne 0) { throw 'The import failed: nothing was saved. Send the output above.' }
Remove-Item Env:DATABASE_URL
Write-Host "`nDone. Delete $work when you no longer need it (it holds customers' data)."
