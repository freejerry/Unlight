# Round 2 – Area 12/13: duel core + AI / feat / CharaCard head

Ruby: rule/{entrant,deck,event_deck,multi_duel,ai,context,event}.rb, model/{action_card,feat,passive_skill,charactor}.rb, model/chara_card.rb 1-634 (+ the CharaCardEvent helpers the changed Rust code touches), controller/duel_controller.rb handlers fed by the changed code, chara_card_deck.rb (deck inputs to MultiDuel.new).
Rust (c2403c8 -> rb 38c8a2a): rule/{entrant,deck,duel,mod,rng,live,ai,chara,feat,override_feats}.rs, duel_ctrl.rs, plus the new ticks.rs and the deck-input part of db/duel_load.rs, because they implement round-1 findings of this area.

## (A) Round-1 finding status

### 12-duel-core.md
| # | Round-1 finding | Status | Note |
|---|---|---|---|
| F1 | set_turn does not sync three_to_three_duel counter | FIXED | feats2.rs:72-79 now sets the `three_to_three_duel` counter to the clamped turn, then set_turn_event for each entrant. Same as multi_duel.rb:696-706. |
| F2 | chara_change with a negative index | CHANGED | Negative indexes are now kept (`CurNo` raw/idx, entrant.rs:52-79, 910-946). The chara/HP path matches Ruby. The weapon arrays still differ: Rust resolves every array with the chara count, while Ruby resolves each array against its own length or Hash. New finding **N1**. |
| F3 | get_direction 0 instead of nil | FIXED | entrant.rs:180-187 returns `None` for unknown values. duel.rs:343 panics in determine_move, as Ruby's `nil *` does. set_direction(nil) keeps the nil (DIRECTION_NIL), forbidden_direction now uses `flg & bit == bit` with bit 0 for an unknown dir (chara.rs:229-237, same as chara_card.rb:3862-3879), and the finish-turn packet panics on a nil direction (duel_ctrl.rs:1109), as Ruby's pack does. |
| F4 | nil card in Deck panics | FIXED | deck.rs:391 now draws `NIL_CARD`, use_card removes every nil (deck.rs:289), and dealed pushes it without dealed_event (entrant.rs:1088-1096). The packet handler then fails on `w.cards[NIL]`, where Ruby fails on `nil.id` in `array2str`, at the same place. A related nil-in-deck gap remains: **N2**. |
| F5 | card_replace `uniq!` identity vs value equality | FIXED | entrant.rs:618-631 dedups by (id,u_type,u_value,b_type,b_value,event_no). This matches Sequel `eql?` on the same row, including rewritten values. |
| F6 | done-actions return nil not `{}` | STILL OPEN (unobservable) | unchanged |
| F7 | get_card_points_set wrap for >=10 | FIXED | feats2.rs:1707-1728: the array grows with nil and negative indexes count from the current length. Same as entrant.rb:1645-1651. |
| F8 | cross-duel update isolation | FIXED | New ticks.rs has one process-wide walk in creation order. An exception stops the walk (`Ran::Raised`), and an object removed during its own update skips the next one, because `i += 1` runs over the shifted list. The timer re-arms after the walk, like EM::PeriodicTimer. Whether `d.alive` mirrors Ruby's `destruct` (only when both entrants exited, multi_duel.rb:191-229) is services scope. I did not re-verify it. |
| F9 | `:sec` duration clock | STILL OPEN (low) | `w.now` is set once per tick or command (game.rs:381). Ruby reads Time.now at each check. |
| F10 | phase_init throw/clear order | STILL OPEN (unreachable) | unchanged |
| F11 / F11b | special_message edge cases; replace_event_cards return for negative n | STILL OPEN (unreachable) | unchanged |
| F12 / F13 / F14 / F16 / F17 | unreachable notes | STILL OPEN (unreachable) | unchanged |
| F15 | chara_change when all cards are dead | FIXED | entrant.rs:922-924: inside `!change_done` a nil `i` panics. This matches `@chara_cards[nil]` raising TypeError. |

### 13-ai-feat-base.md
| # | Round-1 finding | Status | Note |
|---|---|---|---|
| F1 | AI.update per-duel timers | FIXED | ticks.rs `Kind::Ai` walk (1 s, process-wide, same skip and stop semantics). The AI has its own `serial` (ai.rs:41,113). |
| F2 | dead AI keeps playing after finish_ai | STILL OPEN (unreachable) | ai.rs:406-411 still only clears its own hooks and listeners and sets `alive=false`. |
| F3 | empty generated check returns true | FIXED | feat.rs:464-467 returns false for an empty Cond. |
| F4 | missing or NULL Feat/PassiveSkill rows tolerated | FIXED | duel_load.rs `chara_card`/`cc_row` now fail on a missing feat or passive (init_card's NoMethodError). load_master bails on a NULL feat_no (boot syntax error). Feat.pow/caption/dice_attribute keep NULL and panic at use (feat.rs:16-25, 62-82). Weapon passives go through `live::passive_no`, which panics on nil. |
| F5 | cure_status on `[]` status | STILL OPEN (unreachable) | chara.rs:253-257 unchanged |
| F6 | CharaCard model helpers on incomplete rows | FIXED | dialogue.rs now looks up `CharaCard[str pk]` through the cache and only needs rarity, with level kept as Option. avatar.rs:224-236 `parent` raises on a missing charactor, and `same_person` compares Option charactor_ids (nil==nil). |

## (B) New findings

### N1. A negative current chara index maps every per-entrant array to the chara's slot. Ruby resolves it per array. Severity: medium (modified client only). Confidence: CONFIRMED (code), LIKELY for the packet effect.
- Rust entrant.rs:52-79: `CurNo::new(raw, len)` with `len = self.charas[e].len()` (entrant.rs:926-931). Every weapon accessor uses `cur.idx()`, e.g. `has_weapon` entrant.rs:233, `reset_current_default_weapon_bonus` :281-284, `set_current_default_weapon_bonus` :287-290, `current_weapon_bonus8` :259-264, duel_ctrl.rs:806 `weapon_bonus(cur.idx())`, and `weapon_passives[idx]`.
- Ruby entrant.rb uses `@current_chara_card_no` directly on arrays and a hash of **different sizes**:
  ```ruby
  @default_weapon_bonus = { }                     # Hash (entrant.rb:75), keys 0..n-1
  def reset_current_default_weapon_bonus()
    @default_weapon_bonus[@current_chara_card_no][0][0,7] = [0,...]   # nil[0] for -1 -> NoMethodError
  def set_current_default_weapon_bonus() ... = @default_weapon_bonus[@current_chara_card_no][0]  # same
  def has_weapon()  @weapon_cards[@current_chara_card_no].blank? ? false : true
  def weapon_passives_str(i) ret = @weapon_passives[i].join('|') if @weapon_passives[i]
  ```
  `@weapon_cards` is always `deck.weapon_cards` = 3 slots (chara_card_deck.rb:187-198), whatever the chara count. `@weapon_passives[s]` is only assigned for slots with a non-empty weapon list (entrant.rb:108-110), so it can be shorter than the chara list. In Rust, `ent.weapon_cards` is also 3 long (duel_load.rs load_deck), but it is indexed with `idx()` computed from the chara count.
- Scenarios (client sends `cs_chara_change` with index -1, which `:char` allows, during the chara-change phase):
  1. A 2-chara deck in a 3v3 duel (quest decks). Ruby: current card = chara 1, but `@weapon_cards[-1]` is slot 2 (`[]`), so `has_weapon` is false and `set_dummy_weapon` writes slot 2. Rust uses slot 1, which is chara 1's real weapons. This changes the weapon-gated feats and passives.
  2. Any deck where the last chara has no weapon but an earlier one has passives. The `weapon_bonus` string sent in `sc_entrant_chara_change_action` (entrant.rb:649, duel_controller.rb:526/535) ends with `@weapon_passives[-1]`. That is the last slot that has passives, not slot n-1. In Rust the suffix is `weapon_passives[n-1]` (usually "").
  3. Phantomas (feats3.rs:433-472 calls set/reset_current_default_weapon_bonus). Ruby raises NoMethodError on `nil[0]`, so the chain stays active and the duel freezes. Rust carries on.
- Before the change, Rust ignored the negative index entirely (round-1 F2). The fix now follows Ruby for charas and HP but not for the weapon state.

### N2. append_joker_card: `@deck_cards.find{|c| c.joker?}` raises on a nil already in the deck. Rust skips nils. Severity: low. Confidence: CONFIRMED.
- Ruby deck.rb:171-177:
  ```ruby
  jac = get_joker_card
  unless jac
    jac = @deck_cards.find{|c| c.joker?}   # nil.joker? -> NoMethodError
  ```
- Rust deck.rs:425-428: `deck_cards.iter().position(|c| c.is_some_and(|c| self.cards[c].joker()))`.
- Trigger: the same situation as round-1 F4. A first append finds no joker (cap reached, none in grave or deck) and inserts nil. A second append before that nil is drawn, again with no joker available (or with the nil before the first joker), makes Ruby raise inside the feat and freeze the duel. Rust inserts a second nil and continues.
- Related: draw_low_cards with a nil in the deck. Ruby (`border > 0`) shuffles first (consuming RNG) and then raises on `nil.event_no`. Rust panics at `expect("nil in deck")` before shuffling (deck.rs:406). Both crash; only the RNG draw before the crash differs.

### N3. `Feat#caption` is the boot-time generated caption in Ruby. Rust reads the live row's raw caption. Severity: low (runtime master edits only). Confidence: CONFIRMED.
- Ruby feat.rb:561-565 `def caption; @@condition_str_set[self.id]; end`, which is built once in `initialize_condition_method` (feat.rb:198-200) and only when `orig_caption` is set. Used by chara_card.rb:19749 (`get_feats_list_as_for`) and :16343 (burning tail): `Unlight::Feat[fid]` (live), then `f.caption.include?`.
- Rust feats.rs:79 and feats3.rs:266 call `live::feat(..., "caption")`, which builds the FeatRow from the **live cached row** (live.rs `feat`), and `Feat::caption()` returns `row.caption`.
- The values differ only if the `feats` table changes after boot. For a feat inserted after boot, Ruby's `@@condition_str_set[id]` is nil and `.include?` raises, while Rust works. For an edited caption that adds or removes an `[攻撃:`/phase marker, Ruby keeps the boot value and Rust uses the new one. `pow` and `dice_attribute` still use the boot master in Rust (feats.rs:50 `self.m.feat(id).pow()`), which matches Ruby's boot `@@pow_set`. `condition` is live on both sides (chara_card.rb:26284 `Feat[f_id].condition`).

### N4. Master data edges in the new deck/card loading. Severity: low (broken master data only). Confidence: CONFIRMED.
- duel.rs:131 calls `w.m.fillers()` for every new duel, and `fillers()` (mod.rs:243-249) panics via `self.ec(1)` when no filler card exists and EventCard 1 is missing. Ruby event_card.rb:121-124 pushes `nil` at boot and only fails when a filler is actually needed (`nil.event_no` in check_event_card_max).
- live.rs `ec_of`/`ac_of` read NULL `max_in_deck`/`event_no`/values as 0. In Ruby these are nil and fail at the first arithmetic (`ec.max_in_deck - ...`), or never match (`MOVE_RULE_EVENT_CARD_NO.include?(nil)`). `ac_refresh` likewise maps NULLs to 0 where `self.refresh` keeps nil.

### Checked and matching (changed code)
- entrant.rs set_direction(nil), move(nil) (the direction effects run before `i.abs` raises; the magnetic override sets 0 first), move_card_add/remove with a nil index passed through to the success event and return value, card_rotate with a nil id or table (no `when` matches; the nil id is not in locked_cards; the return array carries the nils), the `ActionCard[cards[0]]` nil raise, and the party_damaged/unknown_weapon_bonuses raw comparisons (`.is(i)`, like `i == @current_chara_card_no`).
- chara.rs: `finish_control_state` uses `Charactor.attribute` from boot data. NULL raises like `nil.include?`, "" gives [] (no match), and the short-circuit order is unchanged. `current` and buff indexes use raw values. `chara_init_card`/`init_event` read weapon passives through `PassiveSkill[pid]` (live).
- deck.rs: create_event_decks (`check_event_card_max` per side, a shared `c_num` for the ActionCard ids, a nil ActionCard dropped by `event_deck_with_context`), Deck init through `ac_rescued` (Ruby `rescue` + `if ac`), replace_event_cards panics where `ac.event_no` raises (nothing created first, as in Ruby), get_joker_card, and refresh_values reading the DB rather than the cache (Sequel `refresh`, "Record not found").
- duel_load.rs deck inputs: slot ordering is a stable sort on card_position, and a mix of nil and non-nil positions bails like `<=>` failing. The deck_position resolves negative indexes into the 3 slots. Event cards and WeaponCards only count if the row exists, combined is `exp > 0` (a nil exp raises), feats and passives come from `feat_inventories`/`passive_skill_inventories` through the cache, and a missing row fails.
- rng.rs: duels now share the process-wide `Kernel#rand` stream (`shared`), as Ruby's duels share Kernel's generator. Seeding is random, so the stream is not observable outside the test aids (env vars).
- duel_ctrl.rs: `cur_no` raw in the chara-change packets and the buff message comparison (duel_controller.rb:1311/1321), `debug_code` with a nil code (no `when`, logged as ""), and the reward card list with nil entries joined as "".
- override_feats.rs:132 `Feat[f_id_src].feat_no` live, with a nil raise. feat.rs pow/caption/dice_attribute nil panics.

## (C) Changed code covered
- `git diff c2403c8 rb` read in full for: rule/entrant.rs, deck.rs, duel.rs, mod.rs, rng.rs, ai.rs, chara.rs, feat.rs, override_feats.rs, duel_ctrl.rs. Also read in full: new rule/live.rs, new ticks.rs, and the db/duel_load.rs diff (deck input path).
- Not re-read: feats*.rs/passives.rs/traps.rs bodies beyond the call sites above (other areas), and services/*.rs beyond the tick/command glue (`duel_command`, `tick`, `sync_ticks`).
- Counts: 23 round-1 items (17 from 12 with F11/F11b counted as one, 6 from 13).
  - FIXED 11. From 12: F1 F3 F4 F5 F7 F8 F15. From 13: F1 F3 F4 F6.
  - CHANGED 1: 12-F2, which became N1.
  - STILL OPEN 11, all low or unreachable. From 12: F6 F9 F10 F11 F12 F13 F14 F16 F17. From 13: F2 F5. New: 1 medium (N1), 3 low (N2, N3, N4).
