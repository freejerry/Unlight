#!/bin/bash
# qrepn.sh N VARIANT: replay the variant N times; print the replies to the last command for ruby3 (R) and rust2 (S)
cd /tmp/fz/work
for i in $(seq 1 $1); do
  ./qrep.sh /tmp/fz/runs/qs3/$2.jsonl fz0003 > /tmp/fz/qrepn.out 2>&1
  echo "run $i R: $(awk '/cs_move_card_add \[50, 1, False\]/{f=1;next} f&&/^      R/{print}' /tmp/fz/qrepn.out | tr -d '\n' | cut -c1-200)"
  echo "run $i S: $(awk '/cs_move_card_add \[50, 1, False\]/{f=1;next} f&&/^      S/{print}' /tmp/fz/qrepn.out | tr -d '\n' | cut -c1-200)"
done
