# Builds Wayfinderr-Setup.exe (issue #199): the backend and the frontend compiled, Dyadrr, and the
# programs they need, at the versions of components.json and with their checksum verified.
#
#   pwsh windows/build.ps1 [-Output <folder>]
#
# It needs Node.js (the version of the Docker images), git, 7-Zip and Inno Setup 6 on the PATH or in
# their usual folders. The workflow «Windows installer» runs it.
param([string]$Output = "$PSScriptRoot/out")
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path $PSScriptRoot
$stage = Join-Path $PSScriptRoot 'stage'
$version = (Get-Content "$root/VERSION" -Raw).Trim()
$components = Get-Content "$PSScriptRoot/components.json" -Raw | ConvertFrom-Json -AsHashtable
$sevenZip = (Get-Command 7z -ErrorAction SilentlyContinue)?.Source ?? "$env:ProgramFiles\7-Zip\7z.exe"
$iscc = (Get-Command iscc -ErrorAction SilentlyContinue)?.Source ?? "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory $stage, $Output -Force | Out-Null
$temp = New-Item -ItemType Directory (Join-Path ([IO.Path]::GetTempPath()) "wayfinderr-$([Guid]::NewGuid())")

function Copy-Into([string]$From, [string]$To) {
  $target = Join-Path $stage $To
  New-Item -ItemType Directory (Split-Path $target) -Force | Out-Null
  Copy-Item $From $target -Recurse -Force
}

# unrar is published for Windows without a version in its address: built from its sources instead
function Build-Project([string]$Project) {
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  $msbuild = & $vswhere -latest -requires Microsoft.Component.MSBuild -find 'MSBuild\**\Bin\MSBuild.exe' | Select-Object -First 1
  $major = [int](& $vswhere -latest -property installationVersion).Split('.')[0]
  $toolset = @{ 16 = 'v142'; 17 = 'v143'; 18 = 'v145' }[$major]
  & $msbuild $Project /nologo /verbosity:minimal /m /p:Configuration=Release /p:Platform=x64 "/p:PlatformToolset=$toolset" /p:WindowsTargetPlatformVersion=10.0
}

try {
  foreach ($name in $components.downloads.Keys) {
    $part = $components.downloads[$name]
    $file = Join-Path $temp ([IO.Path]::GetFileName($part.url))
    Write-Host "== $name"
    Invoke-WebRequest $part.url -OutFile $file -MaximumRetryCount 3 -RetryIntervalSec 5
    $sha = (Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($sha -ne $part.sha256) { throw "$($part.url): SHA-256 $sha, expected $($part.sha256)" }
    $unpacked = Join-Path $temp "unpacked-$name"
    if ($part.url.EndsWith('.tar.gz')) { New-Item -ItemType Directory $unpacked | Out-Null; tar -xzf $file -C $unpacked }
    elseif (-not $part.files.ContainsKey('')) { & $sevenZip x $file "-o$unpacked" -y | Out-Null }
    if ($part.build) { Build-Project (Get-ChildItem $unpacked -Recurse -File -Filter $part.build | Select-Object -First 1).FullName }
    foreach ($wanted in $part.files.Keys) {
      $source = $wanted -eq '' ? $file : (Get-ChildItem $unpacked -Recurse -File -Filter $wanted | Select-Object -First 1)?.FullName
      if (-not $source) { throw "$($part.url): $wanted is missing" }
      foreach ($to in @($part.files[$wanted])) { Copy-Into $source $to }
    }
  }

  Write-Host '== Dyadrr'
  $dyadrr = Join-Path $temp 'dyadrr-source'
  git clone --quiet $components.dyadrr.repository $dyadrr
  git -C $dyadrr checkout --quiet $components.dyadrr.ref
  Push-Location $dyadrr
  npm ci --no-audit --no-fund
  npm run build
  Pop-Location
  foreach ($name in 'dist', 'package.json') { Copy-Into "$dyadrr/$name" "dyadrr/$name" }
  Copy-Into "$dyadrr/LICENSE" 'licenses/dyadrr.txt'

  Write-Host '== Backend'
  # Built in copies: the node_modules of a checkout in use stay as they are
  $backend = Join-Path $temp 'backend'
  $frontend = Join-Path $temp 'frontend'
  git -C $root archive --format=tar -o "$temp/source.tar" HEAD backend frontend
  tar -xf "$temp/source.tar" -C $temp
  Push-Location $backend
  npm ci --no-audit --no-fund
  npm run build
  npm prune --omit=dev --no-audit --no-fund
  npx prisma generate
  Pop-Location
  foreach ($name in 'dist', 'node_modules', 'prisma', 'package.json') { Copy-Into "$backend/$name" "backend/$name" }

  Write-Host '== Frontend'
  $env:BACKEND_URL = 'http://127.0.0.1:3001'
  $env:APP_VERSION = $version
  $env:GIT_COMMIT = (git -C $root rev-parse HEAD)
  Push-Location $frontend
  npm ci --no-audit --no-fund
  npm run build
  npm prune --omit=dev --no-audit --no-fund
  Remove-Item .next/cache -Recurse -Force -ErrorAction SilentlyContinue
  Pop-Location
  foreach ($name in '.next', 'node_modules', 'public', 'https', 'server.js', 'next.config.js', 'package.json') { Copy-Into "$frontend/$name" "frontend/$name" }

  Copy-Item "$PSScriptRoot/services/*" "$stage/services"
  Copy-Into "$root/LICENSE" 'licenses/wayfinderr.txt'
  $sources = $components.downloads.Keys | ForEach-Object { "$($_): $($components.downloads[$_].url)" }
  Set-Content "$stage/licenses/README.txt" (@("The programs installed with Wayfinderr, as published by their authors:", '') + $sources)

  Write-Host '== Installer'
  & $iscc /Qp "/DAppVersion=$version" "/DStage=$stage" "/O$Output" "$PSScriptRoot/wayfinderr.iss"
  $setup = Join-Path $Output 'Wayfinderr-Setup.exe'
  $sha = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant()
  Set-Content "$setup.sha256" "$sha  Wayfinderr-Setup.exe"
  Write-Host "Wayfinderr-Setup.exe $version, $([math]::Round((Get-Item $setup).Length / 1MB)) MB, SHA-256 $sha"
} finally {
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
}
