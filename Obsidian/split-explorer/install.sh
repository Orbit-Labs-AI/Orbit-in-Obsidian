#!/usr/bin/env bash
# Copy Orbit Split View into an Obsidian vault: ./install.sh /path/to/vault
# Only the three plugin files are written; the vault's data.json (settings and rules) is kept.
set -euo pipefail

vault="${1:-}"
if [ -z "$vault" ] || [ ! -d "$vault/.obsidian" ]; then
  echo "Usage: ./install.sh /path/to/vault   (the folder that contains .obsidian)" >&2
  exit 1
fi

source_dir="$(cd "$(dirname "$0")" && pwd)"
target="$vault/.obsidian/plugins/orbit-split-explorer"
mkdir -p "$target"
for file in main.js manifest.json styles.css; do
  cp "$source_dir/$file" "$target/$file"
done

version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$source_dir/manifest.json")"
echo "Installed Orbit Split View $version to $target"
echo "In Obsidian: Settings → Community plugins → reload the installed list → enable Orbit Split View."
