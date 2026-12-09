#!/bin/bash
# timesweep.sh [raid]: every datetime column of the fz rows (players, avatars incl. created_at/updated_at, their item,
# part, achievement, quest and notice inventories; with "raid" also the profounds) set to one odd stored form at a
# time (date only, slashes, US order, month names, ISO T/Z, offsets, impossible dates, compact, garbage, empty,
# integer and float epochs, far future/past, Japanese era, time only), then a three-way run
cd /tmp/fz/work
if [ "${1:-}" = raid ]; then SNAP=/tmp/fz/raid_shared.db PLO=25 PHI=34 FZ=23-32 SV=raid-data,raid-chat,raid-rank,lobby,data TAG=tmr
else SNAP=/tmp/fz/seed4_nb.db PLO=2 PHI=21 FZ=0-19 SV=lobby,data,quest,raid-data TAG=tm; fi
VALS=("'2026-12-01'" "'2026/12/01 10:00:00'" "'12/01/2026'" "'Dec 1 2026 10:00'" "'2026-12-01T10:00:00Z'" "'2026-12-01 10:00:00 +0900'" "'2026-02-30 10:00:00'" "'2026-12-01 25:61:00'" "'20261201'" "'abc'" "''" "1764583200" "1764583200.5" "'2099-01-01 00:00:00'" "'1970-01-01 00:00:00'" "'H30.1.1'" "'10:00'" "'4826552-08-09 12:00:00'" "99999999999999" "'0000-01-01 00:00:00'" "1e20" "'-0001-01-01 00:00:00'" "2461000.5")
A="(select id from avatars where player_id between $PLO and $PHI)"
i=0
for v in "${VALS[@]}"; do i=$((i+1)); [ -n "${TS_ONLY:-}" ] && [[ " $TS_ONLY " != *" $i "* ]] && continue
  snap=/tmp/fz/time_$TAG$i.db; cp $SNAP $snap
  sqlite3 $snap "
    update players set login_at=$v, logout_at=$v, created_at=$v, updated_at=$v where id between $PLO and $PHI;
    update avatars set sale_limit_at=$v, last_recovery_at=$v, created_at=$v, updated_at=$v where player_id between $PLO and $PHI;
    update item_inventories set use_at=$v, created_at=$v where avatar_id in $A;
    update part_inventories set end_at=$v, created_at=$v where avatar_id in $A;
    update achievement_inventories set end_at=$v where avatar_id in $A;
    update avatar_quest_inventories set find_at=$v where avatar_id in $A;
    update avatar_notices set send_at=$v where avatar_id in $A;
    $( [ "${1:-}" = raid ] && echo "update profounds set close_at=$v, finish_at=$v, created_at=$v where id in (select profound_id from profound_inventories where avatar_id in $A);" )"
  ./chanrun.sh ${TAG}$i "" $snap --seed 851 --players $FZ --steps 25 --services $SV --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  r=/tmp/fz/runs/${TAG}$i
  echo "$i $v: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
  rm -f $snap
done
