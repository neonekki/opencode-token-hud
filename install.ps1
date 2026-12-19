# Installs Token HUD into OpenCode Desktop. Usage: irm https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/install.ps1 | iex
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:USERPROFILE ".config\opencode\plugins\token-hud-gui"
$tmp = Join-Path ([IO.Path]::GetTempPath()) "token-hud-install"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $tmp | Out-Null
Invoke-WebRequest "https://github.com/neonekki/opencode-token-hud/archive/refs/heads/main.zip" -OutFile "$tmp\hud.zip"
Expand-Archive "$tmp\hud.zip" $tmp
Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force (Split-Path $dir) | Out-Null
Move-Item "$tmp\opencode-token-hud-main\plugin" $dir
Remove-Item $tmp -Recurse -Force
Write-Host "Installed to $dir"
Write-Host "Next: OpenCode Desktop > Settings > Extensions > Plugins > approve Token HUD > Reload."
