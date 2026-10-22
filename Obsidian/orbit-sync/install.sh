#!/usr/bin/env bash
# Copy a built distribution only. Activation and synchronization remain local.
set -euo pipefail
fail() { printf 'Orbit Sync: %s\n' "$*" >&2; exit 1; }
if [[ "${1:-}" == '--help' ]]; then
  printf 'Usage: bash install.sh /absolute/path/to/existing/vault [existing-config-folder]\nClose Obsidian before replacing files. No plugin is enabled automatically.\n'
  exit 0
fi
[[ $# -ge 1 && $# -le 2 ]] || fail 'Use a vault path and optional existing configuration folder.'
vault="$1"; config="${2:-.obsidian}"
[[ "$vault" == /* && "$vault" != / && -d "$vault" && ! -L "$vault" ]] || fail 'Use an existing absolute vault directory, not a symlink or root.'
[[ "$config" != */* && "$config" != . && "$config" != .. && -n "$config" ]] || fail 'Use one existing configuration folder name.'
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
vault="$(cd -- "$vault" && pwd -P)"
[[ -d "$vault/$config" && ! -L "$vault/$config" ]] || fail 'Configuration folder is missing or symlinked.'
plugins="$vault/$config/plugins"; target="$plugins/orbit-sync"
[[ ! -L "$plugins" && ( ! -e "$plugins" || -d "$plugins" ) ]] || fail 'Unsafe plugins directory.'
[[ ! -L "$target" && ( ! -e "$target" || -d "$target" ) && "$target" != "$source_dir" ]] || fail 'Unsafe plugin target; preserve local installation links.'
for file in main.js manifest.json styles.css; do
  [[ -f "$source_dir/$file" && ! -L "$source_dir/$file" ]] || fail "Missing or symlinked build file: $file. Build the suite first."
  [[ ! -L "$target/$file" && ( ! -e "$target/$file" || -f "$target/$file" ) ]] || fail "Unsafe target: $file."
done
mkdir -p -- "$target"
for file in main.js manifest.json styles.css; do cp -p -- "$source_dir/$file" "$target/$file"; done
printf 'Installed Orbit Sync to %s\nEnable matching Identity first, then Orbit Sync. On desktop it takes over automatic Git sync from Obsidian Git.\n' "$target"
