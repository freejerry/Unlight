# Round 44 A: size and growth limits

## Ground rules and method

- **Code read.** Ruby is app/server at 958e7bd. Rust is R = server-rs/crates/unlight-server/src at 958e7bd. I exported both to scratchpad/review/r44/src and deleted the tests/ directories.
- **Blindness rules kept.** I did not read tests, fixtures, tools/compare, tools/legacy, *.md, READMEs or git log. I ignored the parity claims in Rust comments.
- **Library behaviour, run rather than recalled.**
  - Ruby 2.7.8 with Dalli 2.0.5 and Sequel 4.49 from scratchpad/gemhome.
  - A scratch memcached 1.6.24 on port 11298, stopped afterwards.
  - Scripts are in scratchpad/r44a: w1.rb, w2.rb (watch list), c1.rb, c2.rb, c3.rb (comment list).
- **Facts confirmed by running them:**
  - **Compression.** `MEMCACHE_OPTIONS` has no `:compress` option (db_config.rb_orig), so Dalli's 1 MB check (server.rb:293) applies to the raw Marshal bytes.
  - **Server limit.** memcached 1.6 itself refuses a value of about 1,048,500 bytes or more with status 3. Dalli raises "Response error 3: Value too large", and Rust's `cache::set` bails on status 3 as well. So the effective limit for both sides is about 1,048,48x bytes of body, slightly below the 1,048,576 client-side check.
  - **Sequel caching plugin.** `cache_set` is not covered by `:ignore_exceptions`; only `cache_op` (get and delete) is. Rust `model_cache::lookup_str` also lets `cache::set` errors propagate, so the two sides match.
  - **Marshal errors.** Dalli's `MarshalError` is logged and `set` returns false. r33 C #47 showed that every recorded Watch argument is plain data, so this path does not apply to the Watch list.
- **Known items, not re-reported:**
  - R43B-1: the `prf_N_ranking:all` value size.
  - The r17/r43 carry-over note on `watch_duel_command` size. It is quantified below for the first time and becomes finding A44-1.
  - r18 #17/#21/#22: packet length widths, key length and Bignum `to_i`.
  - r33 F5 and r43 D-N4/N5: Bignum arithmetic.

## (A) Sites traced

### 1. memcached value families whose size grows with play

Marshal sizes are Ruby's. JSON sizes are what Rust sends as the value body.

| Key family | Growth driver | Ruby Marshal per element | Rust JSON per element | Crosses about 1 MB at | Verdict |
|---|---|---|---|---|---|
| `watch_duel_command:#{uid}` (watch_duel.rb:106; R db/watch_duel.rs:73) | One entry per recorded handler call. The client can drive this without limit (cs_card_rotate, card add/remove, point updates) | 59 B (card-rotate entry), 60-71 B (others) | 66-74 B (`{"args":[..],"func":".."}`) | Ruby about 17,760 entries; Rust about 15,190 | **DIFF A44-1** |
| `prf_comment_#{prf_id}` (profound_comment.rb:62/85; R db/profound.rs:2028/2064) | `set_comment` appends with no cap while the 10 s entry is kept alive by any post or poll | 86 B (45-byte ASCII comment); 242 B (200 `"`) | 74 B (`[id,a_id,"c","n"]`); about 429 B (200 `"`) | ASCII: Ruby 12,192, Rust 14,170. Quote-, control- or invalid-byte-heavy text reverses the order | **DIFF A44-2** |
| `prf_#{id}_ranking:all` | Vortex members | about 119 B | about 14 B | Ruby about 8,900 | known R43B-1 |
| `prf_..._ranking:all_id`, `all_id_before`, `arrow` | Members, capped by member_limit 9999 | 3-5 B per int | 2-8 B | over 200k (neither side) | same (unreachable) |
| `prf_..._ranking:#{st}_#{en}_str` (client st/en) | Members, about 30 B per row | ≈ | ≈ (rawstr names cost 4x per invalid byte) | about 35k rows (neither side under member_limit) | same (unreachable) |
| `profound_get_treasure_rank_#{id}[_avatar_id]` | Members | about 20 B | 10-15 B (compact arrays) | over 50k (neither side) | same (unreachable) |
| `profound_btl_fin_notice_#{id}` | `param[0] += "_rank-score"` once per rewarded member | about 12 B per member | ≈ | about 80k members | same (unreachable under member_limit) |
| `get_friend_prf:#{av_id}` (avatar.rb:2080) | A friend finds a vortex; 24 h TTL refreshed on every append | about 5 B per id | about 7 B | Ruby about 210k, Rust about 150k appends within 24 h | DIFF in principle; UNREACHABLE (write-only key, r17 N1) |
| `total_*_ranking:*`, `weekly_*` | Capped at 1000 / 100 rows | about 120 KB | smaller | – | same |
| `achi_new_list`, `selectable_items`, `region:`, `shop_type:`, `real_mone_item_sale_list:`, `channel_list_info_`, `oa#{id}` (5 scalars), `quest_log:#{id}` | Operator data or fixed shape | – | – | – | same |
| Sequel caching rows (46 models) | One row each. The only growing text column is `avatar_notices.body` (AvatarApology has no cache plugin) | – | – | – | same: AvatarNotice is reached only through `one_to_one`/`refresh`, never `Model[pk]`, so the body is never cached |
| `playing_prf_hash`, `friend_link_get:` | – | – | – | – | dead (never set) |

### 2. Keys

- Every key that interpolates client data has an ASCII-only template (`watch_duel:`, `"#{uid}}"`, `prf_comment_`, `oa`, `prf_..._st_en_str`).
- In Ruby, interpolating an ASCII-8BIT client string into such a template keeps the result ASCII-8BIT, so Dalli's `key.length > 250` counts bytes.
- Rust `check_key` counts the raw bytes. The two checks agree, as in r18 #21. Nothing new here.

### 3. Packets

- **Send.** The id is packed with `n` and the body with `N`. Each String gets an `N` bytesize prefix. A fixed-size String (size > 0) is written raw with no padding or truncation on either side (command.rb:150-155; wire.rs:188-196).
- **Receive.** Both sides parse each 16 KiB EM chunk without reassembly. Client Strings therefore stay under about 16 KB.
- **Outbound queue.** Rust uses `mpsc::unbounded_channel`; EM has no outbound cap either.
- **Wrapping counts.** `char` counts wrap mod 256 on both sides (`as i8` against `pack('c')`).
- **Result:** no width difference.
- **Growing packets checked:**
  - `sc_update_comment`: the joined comment list, unbounded with A44-2.
  - the AvatarNotice body: profound fin notices pile up.
  - the ranking `_str` strings.
  - the card and inventory lists in avatar info.

  All of them use u32 lengths on both sides.

### 4. SQL

- **Client LIMIT/OFFSET.**
  - Friend list: social.rs:104-109 raises "Limits must be greater than or equal to 1" for a count below 1, as Sequel `limit` does.
  - Quest log page: `page * 10` fits in i64.
  - Result: same.
- **IN lists.** Rust inlines the growing lists as literals, as Sequel does:
  - live_avatar_profound.rs:547 (friend player ids);
  - profound.rs:1087 (friend `NOT IN`, including NULL);
  - ranking_update.rs:402.

  It uses bind placeholders only for fixed or data-sized lists (achievement.rs:2362 `level IN`; column lists). No list is near SQLite's variable limit.
- **Multi-row inserts.**
  - Sequel's `import` (default slice 500 for SQLite) appears in debug_item_ins.rb and in ranking_event_reward.rb, where it comes after `exit`.
  - Rust inserts one row at a time inside one transaction. The resulting rows are the same, and the 501-row grouping is the same.
- **Column lengths.** SQLite does not enforce `String` lengths, and neither side truncates.

### 5. Integer widths

- **DB and service values.** Every DB and service integer in Rust is i64. The only i32 is the exponent parser (achievement.rs:264), and the only u16 values are duel card indices.
- **Packed ints.** Values packed with `N` keep their low 32 bits on both sides.
- **Counters.** Ruby has no `@@counter += 1` growth counter in app/server/src.
- **Result:** nothing new beyond the known Bignum items.

## (B) Findings

### A44-1 - LOW/MEDIUM - CONFIRMED (sizes measured; reachable only with a modified client or extreme input): the Watch command list hits the 1 MB limit about 2,500 commands earlier in Rust

- **Ruby.** watch_duel.rb:103-107 stores the list after every recorded handler:
  ```ruby
  make_set_act_command(method,args)
  CACHE.set("watch_duel_command:#{@key}", @act_command, COMMAND_CACHE_TIME)
  ```
  Each entry is `{:func=>"<caller name>", :args=>[...]}`. Marshal reuses the `:func`/`:args` symbols after the first entry (2 bytes each), and `true` costs 1 byte.
- **Rust.** db/watch_duel.rs:72-74 stores the JSON array:
  ```rust
  cache::set(pool, &format!("watch_duel_command:{}", self.key), &Value::Array(self.act_command.clone()), COMMAND_CACHE_TIME)
  ```
  Each entry is `{"args":[0,3,0,true],"func":"pl_entrant_card_rotate_action_handler"}`. A failure panics inside the engine (duel_ctrl.rs:262-276, game.rs:534-551), which models Ruby's raise inside the handler.
- **Measured** (scratchpad/r44a/w2.rb, real Dalli and memcached, card-rotate entries):
  | Entries | Marshal bytes | JSON bytes | Ruby `set` | Rust |
  |---|---|---|---|---|
  | 15,000 | 885,015 | 1,035,001 | true | ok |
  | 15,200 | 896,815 | 1,048,801 | true | **raises** |
  | 17,700 | 1,044,315 | 1,221,301 | true | raises |
  | 17,800 | 1,050,215 | 1,228,201 | DalliError | raises |
- **Per-entry cost.** JSON is 66-74 B per entry against Marshal's 59-71 B for every recorded shape I sampled (w1.rb), so Rust always crosses first.
- **Trigger.**
  - A watched PvP duel (`watch_mode` on) where one client sends about 15,200-17,700 `cs_card_rotate` commands.
  - Any card id that is not locked will do, and TABLE_HAND needs no phase. `card_rotate` returns `[table,index,id,dir]` and the handler records it (duel_controller.rb:738-742, entrant.rb:532-546).
  - Repeated attack/defence card add/remove also works.
  - There is no rate limit on either side.
- **Result in that window:**
  - Ruby records normally, and both players and watchers continue.
  - Rust raises on every further recorded event. The engine stops at that handler, so the duel stalls for both players.
- **After about 17,760 entries both sides fail the same way.** The 18-turn limit makes this impossible for ordinary play; it needs a scripted client.

### A44-2 - LOW/MEDIUM - CONFIRMED (sizes measured; reachable in normal play with a long-lived busy vortex chat, or with a crafted comment): the raid comment cache grows without limit, and its 1 MB break point differs, in either direction

- **Ruby.** profound_comment.rb:56-63 appends to the cached list with no 100-entry cap. `get_comment` (:68-86) re-sets whatever it read with TTL 10, so any poll or post within 10 s keeps the list alive and growing:
  ```ruby
  clone_list << { :id => ret.id, :a_id => ret.avatar_id, :comment => ret.comment, :a_name => ret.name }
  CACHE.set(cache_key,clone_list,COMMENT_CACHE_TIME)
  ```
- **Rust.** db/profound.rs:1986-1988 and 2027-2028 store compact arrays:
  ```rust
  fn comments_json(l: &[Comment]) -> Value { Value::Array(l.iter().map(|c| json!([c.id, c.a_id, c.comment, c.a_name])).collect()) }
  ```
  In that JSON:
  - each `"` or `\` costs 2 bytes;
  - each control byte costs 6 bytes (`\u0001`);
  - each invalid UTF-8 byte costs 4 bytes, because rawstr maps it to U+10FFxx.
- **Measured** (c1.rb with Dalli and memcached; c3.rb estimates the Rust escaped length):
  | Comment content | Ruby B per entry | Rust B per entry | Ruby fails from | Rust fails from |
  |---|---|---|---|---|
  | 45-byte ASCII, name "Player01" | 86 | 74 | 12,192 entries (set raised at Marshal 1,048,538 through the server limit) | about 14,170 |
  | 18 Japanese chars, 5-char name | 102 | 90 | about 10,280 | about 11,650 |
  | 200 × `"` | 242 | about 429 | about 4,330 | about 2,440 |
  | 1000 × `\x01` (crafted) | 1,043 | about 6,030 | about 1,005 | about 173 |
  | 8000 × `\xFF` (crafted) | 8,043 | about 32,030 | about 130 | about 32 |
- **What happens on failure (same shape on both sides).** In `set_comment`, the INSERT has already run, then `CACHE.set` raises:
  - `cs_set_comment` sends no `sc_update_comment`;
  - the cached list stays at its last stored version, and `get_comment` keeps re-storing it;
  - so no comment posted afterwards is shown to anyone until the entry has been idle for 10 s;
  - after that, `get_comment` rebuilds from the DB (LIMIT 100, last 5 minutes).
- **Scenario.**
  - In an event vortex whose chat is polled continuously, about 12,200 ordinary ASCII comments make Ruby freeze the comment feed, while Rust keeps showing new comments for about 2,000 more.
  - With quote-heavy text, which a normal client can type, the reverse happens: Rust freezes first.
  - A crafted client with control or invalid bytes can freeze Rust's feed after about 32-173 comments, where Ruby needs 130-1,005.
- **Confidence.** Library behaviour and sizes are CONFIRMED. Reachability at the ASCII thresholds needs a very busy or scripted chat, so I rate it LIKELY.

## (C) Gaps

- **Watch thresholds were measured with synthetic entries.** The per-entry cost uses representative argument shapes (card rotate, point update, card add) built by a Ruby harness that copies `set_cache_act_command`'s caller parsing. I did not record a full real duel. A mixed list crosses at different exact counts, but JSON was larger for every shape sampled.
- **Rust's JSON escaping is estimated, not run.** The comment-table Rust sizes for escaped text are computed from serde's documented escaping and from rawstr. I did not build or run the Rust binary.
- **Not measured:**
  - the `global_chat_help_list` value shape (operator or fixed size);
  - `channel_list_info` with a very large channel table (operator data).
- **Out of theme, already known (r2/r31/r43 D):** combine.rs:1257-1345 contains env-gated acceptance-fixture RNG overrides (`UNLIGHT_WEAPON_*`). They are inert unless those variables are set.

## Counts

- Value families traced: 20+, plus the 46 caching models.
- Packet, SQL and int-width sites traced: about 15 groups.
- New findings: 2 (A44-1, A44-2), both LOW/MEDIUM, CONFIRMED by measurement.
- 1 DIFF-in-principle that cannot be reached (`get_friend_prf`).
- Everything else is the same or already known.
