<#
  Moves the old Lead to Doctor data (SQLite on Railway) into the new Motfried MySQL, as one new company.

  Steps, in order (each stops the script on failure, nothing half-done is kept):
    1. BACKUP   download the old database (data.sqlite + its WAL) to this computer, untouched, with SHA-256 checksums
                and a listing of the old /data folder. (A Railway volume backup of the old service was also taken.)
    2. COMPARE  every old table against where it goes in the new database: rows, destination, columns not carried
                (compare-report.txt). You read it and say yes before anything is written.
    3. CHECK    every new table and column the importer writes exists in the new database (preflight, read only).
    4. COMPANY  create the company "Lead to Doctor" (perpetual internal plan; safe to run twice).
    5. DRY RUN  the whole import inside a transaction, all checks, then rolled back.
    6. IMPORT   the same, kept, in ONE transaction: every row belongs to the new company. A company that already has
                leads is refused, so it can never be imported twice.

  The old service is only READ (`railway ssh` reads of its files); nothing is written or changed there.

  Needs, on this machine:
    - Railway CLI, signed in:            npm i -g @railway/cli ; railway login
    - Node 22.5 or newer (node:sqlite)
    - the backend's packages:            cd backend ; npm ci
  Run from the backend folder:
    powershell -ExecutionPolicy Bypass -File tools\migrate-legacy.ps1
  Optional: -OwnerEmail you@x.com   (a real email for the old super admin; must not be used by another account)
            -BackupOnly             (stop after step 2: just the local backup and the comparison report)
            -From C:\path\to\folder  (use a data.sqlite already downloaded there, e.g. by railway volume files download; nothing is read from the old service)
#>
param([string]$OwnerEmail = '', [string]$CompanyName = 'Lead to Doctor', [switch]$BackupOnly, [string]$From = '')
$ErrorActionPreference = 'Stop'
$env:NODE_NO_WARNINGS = '1'  # node:sqlite's experimental notice goes to stderr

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

# the tools this needs, checked before anything is downloaded
# Railway CLI: the installed `railway` when there is one, otherwise the same CLI through npx (no global install needed)
# Windows PowerShell turns anything a tool writes to stderr (npm notices, warnings) into a terminating error under
# ErrorActionPreference=Stop, so the CLI runs with Continue and its stderr is dropped; success is read from the exit code.
$script:railwayExe = @(if (Get-Command railway -ErrorAction SilentlyContinue) { 'railway' } else { 'npx'; '-y'; '@railway/cli' })
function rw([string[]]$argv) {
  # explicit argument list (no $args splatting); stderr is kept as text so problems show, and never stops the script
  $exe = $script:railwayExe[0]
  $all = @($script:railwayExe | Select-Object -Skip 1) + $argv
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $exe @all 2>&1 | ForEach-Object { if ($_ -is [System.Management.Automation.ErrorRecord]) { "stderr: " + $_.Exception.Message } else { [string]$_ } } }
  finally { $ErrorActionPreference = $prev }
}
$null = rw @('whoami')
if ($LASTEXITCODE -ne 0) { throw 'Railway CLI is not signed in. Run:  npx -y @railway/cli login   then run this script again.' }
if (-not (Test-Path (Join-Path (Get-Location) 'node_modules'))) { throw 'The backend packages are missing. Run:  npm ci   (in the backend folder) then run this script again.' }

$work = Join-Path (Get-Location) ("legacy-migration-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $work | Out-Null
Write-Host "Working folder: $work (holds customers' phone numbers: delete it when done)"

function Get-OldFile([string]$name, [switch]$Optional) {
  Write-Host "Downloading /data/$name from the old service (read only)..."
  # Markers around the data: whatever else the SSH session prints (banners, colour codes) is left outside them.
  # The server also reports the file's SHA-256, checked against the downloaded copy.
  $cmd = "if [ -f /data/$name ]; then echo '@@SHA@@'; (sha256sum /data/$name 2>/dev/null || echo none) | cut -d' ' -f1; echo '@@B64@@'; base64 /data/$name; echo '@@END@@'; else echo '@@NOFILE@@'; fi"
  [string[]]$lines = @(@(rw @('ssh', '--project', $OldProject, '--environment', $OldEnv, '--service', $OldService, $cmd)) | ForEach-Object { ([string]$_) -replace "\x1b\[[0-9;?]*[A-Za-z]", '' })
  if ($lines | Where-Object { $_.Trim() -eq '@@NOFILE@@' }) { if ($Optional) { Write-Host "  (no $name on the old service)"; return }; throw "/data/$name does not exist on the old service." }
  $i = [Array]::FindIndex($lines, [Predicate[string]] { param($l) $l.Trim() -eq '@@B64@@' })
  $j = [Array]::FindIndex($lines, [Predicate[string]] { param($l) $l.Trim() -eq '@@END@@' })
  $s = [Array]::FindIndex($lines, [Predicate[string]] { param($l) $l.Trim() -eq '@@SHA@@' })
  if ($i -lt 0 -or $j -le $i) {
    if ($Optional) { Write-Host "  (could not read $name; skipped)"; return }
    $head = ($lines | Select-Object -First 15) -join "`n"
    throw "Could not read /data/$name from the old service. What the SSH session printed:`n$head"
  }
  $text = (($lines[($i + 1)..($j - 1)] | Where-Object { -not $_.StartsWith('stderr: ') }) -join '') -replace '[^A-Za-z0-9+/=]', ''
  $bytes = [Convert]::FromBase64String($text)
  $out = Join-Path $work $name
  [IO.File]::WriteAllBytes($out, $bytes)
  $remote = if ($s -ge 0) { $lines[$s + 1].Trim().ToLower() } else { 'none' }
  $local = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
  if ($remote -match '^[0-9a-f]{64}$') {
    if ($remote -ne $local) { throw "/data/$name changed or was cut while downloading (checksum differs). Run the script again." }
    Write-Host ("  {0:N1} MB, checksum verified" -f ($bytes.Length / 1MB))
  } else { Write-Host ("  {0:N1} MB (the server has no sha256sum to verify with)" -f ($bytes.Length / 1MB)) }
}

# 1. BACKUP: the old database and its write-ahead log (so the newest rows come too), kept untouched in backup\
Write-Host "`n=== 1. BACKUP ===" -ForegroundColor Cyan
$backup = Join-Path $work 'backup'
New-Item -ItemType Directory -Path $backup | Out-Null
if ($From) {
  # a copy already on this computer: take data.sqlite (and its WAL when there) from it; the folder itself is left as it is
  $src = Join-Path $From 'data.sqlite'
  if (-not (Test-Path $src)) { throw "No data.sqlite in $From" }
  Copy-Item $src $work
  if (Test-Path (Join-Path $From 'data.sqlite-wal')) { Copy-Item (Join-Path $From 'data.sqlite-wal') $work }
  Write-Host "Using the copy in $From (nothing is read from the old service)."
  Get-ChildItem $work -File | Copy-Item -Destination $backup
} else {
  Get-OldFile 'data.sqlite'
  Get-OldFile 'data.sqlite-wal' -Optional
  Get-ChildItem $work -File | Copy-Item -Destination $backup
  $listing = rw @('ssh', '--project', $OldProject, '--environment', $OldEnv, '--service', $OldService, 'ls -la /data; du -sh /data')
  ($listing | Out-String) | Set-Content -Encoding UTF8 (Join-Path $backup 'old-data-folder.txt')
}
Get-ChildItem $backup -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' } | ForEach-Object { "{0}  {1}  {2} bytes" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash, $_.Name, $_.Length } | Set-Content (Join-Path $backup 'SHA256SUMS.txt')
Write-Host "Backup saved (untouched copies + checksums): $backup"
# the working copy (not the backup) gets its WAL folded in and is checked
node tools/checkpoint-legacy.js $work
if ($LASTEXITCODE -ne 0) { throw 'The downloaded database did not pass the integrity check (it was being written while copied); run the script again.' }

# 2. COMPARE: old tables -> new tables, before anything is written
Write-Host "`n=== 2. COMPARE TABLES ===" -ForegroundColor Cyan
node tools/compare-legacy.js $work
if ($LASTEXITCODE -ne 0) { throw 'The comparison failed.' }
$json = Join-Path $work 'legacy-export.json'
node tools/export-legacy.js (Join-Path $work 'data.sqlite') $json
if ($LASTEXITCODE -ne 0) { throw 'Export failed.' }
if ($BackupOnly) { Write-Host "`nBackup and comparison done (nothing written to the new database). Report: $(Join-Path $work 'compare-report.txt')"; exit 0 }
$answer = Read-Host "`nRead the comparison above (also in compare-report.txt). Continue to the new database? (yes/no)"
if ($answer -ne 'yes') { Write-Host 'Stopped after the backup. Nothing was written to the new database.'; exit 0 }

# the new database's public address (from Railway, never saved to a file)
$vars = rw @('variables', '--project', $NewProject, '--environment', $NewEnv, '--service', $NewMysql, '--kv')
$vars = @($vars | ForEach-Object { [string]$_ })
if (-not ($vars | Where-Object { $_ -match '^[A-Z_]+=' })) { throw ('Could not read the MySQL service variables from Railway. Output: ' + ($vars -join ' | ')) }
function VarOf([string]$k) { $line = [string]($vars | Where-Object { $_ -like "$k=*" } | Select-Object -First 1); if (-not $line) { return '' }; return ($line -replace "^$k=", '').Trim() }
$url = VarOf 'MYSQL_PUBLIC_URL'
if (-not $url) {
  # no public URL variable: the private URL with the TCP proxy's public host and port in its place
  $private = VarOf 'MYSQL_URL'
  $pHost = VarOf 'RAILWAY_TCP_PROXY_DOMAIN'; if (-not $pHost) { $pHost = 'switchyard.proxy.rlwy.net' }
  $pPort = VarOf 'RAILWAY_TCP_PROXY_PORT'; if (-not $pPort) { $pPort = '20015' }
  if ($private -match '^(mysql://[^@]+@)[^/]+(/.*)$') { $url = $Matches[1] + $pHost + ':' + $pPort + $Matches[2] }
}
if (-not $url) { throw 'Could not build the MySQL address (no MYSQL_PUBLIC_URL or MYSQL_URL on the MySQL service).' }
Write-Host ("New database: " + ($url -replace '//[^@]+@', '//***@'))
$env:DATABASE_URL = $url

# 3. CHECK: every table and column the importer writes exists in the new database (reads information_schema only)
Write-Host "`n=== 3. CHECK THE NEW DATABASE ===" -ForegroundColor Cyan
node tools/legacy-preflight.js
if ($LASTEXITCODE -ne 0) { Remove-Item Env:DATABASE_URL; throw 'The new database is missing tables or columns (deploy the latest backend so its migrations run), then run again.' }

# 4. COMPANY: the company the data goes into (perpetual internal plan; safe to run twice)
$out = npx ts-node src/cli/create-founding-company.ts --name $CompanyName --industry clinic
$out | ForEach-Object { Write-Host $_ }
$companyId = ([string]($out | Where-Object { $_ -like 'COMPANY_ID=*' } | Select-Object -First 1) -replace '^COMPANY_ID=', '').Trim()
if (-not $companyId) { throw 'The company was not created.' }

$importArgs = @('ts-node', 'src/cli/import-legacy.ts', '--file', $json, '--company', $companyId)
if ($OwnerEmail) { $importArgs += @('--owner-email', $OwnerEmail) }

# 5. DRY RUN: everything, checks included, then rolled back
Write-Host "`n=== DRY RUN (nothing is saved) ===" -ForegroundColor Cyan
npx @importArgs --dry-run
if ($LASTEXITCODE -ne 0) { throw 'The dry run failed: nothing was saved. Send the output above.' }

$answer = Read-Host "`nThe dry run passed. Import for real into company $companyId? (yes/no)"
if ($answer -ne 'yes') { Write-Host 'Stopped. Nothing was saved.'; exit 0 }

# 6. IMPORT: the real import (one transaction)
Write-Host "`n=== IMPORT ===" -ForegroundColor Green
npx @importArgs
if ($LASTEXITCODE -ne 0) { throw 'The import failed: nothing was saved. Send the output above.' }
Remove-Item Env:DATABASE_URL
Write-Host "`nDone. Everything was imported into company $companyId ($CompanyName)."
Write-Host "The local backup stays in $backup : keep it somewhere safe, it holds customers' data."
