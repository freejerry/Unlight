import assert from 'node:assert/strict';
import { createAvmObjectTable, createFriendSearchOrder } from '../../web-client/friend-search-order.js';

const makeTable = async () => createAvmObjectTable();
const make = () => createFriendSearchOrder(new AbortController().signal, makeTable);
const rows = (start, end) => Array.from({ length: end - start + 1 }, (_, i) =>
  ({ playerId: start + i + 100, avatarId: start + i, status: 7 }));
const avatarIds = rows => rows.map(({ avatarId }) => avatarId);
const groupA = rows(3, 23);
const groupB = rows(24, 34);
// Worked by hand from avmplus: 11 keys grow the table to 32 atoms (16 pairs), so ID n starts at pair n mod 16.
const cold = [32, 33, 34, 24, 25, 26, 27, 28, 29, 30, 31];
const warm = cold;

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
  [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
assert.deepEqual(avatarIds(await fresh.search(groupB, groupB)), warm);
assert.deepEqual(avatarIds(await make().search(groupB, groupB)), cold);

const colliders = [1, 33, 65, 97, 26, 58, 90, 122, 27, 59, 91, 123, 28, 60, 92, 124, 29, 61, 93, 125, 30, 62, 94];
const collisionRows = colliders.map(avatarId => ({ playerId: avatarId + 100, avatarId, status: 7 }));
assert.deepEqual(avatarIds(await make().search(collisionRows, collisionRows)),
  [65, 90, 59, 28, 61, 62, 33, 26, 123, 60, 124, 125, 1, 58, 91, 92, 93, 94, 122, 27, 97, 29, 30]);

// Three keys grow the table to 16 atoms. Mutating or reassigning a known key keeps its slot and the capacity.
const fullTable = await makeTable();
const full = createFriendSearchOrder(new AbortController().signal, async () => fullTable);
const fullRows = rows(24, 26).map(row => ({ ...row, status: 2 }));
full.page({ type: 1, offset: 0, rows: fullRows });
await full.search([], []);
assert.equal(fullTable.capacity(), 16);
const bucketIds = table => Array.from({ length: table.buckets() }, (_, index) => table.id_at(index));
const fullOrder = bucketIds(fullTable);
full.page({ type: 1, offset: 0, rows: [] });
assert.deepEqual(bucketIds(fullTable), fullOrder);
assert.equal(fullTable.status_at(fullOrder.indexOf(24)), 5);
full.write({ playerId: fullRows[1].playerId, status: 3 });
assert.deepEqual(bucketIds(fullTable), fullOrder);
assert.equal(fullTable.status_at(fullOrder.indexOf(25)), 3);
fullTable.set(25, 2, 1);
assert.equal(fullTable.capacity(), 16);
assert.deepEqual(bucketIds(fullTable), fullOrder);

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

// Five confirmed friends and a two-result search. A refreshed SC12 reassigns the same keys, which keep their slots,
// so the search order is the same before and after the five-minute refresh.
const refreshTable = await makeTable();
const refresh = createFriendSearchOrder(new AbortController().signal, async () => refreshTable);
const friendsPage = { type: 1, offset: 0, rows: rows(6, 10).map(row => ({ ...row, status: 2 })) };
const twoResults = rows(22, 23);
const viewedAt = 100;
const deadline = viewedAt + 300000;
refresh.page(friendsPage, viewedAt);
assert.deepEqual(avatarIds(await refresh.search(twoResults, twoResults)), [22, 23]);
assert.equal(refreshTable.capacity(), 32);

// An early SC12 (including an explicit timed read) leaves those slots intact.
assert.equal(refresh.needsPageRead(1, 0, deadline), false);
refresh.page(friendsPage, deadline);
assert.equal(refreshTable.capacity(), 32);

// Match's background read has no pane timestamp. A first read of another tab or
// page also leaves the shared refresh clock untouched.
refresh.page({ type: 2, offset: 0, rows: [] });
assert.equal(refresh.needsPageRead(2, 0, deadline + 1), true);
refresh.page({ type: 0, offset: 0, rows: [] }, deadline + 1);
refresh.page({ type: 1, offset: 10, rows: [] }, deadline + 1);
assert.equal(refresh.needsPageRead(1, 0, deadline + 1), true);
refresh.page(friendsPage, deadline + 1);
assert.equal(refreshTable.capacity(), 32);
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
