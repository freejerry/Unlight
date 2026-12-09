# Round 57 summary (logic only)

- A (duel-heavy runs, real Ruby vs Rust 4de9374/6c368e0): 85 duels (43 PvP, 34 quest, 13 raid) plus watch flows,
  ~115k frames per side, 271 feat ids / 172 feat effects, 24 passives. 0 game-logic differences. Mismatches seen were
  wall clock, shared RNG with concurrent duels, AI timer order and harness limits; all matched on rerun.
- B (operator scripts, 5bda131): 107/108 equal; S3 leftover is two extra model cache keys with DB-equal values (not logic).
  Net items are timing/fault injection only (EXTREME).
