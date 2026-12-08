# Round 24: recheck at rust-backend 8cbb0c5 (`rb`), and review of the diff 3d7b7bf..rb

Tree: `rb` = 8cbb0c5 (= HEAD). Ruby: app/server/src (+ script/). Read only; nothing in the repo was modified. BRIEF blindness rules kept: no git log, tests, fixtures or md files; Rust comments claiming parity were ignored. One test function in the diff (num.rs `float_to_i_huge_keeps_low_bits`) is inline in product code. It was read only as the hunk under review, and its expected values were re-derived independently with Ruby 2.7.8.

Diff `3d7b7bf..rb -- server-rs/crates`: 7 files, 10 hunks (+98/-20): frame.rs, db/avatar.rs, db/duel_load.rs, main.rs, net.rs, rule/num.rs, session.rs. quest.rs, watch.rs, game.rs, matching.rs, duel_ctrl.rs and bin/unlight-admin.rs are NOT in the diff. The net.rs hunks touch only `ConnCtx::session_key_empty` and the start of `dispatch`. `lock_reactor` (net.rs:560), `exit_logouts` (:662), `reactor()` (:546) and the ErrorMAX branch (:745-753) are unchanged.

Scratch harnesses (outside the repo): `r24/feat/harness.rb` (loads feat.rb verbatim on stubbed Sequel), `r24/crypt_t.rb`, `r24/pack_t.rb`, `r24/f2i.py`.

## (A) Status of the open items

| Item | Status at 8cbb0c5 | Evidence |
|---|---|---|
| **N23-1** Quest/Watch `Service::logout` swallows the `@no`-nil raise | **STILL OPEN** | quest.rs:1287-1291 / watch.rs:1825-1829 still `tracing::error!` only, with no `reactor_crash` (files not in the diff) |
| **N23-2** panic in `Service::logout` (ErrorMAX / trap) not rescued | **STILL OPEN** | net.rs ErrorMAX branch (:745-753) and `exit_logouts` unchanged |
| **N23-3** timers fire during the teardown unbind pass | **STILL OPEN** | `reactor()` net.rs:546 unchanged |
| **N23-4** Game `after_error` misses the other side after the finish handlers ran | **STILL OPEN** | game.rs not in the diff |
| **N21-3 residual** SIGINT: a self-closed connection takes the free `REACTOR` and unbinds out of order | **STILL OPEN** | `lock_reactor` (net.rs:560) unchanged |
| **state F3** Game `@player.current_avatar` (B's deck/name/AP after renegotiation); Match `ConnShared` | **STILL OPEN** | game.rs, matching.rs not in the diff |
| **N20-1 residual** Quest `cs_debug_code` on a first failed duel (admin) | **STILL OPEN** | duel_ctrl.rs not in the diff |
| packet **F2** nil/empty session_key | **CHANGED (main path fixed; residual N24-3)** | See A.1 |
| packet **F3** Float ≥ 2^63 packed into an int | **FIXED** | See A.2 |
| r19-A **F7** clear_all log after the UPDATE | **FIXED** | avatar.rs:570-571: the `QUEST_INV: [clear_all]inv_id:{},succ false` log now comes before the `require_one` UPDATE, as avatar_quest_inventory.rb:65-66 (`SERVER_LOG.info` then `save_changes`). On a raising UPDATE, both now have the log line |
| **N22-1** boot feat check trigger set / admin scripts | **CHANGED (servers fixed; admin-script residual; new N24-1, N24-2)** | See A.3 |

Totals: 11 items. **FIXED 2** (packet F3, r19-A F7). **CHANGED 2** (packet F2, N22-1). **STILL OPEN 7** (N23-1, N23-2, N23-3, N23-4, N21-3 SIGINT, state F3, N20-1 cs_debug_code).

### A.1 packet F2, verified with Ruby 2.7.8

Ruby facts (run in `r24/crypt_t.rb`, which evals crypt.rb_orig verbatim):
- `[nil].pack('H*')` => `""` and `[''].pack('H*')` => `""`.
- `Crypt::XOR.new(nil).encrypt("")` => `[]`, with no raise.
- `encrypt` or `decrypt` of any non-empty string raises `ZeroDivisionError: divided by 0`. `decrypt` is aliased to `encrypt` by `initialize`.

Ruby path:
1. ulserver.rb:167 `set_session_key(nil|'')` replaces `@crypt` with a zero-length XOR.
2. `nego_cert` → `send_data` (:109) `@crypt.encrypt` raises, the rescue at :178-179 logs `[negotiatin fatal error] divided by 0`, and nothing is sent. `@uid`, `@nego_crypt` and `@player` are already set.
3. The next `receive_data` → `data2command` → `@crypt.decrypt` raises. This happens for the first frame that passes the `"\n"` check (its payload is always ≥ 1 byte), before any command of that chunk runs, and outside every rescue, so the exception leaves `EM.run`. A chunk with no valid frame does not raise.

Rust at 8cbb0c5:
- session.rs:180-187: `unwrap_or_default()`, then `set_session_key` (an empty `Some(vec![])` key), then the `[negotiatin fatal error] divided by 0` log, `player` set, and `Ok(None)` (no nego_cert). Same as Ruby.
- net.rs:725-731: `data2command` with the empty key; if any entry exists (a `None` entry for a 1-byte payload included, as Ruby also decrypts that before reading the number), `reactor_crash(.., "divided by 0")` runs before any command. Same as Ruby.
- Commands decoded earlier in the same chunk as the negotiation still run (they were decrypted with the old crypt), as in Ruby.

Residual: `Crypt::apply` still treats an empty key as the identity on **send** (frame.rs:42-44, `ConnCtx::send` net.rs:243-249). → **N24-3**.

### A.2 packet F3, verified with Ruby 2.7.8

`float_to_i` (num.rs:331-349) for |f| ≥ 2^63 now returns the exact integer mod 2^64: mantissa << (exp−1075), 0 for shifts ≥ 64, negated mod 2^64 for negatives. I recomputed this for 15 values (±2^63, ±2^63±2048, ±2^64, 2^64+12288, 1e19, -1e19, 1.5e20, 1e30, -3.7e25, 3e300, ±9.223372036854775e18). In every case its low 32/16/8 bits equal Ruby 2.7.8's `[f].pack('N'/'n'/'c')`, and the full value equals `[f].pack('q').unpack1('q')` (`r24/pack_t.rb` vs `r24/f2i.py`). NaN/±Infinity still panic first. FIXED for every int field.

Note (not counted, unreachable): `Num::to_i` also models `Float#to_i` in engine arithmetic (e.g. feats1.rs:1052). There, Ruby yields an exact Bignum; Rust used to saturate and now wraps mod 2^64. Both differ from Ruby, and no duel value comes near 9.2e18. `Num::mul_f_to_i` (num.rs:127-129) is still a saturating `as i64` with no FloatDomainError on NaN/Inf. That is unchanged, and also unreachable with finite operands.

### A.3 N22-1: Ruby feat checker generated and run on crafted rows

Method: `r24/feat/harness.rb` stubs `Sequel::Model` (plugin/set_schema/validates/hooks/`table_exists?`/`columns`, attribute readers, `all` → the crafted row), `DB.alter_table` and `ActionCard`. It then `load`s app/server/src/model/feat.rb **unchanged**, so the class body runs `initialize_condition_method` exactly: `condition_str_gen`, the caption `force_encoding("UTF-8").gsub`, `instance_eval` of the generated `condisin_f*` / `ai_dist_condition_f*` / `ai_phase_condition_f*` sources (`__FEAT__` → `feat_no.to_s`), and `ai_card_cond_gen` (`str.delete!`). Ruby 2.7.8.

| Row (feat_no / condition / caption) | Ruby 2.7.8 `require` | Rust 8cbb0c5 `boot_feat_check` (all 13 servers) | Rust duel servers (`load_master` after it) |
|---|---|---|---|
| 5 / `S3+` / ok | OK | OK | OK |
| nil / `S3+` | **SyntaxError** | bail (card regex) | — |
| nil / `S:` | OK | OK (no card regex) | OK, feat_no → 0 (N24-2) |
| nil / `""` | OK | OK | OK (feat_no 0) |
| nil / `W*3` | OK | OK (W* excluded) | OK (feat_no 0) |
| nil / `W3*2` | SyntaxError | bail (`W([1-9])[^+\-]([1-9])`) | — |
| nil / `S0` | SyntaxError | bail | — |
| nil / `[SA]3+` | SyntaxError | bail | — |
| nil / `L:A3-` | SyntaxError | bail | — |
| nil / `x S1` | SyntaxError | bail (`S([1-9])(…|\z)`) | — |
| nil / `"\nS1"` | SyntaxError | bail | — |
| 5 / nil | **NoMethodError `delete!'** | bail | — |
| nil / nil | NoMethodError | bail | — |
| 5 / `S3+` / caption nil | OK | OK | OK |
| pow nil, dice_attribute nil | OK | OK | OK |
| caption invalid UTF-8 (TEXT, or BLOB since `force_encoding` mutates) | **ArgumentError invalid byte sequence** | bail | — |
| condition invalid UTF-8, string tagged UTF-8 (TEXT storage) | ArgumentError | bail | — |
| condition invalid UTF-8, **ASCII-8BIT** (BLOB storage) | **OK** | **bail** | bail |
| nil / `S3+\xff` (binary) | SyntaxError | bail | — |
| condition Integer 5 (INTEGER storage) | **TypeError** | **OK** (`CAST(5 AS BLOB)` = "5") | bail (sqlx String vs Integer) |
| caption Integer 5 | **NoMethodError force_encoding** | **OK** | bail |
| feat_no `""` (TEXT), card token | SyntaxError | bail (sqlx i64 vs Text decode) | — |
| feat_no `"abc"` (TEXT) / `1.5` (REAL) | **OK** | **bail** (decode) | — |
| condition `S3+` binary, caption `攻撃: x` binary | OK | OK | bail (String vs Blob) |

Rust code read: duel_load.rs:35-80. The `CARD` list covers exactly the 28 COND_CARD patterns whose source holds `__FEAT__` (all but `W[*]`). The regex semantics used (`[^+\-*]`, `\z`, one char per class) give the same match/no-match as Onigmo here. Per row it checks: condition UTF-8, NULL feat_no ∧ card, caption UTF-8, NULL condition. Each is fatal, as in Ruby. Only the message for a row with several faults differs (log only). Rows are taken in id order, like `Feat.all` on SQLite rowid. main.rs:94 now runs it in all 13 servers. load_master (duel_load.rs:102-114) maps a NULL feat_no to 0.

Status per r22 scenario:
1. NULL feat_no without a `__FEAT__` token: **fixed**. All 13 boot, as Ruby. The runtime value is a new residual: N24-2.
2. NULL condition: **fixed** (all 13 stop).
3. Non-UTF-8 caption: **fixed** (all 13 stop).
4. Admin scripts: **STILL OPEN**. bin/unlight-admin.rs:66-73 runs `cache::ensure`, `flush_all`, `ensure_models` and `ranking::initialize`, then the script, and never calls `boot_feat_check`. The 15 Ruby scripts in app/server/script that `require 'unlight'` (update_ranking, extend_limit, extend_parts_limit, extend_sale_limit, delete_all_cpu_data, delete_rental_card, check_combine_weapons_param, …) die at feat.rb:623 on each Ruby-fatal row above.

Storage-class edge rows (SQLite dynamic typing): **N24-1**.

## (B) Every hunk of `git diff 3d7b7bf rb -- server-rs/crates`

| # | Hunk | Ruby counterpart | Result |
|---|---|---|---|
| 1 | frame.rs:26 `Crypt::is_empty_key` | `[nil/''].pack('H*')` → `[]` | same (helper) |
| 2 | db/avatar.rs:567 clear_all log before the UPDATE | avatar_quest_inventory.rb:65-66 | same (r19-A F7 fixed) |
| 3 | db/duel_load.rs:33 `boot_feat_check` rewrite | feat.rb:188-243, 505-507 | same for every TEXT/INTEGER-typed row tested (A.3). Storage-class edges: **N24-1** |
| 4 | db/duel_load.rs:105 `load_master` NULL feat_no → 0 | feat.rb `f.feat_no` nil at runtime | **N24-2** |
| 5 | main.rs:89 `boot_feat_check` for all 13 servers, before `load_master` | `require 'unlight'` in every server | same (order of earlier boot side effects: pre-existing, see Not counted) |
| 6 | net.rs:281 `ConnCtx::session_key_empty` | — | helper |
| 7 | net.rs:722 `dispatch`: empty key + any parsed frame → crash before any command | ulserver.rb:57-60, 137-139, `ZeroDivisionError` leaving `EM.run` | same (A.1) |
| 8 | num.rs:303 inline test | — | no behaviour; values re-derived with Ruby (A.2) |
| 9 | num.rs:335 `float_to_i` low bits mod 2^64 | `pack('N'/'n'/'c'/'q')` of a Float | same for the 15 values (A.2) |
| 10 | session.rs:173 negotiation: nil/empty key replaces the crypt, logs `divided by 0`, no nego_cert | ulserver.rb:153-181 + crypt.rb_orig | same; residual on sends: **N24-3** |

Coverage: 10/10 hunks reviewed (100%).

## (C) New findings

### N24-1. Feat rows with a non-TEXT SQLite storage class: the boot check disagrees with Ruby in both directions, and duel and non-duel servers disagree with each other (low, LIKELY; hand-edited master data only)

**Ruby.** STORE_TYPE `:sqlite3` (db_config.rb_orig:17), gem `sqlite3 ~>1.3.11`, Sequel 4. A TEXT value comes back tagged UTF-8; a BLOB value comes back ASCII-8BIT; INTEGER/REAL values come back as Integer/Float. No conversion proc applies to the `varchar`/`text` columns. Behaviour run with the harness:
- A binary condition with invalid UTF-8 boots, because the ASCII regexps match binary strings.
- An Integer condition raises TypeError in `Regexp#match`.
- An Integer caption raises NoMethodError on `force_encoding`.
- A TEXT/REAL `feat_no` (`"abc"`, `1.5`) boots, because `to_s` makes valid Ruby (`owner.greater_check(abc,…)`).

**Rust.**
- duel_load.rs:59-66 reads `CAST(caption/condition AS BLOB)` and rejects any condition that is not valid UTF-8, whatever its storage class.
- `CAST(5 AS BLOB)` yields `"5"`, so INTEGER/REAL caption/condition pass.
- `feat_no` decodes as `Option<i64>`, which sqlx 0.8.6 rejects for TEXT/REAL values (`compatible` = Int4|Integer), so the boot fails.
- load_master (duel_load.rs:101) decodes caption/condition/dice_attribute as `Option<String>`, which sqlx rejects for BLOB/INTEGER/REAL values (strict `type_compatible`). The 4 duel servers therefore also die on rows that boot the 9 others.

**Scenarios.**
- (1) `UPDATE feats SET condition = CAST(x'5333' || x'ff' AS BLOB)`: Ruby all boot; Rust all 13 fail.
- (2) `condition = 5` (integer): Ruby all fail; Rust's 9 non-duel servers boot, the 4 duel servers fail.
- (3) A BLOB-stored, valid-UTF-8 caption or condition: Ruby all boot; Rust's duel servers fail.
- (4) `feat_no = 'abc'` with `condition = 'S3+'`: Ruby boots; Rust fails.

**Fix shape.** Read the values with their storage class (`typeof()`, or `SqliteValueRef` type) and mirror Ruby:
- BLOB → bytes, no UTF-8 requirement for the condition; the caption still needs UTF-8 after `force_encoding`.
- INTEGER/REAL caption or condition → fatal.
- `feat_no`: format the value as Ruby `to_s` and check for the empty string only.
- Let `load_master` accept the same values.

### N24-2. A NULL `feat_no` that now boots is carried as 0 at runtime; Ruby carries nil (low, LIKELY; operator data only)

- **Rust.** duel_load.rs:111 `no.unwrap_or(0)`; cc_row (duel_load.rs:251) `n(row.opt_i64("feat_no"))` → 0. Before this diff, every duel server refused to boot with such a row, so this was unreachable. It is reachable now for a NULL `feat_no` whose condition has no `__FEAT__` token (e.g. `""`, `S:`, `W*2`).
- **Ruby.** `f.feat.feat_no` is nil:
  - `@feats[nil] = id` (chara_card.rb:593) and `get_feat_nos` contains nil (:21808-21813).
  - In the override/copy path, `Feat[f_id_src].feat_no` → `change_feat_event(.., nil)` → `sc_entrant_change_feat_event(.., nil)` (duel_controller.rb:1384-1392) packs nil into an int field and raises TypeError. Rust sends 0.
  - Other nil-vs-0 uses (hash keys, `include?`, `case`) give the same result unless some code uses 0 as a key. No FEAT constant is 0.
- **Trigger.** A chara card holding a feat row with NULL `feat_no` and a token-free condition, copied by an override-feat skill in a duel. Ruby: the event handler raises, and the command/timer rescue logs it. Rust: the client gets `feat_no` 0.

### N24-3. A zero-length session key still sends in plaintext; Ruby raises ZeroDivisionError on every send (low, UNREACHABLE in normal play: needs an ST_LOGIN player row with NULL/empty `session_key`)

- **Rust.** frame.rs:42-44 `apply` returns early for an empty key, so `ConnCtx::send` (net.rs:243-249) frames the payload unencrypted. Only receive (`dispatch`) and the nego_cert step were taught the raise.
- **Ruby.** `send_data` (ulserver.rb:107-112) → `@crypt.encrypt(data)` raises `divided by 0` for any non-empty payload, before `super`, so nothing is written.
- **Scenarios.**
  1. Negotiation and login in **one TCP chunk** (both decoded with the old crypt) with a wrong sign. Ruby `login` → `login_fail` raises inside the handler, the do_command rescue logs it, and `close_connection` (:199) is **never reached**: the socket stays open, and the client's next chunk crashes the whole server (A.1 step 3). Rust sends `login_fail` in plaintext and closes the connection, so the server never crashes.
  2. Any other sending command in the same chunk after the negotiation: Ruby aborts that handler at its first send; Rust completes it and sends in plaintext.
  3. A logged-in connection (in `@@check_list`) renegotiates to such a player. Ruby's keep-alive timer `s.sc_keep_alive` (ulserver.rb:256-257, 275-276) raises in the timer. Rust sends the keep-alive in plaintext.
- **Fix shape.** In `ConnCtx::send`, when `crypt.is_empty_key()`, bail with `divided by 0` from the sending handler (propagate as the handler's error) instead of queuing the frame. On timer paths, treat it as the timer's raise.

### Not counted
- Boot side-effect order (pre-existing since r22): main.rs runs `cache::flush_all`, `ensure_models` (all tables/columns) and `ranking::initialize` before `boot_feat_check`. Ruby's `require 'unlight'` stops at feat.rb (unlight.rb:63), so the later models' `create_table`/`alter_table` calls and ranking init do not run when the feat data is fatal. This only affects a boot that fails anyway.
- `Num::to_i` / `mul_f_to_i` large-float behaviour outside pack (A.2 note): unreachable.

## Coverage stats
- Diff: 10/10 hunks reviewed (100%).
- Items rechecked: 11/11. FIXED 2, CHANGED 2, STILL OPEN 7.
- Ruby runs: 28 crafted feat rows through the verbatim feat.rb class body; pack/unpack of 16 Floats (`N`, `n`, `c`, `q`); `[nil]/['']/['zz']/['a'].pack('H*')`; crypt.rb_orig `encrypt`/`decrypt` with an empty key.
- New: 0 high, 0 medium, 3 low (N24-1 LIKELY, N24-2 LIKELY, N24-3 unreachable in normal play).
- Memory: nothing was read from or used out of the user's memory.
