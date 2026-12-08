#!/bin/bash
# Kernel#rand reseeded before every command on all stacks; random commands included (draw lot, clamps); broad services
cd /tmp/fz/work; export FZ_KERNEL_SRAND=7
for k in ${KS:-1 2 3}; do
./chanrun.sh ksa$k "" /tmp/fz/seed4_nb.db --seed $((870+k)) --players 0-19 --steps 50 --services lobby,data,quest,raid-data,raid-chat,chat,global-chat,raid-rank --malformed 0.1 > /dev/null 2>&1
echo "ksa$k $(tail -1 /tmp/fz/runs/ksa$k/progress.txt) | $(grep -c '"nd": true' /tmp/fz/runs/ksa$k/steps.jsonl) nd | $(tail -1 /tmp/fz/runs/ksa$k/dbdiff.txt)"
done
