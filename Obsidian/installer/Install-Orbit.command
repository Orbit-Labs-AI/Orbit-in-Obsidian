#!/usr/bin/env bash
here="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)" || exit 1
bash "$here/install.sh" "$@"
status=$?
if [[ $# -eq 0 && -t 0 ]]; then
  printf '\n'
  read -r -n 1 -p "Press any key to close this window." _ </dev/tty
fi
exit "$status"
