#!/usr/bin/env bash
# Build a copy of the original client that logs the duel command queue (Server.commandPush/commandShift) and the
# view sequence (GameView.eventWait) through log.writeLog, for ordering comparisons with the new client.
# Usage: build-queue-probe.sh BUILD_DIR OUT_DIR
#   BUILD_DIR: a finished build.sh work dir (app/client, inputs/flex). OUT_DIR gets client/ and Unlight-probe.swf.
# Serve it with tools/legacy-web/serve.py --client OUT_DIR/Unlight-probe.swf (plus --match-channel --raid) and read
# the lines with capture_match_flash_guest.py --flash-console; QUEUE push/shift/seq/joined mark each step.
set -euo pipefail
build_dir=$(cd "$1" && pwd)
out_dir=$2
tools_dir=$(cd "$(dirname "$0")" && pwd)
rm -rf "$out_dir/client"
mkdir -p "$out_dir"
cp -a "$build_dir/app/client" "$out_dir/client"
patch -d "$out_dir/client" --batch --forward -p0 < "$tools_dir/queue-probe.patch"
cd "$out_dir/client"
"$build_dir/inputs/flex/bin/mxmlc" -output="$out_dir/Unlight-probe.swf" ./src/Unlight.mxml
