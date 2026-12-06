import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFriendSearchOrder } from '../../web-client/friend-search-order.js';

const bytes = readFileSync(new URL('../../web-client/friend-search-order.wasm', import.meta.url));
const makeTable = async () => (await WebAssembly.instantiate(bytes)).instance.exports;
const make = () => createFriendSearchOrder(new AbortController().signal, makeTable);
const rows = (start, end) => Array.from({ length: end - start + 1 }, (_, i) =>
  ({ playerId: start + i + 100, avatarId: start + i, status: 7 }));
const avatarIds = rows => rows.map(({ avatarId }) => avatarId);
const groupA = rows(3, 23);
const groupB = rows(24, 34);
const cold = [32, 33, 34, 28, 29, 30, 31, 24, 25, 26, 27];
const warm = [32, 34, 29, 31, 25, 27, 33, 28, 30, 24, 26];

let loads = 0;
const lazy = createFriendSearchOrder(new AbortController().signal, async () => {
  loads += 1;
  return makeTable();
});
lazy.clear();
lazy.page({ type: 1, offset: 0, rows: [] }, 5);
assert.equal(loads, 0);
assert.equal(lazy.needsPageRead(1, 0, 300005), false);
assert.equal(lazy.needsPageRead(1, 0, 300006), true);
assert.deepEqual(avatarIds(await lazy.search(groupB, groupB)), cold);
assert.equal(loads, 1);

const fresh = make();
assert.deepEqual(avatarIds(await fresh.search(groupB, groupB)), cold);
assert.deepEqual(await fresh.search([], []), []);
assert.deepEqual(avatarIds(await fresh.search(groupB, groupB)), cold);

const existing = make();
const linked = { ...groupB[2], status: 2 };
existing.page({ type: 1, offset: 0, rows: [linked] });
assert.deepEqual(avatarIds(await existing.search(groupB, groupB.filter(row => row.avatarId !== 26))),
  cold.filter(id => id !== 26));
existing.write({ playerId: linked.playerId, status: null });
assert.deepEqual(avatarIds(await existing.search(groupB, groupB)), cold);

assert.deepEqual(avatarIds(await fresh.search(groupA, groupA)),
  [4, 21, 6, 23, 17, 19, 12, 14, 8, 10, 20, 5, 22, 7, 16, 18, 3, 13, 15, 9, 11]);
assert.deepEqual(avatarIds(await fresh.search(groupB, groupB)), warm);
assert.deepEqual(avatarIds(await make().search(groupB, groupB)), cold);

const colliders = [1, 33, 65, 97, 26, 58, 90, 122, 27, 59, 91, 123, 28, 60, 92, 124, 29, 61, 93, 125, 30, 62, 94];
const collisionRows = colliders.map(avatarId => ({ playerId: avatarId + 100, avatarId, status: 7 }));
assert.deepEqual(avatarIds(await make().search(collisionRows, collisionRows)),
  [26, 58, 62, 94, 29, 61, 93, 125, 27, 59, 91, 123, 97, 1, 33, 65, 28, 60, 92, 124, 30, 90, 122]);

// Three live keys fill four buckets. Mutating a known FriendLink in place must
// retain the order even where a property assignment would reserve a new bucket.
const fullTable = await makeTable();
const full = createFriendSearchOrder(new AbortController().signal, async () => fullTable);
const fullRows = rows(24, 26).map(row => ({ ...row, status: 2 }));
full.page({ type: 1, offset: 0, rows: fullRows });
await full.search([], []);
assert.equal(fullTable.buckets(), 4);
const bucketIds = table => Array.from({ length: table.buckets() }, (_, index) => table.id_at(index));
const fullOrder = bucketIds(fullTable);
full.page({ type: 1, offset: 0, rows: [] });
assert.deepEqual(bucketIds(fullTable), fullOrder);
assert.equal(fullTable.status_at(fullOrder.indexOf(24)), 5);
full.write({ playerId: fullRows[1].playerId, status: 3 });
assert.deepEqual(bucketIds(fullTable), fullOrder);
assert.equal(fullTable.status_at(fullOrder.indexOf(25)), 3);
fullTable.set(25, 2, 1);
assert.equal(fullTable.buckets(), 8);

// Flash uses zero as the deletion sentinel. A real zero key survives while
// its first matching slot is still spliced from the affected list.
const zeroTable = await makeTable();
const zero = createFriendSearchOrder(new AbortController().signal, async () => zeroTable);
zero.page({ type: 1, offset: 0, rows: [
  { avatarId: 0, playerId: 100, status: 2 }, { avatarId: 24, playerId: 124, status: 2 },
] });
await zero.search([], []);
zero.write({ playerId: 100, status: null });
zero.page({ type: 1, offset: 0, rows: [] });
assert.ok(bucketIds(zeroTable).some((id, index) => id === 0 && zeroTable.status_at(index) === 2));
assert.equal(zeroTable.status_at(bucketIds(zeroTable).indexOf(24)), 5);

// The stock refresh witness has five confirmed friends and a two-result search.
const refreshTable = await makeTable();
const refresh = createFriendSearchOrder(new AbortController().signal, async () => refreshTable);
const friendsPage = { type: 1, offset: 0, rows: rows(6, 10).map(row => ({ ...row, status: 2 })) };
const twoResults = rows(22, 23);
const viewedAt = 100;
const deadline = viewedAt + 300000;
refresh.page(friendsPage, viewedAt);
assert.deepEqual(avatarIds(await refresh.search(twoResults, twoResults)), [23, 22]);
assert.equal(refreshTable.buckets(), 8);

// An early SC12 (including an explicit timed read) leaves those slots intact.
assert.equal(refresh.needsPageRead(1, 0, deadline), false);
refresh.page(friendsPage, deadline);
assert.equal(refreshTable.buckets(), 8);

// Match's background read has no pane timestamp. A first read of another tab or
// page also leaves the shared refresh clock untouched.
refresh.page({ type: 2, offset: 0, rows: [] });
assert.equal(refresh.needsPageRead(2, 0, deadline + 1), true);
refresh.page({ type: 0, offset: 0, rows: [] }, deadline + 1);
refresh.page({ type: 1, offset: 10, rows: [] }, deadline + 1);
assert.equal(refresh.needsPageRead(1, 0, deadline + 1), true);
refresh.page(friendsPage, deadline + 1);
assert.equal(refreshTable.buckets(), 16);
assert.equal(refresh.needsPageRead(1, 0, deadline + 2), false);
assert.equal(refresh.needsPageRead(1, 10, deadline + 2), true);
assert.equal(refresh.needsPageRead(0, 0, deadline + 2), false);
refresh.clear();
assert.deepEqual(avatarIds(await refresh.search(twoResults, twoResults)), [22, 23]);

// Removing a relationship resets the shared clock. A subsequent status write
// also invalidates the loaded views belonging to the old and new relation types.
refresh.write({ playerId: friendsPage.rows[0].playerId, status: null });
assert.equal(refresh.needsPageRead(0, 0, deadline + 3), true);
refresh.page({ type: 2, offset: 0, rows: [] }, deadline + 3);
assert.equal(refresh.needsPageRead(0, 0, deadline + 4), true);
refresh.page({ type: 0, offset: 0, rows: [] }, deadline + 4);
assert.equal(refresh.needsPageRead(1, 0, deadline + 5), false);
refresh.write({ playerId: friendsPage.rows[1].playerId, status: 3 });
assert.equal(refresh.needsPageRead(1, 0, deadline + 5), true);
assert.equal(refresh.needsPageRead(2, 0, deadline + 5), true);
assert.equal(refresh.needsPageRead(0, 0, deadline + 5), false);

const unavailable = createFriendSearchOrder(new AbortController().signal, async () => { throw Error('unavailable'); });
assert.deepEqual(avatarIds(await unavailable.search(groupB, [...groupB].reverse())), avatarIds(groupB));
assert.equal(unavailable.needsPageRead(1, 0, 300001), false);
console.log('Cold, warm, repeated, related, deleted, collision, full-bucket mutation, zero sentinel, refresh, and unavailable friend order checks passed.');
