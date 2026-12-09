# Round 62 A: engineering the last 44 obtainable feat effects (real Ruby vs Rust 497ad4dc)

BRIEF rules followed:
- I did not read tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory.
- I ignored Rust comments that claim parity.
- `/home/user/Unlight` was not modified (only `git fetch` and `git archive`).

Scope: game logic only. Each process ran one duel at a time.

## Result

- **Game-logic differences: 0.**
  - 18 PvP runs, 72 seeded 3vs3 duels.
  - All 18 runs: per-client streams **0 differ**.
  - Bot feat/passive/buff logs: identical between Ruby and Rust in every run.
  - DB diffs: 0, except one timing row. In `p62b_0` the `channels.count` timer ticked inside the harness's 1-second shutdown window (same cause as r60 N6).
- **Feat-effect coverage (`feats.feat_no`, 436 distinct):**
  - Before r62: **384**.
  - After r62: **426**.
- **The 44 obtainable effects that were still unfired:**
  - **42 fired.** Each fired identically on both sides, most of them in several independent duels (table below).
  - **438 was skipped as instructed.** Its condition `MS:E2+M2+` is malformed.
  - **415 (脅嚇, `LS:S9`) is unreachable with shipped data.** It needs an action card whose face-up sword value is exactly 9 (`search_check(…, SWD, 9)`, `rule/entrant.rb:1626`). No action card has a 9 on either face: `select count(*) from action_cards where (u_type=1 and u_value=9) or (b_type=1 and b_value=9)` returns 0. I did not check whether Rust behaves the same, because the condition cannot be reached.
- **Monster-only effects:** not attempted (optional). 8 remain unfired: 152, 266, 338, 339, 344, 345, 346, 364.

## Setup

- **Rust:** `git archive 497ad4dc server-rs app/server` into `scratchpad/r62a/src`, then `cargo build --release --offline -p unlight-server`. The binary is `r62a/unlight-server`. `app/server/src` is identical to the checkout.
- **Ruby:** pre-2.7 production Ruby with the shims `asblank.rb` and `stub/inline.rb`, unchanged.
- **Harness:** copied to `r62a/x`, with the same ports, memcached and RNG pinning as r60.
- **Clean-up of r60:** I saved r60's fired feat ids to `r62a/feats_used_r60.json`, then deleted `r60a/out`.

### Cooperative bot (`r62a/x/bot62.py`, CoopBot)

Both bots of a duel apply the same rules to their own frames, so they agree on what to do without sharing any state:

- **Target tracking.** A target feat_no counts as done once either side's `sc_entrant_use_feat_event` shows it. Each bot sees both sides' feat events in its own stream.
- **Shared distance.** Each turn both bots compute the same wanted distance. They vote over the open targets of the two current cards, ordered by card id, and every third turn serve one side's distances only.
- **One mover.** Only one bot moves each turn: the lower card id on even turns, the other on odd turns. It plays M cards to reach the wanted distance exactly. The other bot stays, which also heals 1 HP (`Entrant#move`, `DIRECTION_STAY`).
- **Hoarding and cycling.**
  - Each card in hand is scored against the open targets.
  - Cards scoring 0 are always played into the move phase with a non-move face up, so they do not change the distance.
  - When the hand has 4 or more cards, the 2 lowest-scoring cards are played the same way, so the hand turns over.
  - This builds up special-card sums and exact five-card sets.
- **Feats only.** In attack and defence the bot plays only a target feat's minimal combination, never extra damage. Duels therefore run the full turn count.
- **Chara changes.** The bot switches away (direction 3) as soon as its current chara has no open targets, choosing the alive chara with the most open targets. Forced changes use the same order.

### Condition rules learned from Ruby and applied to the bot

1. **Wild-card count next to an exact wild value.** `Feat.condition_check_gen` (`model/feat.rb:262-264`) turns `W*n` into `table_count >= n+1` when the condition also has an exact wild value `Wk`. So `MS:W3,W*2` (361) needs 3 cards and `LM:W4,W*3` (363) needs 4. The r60 bot played one card too few.
2. **惑わしの一幕 (349, `MS:D4+,W*1`).** `skip_check_feat` (`chara_card.rb:25990-25993`) also requires exactly one non-DEF card type on the table. The bot now adds one card with a non-D face up.
3. **バックスタブ (41).** `check_back_stab_feat` (`chara_card.rb:6119-6124`) is only checked while the foe is paralysed. Card 2041 also carries feat_no 262 (`LMS:E2+`, which paralyses the foe). The bot uses 262 as an enabler, reads the foe's paralysis from `sc_buff_on_event` (state 2), and then plays `MS:A5+`.
4. **Exact values.** `search_check` compares the face-up value only (`ActionCard#battle_point` / `check_exist_wld_card_value?`).

### Deck plans

| plan | duels | contents | result |
|---|---|---|---|
| `plan62.json` | 24 (6 groups run) | greedy, all 43 targets about 3 or more times | 29 of 43 fired |
| `plan62b.json` | 16 | round-robin over cards for the 13 still open | 36 fired |
| `plan62c.json` | 16 | the 6 still open; adds hand cycling | 38 fired: 307 and 429 |
| `plan62d.json` | 16 | 2041 / 593-595 / 625-627 rotation; adds rules 1-3 | 42 fired: 41, 349, 361 and 363 |

## Runs

| runs | duels | streams | DB |
|---|---|---|---|
| p62_0 … p62_5 | 24 | 0 differ (all) | 0 diffs (all) |
| p62b_0 … p62b_3 | 16 | 0 differ (all) | p62b_0: `channels.count` 8/0 (shutdown-window timer tick, timing); the others 0 |
| p62c_0 … p62c_3 | 16 | 0 differ (all) | 0 (all) |
| p62d_0 … p62d_3 | 16 | 0 differ (all) | 0 (all) |

Totals: 144 bot-sides, 85 voluntary chara changes, 23 forced (dead) chara changes, 64 distinct feat ids fired.

## Findings

None. No game-logic difference was found.

## Coverage table (the 44 targets)

Columns:
- **feat id:** the first feat id seen.
- **first run:** the first run where it fired.
- **times:** the number of bot-side observations across runs. Each firing is seen by both bots, so divide by 2 for the number of firings.

| feat_no | feat id | first run | times |
|---|---|---|---|
| 39 | 22 | p62_0 | 8 |
| 41 | 888 | p62d_2 | 6 |
| 46 | 106 | p62_0 | 6 |
| 56 | 170 | p62_0 | 10 |
| 57 | 172 | p62_0 | 8 |
| 102 | 370 | p62_0 | 10 |
| 117 | 414 | p62_0 | 8 |
| 125 | 438 | p62_0 | 6 |
| 130 | 457 | p62_0 | 6 |
| 163 | 567 | p62_0 | 4 |
| 164 | 569 | p62_0 | 6 |
| 183 | 643 | p62_5 | 6 |
| 187 | 655 | p62_1 | 4 |
| 195 | 682 | p62b_1 | 2 |
| 202 | 703 | p62_2 | 2 |
| 203 | 706 | p62_2 | 2 |
| 207 | 718 | p62_2 | 4 |
| 215 | 734 | p62b_1 | 4 |
| 233 | 790 | p62_2 | 2 |
| 241 | 820 | p62b_0 | 8 |
| 261 | 879 | p62_1 | 4 |
| 263 | 885 | p62b_1 | 6 |
| 278 | 948 | p62_3 | 2 |
| 293 | 996 | p62_1 | 2 |
| 299 | 1005 | p62_3 | 2 |
| 300 | 1008 | p62_3 | 2 |
| 307 | 1030 | p62c_1 | 2 |
| 311 | 1047 | p62_0 | 2 |
| 312 | 1050 | p62_0 | 2 |
| 325 | 174 | p62_2 | 2 |
| 328 | 1101 | p62b_1 | 4 |
| 349 | 1188 | p62d_0 | 22 |
| 354 | 1203 | p62_1 | 2 |
| 361 | 1223 | p62d_0 | 30 |
| 363 | 1229 | p62d_0 | 30 |
| 392 | 1365 | p62_2 | 2 |
| 393 | 1371 | p62_0 | 2 |
| 410 | 1476 | p62b_0 | 4 |
| 415 | — | unreachable (no S9 card) | 0 |
| 423 | 1533 | p62_1 | 4 |
| 429 | 1552 | p62c_1 | 2 |
| 438 | — | skipped (malformed condition) | — |
| 441 | 1627 | p62_1 | 2 |
| 446 | 1648 | p62b_0 | 6 |

## Clean-up

- All servers were killed after each run, and both memcached instances (11271, 11272) are stopped.
- `r60a/out` was deleted. `r62a/out` is 427 MB, and disk is 45 % used.
- Logs are capped by the harness at 1 MB head and tail.
