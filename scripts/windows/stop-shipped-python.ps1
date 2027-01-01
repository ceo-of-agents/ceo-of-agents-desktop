# Stops the processes whose executable is under the folder named by COA_PYTHON_DIR (the app's resources\python\), by path,
# never by name. It does nothing unless that is a fully qualified folder ending in \resources\python\.
# scripts/package-win.mjs makes one line of this file for the installer, which runs it with -Command: comment lines are
# dropped and the others joined with a space, so every statement ends with ; or a brace. No double quote and no backtick.
$ErrorActionPreference = 'Stop';
try {
  $d = $env:COA_PYTHON_DIR;
  if ($d -and $d -match '^([A-Za-z]:\\|\\\\)' -and $d -notmatch '[*?]' -and $d -notmatch '(^|[\\/])\.\.([\\/]|$)' -and $d -match '\\resources\\python\\$') {
    Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($d, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue;
      Wait-Process -Id $_.ProcessId -Timeout 5 -ErrorAction SilentlyContinue;
    }
  }
} catch {}
