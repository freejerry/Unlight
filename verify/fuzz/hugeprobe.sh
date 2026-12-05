#!/bin/bash
cd /tmp/fz/work
for s in ruby rust; do ./stack.sh down $s; ./stack.sh up $s /tmp/fz/huge.db >/dev/null; done; sleep 2
echo ruby; python3 hugeprobe.py 13000 fz0010 data; echo rust; python3 hugeprobe.py 14000 fz0010 data
for s in ruby rust; do ./stack.sh down $s; done
