#!/bin/bash
# termall.sh [STACKS]: SIGTERM every server of the given stacks at once (default ruby rust ruby2), wait 4 s and list
# the server processes still alive per stack (to $TERM_OUT if set)
cd /tmp/fz/work
st=${*:-ruby rust ruby2}
for s in $st; do ./stack.sh down $s & done; wait; sleep 4
for s in $st; do
  case $s in ruby) p="ruby .*/tmp/fz/ruby/server/src";; ruby2) p="ruby .*/tmp/fz/ruby2/server/src";; rust) p="unlight-server --service [a-z-]* --db /tmp/fz/rustdb/";; esac
  echo "$s alive: $(pgrep -fa "$p" | grep -o -- '--service [a-z-]*\|src/[a-z_]*\.rb' | sort | paste -sd' ')"
done | tee ${TERM_OUT:-/dev/null}
