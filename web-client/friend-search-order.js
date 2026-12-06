// FriendLink's dynamic object stays alive for the authenticated session.
// Only the display order comes from it. Authorization still uses the session's current rows.
const SEARCH = 7;
const VIEW_REFRESH_MS = 5 * 60 * 1000;
const PAGE_TYPE = [0, 0, 1, 2, -1, -1, 1];

async function loadBuckets(signal) {
  const response = await fetch(new URL('./friend-search-order.wasm', import.meta.url), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Friend search order unavailable.');
  return (await WebAssembly.instantiate(await response.arrayBuffer())).instance.exports;
}

function createIndex(table, viewedOffsets) {
  const known = new Map();
  const slots = [new Map(), new Map(), new Map()];
  const put = (row) => {
    table.set(row.avatarId, row.status, 1);
    known.set(row.avatarId, row);
  };
  const updateStatus = (row, status) => {
    table.update_status(row.avatarId, status);
    known.set(row.avatarId, { ...row, status });
  };
  function ids(predicate) {
    const result = [];
    for (let index = 0; index < table.buckets(); index++) {
      const status = table.status_at(index);
      if (status >= 0 && predicate(status)) result.push(table.id_at(index));
    }
    return result;
  }
  function clearSearch() {
    for (const id of ids(status => status === SEARCH)) known.delete(id);
    table.clear_search();
  }
  function clearType(type) {
    slots[type]?.clear();
    viewedOffsets[type]?.clear();
  }
  return {
    clearSearch,
    page({ type, offset, rows }, clearSlots) {
      const page = slots[type];
      if (clearSlots) page.clear();
      if (!rows.length) {
        // An empty SC12 keeps the old key, marking the first slot as SNS-only.
        const prior = known.get(page.get(offset));
        if (prior) updateStatus(prior, 5);
      }
      rows.forEach((row, index) => {
        const slot = offset + index;
        if (!known.has(row.avatarId) || !page.has(slot)) {
          page.set(slot, row.avatarId);
          put(row);
        }
      });
    },
    write({ playerId, status }) {
      const existing = ids(() => true).filter(id => known.get(id)?.playerId === playerId);
      if (status === null) {
        const id = existing.at(-1) ?? 0;
        if (id !== 0) {
          table.remove(id);
          known.delete(id);
        }
        for (const [type, page] of slots.entries()) {
          const matchingSlots = [...page].filter(([, value]) => value === id).map(([slot]) => slot);
          if (!matchingSlots.length) continue;
          const first = Math.min(...matchingSlots);
          slots[type] = new Map([...page].filter(([slot]) => slot !== first)
            .map(([slot, value]) => [slot > first ? slot - 1 : slot, value]));
        }
      } else {
        let previous = status;
        for (const id of existing) {
          const row = known.get(id);
          previous = row.status;
          updateStatus(row, status);
        }
        clearType(PAGE_TYPE[previous]);
        clearType(PAGE_TYPE[status]);
      }
    },
    search(raw, authorized) {
      clearSearch();
      for (const row of raw) if (!known.has(row.avatarId)) put(row);
      const visible = new Map(authorized.map(row => [row.avatarId, row]));
      return ids(status => status === SEARCH).flatMap(id => visible.has(id) ? [visible.get(id)] : []);
    },
  };
}

export function createFriendSearchOrder(signal, load = loadBuckets) {
  const viewedOffsets = [new Set(), new Set(), new Set()];
  let refreshedAt;
  let failed = false;
  let index;
  let loading;
  let pending = [];
  function shouldClearSlots(type, offset, viewedAt) {
    return viewedOffsets[type].has(offset) && (refreshedAt === null || viewedAt - refreshedAt > VIEW_REFRESH_MS);
  }
  function recordView({ type, offset }, viewedAt) {
    if (viewedAt === undefined) return false;
    const clearSlots = shouldClearSlots(type, offset, viewedAt);
    if (clearSlots) viewedOffsets[type].clear();
    // Flash starts this clock on the already-loaded check immediately after the first pane load.
    if (refreshedAt === undefined || clearSlots) refreshedAt = viewedAt;
    viewedOffsets[type].add(offset);
    return clearSlots;
  }
  function record(apply) {
    if (index) {
      apply(index);
      return;
    }
    if (!pending) return;
    pending.push(apply);
    loading ??= load(signal).then(table => {
      index = createIndex(table, viewedOffsets);
      for (const apply of pending) apply(index);
    }).catch(() => {
      index = undefined;
      failed = true;
    }).finally(() => { pending = undefined; });
  }
  return {
    needsPageRead(type, offset, now) {
      return !failed && (!viewedOffsets[type].has(offset) || shouldClearSlots(type, offset, now));
    },
    page(page, viewedAt) {
      if (!loading) {
        const clearSlots = recordView(page, viewedAt);
        if (page.rows.length) record(index => index.page(page, clearSlots));
        return;
      }
      record(index => index.page(page, recordView(page, viewedAt)));
    },
    write(result) {
      if (loading) record(index => {
        if (result.status === null) refreshedAt = null;
        index.write(result);
      });
    },
    clear() {
      if (loading) record(index => index.clearSearch());
    },
    async search(raw, authorized) {
      let sorted;
      record(index => { sorted = index.search(raw, authorized); });
      await loading;
      return sorted ?? [...authorized].sort((a, b) => a.avatarId - b.avatarId);
    },
  };
}
