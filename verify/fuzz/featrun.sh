#!/bin/bash
# featrun.sh N [main|alt] [PAIRS]: PvP with feat-driven play (FZ_FEATS) on featsN.db, one worker
export FZ_DUEL_SEED=12345 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
export FZ_FEATS=/tmp/fz/feats$1.db FZ_CARD_DB=/tmp/fz/feats$1.db
cd /tmp/fz/work; n=$1; out=/tmp/fz/runs/ft$n; mkdir -p $out
if [ "${2:-main}" = alt ]; then S="ruby3 ruby4 rust2"; M="11213 11214"; export FZ_BASES=16000,17000,18000; else S="ruby ruby2 rust"; M="11211 11212"; fi
for s in $S; do ./stack.sh down $s; done
for p in $M; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in $S; do ./stack.sh up $s /tmp/fz/feats$n.db >/dev/null; done
python3 pvpfuzz.py --pairs ${3:-100-162} --steps 200 --seed $((n+11)) --out $out/pvp.jsonl >> $out/progress.txt 2>&1
