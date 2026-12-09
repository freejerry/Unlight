# r54 / B — Shared memcached: Ruby (Dalli 2.0.5 / Sequel 4.49) vs Rust 1c234f5 (R52C-4 recheck)

Baseline: Ruby 2.7.8 with production gems (Dalli 2.0.5, Sequel 4.49, `caching` plugin).
Rust: `git archive 1c234f5`, built in a private copy (scratchpad/r54bm; see Harness notes).
memcached: 11284, shared by both sides. Ports used: 22801-22830.

## Verdict

**R52C-4: FIXED** for interoperability.

- Rust now writes Dalli-compatible Marshal values with flag 1 and the Ruby TTLs.
- Ruby reads every Rust-written entry as an equal object.
- Rust reads every Ruby-written entry without error and without overwriting it.
- Mixed deployments (Ruby then Rust, and Rust then Ruby, on the same memcached) behave like all-Ruby runs.
- Some byte, size and edge-case differences remain (listed below). All are LOW. None breaks cross-reading in any reachable flow.

## Coverage table

| Area | Item | Method | Result |
|---|---|---|---|
| Sequel model cache | 46 models, 1134 keys: base rows plus synthetic edge rows (ids 900001-900013 in every cached table: nulls, negatives, values beyond ±2^30, floats, booleans, UTF-8 and empty strings) | Byte dump of each side's writes, flags, TTL (`lru_crawler metadump`) | 1134/1134 identical: Marshal bytes, flag 1, TTL 3600 (1200 for CharaCardStory and TotalCharaVoteRanking) |
| | Ruby reads Rust-written entries | `Dalli#get` + `==` against DB object | ok 1134, bad 0 |
| | Rust reads Ruby-written entries | harness `read` through `model_cache::lookup_str` | ok 1134, no overwrite (CAS unchanged) |
| | Undecodable flag-1 value | setraw | Same on both sides: models with ignore_exceptions miss and are overwritten; MatchLog raises DalliError |
| | Flag-0 raw value (non-Dalli writer) | setraw | DIFF, see F7 |
| Key families (r43 B list, 38) | cpu_player, watch_duel, quest_log, profound_btl_fin_notice, profound_get_treasure_rank(+_avatar_id), prf_log_chara_ranking, weapon/event restriction, passive_id, color_num, combine_case:cond (788 cases), channel_list_info, help string, sale list, ranking Total/weekly, OtherAvatar, achi_new_list, event point counters, raid ranking all/all_id/arrow, prf comments | Per-family harness (`fam`) plus real server flows; cross-modify (famx) and cross-read (famy) | Byte-identical, with equal cross-reads |
| | prf_owner | fam | Same structure; 688/687 bytes (nanosecond timing only) |
| | prf_level_N_treasure_list | fam | Equal on load; bytes differ (F2) |
| | watch_duel_command | fam plus duel flow | Equal on load; bytes and encodings differ (F3, plus N47-1) |
| | prf_N_buffs | fam | Equal apart from Time precision (F4) |
| | achi_check_inv | achinv | Different object shape, same `.progress` (F5) |
| | percent_cash | lobby flow | Key names differ (F1) |
| | selectable_items, region, quickmatch, penalty, zero_turn, serial counts, get_friend_prf, MatchLog uid | code review only | Plain Integer/true/String values via `json_to_r`. Same Marshal as Ruby for those value types. Not run. |
| Server flows | lobby, data, raid-data, raid-rank, raid-chat, global-chat (2 passes) | Pure Ruby vs pure Rust; memcached snapshots compared | All keys byte-, flag- and TTL-identical, apart from RNG and F1 |
| Mixed deployments | x1: Ruby pass A, then Rust pass B. x2: the reverse. | Reply and memcached diff against pure runs | No cross-read errors. Replies equal apart from RNG (login bonus card), login cert, keep_alive timer frame, and the 60 s TTL expiry of the raid-rank arrow |
| 1 MB limit (r47/r48) | raid-rank `prf_1_ranking:all` with 8000 / 9500 extra profound_inventories | Both servers on the same DB | 8000: both store a 949,267-byte entry and give identical replies. 9500: both refuse to store and give an empty reply. Rust logs "Value too large ... size: 1127767". Size accounting matches at this boundary. |

## Findings

### F1 — percent_cash key name differs (LOW, confidence high)
- Ruby: `app/server/src/model/rare_card_lot.rb:51`
  `PERCENT_CASH = "percent_cash_#{File.dirname(__FILE__).gsub!("/","_")}"`. This is the absolute model directory with `/` replaced by `_`.
- Rust: `server-rs/crates/unlight-server/src/db/ranking.rs:276`
  `cache::set_r(pool, "percent_cash_src_model", &lot_percent(pool).await?, 0, None)`.
- Scenario: in a mixed deployment Ruby never sees Rust's entry, and the reverse. Each side rebuilds its own table on a miss.
- Effect: the value bytes are equal. Only memory use and the extra recompute differ. Two Ruby hosts with different install paths would diverge the same way.

### F2 — prf_level_N_treasure_list loses object sharing (LOW, size only, high)
- Ruby shares Hash objects inside the list, so Marshal writes them as `@` links: 323 bytes.
- Rust (db/profound.rs, treasure list built via `json_to_r`) writes each Hash in full: 835 bytes.
- Loaded values are `==` equal on both sides.

### F3 — watch_duel_command string encodings and sharing (LOW, high)
- Ruby (duel_controller.rb:1636 `set_cache_act_command(*args)`):
  - `[..].join(",")` strings are US-ASCII;
  - packet strings are ASCII-8BIT;
  - repeated objects are linked.
- Rust (watch_duel.rs `conv`) writes every string as UTF-8. Only DUEL_NAME_PL and DUEL_NAME_FOE are shared via `RVal::Shared`.
- Result: equal size for US-ASCII strings, larger for binary strings. Rust's entry is never smaller than Ruby's, so it reaches 1 MB earlier in very long duels.
- **N47-1 persists:**
  - Rust: `duel_ctrl.rs:114-115` `fn i(v: i64) -> Value { Value::Int(v as u32) }`.
  - Negative move arguments become 4294967295, which Marshal writes as a Bignum. Ruby stores them as negative Fixnums.
  - A Ruby watcher reading a Rust-written command therefore sees 4294967295 instead of -1.

### F4 — prf_N_buffs `:limit` precision (LOW, high)
- Ruby: profound.rb ~260-320, `limit: Time.now.utc+turn*60`. This is a Time with nanoseconds: 155 bytes with nano_num, nano_den and submicro.
- Rust: `BossBuff.limit` is `Option<i64>` in microseconds (db/profound.rs:374). Its Time is 99 bytes.
- When Rust rewrites a Ruby-written buff list, the times are truncated to µs. No reader compares sub-µs values.

### F5 — achi_check_inv object shape (LOW, high)
- Ruby (avatar.rb ~4040-4270, achievement_inventory.rb `many_to_one :achievement`):
  - the cached inventory carries `@associations {:achievement=>Achievement}`;
  - ivar order differs from Rust's;
  - `updated_at` is the in-memory Time with nanoseconds.
  - Sizes: 1001 bytes, or 536 without associations.
- Rust (db/model_cache.rs `loaded_saved`): 496 bytes, with no associations and DB µs timestamps.
- Readers only use `.progress`. Each side loads the other's object correctly (progress 5 in the test).

### F6 — rmarshal loader cannot read `IC:` String-subclass values (LOW, unreachable, high)
- Rust `db/rmarshal.rs:698-701`:
  ```
  b'C' => { let class = self.symbol()?; RVal::UClass(class, Box::new(self.value()?)) }
  ```
  An `I` prefix before `C` is not carried into the inner value, so the ivars are not consumed. The stream desyncs ("dump format error(0x6)" in the test).
- Other loader gaps:
  - An "encoding" ivar loads as `Enc::Other`, so the encoding name is lost.
  - Shared objects are flattened on load.
  - The Time `offset` ivar is ignored.
- No Unlight cache value contains these forms, so this is unreachable today.

### F7 — Non-Marshal hit handling differs (LOW, environment, high)
- Rust `db/model_cache.rs:390-399` `lookup_str`: if the hit is not a model object (`row_of` is None), Rust falls through to the DB and overwrites the entry.
- Ruby Sequel caching returns whatever `cache_get` gave. For a flag-0 String, `Model[pk]` then fails with NoMethodError, as described in R52C-4.
- For non-model keys, Rust `cache::get_r` maps flag 0 to a binary Str, which is then converted to a JSON string.
- Reachable only with a pre-1c234f5 Rust process or another non-Dalli writer in a rolling upgrade. The boot-time `flush_all` mitigates it.
- In that case Rust is more tolerant than Ruby.

## Harness notes
- The shared directory scratchpad/r54b was overwritten by another agent at 03:00:35. server-rs there was replaced with a different commit (net.rs and scripts.rs differ), and build.log was overwritten.
- All work was moved to a private copy, scratchpad/r54bm. 1c234f5 was re-extracted and checked with `diff -rq` against a fresh archive (identical), then rebuilt.
- All model and flow tests were rerun on the verified build, with the same results as above.
- The `unlight-server` binary is pristine 1c234f5. The harness crate (`h/`) adds a harness-only `h_condition` helper to a scratch copy of combine.rs; this was not compiled into the server.
- Ruby boot runs `CACHE.flush_all`. The read and dump harnesses stub it out (NOFLUSH).
- Synthetic `feats` rows were sanitised so that Ruby boots.
- All my processes (ports 22801-22830 and memcached 11284) are stopped. The processes still running on 227xx belong to the other reviewer and were left alone.

## Stats
- Model keys compared: 1134 (46 models). Byte-identical: 1134. Cross-read failures: 0 Ruby→Rust and 0 Rust→Ruby.
- Key families: 38. Byte-identical and run: 24. Equal on load with different bytes: 5 (prf_owner, treasure_list, watch_duel_command, buffs, achi_check_inv). Key name differs: 1 (percent_cash). Code review only: 8.
- Server flows: 6 services × (2 pure + 2 mixed) runs. Unexplained reply differences: 0.
- Findings: 7, all LOW (F1-F5 byte/size/shape, F6 unreachable loader gap, F7 environment-only). N47-1 (negative Int to u32) persists.
