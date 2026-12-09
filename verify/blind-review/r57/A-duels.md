# Round 57 A: duel-heavy seeded differential runs (real Ruby vs Rust 4de9374)

I followed the BRIEF rules:
- I did not read tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory.
- I ignored Rust comments, except to quote one known item.
- `/home/user/Unlight` was not modified. `git fetch` only updated FETCH_HEAD and the remote-tracking ref.

The baseline is pre-2.7 production Ruby with two shims, unchanged from r56:
- `r53a/qbin/asblank.rb`, copied to `r57a/asblank.rb`;
- `r55a/stub/inline.rb`, copied to `r57a/stub`.

## Result in one paragraph

- **Runs:** 23 accepted runs, plus 6 shakedown or invalid runs (listed below).
- **Duels:** 85 seeded duels, 84 of them played to the end on both sides.
  - **43 PvP 3vs3 room duels.** 40 used greedy-coverage decks drawn from master data, 1 was a trial, and 2 were in the watch runs.
  - **29 quest duels against the CPU** (28 finished; 5 more were deliberately aborted mid-duel with `cs_quest_abort`). These covered 5 full quest-map walks: boss quests 37, 39, 487 (map 19, three-card CPU boss deck) and 247 (map 11), plus quest 67.
  - **13 raid boss duels.**
- **Volume:** 128 bot-sides, 119 voluntary chara changes, 99 forced (dead) chara changes, about 115,000 decoded frames per side, 4,952 steps.
- **New behaviour differences: 0.**
- **What did differ:** every frame, stream or DB difference was traced to one of these causes, then minimised and confirmed by a rerun:
  - wall-clock seconds;
  - timer phase (EM tick vs tokio tick against command arrival);
  - harness limits (shared RNG with per-command reseed when several duels run at once; bot idle limit shorter than the CPU AI's thinking time).
- **Feat/passive coverage:**
  - 271 distinct feat ids fired (`sc_entrant_use_feat_event`), from 172 of the 436 distinct feat effect methods (`feats.feat_no`). 890 feats were present in the 276 chara cards seen.
  - 24 distinct passives switched on (`sc_entrant_on_passive_event`).
  - 18 distinct buff ids were seen.
  - Every bot's feat/passive log was identical between Ruby and Rust in every accepted run.
- **Known items touched:**
  - `transform_of_fire` `unimplemented!` (r51, unreachable with shipped data) was hit with a deck that put boss card 20020 in a player deck.
  - The player-17 empty session key gives a divide-by-zero process crash on **both** sides (identical).
  - The 3-minute idle kick exists on both sides, and the timer phase differs.

## Setup

**Code under test.**
- `git fetch origin rust-backend` gave FETCH_HEAD **6c368e0aa02d41ae2100ecc9722d1a9441184a30** (the remote moved from 4de9374 to 6c368e0 during this round).
- As instructed I built **4de9374** with `git archive 4de9374 server-rs app/server` into `scratchpad/r57a/src` and `cargo build --release --offline -p unlight-server` (target `r8target`), giving `r57a/unlight-server`.
- `app/server/src` in the archive is identical to the checkout.
- 6c368e0 differs from 4de9374 only in `net.rs` (24 lines). I also built it (`r57a/unlight-server-6c368e0`) and ran one full 4-duel PvP group on it (pvp9). The result is identical to Ruby.

**Ruby side.**
- `r57a/rb` is a copy of r56a's tree. The only change is `db_config.rb`, which points memcached to **11272**.
- Entry files run unmodified with `ruby -roptparse -r asblank.rb -I stub -I . -reventmachine -r x/pre.rb <entry> -p <port>`.
- `x/pre.rb` does `srand(N)` at entry of every `*_r` receive wrapper. It does not change app source.

**Rust side.**
- `unlight-server --service <svc> --db <copy> -p <port>`, with `UNLIGHT_MEMCACHE=localhost:11271`, `UNLIGHT_KERNEL_SRAND=N`, and the r56 env.

**Ports, memcached and DB.**
- Ports: Ruby 23400+i, Rust 23450+i, with r56's service index (all within 23400–23499).
- Memcached is separate per side: **11272 Ruby / 11271 Rust**, flushed per run.
- Each side has one DB copy:
  - `r55a/base0.db` for PvP, quest and watch;
  - `r55a/base_raid.db` for raid.
- Per-scenario SQL was applied identically to both copies, for example:
  - 3-card decks written into each avatar's current deck;
  - energy;
  - inserted quest inventories and items;
  - profound logs and inventories;
  - player 17's missing session key copied from player 18.

**Harness** (`r57a/x`): r56a's `mh.py`, `cmp.py` and `scen.py`, plus these:
- **`bot57.py` SmartBot.** A reactive, deterministic bot whose decisions depend only on its own frames and master data.
  - It tracks its hand from refill, deal, steal and discard frames, its HP per chara from damage, heal, revive and hp-changed frames, its current chara and the distance.
  - **Feat-seeking:** it parses each feat condition string the way `Feat` does (`LMS:A3+,E1+`, `S1*2`, `W*3`, `X0`, `X n-`). It then picks the minimal subset of hand cards that satisfies an active-chara feat for the phase and distance, with the matching face up. Attack and defence phases add the remaining sword/gun or defence cards.
  - **Chara changes:**
    - voluntary: `set_direction 3` on turns 3, 7 and 12, depending on style;
    - forced: on `sc_duel_dead_chara_change_phase_start` with `player=false`, it sends alive candidates in order;
    - when another chara-change phase asks it to choose (`player=false`) and it did not request a change, it keeps its current chara.
  - It also exercises `cs_move_card_remove`, `cs_card_rotate` (hand and battle tables), and `cs_result_up` in the reward game.
  - Every frame sent and received is logged, and feat, passive, on-passive and buff events are dumped to `usage.json` per side.
- **`plan57.py`** builds a greedy deck plan: 40 duels × (3+3) cards maximising new feats and passives (3× weight for passives). Cards come from kinds 0/8/12/13 plus every card a treasure can give, with distinct characters per deck.
- **`scen57.py` scenarios:** `pvp` (4 sequential duels per run), `quest_full`, `raid_multi`, `raid_exp` and `watch_abort`.
- **`seedbuf.rb`** writes `prf_1_buffs` (Ruby Marshal via Dalli, namespace `unlight`) to each side's memcached, the same way `Profound#set_boss_buff` stores it.
- **`cov.py`, `stats.py` and `ordcmp.py`** produce coverage and totals, plus an order-insensitive per-client multiset compare.
- **`cmp.py`** (from r56) does a per-step and per-client stream compare, a full DB dump by rowid and a keep-alive probe. Its date tolerance is 15 s, or `DTTOL=60` for faketime runs, and dates are compared only when string lengths are equal.

**Clock.**
- PvP, watch and q1 runs used the real clock.
- The other quest runs and every raid run used libfaketime (`TZ=Asia/Tokyo`), as in r56.
- Raid runs were pinned at minute 30, so Harden is off.

**Teardown.**
- Every r57a server and memcached 11271/11272 was stopped and checked gone.
- `r57a` uses 724 MB and 40 GB is free. Logs are capped by mh.py (stdout ≤ 3 MB per service).

## Coverage table (scenario → what ran → result)

Every run below has identical frame streams **and** identical DB, apart from the noted artefacts. "Frames" is the decoded count rb/rs, keep-alive included.

| run | scenario / clients | flows exercised | pinning | frames rb/rs | streams | DB |
|---|---|---|---|---|---|---|
| t1 | pvp, 1 pair / 4 | first SmartBot trial: 3vs3 [20050,40002,588] vs [20065,20020,2161], reward high/low game | seed 101 | 2035/2035 | 4/4 same | 0 |
| pvp0–pvp8 | pvp, 4 sequential pairs / 16 (8 Match + 8 Game) | 36 3vs3 room duels with plan decks 0–35: room create (stage 0–2, option 0 free or 1 friend in pvp5/pvp7), join, match_start, full duel to finish, reward game (cancel or up then cancel), match_finish, achievement check, keep-alives | seed 1000+g | 7,026–11,522 per run | **16/16 same** in every run | 0 |
| pvp9 | as above, **6c368e0 binary** | plan decks 36–39 | seed 1009 | 10485/10489 | **16/16 same** | 0 |
| q1 | quest_full / 1 | map info, log page; confirm/start (AP 2); invalid next (41, 43); quest 37 path 1→4→7→10: 3 CPU duels, a treasure-only land (gems), boss land, `sc_quest_finish` win; heal items after duels; quest 15 with a 1-card deck; hourglass on a pending quest + check_find; quest 69 duel, Morpheus restart, next land (duel started), abort mid-duel; compass (error 71), flag, Troimerai; delete; get_quest | seed 201, real clock | 469/469 | 0/1 (find_at −3743/−3723: wall clock, see T1) | 0 |
| q2 | quest_full | quest 39 boss path (chara card treasure 1029), **quest 972 failed (1-card deck loses, `sc_quest_finish` lose)**, hourglass, restart, abort, items | seed 202, faketime | 532/532 | **1/1 same** | 0 |
| q3 | quest_full | quest 67 (map 5 boss) with deck mid2, 972 fail, 37 restart/abort | seed 203, faketime | 485/485 | **1/1 same** | 0 |
| q4b | quest_full | **quest 487 (map 19)**: 3-card CPU boss deck 1064+1065+1066 and a kind-6 boss land; 7 CPU duels incl. 2 voluntary changes; 972 fail; quest 247 restart/abort | seed 204, faketime | 1989/1989 | same multiset; order differs only where the CPU AI timer acted before vs after the player's batch (T3); find_at ±2 s (T1) | 0 |
| q5b | quest_full | quest 247 (map 11, 5 lands) with a kind-8 deck; one dead change; 972 fail; quest 427 restart/abort | seed 205, faketime | 788/788 | same multiset (T3, T1) | 0 |
| rm1 | raid_multi / 7 | B (weak deck) boss duel: **2 of B's cards die** (dead-change phases), boss heal log, B loses; C 1-turn duel then **give-up** (inventory state 7); A **kills the boss** (2990 pre-damage + live hits): defeat, `set_losstime`, **reward distribution** (A and B reward_state 2, offline 4th participant untouched); B restart after kill (102); vanish, notices 15/16/17/18, raid-chat boss hp and comments | seed 301, faketime 13:30 | 751/751 | 4/7 same; the 3 others differ only in `close_at` second after loss time (T1) | 0 |
| rm2 | raid_multi | no pre-damage: B, C and A all die out (4 dead changes), time-up results (6) | seed 303, faketime | 944/950 | **7/7 same** | 0 |
| rm3 | raid_multi | buff-oriented decks; kill + rewards again | seed 304, faketime | 1184/1184 | 4/7 same, rest T1 (close_at +5 s) | 0 |
| rm4 | raid_multi + seedbuf | **boss buffs**: seeded live ATK_UP 3 and DEF_DOWN 6, expired ATK_DOWN 4 (→ `unset_boss_buff` path), non-limit STIGMATA 18. Gives `sc_buff_on_event(false,…)` ×6 and `sc_add_buff_limit` for 3/6/18 at duel start and turn start, then reset after B's duel; 4 dead changes | seed 305, faketime | 917/917 | **8/8 same** (limit seconds identical) | 0 |
| re1 | raid_exp / 3 | boss duel in progress when the profound closes (faketime +6 min mid-duel): `boss_duel_finish_check` TIME_UP at turn end, result 6; boss start on a closed profound (102); +300 min: vanish, reward check, give-up after loss time | seed 302, faketime | 180/179 | **3/3 same** | 0 |
| wa1 | watch_abort / 6 | 3vs3 room duel; W1 watch_start + get_start mid-duel; drain; `cs_watch_cancel`; W2 joins; W1 **rejoins**; W2 `cs_watch_finish` and rejoins; **B's Game connection closed mid-replay**; A keep-alive and match_finish; watchers finish/cancel; watch_start on the dead room | seed 401 | 1595/1594 | **6/6 same** | 0 |
| wa2 | watch_abort mode=both | as wa1 with plan deck 21, and B's Match connection also closed | seed 402 | 1651/1649 | **6/6 same** | channels.count rb 2 / rs 1 (T5) |

Shakedown or invalid runs:

| run | why discarded |
|---|---|
| first pvp0–pvp2 | 4 duels in one Game process at once. RNG diverged (T2). Player 17 had an empty session key: both sides' Match processes died with `divided by 0`, which is identical behaviour. |
| q4, q5 | play() idle limit (4 × 1.6 s) shorter than the CPU AI's move-phase thinking time, so the bot stopped mid-duel on one side (T4). Rerun as q4b/q5b. |
| first rm3 | Run invalid: two copies of batch_d ran at once ("Address already in use", shared Ruby DB). Rerun cleanly. |

## Feat / passive coverage (accepted runs)

| measure | value |
|---|---|
| distinct chara cards seen (own decks + revealed CPU/boss) | 276 |
| feats present on those cards | 890 |
| feat ids that met their condition on the owner's side (`sc_pl_feat_on_event`) | 260 |
| **feat ids that fired** (`sc_entrant_use_feat_event`, both sides) | **271** of 1,728 |
| **distinct feat effect methods fired** (`feats.feat_no`) | **172 of 436** |
| passives present | 36 |
| **passives switched on** (`sc_entrant_on_passive_event`) | **24** |
| `sc_entrant_use_passive_event` | 0. Only creator/transform-style passives send it, and none triggered in accepted runs. |
| buff ids seen (`sc_buff_on_event`) | 18 |
| voluntary / forced chara changes (bot-side count) | 119 / 99 |
| bot usage logs identical Ruby vs Rust | 23/23 runs |

The 24 passives switched on:
- 2 臥薪嘗胆
- 3 精神の器
- 4 剣聖
- 5 千古不朽
- 7 創造主 (t1)
- 13 幻月
- 15 プロテクティブエイム
- 16 C・ミステイク
- 20 千古不朽
- 22 深紅の魔女
- 26 海魔の心臓
- 27 立ち込める夜霧
- 29 機智
- 40 従者の忠誠
- 41 茨の森+
- 43 血の恵み+
- 48 デスペラード+
- 55 ラプチュア+
- 57 貪り食うもの+
- 58 スノーボーリング+
- 60 マシンガン+
- 61 ローボール+
- 63 C.T.L+
- 64 煉獄+

The 18 buff ids seen: 1–10, 12, 13, 14, 16, 18, 19, 23, 27.

The full list of the 271 feat ids is in `r57a/feats_used.txt`. Per run:
- PvP groups fired 17–31 distinct feats each.
- Quest and raid runs fired 4–16 each, many of them CPU or boss feats such as 891 and 721.

## Differences observed and their disposition (none is a port difference)

**T1. Wall-clock seconds**
- **Quest find_at.** `sc_quest_find_at_update` remaining seconds differed by 2–20 s. This happened unpinned in q1, and under faketime in q4b/q5b, where the clock advances in real time and Ruby is slower.
- **Raid close_at after a kill.** In the raid kills (rm1, rm3), `close_at` is rewritten as now + loss time (`set_losstime`), and the printed second differed by 1–5 s.
- In both cases every other field was equal.

**T2. Several duels in one Game process (first pvp0–2)**
- What: card ids in `sc_entrant_special_dealed_event` diverged mid-duel.
- Cause: phase progress runs in `MultiDuel.update` (EM `PeriodicTimer` 0.3 s, multi_duel.rb:20; Rust also ticks). With per-command reseeding, the stream position at a tick depends on which duel's command was last before it.
- Every later run used one duel at a time per process: 40 duels identical.

**T3. CPU AI timer vs player batch order**
- What: in long CPU duels (q4b, q5b), `AI.update` runs every 1 s. Sometimes the CPU's move card arrived before the player's batch on one side and after it on the other.
- The content was identical. The per-client multiset is equal, apart from T1, and the final DB is identical.

**T4. Harness idle limit (q4, q5)**
- The CPU sometimes needed more than 6.4 s for its move phase. On one side the bot then stopped playing, and the runs diverged from there.
- maxidle was raised to 12 and the runs repeated (q4b/q5b).

**T5. `channels.count` (wa2)**
- The 60 s `update_login_count` timer phase, as in r56 T5.

**T6. Ruby kicked idle Match clients at the end of the discarded concurrent pvp0**
- Both sides run `check_connection_sec` with `GAME_CHECK_CONNECT_TIME_INTERVAL = 180` (constants.rb:102; matching.rs:82, 633, 2021).
- The Ruby run was simply longer. Keep-alives were added to the harness afterwards, and no kick happened in accepted runs.

**K1. Known (r51): transform_of_fire**
- What: in the first concurrent pvp0, a player deck holding 20020 (炎の聖女, kind 6 BOSS_MONSTAR, passive 創造主) triggered `transform_of_fire`.
  - Rust: `panicked at rule/passives.rs:82: not implemented: transform_of_fire away from the second entrant's first card`, logged as `GameServer: [DUEL:] fatal error …`.
  - Ruby continued into its own broken state, then `FATAL undefined method 'using' for nil` in `open_trap_check`.
- Reachability: 20020/20011 appear only in CPU deck 10061 (alone), are not in any treasure or lot, and kind-6 cards a player can get from treasures (20004/7/15/21/22/25) do not carry the passive. So it is unreachable with shipped data, as r51 recorded.
- After this I restricted PvP plans to player-obtainable cards.

**K2. Player with an empty session key**
- Both Ruby (`crypt.rb:31 % divided by 0`, the whole EM process dies) and Rust ("divided by 0", process exits) lose every connection on that Match process. The behaviour is identical. It is a data condition (the base DB's player 17), not a port difference.

**Log-only:** `sc_add_notice` is undefined on Match. Ruby logs `WARN … is Undefined` and Rust logs `ERROR … undefined method`, as in r56.

## Findings (BRIEF format)

**No new findings.**

In 85 seeded duels (84 run to the end), and the surrounding quest, raid and watch flows, the following were identical between Ruby and Rust:
- decoded frames: per-client streams, or per-client multisets where the CPU timer reorders frames;
- full DB dumps;
- connection state.

The only exceptions are the T1–T6 artefacts, each explained and confirmed by a rerun or a pinned run. K1 is the known unreachable r51 item, and K2 behaves identically on both sides.

Known items checked:
- **H1** (必中之契 move_point) and **H2** (針灸 direction) were not hit: no deck with those feats fired them in these runs.
- **M1/M2** (cards_max event, skill-drain feat slots) were not hit: none of the affected feats fired.
- **M4** (Raid logout after another player's kill) was not exercised: no player logged out mid-duel after a kill.
- **M5** (`set_turn` in raid) was not hit.
- **H6** (`quest_all_out`) is not on the Quest server path.

## Limits

- **Feat coverage is 172 of 436 effect methods.** Feats with rare preconditions (opponent character ids, field states, transforms) mostly did not fire. Passives that only send `use_passive_event` never fired in accepted runs.
- **Boss buffs set by the player's feats** (`set_boss_buff_handler` from the alpha side's `on_buff_event` against the boss) did not occur. Buff persistence across duels was exercised through seeded `prf_1_buffs` (rm4) instead: on, limit, expired→unset, non-limit, and reset after cure.
- **Concurrency inside one Game, Quest or Raid process** can only be compared one duel at a time under per-command reseeding (T2). Multi-player raids were compared with players taking turns.
- **Watch abort:** the watcher's replay cut-off depends on the 1 s replay tick. I drained before each leave or rejoin and after the abort, so the full streams are equal. Leaving at an arbitrary replay instant was not compared.
- **Quest "reset":** covered by Morpheus restart (item 20), abort and delete. Quest map skip and compass were covered as item uses, the compass with a full inventory (error 71). Heal items used between lands answered nothing on both sides, because the damage condition did not hold.

## Coverage stats

- **Runs:** 23 accepted (PvP 11, quest 5, raid 5, watch 2), plus 6 shakedown or invalid.
- **Duels:** 85 (84 to the end): 43 PvP, 29 quest CPU, 13 raid boss.
- **Frames:** 114,969 Ruby / 115,024 Rust, keep-alive included; 4,952 steps.
- **Concurrency:** up to 16 clients online at once.
- **Server frame kinds:** 113 distinct.
- **Services:** Match, Game, Watch, Quest, RaidData, Raid, RaidChat.
- **Feats and passives:** 271 feat ids (172/436 effect methods), 24 passives switched on, 18 buff ids.
- **Findings:** 0 new (0 high, 0 medium, 0 low). Known items touched: K1 (r51, unreachable), plus the identical crash K2.

## Files

All files are under `scratchpad/r57a/`:
- `x/`: `mh.py`, `cmp.py`, `scen.py` (r56), `scen57.py`, `bot57.py`, `plan57.py`, `plan.json`, `seedbuf.rb`, `cov.py`, `stats.py`, `ordcmp.py`, `batch_*.sh`;
- `out/<run>/{rb,rs}/{res.json,usage.json,*.log}`, `out/<run>/rb/rb.db`, `out/<run>/rs/rs.db`, `out/<run>/cmp.txt`;
- `feats_used.txt`;
- binaries `unlight-server` (4de9374) and `unlight-server-6c368e0`.
