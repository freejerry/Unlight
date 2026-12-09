# Round 63 A: the 8 monster-only feat effects (real Ruby vs Rust 497ad4dc)

BRIEF rules followed:
- I did not read tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory.
- I ignored Rust comments that claim parity.
- `/home/user/Unlight` was not modified.

Scope: game logic only. Each process ran one duel at a time. I compared frame content and DB only.

Setup:
- Same build and harness as r62 (`scratchpad/r62a`, binary from `git archive 497ad4dc`).
- New `x/bot63.py` (HoldBot). It holds the player at a fixed distance so the CPU or boss stays in its feat's range. Everything else is the r57 SmartBot.
- `x/scen57.py` gains:
  - `lm=land:cpu,...`, which rewrites `quest_lands.monstar_no` for a single-land quest;
  - `pdata`, which swaps `profounds.data_id`;
  - `predmg`, which inserts earlier raid damage;
  - deck lists by `+`-joined card ids.

## Result

- **Game-logic differences: 0.**
  - 9 runs: 3 quests and 6 raids, 3 duels each in raid (A, B, C) and 3 quest duels per run.
  - DB diffs: 0 in every run.
  - Feat-use mismatches between Ruby and Rust: 0 (`x/cov63.py` "usage mismatch []").
- **All 8 targets fired, identically on both sides.**
- **Feat-effect coverage (`feats.feat_no`, 436 distinct):**
  - Before r63: **426**.
  - After r63: **434**.
  - The 2 left are the r62 exclusions:
    - 438: malformed condition, skipped as instructed;
    - 415 `LS:S9`: no action card has a face-up sword 9.

## Carriers and how each was reached

| feat_no | Name / condition | Gating found (Ruby `model/chara_card.rb` / Rust `rule/feats.rs`) | Shipped carrier | How reached | Fired in |
|---|---|---|---|---|---|
| 152 | 深淵からの視線 `MS:W*3` (defence) | none | card 20009 アリス, CPU decks 10058 and 10060 → quest lands 20250 and 20252. Only quest 30002 'テスト用1' uses them. | single-land quest 973 on land 20250, hold=2 | q63a |
| 266 | プリムローズ `LMS:W*1` (attack) | `skip_check_feat` :25978, needs a foe with the `female` attribute. Rust feats.rs:127-131. | boss 30017, CPU 40017, profounds 2009–2012 | `pdata=2009`, all-female player decks (cards 120, 200, 270, 280, 360, 380) | r63b: A, B and C duels |
| 338 | 踏み抜き `S:D3*2` (defence) | none | turtle bosses 30036–30039 and 30119–30121 (CPU 40036–40039, 40119–40121). Profounds 3040, 2047, 1061, 3086, 2091, 1091. | `pdata=1061` (30038, 贔屓) and `pdata=1091` (30121) | r63a ×3, r63c, r63d ×11 |
| 339 | 槍吹雪 `LMS:E3*2` (attack) | `skip_check_feat` :25970, needs `PASSIVE_CARAPACE` (身隠し, passive id 35, wire no 31). Carapace turns on at `current_hit_point_max/3 >= hit_point` (:1984). Rust feats.rs:125, passives.rs:890-893. | same turtle bosses (all have passive 35) | `pdata=1061 predmg=700`: boss 30038 at 304/1000, so carapace is on from turn 1. Longer duels (30 turns) so the boss draws two E3. | r63c (Br duel) |
| 344 | `LM:A3+` (attack) | none | cards 20032–20034 in CPU decks 10129–10131 | lm rewrite (see note) | q63b ×3, q63c |
| 345 | `S:E1+` (attack) | none | same | lm rewrite | q63b ×3, q63c |
| 346 | `SM:E3+` (defence) | `skip_check_feat` :25986, `hp <= hit_point*2` skips, so HP must be below half. Rust feats.rs:133. | same | lm rewrite, hold=1 | q63b ×2 |
| 364 | ブロック `MS:D2+,S2+` (defence) | none | cards 20036–20044, CPU decks 10199–10201, 10217–10219, 10235–10237, 10496, 10501, 10506. Lands 20679, 20684, 20689, 20694, 20699, 20704, 20709, 20714, 20719. | single-land quests on lands 20679, 20699 and 20714, hold=2 | q63a |

**Note on 344, 345 and 346 (not reachable with shipped data alone).**
- Cards 20032–20034 sit only in CPU decks 10129–10131. Their `cpu_card_datas.chara_card_id` is `1137+1137+2003x`.
- No shipped `quest_lands.monstar_no`, `profound_datas.core_monster_id`, `cpu_room_datas` row, CSV or server code references decks 10129–10131.
- So no player can meet these CPUs in shipped content. I reached them only by rewriting three quest lands (`lm=20253:10129,20064:10130,20142:10131`).
- Both servers run them identically once they are wired in.

## Runs

| Run | Scenario | Streams differ | DB diffs | Cause of stream diff |
|---|---|---|---|---|
| q63a | quests 973/10432/727/907, single land, strong deck, hold=2 | 0/1 | 0 | - |
| q63b | lm rewrite to 10129–10131, strong deck, hold=1 | 1/1 | 0 | CPU AI tick vs phase timer: same frames, order of `set_direction`/`init_done` swapped (#4027) |
| q63c | same as q63b, mid deck, hold=2 | 1/1 | 0 | same CPU AI tick reordering (#768) |
| r63a | pdata 1061, predmg 700, 10 turns | 0/7 | 0 | - |
| r63b | pdata 2009, female decks, 10 turns | 0/7 | 0 | - |
| r63c | pdata 1061, predmg 700, 30 turns | 1/7 | 0 | shared dice RNG offset by one value in Cr's duel. Keep-alive counts differ (rb 104, rs 101); the keep-alives reseed the shared RNG. One extra damage frame follows. Excluded concurrent-RNG timing. |
| r63d | pdata 1091 (boss 30121), predmg 850, 30 turns | 1/7 | 0 | same dice offset (keep-alives rb 62, rs 59). Boss feat use was identical: 1139×50, 1142×30, 1145×11 on both sides. |

## Findings

None. Every target fired with identical feat events, damage and state frames on both servers, and the DB matched in all 9 runs.

The only stream differences fall under two timing causes already characterised and excluded by the rules:
- the CPU AI tick racing the phase timer;
- keep-alive reseeding of the shared RNG.

These are not game-logic differences, so I did not rerun them as findings. The fired-feat sets themselves were checked twice: 338 fired in four runs and 344/345 in two runs each.

## Clean-up

- Servers: none left running.
- memcached 11271 and 11272: stopped.
- `r62a/out` is kept (about 600 MB) in case reruns are wanted. Disk has 38 GB free.
