#!/bin/bash
# lowhprun.sh NAME SNAPSHOT PLAYERS STEPS SEED: Quest duels with feat-driven play (FZ_FEATS plan) on a
# mk_lowhp_db.py snapshot (single pre-damaged card), on the alt stacks
export FZ_DUEL_SEED=12345 FZ_BASES=16000,17000,18000 FZ_CARD_DB=$2 FZ_FEATS=$2 FZ_FEAT_POS0=1 FZ_FEAT_PLAN=1 FZ_FEAT_PHASE=/tmp/fz/feat_phase.json
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s $2 >/dev/null; done
FZ_WAIT_FOE=1 FZ_FEAT_WANT=${FZ_FEAT_WANT:-} python3 duelfuzz.py --mode quest --db $2 --players $3 --steps $4 --seed $5 --out $out/duel.jsonl > $out/progress.txt 2>&1
cat $out/progress.txt
grep -o '"used_feat_id", [0-9]*' $out/duel.streams.jsonl | sort | uniq -c
