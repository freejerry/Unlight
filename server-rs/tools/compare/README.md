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

## Raid servers

Add the four raid services to the copied `run.py` (`MATCH_SERVICES`:
`("raid", "raid", 12050, 3, 3)`, `("raid-rank", "raid_rank", 12070, 3, 3)`,
`("raid-chat", "raid_chat", 12090, 3, 3)`, `("raid-data", "raid_data", 12100, 3, 3)`);
`patch_game.py` also gives `raid.rb` the single 100 ms clock.

`raid/rcmp.sh NAME SEED "tag|proto|user|probe args" ...` restores the snapshot
on both sides, starts the Rust services and runs each step against Ruby and
Rust at the same time (`proto`: `lobby`, `data`, `raid`, `raid_data`,
`raid_rank`, `raid_chat`; a tag ending in `&` keeps running next to the
following steps). A `"x|sql|DELAY|statements"` step runs SQL on both databases
after DELAY seconds, which is how another player's damage, a defeat by
another player or the vortex closing is injected into a running boss duel
(`raid/mid_duel_sql.sh`). It prints the packet diff per step and compares
the vortex tables.

Make the vortex once with the item (`insert into item_inventories` item 79,
then `cs_avatar_use_item=1` on the Lobby) and snapshot the Ruby database
(`SNAP=`): the item's random choices differ per run. Starter decks never hurt
the boss, so the scripts raise the starter cards' `ap`/`dp` and lower the
boss's `hp` through `QSQL`; `unlight-probe --attack-only` keeps the hand for
the attack. `PROBE_STAMP=1` prints arrival times, to compare pacing.

Two boss duels at once cannot be compared packet by packet: the original
shares one `Kernel#rand` between every duel of the process.

## Raw bytes

With `PROBE_RAW=1` every reply `unlight-probe` prints (Data, Lobby, Quest, Match, Game, Watch and the raid
protocols) is followed by `# raw <length> <hash>` of its wire body (decrypted, still deflated).
`raw-diff.py RUBY.txt RUST.txt ...` pairs the replies of two outputs and reports any reply whose decoded
values are equal but whose bytes are not. 2026-12-03, none found: mmatch/gmatch room and player-vs-player
duel (seed 11, 2428 Game replies, 2393 identical; the rest are keys, room ids and racing messages of the two
players), wmatch quick CPU match with a watcher (Game 483 of 484, Watch 336 of 337; the other is
`login_cert`), raid m1 (Raid, RaidData, RaidRank, RaidChat: 397 of 407, the rest `login_cert`).
`chatcmp.sh` (probe `--proto chat` / `global_chat`): a listener and a speaker on Chat (channel, audience and
plain messages) and a vortex help broadcast on GlobalChat (raid snapshot), all byte-identical.
`authcmp.sh`: Auth with the same secrets on both sides. Start the Ruby stack with `UL_SRP_RAND=<40 hex>`
(`patch_game.py` makes the staged `srp.rb` return it from `rand_hex`), Rust reads `UNLIGHT_SRP_RAND`
(comparison runs only) and the probe `PROBE_SRP_A`. Login of two players, wrong password, unknown user and
a second login gave the same bytes. See also `regression/raw-cmp.sh`.

## Model cache (memcached)

- `cache_story_compare.sh`: Data `cs_request_story_info` five times on both
  sides; edits the story row in the DB after the first (both still serve the
  cached row), kills each side's memcached after the second (no reply, Dalli
  `No server available`), restarts it after the fourth (the new row). Start
  the Ruby stack, kill its run.py supervisor, snapshot to `/tmp/snapshot-c.db`.
- `quest_cache_down_compare.sh SEED`: `quest_duel_compare.sh` that kills both
  memcached servers when `MARK` (default `sc_duel_start_turn_phase`) shows up;
  both servers raise at the same model lookup and send the same packets.
  Never put a literal `memcached ... -p PORT` in the calling shell's command
  line: the kill pattern would match it.

## Lobby notices

`notice_clear_compare.sh BODY "send" ...` (after `regression/raw-cmp.sh stage`): writes the same
`avatar_notices` body for avatar 2 on both staged databases, runs the Lobby sends on Ruby and Rust and
diffs the replies, the remaining body and the sale columns. 2026-12-04, all equal: `cs_notice_clear`
of 1 to 9 rows over vortex (15), selectable (26), sale start (13, also with no parameters), invite
success (8, sends `sc_update_achievement_info`), quest present (6) and other types, and an empty body.
