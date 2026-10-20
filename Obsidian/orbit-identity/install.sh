#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf 'Orbit Identity: %s\n' "$*" >&2
  exit 1
}

if [[ $# -lt 1 || $# -gt 2 ]]; then
  printf 'Usage: bash install.sh /path/to/vault [config-directory-name]\n' >&2
  exit 1
fi

source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
config_name="${2:-.obsidian}"
case "$config_name" in
  ''|.|..|*/*|*\\*|*$'\n'*|*$'\r'*) fail 'The config directory must be a single directory name.' ;;
esac

[[ -d "$1" ]] || fail 'The vault must already exist. Nothing was installed.'
vault="$(cd -- "$1" && pwd -P)"
config="$vault/$config_name"
plugins="$config/plugins"
target="$plugins/orbit-identity"

# Validate everything before making any directory or replacing any plugin file.
for file in main.js manifest.json styles.css; do
  [[ -f "$source_dir/$file" && ! -L "$source_dir/$file" ]] || fail "Missing regular build file: $file. Run node ../orbit-collab-core/build.mjs from the plugin directory first. Nothing was installed."
done
[[ -d "$config" && ! -L "$config" ]] || fail 'The vault config directory must already exist and must not be a symlink.'
for directory in "$plugins" "$target"; do
  [[ ! -L "$directory" ]] || fail 'Refusing to replace or follow a plugin directory symlink. Preserve your existing installation link.'
  if [[ -e "$directory" && ! -d "$directory" ]]; then
    fail 'A plugin directory path is occupied by a non-directory.'
  fi
done
[[ "$source_dir" != "$target" ]] || fail 'The source is already the installation directory.'
for file in main.js manifest.json styles.css; do
  destination="$target/$file"
  [[ ! -L "$destination" ]] || fail "Refusing to replace or follow the existing $file symlink."
  if [[ -e "$destination" && ! -f "$destination" ]]; then
    fail "The destination $file is not a regular file."
  fi
done

mkdir -p -- "$target"
for file in main.js manifest.json styles.css; do
  cp -- "$source_dir/$file" "$target/$file"
done
printf 'Installed Orbit Identity in %s\n' "$target"
printf 'Only main.js, manifest.json and styles.css were copied. Existing data.json and other files were preserved.\n'
printf 'Enable or reload Orbit Identity in Obsidian Community plugins. No Git or sync configuration was changed.\n'
