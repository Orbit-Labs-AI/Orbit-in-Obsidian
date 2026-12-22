#!/usr/bin/env bash
set -euo pipefail

plugin="$1"
shift
usage() {
  printf 'Usage: bash install.sh [--replace] <vault> [config-directory-name]\n'
  printf 'Close Obsidian first. Only the three built files are replaced. Settings and other files are kept.\n'
}
if [[ "${1:-}" == --help || "${1:-}" == -h ]]; then usage; exit 0; fi
if [[ "${1:-}" == --replace ]]; then shift; fi
[[ $# -ge 1 && $# -le 2 && -n "$1" && "$1" != -* && "${2:-}" != -* ]] || { usage >&2; exit 1; }
installer="$(dirname -- "${BASH_SOURCE[0]}")/install.mjs"
if [[ ! -f "$installer" ]] || ! command -v node >/dev/null; then
  printf 'Use the source checkout with Node.js installed. Nothing was changed.\n' >&2
  exit 1
fi
exec node "$installer" "$1" --plugin "$plugin" --replace --config "${2:-.obsidian}"
