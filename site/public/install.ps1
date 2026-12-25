param(
  [switch]$Uninstall,
  [string]$Version = "latest",
  [string]$RepoOwner = "caya8205-2",
  [string]$RepoName = "avpull"
)

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$AppDir = "$env:LOCALAPPDATA\avpull"
$BinPath = Join-Path $AppDir 'avpull.exe'
$FfmpegPath = Join-Path $AppDir 'ffmpeg.exe'
$YtdlpPath = Join-Path $AppDir 'yt-dlp.exe'
$InnertubePath = Join-Path $AppDir 'innertube.exe'

function Checkmark {
  param([string]$Text)
  Write-Host "  >> $Text" -ForegroundColor Green
}

function AddToPath {
  $current = [Environment]::GetEnvironmentVariable('PATH', 'User')
  if ($current -split ';' -notcontains $AppDir) {
    [Environment]::SetEnvironmentVariable('PATH', "$AppDir;$current", 'User')
    Checkmark "Added to PATH (user-level)"
  } else {
    Write-Host "  >> PATH already contains avpull" -ForegroundColor Cyan
  }
}

function RemoveFromPath {
  $current = [Environment]::GetEnvironmentVariable('PATH', 'User')
  if ($current -and $current.Contains($AppDir)) {
    $new = ($current -split ';' | Where-Object { $_ -ne $AppDir }) -join ';'
    [Environment]::SetEnvironmentVariable('PATH', $new, 'User')
  }
}

function Dl($url, $out, [string]$Label) {
  $name = if ($Label) { $Label } else { Split-Path $url -Leaf }
  Write-Host "  Downloading $name ..." -NoNewline
  $wc = New-Object System.Net.WebClient
  try {
    $wc.Headers.Add("User-Agent", "avpull-installer")
    $wc.DownloadFile($url, $out)
  } finally {
    $wc.Dispose()
  }
  Write-Host " " -NoNewline
  Checkmark "Downloaded $name"
}

function DownloadFfmpeg($outPath, $fallbackUrl) {
  $upstreamUrl = "https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-win32-x64"
  try {
    Dl $upstreamUrl $outPath "ffmpeg (latest)"
  } catch {
    Write-Host ""
    Write-Host "  WARNING: Failed to download latest ffmpeg ($($_.Exception.Message)), falling back to avpull release..." -ForegroundColor Yellow
    Dl $fallbackUrl $outPath "ffmpeg.exe (fallback)"
  }
}

function DownloadYtDlp($outPath, $fallbackUrl) {
  $upstreamUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
  try {
    Dl $upstreamUrl $outPath "yt-dlp (latest)"
  } catch {
    Write-Host ""
    Write-Host "  WARNING: Failed to download latest yt-dlp ($($_.Exception.Message)), falling back to avpull release..." -ForegroundColor Yellow
    Dl $fallbackUrl $outPath "yt-dlp.exe (fallback)"
  }
}

function DownloadInnertube($outPath, $fallbackUrl) {
  $upstreamUrl = "https://github.com/caya8205-2/innertube-rs/releases/latest/download/innertube-windows-x86_64.zip"
  $tmpRoot = Join-Path $env:TEMP ("avpull-innertube-" + [guid]::NewGuid().ToString("N"))
  $tmpZip = Join-Path $tmpRoot "innertube-windows-x86_64.zip"
  $extractDir = Join-Path $tmpRoot "extracted"
  try {
    New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
    Dl $upstreamUrl $tmpZip "innertube-rs (latest)"
    Expand-Archive -Path $tmpZip -DestinationPath $extractDir -Force
    $extractedBin = Get-ChildItem -Path $extractDir -Filter "innertube.exe" -Recurse | Select-Object -First 1
    if (-not $extractedBin) {
      throw "innertube.exe not found inside downloaded archive"
    }
    Copy-Item -LiteralPath $extractedBin.FullName -Destination $outPath -Force
    Checkmark "Installed innertube.exe"
  } catch {
    Write-Host ""
    Write-Host "  WARNING: Failed to download latest innertube-rs ($($_.Exception.Message)), falling back to avpull release..." -ForegroundColor Yellow
    Dl $fallbackUrl $outPath "innertube.exe (fallback)"
  } finally {
    if (Test-Path $tmpRoot) {
      Remove-Item $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

function DoUninstall {
  Write-Host "Removing avpull ..." -ForegroundColor Yellow
  if (Test-Path $AppDir) { Remove-Item $AppDir -Recurse -Force; Checkmark "Removed $AppDir" }
  RemoveFromPath
  Write-Host ""
  Checkmark "avpull uninstalled"
}

# -- Uninstall flow ----------------------------------------
if ($Uninstall) { DoUninstall; return }

# -- Already installed? ------------------------------------
if (Test-Path $BinPath) {
  Write-Host "avpull is already installed." -ForegroundColor Yellow
  Write-Host "  [U]ninstall   - remove avpull"
  Write-Host "  [R]einstall   - overwrite files"
  Write-Host "  [C]ancel      - do nothing"
  $key = (Read-Host "Choice").ToUpper()
  if ($key -eq 'U') { DoUninstall; return }
  if ($key -ne 'R') { Write-Host "Cancelled." -ForegroundColor Gray; return }
}

# -- Install flow ------------------------------------------
if (-not (Test-Path $AppDir)) { New-Item -ItemType Directory -Path $AppDir -Force | Out-Null }

$scriptPath = if ($MyInvocation.MyCommand.Path) { Split-Path $MyInvocation.MyCommand.Path -Parent } else { $null }
$localExe = if ($scriptPath) { Join-Path $scriptPath 'avpull.exe' } else { $null }

if ($localExe -and (Test-Path $localExe)) {
  Write-Host "Installing from local files ..." -ForegroundColor Cyan
  Copy-Item -LiteralPath $localExe -Destination $BinPath -Force
  Checkmark "Copied avpull.exe"
  $localFfmpeg = Join-Path $scriptPath 'ffmpeg.exe'
  if (Test-Path $localFfmpeg) {
    Copy-Item -LiteralPath $localFfmpeg -Destination $FfmpegPath -Force
    Checkmark "Copied ffmpeg.exe"
  } else {
    Write-Host "  WARNING: ffmpeg.exe not found, must be in PATH" -ForegroundColor Yellow
  }
  $localYtdlp = Join-Path $scriptPath 'yt-dlp.exe'
  if (Test-Path $localYtdlp) {
    Copy-Item -LiteralPath $localYtdlp -Destination $YtdlpPath -Force
    Checkmark "Copied yt-dlp.exe"
  } else {
    Write-Host "  WARNING: yt-dlp.exe not found, non-YouTube downloads may not work" -ForegroundColor Yellow
  }
  $localInnertube = Join-Path $scriptPath 'innertube.exe'
  if (Test-Path $localInnertube) {
    Copy-Item -LiteralPath $localInnertube -Destination $InnertubePath -Force
    Checkmark "Copied innertube.exe"
  } else {
    Write-Host "  WARNING: innertube.exe not found, YouTube downloads may fail" -ForegroundColor Yellow
  }
} else {
  Write-Host "Fetching release info from GitHub ..." -ForegroundColor Cyan
  
  if ($Version -eq "latest") {
    $apiUrl = "https://api.github.com/repos/$RepoOwner/$RepoName/releases/latest"
  } else {
    $apiUrl = "https://api.github.com/repos/$RepoOwner/$RepoName/releases/tags/$Version"
  }
  
  try {
    $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ "User-Agent" = "avpull-installer" }
    $baseUrl = "https://github.com/$RepoOwner/$RepoName/releases/download/$($release.tag_name)"
    
    Checkmark "Found release $($release.tag_name)"
    Dl "$baseUrl/avpull.exe" $BinPath
    DownloadFfmpeg $FfmpegPath "$baseUrl/ffmpeg.exe"
    DownloadYtDlp $YtdlpPath "$baseUrl/yt-dlp.exe"
    DownloadInnertube $InnertubePath "$baseUrl/innertube.exe"
  } catch {
    Write-Host ""
    Write-Host "ERROR: Failed to fetch release from GitHub." -ForegroundColor Red
    Write-Host "Make sure the repository has published releases." -ForegroundColor Yellow
    Write-Host ""
    Write-Host "You can also download manually from:" -ForegroundColor Cyan
    Write-Host "https://github.com/$RepoOwner/$RepoName/releases" -ForegroundColor White
    exit 1
  }
}

AddToPath
Write-Host ""
Checkmark "Installation complete"
Write-Host ""
Write-Host "Installed to:" -ForegroundColor Cyan
Write-Host "  $AppDir" -ForegroundColor White
Write-Host ""
Write-Host "Open a new terminal and run: avpull --help" -ForegroundColor White
