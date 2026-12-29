#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
suite="collab"
forward=()
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--suite" ]]; then
    [[ $# -ge 2 ]] || { printf 'Usage: bash install.sh <vault> [--suite collab|personal|orbit] [installer options...]\n' >&2; exit 1; }
    suite="$2"; shift 2
  else
    forward+=("$1"); shift
  fi
done

command -v node >/dev/null 2>&1 || { printf 'Orbit installer: node (>=22.19) is required.\n' >&2; exit 1; }
case "$suite" in
  collab) exec node "$script_dir/orbit-collab-core/install.mjs" ${forward[@]+"${forward[@]}"} ;;
  personal) exec node "$script_dir/orbit-personal/install.mjs" ${forward[@]+"${forward[@]}"} ;;
  orbit) exec node "$script_dir/orbit/install.mjs" ${forward[@]+"${forward[@]}"} ;;
  *) printf 'Orbit installer: unknown --suite %s (expected collab, personal or orbit).\n' "$suite" >&2; exit 1 ;;
esac
