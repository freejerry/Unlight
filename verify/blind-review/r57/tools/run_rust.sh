#!/bin/bash
# run_rust.sh /path/to/unlight-server [workdir]
# Starts memcached 11269, a Rust Lobby on 23512 and a Rust Match on 23522 on a fresh copy of mbase.db,
# runs the three net probes, prints the tallies, and stops everything.
set -u
BIN=$1; W=${2:-$(mktemp -d)}; D=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$W"; gunzip -c "$D/mbase.db.gz" > "$W/rs_m.db"; sqlite3 "$W/rs_m.db" "update channels set port=23522"
memcached -d -p 11269 -U 0 -l 127.0.0.1 -m 64 -u root -P "$W/mc.pid"; sleep 0.3
start() { UNLIGHT_MEMCACHE=localhost:11269 UNLIGHT_SV_IP=localhost RUST_LOG=warn nohup "$BIN" --service $1 --db "$W/rs_m.db" -p $2 > "$W/$1.log" 2>&1 & echo $! > "$W/$1.pid"
  for i in $(seq 150); do (echo > /dev/tcp/127.0.0.1/$2) 2>/dev/null && break; sleep 0.2; done; }
start lobby 23512; start match 23522
cd "$D"
echo "## N56-1 (FIN keeps same-turn pages; Ruby: '6 9 EOF')"
python3 wself.py 23522 15 9000 3 fin post; python3 wself.py 23522 10 9000 8 fin pre
echo "## N54-3 Match (Ruby: '6 9 4 EOF' every trial)"
python3 wpush.py 23522 20 10000 8
echo "## N52-1 remainder (Ruby at d=20: all fields 10/10)"
python3 n526f.py 23512 "$W/rs_m.db" 30 $(cat "$W/lobby.pid") 10000 1 backlog frz
kill $(cat "$W/lobby.pid") $(cat "$W/match.pid") $(cat "$W/mc.pid") 2>/dev/null
