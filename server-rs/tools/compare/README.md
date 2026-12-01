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

## Game server

`patch_game.py <staged server>` gives the staged `game.rb` the same single
100 ms clock as the Quest patch (and the `MultiDuel` seed). Hook it into the
copied `run.py` next to the Quest patch. The copied `match-channel-fixture.rb`
can take `UL_CH_RULE`, `UL_CH_CPU_TYPE`, `UL_CH_CPU_COND`, `UL_CH_PENALTY` and
`UL_CH_WATCH` from the environment to make channel 1 a ladder channel whose
quick match falls back to a CPU room, for example
`UL_CH_RULE=4 UL_CH_CPU_TYPE=1 UL_CH_CPU_COND="0~0:1" fresh-match.sh`
(CpuRoomData 1). The Game server reads the channel table at start, so the
channel must exist before the stack starts.

`gmatch.sh NAME SEED "p1 match sends" ["p2 match sends"]` runs both players
against Match and Game (`unlight-probe --matching --game --autoplay`); the
client that receives `sc_match_join_ok` sends `cs_match_start` with that room
id. Game packets go to `<impl>-NAME-g1.txt` / `g2.txt`. A ladder CPU match
starts 60 to 120 s after `cs_add_quickmatch_list=1`, so use `W1=150`.
