import { getPreferences } from './preferences.js';

const buffArt = new URL('./quest-buff-art/', import.meta.url);
const sineOut = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';
const BUFF_CONTROL = 25; // Const.BUFF_CONTROL survives sc_entrant_cured_event.
const TABLE_SHOWN = 4; // CharaBuffsTable._SHOW_NUM
const TABLE_START = { player: 310, opponent: 410 }; // _PL_BUFF_START_X, _FOE_BUFF_START_X
const TABLE_STEP = 44;
const TABLE_Y = 314;
const CARD_X = 25; // CharaCardClip._BUFF_X, _BUFF_Y, _BUFF_OFFSET_Y
const CARD_Y = 50;
const CARD_STEP = 25;
let manifestTask;

function loadManifest() {
  manifestTask ??= fetch(new URL('index.json', buffArt), { redirect: 'error' })
    .then(response => response.ok ? response.json() : null)
    .then(manifest => Array.isArray(manifest?.cell) && Array.isArray(manifest.turn) && manifest.buffs ? manifest : null)
    .catch(() => null);
  return manifestTask;
}

const clampFrame = (value, count) => Math.max(1, Math.min(count, value));

/**
 * One status change on a character's list, as CharaCardClip and CharaBuffsTable both apply it.
 * BuffImage only moves a clip to a new frame while the status value is not zero.
 */
export function applyBuffEvent(list, { op, id, value, turns }) {
  const before = list.length;
  if (op === 'on') {
    const current = list.findLast(buff => buff.id === id);
    if (!current) {
      list.push({ id, value, turn: turns, valueFrame: value !== 0 ? value : 1, turnFrame: value !== 0 ? turns : 1 });
    } else {
      current.turn = turns;
      if (current.value !== 0) current.turnFrame = turns;
      current.value = value;
      if (value !== 0) current.valueFrame = value;
    }
    return true;
  }
  if (op === 'off') {
    for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].id === id && list[i].value === value) list.splice(i, 1);
  } else if (op === 'clear') {
    for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].id !== BUFF_CONTROL) list.splice(i, 1);
  } else if (op === 'update') {
    let changed = false;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const buff = list[i];
      if (buff.id !== id || buff.value !== value) continue;
      changed = true;
      buff.turn = buff.turn + turns > 9 ? 9 : buff.turn + turns;
      if (buff.value !== 0) buff.turnFrame = buff.turn;
      if (buff.turn <= 0) list.splice(i, 1);
    }
    return changed;
  }
  return list.length !== before;
}

/** CharaBuffsTable.compare: fewer remaining turns first, then the lower buff ID. */
export function tableBuffOrder(list) {
  return list.slice().sort((left, right) => left.turn - right.turn || left.id - right.id);
}

/**
 * Whether the scene, at `progress`, has presented the point where `event` arrived. A status change that arrived
 * inside an exchange waits for that exchange's own queue, unless the scene is already past it.
 */
export function buffEventDue(event, progress) {
  if (event.turn !== progress.turn) return event.turn < progress.turn;
  return event.exchangeKey ? event.stage < progress.stage : event.stage <= progress.stage;
}

/** Presentation events staged like status changes: `apply` runs once the scene has presented their arrival point. */
export function createStagedEvents(apply) {
  const pending = [];
  const progress = { turn: 0, stage: 0 };
  let received = 0;
  const flush = () => { while (pending.length && buffEventDue(pending[0], progress)) apply(pending.shift()); };
  return {
    sync(events) {
      for (const event of events ?? []) {
        if (event.sequence <= received) continue;
        received = event.sequence;
        pending.push(event);
      }
      flush();
    },
    reach(turn, stage) {
      if (turn < progress.turn || (turn === progress.turn && stage <= progress.stage)) return;
      progress.turn = turn;
      progress.stage = stage;
      flush();
    },
    /** The exchange's own queue reached this event. */
    present(sequence) {
      while (pending.length && pending[0].sequence <= sequence) apply(pending.shift());
    },
  };
}

export function createQuestBattleBuffs(battle, { layer, place, signal }) {
  const root = layer(battle, 'quest-battle-buffs', 26, 'quest-battle-buffs');
  const lists = new Map();
  const tables = new Map();
  const cards = new Map();
  const pending = [];
  const progress = { turn: 0, stage: 9 };
  let received = 0;
  let actors = { player: { index: 0 }, opponent: { index: 0 } };
  let manifest;
  let tooltip;
  let tipShow;
  let tipHide;
  let tipPointer;
  const key = (side, index) => `${side}:${index}`;
  const listFor = (side, index) => {
    const id = key(side, index);
    if (!lists.has(id)) lists.set(id, []);
    return lists.get(id);
  };
  const tableFor = (side, index) => {
    const id = key(side, index);
    if (!tables.has(id)) tables.set(id, { side, index, state: 'hide', nodes: new Map(), view: [], tail: Promise.resolve() });
    return tables.get(id);
  };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function hideTip() {
    clearTimeout(tipShow);
    clearTimeout(tipHide);
    if (tooltip) tooltip.hidden = true;
  }

  function cellStyle(part, cell) {
    const [width, height] = manifest.cell;
    part.style.backgroundPosition = `${-(cell % manifest.columns) * width}px ${-Math.floor(cell / manifest.columns) * height}px`;
  }

  function paintIcon(icon, buff) {
    icon.dataset.buffId = String(buff.id);
    icon.dataset.value = String(buff.value);
    icon.dataset.turn = String(buff.turn);
    icon.setAttribute('aria-label', manifest?.captions?.[buff.id] ?? `狀態 ${buff.id}`);
    if (!manifest) return;
    const frames = manifest.buffs[buff.id];
    const [face, count] = icon.children;
    face.hidden = !frames;
    if (frames) cellStyle(face, frames[clampFrame(buff.valueFrame, frames.length) - 1]);
    cellStyle(count, manifest.turn[clampFrame(buff.turnFrame, manifest.turn.length) - 1]);
  }

  function createIcon(buff, parent) {
    const icon = document.createElement('span');
    icon.className = 'quest-battle-buff';
    icon.setAttribute('role', 'img');
    // BuffImage: the status clip, then the turn counter that every status shares.
    icon.append(document.createElement('span'), document.createElement('span'));
    icon.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch' || !getPreferences().toolTip) return;
      const caption = manifest?.captions?.[icon.dataset.buffId];
      if (!caption) return;
      tipPointer = event;
      clearTimeout(tipShow);
      tipShow = setTimeout(() => {
        if (signal.aborted || !icon.isConnected || !getPreferences().toolTip) return;
        // The original stage is 20 px wider than the battle board, and a help near its right edge runs onto that strip.
        const stage = battle.parentElement ?? battle;
        if (tooltip?.parentElement !== stage) {
          tooltip?.remove();
          tooltip = document.createElement('span');
          tooltip.className = 'quest-battle-buff-tooltip';
          tooltip.setAttribute('role', 'tooltip');
          stage.append(tooltip);
        }
        tooltip.textContent = caption;
        tooltip.hidden = false;
        // Flex moves its ToolTip to cursor + (11, 22) and keeps it on the stage; the face sits (3, 1) inside it and
        // ends 3 px short of its right and bottom.
        const origin = stage.getBoundingClientRect();
        const scale = origin.width / stage.offsetWidth || 1;
        const x = (tipPointer.clientX - origin.left) / scale + 14;
        const y = (tipPointer.clientY - origin.top) / scale + 23;
        tooltip.style.left = `${Math.max(0, Math.min(x, stage.offsetWidth - 3 - tooltip.offsetWidth))}px`;
        tooltip.style.top = `${Math.max(0, Math.min(y, stage.offsetHeight - 3 - tooltip.offsetHeight))}px`;
        clearTimeout(tipHide);
        tipHide = setTimeout(hideTip, 10000);
      }, 500);
    }, { signal });
    icon.addEventListener('pointermove', event => { tipPointer = event; }, { signal });
    icon.addEventListener('pointerleave', hideTip, { signal });
    paintIcon(icon, buff);
    parent.append(icon);
    return icon;
  }

  function applyNode(entry) {
    entry.icon.hidden = !entry.visible;
    entry.icon.style.opacity = String(entry.alpha);
  }

  // CharaBuffsTable#updateBuffPosition.
  function layoutTable(table) {
    const list = listFor(table.side, table.index);
    for (const entry of table.view) entry.visible = false;
    table.view = [];
    for (const [buff, entry] of table.nodes) {
      if (list.includes(buff)) continue;
      entry.icon.remove();
      table.nodes.delete(buff);
    }
    const direction = table.side === 'opponent' ? 1 : -1;
    for (const [position, buff] of tableBuffOrder(list).entries()) {
      let entry = table.nodes.get(buff);
      if (!entry) {
        // A clip added while its table is brought off stays transparent until the next bring-on.
        const hidden = table.state === 'hide';
        entry = { icon: createIcon(buff, root), visible: !hidden, alpha: hidden ? 0 : 1 };
        entry.icon.dataset.side = table.side;
        entry.icon.dataset.rosterIndex = String(table.index);
        table.nodes.set(buff, entry);
      } else paintIcon(entry.icon, buff);
      if (position < TABLE_SHOWN) {
        place(entry.icon, TABLE_START[table.side] + TABLE_STEP * position * direction, TABLE_Y);
        if (table.state === 'show') entry.visible = true;
        table.view.push(entry);
      } else entry.visible = false;
    }
    for (const entry of table.nodes.values()) applyNode(entry);
  }

  function layoutCard(view) {
    const list = listFor(view.side, view.index);
    for (const [buff, icon] of view.nodes) {
      if (list.includes(buff)) continue;
      icon.remove();
      view.nodes.delete(buff);
    }
    for (const [position, buff] of list.entries()) {
      let icon = view.nodes.get(buff);
      if (!icon) {
        icon = createIcon(buff, view.root);
        // The original clip sits inside the card's clickable front.
        icon.addEventListener('click', () => view.card.querySelector('.quest-battle-character-flip:not([hidden])')?.click(),
          { signal: view.signal });
        view.nodes.set(buff, icon);
      } else paintIcon(icon, buff);
      place(icon, 0, CARD_STEP * position);
    }
  }

  function refresh(side, index) {
    const id = key(side, index);
    if (tables.has(id) || listFor(side, index).length) layoutTable(tableFor(side, index));
    for (const view of cards.get(id) ?? []) layoutCard(view);
    battle.dataset[`${side}Buffs`] = listFor(side, actors[side].index).map(({ id: buff, value, turn }) => `${buff}:${value}:${turn}`).join(' ');
  }

  function apply(event) {
    if (applyBuffEvent(listFor(event.side, event.index), event)) refresh(event.side, event.index);
    battle.dataset.buffSequence = String(event.sequence);
  }

  function flush() {
    while (pending.length && buffEventDue(pending[0], progress)) apply(pending.shift());
  }

  // Each table runs its fades in the order the original view sequence queued them.
  function bring(table, visible) {
    table.tail = table.tail.then(async () => {
      if (signal.aborted) return;
      const view = table.view.slice();
      await Promise.all(view.map(async entry => {
        const from = entry.alpha;
        const to = visible ? 1 : 0;
        if (visible) entry.visible = true;
        entry.alpha = to;
        applyNode(entry);
        if (from !== to && !reduced()) {
          const animation = entry.icon.animate([{ opacity: from }, { opacity: to }], { duration: 1000, easing: sineOut });
          const cancel = () => animation.cancel();
          signal.addEventListener('abort', cancel, { once: true });
          try { await animation.finished; } catch { /* The scene left. */ }
          signal.removeEventListener('abort', cancel);
        }
        if (!visible) entry.visible = false;
        applyNode(entry);
      }));
      table.state = visible ? 'show' : 'hide';
    });
    return table.tail;
  }

  void loadManifest().then(loaded => {
    if (signal.aborted || !loaded) return;
    manifest = loaded;
    root.style.setProperty('--quest-buff-atlas', `url("${new URL(manifest.atlas, buffArt).href}")`);
    battle.style.setProperty('--quest-buff-atlas', `url("${new URL(manifest.atlas, buffArt).href}")`);
    for (const table of tables.values()) for (const [buff, entry] of table.nodes) paintIcon(entry.icon, buff);
    for (const views of cards.values()) for (const view of views) for (const [buff, icon] of view.nodes) paintIcon(icon, buff);
  });
  signal.addEventListener('abort', () => { hideTip(); tooltip?.remove(); }, { once: true });

  return {
    /** Take the core's status changes; each one is applied once the scene has presented its arrival point. */
    sync(events) {
      for (const event of events ?? []) {
        if (event.sequence <= received) continue;
        received = event.sequence;
        pending.push(event);
      }
      flush();
    },
    /** The scene has presented this point of the turn (see the core's buffStage). */
    reach(turn, stage) {
      if (turn < progress.turn || (turn === progress.turn && stage <= progress.stage)) return;
      progress.turn = turn;
      progress.stage = stage;
      flush();
    },
    /** The exchange's own queue reached this status change. */
    present(sequence) {
      while (pending.length && pending[0].sequence <= sequence) apply(pending.shift());
    },
    setActors(next) {
      actors = { player: { index: next.player.index }, opponent: { index: next.opponent.index } };
      for (const side of ['player', 'opponent']) refresh(side, actors[side].index);
    },
    /** DuelTable brings the current characters' tables on with each drop phase and off for results and changes. */
    setShown(visible) {
      return Promise.all(['player', 'opponent'].map(side => bring(tableFor(side, actors[side].index), visible)));
    },
    /** DuelTable#getBringOffThread: every character's table leaves with the HUD. */
    leave() {
      hideTip();
      return Promise.all(Array.from(tables.values(), table => bring(table, false)));
    },
    /** DuelCharaCardClip lists every status of its character on the card front. */
    attachCard(side, index, card, cardSignal) {
      const id = key(side, index);
      const view = { side, index, card, root: document.createElement('div'), nodes: new Map(),
        signal: AbortSignal.any([signal, cardSignal]) };
      view.root.className = 'quest-battle-card-buffs';
      place(view.root, CARD_X, CARD_Y);
      card.append(view.root);
      if (!cards.has(id)) cards.set(id, new Set());
      cards.get(id).add(view);
      view.signal.addEventListener('abort', () => {
        cards.get(id)?.delete(view);
        view.root.remove();
      }, { once: true });
      layoutCard(view);
    },
  };
}
