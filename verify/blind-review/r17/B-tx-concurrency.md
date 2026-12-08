# Round 17 B: transactions and concurrency

Tree: `rb` = rust-backend fd2d3b3. Ruby: app/server. Read only. Blindness rules followed. Parity claims in Rust comments were ignored.

I confirmed library behaviour from the gem sources in scratchpad/gemhome (sequel-4.49.0) and the cargo registry (sqlx-core/sqlx-sqlite 0.8.6).

## (A) Sites traced

### A1. Explicit transactions in Ruby (all 4) and in Rust

| Ruby site | Inside the block | Rust counterpart | Status |
|---|---|---|---|
| model/avatar.rb:2573 `PaymentLog.db.transaction` (get_real_money_item) | per log: `lock!` (a no-op on SQLite: shared/sqlite.rb:842), `refresh`, `return if END` (a non-local return **commits**, transactions.rb:235), `item_got`, `num.times real_money_item_to_item`, `ret.push` | live_avatar_money.rs:456-470 `transaction_begin` / `give_real_money_items` / `transaction_end` (db/mod.rs:115-128) | Block contents are the same (r04 #6 and 05 F9 are **FIXED**). The commit-failure path differs: **T1**. The pool's connection recycling differs: **T2**. |
| script/delete_rental_card.rb:46 | dataset UPDATE | the script dies first at the missing `sql_create.rb`, in both versions (unlight-admin.rs:79) | same |
| script/debug_item_ins.rb:47 | `ItemInventory.import` in slices (Sequel SQLite `default_import_slice` = 500, joined into the outer transaction) | scripts.rs:226-238 `pool.begin()`, one INSERT per row | same final state |
| script/ranking_event_reward.rb:139 | imports | unreachable in Ruby (`exit()` at :49/:81 comes first); Rust stops before it too (scripts.rs:290) | same |

Implicit Ruby transactions: every `Model#save`, `save_changes` and `destroy` runs in its own transaction (`use_transactions` true, r5 S-19). For a single UPDATE, Rust's autocommit gives the same result. The model hooks that write other rows inside such a transaction:
- `Avatar.after_create` (avatar.rb:109): creates the Binder deck. Nothing fails in practice, so there is no difference.
- `CharaCardDeck.before_destroy` (chara_card_deck.rb:55-61): moves the cards, then refresh, then the DELETE. Covered in **T3**.

Rust-only transactions:
- db/mod.rs:146-160 `ensure_models`: one `BEGIN IMMEDIATE` per model file at startup. See **T4**.
- scripts.rs:167 `delete_all_cpu_data`: the destroy transaction is the same as Sequel's destroy.

### A2. In-process interleaving (EventMachine vs tokio)

- `REACTOR` mutex (net.rs:464) is held for:
  - every read callback (`lock_reactor`, net.rs:543 / 785);
  - every timer (`net::reactor()`, used by all 19 `tokio::spawn` timer tasks: ticks.rs:114, lobby.rs:97, … watch.rs:1435);
  - unbind (net.rs:845).

  `reactor()` and `lock_reactor` also wait for `settled()`, so the control messages from the previous callback finish first.
- Control messages (PushOut with `Ack`, DuelTick/AiTick/CheckSec with oneshot) are awaited by the sender. The others (KeepAlive, Send, chat Damage/Hp) only queue packets.
- The runtime is multi-threaded (`#[tokio::main]`), but control handlers that run in parallel touch only their own send buffers.
- Every service-state access goes through the service's `tokio::Mutex`.
- **Result:** I found no Rust path that yields to another connection between a read and a write where EventMachine could not. That includes the open `get_real_money_item` transaction: no other connection's statements can join it, because the reactor is held for the whole method. No finding.
- The single-connection pool (db/mod.rs:40, `max_connections(1)`) matches Sequel's one connection.
- sqlx resets every statement when the statement drops (sqlx-sqlite execute.rs:126-129), so no SHARED lock lingers.

### A3. Cross-process and cross-connection read-modify-write

| Shared row / sequence | Ruby | Rust | Status |
|---|---|---|---|
| avatar gems/exp/quest_point (`set_gems`, `set_exp`, `set_quest_point`) | refresh, then `+=`, then save_changes of the changed column | live_avatar_duel.rs:27/87, achievement.rs:2244: refresh, then the same arithmetic, then a write only on change | same |
| deck exp/level (`set_duel_deck_exp`) | `duel_deck` refreshes and reloads, then `+=`, then save | live_avatar_duel.rs:~95: fresh SELECT, then write only on change | same |
| ProfoundInventory damage/score/chara dmg (raid) | refresh, `+=`, save_changes (changed columns only) | profound.rs:1262-1333: refresh plus snapshot-diff `save_changes` | same (11 N5 A→B→A caveat stays) |
| Profound (shared by all raiders): battle/finish/vanish/set_losstime/set_defeat_avatar_id | in-memory guard, then save_changes of changed columns | profound.rs:530-617: same guards, explicit columns, no-op when unchanged | same |
| Boss buffs (`prf_#{id}_buffs`, memcached get-then-set) | non-atomic get/set | same get/set order | same (the lost-update race exists in both) |
| Boss HP / damage logs | INSERT-only `profound_logs`, sum on read | same | same |
| Event quest clear_num (`inc_quest_clear_num`) | fresh SELECT of the inventory (`get_avatar_event` has no cache), then `x + i`, then save | live_avatar_quest.rs:704: `SET quest_clear_num = quest_clear_num + ?`, then a re-read for the packet | Differs only inside a cross-process race window of a few ms: **T6** |
| Friend links (create/confirm/delete/block) | check, then insert/update/destroy; destroy/update raise when the row is gone | social.rs:438-531: check, then insert/update/delete with no row check | **T3** |
| Deck delete | destroy in a transaction; before_destroy refresh; DELETE must hit 1 row | live_avatar.rs:416-429, 824-835: no transaction, no row check | **T3** |
| CPU deck rebuild at startup (Game, Quest, Raid, Watch run it concurrently) | `complete_destroy`: per-card `destroy` (must hit 1 row), `refresh`, `destroy` | duel_load.rs:585-588 dataset DELETEs; duel_load.rs:594+ | **T5** |
| Total rankings (`update_ranking`, `all_cache_delete`, per-process `@total_ranking_str_set`) | as described | ranking.rs:56-58, 168-185 (per-process STR_SET), ranking_update.rs (whole-row `save`) | same |
| Weekly ranking `w.save` (whole row) | Sequel `save` writes every column | ranking_update.rs:79-96 writes every column plus the model cache delete | same |
| Player login/logout, auth bits | save_changes | changed columns only (r2/01 F3 fixed) | same; known M16 residue elsewhere |
| Avatar columns written unconditionally or stale by other Rust saves | — | — | known (SUMMARY M16, 06 #6, 07 F10); not re-reported |
| Stale Ruby association caches vs fresh Rust reads | — | — | known (04 #16); not re-reported |

## (B) Findings

Findings are ordered with client-reachable ones first. None is a normal-play, single-connection difference: every one needs concurrency, an operator action or a database failure.

### T3 (medium/low, CONFIRMED in code; triggering needs concurrency): Sequel raises `NoExistingObject` when an UPDATE or DELETE hits no row. Rust never checks, and its deck destroy has no transaction.

Ruby:
- sequel-4.49.0 model/base.rb:886 sets `@require_modification = ... @dataset.provides_accurate_rows_matched?`. That is `true` for SQLite (dataset/features.rb:19; shared/sqlite.rb does not override it).
- base.rb:2076 (destroy): `raise(NoExistingObject, "Attempt to delete object did not result in a single row modification ...") if require_modification && n != 1`.
- base.rb:2312 (save_changes / save): `raise(NoExistingObject, "Attempt to update object did not result in a single row modification ...") if require_modification && n != 1`.
- `destroy` runs `before_destroy` and the DELETE in one transaction, so the raise rolls the hook's writes back.

Rust: of all the UPDATE and DELETE statements, only live_avatar_quest.rs:840 checks `rows_affected()`. Relevant sites:
- live_avatar.rs:824-835 `destroy_deck`: card UPDATEs, then `DELETE FROM chara_card_decks WHERE id = ?`. No transaction and no count check. Ruby's `before_destroy` also does `refresh` (chara_card_deck.rb:60), which raises when the deck is gone.
- social.rs:477 `UPDATE friend_links SET friend_type …` (Ruby `change_type` → save_changes, friend_link.rb:196-203) and social.rs:498 `DELETE FROM friend_links` (Ruby `li.destroy`, friend_link.rb:189).

The only rows the servers delete are decks and friend links (I grepped for destroy/delete in model/ and controller/), so those are the reachable sites.

Scenarios:
- **Friend links.** Player A accepts B's request (`confirm_friend_link`) on one Lobby process while B deletes or blocks A on another. If B's DELETE lands between A's SELECT and UPDATE:
  - Ruby raises `NoExistingObject` inside A's handler: the error path, and no success packet.
  - Rust's UPDATE hits 0 rows and A is told the confirm succeeded, although no link exists.
  - Likewise, two simultaneous deletes of the same link: Ruby raises in the second handler; Rust returns `true` in both.
- **Decks.** A deck row deleted by another connection between `chara_card_decks` being loaded and `destroy`:
  - Ruby rolls back the card moves and raises.
  - Rust moves the cards to the binder, deletes nothing and reports success.

Confidence:
- In code: CONFIRMED.
- Reachability: LIKELY only under a cross-process race (window of a few ms). With a single connection, every Ruby path reloads the links or decks right before the write.

### T5 (medium, LIKELY, operator/startup): the concurrent CPU-deck rebuild at server start kills Ruby processes that Rust keeps running

- Ruby chara_card_deck.rb:135-142 `complete_destroy`:
  ```ruby
  self.card_inventories.each do |c|
    c.destroy
  end
  refresh
  self.destroy
  ```
  It runs from `initialize_CPU_deck` (:254-276), which is called in `setup` of gameserver.rb:22, quest_server.rb:21, raid_server.rb:21 and watchserver.rb:22. `setup` runs inside `EM.run` with no rescue (game.rb:43-44), so an exception ends the process.
- Rust duel_load.rs:585-588:
  ```rust
  sqlx::query("DELETE FROM card_inventories WHERE chara_card_deck_id = ?")...
  sqlx::query("DELETE FROM chara_card_decks WHERE id = ?")...
  ```
  These are dataset deletes: no per-row check, no refresh.
- Scenario:
  1. An operator changes `cpu_card_datas`, or duplicate `Monster: n` decks are left over from an earlier simultaneous start, where every process created its own deck.
  2. The Game, Quest, Raid and Watch servers are started together, as the start script does.
  3. All four read the same deck and card lists and delete them.
  - **Ruby:** a process whose `c.destroy`, `refresh` or `self.destroy` hits a row another process already removed raises `Sequel::NoExistingObject` / "Record not found" and exits at boot.
  - **Rust:** all four start, and each leaves its own new `Monster: n` deck. The duplicates also occur in Ruby for the processes that survive.
- Confidence: CONFIRMED in code; the trigger is LIKELY whenever servers start simultaneously and the CPU decks need rebuilding.

### T1 (medium, CONFIRMED in code; rare trigger): a failed COMMIT leaves Rust's transaction open on the process's only connection. Sequel rolls it back.

- Ruby sequel-4.49.0 database/transactions.rb:235-246: when `commit_or_rollback_transaction` raises (for example `SQLite3::BusyException` after `busy_timeout` 5000 ms, while another process keeps a SHARED lock and COMMIT cannot get EXCLUSIVE), Sequel converts the error to `DatabaseError`, then runs `rollback_transaction(conn)` and raises.
- Rust db/mod.rs:123-128:
  ```rust
  if began {
      sqlx::query(if r.is_ok() { "COMMIT" } else { "ROLLBACK" }).execute(pool).await?;
  }
  ```
  A COMMIT error returns through `?` with no ROLLBACK. The transaction stays open on the single pooled connection (sqlx's on-release `ping` does not roll back, pool/connection.rs `return_to_pool`). Every later statement of every connection in that process then runs inside the uncommitted transaction, which keeps its RESERVED/PENDING lock:
  - other processes' writes and new readers wait and then fail with BUSY;
  - the next `get_real_money_item` fails at `BEGIN` ("cannot start a transaction within a transaction");
  - everything written since is lost when the process ends.
- Ruby: the one request raises, its writes are rolled back, and the server carries on.
- Trigger: a Lobby login with a paid PaymentLog, while another process (a long ranking or backup script, for example) holds a read lock longer than 5 s.

### T2 (low, CONFIRMED in code, timing-dependent): sqlx recycles the server's only connection every 30 minutes, even in the middle of `get_real_money_item`'s transaction

- sqlx-core 0.8.6 pool/options.rs:161 defaults `max_lifetime: Some(30 min)`. db/mod.rs:52-63 does not override it.
- `return_to_pool` closes a connection older than that when it is returned, after any statement.
- `transaction_begin` / `give_real_money_items` run each statement through the pool. If the 30-minute mark passes while the transaction is open, the connection is closed and SQLite rolls back what was done so far. The remaining statements then autocommit on a fresh connection, and the final `COMMIT` fails with "cannot commit - no transaction is active".
- Result: depending on where the cut fell, `payment_logs` and the granted items are partly committed and partly rolled back (for example, items granted while the log stays PAYED, so they are granted again at the next login). The handler then gets an error instead of the reward list.
- Sequel keeps one connection forever, so this never happens in Ruby.
- The same recycling is harmless outside transactions: the pragmas are re-applied in `connect_with`.

### T4 (low, CONFIRMED): startup takes one `BEGIN IMMEDIATE` write lock per model file; Ruby takes none

- Ruby, for each model, `if !(X.table_exists?) X.create_table` (for example friend_link.rb:37-38) and its `alter_table` adds, all without a transaction.
- Rust db/mod.rs:146-160 wraps each model's check-and-create in `BEGIN IMMEDIATE … COMMIT`.

Two effects:
- **(a) A Rust fix of a Ruby race.** Two Ruby servers started together on a fresh or old-schema database can both see a table or column missing. The second `CREATE TABLE` / `ALTER TABLE ADD` then raises at `require 'unlight'` and that process dies. In Rust both start.
- **(b) The reverse.** Rust needs a RESERVED lock about 90 times at every start, even when nothing needs creating. A Rust server started while another process holds a write lock for more than 5 s (an operator script, or the stuck transaction of T1) fails at start with SQLITE_BUSY. Ruby's `table_exists?` only reads, and would start.

### T6 (very low, race-only): event `quest_clear_num` is incremented atomically in Rust; Ruby does read-then-write

- Ruby avatar.rb:3717-3736 and event_quest_flag_inventory.rb:55-58: `self.quest_clear_num = self.quest_clear_num + i; save_changes` on a freshly selected row. The packet value is that in-memory sum.
- Rust live_avatar_quest.rs:704-716: `SET quest_clear_num = quest_clear_num + ?`, then a re-read for the packet.
- The same avatar finishing event-map battles on two Quest server processes within the same few ms:
  - Ruby can lose one increment, and each client sees its own sum.
  - Rust keeps both increments, and the packet shows the combined value.

## (C) Residual gaps

- `UNLIGHT_MEMCACHE=sqlite` mode (cache.rs:26-34), not the default: cache sets and deletes go through the game database's single connection.
  - Inside `get_real_money_item`'s transaction they are rolled back on error and stay invisible to other processes until COMMIT. Memcached operations in Ruby are never transactional.
  - Cache writes can also hit SQLITE_BUSY, which memcached never does.
  - Only the effect on the real_money_item model-cache fill was checked: harmless.
- MySQL (`STORE_TYPE` mysql in constants.rb:391) was not considered. There `provides_accurate_rows_matched?` is false, which would change T3 and T5. The deployment reviewed in earlier rounds is SQLite.
- The CPU player creation race at simultaneous start (`Player.get_cpu_player` vs `cpu_avatar_id` with the `cpu_player` cache) was not traced.
- What a TERM signal does in the middle of the `get_real_money_item` transaction (trap context, Sequel pool Mutex vs `trap_check` pending) was not traced.
- The per-site list of stale or unconditional Rust avatar-column saves is not repeated here (known M16, 06 #6, 07 F10).
- The quest-server deck status write on a deck the Lobby deleted (avatar.rb:3289 save_changes on a stale association → NoExistingObject in Ruby; Rust `deck_at` re-reads) falls under T3 plus the known 04 #16. Its reachability depends on whether `chara_card_decks` was refreshed since quest start, which I did not prove.

## Counts

- Sites: 4 Ruby explicit transactions plus 2 Rust-only ones, 19 timer tasks plus every read/unbind path for reactor serialization, and 14 shared-row RMW families.
- Findings: 0 high, 3 medium (T3, T5, T1), 2 low (T2, T4), 1 very low (T6). None is reachable in normal single-connection play.
- Status of earlier findings: r04 #6 / 05 F9 (`get_real_money_item` without a transaction or re-check): FIXED.
