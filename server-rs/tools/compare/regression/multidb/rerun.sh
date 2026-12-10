#!/bin/bash
# rerun.sh KIND PATTERN...: run the reg-[ABC].sh lines matching each grep -E PATTERN one at a time on backend KIND
cd /tmp/accept; . ./acc-env.sh; K=$1; shift
case $K in
  postgres) export ACC_DB=postgres ACC_DB_BASE=${DB4_PG:?};;
  mysql) export ACC_DB=mysql ACC_DB_BASE=${DB4_MY:?};;
  supabase) export ACC_DB=supabase ACC_DB_BASE=${DB4_SB:?} ACC_DB_ADMIN_BASE=${DB4_PG:?};;
  *) export ACC_DB=sqlite;;
esac
for f in sop-battle-bt.log sop-lobby-lb.log sop-lobby-lc.log sop-gen-lib.log sop-gen-wp.log sop-batch2-hm.log; do echo "==== REG rerun $K" >> $f; done
for p in "$@"; do
  line=$(grep -hE "$p" reg-A.sh reg-B.sh reg-C.sh | head -n 1 | sed -E 's#>> /tmp/accept/reg-[ABC].out 2>&1; echo "[^"]*" >> /tmp/accept/reg-[ABC].out##')
  [ -z "$line" ] && { echo "no line for $p"; continue; }
  bash -c "cd /tmp/accept; $line" > /dev/null 2>&1
done
./fails.sh | grep -v "^A "
