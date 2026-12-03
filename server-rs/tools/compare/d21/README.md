# D21: duel commands with missing fields

`both.sh` stages the seeded first quest duel twice (`raw-cmp.sh stage`, Ruby on 19001.., Rust on 19301..) and plays it on both with `script.json` / `scriptB.json`. Lines starting with `~` are sent by `unlight-probe` as short bodies holding only the given values, so the missing fields are Ruby nil.

Result on 33affe0 (seed 7): both scripts give the same replies on both servers, bytes included (96 and 568 compared lines). Both duels stall at the same point after a nil `cs_set_direction` (turn 1 of script A, turn 3 of script B).

Stream A of the regression rewrites `/tmp/claude-0/qd/seed`, so `run.sh` writes it again just before the duel.
