#!/bin/bash
# boolsweep.sh: Boolean columns set to each storage form Sequel may meet (0/1 integers, 't'/'f', 'true'/'false',
# '', 2, '1'/'0' text, 1.0) in the fz rows, then the nullsweep run; profounds on the raid snapshot, filler on all
# event cards with Quest
cd /tmp/fz/work
VALS=${BV:-"0 1 \"'t'\" \"'f'\" \"'true'\" \"'false'\" \"''\" 2 \"'1'\" \"'0'\" 1.0"}
eval "set -- $VALS"
i=0
for v in "$@"; do i=$((i+1))
  FZ_VAL="$v" FZ_VTAG=_v$i FZ_SNAP=/tmp/fz/raid_shared.db FZ_PLO=25 FZ_PHI=34 FZ_FZ=23-32 FZ_SVCS=raid-data,raid-chat,raid-rank,lobby,data FZ_TAG=bl FZ_COLS="found defeat" ./nullsweep.sh profound_inventories
  FZ_VAL="$v" FZ_VTAG=_v$i FZ_SNAP=/tmp/fz/raid_shared.db FZ_PLO=25 FZ_PHI=34 FZ_FZ=23-32 FZ_SVCS=raid-data,raid-chat,raid-rank,lobby,data FZ_TAG=bl FZ_COLS="set_defeat_reward" ./nullsweep.sh profounds
  FZ_VAL="$v" FZ_VTAG=_v$i FZ_SVCS=quest FZ_FZ=0-9 FZ_TAG=bl FZ_COLS=filler ./nullsweep.sh event_cards
done
