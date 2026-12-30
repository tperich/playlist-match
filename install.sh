#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")"
# Use the Windows installation when launched from WSL.
if [[ -n ${WSL_DISTRO_NAME:-} ]] && command -v spicetify.exe >/dev/null; then
    exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w "$PWD/install.ps1")"
fi

config=$(spicetify -c)
[[ -n "$config" ]] || { echo "Cannot locate Spicetify configuration." >&2; exit 1; }
destination="$(dirname -- "$config")/CustomApps/playlistmatch"
mkdir -p "$destination"
cp -R index.js manifest.json style.css src "$destination/"
apps=$(spicetify config custom_apps)
if ! grep -Fxq playlistmatch <<< "$apps"; then
    spicetify config custom_apps playlistmatch
fi
spicetify apply
