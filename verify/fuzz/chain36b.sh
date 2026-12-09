#!/bin/bash
# chain36b.sh: alt stacks after the net.rs turn changes: split frames, re-login races, PvP close variants
cd /tmp/fz/work
echo "== split"; ./splitfz.sh
echo "== race"; ./racelogin.sh fz0024 20 2>&1 | tail -4
echo "== closevar"; ./closevar.sh
