# Blind review round 59: recheck of the r58 "needs recheck" items (rust-backend 5bda131)

Standard: game logic 100% equivalent (user decision 2026-12-09). Values the real client never sends
(malformed or empty frames, hand-built protocol sequences) count as EXTREME.

| Item | Result | Evidence |
|---|---|---|
| M10 items 500-505 without effect | FIXED | live_avatar_items.rs:464-506 returns USE_ITEM_FALSE after reverting state; game.rs:1377-1391 runs `@reward.update` and its pumps before `check_use_item_false` raises, as duel_controller.rb:121-131. |
| M11 combine stale binder / duplicate material id | FIXED | combine.rs:1415-1437 uses the cached binder slot rows and `retain` removes every copy of a matched id, as chara_card_deck.rb:97-107 (`list.delete`). |
| M12 GlobalChat help queue index past list | FIXED | global_chat.rs:340-344 raises `size' for nil` when idx > candidates, as global_chat_controller.rb:172. |
| R2-L2 item_calc_check extra refresh | FIXED | achievement.rs:1907-1913 uses item_count_no_refresh; Ruby achievement.rb:1591-1599 reloads `avatar.item_inventories` (r=true) first, so both count fresh NOT_USE rows. |
| R2-L3 AI room player fields | FIXED | matching.rs:703-711 sends nil level/point/win/lose/draw. |
| R11-L4 infection serial chars vs bytes | FIXED | live_avatar_money.rs:292-310 decodes rawstr bytes and counts bytes. |
| R4-L10 empty buy packet | EXTREME (reclassified) | Needs an empty frame body; the client never sends it. |

Also reclassified: r18 S-F3 Game part (a second Login on the same socket) needs a hand-built
protocol sequence the client never sends, so it is EXTREME under the same rule.
Only open item close to logic: N20-1 residual (admin-only cs_debug_code), not player game logic.

r57 B results (operator scripts at 5bda131): 107/108 cases equal on stdout, exit code, DB,
memcached and files. S2, S3 (DB/stdout), S5, S6 fixed; S4 backup CSVs all equal. Leftover:
S3 case bpe14 Rust leaves `Achievement:1`/`Achievement:285` model cache entries that Ruby does
not; values equal the DB rows, so no game-visible effect (cache only, not logic).
Net items N54-3 / N56-1 fixed; N52-1 remainder appears only under freeze/resume fault injection (EXTREME).
