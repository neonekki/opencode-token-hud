# Installs Token HUD into OpenCode Desktop. Usage: irm https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/install.ps1 | iex
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:USERPROFILE ".config\opencode\plugins\token-hud-gui"
New-Item -ItemType Directory -Force $dir | Out-Null
foreach ($f in "plugin.toml", "init.ts", "snapshot.py", "clawd.svg") {
  Invoke-WebRequest "https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/plugin/$f" -OutFile (Join-Path $dir $f)
}
Write-Host "Installed to $dir"
Write-Host "Next: OpenCode Desktop > Settings > Extensions > Plugins > approve Token HUD > Reload."
