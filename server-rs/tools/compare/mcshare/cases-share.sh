#!/bin/bash
# cases-share.sh MODE: every case of ../cmd-cov/cases.sh through share.sh MODE (bytes, ruby-first or rust-first),
# with the Ruby lot draws of L2 copied to the Rust database afterwards (syncall.sh: every table but channels).
H=$(cd $(dirname $0) && pwd); C=$H/../cmd-cov; MODE=$1
cd /tmp/accept/cov
grep -v '^#' $C/cases.sh | sed -e "s#\./run\.sh \([A-Za-z0-9-]*\)#bash $H/share.sh $MODE \1$MODE#" -e '/^cd /d' |
  sed '/ L2[a-z-]* 2 /a bash '"$H"'/syncall.sh' > /tmp/claude-cases-$MODE.sh
bash /tmp/claude-cases-$MODE.sh
