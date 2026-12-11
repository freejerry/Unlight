// FriendLink's dynamic object stays alive for the authenticated session; its for..in order is the search order.
// Only the display order comes from it. Authorization still uses the session's current rows.
const SEARCH = 7;
const VIEW_REFRESH_MS = 5 * 60 * 1000;
const PAGE_TYPE = [0, 0, 1, 2, -1, -1, 1];

// FriendLink.__linkSet is a plain `new Object()` keyed by avatar ID strings. Adobe Flash Player's AVM2 (avmplus
// core/avmplusHashtable.cpp, core/ScriptObject.cpp) stores it in an InlineHashtable:
// - setAtomProperty turns a canonical decimal name into an int atom (String::getIntAtom), (id << 3) | kIntptrType,
//   for IDs under 2^28; larger IDs stay string atoms whose hash is a pointer, so their slot cannot be known here.
// - The table starts lazily at 2 pairs. find() starts at ((0x7FFFFFF8 & atom) >> 2) & bitmask, so an int key ID
//   starts at pair (ID mod pairs), and probes quadratically with n = 14, adding n += 2 each step.
// - put() never reuses a DELETED slot and m_size counts deleted pairs until a rehash. After a new key the table
//   grows when 5 * (size + 1) >= 2 * capacity: to the next power of two, or to the same capacity when it holds
//   deleted pairs, re-inserting the old slots in order.
// - for..in (InlineHashtable::next) lists the int keys in slot order, then the other keys.
const EMPTY = undefined;
const DELETED = Symbol('deleted');
const INT_ATOM_LIMIT = 2 ** 28;

export function createAvmObjectTable() {
  let capacity = 0;
  let keys = [];
  let values = [];
  let size = 0;
  let hasDeleted = false;
  const strings = new Map();
  function find(id, table, cap) {
    const bitmask = (cap - 1) & ~1;
    let i = (((id << 3) & 0x7ffffff8) >>> 2) & bitmask;
    let n = 14;
    while (table[i] !== EMPTY && table[i] !== id) i = (i + (n += 2)) & bitmask;
    return i;
  }
  function grow() {
    const next = hasDeleted ? capacity : capacity * 2;
    const newKeys = [];
    const newValues = [];
    size = 0;
    for (let i = 0; i < capacity; i += 2) {
      const key = keys[i];
      if (key === EMPTY || key === DELETED) continue;
      const j = find(key, newKeys, next);
      newKeys[j] = key;
      newValues[j] = values[i];
      size += 1;
    }
    [capacity, keys, values, hasDeleted] = [next, newKeys, newValues, false];
  }
  function slot(id) {
    if (!capacity) return -1;
    const i = find(id, keys, capacity);
    return keys[i] === id ? i : -1;
  }
  const entries = () => {
    const list = [];
    for (let i = 0; i < capacity; i += 2) if (keys[i] !== EMPTY && keys[i] !== DELETED) list.push([keys[i], values[i]]);
    return [...list, ...strings];
  };
  return {
    reset() {
      [capacity, keys, values, size, hasDeleted] = [0, [], [], 0, false];
      strings.clear();
    },
    set(id, status, overwrite) {
      if (id >= INT_ATOM_LIMIT) {
        if (!strings.has(id) || overwrite) strings.set(id, status);
        return;
      }
      if (!capacity) capacity = 4;
      const i = find(id, keys, capacity);
      if (keys[i] === id) {
        if (overwrite) values[i] = status;
        return;
      }
      keys[i] = id;
      values[i] = status;
      size += 1;
      if (5 * (size + 1) >= 2 * capacity) grow();
    },
    update_status(id, status) {
      if (strings.has(id)) strings.set(id, status);
      const i = slot(id);
      if (i >= 0) values[i] = status;
    },
    remove(id) {
      strings.delete(id);
      const i = slot(id);
      if (i < 0) return;
      keys[i] = values[i] = DELETED;
      hasDeleted = true;
    },
    clear_search() {
      for (const [id, status] of entries()) if (status === SEARCH) this.remove(id);
    },
    buckets: () => entries().length,
    id_at: index => entries()[index]?.[0] ?? 0,
    status_at: index => entries()[index]?.[1] ?? -1,
    capacity: () => capacity,
  };
}

async function loadBuckets() {
  return createAvmObjectTable();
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
