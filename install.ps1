$ErrorActionPreference = "Stop"
$Repo = "sheolware-art/cooper-studio"

Write-Host "Looking for the latest Cooper Studio..."
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "Accept" = "application/vnd.github+json" }
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$asset = $release.assets | Where-Object { $_.name -like "*_$arch-setup.exe" } | Select-Object -First 1
if (-not $asset) { throw "The latest release has no Windows installer for $arch" }

$target = Join-Path $env:TEMP $asset.name
Write-Host "Downloading Cooper Studio $($release.tag_name)..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $target -UseBasicParsing

Write-Host "Starting the installer. Windows may show an 'unknown publisher' warning: choose More info, then Run anyway."
Start-Process -FilePath $target -Wait
Remove-Item $target -ErrorAction SilentlyContinue
Write-Host "Cooper Studio $($release.tag_name) is installed."
