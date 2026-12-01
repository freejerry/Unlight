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
