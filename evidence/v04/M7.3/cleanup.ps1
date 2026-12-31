$ErrorActionPreference = 'Stop'
$logs = (Get-Content "$PSScriptRoot/results.txt","$PSScriptRoot/live.txt" -Raw) -join "`n"
$ids = [regex]::Matches($logs,'(?:Chrome|DSH) stopped (\d+)') | ForEach-Object { [int]$_.Groups[1].Value }
$testHomes = [regex]::Matches($logs,'(?:DSH_HOME|clean install|SIMULATED version cycle) (\.tmp\\v04-m73-\w+)') | ForEach-Object { $_.Groups[1].Value }
if ($ids.Count -ne 16 -or $testHomes.Count -ne 3) { throw 'Incomplete capture' }
$left = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='DeepSeek Harness.exe'" | Where-Object {
  $_.ProcessId -in $ids -or $_.CommandLine -match 'v04-m73-\w+[\\/]|spikes[\\/]v04[\\/]integration[\\/]local\.cjs'
}
if ($left) { throw 'Logged PID or test command line still present' }
"Logged Chrome and DSH PIDs checked: $($ids.Count). Matching test processes remaining: 0."
foreach ($testHome in $testHomes) {
  if (Test-Path -LiteralPath $testHome) { throw 'Test home still present' }
  "$testHome absent"
}
