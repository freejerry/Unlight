# 渦（Raid）獎勵分配差分

在 cmd-cov 場景（`../cmd-cov/stage.sh`，cr 原版 Ruby、cx Rust，13 個服務）執行：

`python3 raidrw.py SEED N`

- 兩邊資料庫放入假玩家與角色 500–559。
- 每案建一個已結束的渦（profound `900+SEED*100+case`，data 1001、6 或 14，隨機 set_defeat_reward、發現者與擊破者），再給 cq（角色 2）與 0–55 個假角色放 profound_inventories（隨機狀態：解決、失敗、放棄、進行中；隨機分數、傷害；cq 的 reward_state 0 或 1）。
- 以 RaidData 協定送 `cs_request_notice`、`cs_check_profound_reward`、`cs_request_notice`，比對回覆（排名、參加／排名／擊破／發現獎勵的通知字串）與全部資料表。
- 時間欄位用固定時刻寫入兩邊，避免兩次寫入相差一秒造成假差異。

2026-12-04 種子 1（2 案）、3（40 案）：全部一致。

## Concurrent boss duels (clock stage)

`concboss.sh TAG [DATA_ID] [HP_DONE]` on the clock stage (`clock/stage.sh`): cq and cq2 fight the same boss at once
(profound 990), through `clock/conc.sh`. `BSEND=` runs cq alone; `QSQL` adds SQL first (e.g. `update chara_cards set
ap=60, dp=60 where id in (1,21,31)` to reach the kill; undo it afterwards); `TURN`, `WAIT`, `PTO` (probe timeout),
`DELAY_B`, `REALCLK=1`. It flushes both memcached (Ruby's port is MEMCACHE_CONFIG in cr db_config.rb: a stale Ruby
CharaCard cache looks like a backend difference).

Found: the original's duels draw from the one process `Kernel#rand`, shared with every other duel and every other
draw; Rust gave each duel its own generator. Now `rule::rng::duel_rng` shares the process generator (a seed from
UNLIGHT_DUEL_SEED still gives a duel its own). 2026-12-05: cq alone (with and without the kill) identical; two
players to the kill identical when both sides' 1 s AI timer phase puts cq2's turns on the same tick offset
(DELAY_B=0.9 run). Otherwise the numbers differ only because the AI tick phase differs between the two servers.

`dropboss.sh TAG [EXIT_TURN]` (`GAP=0` reconnects at once): cq drops the Raid connection at the move phase of
EXIT_TURN, logs in again (RaidData notices, boss HP, inventory), fights again, gives up. 2026-12-05: turns 2, 3
(GAP=0) and 4, every step identical.

`concraid.sh` (`STATE=1|2`, `T=` tag prefix): cq and cq2 at once on RaidData (notices, rewards, give up), RaidChat
and RaidRank for one profound. 2026-12-05: every reply identical in both states, tables identical; with both
starting together (`rdrew0`, DELAY_B=0) the reward rows are the same set, only the id order differs by which login
finished first.

Boss buffs: `bufseed.sh CLK "id:value:turn:limit_offset ..."` writes profound 990's buffs into both caches (Ruby
Marshal hash with Time limits, Rust JSON in microseconds), `bufseed.sh 0 "" read` prints both. Use it as
`AFTER='./bufseed.sh ...' ./concboss.sh` (AFTER runs after the cache flush). 2026-12-05: applied at duel start,
expired ones removed, non-limit ids 18/21/26 kept with a negative limit_time (sent as u32), `exact now == limit`
kept, fractional limits truncated (59.5 → 59), and the cure-event reset to {}: identical (41 and 280 replies).
A pinned clock stalls the boss duel after init on both servers (the duel timers read the clock); use REALCLK=1.
