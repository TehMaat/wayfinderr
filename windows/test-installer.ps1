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

# The rips (issue #198), with a made-up MakeMKV installed after Wayfinderr: it prints its arguments and
# the settings its account has in the registry, and goes on for ever with the disc "slow"
$source = @'
using System; using System.IO; using System.Threading; using Microsoft.Win32;
static class MakeMKV {
  static void Main(string[] args) {
    Console.WriteLine("ARGS:" + string.Join("|", args));
    using (RegistryKey key = Registry.CurrentUser.OpenSubKey("Software\\MakeMKV"))
      foreach (string name in key.GetValueNames()) Console.WriteLine(name + "=" + key.GetValue(name));
    Console.Out.Flush();
    if (Array.IndexOf(args, "mkv") >= 0) File.WriteAllText(Path.Combine(args[args.Length - 1], "title_t00.mkv"), "film");
    if (string.Join("|", args).Contains("slow")) Thread.Sleep(Timeout.Infinite);
  }
}
'@
$makemkv = "${env:ProgramFiles(x86)}\MakeMKV"
New-Item -ItemType Directory -Force $makemkv | Out-Null
Set-Content "$env:TEMP\makemkv.cs" $source
# Windows PowerShell 5 compiles a program, PowerShell 7 only libraries
powershell.exe -NoProfile -Command "Add-Type -Path '$env:TEMP\makemkv.cs' -OutputAssembly '$makemkv\makemkvcon64.exe' -OutputType ConsoleApplication"
$work = "$films\.wayfinderr"

function Wait-For([string]$File, [string]$What) {
  $end = (Get-Date).AddSeconds(60)
  while (-not (Test-Path $File) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 500 }
  Assert (Test-Path $File) $What
}
function Start-Rip([string]$Id, [string]$Disc) {
  Set-Content "$work\jobs\$Id.tmp" "action=mkv", "source=iso:$Disc", 'minLength=2700', 'title=0', 'selection=-sel:all,+sel:(ita|eng)'
  Rename-Item "$work\jobs\$Id.tmp" "$Id.job"
}

Wait-For "$work\runner.alive" 'MakeMKV is found, also when it comes later'
Start-Rip 'ci-rip' 'Il Faro (1999)/disco.iso'
Wait-For "$work\jobs\ci-rip.exit" 'a rip ends'
$log = Get-Content "$work\jobs\ci-rip.log" -Raw
Write-Host $log
Assert ((Get-Content "$work\jobs\ci-rip.exit" -Raw).Trim() -eq '0') 'the rip ends well'
Assert (Test-Path "$work\rips\ci-rip\title_t00.mkv") 'its film is there'
Assert ($log.Contains('app_DefaultSelectionString=-sel:all,+sel:(ita|eng)')) 'the service gives MakeMKV the tracks to keep'
Assert (-not (Test-Path 'HKCU:\Software\MakeMKV')) 'the settings of who uses the PC are not touched'
Start-Rip 'ci-slow' 'slow.iso'
Wait-For "$work\rips\ci-slow\title_t00.mkv" 'another rip starts'
Set-Content "$work\jobs\ci-slow.cancel" ''
Wait-For "$work\jobs\ci-slow.exit" 'cancelled, it ends'
Assert ((Get-Content "$work\jobs\ci-slow.exit" -Raw).Trim() -eq '130') 'it ends as cancelled'
Assert (-not (Get-Process makemkvcon64 -ErrorAction SilentlyContinue)) 'MakeMKV is closed'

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
