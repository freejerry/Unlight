# Blind review: closing summary (2026-12-10)

Last reviewed rust-backend commit: 497ad4dc. Acceptance standard (user, 2026-12-09): game logic 100% equal;
extreme cases (timing races, signals, fault injection, malformed or never-sent client data, corrupt DB values,
specific Ruby version, deployment) do not count.

## What was compared
- Code: every Ruby def (~4,600) mapped to Rust and read side by side (round 1, 18 areas). Every Rust file had at
  least one full re-read (r10-r12). Each backend push was rechecked through r63, including the three
  extreme-emulation removal commits (r61).
- Runs against the real, unmodified Ruby servers (RNG pinned per command, clock pinned where needed):
  - All 125 client commands in 6 services, 1,897 runs (r55). Multi-client flows (r56).
  - Operator scripts, 108 cases (r57 B).
  - Duels: 85 (r57 A), 157 (r60), 72 (r62), 9 runs (r63). These cover PvP 3vs3, the reward game, quest maps
    (treasure, boss, clear, fail, items, abort), raid (deaths, boss kill, rewards, give-up, boss buffs,
    profound close) and watch (join, leave, rejoin, disconnect).
  - Feat effects fired: 434 of 436, all with identical frames and DB.
  - Also covered: the 43 achievement kinds, shop and lottery, timers, the cache keys of normal flows, and
    the 1,750 constants (mechanically equal).
- Classification of all past findings (r58): 93 logic, 243 extreme, 16 cosmetic, 8 withdrawn. Every logic
  item is fixed (r59). The last one, the watch-name gsub escapes, was restored in 497ad4dc and confirmed.

## Not covered, and why
- Feat effect 415 (`LS:S9`): no action card in the shipped data has a sword 9.
- Feat effect 438: malformed condition `MS:E2+M2+`.
- Feats 344-346 fired only through a quest-land rewrite. Their CPU decks 10129-10131 are referenced by no
  shipped quest, profound or room.
- Server running in a DST time zone (stored times in the spring-forward hour): deployment condition. JST and
  UTC are equal.
- Admin-only `cs_debug_code` residual (N20-1): not player game logic.
- Ruby `transform_of_fire` for other card positions: Rust implements the shipped case (CPU deck 10061) only.
  Unreachable with shipped data.

## Open player-facing logic differences
None.
