# Command coverage: every Ruby receive command on Ruby and Rust

`UL_CMD_TRACE=<file>` makes the Rust services append `service command body_len` for every received command
(no effect on the wire). `cov.py TRACE...` lists, per service, the active receive commands of
`app/server/src/protocol/command/*command.rb` that no traced run sent.

`stage.sh` stages the original Ruby with all 13 services (`cr`, offset 8400) and starts Rust on a copy of its database
(`cx`, offset 8700, traced to `probe-trace.txt`). `fixture.sql` (applied to both) adds a second account `cq2`,
gems, one of each of the first 60 items, binder cards and parts. `run.sh TAG PORT FLAGS --send ...` sends the same
commands to both, compares the replies by value and raw bytes (`cmp.py`) and both databases table by table
(`dbcmp.py`, time and session-key columns left out). `cases.sh` holds the scripted cases. `questops.py` drives the
new client (frontend 2b7de0d) through the Quest pending-row delete, drop, present and abort on both.

unlight-probe options added for this: `--auth-pre`/`--auth-only` (Auth commands before login, e.g. `register`),
`--auth-send` (Auth commands after the cert) and `--proto watch|game`.

Result 2026-12-03 (backend after afcf585): all scripted cases give the same replies and the same tables on both,
apart from random values (drawn lots, room ids, SRP keys) and the timer's extra keep-alives. The new client's Quest
flows send the same commands and get the same replies on both; the tables after them are equal.

## Original Flash on both, in lockstep

`flash/restage.sh` restages cr/cx with the fixture, accounts cq2 and cq3, serial fixtures and the Rust channel's
own ports (Match, Chat, Watch and Duel: with the Ruby duel port the Flash match lobby never leaves "Now Loading").
`flash/flreplay.py PORT DIR [INIT]` keeps one Ruffle session of the original client (gateway 4492 for Rust, 4482 for
Ruby) and runs commands appended to `DIR/cmd.txt`; `flash/both.sh cq|cq2|cq3 CMD...` runs the same clicks on both;
`flash/fltrace.sh` lists what the Rust services received since the session started. `flash/covtable.py SP` sorts
every command by the strongest trace (new client, Flash, script; `SP` holds `script-tr.txt` and `flash-tr.txt`, the
Rust trace lines of the probe runs and of the Flash sessions) and `flash/covmd.py ROWS` turns its rows into
`COVERAGE.md`, with the Flash source note for each command that the Flash pass did not reach.
Watch needs a channel with `watch_mode=1` before the Ruby Match server caches it: run `flash/watchmode-loop.sh`
next to `restage.sh`. A probe guest needs a deck (copy cq2's `card_inventories` to cq3's Deck 1). Start at most two or three browsers at once:
on a loaded container the login text can be typed before the SWF is ready and the session stays on the title.

Raid boss defeat through Flash (2026-12-04): after `cs_avatar_use_item` of item 79 on Ruby, copy the vortex tables to the
Rust copy, insert a `profound_logs` row of 498 damage (boss left at 2 HP) on both, and raise `chara_cards.ap/dp`. The
Ruby servers keep `CharaCard[id]` in memcache (`plugin :caching`), so delete `<namespace>:Unlight::CharaCard:<id>` there
after a direct SQL change. The type-18 result ranking notice sends `cs_get_profound_result_ranking` only when it arrives
while RaidRank is connected: write it into `avatar_notices` (and delete the cached `Unlight::AvatarNotice:<id>`) while
a fresh session waits in the lobby, then enter Raid.
Sale end: set `avatars.sale_type/sale_limit_at` a few minutes ahead on both and leave Flash in the lobby; the client
sends `cs_request_sale_limit_info` 1.5 s after the end. Watch cancel: restage with `watch_mode=1` on both (Ruby via
`watchmode-loop.sh`), let probe cq2 create a room and probe cq3 join it on Match only (no Game, so the duel never
starts), then watch it from Flash: the "Waiting..." panel stays and its Cancel sends `cs_watch_cancel`.
