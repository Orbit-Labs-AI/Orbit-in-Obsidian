#!/usr/bin/env bash
cd -- "$(dirname -- "$0")" || exit 1
bash ./install.sh "$@"
status=$?
printf '\n'
read -r -n 1 -p "Press any key to close this window." _ </dev/tty
exit "$status"
