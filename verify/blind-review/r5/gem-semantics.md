# R5: library semantics checked against the real gem sources

## (A) What was covered

### Gem sources
Downloaded with `gem fetch` and unpacked with `gem unpack` into
`/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/gems/src/`. They were read as data and never executed or required. Nothing was written into the repo.

| Gemfile constraint | Version read (newest that satisfies it) | Also read, for the range |
|---|---|---|
| `dalli ~>2.0.2` | dalli-2.0.5 | dalli-2.0.2, 2.0.3, 2.0.4 |
| `sequel ~>4.0` | sequel-4.49.0 | sequel-4.0.0 |
| `sqlite3 ~>1.3.11` | sqlite3-1.3.13 | - |
| `eventmachine` (unpinned) | eventmachine-1.2.7 (the newest release) | - |
| `daemons` (unpinned) | daemons-1.4.1 | - |

**What the range really is.** `unlight.rb:14` runs `Sequel::Model.require_valid_table = false`. That setter first appears in Sequel 4.33.0 (CHANGELOG line 823). On 4.0–4.32 the server would fail at load time, so the Sequel versions that can actually run are 4.33–4.49.

### Claims checked
All of these come from review/*.md, r2, r3 and r4. "Rust" means rb (fec02d6).

**Dalli (memcached client)**

| # | Claim (where) | Verdict | Source |
|---|---|---|---|
| D-1 | A value over 1 MB makes Dalli 2.0.x **raise** `DalliError "Value too large"`. Nothing is sent. `request` re-raises it and `perform` retries only `NetworkError` (r4/D D1). | **CONFIRMED** (same on 2.0.2–2.0.5) | server.rb:293, :44-66; client.rb:244-255 |
| D-2 | "cache.rs `set` logs and returns like Dalli's `guard_max_value`" (r4/C B2 row, r4/A R4-5 "could not confirm warn or raise", r2/08 B2 LIKELY) | **REFUTED.** 2.0.x has no `guard_max_value`; it raises. Rust (cache.rs `set`: `tracing::warn!` + `return Ok(())`) still differs. This is the known D1, still open. | as above |
| D-3 | "If memcache is down, `CACHE.get` returns nil, so there is no limit" (07-quest F2) | **REFUTED.** `perform` retries on NetworkError. When the server is down, `Ring#server_for_key` raises `Dalli::RingError "No server available"`, a DalliError that nothing rescues, so `CACHE.get` raises. Rust `mc::call` bails with the same condition, so `cache::get` returns Err, which propagates. Rust matches the true behaviour; no new difference. | ring.rb:30-45; client.rb:244 |
| D-4 | Namespace key `unlight:key`; TTL packed 'N' (r2/01, r3 S6) | CONFIRMED | client.rb:264; server.rb:468 `'NNa*a*'` |
| D-5 | No-TTL `set` never expires (04-avatar2:186, many others) | CONFIRMED. `normalize_options` sets `expires_in ||= 0`. | client.rb:273-279 |
| D-6 | Values are stored as Marshal with flag 0x1. An unmarshal failure raises. Statuses other than 1/2/5 raise. JSON with flag 0 comes back to Ruby as a raw String (r3 S6). | CONFIRMED. Also: on get, status 2/5 returns `false`, not nil. On `set`, status 2/5 returns `false` without raising, while Rust bails on any non-zero status (edge case, low). | server.rb:300-345 |
| D-7 | Keys over 250 characters raise ArgumentError (r3 S6) | CONFIRMED, with a range difference. From 2.0.3 on, the check counts the *namespaced* key in **characters**. 2.0.2 checks the raw key, and also raises "illegal character in key" for any non-ASCII byte, control byte or space. See R5-5. | client.rb:257-262 (2.0.5) vs 2.0.2 |
| D-8 | `flush_all` aliases `flush` | CONFIRMED. `flush` calls `server.request` directly, not through `perform`, so a socket failure there is **not retried**. Rust's `flush_all` goes through `mc::call`, which retries (R5-6). | client.rb:155-160 |
| D-9 | down_retry_delay 1 s, socket_max_failures 2, socket_failure_delay 0.01, socket_timeout 0.5 s (cache.rs comments) | CONFIRMED. `MEMCACHE_OPTIONS[:timeout]=>1` is ignored because Dalli reads `:socket_timeout`, and connect is also wrapped in a 0.5 s Timeout. | server.rb:12-26, socket.rb:49-57 |
| D-10 | A marshalling failure is "only cross-implementation" (implicit everywhere) | **REFUTED in part.** `serialize` turns any Marshal error into `MarshalError`. `Server#request` **logs it and returns false**: the set silently does nothing. That matters for objects that hold a Sequel `@this` dataset. See R5-1. | server.rb:51-55, 272-285 |

**Sequel**

| # | Claim (where) | Verdict | Source (4.49 unless noted; same in 4.0 unless noted) |
|---|---|---|---|
| S-1 | `[]=` with an equal value does not mark the column; `save_changes` is a no-op when nothing is modified, so `before_save`/`updated_at` do not run (01 F3, r4/C:152, SUMMARY M16) | CONFIRMED. Caveat: the value is still marked when it is equal but of a different class (`v.class != c.class`). | base.rb:1460-1470, 1840 |
| S-2 | Changing A→B→A keeps the column in `changed_columns` (r2/06:50, 11 N5) | CONFIRMED (it is only cleared on save or refresh) | base.rb:2376 |
| S-3 | `refresh` clears the association cache and leaves plain instance variables alone (r3 friends-combine F1 "from memory") | CONFIRMED (associations.rb:2345 `_refresh_set_values`). The post-INSERT refresh (`_save_refresh` → `_save_set_values`) does **not** clear associations. | |
| S-4 | `refresh` with the row gone, or on an unsaved model, raises "Record not found" (11:245, r2/18:136, 03:32, r4/D:152) | CONFIRMED. The class is `NoExistingObject` in 4.49 and plain `Sequel::Error` in 4.0. | base.rb:2173-2186 |
| S-5 | After INSERT, Sequel re-reads the row, so column defaults appear (r4/D:144, r2/07:106) | CONFIRMED (`_after_create` → `_save_refresh`) | base.rb:2277 |
| S-6 | A many_to_one whose FK changes is dropped and reloaded (04-avatar2 #5) | CONFIRMED (`change_column_value` + `autoreloading_associations`, in both 4.0 and 4.49) | associations.rb:2386 |
| S-7 | `limit(0)` raises "Limits must be ≥1", a negative offset raises, a String is `to_i`'d (02 #5, 05 F6, 18:263, r3) | CONFIRMED | query.rb:643-698 |
| S-8 | `limit(nil, o)` gives `LIMIT -1 OFFSET o` on SQLite (r2/02 row 5, "from memory") | CONFIRMED for 4.49 (shared/sqlite.rb:846). **4.0.0 emits a bare ` OFFSET o`**, which is a SQLite syntax error. Inside the runnable range (≥4.33) the 4.49 form is assumed. Rust matches 4.49. | |
| S-9 | A virtual-row block with `!=` evaluates to Ruby `true`, so the filter selects every row (r3 S1) | CONFIRMED. `Expression#==` is `eql?` and there is no `!=`, so BasicObject#!= returns `true`. On SQLite `supports_where_true?` is false, so the WHERE is `(1 = 1)`, not `1` (that detail in the claim is wrong; the effect is the same). | sql.rb:132-140; query.rb:1309; sql.rb:478 |
| S-10 | Typecasting uses `Integer(v,10)` for `/\A0+\d/`, otherwise `Integer(v)` (r4/D D2) | CONFIRMED (misc.rb:513; same regex in 4.0) | |
| S-11 | "`i.card_id = "5005.0"` raises `Sequel::InvalidValue` and aborts the script" (r2/18 N4); "`" 08"` → InvalidValue, Ruby aborts" (r4/D D2) | **REFUTED.** `Model.raise_on_typecast_failure` defaults to **false** (model.rb:81). `Model#typecast_value` rescues InvalidValue and keeps the raw String, and SQLite INTEGER affinity stores it as a number. See R5-2. | base.rb:2522-2531 |
| S-12 | `raise_on_typecast_failure` is false (r2/01:129) | CONFIRMED. The conclusion drawn there ("the boolean stays in the object") is **REFUTED**: the app's `TrueClass#to_i` (command.rb:186) lets `Integer(true)` return 1, as r2/03 N7 says. Unreachable per N7. | |
| S-13 | `Model.new` does not fill column defaults; no `defaults_setter` (r2/09 N1) | CONFIRMED (`initialize` sets only the given values; plugins used: schema, validation_class_methods, hook_class_methods, validation_helpers, caching) | base.rb:1436 |
| S-14 | Caching plugin: key `"#{Model}:#{pk}"`, default TTL 3600, `ignore_exceptions` covers get and delete but **not** set, delete on before_update/delete, and `[]`, `with_pk` and many_to_one go through `primary_key_lookup` (r2/04, r2/18, model_cache.rs header) | CONFIRMED (caching.rb, base.rb:254/984, associations.rb:2315). In 4.0, get and delete are guarded the same way. | |
| S-15 | Every `CharaCard[id]` read from memcached is a fresh object (r3 feat-events R3) | CONFIRMED (Marshal.load each time) | |
| S-16 | uniqueness_of: count 0 passes, >1 fails, 1 → `ds.first === o` (r4/A:130) | CONFIRMED. r2/18 N5's "queries `name = X AND id != pk`" is wrong as SQL, but the outcome is equivalent. | validation_class_methods.rb:380-412 |
| S-17 | raise_on_save_failure is true, so ValidationFailed is raised (01 F4) | CONFIRMED (model.rb:80) | |
| S-18 | A non-local `return` inside `transaction` commits (r2/05:69) | CONFIRMED (in both versions `ensure` commits when no exception) | transactions.rb:210-250 |
| S-19 | `destroy` runs in a transaction (r3:105) | CONFIRMED (`use_transactions` true) | base.rb:1541 |
| S-20 | Model `hash` is [model,pk] and `eql?` compares values (12 F5) | CONFIRMED | base.rb:1560, 1612 |
| S-21 | `:point.desc` raises without core_extensions (18:89) | CONFIRMED (not loaded by default in 4.x; the app never loads it) | |
| S-22 | Sequel LIKE adds `ESCAPE '\'` and does not escape `%`/`_` in the pattern (18:108) | CONFIRMED (sql.rb:583) | |
| S-23 | SQLite busy_timeout 5000 ms, `case_sensitive_like = 1` (r2/01:136, r2/18:161) | CONFIRMED. Sequel also sets `PRAGMA foreign_keys = 1`, but no model declares a foreign key, so that is irrelevant. | sqlite.rb:113; shared/sqlite.rb:320-323 |
| S-24 | "Sequel reads timezone-less DATETIME as local time, so `version_of` differs on a non-UTC host" (02 #17, r2/02 row 17 STILL OPEN) | **REFUTED.** constants.rb:395 sets `Sequel.default_timezone = :utc` (database, application and typecast). Strings without an offset are read as UTC (timezones.rb:133-148), so Rust's `and_utc()` is correct. **Close finding 17.** | |
| S-25 | A SQL literal containing NUL fails in SQLite (r2/02:55) | CONSISTENT. sqlite3-1.3.13 passes `RSTRING_LEN` to `sqlite3_prepare_v2`, and the SQLite tokenizer stops at NUL (from SQLite's documented behaviour; the SQLite C source was not inspected). Invalid UTF-8 raising in quote (r2/18 N5) is CONFIRMED: `SQLite3::Database.quote` is `gsub(/'/, "''")`, which raises on a broken UTF-8 String. | statement.c:31-60; database.rb:47 |

**EventMachine 1.2.7**

| # | Claim | Verdict | Source |
|---|---|---|---|
| E-1 | `PeriodicTimer` first fires at +interval and re-arms after the callback, measured from real time (r3, r4/A:121, r4/B:113 "from memory", r4/C N2) | CONFIRMED. If the callback raises, the timer is not re-armed. | timers.rb; em.cpp:1150 `GetRealTime()+ms` |
| E-2 | An exception from receive_data leaves `run_machine` when there is no `error_handler`. `EM.run`'s ensure runs `release_machine`, and `~EventMachine_t` deletes every descriptor, each of which fires UNBOUND, so every connection gets `unbind` (01 F5c, r2/01 N1) | CONFIRMED | rubymain.cpp:209-221; eventmachine.rb:198-207; em.cpp:163-187; ed.cpp:129-142 |
| E-3 | An exception escaping `unbind` stops the reactor (`@wrapped_exception`, `stop`) | CONFIRMED, but every app `unbind` wraps its body in `rescue => e`, so this is unreachable | eventmachine.rb:1478-1510 |
| E-4 | `close_connection` (not after writing) drops queued pages, and sends after a close are dropped (r2/01 N5) | CONFIRMED, with a nuance (see R5-4): `Write()` does not check `bCloseNow`. Pages are still written if a write event for that descriptor comes later in the same iteration. | ed.cpp:229, 237-253, 685-686 |
| E-5 | Data sent in a timer callback and then closed is still written in the next poll (r4/A R4-2) | CONFIRMED (timers run first; select/epoll then sees a writable fd with a zero timeout because `NumCloseScheduled>0`, and `Write()` runs before `_CleanupSockets`) | em.cpp:572-600, 803 |
| E-6 | At most 16 pages per write turn (r2/01) | CONFIRMED (ed.cpp:1080) | |
| E-7 | receive_data chunk ≤ 16384 bytes | CONFIRMED. But one `Read()` does up to **10** reads in a row and keeps dispatching after `close_connection` (R5-3). | ed.cpp:839-890 |
| E-8 | (new) Select vs epoll order: select runs Write then Read for each fd; epoll runs Read then Write. quest, raid, raid_rank, raid_chat and watch call `EM.epoll`; the others use select. | fact | em.cpp:1026-1043, 657-660 |

**Daemons 1.4.1**: `stop` sends TERM, waits `force_kill_waittime` (20 s by default), then sends KILL (application.rb:37, 476-477). The r3 claim is CONFIRMED. The app traps TERM (ulserver.rb:32 → `exit_server`).

## (B) New findings

### R5-1 (medium, CONFIRMED in source; reachable only with an active event inventory 529-534): Ruby never stores `achi_check_inv`, so `event_point_cnt_check` always raises; Rust stores it and succeeds
- Ruby, avatar.rb:4258-4261 (achievement_check) and :4043-4048 (cleared_achievement_progress_update): `ai.refresh` runs before `cond_check` / `progress_update`. `refresh` calls `this`, which memoises `@this` (a Dataset holding `@db`) (Sequel base.rb:1954-1965). `event_point_check` (achievement.rb:2125-2129) then runs `inv.save_changes` (which uses `this` again) and
  ```ruby
  CACHE.set("achi_check_inv:#{avatar.id}_#{inv.achievement_id}",inv)
  ```
  `Marshal.dump(inv)` reaches `@this → @db → connection pool (Mutex, SQLite3::Database) and Logger (File)`, so it raises TypeError. Sequel's `marshallable!` exists precisely to clear `@this`. Dalli turns the TypeError into `MarshalError`. `Server#request` logs "Marshalling error" and returns `false` (dalli server.rb:51-55). The key is never written.
- So `event_point_cnt_check` (achievement.rb:2141-2145) always misses the cache and calls `avatar.get_achievement`, which raises NoMethodError (r1 F2), even after points were added.
- Rust, db/achievement.rs:800-808 `cache_check_inv` stores `json!(progress)` after the progress change. :1624-1640 then finds it and sets the progress, and records 529-534 can be cleared.
- Scenario: an avatar holds START inventories for 528 and 529. An event adds points (`achievement_check(..., point>0)`), and any later achievement check reaches 529. Ruby raises inside achievement_check at 529 every time (the check aborts, later records are not processed, and the exception goes to the caller). Rust clears 529 once progress ≥ 50 and grants its items.
- This reverses the "FIXED" status of r2/18 F2. The faithful port is: never store (or never read) this key, so the cnt check always takes the raising path.
- Other `CACHE.set` calls checked for the same `@this` problem:
  - `cpu_player` and `prf_owner` objects come from `.all`, so they marshal fine. In the `Player.create` branch the set would also fail silently, but that branch already raises in `Avatar.regist`.
  - Caching-plugin rows, `achi_new_list`, `friend_link_get`, the comment lists and `oa#{id}` are fresh objects or plain data, so they are fine.

### R5-2 (low, operator input; CONFIRMED): `bp_ranking_reward` weapon id "5005.0" / "5e3": Ruby grants the weapon, Rust aborts the script
- Ruby script/bp_ranking_reward.rb:31 → avatar.rb:1798 `WeaponCard[val]`. SQLite affinity makes `'5005.0'` match id 5005. Then :1814 `i.card_id = val`: `Integer("5005.0")` raises ArgumentError, which becomes InvalidValue, which `Model#typecast_value` **rescues** because `raise_on_typecast_failure` defaults to false (sequel model.rb:81, base.rb:2526-2530). The String is kept and INSERTed as `'5005.0'` into the `integer :card_id` column (chara_card_slot_inventory.rb:27). INTEGER affinity stores 5005, and `_save_refresh` reads 5005 back. Every top-N avatar gets weapon 5005.
- Rust scripts.rs:413-417: the SQL gate matches, then `ruby_integer(&val)` returns None and the script runs `anyhow::bail!("invalid value for Integer(): ...")`. The script aborts at the first avatar and grants nothing.
- The same applies to `"5e3"` (Ruby grants 5000) and any numeric text SQLite accepts but `Integer()` rejects.
- `" 08"` / `" 09"`: Ruby stores `' 08'`, which SQLite reads as 8. Rust's `ruby_integer` gives 8. **Same**, so r4 D2's "Ruby aborts" sub-case is not a difference.
- The `" 010"`/`"+010"` → 8 vs 10 part of D2 stays CONFIRMED, because `Integer(" 010")` succeeds as octal.
- Fix direction: when `ruby_integer` fails, bind the raw text, as Sequel does.

### R5-3 (low, LIKELY): after `close_connection`, EM keeps reading and dispatching the rest of the socket buffer in the same `Read()`
- EM ed.cpp:841-870: `ConnectionDescriptor::Read` loops `for (i=0;i<10;i++) read(16384)` and calls `_DispatchInboundData` each time. It stops only on `bPaused`, EOF or an error, never on `bCloseNow`. `receive_data` → `do_command` therefore runs for every further 16 KB chunk that is already in the kernel buffer, up to 160 KB. Sends are dropped (`IsCloseScheduled`), but DB side effects still happen.
- Rust net.rs:676-724 processes one 16 KB chunk, then `if ctx.closing { break 'conn; }`. Later buffered chunks are never parsed.
- Scenario: a client pipelines more than 16 KB in which an early command closes the connection (a failed negotiation, ErrorMAX, logout). The commands in the next chunk(s) run in Ruby and are discarded in Rust.

### R5-4 (low, LIKELY; epoll servers only): a reply sent just before `close_connection` is still written when a backlog already had EPOLLOUT armed
- EM em.cpp:657-660 (epoll) calls `ed->Read()` and **then** `ed->Write()` for the same event. Quest, Raid, RaidRank, RaidChat and Watch use `EM.epoll`.
- If pages were already queued (EPOLLOUT armed from an earlier turn) and the socket is readable and writable, a command in this Read that sends a reply and then calls `close_connection` still gets up to 16 pages written, including that reply. `_SendRawOutboundData` accepted it before the close, and `Write()` ignores `bCloseNow`.
- In select mode, Write runs before Read, so nothing is written. Rust's reactor model (net.rs:644-666, "up to 16 pages are written, then the socket is read") follows select order for every service, and `close()` clears the queue.
- Low; it needs a pre-existing backlog of at least one page on an epoll server.

### R5-5 (low; depends on the Dalli version): key validation
- Dalli **2.0.2** raises `ArgumentError "illegal character in key"` for any key with a space, a control byte or a non-ASCII byte, and checks the 250 limit on the un-namespaced key. 2.0.3–2.0.5 dropped the character check and count the namespaced key in characters.
- Rust does no key validation; memcached rejects only keys over 250 *bytes*.
- Reachable keys:
  - GlobalChat `cs_add_help_list` keys come from the client (`global_chat_help_list:#{key}`, :String). With 2.0.2, a key containing a space or a non-ASCII character makes `set_help_cache` raise, so it is not added. Rust adds it.
  - `WeaponCard[" 08"]` in R5-2: 2.0.2's `cache_get` is rescued, but `cache_set` raises, so the script aborts.
- With 2.0.5 (the version assumed) Rust matches, except that a namespaced key of 251–250×k bytes made of multibyte characters is rejected by memcached in both (Dalli: status 4 raises; Rust: `set` bails, `get` returns None). That is equivalent at the call sites.

### R5-6 (low, edge): `flush_all` is not retried in Dalli; Rust retries
- Dalli client.rb:155-158 calls `s.request(:flush, …)` directly. A socket failure on an existing connection (for example memcached restarted since the last op) raises NetworkError to the caller. That happens at constants.rb:374, which aborts the script or server start.
- Rust cache.rs `flush_all` → `mc::call` loops (reconnects after the first failure) and succeeds.

### Status changes of earlier findings
- **02 #17 / r2/02 row 17 (version_of UTC): close as NOT A DIFFERENCE** (S-24).
- **r2/18 F2: reopened as R5-1.**
- **r2/18 N4 and r4 D2: corrected** (R5-2 replaces the "aborts" claims; the octal case stands).
- **r4/D D1 (raise vs warn): confirmed and still open** in fec02d6 (cache.rs `set`).
- **07-quest F2 ("memcache down → no limit"): wrong premise.** Dalli raises; Rust propagates the error the same way.

## (C) Residual gaps
- The SQLite C library was not downloaded. The NUL-truncation and affinity rules (leading/trailing spaces, real→integer when lossless) are from SQLite's documented behaviour.
- kgio is not in the Gemfile, so the TCPSocket fallback path of Dalli's socket.rb was assumed.
- Marshal failure in R5-1 was inferred from object contents (Mutex, SQLite3::Database, Logger/File inside `@db`) and the absence of any `_dump`/`marshal_dump` in Sequel. It was not executed.
- Whether achievements 528-534 can still be active depends on DB data. Their event windows may be past, so reachability in production is data-dependent.
- Watch `@act_command` and the other plain-data cache values were assumed marshalable (Integers, Strings, Arrays).
- Rust callers of `cache::get` were spot-checked for `?` propagation, not audited one by one.
