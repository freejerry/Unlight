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
