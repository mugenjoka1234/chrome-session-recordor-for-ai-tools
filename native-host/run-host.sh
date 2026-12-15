#!/bin/bash
# Placeholder wrapper — install.sh rewrites this script in the install location
# at ~/Library/Application Support/session-recorder/native-host/ with the right
# absolute paths. Running this repo copy directly will not work with Chrome;
# re-run native-host/install.sh to register the host.
LOG="$(dirname "$0")/host.log"
exec 2>>"$LOG"
echo "[run-host] launched at $(date)" >&2
exec "$(command -v node)" "$(dirname "$0")/session-recorder-host.js" "$@"
