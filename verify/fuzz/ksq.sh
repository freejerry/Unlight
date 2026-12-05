#!/bin/bash
# ksq.sh: Kernel#rand reseeded before every command on all stacks (FZ_KERNEL_SRAND / UNLIGHT_KERNEL_SRAND), 20 players
# at once on quest-heavy sequences; old build (per-duel generator) vs c41323fa (shared)
cd /tmp/fz/work
while pgrep -f "k9q.sh" >/dev/null; do sleep 5; done
A="/tmp/fz/seed4_nb.db --seed 831 --players 0-19 --steps 60 --services quest,quest,quest,lobby,data,raid-data --malformed 0 --exclude cs_clamps_click"
export FZ_KERNEL_SRAND=7
for b in 16 17; do echo "== rs_new$b"; FZ_RSBIN=/tmp/fz/rs_new${b}_target/release/unlight-server ./chanrun.sh ks$b "" $A 2>&1 | tail -4; grep -c '"nd": true' /tmp/fz/runs/ks$b/steps.jsonl; done
