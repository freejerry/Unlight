#!/bin/bash
# stage.sh PREFIX.json K FROM TO "extra probe args": freeze turns 1..K of PREFIX, play the rest with the smart policy seeds FROM..TO.
cd /tmp/accept/trial
python3 toscript.py $1 /tmp/accept/trial/prefix.json $2 > /dev/null
rm -f t*.json
TICK=2 PX="--duel-script /tmp/accept/trial/prefix.json $5" ./trial.sh 6 $3 $4 3 > /dev/null 2>&1
python3 eval3.py
