#!/bin/bash
# negoduel2.sh: negoduel.sh with FZ_NEGO_KEEP_RNG=1 (the negotiation rand(10000) of Ruby shares the seeded duel RNG)
export FZ_NEGO_KEEP_RNG=1
# negoduel.sh: CPU quest duels and raid boss duels where a negotiation, a bad-sign login or a logout arrives on the
# duel connection mid-duel (duelfuzz FZ_DROP=nego|login|logout), main stacks
cd /tmp/fz/work
for m in nego login logout; do
  FZ_DROP_MAX=30 ./questdrop.sh nq2_$m /tmp/fz/duel.db 0-9 60 41 quest $m | tail -2
  FZ_DROP_MAX=30 ./questdrop.sh nr2_$m /tmp/fz/raid.db 20-27 60 41 raid $m | tail -2
done
