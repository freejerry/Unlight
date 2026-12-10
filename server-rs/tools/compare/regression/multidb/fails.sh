#!/bin/bash
# fails.sh: progress and failing cases of the latest "==== REG" block of every stream log
cd /tmp/accept
for k in A B C D; do printf "%s %s  " $k "$(tail -n1 reg-$k.out)"; done; echo
for f in sop-battle-bt.log sop-lobby-lb.log sop-lobby-lc.log sop-gen-lib.log sop-gen-wp.log sop-batch2-hm.log; do
  awk '/==== REG/{buf=""} {buf=buf"\n"$0} END{print buf}' $f | grep "^### " | grep -v " exit 0" | cut -c1-170 | sed "s#^#$f: #"
done
grep -v " exit 0" reg-D.res 2>/dev/null | cut -c1-170 | sed 's#^#D: #'
