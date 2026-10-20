#!/usr/bin/env bash
# Copy only a built distribution; never activate plugins or modify notes/settings.
set -euo pipefail
fail() { printf 'Orbit Comments: %s\n' "$*" >&2; exit 1; }
if [[ "${1:-}" == '--help' ]]; then
  printf 'Usage: bash install.sh /absolute/path/to/existing/vault [existing-config-folder]\nClose Obsidian before replacing the three built files. Other files are preserved.\n'
  exit 0
fi
[[ $# -ge 1 && $# -le 2 ]] || fail 'Use a vault path and an optional existing configuration folder.'
vault="$1"; config="${2:-.obsidian}"
[[ "$vault" == /* && "$vault" != / && -d "$vault" && ! -L "$vault" ]] || fail 'Use an existing absolute vault directory, not a symlink or filesystem root.'
[[ "$config" != */* && "$config" != . && "$config" != .. && -n "$config" ]] || fail 'Use one existing configuration folder name.'
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
vault="$(cd -- "$vault" && pwd -P)"
[[ -d "$vault/$config" && ! -L "$vault/$config" ]] || fail 'Configuration folder is missing or symlinked.'
plugins="$vault/$config/plugins"; target="$plugins/orbit-comments"
[[ ! -L "$plugins" && ( ! -e "$plugins" || -d "$plugins" ) ]] || fail 'Plugins directory is unsafe.'
[[ ! -L "$target" && ( ! -e "$target" || -d "$target" ) && "$target" != "$source_dir" ]] || fail 'Installation target is unsafe; preserve existing links.'
for file in main.js manifest.json styles.css; do
  [[ -f "$source_dir/$file" && ! -L "$source_dir/$file" ]] || fail "Build file $file is missing or symlinked. Run node ../orbit-collab-core/build.mjs."
  [[ ! -L "$target/$file" && ( ! -e "$target/$file" || -f "$target/$file" ) ]] || fail "Target $file is not a regular file."
done
mkdir -p -- "$target"
for file in main.js manifest.json styles.css; do cp -p -- "$source_dir/$file" "$target/$file"; done
printf 'Installed Orbit Comments to %s\nEnable matching Orbit Identity first, then Orbit Comments. Nothing was enabled automatically.\n' "$target"
