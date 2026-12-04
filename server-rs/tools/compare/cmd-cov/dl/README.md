# Same account logged in twice

`dl.sh NAME "ARGS" CMD1 CMD2` logs cq2 in on one service, logs the same account in again 3 s later on a second
connection, then sends CMD1 on the first and CMD2 on the second, on Ruby (offset 8400) and Rust (8700), and diffs
each connection's replies (keep-alives left out). 2026-12-04, on the restage.sh stage: Lobby, Data, Quest, Raid,
RaidData, RaidRank, RaidChat and Match gave the same replies on both, and all tables stayed equal.
