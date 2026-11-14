#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
suite="collab"
forward=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --suite)
      if [[ $# -lt 2 ]]; then
        printf 'Usage: bash install.sh <vault> [--suite collab|personal] [installer options...]\n' >&2
        exit 1
      fi
      suite="$2"
      shift 2
      ;;
    *)
      forward+=("$1")
      shift
      ;;
  esac
done

command -v node >/dev/null 2>&1 || {
  printf 'Orbit installer: node (>=22.19) is required.\n' >&2
  exit 1
}

case "$suite" in
  collab)
    exec node "$script_dir/orbit-collab-core/install.mjs" "${forward[@]}"
    ;;
  personal)
    exec node "$script_dir/orbit-personal/install.mjs" "${forward[@]}"
    ;;
  *)
    printf 'Orbit installer: unknown --suite %s (expected collab or personal).\n' "$suite" >&2
    exit 1
    ;;
esac
