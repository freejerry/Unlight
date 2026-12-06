# FriendLink search order

Pinned Ruffle v0.8.0 (cd4cb8f45f144d5a9209f496ee09b60ad136b5b3) stores dynamic keys in the hashbrown 0.17.1 table. The WASM32 target uses 8-byte control groups. The module uses the same crate's table operations, a 32-bit dynamic-key discriminant and FNV-1a. It supports canonical decimal avatar keys on both sides of Ruffle's 28-bit integer-key cutoff.

Rebuild using Rust 1.91.1 with its wasm32-unknown-unknown standard library.

```sh
bash tools/legacy-web/friend-search-order/build.sh
node --test tools/legacy-web/check_friend_search_order.mjs
```

The output at `web-client/friend-search-order.wasm` is 23,457 bytes. It loads only on the first friend operation that needs the index and each authenticated session instantiates its own table. The module uses the existing static asset origin. Failure to load leaves the existing numeric display order available. Search authorization and raw reply count remain under the existing session rules.

The WASM includes hashbrown 0.17.1 under MIT or Apache-2.0. Its notices are in `web-client/licenses`. The binary also includes Rust 1.91.1 standard library components under the Rust MIT or Apache-2.0 terms. Its MIT notice is included in the same directory. Keep these notices when distributing the binary.
