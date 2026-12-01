# Ruby vs Rust comparison helpers

Scratch scripts used to compare the Rust servers with the original Ruby ones.
Paths point at the ephemeral locations used in a session; edit them before use.

- `ruby_quest_patch.py <server dir>`: patches a *staged copy* of the Ruby Quest
  server so it runs one 100 ms clock (duel update every 3 ticks, AI every 10,
  counted from duel start, like the Rust server) and seeds `Kernel.srand` from
  `/tmp/claude-0/qd/seed` at `MultiDuel#initialize`. Hook it into a copy of
  `tools/legacy-server/run.py` (frontend branch) right before `db_config.rb` is written.
- `quest_duel_compare.sh SEED`: restores the same DB snapshot into the Ruby stack
  and a Rust Auth+Quest pair (`UNLIGHT_DUEL_SEED=SEED`), plays one quest duel on
  both with `unlight-probe --autoplay`, diffs all packets and key tables.
  `QSQL="..."` applies extra SQL to both DBs (for example a bonus-game treasure).
- `cpu_deck_compare.sh "<SQL>"`: runs `CharaCardDeck.initialize_CPU_deck` in-process
  (`cpu_deck_init.rb`, in a staged server copy) and the Rust Quest startup on the
  same mutated DB, then diffs the deck tables.

## Match server

`fresh-match.sh` starts the Ruby stack with `--match-channel` and registers a
second playtest account (`player2`) before snapshotting the database to
`/tmp/snapshot-m.db`. `mmatch.sh NAME "p1 sends" "p2 sends" [p2 delay]` then
runs two `unlight-probe --matching` clients against Ruby (13016) and Rust
(14016) on copies of that snapshot and diffs the packets (room ids and
keep-alives are normalised) and the `match_logs` rows. `{room}` in a send is
the last room id the client saw. `CH=n` uses channel `n+1` (port 13016+n),
for extra channel rows inserted into both the live Ruby DB and the snapshot
(a radder channel needs its own Ruby `matching.rb -p 13017`). Interleavings
of the two clients are timing dependent; compare the logic, not the order of
messages that race.
