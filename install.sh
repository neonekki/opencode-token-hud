#!/bin/sh
# Installs Token HUD into OpenCode Desktop. Usage: curl -fsSL https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/install.sh | sh
set -e
dir="$HOME/.config/opencode/plugins/token-hud-gui"
tmp="$(mktemp -d)"
curl -fsSL https://github.com/neonekki/opencode-token-hud/archive/refs/heads/main.tar.gz | tar -xz -C "$tmp"
rm -rf "$dir"
mkdir -p "$(dirname "$dir")"
mv "$tmp/opencode-token-hud-main/plugin" "$dir"
rm -rf "$tmp"
echo "Installed to $dir"
echo "Next: OpenCode Desktop > Settings > Extensions > Plugins > approve Token HUD > Reload."
