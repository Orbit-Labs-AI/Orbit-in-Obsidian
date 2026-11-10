#!/usr/bin/env bash
# Install built files only; never enable plugins or touch collaboration records.
set -euo pipefail

usage() {
  printf 'Usage: %s [--replace] /path/to/existing/vault\n' "$0"
  printf 'Close Obsidian first. --replace preserves other plugin files and keeps a backup until the new files are in place.\n'
}
fail() { printf 'Orbit Board: %s\n' "$*" >&2; exit 1; }

replace=false
if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then usage; exit 0; fi
if [[ "${1:-}" == "--replace" ]]; then replace=true; shift; fi
[[ $# -eq 1 && -n "$1" ]] || { usage >&2; exit 1; }
[[ "$1" != -* ]] || fail 'Unknown option. Pass an absolute vault path.'

source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
for file in main.js manifest.json styles.css; do
  [[ -f "$source_dir/$file" && ! -L "$source_dir/$file" ]] || fail "Missing or symlinked $file. Build with node ../orbit-collab-core/build.mjs first."
done

vault_arg="$1"
while [[ "$vault_arg" == */ && "$vault_arg" != / ]]; do vault_arg="${vault_arg%/}"; done
[[ -n "$vault_arg" && "$vault_arg" != / && -d "$vault_arg" && ! -L "$vault_arg" ]] || fail 'Use a real, existing vault directory, not a symlink or filesystem root.'
vault="$(cd -- "$vault_arg" && pwd -P)"
config="$vault/.obsidian"
[[ -d "$config" && ! -L "$config" ]] || fail 'An existing, non-symlinked .obsidian directory is required. Custom config folders require manual installation.'
plugins="$config/plugins"
[[ ! -L "$plugins" ]] || fail 'Refusing a symlinked plugins directory.'
[[ ! -e "$plugins" || -d "$plugins" ]] || fail 'The plugins path is not a directory.'
target="$plugins/orbit-board"
[[ "$target" != "$source_dir" ]] || fail 'Refusing to overwrite the source directory.'
[[ ! -L "$target" ]] || fail 'Refusing a symlinked installation. Preserve your existing installation link.'
[[ ! -e "$target" || -d "$target" ]] || fail 'The installation target is not a directory.'
if [[ -d "$target" ]]; then
  [[ "$replace" == true ]] || fail 'Already installed. Use --replace explicitly to upgrade while preserving other files.'
  for file in main.js manifest.json styles.css; do
    [[ ! -L "$target/$file" ]] || fail "Refusing to overwrite symlinked $file."
    [[ ! -e "$target/$file" || -f "$target/$file" ]] || fail "Refusing to replace non-file $file."
  done
fi

mkdir -p -- "$plugins"
stage="$(mktemp -d "$plugins/.orbit-board-install.XXXXXX")"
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
  backup="$(mktemp -d "$plugins/.orbit-board-backup.XXXXXX")"
  rmdir -- "$backup"
  rollback=true
  mv -- "$target" "$backup"
fi
# Do not overwrite an installation created concurrently after the checks above.
[[ ! -e "$target" && ! -L "$target" ]] || fail 'The target appeared during installation. No replacement was attempted.'
mv -- "$stage" "$target"
stage=''
rollback=false
# The new installation is in place; the backup of the previous one is no longer needed.
replaced=false
if [[ -n "$backup" ]]; then rm -rf -- "$backup"; backup=''; replaced=true; fi
printf 'Installed Orbit Board to %s\n' "$target"
if [[ "$replaced" == true ]]; then printf 'The previous installation was replaced and its backup removed; its other plugin files were kept.\n'; fi
printf 'Enable Orbit Identity v1 and Orbit Board in Settings > Community plugins. No plugin was enabled automatically.\n'
printf 'This installer did not change vault Markdown, data.json, or .orbit-collab/events/.\n'
