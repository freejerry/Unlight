# Round 60 A: feat-effect coverage runs (real Ruby vs Rust 5bda131, regression check on a5fe92eb)

I followed the BRIEF rules:
- I did not read tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory.
- I ignored Rust comments that claim parity.
- `/home/user/Unlight` was not modified. I only ran `git fetch` and `git archive`.

Scope for this round is **game logic only**. Timing, concurrent-RNG, fault, malformed-input and cross-connection ordering differences are not reported. I ran one duel per process at a time.

## Result in one paragraph

- **Game-logic differences found: 0.**
- **Every stream or DB difference was traced to a timing cause** (listed in "Non-findings" below). Each one was either rerun, and did not come back on the rerun, or it reads a wall-clock value that the harness does not pin.
- **Coverage of feat effects (`feats.feat_no`, 436 distinct):**
  - before r60 (r57 logs): **172 of 436**, from 271 feat ids;
  - after r60: **384 of 436**, from 657 feat ids (521 fired in r60).
  - Of the 264 feat effects that had never fired, **212 fired in r60**:
    - 181 of the 225 that player-obtainable cards carry;
    - 31 of the 39 that only monsters carry.
- **The three items you asked for:**
  - **Player feats putting buffs on a raid boss:** covered. Player feats set 12 distinct boss buff ids, 271 `sc_add_buff_limit` frames in all, across 18 raid runs. 31 of the 60 player-obtainable "set a state on the foe" feat effects fired against the boss. The `prf_*_buffs` round trip through memcached, the cure and re-apply on each turn, and expiry all matched (apart from wall-clock remaining seconds).
  - **`use_passive`:** covered. In Ruby the only sender is `transform_of_fire` (creator passive 7). It fired in quest 973 (CPU deck 10061, card 20020 transforms to 20011 when it reaches 0 HP). The frames were identical: `sc_entrant_use_passive_event [0,7]`, then the 20011 duel continued the same on both sides.
  - **Leaving a watch mid-replay without draining:** covered by 2 runs. The watchers sent `cs_watch_finish`, `cs_watch_cancel` and a second `cs_watch_start` while replay frames were still queued, then rejoined. There were no crashes, DB diffs were 0, and the end state was the same. Stream differences were only where in the live duel each re-join landed, which is timing.
- **Regression check on a5fe92eb** (the coordinator's latest target, which replaces the c91b766 check): 3 PvP groups (12 duels), 1 quest run (6 duels) and 1 raid run (3 boss duels).
  - Frame content: identical in all 5 runs.
  - DB: identical, except one `channels.count` row in `a_p60_0`. This is a 60-second timer tick that landed in the harness's 1-second shutdown window after the clients were closed. It is timing, see N6.

## Setup

- **Code under test:**
  - **5bda131**: `git archive 5bda131 server-rs app/server` into `scratchpad/r60a/src`, then `cargo build --release --offline -p unlight-server`. The binary is `r60a/unlight-server`.
  - **c91b766**: built as `r60a/unlight-server-c91`, but not run (superseded).
  - **a5fe92eb**: built into `r60d/src`; the binary is `r60a/unlight-server-a5f`.
- **Ruby:** pre-2.7 production Ruby with the shims `asblank.rb` and `stub/inline.rb`, unchanged from r57.
- **Harness:** `r60a/x` (the r57 harness, with paths updated).
  - Ports: 23400–23449 for Ruby, 23450–23499 for Rust.
  - memcached: 11272 for Ruby, 11271 for Rust.
  - RNG: Ruby `srand(seed)` in each receive wrapper, Rust `UNLIGHT_KERNEL_SRAND`.
  - Compare: `cmp.py` does a per-client stream compare plus a full DB diff by rowid. `sdiff.py` (new) aligns streams with difflib and masks the wall-clock seconds field of `sc_add_buff_limit`.
- **Bot changes for r60** (`bot57.py`):
  - The feat phase now comes from the `feats.caption` prefix (`[攻撃:` attack, `[防御:` defence, `[移動:` move). In r57 it was guessed from card letters, and that guess was wrong for about 340 of the unfired feat rows (most move and defence feats were played in the attack phase).
  - Feats in a target set come first; the rest are rotated by turn.
  - The preferred distance is weighted toward target feats, and every 4th turn it is deliberately varied.
  - Voluntary chara changes happen on turns 3, 6, 9, 12 and 15, choosing the alive chara with the most target feats.
  - The condition parser now handles `[SAD]n+`, `=` and table counts `W*n` (W* now consumes the whole table and is evaluated last).
  - Extra damage cards are only added when every requirement is a `+` sum.
- **Deck plans:**
  - `plan60.json`: 32 duels, built greedily over the 225 obtainable unfired feat_no. Cards come only from kinds 0/8/12/13 plus treasure cards.
  - `plan60b.json`: 24 duels over the 105 that were still unfired after the first pass, with a target file narrowed to those.
- **Quest runs** (`quest_targets`): single-land rewrites in the DB copy of quests 973 (land 20253, CPU 10061 creator), 10432 (20719), 727 (20064), 907 (20142), 967 (20194) and 20999 (20365), with the player decks strong, feat/strong/mid or mid2/feat2/strong.
- **Raid runs** (`raid_multi`):
  - 5 runs with buff decks: `rdecks60.json`, 15 three-card decks that cover all 60 obtainable buff-on-foe feat_no.
  - 12 runs with `profounds.data_id` swapped to profound data 1, 22, 32, 33, 34, 39, 40, 1002, 1049, 1061, 1101 and 2009, the bosses that carry unfired monster feats.
  - The rule for "buff-on-foe feat" is a method with `on_buff_event(false, …foe…)` whose `@feats_enable[FEAT_X]` maps to feat_no through the `FEAT_SMASH,…=(1..447).to_a` list in `chara_card.rb`.

## Runs

| run | kind | duels | result (streams / DB) |
|---|---|---|---|
| p60_0 … p60_7 | PvP 3vs3, plan60 groups 0-7 | 32 | 0 differ / 0 diffs (all 8) |
| p60b_0 … p60b_5 | PvP 3vs3, plan60b groups 0-5 | 24 | 0 differ / 0 diffs (all 6) |
| qt1 | quests 973,10432,727,907,967,20999 (strong) | 6 | 0 / 0 (use_passive here) |
| qt2 | same, feat/strong/mid | 6 | 1 differ / 5 diffs: timing N1; **rerun qt2r: DB 0**, only CPU-vs-player interleaving left |
| qt3 | same, mid2/feat2/strong | 6 | 0 / 0 |
| rb0 … rb4 | raid, buff decks | 15 | rb4 0/0; rb0-rb3 timing N2/N3/N4; **rerun rb0f (faketime): DB 0**, only the minute-boundary passive flip N2 |
| rp1 … rp2009 (12) | raid, swapped bosses | 36 | 10 clean; rp39 and rp2009 timing N3/N4 |
| wn1, wn2 | watch leave mid-replay, no drain | 2 | DB 0; streams differ, timing N5 |
| a_p60_0, a_p60_3, a_p60b_0 | **a5fe92eb** PvP | 12 | 0 differ; a_p60_0 DB `channels.count` N6 |
| a_qt1 | **a5fe92eb** quests | 6 | 0 / 0 |
| a_rb0f | **a5fe92eb** raid (faketime) | 3 | 0 / 0 |

Totals:
- 43 runs and 157 duels, played to the end on both sides: 68 PvP, 30 quest, 57 raid boss duels, 2 watched.
- 227 bot-sides.
- Every bot's feat/passive/buff log was identical between Ruby and Rust, except in the 8 runs whose cause is in N1–N4.

## Findings

None. No game-logic difference was found.

## Non-findings (timing; each traced and, where it can be repeated, rerun)

- **N1 – CPU AI tick vs duel phase (qt2, quest 727).**
  - At stream #902 Rust's CPU added its move card just before `sc_duel_move_card_drop_phase_start`; Ruby's CPU added it 4 waits later.
  - The CPU's move card then counted differently, so initiative and the rest of the duel diverged, and with it exp, gems and energy in the DB.
  - Cause: the CPU AI timer (1 s) against the duel timer phase. The rerun `qt2r` (same seed and decks) had 0 DB diffs; the only stream difference left was CPU-vs-player action interleaving in one move phase.
- **N2 – Wall-clock minute selects harden/absorp** (rb0, rb1 Cr, rb2, rb3 Br, rb0f). Boss passives 11 and 12 read `Time.now.min` (Ruby `chara_card.rb:1181`, Rust `rule/passives.rs:446-472`, which is the same logic). The two sides crossed a minute boundary in different turns. Under harden, physical damage is quartered, which gave the rb3 DB diffs. With faketime pinned (rb0f, a_rb0f) the flip moved to a single turn (rb0f) or went away (a_rb0f).
- **N3 – Boss buff expiry by wall clock** (rp39, rp2009).
  - `reset_buff_data_handler` (`raid_controller.rb:414-425`) re-applies a stored boss buff only while `now <= limit`. Ruby had 1 second left and re-applied buff 6; Rust had passed the limit.
  - The remaining-seconds field of `sc_add_buff_limit` also differs by about 1 s everywhere, so `sdiff.py` masks it.
- **N4 – Shared RNG reseeded by other connections' commands** (rb1 Br, rp39 Cr). A battle roll was offset by exactly one draw: `2,0,2,0,…` against `0,2,0,2,…`. The keep-alives from the 6 other raid clients reseed the shared generator, so this is the concurrent-RNG case you excluded.
- **N5 – Watch rejoin snapshot point** (wn1, wn2).
  - Without draining, `cs_watch_start` snapshots the live duel at whatever point the real duel has reached, for example damage `7,0,2` against `6,0,1`. One extra queued replay frame can be sent before the restart.
  - In wn2 Rust's game connections for A and B closed by the 180 s idle check during the 120 s "drain end" wait, while Ruby's tick had not reached them yet. Both sides close idle connections: Ruby `ulserver.rb:278` then `logout`/`close_connection`, Rust `services/game.rs:1750-1758`.
  - DB diffs were 0 in both runs.
- **N6 – `channels.count` in a5fe92eb a_p60_0.** The 60 s `update_login_count` timer (Ruby `matching.rb:68-71`, Rust `matching.rs:586-624`) ticked at 17:18:29.44. That is inside the harness's 1 s window between closing every client and SIGKILL, so the player list was empty and 0 was saved. Ruby's tick at :32 fell before its own shutdown, with 8 players. The same group on 5bda131 (p60_0) had 0 diffs.

## Coverage stats

- **Feat effects (feat_no):**
  - 436 distinct in total;
  - **172 fired before r60, 384 after.** That is +212, of which 181 are obtainable and 31 monster-only.
- **Still unfired, obtainable (44):** 39, 41, 46, 56, 57, 102, 117, 125, 130, 163, 164, 183, 187, 195, 202, 203, 207, 215, 233, 241, 261, 263, 278, 293, 299, 300, 307, 311, 312, 325, 328, 349, 354, 361, 363, 392, 393, 410, 415, 423, 429, 438, 441, 446.
  - Most need large sums of special (E) cards, an exact multi-card set (for example `S1,A1,D1,M1,E1`), or a single distance the opponent bot keeps moving away from.
  - 438 has a malformed condition (`MS:E2+M2+`).
- **Still unfired, monster-only (8):** 152, 266, 338, 339, 344, 345, 346, 364. The CPU did not choose these in the duels played.
- **Feat ids:** 657 fired in total (271 in r57, plus 521 seen in r60).
- **Passives:** `use_passive` fired (passive 7). 36 distinct passive ids were switched on in r60 duels.
- **Boss buffs set by player feats:** buff ids 1, 2, 4, 6, 7, 9, 10, 12, 14, 16, 17 and 21 (271 frames). 31 of the 60 obtainable buff-on-foe feat_no fired against a boss.
- **Clean-up:** all servers were killed and both memcached instances stopped. Driver logs are capped at 1 MB head and tail; `out/` is 1.0 GB. Disk is 46 % used.
