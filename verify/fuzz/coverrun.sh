#!/bin/bash
# coverrun.sh DB OUTNAME [main|alt] [PAIRS]: 1vs1 PvP with feat-driven play on a mk_cover_db.py snapshot
# (each player's leading card chosen for feat_no not yet seen), one worker
export FZ_DUEL_SEED=12345 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
export FZ_FEATS=$1 FZ_CARD_DB=$1 FZ_FEAT_POS0=1 FZ_FEAT_PLAN=1 FZ_FEAT_PHASE=/tmp/fz/feat_phase.json
cd /tmp/fz/work; out=/tmp/fz/runs/$2; mkdir -p $out
if [ "${3:-main}" = alt ]; then S="ruby3 ruby4 rust2"; M="11213 11214"; export FZ_BASES=16000,17000,18000; else S="ruby ruby2 rust"; M="11211 11212"; fi
for s in $S; do ./stack.sh down $s; done
for p in $M; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in $S; do ./stack.sh up $s $1 >/dev/null; done
python3 pvpfuzz.py --pairs ${4:-100-162} --steps ${FZ_STEPS:-200} --rule 0 --seed ${FZ_PSEED:-31} --out $out/pvp.jsonl >> $out/progress.txt 2>&1
