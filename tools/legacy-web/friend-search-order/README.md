# FriendLink search order

`FriendLink.__linkSet` is a plain AS3 `Object` keyed by avatar ID, and `FriendListContainer` lists search results
with `for (key in __linkSet)`. The order is Adobe Flash Player's AVM2 table order, not a numeric sort.
`web-client/friend-search-order.js` (`createAvmObjectTable`) follows the open-source avmplus core that the player
shares (https://github.com/adobe/avmplus, `core/avmplusHashtable.cpp`, `core/ScriptObject.cpp`):

- A canonical decimal property name becomes an int atom (`String::getIntAtom`) for IDs under 2^28.
- The table is created lazily with 2 pairs. A key starts at `((0x7FFFFFF8 & atom) >> 2) & bitmask`, which for an
  int ID is pair `ID mod pairs`, and probes quadratically (`n = 14`, `i += (n += 2)`).
- `put` never reuses a deleted slot, and the size counts deleted pairs until a rehash. After a new key the table
  grows when `5 * (size + 1) >= 2 * capacity`: it doubles, or rehashes at the same capacity when it holds deleted
  pairs, re-inserting the old slots in order.
- `for..in` lists the int keys in slot order, then the other keys. An ID of 2^28 or more is a string key hashed by
  its pointer, so its place cannot be reproduced; such IDs follow the int keys in insertion order.

An earlier version reproduced Ruffle v0.8.0's hashbrown order with a WASM module. The user decided that the real
Flash Player is the reference (2026-12-08), so that module was removed.

```sh
node tools/legacy-web/check_friend_search_order.mjs
```
