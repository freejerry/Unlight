# Rare Game and Raid duel commands, traced on both servers

`unlight-probe --game` now also takes `--duel-script` and `--move-cards` for the Game duel.
`rare.json` (turn 1: move card add, rotate, remove, `cs_move_done`; attack and defence card add and remove) and
`raid.json` (the same, plus `cs_debug_code`, then `cs_chara_change` and the four reward commands on turn 2)
are run with the Rust services' `UL_CMD_TRACE` set, on the seeded Ruby stack of `../fresh-match.sh`:

    UL_CMD_TRACE=/tmp/trace-g.txt PROBE_REWARD=cancel GW=40 W1=12 W2=8 ../gmatch.sh rare2 11 \
      "--send cs_create_room=testroom,0,1,0,0 --duel-script rare.json" "--send cs_room_join={room} --duel-script rare.json"
    UL_CMD_TRACE=/tmp/trace-r.txt SNAP=<vortex snapshot> QSQL="update chara_cards set ap=60, dp=60 where id in (1,21,31);" \
      ../raid/rcmp.sh rr2 5 "raid1|raid|player1|--autoplay --pace 2 --wait 40 --duel-script raid.json --send cs_boss_duel_start=1,2,1"

2026-12-04: Game seeds 7 and 11 and the Raid boss duel give the same replies and tables on both; only the two players'
interleaving differs in the room duel, and in seed 7 the reward dice (the original shares one `Kernel#rand` per
process between both players). Raid has no reward game: its `cs_result_*` and `cs_retry_reward` do nothing on both.
The vortex snapshot is made on Ruby with item 79 (`cs_avatar_use_item`) and goes stale after 3 hours.
