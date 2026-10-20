#!/usr/bin/env bash
# Install built plugin files only; never enable plugins or change journal data.
set -euo pipefail

if [ "$#" -ne 1 ] || [ ! -d "$1/.obsidian" ]; then
  printf '%s\n' 'Usage: ./install.sh /path/to/vault (an existing vault with .obsidian)' >&2
  exit 1
fi

source_dir="$(cd "$(dirname "$0")" && pwd)"
vault="$(cd "$1" && pwd)"
target="$vault/.obsidian/plugins/orbit-decisions"

for file in main.js manifest.json styles.css; do
  if [ ! -f "$source_dir/$file" ] || [ -L "$source_dir/$file" ]; then
    printf 'Missing %s. Build from source with: node ../orbit-collab-core/build.mjs\n' "$file" >&2
    exit 1
  fi
done

# Do not follow a linked configuration or plugins directory outside the vault.
for directory in "$vault/.obsidian" "$vault/.obsidian/plugins"; do
  if [ -L "$directory" ] || { [ -e "$directory" ] && [ ! -d "$directory" ]; }; then
    printf 'Refusing linked or non-directory parent: %s\n' "$directory" >&2
    exit 1
  fi
done
# Do not replace a linked development installation or follow linked files.
if [ -L "$target" ] || { [ -e "$target" ] && [ ! -d "$target" ]; }; then
  printf '%s\n' 'Refusing to overwrite a symlinked plugin directory. Manage that installation explicitly.' >&2
  exit 1
fi
for file in main.js manifest.json styles.css; do
  if [ -L "$target/$file" ] || [ -d "$target/$file" ]; then
    printf 'Refusing to overwrite linked or directory target: %s\n' "$target/$file" >&2
    exit 1
  fi
done

mkdir -p "$target"
for file in main.js manifest.json styles.css; do
  if [ "$source_dir/$file" -ef "$target/$file" ]; then
    printf '%s\n' 'The source is already installed here; no files were copied.' >&2
    exit 1
  fi
done
for file in main.js manifest.json styles.css; do
  cp "$source_dir/$file" "$target/$file"
done
printf 'Installed Orbit Decisions to %s\n' "$target"
printf '%s\n' 'Enable Orbit Identity and Orbit Decisions in Settings → Community plugins; reload after upgrading.'
