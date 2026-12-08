# Round 51 B: duel-engine open gaps from r50 A (items 1, 4, 11, 12, 13, 14, 15, 16, 37, 38, 39, 75)

**Code read.** I ran `git fetch origin rust-backend`, and FETCH_HEAD is **6b8ee76f38b153edd518f43679d7e3af8ae9042e**, the same tree as r50. I extracted it with `git archive` into `scratchpad/r51src` (both `app/server` and `server-rs`). The repo was not touched.

**Blindness.** I followed BRIEF.md: no tests/, fixtures, tools/compare or tools/legacy, no `*.md` under server-rs, no commit messages, no memory. I ignored parity comments in the Rust code.

**Ruby.** Ruby 2.7.8 (`LANG=C.UTF-8 ruby`). Scripts are in `review/r51/fmod.rb`. The census list is `review/r51/panics.txt`. I did not start any server this round.

## (A) Status per item

| # | Gap | Status | Basis |
|---|---|---|---|
| 1 | transform_of_fire ghost card in RULE_1VS1 | **CLOSED (unreachable, re-confirmed on data)** | See A.1 |
| 4 | nil-ivar crash paths (antiseptic, curse_care, locked_value, `Feat.pow(nil)`) | **CLOSED-same** | See A.2 |
| 11 | Float `%`: floor formula against fmod | **CLOSED-same** | See A.3 (5.5 M Ruby cases) |
| 12 | Feat body truthiness and array mutation | **CLOSED-same** for both sweeps done (A.4). OPEN only for a full 26k-line read | See A.4 |
| 13 | Ruby-message panics not individually verified | **CLOSED-same** for 46 more sites. 1 ordering difference found, UNREACHABLE | See A.5 |
| 14 | Recursion depth and mutual `damaged_event` | **CLOSED-same** | See A.6. Every hook enumerated; no unbounded recursion; deepest chain bounded by HP |
| 15 | Per-feat nil into packet fields | **CLOSED-same**. The engine-stall part stays the known r38 F1 | See A.7 |
| 16 | `droped_event` hooks | **CLOSED** (enumerated: 7, all on ActionCard, all ported) | See A.8 |
| 37 | Quest World installed before a failed start: duel/AI ticks | **CLOSED-same** | See A.9. Duel commands in that state are the known N20-1 |
| 38 | Quest/Raid after a failed renegotiation during a duel | **FINDING R51B-1** | See (B) |
| 39 | Game pump side order and cross-client order | **CLOSED-same (not observable)** | See A.10 |
| 75 | Event order inside model methods | **CLOSED-same** for the named methods (A.11). The remaining ~70 `@event` sites were not re-derived | See A.11 |

### A.1 Item 1: transform_of_fire

- **Owners of the creator passive.** Creator passive no 7 is `PassiveSkills.csv` id 7. `PassiveSkillInventories` gives it only to chara cards 20011 and 20020.
- **Where card 20020 appears.**
  - It appears only in `CpuCardDatas` row 10061 (ja), which is a one-card deck.
  - `CpuRoomDatas` (ja 75 rows, thai 30) never uses 10061, so no Game CPU duel (the only RULE_1VS1 CPU path, game_controller.rb:73-85) can carry it.
  - `ProfoundDatas` (all locales) never uses it either.
  - The hits in `TreasureDatas` 20011/20020 are treasure ids (a type-2 slot card with value 11/20), not chara cards. No shop, lot, combine or reward source gives chara card 20011/20020 to a player.
  - thai `CpuCardDatas` 20011/20020 are other rows (Izac decks with chara 11/20).
- **Rules by server.** Quest and Raid are always RULE_3VS3 (quest_controller.rb:173, raid_controller.rb:53).
- **Conclusion.** Rust's `unimplemented!` (passives.rs:80-82) and the ghost-hook difference (r3 R2) cannot be reached with shipped data. Unchanged.

### A.2 Item 4: nil-ivar crash paths

- **`@locked_value`** (counter_guard chara_card.rb:5692-5703, red_moon :11822-11833, the third copy :25464-25475).
  - Ruby sets it in the same branch as `@lock = true`, and `@lock` is set nowhere else. So `@locked_value` is never nil while `@lock` is truthy.
  - Rust keeps `lock` and `locked_value` as per-card cvars shared by the three feats (feats1.rs:423-441, feats2.rs:374-392, feats3.rs:4279-4295). This is the same sharing as Ruby's ivars on one CharaCardEvent.
- **`@curse_care_dead_line`.**
  - Ruby: `hit_point <= @curse_care_dead_line + dmg` evaluates `hit_point` and then raises NoMethodError on nil `+`. Nothing is written before that. In heal3, `@curse_care_actuate_ex || curse_care_hp_check` raises there too.
  - Rust: feats1.rs:94-97 panics before the comparison, also with no write first.
  - The raise point and the state before it are the same. Only the message differs.
- **`@antiseptic_sp_count`.** Ruby `nil >= 2` (chara_card.rb:12826) and Rust `.i()` (feats2.rs:803) both raise after the same `Feat.pow > 0` gate. Nothing is written before the raise.
- **`Feat.pow(nil)`.** Ruby `@@pow_set[nil]` raises `TypeError: no implicit conversion from nil to integer` (checked in Ruby). Rust `feat_pow` (feats.rs:48) panics. Every site sits behind `@feats_enable[X]`, which implies `@feats[X]`. My sweep of `use_feat_event(@feats[X])` without an `@feats_enable[X]` gate found 3 sites:
  - `curse_care_play_cutin`: called only inside gated bodies.
  - `use_trap_chase_feat_chain` and `use_panic_feat_chain`: gated by `get_feat_nos.include?`; the latter also checks `@feats[FEAT_PANIC].nil?`.
- **Conclusion.** The same raises at the same points. Reachability is moot.

### A.3 Item 11: Float `%`

Rust (num.rs:181-197) computes `a - b*floor(a/b)`. Ruby `flo_mod` uses fmod plus a sign fix.

**Ruby test** (`r51/fmod.rb`):
- Inputs: a = k/{2,4,8,16} for k in -200000..200000 step 7, and b in 1..12, as both Integer and Float. That is 5,485,728 pairs.
- Result: 0 value mismatches.
- The only difference is the sign of a zero result: Ruby gives `-0.0` for a negative multiple, Rust gives `0.0`.

**Float `%` sites in Rust:**
- feats3.rs:1769 `balance_life`: `td % n` with `td > 0`.
- feats3.rs:2702/2707 `three_thunder` / `four_comet`: `h % 3 == 0`, with `h > 0` filtered first.

Neither compares against the sign or prints the result, so the zero sign cannot show. Same.

### A.4 Item 12: truthiness and array mutation sweeps

- **Truthiness sweep.**
  - Every `if` / `unless` / `&&` / `||` on a bare ivar in chara_card.rb: 43 distinct ivars, of which 15 can hold a non-boolean value (0, [] or an Integer).
  - Ruby treats `0` and `[]` as true. I compared each with Rust:

| Ruby site | Rust | Verdict |
|---|---|---|
| `sword_avoid` 16102: `damaged_event(...) if @sword_avoid_foe_damage` with 0 | feats2.rs:1758 `as_num()` | Fires on 0 in both: same |
| `rumination` 17757: `if @feat_rumination_deal_list` | feats3.rs:1144 | Same |
| `feat_vine_distance` 22264: `&& == distance` | feats3.rs:3086, V equality | Same |
| `beggars_keep_card` | feats2.rs:937-946 | Same |
| `burning_tail_mode_pow` (Boolean) | feats3.rs:298/638 | Same |
| `big_bragg_pow` | `!@x \|\| @x < 4` path | Same |
| `@x && @x > 0` for `mutual_love_damage`, `hell_fire_feat_const_damage`, `great_vengence_const_damage`, `girasole_damage` | – | No truthiness question |
| `@feat_weasel_deff_card_list`, `@feat_collection_card_list` (Hash or nil), `@easing_feat_list`, `@skill_drain_target_chara_index` (0 is truthy, Rust matches `V::I`) | – | Same |

  - `V::truthy` (mod.rs:113) is false only for nil and false.
- **Array mutation sweep.** I searched for in-place mutators (`delete`, `delete_at`, `shift`, `pop`, `push`, `<<`, `concat`, `!` methods, `clear`, `insert`) called directly on an `owner.` / `foe.` / entrant accessor. There are 2 sites:
  - puppet_master (2842, `foe.battle_table.delete_at(rand(size))`) → passives.rs:1283-1289. Same rand bound, same element. Ruby's `return` on an empty table equals Rust's `break` here, because nothing follows the loop.
  - `steal_deal` (26240) → feats1.rs:47-62. Same, including the `[nil]` payload when the card is absent.
  - Copies such as `foe.cards.dup.sort_by{rand}` are iterated as copies on both sides.
- **Still open.** A line-by-line read of every feat body. The feat rounds 14-17 compared the bodies; these two mechanical sweeps found nothing.

### A.5 Item 13: Ruby-message panics

**Count at 6b8ee76.** There are 130 `panic!` sites in rule/*.rs and duel_ctrl.rs (list: `r51/panics.txt`). The rest of r8's ~230 are `V::i()`, `arr()` and `Num::of`.

**Re-verified this round** (not among r8's 40 or r38's 26). For each, I checked the raise point and the side effects before it against Ruby:

- **duel.rs:343 `determine_move`:** `nil * move_point` after `set_initiative` in both (multi_duel.rb:370-382). Same.
- **chara.rs:387 `on_buff`:**
  - Ruby raises in `check_exclusive_state` for poison ids, or in `state_adjust` (`nil.event`) for other ids.
  - Neither path writes anything before the raise. Rust raises first, with only the message differing. Same.
- **entrant.rs:**
  - :294 `current_weapon_bonus8` and :309/:321/:329 (`reset`/`set`/`add` weapon bonus): the same nil cases.
  - Ruby's `@default_weapon_bonus[cur][0][0,7] = [0]*8` grows that array to 10 elements. Only its first 8 are ever read (`set_current_default_weapon_bonus`, chara_card.rb:21117/21157). Rust's `[0;8]` gives the same values.
  - :172 `rset` and :452 the nil weapon effect: same.
- **feats3.rs:**
  - :3277/:3314 `RAMPAGE`/`SCRATCH_FIRE_DAMAGE_SET[pow]`: same. :3370/:3373 `third_step` on an empty range:
    - Under CONTROL, both raise before the message.
    - Otherwise both send `THIRD_STEP ""` and then raise.
    - `[x].sample` and `[].sample` consume no RNG in Ruby (checked); Rust `below(1)` and the empty guard match.
  - :378 and :1227 fox_zone: same. :3397 metal_shield `awcs`: same.
- **reward.rs:**
  - :530: `[OWN_CARD, get_own_card_id(lv), own_card_num*pow]`. `get_own_card_id` (with its rand) runs before the nil `*` in both.
  - :620 `@pl_cc.level + dec`: same.
- **deck.rs:**
  - :231 `STAGE_DECK[stage].each`: same.
  - :329/:331 `get_joker_card` (ActionCard::get_joker_card): same.
  - :160/:173: same.
- **override_feats.rs:** :90 (`chara_cards[nil]` in `reset_override_feats`), :107 and :116: same.
- **The rest:** event.rs:384/:390 (`delete_feat_hook` on a hookless rule), ai.rs:274 (`true.include?`), feats.rs:49/191/252/598, feat.rs:65/70/75/373-432 (master-data nil), live.rs:107/146/149/157/164/190/242/251, defs.rs:137, passives.rs:57, duel_ctrl.rs:199: same raise point. The Rust panic comes first in the same statement and no write sits between.

**One ordering difference, UNREACHABLE:** feats3.rs:2915-2918 `finish_skill_drain_feat_finish`.
- Rust panics on an out-of-range `skill_drain_target_chara_index` *before* `set_fe(SKILL_DRAIN, false)`.
- Ruby (chara_card.rb:21775-21777) sets `@feats_enable[FEAT_SKILL_DRAIN] = false` first and then raises on `nil.get_feat_ids`.
- The index is always `foe.current_chara_card_no` or nil (:21764), so it is never out of range. Not counted.

Total re-verified this round: 46 sites. Together with r8 (40) and r38 (26), that leaves no Ruby-message `panic!` in scope unread.

### A.6 Item 14: recursion depth

- **Hook enumeration.** I enumerated all hooked rules in `duel_events.json` (the same set as the Ruby `regist_event` rules).
  - **None** hooks `damaged_event` or `party_damaged_event`.
  - No model or rule code adds a listener to them (only controllers, for sends).
- **The only reentrant hooks:**
  - `determine_damage_event` (kirigakure, non-recursive: it only calls `off_feat_event` / `off_lost_in_the_fog_event`).
  - `healed_event` / `party_healed_event` (monitoring state, chara_card.rb:3987-4003). `use_monitoring_state_after_check` calls `foe.healed_event(heal_pt)`.
- **Monitoring ping-pong.**
  - It needs SPECIAL_STATE_MONITORING on both current cards at once. That means both sides used FEAT_MONITORING, which puts the state on the *foe* (:24431).
  - Each level heals by the actual HP gain of the previous level, which is capped at max HP. So the depth is bounded by the HP gap of player cards (tens of levels at most).
  - Rust models the same ivar overwrite (`cv` per card).
- **Conclusion.** No unbounded recursion exists. Ruby's SystemStackError (not a StandardError, so it kills the process; r8 item 40) and a Rust stack overflow are both unreachable. Rust sets no `thread_stack_size`, so it uses the tokio default, and the bounded depth fits. Not run.

### A.7 Item 15: per-feat nil into packet fields

- **`use_feat_event` with an absent feat** (Rust sends `V::Nil`, feats.rs:59): unreachable (A.2 sweep, 3 sites, all gated).
- **Every Rust site that can emit `V::Nil` into an event argument** (12 grep hits). Each is either filtered like Ruby or raises before any send in both:
  - in_the_fog `[player, nil]`: duel_ctrl.rs:1566-1572 skips it like duel_controller.rb:1502/1509.
  - AI `chara_change_action(nil)`: raises in `chara_change` in both, as r38 #16.
  - `use_passive_event(nil)` in `transform_of_fire`: A.1, unreachable.
  - `hell_fire` target: a cvar, not sent.
  - `on_feat` / `off_feat` with an absent feat: hooks exist only for the card's own feats.
  - `special_message` / `attribute_regist_message` with a missing key: r38 #12, unreachable.
- **Engine stall after a listener exception.** This is the known r38 F1. Its `droped_event` part is enumerated in A.8.

### A.8 Item 16: `droped_event` hooks

- **Where it fires.** `droped_event` is fired from entrant.rb:436 (`move_card_add`), :471 (`battle_card_add`) and :576 (`add_table`).
- **Hooks.** Its only hooks are 7 ActionCard rules on `"self"` (action_card_event.rb:86-126): occur_chance, heal, damage, cure, curse, chalice, poison. They are registered per card from `ACTION_EVENT_NO` (event_no 1-9, 11-17, 19).
  - event_no 10 (`occur_quick_event`) is the known init crash, in both.
  - No chara, feat, passive, trap or entrant rule hooks it, and no listener exists outside the controllers.
- **Rust.** deck.rs:22-35 has the same table and pow; deck.rs:510-537 has the same bodies. drop_table_cards (entrant.rs:698-706) uses an index loop that sees mutation, like Ruby `each`.
- **What Rust's F1 extra work can include.** In `move_card_add`, event_nos 11-15 and 17 return 0 before the drop (MOVE_RULE_EVENT_CARD_NO). So the extra work is occur_chance (1-5: draws and `dealed` frames), heal (6-8), cure (9), chalice (16: chalice + chance) and damage/virus (19), then `point_check`.
- **No new difference.** `battle_card_add` gets no client index (duel_controller.rb:48-59), so the nil-index variant of F1 does not exist for it.

### A.9 Item 37: Quest World before a failed start

- **Ruby.** `MultiDuel.new` joins `@@current_list` (multi_duel.rb:96) and starts the AI chain `one_to_one_ai` in the AI's own context (ai.rb:58 `create_context`). The chain's goal is `entrant.dead?`, it has an empty `think`, and it suspends.
  - `MultiDuel.update` → `event_resume` resumes nothing, because the duel context is empty before `three_to_three_duel`.
  - `AI.update` resumes `one_to_one_ai`, which suspends again. Neither tick has side effects.
- **Rust.** duel.rs:180-195 starts the same AI chain in ctx 1 (mod.rs:79-85).
  - `duel_update` (duel.rs:239) resumes ctx 0, which is empty. `ai_update` resumes ctx 1, with the same `dead?` goal (entrant.rs:758) and `think` → Nil (ai.rs:405).
  - `pump` returns at once while `ctrl` is None (quest.rs:608).
- **Conclusion.** Both are no-ops. Duel commands in this state are the known N20-1.

### A.10 Item 39: Game pump order

- **Per-client order.** game.rs:495-600 keeps each side's frames in generation order. Finish handlers run after both pre-finish queues. In Ruby, `@finish` is the last listener of `three_to_three_duel`, so the per-client order is the same.
- **Cross-stream cuts are modelled.**
  - A raising watch-cache write truncates the other queue at the recorded index (game.rs:519-553).
  - The encode-time nil is r38 F1, known.
- **Conclusion.** The interleaving across the two sockets cannot be seen by either client, and memcached writes happen in handler order. Not counted.

### A.11 Item 75: event order inside model methods

I re-derived these line by line:

| Ruby (avatar.rb) | Rust | What matched |
|---|---|---|
| `set_exp` :1496 | live_avatar_duel.rs:32-46 | refresh → `+=` (Integer typecast truncates) → `save_changes` only on change → `check_level_up` → `get_exp_event` |
| `check_level_up` :1505 | live_avatar_duel.rs:48-91 | energy_max, then energy against the new max, then level, then save, then `level_up_event`, then `invite_succeed` at the new level, then recursion |
| `set_gems` :1533 | live_avatar_duel.rs | – |
| `set_deck_exp` / `check_deck_level_up` (chara_card_deck.rb:516-536) | live_avatar_duel.rs:128-180 | NULL defaults, `deck_level_up_event` per level, then `get_deck_exp_event` |
| `get_treasures` :2249 | achievement.rs:2416-2455 | – |
| `get_own_card` | achievement.rs:2341 | – |
| `get_item` :1763 | achievement.rs:2522 | – |
| `get_slot_card` :1793 | achievement.rs:2555 | `slot_card_get_event` before `achievement_check` |
| `get_chara_card` :1830 | achievement.rs:2591 + 2903 | `achievement_check`, then `get_card_level_record_check`, then `chara_card_get_event` |

All the same. `achievement_check` via `ev_chain` stays as r9 left it. The other ~70 `@event` sites in avatar.rb were not re-derived here.

## (B) Findings

### R51B-1 (low; CONFIRMED by reading both sides; modified client; not run): after a failed renegotiation during a Quest or Raid duel, Ruby's duel plays on by phase timeouts and its finish handler writes the result; Rust drops the duel

**Ruby:**

1. **Failed negotiation.** On the Quest/Raid connection that is in a duel, the client sends a negotiation with an id that has no `players` row, or a body under 4 bytes.
   - ulserver.rb:153-176 sets `@player = Player[id]`, which is nil, and then calls `close_connection`.
   - `@avatar`, `@duel`, `@no`, `@current_inv_id` (Quest) and `@prf_inv` (Raid) stay set.
2. **Unbind skips the logout.** quest_server.rb:25-36 and raid_server.rb:25-36 call `delete_connection` and `do_logout` only `if @player`.
   - So `exit_game` (quest_controller.rb:532-548) never runs.
   - The MultiDuel stays in `@@current_list` (multi_duel.rb:96) and the AI stays in `AI.update`.
   - The controller object stays reachable through the duel's listeners.
3. **The duel advances without input.**
   - Every waiting phase has a time limit (duel_events.json / multi_duel_event.rb):

     | Phase | Limit |
     |---|---|
     | move_card_drop, attack/deffence_card_drop, chara_change, dead_chara_change | `sec` 120 (`INIT_WAIT_TIME` / `BATTLE_WAIT_TIME` = 120, constants.rb:39/43) |
     | start_turn | 60 |
     | `three_to_three_duel` | `times` 18 |

   - The quest timer (quest.rb:41 `MultiDuel.update` every 0.3 s) and the raid timer resume them (event.rb:612-620 `Time.now - timer > value`).
   - The AI plays its side.
   - Sends to the closed socket are dropped without an exception: EM `evma_send_data_to_connection` returns -1 for an unknown binding (cmain.cpp:367-374), and `Connection#send_data` does not check.
   - The r41 C note that "neither engine has a per-phase server timeout … the duel stalls without DB writes" is therefore wrong.
4. **The finish handler writes.** When a side dies or turn 18 passes, the finish listeners from `set_duel_handler` run.
   - **Quest** `duel_finish_handler` (quest_controller.rb:554-685), with `@avatar && current_inv` true:
     - `@avatar.refresh`, then `set_exp`, `set_duel_deck_exp`, `set_gems`, `failed_achievement`.
     - On a loss: `quest_all_clear(current_inv, …, false, result)`, which ends the quest (status and deck state writes).
     - On a win: `land_clear`, `set_damage_set` and possibly `quest_all_clear`.
     - In the bonus path, `if @reward && @player` skips only the reward game.
   - **Raid** `duel_finish_handler` (raid_controller.rb:542-610+): `set_exp`, `set_duel_deck_exp`, `set_gems`, `combine_weapon_passive_cnt_update`, and the profound defeat/solve writes when the boss is dead.

**Rust:**

- session.rs:190-193 sets `session.player = other` (None) and closes. raid.rs:1214 `negotiation_nil` does the same.
- quest.rs:1396-1403 and the Raid `unbind` call `leave` only when `session.player.is_some()`.
- Quest has no `lingers` (net.rs:413, false). Raid's `lingers` (raid.rs:1220-1222) requires `session.player.is_some()`.
- So the connection task ends (net.rs:1309) and drops `conn.world`. Its Duel/AI ticks find no connection.
- No phase ever times out, no finish handler runs, and nothing is written.

**Concrete scenario:**
1. A player is in a Quest land duel.
2. A modified client sends `negotiation(999999)` (no such player), or a negotiation with a short body, and disconnects.
3. **Ruby:** about 2-8 minutes per turn later (one to four 120-second waits per turn; the AI acts at once), the player's characters die or turn 18 passes. The server then grants the duel's exp and gems and fails the quest (a loss ends it through `quest_all_clear`), with no client connected.
4. **Rust:** the quest stays in progress, as after a normal disconnect (Ruby's normal `do_logout` also leaves it in progress).

**Further consequences in Ruby:**
- If the player has meanwhile logged in again and resumed the same quest inventory, the ghost duel's later `quest_all_clear` / `set_damage_set` writes land on that inventory through the old controller's `@avatar` and `@current_inv_id`.
- The connection also stays in `@@check_list`, which gets an hourly `sc_keep_alive` to a dead socket (harmless).

**Notes:**
- **Trigger:** needs a modified client (a renegotiation mid-duel). A non-login but existing Player id keeps `@player` truthy, so Ruby logs out normally; that case is the same in both.
- **Confidence:** high that Ruby keeps ticking and writes at finish (all waits are timed; no code path removes the duel without `do_logout`). The exact time to finish was not measured.
- **Related known items:**
  - r41 C listed this case "not counted" on the stall premise, which (B) shows is wrong.
  - C41-1 covers the Game-side state after a short negotiation, not this.
  - N20-1's `do_logout` raise is a different trigger: Rust Quest's `lingers` is false there as well, but that is part of N20-1's residual.

## (C) Residual gaps

- R51B-1 was not run end to end. That needs a Quest server with a seeded quest/deck and patience for 120-second phase waits. Patching `BATTLE_WAIT_TIME` would change the deployment. The r50 harness (`r50h/cli.py`) could drive it.
- Item 12: a full line-by-line read of the feat bodies is still not done beyond the two mechanical sweeps.
- Item 75: the other ~70 `@event` call sites in avatar.rb were not re-derived this round.
- Item 14: no real duel was run to measure the stack. The bound is structural (HP-capped monitoring ping-pong).

## Coverage stats

- Items assigned: 12. CLOSED-same or CLOSED: 11 (items 12 and 75 with the scope limits noted). FINDING: 1 (item 38 → R51B-1).
- Panic census: 46 more sites verified (130 `panic!` sites at 6b8ee76). 1 UNREACHABLE ordering difference, not counted.
- New findings: 0 high, 0 medium, 1 low (R51B-1).
