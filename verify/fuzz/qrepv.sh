#!/bin/bash
cd /tmp/fz/work
for v in ${VS:-v1 v2 v3 v4}; do echo "== $v"; ./qrep.sh /tmp/fz/runs/qs3/$v.jsonl fz0003 2>&1 | grep -A3 "cs_move_card" | cut -c1-200; done
