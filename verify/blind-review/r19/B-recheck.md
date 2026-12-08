# Round 19 B: recheck of r17/r18 at rust-backend c1f8c60, and review of the diff 52236e9..c1f8c60

Tree: `rb` = c1f8c60. Ruby: app/server. Read only. Blindness rules followed: no tests, md files, tools/compare, tools/legacy, fixtures or git log were read. Rust comments that claim parity were ignored. Library behaviour was checked against scratchpad/gemhome sequel-4.49.0.

## Scope and coverage

`git diff 52236e9 rb -- server-rs/crates` has 26 files and 87 hunks.

- About 50 hunks only wrap an existing UPDATE or DELETE in `require_one`, `require_one_sqlx` or `exec_one`. These are the per-site "raise when save/destroy misses its row" checks, which belong to the other reviewer. I did not judge them one by one. I did check the helpers themselves (db/mod.rs: `n != 1` → bail with Sequel's message shape).
- I read every other hunk against Ruby:

| Rust hunk | Ruby | Status |
|---|---|---|
| db/mod.rs:54-57 `max_lifetime(None)`, `idle_timeout(None)` | Sequel keeps its single connection for the whole process | same (T2 fixed) |
| db/mod.rs:127-139 `transaction_end`: COMMIT error → ROLLBACK → return the COMMIT error | transactions.rb:236-247: commit fails → `rollback_transaction` → `raise e4` | same (T1 fixed). The block-error path has a pre-existing nuance, see **B19-2** |
| db/mod.rs:142-165 `require_one*`, `exec_one` | base.rb:2076 / 2312 `n != 1` raise | helpers OK; the call sites are out of scope |
| db/mod.rs:183-193 `ensure_models` without BEGIN IMMEDIATE | `create_table unless table_exists?` and `alter_table` adds, no transaction | same (T4 resolved both ways) |
| main.rs:90-97, 127-224 `load_master` at boot plus `set_master` (game/quest/raid/watch.rs) | feat.rb:623, passive_skill.rb:113, charactor.rb:80 and event_card.rb:126 run at `require 'unlight'` | values: same (N2 fixed for the 4 duel servers). Scope differs: **B19-1** |
| db/duel_load.rs:586-615 `complete_destroy`: per-card `exec_one` DELETE, refresh, then refresh + DELETE in a transaction | chara_card_deck.rb:135-141, before_destroy :54-60 | same (T5 fixed); see notes |
| db/live_avatar.rs:826-849 `destroy_deck` in a transaction, per-card `exec_one`, refresh, `exec_one` DELETE | before_destroy :54-60 inside `destroy`'s transaction | same (T3 deck part fixed). `deck_id == binder_id` skip is unreachable (index > 0) |
| db/social.rs:477, 498 `exec_one` | friend_link.rb change_type/save_changes, `li.destroy` | same (T3 friend part fixed) |
| db/live_avatar_quest.rs:665-695 `quest_map_clear` on the loaded row, only changed columns, `require_one` | event_quest_flag_inventory.rb:72-76 | same |
| db/live_avatar_quest.rs:704-729 `inc_quest_clear_num`: read, `cur + i` written and sent | :55-59 | same (T6 fixed) |
| db/live_avatar_quest.rs:747-763 `set_deck_status(id, was, status)`, plus callers :990, :1033, :1165 and live_avatar_profound.rs:145 | `deck.status = x; save_changes` (no write when unchanged; a NULL status is written) | same (`deck_at` maps NULL to i64::MIN, so it is written) |
| db/live_avatar_profound.rs:363-376 `send_profound_friends` | avatar.rb:2069-2083 (`Player[...]`, `current_avatar` → `Avatar.new` with a nil id) | same (N1 fixed) |
| db/achievement.rs:1822-1826 created-days floor in microseconds | achievement.rb:2114 `(now - created_at).divmod(86400).first` (Float, floors) | same (time F1 fixed; differs only below 1 µs) |
| db/achievement.rs:2874-2891 `all_clear_body`: refresh raises when the row is gone; a nil body is also written | avatar_apology.rb:65-69 | same |
| services/matching.rs:208, 462-536, 560-580, 1668-1673: channel boot, check_boot, update_count and shut_down via changed-column `save_changes` | channel.rb boot/shut_down/update_count, match_controller.rb:35-55, matchserver.rb:61-85 | same. `state = 0` is DSS_OK (common_constants.rb:1037); `ChannelRow.state` is now an Option, so NULL is not DSS_DOWN, as in Ruby |
| services/lobby.rs:334, scripts.rs, others | require_one only | out of scope |

## (A) Status of r17 and r18 findings at c1f8c60

### r17
| Id | Status | Evidence |
|---|---|---|
| T1 failed COMMIT without ROLLBACK | **FIXED** | mod.rs:131-135 |
| T2 sqlx max_lifetime | **FIXED** | mod.rs:56-57 (`max_lifetime(None)`, `idle_timeout(None)`) |
| T3 UPDATE/DELETE hitting no row | **FIXED** for the sites T3 named: social.rs confirm and delete, and live_avatar.rs `destroy_deck`, now transactional with a rollback. The other sites are for the other reviewer. The r17 residual (quest deck-status write on a deck deleted by the Lobby: Rust's `deck_at` re-reads and returns ERROR_NOT_EXIST_DECK, while Ruby's stale association raises) is still unproven and unchanged. |
| T4 BEGIN IMMEDIATE per model at boot | **FIXED** (CHANGED back to Ruby's form). Both effects are gone: the Ruby boot race is reproduced again, and no write lock is taken. |
| T5 CPU deck rebuild race | **FIXED**: per-row deletes with a row check, plus refresh and a transactional destroy, as in Ruby. The note below covers a remaining window. |
| T6 atomic `quest_clear_num` | **FIXED** (read, then write `cur + i`) |
| cache N1 `get_friend_prf` key | **FIXED** |
| cache N2 boot-time master tables | **FIXED** for Game/Quest/Raid/Watch. New scope difference: B19-1 |
| time F1 created-days floor | **FIXED** |

### r18
| Id | Status | Evidence |
|---|---|---|
| N18-1 `ruby_hex_float` with `_` | **STILL OPEN** (achievement.rs:222 not touched) |
| N18-2 `param1_value` panic kills the 5 s ladder timer | **STILL OPEN** (combine.rs:139/142 still panic; matching.rs:423-455 timer has no catch_unwind) |
| N18-3 duel-start raise skips `pump` | **STILL OPEN** (raid/game/quest.rs only gained `set_master`) |
| E1 `LiveAvatar.row` vs `pending_row` desync | **STILL OPEN** (no sync change in the diff) |
| E2 quest duel stored late | **STILL OPEN** (quest.rs unchanged apart from `set_master`) |
| E3 data `do_login` event flag set early | **STILL OPEN** (data service not in the diff) |
| E4 watch duel recorded late | **STILL OPEN** (watch.rs only gained `set_master`) |
| packet F1 deck rename with NUL | **STILL OPEN**: live_avatar.rs:395-408 `update_deck_name` still binds the name without `sql_literal_check`. The only change is the added `require_one`. |
| packet F2 nil session_key pack | **STILL OPEN** (protocol crate not in the diff) |
| packet F3 Float ≥ 2^63 packed into int | **STILL OPEN** (protocol crate not in the diff) |
| state-lifetime F1 shutdown logout order | **STILL OPEN** (net.rs not in the diff) |
| state-lifetime F2, F3, F4 | **STILL OPEN** (services not changed there) |

Totals:
- r17: 9 items. 9 FIXED (T4 counted as fixed by being changed back), 0 still open.
- r18: 15 items. 0 fixed, 15 STILL OPEN.

## (B) New findings

### B19-1 (low, CONFIRMED in code; operator data): the boot-time master load runs only in the 4 duel servers; Ruby builds these sets in all 13 servers, so bad feat data kills every Ruby server at boot but only 4 Rust ones

- **Ruby.** Every server entry file runs `require 'unlight'`: authentication.rb:31, lobby.rb:30, data_lobby.rb:29, matching.rb:36, chat.rb:30, game.rb:35, and the rest. unlight.rb:62-66 and :93 load event_card.rb, feat.rb, passive_skill.rb and charactor.rb, whose class bodies run `Feat.all.each { … instance_eval(e) }` (feat.rb:186-240) and the other `@@…_set` builders. A raise there, such as the generated checker source failing for a feat row, stops `require 'unlight'` in every process: Auth, Lobby, Data, Match, Chat, GlobalChat, RaidData, RaidRank, RaidChat, Game, Quest, Raid and Watch.
- **Rust.** main.rs:90-97:
  ```rust
  let master = match args.service {
      ServiceKind::Game | ServiceKind::Quest | ServiceKind::Raid | ServiceKind::Watch => {
          Some(std::sync::Arc::new(db::duel_load::load_master(&pool).await?))
      }
      _ => None,
  };
  ```
  `load_master` bails on, for example, a feat with a NULL `feat_no` (duel_load.rs:58). Only the 4 duel servers stop. The other 9 start normally.
- **Reverse direction.** `load_master` also reads tables that Ruby does not read at boot: `action_cards`, `reward_datas`, `chara_cards` 1..1000 (decoding `name` as a String) and `charactors.name`. Online these are only offline fallbacks (live.rs:66-251 reads the cache). A sqlx decode error in them, such as a non-UTF-8 `chara_cards.name`, now stops a Rust duel server at boot, where Ruby starts. LIKELY unreachable with sane data.
- **Effect.** With broken feat master data, Ruby is fully down, while Rust keeps login, lobby and the other non-duel servers up. With sane data there is no difference.

### B19-2 (very low, log/error text only; pre-existing line inside a changed hunk): a failing ROLLBACK replaces the block's error in Rust; Sequel swallows it and raises the original

- **Ruby.** transactions.rb:226-232:
  ```ruby
  rescue Exception => e
    begin
      rollback_transaction(conn, opts)
    rescue Exception => e3
    end
    transaction_error(e, ...)   # re-raises e
  ```
- **Rust.** mod.rs:136-137: `sqlx::query("ROLLBACK").execute(pool).await?;` returns the ROLLBACK error and drops `r`'s error.
- **Trigger.** SQLite has already rolled the transaction back by itself, for example after SQLITE_FULL, IOERR or NOMEM in `get_real_money_item`, `destroy_deck` or `complete_destroy`. ROLLBACK then fails with "no transaction is active".
- **Effect.** The logged message differs ("cannot rollback" instead of the real cause). Both sides abort the request, so control flow is the same.

### Notes (not counted)

- **`transaction_begin` always sends `BEGIN`.** Unlike Sequel's reuse of an open transaction, a nested call would fail with "cannot start a transaction within a transaction". I checked the 3 callers (`get_real_money_item`, `destroy_deck`, `complete_destroy`). None runs inside another: deck items create decks and never destroy them. UNREACHABLE.
- **`complete_destroy`'s transactional destroy.** Unlike Ruby's `before_destroy`, it does not reload `card_inventories` and move leftovers to the CPU avatar's first deck. All cards were deleted one step earlier, and no other process inserts cards into an existing `Monster:` deck (`create_cpu_card` targets the inserting process's own new deck). UNREACHABLE.
- **T5 remaining window.** Ruby's check phase (`check_CPU_deck` → `deck.cards_id` → `refresh` plus per-card `refresh`) also raises when a concurrently starting server has already removed the deck or a card. Rust's `deck_cards_id` / `deck_slot_ids` (duel_load.rs:542-581) never check existence and fall through to `complete_destroy`, which then raises on the missing rows. So in both versions some racing process dies, but which process dies, and at which step, can differ. Very low; not reported as a finding.

## Coverage stats

- 87 hunks in the diff. About 50 are require_one-only and were left to the other reviewer, apart from checking the helpers. I reviewed the remaining 37 hunks against Ruby: 0 not found and 0 unreviewed.
- 24 earlier findings rechecked: r17 had 9 (all FIXED) and r18 had 15 (all STILL OPEN).
- New findings: 2, B19-1 (low) and B19-2 (very low). None is high or medium.
