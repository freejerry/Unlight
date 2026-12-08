# Round 6, area C: achievement cache Marshal dispute (R5-1), R5-2, D1, and changed hunks in achievement.rs / cache.rs / scripts.rs / rule

## Verdict on the disputed point (R5-1)
**The rewriter is right. R5-1 is REFUTED. Rust (rb 1990ea3) now matches Ruby on both paths.**

- Sequel clears `@this` after every UPDATE that actually runs:
  - 4.49.0 base.rb:2059-2063 `_after_update` sets `@this = nil`, called at base.rb:2253 right after `_update_columns`;
  - 4.0.0 does the same inline at base.rb:1623.
- `refresh` memoises `@this` (base.rb:1781 → `this`, base.rb:1954-1965).
- So the object can be marshalled unless a `refresh` (or another `this` call) happened after the last UPDATE that wrote something.
- R5 missed `_after_update`. Its claim was inferred and never executed (R5 section C admits this).

### The Ruby code paths
| Path | Ruby | State at `CACHE.set` | Marshal | Dalli result |
|---|---|---|---|---|
| a) `achievement_check` → `cond_check` → `event_point_check` with `add_point > 0` | avatar.rb:4258 `ai.refresh`; :4260 `ai.achievement.cond_check(self,no,ai,card_list,point)`; achievement.rb:250-251 calls only `if add_point > 0`; :2126-2129 `inv.progress += point; inv.save_changes; CACHE.set(...)` | `point > 0`, so `progress` always changes and the UPDATE runs, so `@this` is nil | OK | stored (`true`) |
| b) `cleared_achievement_progress_update` → `progress_update` → `event_point_check` with point = 0 | avatar.rb:4043 `ai.refresh`; :4048 `ach.progress_update(self,false,ai)`; achievement.rb:278-284 calls with the default `point = 0` | `progress += 0` changes nothing, so `save_changes` is a no-op (`modified?` false) and `@this` from the refresh survives | **TypeError** | MarshalError, logged, `false`; the key is not written |
| c) `event_point_cnt_check`, cache miss | achievement.rb:2141-2144 `avatar.get_achievement(v[0])` | there is no such method; `Avatar#method_missing` (avatar.rb:3001) calls `@event.send`, and `AvatarEvent < BaseEvent` (event.rb:189) has no `method_missing`. With a nil `@event`, `nil.send` also raises | n/a | NoMethodError raised before the set |
| d) `event_point_cnt_check`, cache hit | :2147-2149 `inv.progress = check_inv.progress; save_changes` | | | |

Path (b) only passes condition 528 when it is in `no` (`CONDITION_SET[528][2]` is false). Inventory state is not START there; `check_time_over?` runs after the refresh, and a time-over skips `progress_update`.

### Empirical reproduction
Setup:
- Environment: Ruby 2.7.8, sequel 4.49.0 (also re-run with 4.0.0), sqlite3 1.3.13 (built natively), dalli 2.0.5, and a real memcached 1.x on 127.0.0.1:21211. Private GEM_HOME: `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/gemhome`; 4.0.0 is in `.../gemhome40`.
- The models copy the app:
  - `AchievementInventory`: same schema, `many_to_one :achievement`, plugins schema, validation_class_methods and hook_class_methods (it has **no** caching plugin in the app), plus the `before_create`/`before_save` stamp hooks;
  - `Achievement`: caching plugin on the real Dalli client, `:ignore_exceptions=>true`;
  - `Avatar`: caching plugin, `one_to_many :achievement_inventories`.
- DB: `Sequel.connect("sqlite://...", :loggers=>[Logger])`, as in constants.rb:388.

Scripts and outputs:
- `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/marshal_r6/repro.rb`, output in `.../marshal_r6/output.txt`
- `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/marshal_r6/repro40.rb` (Sequel 4.0.0), output in `.../marshal_r6/output_sequel40.txt`
- `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/marshal_r6/repro_fail.rb` (path b through Dalli), output in `.../marshal_r6/output_fail.txt`

Marshal.dump in each reachable state (4.49.0; 4.0.0 is identical except that the error text is `can't dump File`):
```
1 fresh from avatar.achievement_inventories                    OK
2 fresh + ai.achievement (assoc cached)                        OK
3 after refresh                                                FAIL TypeError: can't dump anonymous class #<Class:...>
4 save_changes WITH changes (no refresh)                       OK
5 save_changes WITHOUT changes (no refresh) ret=nil            OK
6 refresh + progress+=5 + save_changes (event_point_check)     OK
7 refresh + progress+=0 + save_changes (progress_update path)  FAIL TypeError
8 refresh + achievement + save (achievement_check order)       OK
9 after refresh + marshallable!                                OK
10 assign equal value + save_changes                           OK
11 save (full) with changes                                    OK
12 'fresh from cache' (Marshal.load of a clean dump)           OK
13 cache copy + achievement access                             OK
14 cache copy + save_changes with changes                      OK
15 Achievement[528] via caching plugin                         OK
```
(`ivars` lists `:@this` after an UPDATE, but its value is nil.)

Dalli round trip (repro.rb, path a):
```
CACHE.set(achi_check_inv:1_528) returned true
CACHE.get(achi_check_inv:1_528) -> AchievementInventory
```
Path b (repro_fail.rb):
```
key before: progress=31
CACHE.set returned false
key after: progress=31 (unchanged object from earlier set)
dalli.log: ERROR -- : You are trying to cache a Ruby object which cannot be serialized to memcached.  (server.rb:277 serialize)
```
How Dalli handles it, in 2.0.2/2.0.3/2.0.4/2.0.5:
- `Server#set` calls `serialize` first (server.rb:155 in 2.0.2-2.0.3, :164 in 2.0.4-2.0.5), before any socket write.
- `serialize` rescues any Marshal error and turns it into `Dalli::MarshalError` (2.0.5 server.rb:276-283).
- `Server#request` rescues `MarshalError`, logs three error lines and returns `false` (2.0.5 :51-55; 2.0.2 :49-53).
- `Client#perform` retries only on NetworkError. So nothing raises, and an earlier value under the key is left in place.

### How the rewriter's wording compares
"Only fails to be stored when the save actually changed nothing" is accurate, with one condition: a `refresh` (or `this`) must have happened since the last UPDATE that wrote. Both reachable callers refresh first, so in practice it is exactly "the save changed nothing". A no-op save on an object that was never refreshed (state 5) would still marshal, but no caller reaches that state.

### Rust (rb) against these paths
| Path | Rust | Status |
|---|---|---|
| a | achievement.rs:1456-1461: `if add_point > 0 { add_progress; cache_check_inv }`; `cache_check_inv` (:826-833) sets `achi_check_inv:{avatar}_{ach}` = JSON progress, TTL 0 (Dalli `expires_in` defaults to 0, client.rb:277). `add_progress` raises on nil progress before the set, as `nil + point` does | SAME |
| b | :1416-1419: `progress("+")?` (raises on nil), with no cache write | SAME (the key keeps its earlier value in both) |
| c | :1671-1674: a miss bails "undefined method `get_achievement'" | SAME |
| d | :1675-1683: `set_progress(p)`, then `>=` | SAME. The `p.is_null()` branch is dead because `cache::get` filters nulls, but Ruby's stored progress is never nil either |

Remaining representation difference: Rust stores only the progress as JSON, and Ruby stores the Marshal of the whole object. Only `.progress` is read, so this is the old S6 format note and not a behaviour difference. Both lose the key at every server or script start (`CACHE.flush_all`, constants.rb:374), after which path c raises in both.

## (A) Status of earlier findings in this area
| Finding | Status | Evidence |
|---|---|---|
| R5-1 (Ruby never stores achi_check_inv) | **REFUTED / no difference**; Rust matches | above |
| r2/18 F2 (reopened by R5-1) | stays FIXED | above |
| R5-2 bp_ranking_reward "5005.0"/"5e3" aborts in Rust | **FIXED** | scripts.rs:414-419 `let wid = ruby_integer(&val).unwrap_or(hit)`. Ruby keeps the raw String, and INTEGER affinity stores the matched number, so `hit` is right ('5e3' → 5000). `@event` is nil in a script, so no event uses the raw `val` |
| r4/D D1 (>1 MB: Rust warned, Dalli 2.0.x raises) | **FIXED** | cache.rs:254-264 now bails with the Dalli text before contacting the server. Dalli 2.0.2 and 2.0.5 both raise DalliError (server.rb:284 / :293), which `request` re-raises, and the caching plugin's `cache_set` (caching.rb:116-118) has no rescue. The size basis is still JSON vs Marshal (old S6). The SQLite fallback now has the same limit (Rust-only path) |
| r4/D D2 (octal leading-zero input) | **FIXED** | `ruby_integer` now applies Sequel's `/\A0+\d/` forced-decimal rule, then Kernel#Integer prefix detection. " 010"/"+010" → 8, as in Ruby. " 08" → None → `hit` 8; Ruby keeps " 08", which SQLite stores as 8. Same |
| r4/D D3 (TG_OWN_CARD with no count in an apology) | **FIXED** (main part) | achievement.rs:2433-2434 passes `NIL_NUM`, and get_own_card bails only when an own card is found (:2058-2060), as `nil.times` does inside `unless own_card.nil?`. Sub-point still open (low): a 1-field item binds `level = 0` where Ruby filters `level IS NULL` (g(1).unwrap_or(0)). Neither normally matches |
| r4/D D4 (unsaved-avatar path always UPDATEs) | **FIXED** | :665-674 compares with the row value first. Cosmetic leftover: the UPDATE's `updated_at` uses `time::format(time::now())`, not `save_stamps`, and only the format and precision could differ |

## (B) Changed hunks reviewed (achievement.rs, cache.rs, scripts.rs, rule/entrant.rs, rule/trace.rs)
- **achievement.rs `set_progress_opt` for level/duel_win/quest_clear/quest_point (nil column):** Ruby assigns nil, `save_changes` writes NULL if the old value was non-nil, then `nil >= v` raises NoMethodError. Rust: same. level_check and duel_win_check compare with `v` and quest_point with `success_cond || v`. Same.
- **EVENT_DUEL_05 with a nil level:** Ruby avatar.rb:4387 `self.level > LOW...` raises. Rust bails. Same.
- **created_days_check with a nil created_at:** `now - nil` raises a TypeError before the progress is set. Same. Pre-existing, very low, not new: a `created_at` in the future by less than a day gives Ruby `Float#divmod` floor = -1 and Rust `num_seconds().div_euclid` = 0, because num_seconds truncates.
- **`avatar()` now reads `pending_row`/`mem_row`:** this moves toward Ruby reading `avatar.level` etc. from the avatar object. I did not trace every caller that sets `mem_row`, so how stale it can be compared with Ruby's object is unverified (residual).
- **progress_update `event_point_check`:** no cache write (path b). Same.
- **cache.rs:**
  - `check_key`: >250 namespaced key → ArgumentError. This matches Dalli 2.0.5 validate_key (client.rb:257-261), but Dalli counts `key.length` (characters) and Rust counts bytes. They differ only for a multibyte key held as a UTF-8 String, and whether such keys exist depends on how client strings are encoded (R5-5 area). No blank-key check, but every key has a prefix.
  - get/set/delete status handling now follows `generic_response` (1 → nil, 2/5 → false, others raise). Same.
  - `flush_all` uses a no-retry `call_once` with an alive check, like `Server#request` directly. R5-6 FIXED.
- **scripts.rs:** see R5-2 and D2.
- **rule/entrant.rs `nil_effect`:** Ruby entrant.rb:91 `@sword_ap[s] += w.sword_ap(ai)` raises when `WEAPON_EFFECTS[weapon_no]` is nil (the method returns nil). By then the hp/ap/dp ups and hit_points push for that slot have already happened in both. Rust panics at the same point, and net.rs:187 catches the panic per connection poll. Not traced further; the duel area owns the error handling.
- **rule/trace.rs:** a Nil value in a debug trace (tool only). No behaviour change.

## New findings
None of medium or high severity. Low notes only (all above): the D3 `level IS NULL` sub-point stays open, the `updated_at` stamp format in D4 is cosmetic, and the created_days floor is pre-existing.

## Coverage
- Disputed point: settled by execution in both Sequel 4.0.0 and 4.49.0 and through a real Dalli 2.0.5 + memcached round trip.
- Earlier findings re-checked: 7 (R5-1, R5-2, D1-D4, R5-6 in passing). FIXED 5, REFUTED 1, and 1 partly open sub-point (D3 lv).
- Changed hunks in the named files: all were read. 1 hunk (mem_row staleness) was checked at hunk level only.
