# Round 52 E: fault-injection recheck of the af8cf5f fixes (9d3ce14 + af8cf5f)

## Setup

**Code.** I ran `git archive af8cf5f server-rs app/server` into `scratchpad/r52e/src`, built with `cargo build --release --offline -p unlight-server`, and copied the binary to `r52e/unlight-server`.
- The Rust diff `2a67c76..af8cf5f` over `crates/*/src` touches 10 files: regist.rs, live_avatar.rs, matching.rs, game.rs, watch.rs, time.rs, profound.rs, passives.rs, auth.rs and session.rs.
- Ruby `app/server` is unchanged since edc8c40.
- The repo was not modified.

**Blindness.** I followed BRIEF.md: no tests/, fixtures, tools/compare or tools/legacy, no server-rs `*.md`, no commit messages, no memory. I ignored parity comments. I saw the `#[cfg(test)]` blocks that the diff adds inside src, but did not use them.

**Harness.** `scratchpad/r52e/` is a copy of the r52c harness (see C-fault-env.md).
- Ruby runs unmodified under 2.7.8. The only differences are the deployment files r52c documented. `db_config.rb` points memcached at **11289**.
- Rust gets `UNLIGHT_MEMCACHE=localhost:11289`.
- `one.sh` and `pair.sh` run one side at a time, each with a freshly restarted memcached 11289. Because of R52C-4, each side has its own memcached run.
- Ports used: 22501, 22510/22511, 22520/22521, 22530/22531 and 22540.
- Logs: the largest is under 200 KB, and all are capped at 20 MB.
- At the end, all servers and memcached 11289 were stopped (verified with `pgrep`).

**New scripts** (`r52e/x/`):
- `exp70.py`: create avatar under 7 faults.
- `relog.py`
- `exp81q.py`: the `#81` sequences with quickmatch.
- `exp83b.py`: no channel row plus pushout.
- `exp54s.py`: memcached SIGSTOP/SIGCONT with a room or a joined match.
- `ren.py`: R52C-3.
- `r52e/tzp/`: a probe binary that links the real `unlight-server` and `unlight-srp` crates at af8cf5f and calls `time::local_now/local_of/local_fixed/local_offset/local_today` and `Srp::rand_hex_with`.

**Noise.** The following differences between the sides are not findings:
- `login_cert` key strings (env #69).
- Lobby `sc_login_bonus` / `sc_update_gems`: the bonus is random, and Ruby's `rand` is unseeded.
- Timer-driven `sc_keep_alive` coincidences. The counts over 70 s were equal.

## Status per item

| Item | Status | Evidence |
|---|---|---|
| R52C-1 / #70 avatar `after_create` | **FIXED** | 7 faults, same packets, DB, sequences and memcached keys. One pre-existing data-only edge remains: R52E-1 |
| #81 / R52C-2 cached deck list | **PARTIAL** | check → delete → check: same now (Ruby `Record not found`, Rust the same frames, state 0). quickmatch → delete → check and check → quickmatch → delete → check: Ruby raises, Rust clears achievement 58: R52E-2 |
| #82 Game `use_item` order | **FIXED (code)** | The pumps now run before `check_use_item_false` and `sc_error_no`, the same as Ruby's `@reward.update` before `e > 0`. Not run (no Game reward harness) |
| N51C-1 local time via glibc | **PARTIAL** | All server time helpers equal Ruby for 15 TZ values, plus invalid TZ with a Tokyo `/etc/localtime` (private mount namespace). One `chrono::Local` is left in `unlight-srp` `rand_hex_with`: R52E-3 (not observable in practice) |
| #54 Match keeps state when do_logout raises | **FIXED (same, run)** | memcached SIGSTOP: solo FIN, joined FIN, joined `cs_room_exit` and joined ErrorMAX, plus 70 s timer phases. All identical |
| #83 register connection before the channel check | **FIXED (same, run)** | exp83 (70 s) and the new exp83b pushout run with no channel row: identical |
| #89 Watch pack of big integers | **FIXED** for every value the Rust engine can store | Ruby 2.7 against a model of the new `pack_int` on 13 inputs. Residual: JSON integers with \|v\| ≥ 2^64 parse as f64 (unreachable, R52E-4) |
| R52C-3 renamed avatars column | **NOT FIXED** (still) | At af8cf5f, Ruby logs in Y with `[1,16,42,52]` and Rust with `[1]` only |

### R52C-1 / #70: FIXED

**Transaction scope compared** (Sequel 4.49.0 `Model#save` → `checked_transaction` → `db.transaction`).

| | Ruby | Rust (regist.rs:219-243) |
|---|---|---|
| BEGIN | `TRANSACTION_MODE[nil]` = plain `BEGIN` (deferred), adapters/shared/sqlite.rb:31-36 | `BEGIN` (db/mod.rs:124, one-connection pool) |
| Outside, before | `valid?` and again `save`'s `_valid?`: 2× `SELECT count(*) … name`; `CharaCard[cards[0]]` (memcached) | 1× count SELECT; `model_cache::cols(CHARA_CARD)` (memcached) |
| Inside | before_create/before_save stamps; INSERT avatars; `_save_refresh` SELECT; after_create: `chara_card_decks` SELECT (`size == 0`), INSERT Binder (nested `save` reuses the open transaction), Binder refresh SELECT | INSERT avatars; INSERT Binder |
| End | COMMIT. On an exception: ROLLBACK and re-raise. On a COMMIT failure: rollback and raise | `transaction_end`: the same |
| After | Deck 1-3, card, parts and flags, each in its own save (autocommit) | the same order, autocommit |

- **Cache inside the transaction.** None on either side: Avatar and CharaCardDeck have no `plugin :caching`. All other `after_save` hooks are on master tables and are written only by admin tools.
- **Nested BEGIN.** `regist` is never called inside another Rust transaction. Its two callers are Lobby create and `get_prf_owner_player`.

**Runs** (`exp70.py`, `cbase.db`, player 13, `cs_create_avatar("Cora","1","1",0)`; then the trigger is dropped, the player re-logs in and retries):

| Fault | Ruby = Rust |
|---|---|
| none | Success frames 5/56/56/4/52. Avatar 3 with Binder and Deck 1-3, card in deck 7, 3 parts. New cache keys: CharaCard:1, AvatarItem:3, achi_new_list0 |
| `BEFORE INSERT chara_card_decks WHEN name='Binder' RAISE` (the R52C-1 case) | No reply, **no avatar row**, sequences unchanged (avatars 2, decks 5). New key CharaCard:1 only. The retry creates Cora normally |
| `BEFORE INSERT avatars RAISE` | same as the row above |
| failed COMMIT (a reader holds SHARED for 7 s) | No reply after 9 s, everything rolled back. The retry succeeds |
| memcached SIGSTOP during the create | No reply, nothing written, no keys. The retry succeeds after SIGCONT |
| `Deck 1` INSERT RAISE (after the transaction) | Avatar plus Binder committed, no Deck 1-3. Re-login `[1,16,42,52]`, retry `sc_create_avatar_success(false)` |
| part_inventories INSERT RAISE | Avatar plus 4 decks plus card, 0 parts. Retry false |
| orphan deck row with `avatar_id = 3` pre-inserted | **DIFF**, see R52E-1 |

### #81 / R52C-2: PARTIAL

Run with `exp81q.py`, Lobby plus Match per side, `abase.db`, achievement 58 in START. Each step:
- **c**: Match `cs_achievement_clear_check`.
- **q**: Match `cs_add_quickmatch_list(0)`.
- **d**: deck 5 set to 185/1024/1015, then a Lobby `cs_delete_deck(1)`.

| Sequence | Ruby | Rust |
|---|---|---|
| c d c | 2nd check: one `sc_update_achievement_info` (empty). FATAL `Record not found` (chara_card_deck.rb:147 ← achievement.rb:1667). 58 state 0 | identical frames, 58 state 0 → **fixed** |
| q d c | quick `sc_quickmatch_regist_ok`; check: one empty frame and FATAL `Record not found`; 58 state **0** | quick same; check: **two** frames; 58 state **1** |
| c q d c | the same as q d c (Ruby raises, state 0) | two frames, state **1** |

### N51C-1: PARTIAL

The remaining `chrono::Local` in product code is grep'd as `unlight-srp/src/lib.rs:193` (`rand_hex_with`, called by Auth auth.rs:162 on every SRP login). There is no other `Local` / `Local::now` in `crates/*/src`. The `tzp` probe computes the SHA1 of both candidate strings to see which zone the SRP helper used. Every server time helper matched Ruby's offset, `Time.now.to_s` (`%Y-%m-%d %H:%M:%S %z`), `.min` and `Date.today` for these TZ values:
- unset, `""`, `UTC`, `JST-9JDT`, `IST-5:30IDT`, `AEST-10AEDT`, `<+0530>-5:30<+0630>`;
- `Asia/Tokyo`, `JST`, `Invalid/Zone`, `IST-5:30`, `NPT-5:45`, `EST5EDT`, `:Asia/Kolkata`, `/usr/share/zoneinfo/Asia/Kathmandu`;
- and, with `/etc/localtime` bind-mounted to Asia/Tokyo in a private mount namespace (the system file was not touched): unset, `JST`, `Invalid/Zone`, `""`, `JST-9JDT`, `IST-5:30IDT`.

For example, with TZ=`Invalid/Zone` and a Tokyo localtime: Ruby off=0, Rust helpers off=0, chrono +0900.

The SRP helper used the chrono zone exactly where chrono and glibc disagree:
- `JST-9JDT`, `IST-5:30IDT`, `AEST-10AEDT` and `<+0530>-5:30<+0630>`: chrono gives +0000;
- `JST` and `Invalid/Zone` with the Tokyo localtime: chrono gives +0900.

### #54: FIXED (same, run)

Run with `exp54s.py`. memcached is **SIGSTOPped** (Dalli's 0.5 s socket timeout, then `No server available`) right before A acts, then SIGCONT.

| Mode | Ruby = Rust |
|---|---|
| A alone in a room, FIN | A EOF after 1.0 s, B nothing. After CONT: B list empty, B exit nothing, B creates r2, A re-login lists r2. DB unchanged |
| A + B joined (match_log 113), A FIN | the same. match_logs unchanged. With the 70 s phase, `channels.count = 2` on both (stale A) |
| A + B joined, A `cs_room_exit` | A gets nothing within 3 s. After CONT, A's re-login pushes out the old A: its kept `@opponent_player` makes **B receive `sc_delete_room_id(r2)` and `sc_room_exit_success`** on both. 70 s: count 2 on both |
| A + B joined, 6 invalid frames (ErrorMAX) | A and B get EOF, and the port is refused afterwards on both |

### #83: FIXED (same, run)

`exp83.py` on `nbase.db` (no channel row):
- Login gives `login_cert` only on both. The 5 commands give no reply. B gets 15 keep-alives in 70 s and the process stays alive.
- After the row is inserted, a login gets `sc_channel_join_success(1)`, and the list matches. Channel `(1,0,0)` on both.

`exp83b.py`: the same uid logs in 3× and then a 4th time after the row is inserted.
- Each new login pushes the previous socket out (EOF). This shows that `regist_connection` happens before the channel raise on both.
- The surviving socket answers keep-alive, and the 4th login joins the channel. Identical on both.

### #89: FIXED (reachable range)

I compared `[v].pack('N')` and `pack('c')` in Ruby 2.7.8 with a line-by-line model of the new `pack_int`:
- **Inputs:** 9223372036854775813, u64::MAX, 1.5e20, -1.5e20, 9.3e18, -9.3e18, 3.5e19, 1.8446744073709552e19, 1e300 and 2.5. All are equal, for example `1.5e20` → N `14980000`, c `00`.
- **NaN/Inf:** FloatDomainError on both (the Rust code bails with the same message).
- **Residual:** R52E-4.

### R52C-3: NOT FIXED

`ren.py`: X logs in, then `ALTER TABLE avatars RENAME COLUMN favorite_chara_id TO fav2`, then Y logs in. Ruby gives `[1,16,42,52]`; Rust gives `[1]` (login_cert only; no avatar is loaded). This is unchanged from r52c. It is a misconfiguration-only case, low.

## New differences (BRIEF format)

### R52E-1 (low, data-only; CONFIRMED by run; pre-existing, not a regression): Avatar `after_create` skips the Binder when rows already exist in `chara_card_decks` for the new avatar id; Rust always inserts it
- **Ruby** avatar.rb:109-110:
  ```ruby
  after_create do
    if chara_card_decks.size == 0
  ```
- **Rust** regist.rs:239, unconditional:
  ```rust
  insert_deck(pool, id, "Binder").await?;
  ```
- **Run** (`exp70.py orphan`): before the create, a deck `(50, avatar_id=3, 'Orphan')` is inserted.
  - Ruby: decks `[50 Orphan, 51 Deck 1, 52 Deck 2, 53 Deck 3]`, with the card in deck 51.
  - Rust: `[50 Orphan, 51 Binder, 52 Deck 1, 53 Deck 2, 54 Deck 3]`, with the card in deck 52.
  - The frames are equal.
  - Afterwards, deck index 0 (the binder) and every deck index are shifted between the two sides for that avatar.
- **Trigger**: `chara_card_decks` rows whose `avatar_id` equals the next avatars AUTOINCREMENT value. Examples: an imported or restored deck table, a manual insert, or sqlite_sequence reset by an operator. Normal play cannot produce it.
- **Confidence**: high.

### R52E-2 (low; CONFIRMED by run; #81 residual): Match `cs_achievement_clear_check` after `cs_add_quickmatch_list` and a Lobby deck delete: Ruby raises on its cached deck list; Rust re-reads it and clears the achievement
- **Ruby**:
  - match_controller.rb:121, `@player.current_avatar.duel_deck` (avatar.rb:433-436: `refresh`, then `chara_card_decks[current_deck]`), loads the association on the shared `@avatar`. So do :94-99, :140, :458-477, :514 and :556-579.
  - The later `cs_achievement_clear_check` (:846) iterates that list; achievement.rb:1665-1667 calls `cards_id` → `refresh` on the deleted deck and raises `Record not found`.
- **Rust**:
  - matching.rs:964-1011 `refresh_avatar` / `deck_error` / `duel_cards_size` / `duel_deck_id`: deck reads go straight to SQL and are never stored in `conn.avatar.decks`.
  - `apply_refresh` (live_avatar.rs:306-317) sets `decks = None`.
  - The new `ach_live` snapshot (live_avatar.rs:321-330) therefore finds no list, and achievement.rs:1015-1024 `deck_ids` loads a fresh one.
- **Run** (`exp81q.py`, sequences `q d c` and `c q d c`): see the table above.
  - Ruby: one empty `sc_update_achievement_info`, FATAL `Record not found`, achievement 58 state 0.
  - Rust: two frames, state 1.
- **Scenario**: the player presses quickmatch (or joins a room, or gets the CPU-room cost check), then deletes an earlier deck in the Lobby while the Match connection stays open, then the Match achievement check runs. The achievement must use `chara_card_deck_check`.
- **Confidence**: high.

### R52E-3 (low, env-only, not observable in practice; CONFIRMED by probe): the SRP `rand_hex` time string still uses `chrono::Local`
- **Ruby** srp.rb:63-69: `a << Time.now.to_s` (glibc zone).
- **Rust** unlight-srp/src/lib.rs:193: `chrono::Local::now().format("%Y-%m-%d %H:%M:%S %z")`, used by auth.rs:162.
- **Run** (`tzp`): it uses the chrono zone for `JST-9JDT`, `IST-5:30IDT`, `AEST-10AEDT` and `<+0530>-5:30<+0630>`, and for `JST` or `Invalid/Zone` with a non-UTC `/etc/localtime`, where Ruby and the rest of Rust use glibc.
  - It also follows a runtime `/etc/localtime` change (chrono re-checks the file), while glibc and Ruby keep the boot zone. This was read from the code and not run.
- **Effect**: only the SHA1 input of the server's SRP secret `b` changes. `b` is not sent, and Ruby's `rand(1000)` is unseeded, so no client can see the difference. It is listed because the N51C-1 fix aimed at "glibc everywhere".
- **Confidence**: high (code plus probe); impact nil.

### R52E-4 (low, UNREACHABLE): Watch `pack_int` of JSON integers with |v| ≥ 2^64 or < -2^63
- **Rust** watch.rs:190-210: `as_i64` and `as_u64` both fail, so serde_json (no `arbitrary_precision`) gives an f64. The value is rounded before the low-bits mask.
  - 18446744073709551621 → N `00000000`, where Ruby gives `00000005`.
  - 2^70+300 → `00000000`, where Ruby gives `0000012c`.
  - -2^64-3 → `00000000`, where Ruby gives `fffffffd`.
- **Unreachable**: the cached watch JSON is written only by Rust's i64 engine, so no such literal exists.
- **Confidence**: high (model); unreachable.

### Notes (not counted)
- **#70 validation race.** Ruby runs the name-uniqueness SELECT twice (`valid?`, then `save`'s `_valid?`) before BEGIN; Rust runs it once. Both are check-then-insert races against another process. Ruby's window is only shorter. Not observable on one instance.
- **#82** was not run: no Game reward harness. The changed order matches duel_controller.rb:121-131 by reading.

## Counts

- **Items rechecked: 8.**
  - FIXED 5: R52C-1/#70, #54, #83 and #89 (run or model); #82 by code.
  - PARTIAL 2: #81/R52C-2 → R52E-2, and N51C-1 → R52E-3.
  - NOT FIXED 1: R52C-3.
- **New differences: 4**, all low:
  - R52E-1, data-only, pre-existing;
  - R52E-2, the #81 residual;
  - R52E-3, env, not observable;
  - R52E-4, unreachable.
- **Regressions**: none found.
- **Runs**:
  - #70: 9 fault variants × 2 sides (including the baseline and a relogin check).
  - #81: 3 sequences × 2.
  - #83: 2 × 2.
  - #54: 6 × 2 (4 modes, 2 of them also with the 70 s phase).
  - R52C-3: 1 × 2.
  - TZ probe: 21 configurations.
