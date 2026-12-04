# Same account logged in twice

`dl.sh NAME "ARGS" CMD1 CMD2` logs cq2 in on one service, logs the same account in again 3 s later on a second
connection, then sends CMD1 on the first and CMD2 on the second, on Ruby (offset 8400) and Rust (8700), and diffs
each connection's replies (keep-alives left out). 2026-12-04, on the restage.sh stage: Lobby, Data, Quest, Raid,
RaidData, RaidRank, RaidChat and Match gave the same replies on both, and all tables stayed equal.

Channel boot and shut down (same day): two more rule-1 channels with max 1 (A order 1 state OK, B order 2), one more
Ruby and one more Rust Match server each (`src/matching.rb -p 204NN -i NN`, `unlight-server --service match -p 207NN`).
Both set B to DOWN within a minute; with cq2 logged in to A both booted B; after cq2 left both shut B down again.
