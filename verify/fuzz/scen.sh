#!/bin/bash
# scen.sh: lobby-character scenario fuzz on the alt stacks (scen1..3 snapshots, lobby with the scenario commands weighted)
cd /tmp/fz/work
for s in ${SC:-1 2 3}; do
  sqlite3 /tmp/fz/scen$s.db "update players set login_at=strftime('%Y-%m-%d %H:%M:%f','now') where name like 'fz%'"
  FZ_FOCUS_W=25 ./run2.sh sc$s /tmp/fz/scen$s.db --seed $((900+s)) --players 0-49 --steps 30 --services lobby --malformed 0.05 \
    --focus cs_lobby_chara_dialogue_start,cs_lobby_chara_dialogue_update,cs_lobby_chara_select_panel --exclude cs_draw_lot,cs_clamps_click
done
