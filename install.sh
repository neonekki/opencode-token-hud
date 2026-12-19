#!/bin/sh
# Installs Token HUD into OpenCode Desktop. Usage: curl -fsSL https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/install.sh | sh
set -e
dir="$HOME/.config/opencode/plugins/token-hud-gui"
mkdir -p "$dir"
for f in plugin.toml init.ts snapshot.py clawd.svg; do
  curl -fsSL "https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/plugin/$f" -o "$dir/$f"
done
echo "Installed to $dir"
echo "Next: OpenCode Desktop > Settings > Extensions > Plugins > approve Token HUD > Reload."
