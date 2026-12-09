#!/bin/bash
# chaosduel_fz.sh: Quest/Raid sequences with --chaos (negotiation, login, logout sent mid-sequence, also inside a
# CPU duel), duel start commands weighted; seeded duels and per-command srand; alt stacks
cd /tmp/fz/work
export FZ_DUEL_SEED=11 FZ_KERNEL_SRAND=7 FZ_FOCUS_W=6
for s in ${CH:-1 2 3}; do
  ./run2.sh ch$s /tmp/fz/rich_nb.db --seed $((3100+s)) --players 0-19 --steps 40 --services quest,raid --malformed 0 --chaos \
    --focus negotiation,login,logout,cs_quest_start,cs_start_ok,cs_init_done,cs_move_done,cs_attack_done,cs_deffence_done,cs_get_quest,cs_quest_next_land \
    --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "ch$s: $(tail -1 /tmp/fz/runs/ch$s/progress.txt) | $(tail -1 /tmp/fz/runs/ch$s/dbdiff.txt)"
done
