# Round 30 / D: a new player's first session, end to end (rust-backend 63cad72)

Scope: one player, traced from registration to a second login on a later day. Steps covered:
- Auth: register, SRP, cert, push-out, tutorial and invite updates, unbind.
- Session-key handoff, then negotiation and login on every other server.
- Data's first login, with and without an avatar.
- Lobby with no avatar, the avatar name check, and `cs_create_avatar`: `Avatar.regist`, invites, `rookie_present`, avatar info and activity feed.
- `cs_create_avatar_success` on Data.
- Tutorial event flags and the tutorial branches of the quest functions.
- First AP and recovery values.
- Lobby's second-day `do_login`: login bonus, free-duel reset, daily and weekly entry points, `update_check`.
- The first packets of Chat, GlobalChat, Match, Game, Quest, Raid, RaidData, RaidRank and Watch for a player with no avatar.

Achievement internals (`achievement_check`, `check_new_achievement`, `week_record_check` bodies), raid rewards and the shop were treated as black boxes (round 27). Only their call sites, order and listeners were checked.

Ruby read: protocol/authserver.rb, protocol/ulserver.rb, protocol/lobbyserver.rb, controller/{lobby,data,quest,chat,global_chat,match,game,raid,raid_data,raid_rank,watch}_controller.rb (do_login/pushout/regist_avatar_event parts), model/player.rb, model/avatar.rb (regist, rookie_present, name_check, get_avatar_info_set, parts checks, energy/recovery, update_check, get_login_bonus, reset_free_duel_count, quest flag/capacity functions, get_quest, quest_all_out, event-flag functions, AvatarEvent), model/invite_log.rb, model/part_inventory.rb, model/event_quest_flag_inventory.rb, model/chara_card_deck.rb (hooks), model/avatar_part.rb (all_params_check), model/quest_clear_log.rb (create_log head), constants.
Rust read: services/{auth,lobby,data,quest,chat,matching,raid_data}.rs (login paths), session.rs, db/{player,regist}.rs, db/avatar.rs (event_flag, info_set, quest_all_out, deck_clean_up_all head), db/live_avatar.rs (energy, update_check, reset_free_duel_count, next recovery), db/live_avatar_quest.rs (tutorial branches, get_quest, energy_use), db/achievement.rs (get_item), time.rs (save_stamps), protocol/regist_constants.json, tools/dump_regist_constants.rb, services/lobby_login_bonus.in.

Executed (Ruby 2.7.8, Sequel 4.49.0 from the scratchpad gemhome):
- `LOGIN_BONUS_ITEM` was evaluated from locale_constants.rb_sb, lines 202–402, i.e. up to the line before `EVENT_LOGIN_BONUS`. It has 148 entries, identical in content and order to `lobby_login_bonus.in` (148). Round 1's H4 is still fixed.
- Sequel `validates_uniqueness_of` and `validates_length_of` were read: `next if v.empty? || !v.all?`; num_dups `0 / >1 / new? / ds.first === o`; `v && v.size >= m`. They match `Player::validate`, `Player::regist` and `avatar_validate`.
- Sequel `Model#[]=` change detection (`v != c || v.class != c.class`) and Ruby `"\xC3\xA9".b == "é"` → false were confirmed. This is the known r2/01 F4 residual, below.

## (A) Sites traced (52)

| # | Ruby site | Rust site | Status |
|---|---|---|---|
| 1 | authserver.rb `setup` → `Player.auth_off_all` (loads then saves each) | auth.rs `with_user_limit` → player.rs `auth_off_all` | same |
| 2 | `register` → `Player.regist` (valid?: name uniqueness, salt ≥8 bytes on the binary socket string; RG_NG bits; INSERT name, email, salt, verifier, server_type (nil → NULL), created_at, updated_at) | auth.rs `Register` → player.rs `regist` (find_by_name, `salt_len`, the same columns, `save_stamps`) | same |
| 3 | `auth_start`: user limit (0), `Player[:name]`, penalty → ERROR_LOCK_ACOUNT, `auth?` → auth_fail, `auth_on` (save_changes + validation), salt, `rand_hex`, `get_server_public_key`, `auth_return`; @player kept on refusal and set to nil when not found | auth.rs `AuthStart` / `begin_auth` | same (nil verifier raises in both; H7 fixed) |
| 4 | `auth_get_matcher`: session/strong key, matcher; match + `auth?` → `cert`; match without auth → auth_fail; mismatch → `pass_failed` + `sc_request_reregist` (no auth_off) | auth.rs `AuthGetMatcher` | same |
| 5 | `cert`: `auth_cert` sent **before** `Player#login`, then push-out, then `regist_connection if @player` | auth.rs `cert` | same, including a re-auth on the same connection (self push-out → player nil → not registered) |
| 6 | `Player#login`: `last_ip`, `session_key`, `state \|= LOGIN`; `current_avatar` is evaluated (one `avatars` query, no write) and the comeback and sale branches are off; `auth_off` → `save_changes` of the changed columns | player.rs `login` (no avatar lookup while the flags are off; writes only the changed columns) | same: the extra Ruby query and the memoised unsaved `Avatar.new` have no observable effect |
| 7 | `pushout` (Auth): ERROR_DOUBLE_LOGIN, `old.player.logout(true)`, `sc_keep_alive`, `player = nil` | auth.rs `push_out` / `Control::PushOut` (ack waited, a raise skips regist) | same |
| 8 | `cs_update_tuto_play` → `update_played_tutorial` (`save_changes`: no-op when equal; nil allowed) | auth.rs `CsUpdateTutoPlay` → `update_played_tutorial` | same |
| 9 | `cs_update_invited_user` → `check_already_invited?` + `update_invited_users` → `InviteLog.invite(pid, self.name)` with check=true, where `check_already_exist?` is always true because `Player[:name=>self.name]` exists | auth.rs logs only | same (no writes either way; only read queries differ) |
| 10 | `cs_open_social_auth` / `cs_open_social_register` / `cs_reregister` | auth.rs | same except the known F4 residual (below) |
| 11 | `unbind`: `auth_off`, `logout` (refresh, FriendLink cache delete, `logout_at`, `count_total_time` with `login_at ||= created_at`, state, `save_changes`), `delete_connection`; rescue keeps the entry | auth.rs `unbind`, player.rs `logout` | same (FriendLink cache: known, Rust has none) |
| 12 | `logout` command: AuthServer has no `do_logout` → method_missing; player row untouched; `@player = nil` | auth.rs `logout` | same |
| 13 | `check_connection` keep-alive per local minute | auth.rs `check_connection` | same |
| 14 | ULServer `negotiation`: `Player[id]`; `login?` → `rand(10000).to_s`, `set_session_key(@player.session_key)`, `nego_cert(sign,"are you ok")`; else @player = the row (or nil) and `close_connection` | session.rs `negotiation` | same (the old `@nego_crypt` is kept on failure in both) |
| 15 | ULServer `login`: sign compare (nil → fail + close), push-out, `regist_connection`, `login_cert(CONSTDATA_ENCRYPTKEY, IMAGEFILE_HASHKEY)`, `do_login` | session.rs `login` + each service | same (keys: known env-var difference, 01-net-auth) |
| 16 | Data `do_login`: `sc_data_version_info(0,0,0,Dialogue.data_version\|\|0,CharaCardStory.data_version\|\|0,0×10)`; no avatar → `sc_regist_info(REGIST_PARTS, REGIST_CARDS)` | data.rs `do_login` | same (constants compared) |
| 17 | Data `do_login` with an avatar: `deck_clean_up_all`, `quest_all_out` (before init, so no quest_deleted event; Ruby's each+delete skip emulated), `set_one_day_sale_start_check` (flag off, log only), `regist_avatar_event` (4 achievement listeners), `get_apology_items`, `sc_avatar_info(get_avatar_info_set)`, `sc_achievement_info` | data.rs `do_login` | same (H5 slot_check and H6 quest_all_out are now ported) |
| 18 | Data `cs_create_avatar_success`: `@player.refresh`; `@avatar = avatars[0]` if any (no events) | data.rs `CsCreateAvatarSuccess` | same |
| 19 | Lobby `do_login` with no avatar: nothing after `login_cert` | lobby.rs `do_login` | same |
| 20 | `cs_check_avatar_name` → `Avatar.name_check` (`/_rename$/` → 2; `valid?` uniqueness → 0/1; NUL raises) | lobby.rs `name_check` | same |
| 21 | `cs_create_avatar`: `Player[invite_code]`; `invite_friend(@player.name,false)` if the server_type is equal (nil==nil) → `InviteLog.invite(pid, name, false)` inserts (its `check_already_exist?` still queries first) | lobby.rs `create_avatar` → regist.rs `invite` | same |
| 22 | `Avatar.regist`: `split`/`map!(&:to_i)`; `a & ALLOWED == a` (rejects repeats); `CharaCard[cards[0]].charactor_id` raises on empty cards; INSERT name, player_id, energy 5, energy_max 5, gems 100, current_deck 1, server_type, favorite_chara_id, part_inventory_max (nil ≠ 30 → 30), recovery_interval (before_create), created_at, updated_at | regist.rs `regist` | same |
| 23 | `after_create` → "Binder" deck; then "Deck 1/2/3"; `CardInventory(deck1, cards[0], pos 0)` | regist.rs `insert_deck` ×4, card insert | same |
| 24 | `PartInventory.new{…equip}` for each part, then DEFAULT_CLOTHES [42,43]: `used\|=1`, `activate` (duration≠0 → end_at, `\|=2`; a nil duration raises), `attach`, save | regist.rs `insert_equipped_part` | same |
| 25 | REGIST_EVENT_CARDS (empty, so the stale `chara_card_decks[0]` cache from after_create is never read) | omitted in Rust | dead in both |
| 26 | `avatar.create_event_quest_flag` (TUTORIAL 2008, EVENT 3026, CHARA_VOTE 5006; last matching row wins) | `AvatarState::event_flag` ×3, same order | same |
| 27 | `pl.invited?` → `invite_succeed(name)` (INVITE_MAX 3, presents [3,12,9], notice 8, invited=true, INVITE_RECORD_IDS check on an avatar without events; avatarless inviter → orphan items then raise) → own INVITE_PRESENTS + notice 23 "3_3_1,3_12_1,3_9_1" + notice 26 "695" | regist.rs `invite_succeed` / tail of `regist` | same (including inviting yourself with your own id) |
| 28 | TAG_COLLECT_EVENT_ON / ONE_DAY_SALE_FLAG off (`set_one_day_sale_start_check` logs `player.login_at`) | omitted | same |
| 29 | `@player.refresh; @avatar = @player.avatars[0]` (the first avatar, also on a second create) | `SELECT … ORDER BY id LIMIT 1` + `LiveAvatar::load` | same |
| 30 | `rookie_present` before `init`: 4 parts (`get_part`, check=false), items 12×5, 3×5, 4×5, 9×10, chara card `{1=>6,21=>26,31=>36,101=>106,111=>116}[cards[0]]`, `set_gems(3000)` (refresh+save), notice 14 "4_337_1,…,1_6_1,5_0_3000"; achievements as notices; no packets | regist.rs `rookie_present` (`no_event`, events cleared) | same; a raise (invalid UTF-8 name at the first avatar save) → no `sc_create_avatar_success` and the avatar stays without events, in both |
| 31 | `regist_avatar_event`, `sc_create_avatar_success(true)` | lobby.rs (listen set, packet) | same |
| 32 | `get_avatar_info_set`: `check_time_over_part(false)`, `all_equiped_parts_check` (plain setters, no events), `save_changes`, fields (`get_next_recovery_time(false)` = 0 because last_recovery_at is nil), event flags EVENT→TUTORIAL→CHARA_VOTE, then `achievement_check(card ids, list)`; events go out before `sc_avatar_info` | `AvatarState::info_set` + `achievement_check` + `reply` (flush, then packet) | same |
| 33 | `all_week_record_check` (black box), `sc_activity_feed(ACTV_START=1)` | lobby.rs | same order |
| 34 | Lobby `pushout` (close + player nil), `logout`, `do_logout`, `unbind` | lobby.rs `control` / `logout` / `unbind` | same |
| 35 | Second-day Lobby `do_login`: init; `@player.login_at < Time.local(2012,12,20,15)` (nil → NoMethodError, so with Auth still open after creation every Lobby relogin stops here in both) | lobby.rs `do_login` (`bail!` at the same point, avatar already set) | same |
| 36 | `create_event_quest_flag`; `event_start_item_send` (2006 date, never) | lobby.rs | same |
| 37 | `Player#login_bonus_set`: refresh; `login_at && yday≠yday \|\| login_at+86400<now` (OFFSET 0); `update_login_at` (two clock reads; validation) | lobby.rs `login_bonus_set` | same |
| 38 | `get_login_bonus`: `LOGIN_BONUS_ITEM.sample` → `get_treasures(t0,t2,t1,t3)`; item events, then `sc_login_bonus(t0,t1,t2,t3)` | lobby.rs (kernel_below, `get_treasures(kind,id,slot,num,true)`, flush, then packet) | same; table identical (executed) |
| 39 | `reset_free_duel_count` (save_changes; `use_free_duel_count_event` with r=true refreshes) | live_avatar.rs `reset_free_duel_count` | same |
| 40 | `check_set_end_at_records`, `all_week_record_check` (call order only) | lobby.rs | same |
| 41 | `update_check(false)`: tmp values, `chara_card_decks[current_deck]`, `energy_recovery_check(false)` (nil last_recovery_at → set+save, t=0; `Float#divmod`; remain events), then exp/gems if changed, energy, fdc, energy_max/level/result if changed, deck exp, deck level | live_avatar.rs `update_check` / `energy_recovery_check` | same |
| 42 | Log-line `get_next_recovery_time(false)` (may repair and save last_recovery_at) | lobby.rs | same |
| 43 | First AP: energy 5/5 and interval 1800 at creation; `energy_use` sets last_recovery_at when at max | live_avatar_quest.rs `energy_use` | same |
| 44 | Quest `do_login`: `reset_current_param`, init, `sc_actioncard_length(ActionCard.dataset.count)`, `resend_quest_inventory`; nothing without an avatar | quest.rs `do_login` | same |
| 45 | Quest `pushout`: `old.player.logout(true)` then `old.logout` | quest.rs `Control::PushOut` | same |
| 46 | Tutorial branches: `get_quest_flag`/`get_quest_clear_num` (2008 ≤ map < 3026 → event 2), `quest_flag_capaciry?` (TUTORIAL_QUEST_CAP 2012), `quest_clear_capaciry?`, `update_quest_clear_num`/`inc_quest_clear_num` (no write when i=0), `quest_map_clear` (event packets 2/flag), `get_quest` (map 2008: `is_cleared_map` true from the start) | live_avatar_quest.rs `event_id_of`, `quest_progress`, `quest_flag_capacity`, `quest_clear_capacity`, `update_quest_clear_num`, `quest_map_clear`, `get_quest` | same |
| 47 | Chat `do_login`: `@player.avatars[0].name` raises for a new player, after `regist_connection`/online and `login_cert`, so channel 0 is not joined and later messages are ignored (`@avatar_name` nil) | chat.rs Login | same |
| 48 | GlobalChat `do_login`: recipient registered regardless of avatar | global_chat.rs | same |
| 49 | Match `do_login`: CRULE_EVENT → logout for non-admins; `join_player`, `sc_channel_join_success`, waiting-list delete; avatar only if one exists | matching.rs `do_login` | same |
| 50 | Game `do_login` → `regist_avatar_event` on `current_avatar` (an unsaved `Avatar.new` for a new player) | game.rs | known open item (state F3), not re-reported |
| 51 | Raid / RaidData / RaidRank / Watch `do_login` (nothing without an avatar; RaidData: `new_profound_check`, `resend_profound_inventory`) | raid*.rs, watch.rs | same |
| 52 | Generator `tools/dump_regist_constants.rb` → regist_constants.json (REGIST_*, DEFAULT_CLOTHES, AP_INV_MAX 30, ROOKIE_* with integer keys turned into strings, INVITE_*, notice types, quest ids) | regist.rs | same as the Ruby constants (compared by hand) |

## (B) Findings

No new behaviour difference was found on this flow. Every packet, DB write and RNG draw above matches in order and content, as far as static reading and the executions listed above can show.

Known items this flow passes through, current status at 63cad72:
- **H4** (login bonus table, 149 vs 148): **FIXED**. Ruby eval and the Rust table are identical (148 entries, same order).
- **H5** (Data `deck_clean_up_all` slot_check) and **H6** (`quest_all_out` iteration skip): **FIXED**. db/avatar.rs:409/452/489 and :561–581 now follow Ruby.
- **H7** (nil verifier): **FIXED**. auth.rs `begin_auth` / `AuthGetMatcher` raise like `nil.hex`.
- **r2/01 F4 residual** (low, needs a modified client): **STILL OPEN**. `Player.reregist` with a non-ASCII salt or verifier equal to the stored bytes: Sequel marks the column changed (a binary string is not equal to a UTF-8 string with the same bytes, executed above) and writes it plus `updated_at`. Rust compares text and skips the write. Real clients send hex.
- **State F3** (Game `current_avatar`): **STILL OPEN**, unchanged.
- **Known config difference**: `login_cert` keys come from env vars (default "") instead of `script/constdata_keys.rb`.
- **Known**: `Player#logout` deletes the memcached FriendLink cache; Rust has no such cache.

## (C) Residual gaps
- Achievement internals reached by this flow were treated as black boxes and not re-traced (round 27 C):
  - the `achievement_check` card checks in `get_avatar_info_set`, `get_chara_card` and `get_card_level_record_check`;
  - `INVITE_RECORD_IDS`;
  - `all_week_record_check` / `week_record_check`, `check_set_end_at_records`;
  - `cleared_achievement_progress_update`;
  - `get_apology_items`.
- SRP arithmetic and the XOR crypt were not re-executed this round (covered in 01 and r24).
- The Rust SQLite schema defaults for the new rows (`players`, `avatars`, `chara_card_decks`, `event_quest_flag_inventories`, `invite_logs.invited`) could not be checked directly: the DDL is under fixtures/, which is off limits. They were checked only against r16/defaults.txt.
- Tutorial duels: the quest-duel engine path (CPU deck, rewards) is the same code as any quest duel. Only the tutorial-specific map, flag and cap branches were traced here.
