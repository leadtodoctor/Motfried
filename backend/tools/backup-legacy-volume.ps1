<#
  Copies EVERYTHING on the old Lead to Doctor volume (/data on lead-to-doctor-backend) to this computer.

  Read only: it lists and reads files over `railway ssh`; nothing is written, moved or deleted on the old service.
  Every file is checked against the SHA-256 the server reports; files are kept with their folders, and the backup
  folder gets MANIFEST.txt (size, checksum, path of every file) and a summary at the end.

  Needs: Railway CLI signed in (npx -y @railway/cli login). Run from anywhere:
    powershell -ExecutionPolicy Bypass -File tools\backup-legacy-volume.ps1
  Optional: -Out D:\backups\ltd   (default: a new folder on your Desktop)
#>
param([string]$Out = '')
$ErrorActionPreference = 'Stop'

$Project = '3b6cfcc5-6622-49b2-8b9c-26a5c43cc9ec'
$Env_    = '9a552857-b33e-4272-bf70-813b9e417345'
$Service = '5d6f393e-23c7-41ec-9604-14e0ccd8afe5'
$Root    = '/data'
$ChunkMB = 16          # how much one SSH call carries
$Retries = 3

$script:railwayExe = @(if (Get-Command railway -ErrorAction SilentlyContinue) { 'railway' } else { 'npx'; '-y'; '@railway/cli' })
function rw([string[]]$argv) {
  # explicit argument list (no $args splatting); stderr is kept as text so problems show, and never stops the script
  $exe = $script:railwayExe[0]
  $all = @($script:railwayExe | Select-Object -Skip 1) + $argv
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $exe @all 2>&1 | ForEach-Object { if ($_ -is [System.Management.Automation.ErrorRecord]) { "stderr: " + $_.Exception.Message } else { [string]$_ } } }
  finally { $ErrorActionPreference = $prev }
}
function Remote([string]$cmd) {
  [string[]]$lines = @(@(rw @('ssh', '--project', $Project, '--environment', $Env_, '--service', $Service, $cmd)) | ForEach-Object { ([string]$_) -replace "\x1b\[[0-9;?]*[A-Za-z]", '' -replace "`r", '' })
  return ,$lines
}
function Q([string]$p) { "'" + ($p -replace "'", "'\''") + "'" }
function Decode([string[]]$lines, [int]$from, [int]$to) {
  if ($to -le $from + 1) { return [byte[]]@() }
  [Convert]::FromBase64String((($lines[($from + 1)..($to - 1)] | Where-Object { -not $_.StartsWith('stderr: ') }) -join '') -replace '[^A-Za-z0-9+/=]', '')
}

$null = rw @('whoami')
if ($LASTEXITCODE -ne 0) { throw 'Railway CLI is not signed in. Run:  npx -y @railway/cli login   then run this script again.' }
if (-not $Out) { $Out = Join-Path ([Environment]::GetFolderPath('Desktop')) ("lead-to-doctor-volume-backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
Write-Host "Backup folder: $Out"

# 1. what is on the volume: size, checksum and path of every file (one call)
Write-Host "Listing $Root on the old service..."
# (no double quotes in remote commands: Windows PowerShell 5 does not pass them through to native programs intact)
$list = Remote "echo @@SIZES@@; find $Root -type f -exec stat -c '%s %n' {} +; echo @@SUMS@@; find $Root -type f -exec sha256sum {} +; echo @@ENDLIST@@"
$a = [Array]::IndexOf($list, '@@SIZES@@'); $m = [Array]::IndexOf($list, '@@SUMS@@'); $b = [Array]::IndexOf($list, '@@ENDLIST@@')
if ($a -lt 0 -or $m -lt $a -or $b -lt $m) { throw ("Could not list the volume. What the SSH session printed:`n" + (($list | Select-Object -First 15) -join "`n")) }
$sums = @{}
if ($b -gt $m + 1) { foreach ($l in $list[($m + 1)..($b - 1)]) { if ($l -match '^([0-9a-f]{64})\s+\*?(.+)$') { $sums[$Matches[2]] = $Matches[1] } } }
$files = @()
if ($m -gt $a + 1) { foreach ($l in $list[($a + 1)..($m - 1)]) { if ($l -match '^(\d+) (.+)$') { $files += [pscustomobject]@{ Size = [long]$Matches[1]; Sha = $sums[$Matches[2]]; Path = $Matches[2] } } } }
if (-not $files.Count) { throw "No files found under $Root." }
$total = ($files | Measure-Object Size -Sum).Sum
Write-Host ("{0} files, {1:N1} MB" -f $files.Count, ($total / 1MB))
$files | ForEach-Object { "{0}`t{1}`t{2}" -f $_.Size, $_.Sha, $_.Path } | Set-Content -Encoding UTF8 (Join-Path $Out 'MANIFEST.txt')

function LocalPath([string]$remote) {
  $rel = $remote.Substring($Root.Length).TrimStart('/') -replace '[<>:"|?*]', '_'
  $p = Join-Path $Out ('data\' + ($rel -replace '/', '\'))
  New-Item -ItemType Directory -Force -Path (Split-Path $p -Parent) | Out-Null
  return $p
}

$done = 0; $bytesDone = [long]0; $problems = @()
$chunk = [long]$ChunkMB * 1MB
# 2a. small files, several per call; each with its checksum taken in the same call
$small = @($files | Where-Object { $_.Size -le $chunk })
$big = @($files | Where-Object { $_.Size -gt $chunk })
$batch = @(); $batchBytes = [long]0; $batchCmd = 0
$flush = {
  param($group)
  for ($try = 1; $try -le $Retries; $try++) {
    $cmd = ($group | ForEach-Object { "echo '@@FILE@@'; echo $(Q $_.Path); sha256sum $(Q $_.Path) | cut -d' ' -f1; echo '@@B64@@'; base64 $(Q $_.Path); echo '@@END@@'" }) -join '; '
    $lines = Remote $cmd
    $bad = @()
    for ($k = 0; $k -lt $lines.Count; $k++) {
      if ($lines[$k] -ne '@@FILE@@') { continue }
      $path = $lines[$k + 1]; $sha = $lines[$k + 2].Trim().ToLower()
      $s = [Array]::IndexOf($lines, '@@B64@@', $k); $e = [Array]::IndexOf($lines, '@@END@@', $k)
      $f = $group | Where-Object { $_.Path -eq $path } | Select-Object -First 1
      if (-not $f -or $s -lt 0 -or $e -lt $s) { continue }
      $bytes = Decode $lines $s $e
      $out = LocalPath $path
      [IO.File]::WriteAllBytes($out, $bytes)
      $local = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
      if ($local -eq $sha) { $f | Add-Member -Force NoteProperty Ok $true; $f | Add-Member -Force NoteProperty Got $local } else { $bad += $f }
      $k = $e
    }
    $missing = @($group | Where-Object { -not $_.Ok })
    if (-not $missing.Count) { return }
    $group = $missing
    Write-Host "  retrying $($missing.Count) file(s)..."
  }
  foreach ($f in $group) { $script:problems += $f.Path }
}
foreach ($f in $small) {
  $batchCmd += $f.Path.Length + 120
  if ($batch.Count -and ($batchBytes + $f.Size -gt $chunk -or $batchCmd -gt 6000)) { & $flush $batch; $done += $batch.Count; $bytesDone += $batchBytes; Write-Host ("  {0}/{1} files, {2:N1}/{3:N1} MB" -f $done, $files.Count, ($bytesDone / 1MB), ($total / 1MB)); $batch = @(); $batchBytes = 0; $batchCmd = $f.Path.Length + 120 }
  $batch += $f; $batchBytes += $f.Size
}
if ($batch.Count) { & $flush $batch; $done += $batch.Count; $bytesDone += $batchBytes; Write-Host ("  {0}/{1} files, {2:N1}/{3:N1} MB" -f $done, $files.Count, ($bytesDone / 1MB), ($total / 1MB)) }

# 2b. big files, in pieces, then checked whole (a file being written while copied, like a live database, is retried)
foreach ($f in $big) {
  $ok = $false
  for ($try = 1; $try -le $Retries -and -not $ok; $try++) {
    $out = LocalPath $f.Path
    $fs = [IO.File]::Open($out, 'Create')
    try {
      $pieces = [math]::Ceiling($f.Size / $chunk)
      for ($n = 0; $n -lt $pieces; $n++) {
        $lines = Remote "echo '@@B64@@'; dd if=$(Q $f.Path) bs=1M skip=$($n * $ChunkMB) count=$ChunkMB 2>/dev/null | base64; echo '@@END@@'"
        $s = [Array]::IndexOf($lines, '@@B64@@'); $e = [Array]::IndexOf($lines, '@@END@@')
        if ($s -lt 0 -or $e -lt $s) { throw "piece $n of $($f.Path) could not be read" }
        $bytes = Decode $lines $s $e
        $fs.Write($bytes, 0, $bytes.Length)
        Write-Host ("  {0}: {1:N0}/{2:N0} MB" -f $f.Path, [math]::Min(($n + 1) * $ChunkMB, $f.Size / 1MB), ($f.Size / 1MB))
      }
    } finally { $fs.Close() }
    $r = Remote "sha256sum $(Q $f.Path) | cut -d' ' -f1"
    $now = $r | Where-Object { $_ -match '^[0-9a-f]{64}$' } | Select-Object -First 1
    $local = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
    $ok = ($local -eq $now)
    if (-not $ok) { Write-Host "  $($f.Path) changed while copying; trying again ($try/$Retries)" }
  }
  if (-not $ok) { $problems += $f.Path }
  $done++; $bytesDone += $f.Size
}

# 3. checksums of what is on disk now, and a summary
Get-ChildItem (Join-Path $Out 'data') -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.FullName.Substring($Out.Length + 1) } | Set-Content -Encoding UTF8 (Join-Path $Out 'SHA256SUMS.txt')
$summary = @("Old volume: $Root on lead-to-doctor-backend ($Service)", "Copied: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')", ("Files: {0}, {1:N1} MB" -f $files.Count, ($total / 1MB)))
if ($problems.Count) { $summary += "NOT VERIFIED ($($problems.Count)) - run the script again for these:"; $summary += $problems } else { $summary += 'Every file matches the server checksum.' }
$summary | Set-Content -Encoding UTF8 (Join-Path $Out 'SUMMARY.txt')
$summary | ForEach-Object { Write-Host $_ }
Write-Host "`nDone: $Out  (it holds customers' data: keep it safe)"
