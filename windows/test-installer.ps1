# Installs Wayfinderr-Setup.exe on this machine, checks it, installs it again as an update and
# uninstalls it. Only for a machine to throw away, as the one of the workflow «Windows installer».
param([Parameter(Mandatory = $true)][string]$Setup)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Only in GitHub Actions: it removes Wayfinderr at the end' }

$films = 'C:\Wayfinderr films'
$home_ = "$env:ProgramData\Wayfinderr"
$names = 'WayfinderrBackend', 'WayfinderrFrontend', 'WayfinderrDyadrr'

function Assert([bool]$Condition, [string]$What) {
  if (-not $Condition) { throw "FAILED: $What" }
  Write-Host "ok: $What"
}

function Install {
  $p = Start-Process $Setup '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/DATADIR=`"$films`"" -Wait -PassThru
  Assert ($p.ExitCode -eq 0) "the installer ends well (exit code $($p.ExitCode))"
  foreach ($name in $names) {
    $service = Get-CimInstance Win32_Service -Filter "Name='$name'"
    Assert ($service.State -eq 'Running') "$name is running"
    Assert ($service.StartName -eq "NT SERVICE\$name") "$name has an account of its own"
    Assert ($service.StartMode -eq 'Auto') "$name starts with Windows"
  }
  Assert ((Invoke-WebRequest 'http://localhost:3000' -MaximumRedirection 5).StatusCode -eq 200) 'the web interface answers'
  Assert ((Invoke-WebRequest 'http://localhost:3000/health').StatusCode -eq 200) 'the API answers through it'
  $listening = Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 3000, 3001
  Assert (-not ($listening | Where-Object LocalAddress -notin '127.0.0.1', '::1')) 'only this machine reaches it'
}

Install
$settings = Get-Content "$home_\.env" -Raw
Assert ($settings -match 'DATA_DIR="C:/Wayfinderr films"') 'the folder of the films is in the settings'
Assert (-not ((icacls "$home_\.env") -match 'BUILTIN\\Users|Everyone|Frontend')) 'the settings are closed to the other users'

# Dyadrr sees the jobs of the backend: without films it refuses this one, and says so
$jobs = "$films\.wayfinderr\dyadrr\jobs"
$end = (Get-Date).AddSeconds(60)
while (-not (Test-Path "$jobs\dyadrr.alive") -and (Get-Date) -lt $end) { Start-Sleep 1 }
Assert (Test-Path "$jobs\dyadrr.alive") 'Dyadrr waits for its jobs'

# The programs Dyadrr and the backend find first on their PATH
foreach ($tool in 'dyadrr\tools\ffmpeg.exe', 'tools\ffmpeg.exe') {
  $line = (& "$env:ProgramFiles\Wayfinderr\$tool" -version)[0]
  Assert ($LASTEXITCODE -eq 0) "${tool}: $line"
}
Assert ([bool]((& "$env:ProgramFiles\Wayfinderr\tools\ffmpeg.exe" -hide_banner -demuxers) -match 'dvdvideo')) 'ffmpeg reads the DVDs'
Assert ([bool]((& "$env:ProgramFiles\Wayfinderr\tools\unrar.exe") -match 'UNRAR 7')) 'unrar starts'
Assert ([bool]((& "$env:ProgramFiles\Wayfinderr\tools\mkvmerge.exe" --version) -match 'mkvmerge v')) 'mkvmerge starts'

# An update: the settings and the films stay, and the database of another version is copied first
Set-Content "$films\film.txt" 'kept'
Stop-Service WayfinderrBackend
Set-Content "$home_\data\version.txt" '0.0.1'
Install
Assert ((Get-Content "$home_\.env" -Raw) -eq $settings) 'the settings stay after an update'
Assert ((Get-ChildItem "$home_\backups" -Recurse -Filter 'wayfinderr.db').Count -eq 1) 'the database was copied before the update'

$p = Start-Process "$env:ProgramFiles\Wayfinderr\unins000.exe" '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
Assert ($p.ExitCode -eq 0) 'the uninstaller ends well'
foreach ($name in $names) { Assert (-not (Get-Service $name -ErrorAction SilentlyContinue)) "$name is gone" }
Assert ((Get-Content "$films\film.txt") -eq 'kept') 'the films stay'
Assert (Test-Path "$home_\data\wayfinderr.db") 'the database stays'
