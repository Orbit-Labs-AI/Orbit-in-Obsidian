#!/usr/bin/env bash
set -euo pipefail

dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
exec bash "$dir/../orbit-collab-core/install-plugin.sh" "${dir##*/}" "$@"
