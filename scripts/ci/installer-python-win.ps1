# What the installer may do with resources\python, on the built setup: node must be on PATH and the repo the current folder.
# Installs and uninstalls by itself; expects nothing to be installed and leaves nothing installed.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'

$dir = Join-Path $env:LOCALAPPDATA 'Programs\CEO of Agents'
$python = Join-Path $dir 'resources\python'
$marker = Join-Path $dir 'resources\python-installed-by-app.txt'
$shipped = Join-Path $python 'as-python3\python3.exe'
$own = (Get-Command python.exe).Source

function Wait-Until([scriptblock]$Done, [string]$What) {
  $end = (Get-Date).AddSeconds(110)
  while (-not (& $Done)) {
    if ((Get-Date) -gt $end) { throw "Timed out: $What" }
    Start-Sleep -Milliseconds 500
  }
}

# Silent install or update. /D, when given, must be last and unquoted.
function Install([string[]]$Arguments = @('/S')) {
  $p = Start-Process -FilePath $Setup -ArgumentList $Arguments -PassThru
  $null = $p.Handle # keeps the exit code readable
  if (-not $p.WaitForExit(110000)) { $p.Kill(); throw 'The silent install did not end within 110 seconds' }
  if ($p.ExitCode -ne 0) { throw "The silent install exited with $($p.ExitCode)" }
}

# NSIS copies the uninstaller to a temp folder and returns early; Uninstall.exe is deleted at the very end.
function Uninstall([string]$Target) {
  $uninstaller = Join-Path $Target 'Uninstall.exe'
  Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
  Wait-Until { -not (Test-Path $uninstaller) } "the uninstall of $Target"
  Start-Sleep -Seconds 2
}

function Assert-Works([string]$When) {
  foreach ($exe in $shipped, (Join-Path $python 'as-python\python.exe')) {
    $answer = & $exe -c "print('ok')"
    if ($LASTEXITCODE -ne 0 -or $answer -ne 'ok') { throw "$exe does not work $When ($LASTEXITCODE)" }
  }
}

Install
if (-not (Test-Path $marker)) { throw 'The installer wrote no marker' }
Assert-Works 'after the install'

# 1. The stop script, as the one line the installer runs.
$line = node -e "import('./scripts/windows/file-lists.mjs').then(async (m) => process.stdout.write(m.powershellLine((await import('node:fs')).readFileSync('scripts/windows/stop-shipped-python.ps1', 'utf8'))))"
if ($LASTEXITCODE -ne 0 -or -not $line) { throw 'Cannot build the line of the stop script' }

# Stands in for the two commands that act, so that a wrong script is reported and stops nothing on the runner.
$shadow = 'function Stop-Process { param($Id, [switch]$Force, $ErrorAction) Add-Content -LiteralPath $env:COA_STOP_LOG -Value $Id }; function Wait-Process { param($Id, $Timeout, $ErrorAction) }; '
$log = Join-Path $env:RUNNER_TEMP 'coa-stop.log'

# $Value $null: the variable is not there at all.
function Invoke-Stop($Value, [string]$Prefix = '') {
  $info = [System.Diagnostics.ProcessStartInfo]::new("$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe")
  foreach ($a in '-NoProfile', '-NonInteractive', '-Command', ($Prefix + $line)) { $info.ArgumentList.Add($a) }
  $info.UseShellExecute = $false
  $null = $info.Environment.Remove('COA_PYTHON_DIR')
  if ($null -ne $Value) { $info.Environment['COA_PYTHON_DIR'] = [string]$Value }
  $info.Environment['COA_STOP_LOG'] = $log
  $p = [System.Diagnostics.Process]::Start($info)
  if (-not $p.WaitForExit(60000)) { $p.Kill(); throw 'The stop script did not end within 60 seconds' }
  if ($p.ExitCode -ne 0) { throw "The stop script exited with $($p.ExitCode)" }
}

$sleep = '"import time; time.sleep(600)"'
$started = [ordered]@{
  'shipped python3' = Start-Process -FilePath $shipped -ArgumentList '-c', $sleep -PassThru -WindowStyle Hidden
  'own python'      = Start-Process -FilePath $own -ArgumentList '-c', $sleep -PassThru -WindowStyle Hidden
  'cmd'             = Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" -ArgumentList '/c', 'ping -n 600 127.0.0.1 >nul' -PassThru -WindowStyle Hidden
}
try {
  Start-Sleep -Seconds 2
  function Assert-Alive([string[]]$Names, [string]$When) {
    foreach ($name in $Names) { if ($started[$name].HasExited) { throw "$name was stopped $When" } }
  }
  function Assert-Records([string]$Expected, $Value) {
    Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue
    Invoke-Stop $Value $shadow
    $got = if (Test-Path $log) { (@(Get-Content -LiteralPath $log) -join ',') } else { '' }
    if ($got -ne $Expected) { throw "With COA_PYTHON_DIR '$Value' the script would stop [$got], expected [$Expected]" }
  }
  Assert-Alive @($started.Keys) 'before the test'
  # Missing and empty first with nothing that can act.
  Assert-Records '' $null
  Assert-Records '' ''
  $wrong = @($null, '', 'C:\', '\', 'resources\python\', 'C:\elsewhere\resources\python\')
  foreach ($value in $wrong) {
    Assert-Records '' $value
    Invoke-Stop $value
    Assert-Alive @($started.Keys) "with COA_PYTHON_DIR '$value'"
  }
  Assert-Records "$($started['shipped python3'].Id)" "$python\"
  Invoke-Stop "$($python.ToUpper())\"
  if (-not $started['shipped python3'].WaitForExit(5000)) { throw 'The shipped python3 was not stopped' }
  Assert-Alive 'own python', 'cmd' 'with the right folder'
  Write-Host 'PASS the stop script stops only the shipped Python, and nothing with a wrong folder'
} finally {
  foreach ($p in $started.Values) { if (-not $p.HasExited) { & taskkill.exe /T /F /PID $p.Id | Out-Null } }
}

# 2. A folder of ours replaced by a link: the update does not go into it to delete.
$alias = Join-Path $python 'as-python'
$target = Join-Path $env:RUNNER_TEMP 'coa-junction-target'
New-Item -ItemType Directory -Path $target -Force | Out-Null
Set-Content -Path (Join-Path $target 'keep.txt') -Value 'keep me'
Remove-Item -LiteralPath $alias -Recurse -Force
New-Item -ItemType Junction -Path $alias -Target $target | Out-Null
Install
if (-not (Test-Path (Join-Path $target 'keep.txt'))) { throw 'The update deleted keep.txt through the link' }
[System.IO.Directory]::Delete($alias) # the link only
Install
Assert-Works 'after removing the link'
Write-Host 'PASS an update leaves the files behind a link'

# 3. An interrupted removal (marker there, programs gone, other files left) is completed by the next update and uninstall.
function Set-Interrupted {
  Get-ChildItem -LiteralPath $python -Recurse -Filter '*.exe' | Remove-Item -Force
  Set-Content -Path (Join-Path $python 'python314.zip') -Value 'stale'
  Set-Content -Path (Join-Path $python 'as-python3\stale.txt') -Value 'stale'
}
Set-Interrupted
Install
foreach ($stale in 'python314.zip', 'as-python3\stale.txt') {
  if (Test-Path (Join-Path $python $stale)) { throw "The update left $stale" }
}
Assert-Works 'after an interrupted removal'
Set-Interrupted
Uninstall $dir
if (Test-Path $python) { throw 'The uninstall left resources\python after an interrupted removal' }
if (Test-Path $marker) { throw 'The uninstall left the marker' }
Write-Host 'PASS an interrupted removal is completed'

# 4. Someone else's resources\python, without our marker.
$custom = Join-Path $env:RUNNER_TEMP 'coa-foreign-dir'
$theirs = Join-Path $custom 'resources\python'
New-Item -ItemType Directory -Path $theirs -Force | Out-Null
Set-Content -Path (Join-Path $theirs 'python3.exe') -Value 'not ours'
Set-Content -Path (Join-Path $theirs 'mine.txt') -Value 'mine'
function Assert-Theirs([string]$When) {
  if ((Get-Content -LiteralPath (Join-Path $theirs 'mine.txt') -ErrorAction SilentlyContinue) -ne 'mine') { throw "mine.txt is gone $When" }
  if ((Get-Content -LiteralPath (Join-Path $theirs 'python3.exe') -ErrorAction SilentlyContinue) -ne 'not ours') { throw "Their python3.exe is gone $When" }
}
Install @('/S', "/D=$custom")
if (Test-Path (Join-Path $custom 'resources\python-installed-by-app.txt')) { throw 'A marker was written over a folder that is not ours' }
Assert-Theirs 'after the install'
Uninstall $custom
Assert-Theirs 'after the uninstall'
Write-Host "PASS someone else's resources\python is left alone"
exit 0
