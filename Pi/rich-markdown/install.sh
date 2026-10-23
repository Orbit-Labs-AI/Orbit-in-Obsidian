#!/usr/bin/env bash
set -eu
if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Rich Markdown requires Node.js 22.19+ and Pi 1.3.0 or 1.4.0. Install them first; this installer does not install runtimes.' >&2
  exit 1
fi
script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec node "$script_dir/scripts/install.mjs" "$@"
