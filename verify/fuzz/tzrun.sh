#!/bin/bash
# tzrun.sh NAME TZ LOCALTARGET [difffuzz args...]: every server runs with TZ=TZ and a libfaketime offset that puts
# the servers' local clock at LOCALTARGET (e.g. "2026-12-06 23:57:00") when the stacks start; then chanrun-style
# difffuzz + database comparison
cd /tmp/fz/work; name=$1 tz=$2 target=$3; shift 3
export FZ_FAKETIME=/tmp/fz/tz.off
off=$(( $(TZ=$tz date -d "$target" +%s) - $(date +%s) )); echo "+$off" > $FZ_FAKETIME
echo "offset $off; server local start $(TZ=$tz date -d @$(( $(date +%s)+off )))"
export TZ=$tz
./chanrun.sh $name "" "$@"
