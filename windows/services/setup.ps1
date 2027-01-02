# The services of Wayfinderr, for the installer (issue #199): Windows PowerShell 5, as administrator.
#
#   setup.ps1 stop                     before the files are replaced
#   setup.ps1 install [-DataDir <dir>] settings (the first time), permissions, services, start; waits
#                                      for the app to answer. Without -DataDir: the folder in use
#   setup.ps1 uninstall
param([Parameter(Mandatory = $true)][ValidateSet('stop', 'install', 'uninstall')][string]$Action, [string]$DataDir)
$ErrorActionPreference = 'Stop'
$names = 'WayfinderrDyadrr', 'WayfinderrBackend', 'WayfinderrFrontend'
$home_ = Join-Path $env:ProgramData 'Wayfinderr'

function Invoke-Checked([string]$File, [string[]]$Arguments) {
  & $File @Arguments | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "$File $($Arguments -join ' '): exit code $LASTEXITCODE" }
}

function Stop-All {
  foreach ($name in $names) {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if ($service -and $service.Status -ne 'Stopped') {
      Stop-Service $name -Force
      $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
    }
  }
}

# Written once: what is changed later, by hand or by the app, stays
function Write-Settings {
  $bytes = New-Object byte[] 9
  $random = [Security.Cryptography.RandomNumberGenerator]::Create()
  $random.GetBytes($bytes)
  $code = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
  $lines = '# Settings of Wayfinderr, written by its installer',
    "DATA_DIR=`"$($DataDir.Replace('\', '/').TrimEnd('/'))`"",
    '# The API answers this machine only: the web interface passes it on',
    'LISTEN_HOST=127.0.0.1',
    'PORT=3001',
    'MERGE_ENABLED=true',
    'RIP_ENABLED=true',
    '# Asked when the administrator is created, at the first opening',
    "WAYFINDERR_SETUP_CODE=$code"
  # Without a BOM, which Node.js would take for a part of the first name
  [IO.File]::WriteAllText("$home_\.env", ($lines -join "`r`n") + "`r`n")
}

New-Item -ItemType Directory -Force $home_ | Out-Null
Start-Transcript (Join-Path $home_ 'setup.log') -Append | Out-Null
try {
  Stop-All
  if ($Action -eq 'uninstall') {
    foreach ($name in $names) {
      if (Get-Service $name -ErrorAction SilentlyContinue) { Invoke-Checked "$PSScriptRoot\$name.exe" 'uninstall' }
    }
  }
  if ($Action -eq 'install') {
    if (Test-Path "$home_\.env") {
      if ([IO.File]::ReadAllText("$home_\.env") -notmatch '(?m)^DATA_DIR="?([^"\r\n]+)') { throw "DATA_DIR is missing from $home_\.env" }
      $DataDir = $Matches[1].Trim().Replace('/', '\')
      # The settings of 0.98.0, without the rips
      if ([IO.File]::ReadAllText("$home_\.env") -notmatch '(?m)^\s*RIP_ENABLED=') { [IO.File]::AppendAllText("$home_\.env", "`r`nRIP_ENABLED=true`r`n") }
    } else {
      if (-not $DataDir) { throw 'No folder for the films' }
      Write-Settings
    }
    foreach ($name in $names) {
      if (-not (Get-Service $name -ErrorAction SilentlyContinue)) { Invoke-Checked "$PSScriptRoot\$name.exe" 'install' }
      # An account of its own, with no password and no rights but those below
      Invoke-Checked 'sc.exe' 'config', $name, 'obj=', "NT SERVICE\$name"
    }
    New-Item -ItemType Directory -Force "$home_\data", "$home_\services", "$home_\backups", $DataDir | Out-Null
    # The settings and the database hold passwords: administrators and the services only
    # (*S-1-5-18 is SYSTEM, *S-1-5-32-544 the administrators, in every language of Windows)
    Invoke-Checked 'icacls.exe' $home_, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F',
      'NT SERVICE\WayfinderrBackend:(OI)(CI)M', '/Q'
    Invoke-Checked 'icacls.exe' "$home_\services", '/grant', 'NT SERVICE\WayfinderrFrontend:(OI)(CI)M', 'NT SERVICE\WayfinderrDyadrr:(OI)(CI)M', '/Q'
    # The folder itself, to work in it, and for Dyadrr the one file with the folder of the films
    Invoke-Checked 'icacls.exe' $home_, '/grant', 'NT SERVICE\WayfinderrFrontend:(RX)', 'NT SERVICE\WayfinderrDyadrr:(RX)', '/Q'
    Invoke-Checked 'icacls.exe' "$home_\.env", '/grant', 'NT SERVICE\WayfinderrDyadrr:(R)', '/Q'
    Invoke-Checked 'icacls.exe' $DataDir, '/grant', 'NT SERVICE\WayfinderrBackend:(OI)(CI)M', 'NT SERVICE\WayfinderrDyadrr:(OI)(CI)M', '/Q'
    foreach ($name in $names) { Start-Service $name }
    $end = (Get-Date).AddMinutes(3)
    while ($true) {
      try {
        if ((Invoke-WebRequest 'http://127.0.0.1:3000/health' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { break }
      } catch { }
      if ((Get-Date) -gt $end) { throw 'Wayfinderr does not answer on http://127.0.0.1:3000' }
      Start-Sleep 1
    }
  }
} catch {
  Write-Host "ERROR: $_"
  exit 1
} finally {
  Stop-Transcript | Out-Null
}
