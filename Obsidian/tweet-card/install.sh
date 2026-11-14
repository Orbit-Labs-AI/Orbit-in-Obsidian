#!/usr/bin/env bash
# Copy Orbit Cards into an Obsidian vault: ./install.sh /path/to/vault [config-directory-name]
# Build main.js first (node ../orbit-collab-core/build.mjs). Only main.js, manifest.json, and styles.css
# are written; existing data.json and cache.json (cards) are kept.
set -euo pipefail

fail() {
  printf 'Orbit Cards: %s\n' "$*" >&2
  exit 1
}

usage() {
  printf 'Usage: %s [--replace] /path/to/vault [config-directory-name]\n' "$0"
  printf 'Close Obsidian first. Only main.js, manifest.json, and styles.css are written; data.json and cache.json are kept.\n'
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then usage; exit 0; fi
if [[ "${1:-}" == "--replace" ]]; then shift; fi
[[ $# -ge 1 && $# -le 2 ]] || { usage >&2; exit 1; }
[[ "$1" != -* ]] || fail 'Unknown option. Pass a real, existing vault directory path.'

vault_arg="$1"
config_name="${2:-.obsidian}"
case "$config_name" in
  ''|.|..|*/*|*\\*|*$'\n'*|*$'\r'*) fail 'The config directory must be a single directory name.' ;;
esac

while [[ "$vault_arg" == */ && "$vault_arg" != / ]]; do vault_arg="${vault_arg%/}"; done
[[ -n "$vault_arg" && "$vault_arg" != / && -d "$vault_arg" && ! -L "$vault_arg" ]] || fail 'Use a real, existing vault directory, not a symlink or filesystem root.'

source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
vault="$(cd -- "$vault_arg" && pwd -P)"
[[ "$vault" != / ]] || fail 'Refusing filesystem root as vault target.'

config="$vault/$config_name"
[[ -d "$config" && ! -L "$config" ]] || fail 'The vault config directory must already exist and must not be a symlink.'
config_real="$(cd -- "$config" && pwd -P)"
[[ "$config_real" == "$vault/"* ]] || fail 'Vault config directory escaped vault root.'

plugins="$config_real/plugins"
[[ ! -L "$plugins" ]] || fail 'Refusing a symlinked plugins directory.'
if [[ -e "$plugins" ]]; then
  [[ -d "$plugins" ]] || fail 'The plugins path is not a directory.'
  plugins_real="$(cd -- "$plugins" && pwd -P)"
  [[ "$plugins_real" == "$vault/"* ]] || fail 'Plugins directory escaped vault root.'
fi

target="$plugins/orbit-tweet-card"
[[ "$target" != "$source_dir" ]] || fail 'The source is already the installation directory.'
[[ ! -L "$target" ]] || fail 'Refusing to replace or follow a symlinked plugin directory.'
if [[ -e "$target" ]]; then
  [[ -d "$target" ]] || fail 'The plugin target path is occupied by a non-directory.'
  target_real="$(cd -- "$target" && pwd -P)"
  [[ "$target_real" != "$source_dir" ]] || fail 'The source is already the installation directory.'
  [[ "$target_real" == "$vault/"* ]] || fail 'Target plugin directory escaped vault root.'
fi

for file in main.js manifest.json styles.css; do
  [[ -f "$source_dir/$file" && ! -L "$source_dir/$file" ]] || fail "Missing regular build file: $file."
  destination="$target/$file"
  [[ ! -L "$destination" ]] || fail "Refusing to replace or follow existing $file symlink."
  if [[ -e "$destination" ]]; then
    [[ -f "$destination" ]] || fail "The destination $file is not a regular file."
    [[ ! "$source_dir/$file" -ef "$destination" ]] || fail "The source $file is already installed at destination."
  fi
done

mkdir -p -- "$plugins"
stage="$(mktemp -d "$plugins/.orbit-tweet-card-install.XXXXXX")"
backup=''
rollback=false
cleanup() {
  code=$?
  trap - EXIT
  if [[ "$rollback" == true && ! -e "$target" && -n "$backup" && -d "$backup" ]]; then
    mv -- "$backup" "$target" || printf 'Restore the backup manually: %s\n' "$backup" >&2
  fi
  [[ -z "$stage" || ! -d "$stage" ]] || rm -rf -- "$stage"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -d "$target" ]]; then cp -pPR -- "$target/." "$stage/"; fi
for file in main.js manifest.json styles.css; do
  [[ ! -L "$stage/$file" ]] || fail "Refusing a staged symlink for $file."
  [[ ! -e "$stage/$file" || -f "$stage/$file" ]] || fail "Refusing a staged non-file for $file."
  cp -p -- "$source_dir/$file" "$stage/$file"
done

if [[ -d "$target" ]]; then
  backup="$(mktemp -d "$plugins/.orbit-tweet-card-backup.XXXXXX")"
  rmdir -- "$backup"
  rollback=true
  mv -- "$target" "$backup"
fi
[[ ! -e "$target" && ! -L "$target" ]] || fail 'The target changed concurrently during installation.'
mv -- "$stage" "$target"
stage=''
rollback=false
if [[ -n "$backup" ]]; then rm -rf -- "$backup"; backup=''; fi

version="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$source_dir/manifest.json")"
printf 'Installed Orbit Cards %s to %s\n' "$version" "$target"
printf 'In Obsidian: Settings → Community plugins → reload the installed list → enable Orbit Cards.\n'
