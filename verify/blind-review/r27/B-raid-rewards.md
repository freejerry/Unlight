# R27-B: Raid (profound) lifecycle and reward distribution, end-to-end trace

Repo `/home/user/Unlight`, branch `rb` (HEAD 77d3a90). Ruby = `app/server/src`, Rust = `server-rs/crates/unlight-server/src`.
Blindness rules followed. Known findings from 11-raid-profound.md and r2..r26 are not re-reported unless their status changed.

## (A) Sites traced (Ruby -> Rust, in flow order)

| Step | Ruby | Rust | Result |
|---|---|---|---|
| Find via item | avatar_item.rb:890-925 `find_map_profound`/`find_group_profound` | live_avatar_profound.rs:342 `find_profound_item` | same |
| Create vortex | profound.rb:77-120 (`get_realty`, `search_profound`, `q[rand]`, hash, close_at, map/pos rand, `set_boss_buff()`) | profound.rs:483-526 | same apart from known F9/F10 (RNG source and order, hash TZ) |
| Join (owner/hash/friend) | avatar.rb:2006-2069 `get_profound`, :1978 `get_profound_from_hash`, :2668 `new_profound_check`, :2071 `send_profound_friends`, :2088 `get_friend_avatar_ids`; friend_link.rb:58 `get_link`, :266 `is_blocked`; profound_inventory.rb:61, :121 | live_avatar_profound.rs:276-340, 238, 528-574, 351, profound.rs:779-819, 1036-1092 | same. Check order (have_prf, state, inv num, friend, member limit num-then-limit), start_score NULL passthrough, `@@playing_prf_hash` always-nil reset, `unless`-newline cache quirk, NULL-in-NOT-IN all kept |
| Join notices | avatar.rb:1950 `set_new_prf_inv_notice`, :1959 `new_profound_inventory_check`, :2731 `resend_profound_inventory` | live_avatar_profound.rs:205, 222, 576 | same (field order, `check_list.index` truthiness, per-pi order vanish -> reward -> new notice -> info) |
| Duel set-up | avatar.rb:2120-2190 `profound_start_set_up` | live_avatar_profound.rs:415 | same (error order, NameError on foreign inv, boss_name list) |
| Duel start | raid_controller.rb:31-97, :100; profound_log.rb:73 `get_start_boss_damage` | raid.rs:752-845; profound.rs:1840 | same (packet order: determine_session, three_to_three_duel_start, start listeners, prf_info, score; `@finished_duel_type` set after start; deck/boss damage `as u32` wrap = pack 'N') |
| Battle count / score at start | avatar.rb:2196 `profound_duel_start`, :2212; profound_inventory.rb:268, 276 | live_avatar_profound.rs:487, 509; profound.rs:1253, 1263 | same (refresh, NEW->INPROGRESS, `score == 0` -> update_score(1), rand(20)-10) |
| Boss buffs | raid_controller.rb:406-430, 495-535; profound.rb:260-331 | raid.rs:257-295, 534-575; profound.rs:645-713 | same (insertion order kept on re-set, `(limit-now).to_i` truncation, reset stores nil for 1 s, `v[0]` quirk N2, TTL `to_f*3600` truncated); F6 still unreachable |
| Damage dealt by this player | raid_controller.rb:433-476 `set_damage_log`; profound_log.rb:55 `set_damage`, :89 `get_all_damage`; profound_inventory.rb:292, 302; profound.rb:177, 234, 240, 169 | raid.rs:298-353; profound.rs:1799, 1864, 1286, 1306, 538, 618, 627, 529 | same: get_all_damage before `is_defeat?` (refresh), `>= current_chara_card.hp`, finish -> update_defeat (refresh clears association in both; Sequel 4.49 associations.rb:2346) -> set_defeat_avatar_id -> score packet -> EVENT_PRF_SET_01 -> log (damage typecast to int) -> param view (`max_hp/2`) |
| Damage cap / score | `d>100 ? 100 : d`, `s*100 + rand(20)-10`, Float typecast | profound.rs:1263-1304 | same (Num, `to_i`) |
| Heals | raid_controller.rb:479-492 | raid.rs:356-379 | same (b_name "", atk 0, no finished check) |
| Other players' damage | raid_controller.rb:374-404; profound_log.rb:141 | raid.rs:382-427; profound.rs:1925 | same (own heal ids skipped, `damaged_event(x,false,false)` no re-log) |
| Duel bonus | raid_controller.rb:366 | raid.rs:577-585 | same |
| Finish check each phase | raid_controller.rb:280-354 | raid.rs:431-476 (pre_phase) | same, including repeated FIN_PRF_FAILED notice per remaining phase and current-card-only HP zeroing; set_over_turn sets both counters (rule/duel.rs:212) |
| Duel finish | raid_controller.rb:542-652 | raid.rs:868-962 | same (late defeat with update_defeat() no rand, DEFEAT -> solve, exp/gems, combine passive, finder id, boss_battle_finish only `if defeat`, set_losstime, finder record (offline finder loaded), reward, prf_info, PRF_ALL_DMG, other-raid record) |
| Reward gate | avatar.rb:2745 `check_profound_reward`; profound_inventory.rb:367 `check_get_reward` | live_avatar_profound.rs:593; profound.rs:1410 | same (SOLVED && score>0, init_ranking, get_reward, ranking notice) |
| Reward grant | profound_inventory.rb:396-455; profound.rb:250; profound_treasure_data.rb:45; avatar.rb:4647 `get_profound_tresure`, :2248 `get_treasures` | live_avatar_profound.rs:609-652; profound.rs:633, 272-322; achievement.rs:2351 | same (all, rank[rank] or "0", defeat only if `set_defeat_reward`, found; "type_id_num_sct" strings joined "+", sections "-"; WIN then REWARD notices then reward_already; 24 h treasure cache; NULL rank range raises) |
| Rank tiers | profound_inventory.rb:658-714 | profound.rs:1685-1753 | same (score DESC, equal scores share a rank, next rank skips by group size, first-seen group order, 24 h caches, avatar lookup raises when absent) |
| Rank notice | profound_inventory.rb:354, 380 | profound.rs:1393, 1431-1454 | same (cache 3 days, per-avatar suffix pile-up N1, rank 0 past 1000) |
| Ranking caches / arrows | profound_inventory.rb:463-655 | profound.rs:1457-1683 | same (keys-unset behaviour, process-wide str key set, one service per process main.rs:186/210) |
| Offline participants | resend/check on RaidData login and polling: raid_data_controller.rb:76, 280; avatar.rb:1924 `is_vanished_profound` -> inv `is_defeat?` -> solve | raid_data.rs:115-128, 193-201; live_avatar_profound.rs:178; profound.rs:1146 | same (SOLVED reached through `is_defeat?` also after VAN_DEFEAT) |
| Raid `cs_check_profound_reward` | raid_controller.rb:158 (battle list excludes SOLVED) | raid.rs:1107-1113 | same (rarely rewards in both) |
| Logout mid-raid | raid_controller.rb:670-723 | raid.rs:1124-1186 | same now (known F1 now propagates the NameError; see status) |
| RaidRank | raid_rank_controller.rb:9-42 | raid_rank.rs:80-101, 180-214 | same (`ret.size > 1` chars, finder passed as "defeat_avatar", 100-entry cut at outer loop only, r=false recompute) |
| RaidData queries | raid_data_controller.rb:97-189 | raid_data.rs:353-375, 135-270; raid_chat.rs:45 | same |
| Constants | constants.rb (PRF_*, RANK_*, RAID_*, NOTICE_TYPE_*) | profound.rs / live_avatar_profound.rs / raid.rs | all 48 values compared equal |

## (B) Findings

No new behaviour difference found along this flow. Every candidate was re-read on both sides and resolved as same. The main ones I checked:

- **Sequel `refresh` and the cached `profound` association.** Ruby clears it (sequel-4.49.0 associations.rb:2346, `_refresh_set_values` clears `@associations`). Rust `ProfoundInventory::refresh` replaces the struct, so `profound` becomes None. Both reload the profound after `update_defeat`.
- **`set_defeat_avatar_id` skipped when the value is unchanged** (profound.rs:618). This matches Sequel's `[]=`, which marks a column changed only when the value or class differs, so `save_changes` with nothing changed writes nothing.
- **Cache entries that hold nil** (buff reset, `all_id_before`). Rust `cache::get` filters JSON null into a miss (cache.rs:239/249), the same as Dalli returning nil.
- **Timestamps.** `Sequel.default_timezone = :utc` (constants.rb:395), so Rust's hard-coded "UTC" in `send_prf_info`'s `%Z` is correct.
- **Tie order.** Ties inside a score group follow the database's `ORDER BY score DESC` with no tiebreaker. The SQL is the same on both sides, so this is not a code difference.

## (C) Status changes of earlier findings (11-raid-profound.md)

- **F1** (do_logout NameError, Ruby stops and Rust carried on): **FIXED.** `leave` (raid.rs:1153-1186) now returns the `do_logout` error before clearing the world, avatar and prf_inv, and before `ctx.close()`. That matches Ruby's abort. Pushout propagates it into the pushing login (r22).
- **F3** (friend player with no avatar): **FIXED.** `get_friend_avatar_ids` returns `Vec<Option<i64>>` (profound.rs:779-797). `get_profound_avatar_num` writes NULL into NOT IN (profound.rs:1072-1081), and a missing Player row raises as in Ruby.
- **F4** (no treasure / master caching): **PARTLY FIXED.** The treasure list is cached for 24 h under the Ruby key (profound.rs:272-282). ProfoundData, CpuCardData and CharaCard go through `model_cache`. The cache backend's TTL behaviour was reviewed in r17 and is not re-checked here.
- **F8** (refresh of a deleted row): **FIXED.** Both `refresh` impls return `RowNotFound` (profound.rs:399-404, 984-990).
- F2, F5, F6, F7, F9, F10 and F11 are unchanged by what this trace saw. F11's string is now built only when `count < 100` (profound.rs:1360), so **F11 is FIXED**.

## (D) Residual gaps

- I did not re-verify Dalli/memcached TTL corner cases: a float TTL, or a TTL over 30 days that memcached treats as an absolute time. They matter for `set_boss_buff` only when a ProfoundData `ttl` exceeds 720 h.
- I did not re-trace inside the shared helpers this flow calls: `get_treasures` sub-branches, `AvatarNotice::write_notice` body handling, `achievement_check`, and `set_exp`/`set_gems`. Their own file reviews cover them.
- Concurrency across several Raid processes (two players both passing the defeat check) has the same race on both sides. Within one process Rust serializes through the reactor lock, like EM.

## Coverage stats

- Sites in scope: the 26 flow rows in table (A), covering about 80 Ruby methods (raid_controller 18, profound_inventory 22, profound 12, profound_log 5, profound_treasure_data 1, avatar 14, raid_data/raid_rank 8). All were traced to their Rust counterparts. Reachable methods not found in Rust: 0.
- New findings: 0 high, 0 medium, 0 low.
- Status changes: F1, F3, F8 and F11 fixed; F4 partly fixed.
