// Touch selection for the battle hand (fluid2 only, touch-first devices).
// A long press on one of the player's cards opens a selection; taps and strokes then add or take off cards, and the
// action buttons send the server the same single-card commands the mouse client sends, one card at a time.

const LONG_PRESS_MS = 400;
const SLOP_PX = 10;
const ART = '/source-login/';

export const coarsePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export function createTouchSelect({ battle, hands, cards, send, canSend, selectable, handRect, hold, present, signal }) {
  const enabled = coarsePointer();
  const selected = new Set();
  let zone = null;
  let busy = false;
  let press = null;
  let stroke = null;

  const layer = document.createElement('div');
  layer.className = 'quest-battle-touch-layer';
  layer.hidden = true;
  const shield = document.createElement('div');
  shield.className = 'quest-battle-touch-shield';
  const shields = [shield];
  const row = document.createElement('div');
  row.className = 'quest-battle-touch-actions';
  const make = (kind, label, icon) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.touchAction = kind;
    button.setAttribute('aria-label', label);
    const img = document.createElement('img');
    img.alt = '';
    img.src = `${ART}battle-card-art/${icon}`;
    button.append(img);
    button.addEventListener('click', () => { void run(kind); }, { signal });
    return button;
  };
  const play = make('play', '出牌', 'control-arrow.png');
  const rotate = make('rotate', '旋轉', 'control-rotate-up.png');
  row.append(play, rotate);
  layer.append(shield, row);
  if (enabled) {
    battle.append(layer);
    battle.dataset.touchSelect = 'on';
  }

  function recordOf(node) {
    const card = node?.closest?.('.quest-battle-hand-card');
    if (!card) return null;
    const record = cards.get(Number(card.dataset.cardId));
    if (!record || record.node !== card) return null;
    if (card.parentNode !== hands.player && card.parentNode !== hands.playerTable) return null;
    return record;
  }

  function paint() {
    for (const [id, record] of cards) {
      if (selected.has(id)) record.node.dataset.touchSelected = 'true';
      else delete record.node.dataset.touchSelected;
    }
    layer.hidden = !zone;
    if (!zone) { delete battle.dataset.touchZone; return; }
    battle.dataset.touchZone = zone;
    play.dataset.touchAction = zone === 'hand' ? 'play' : 'take';
    play.setAttribute('aria-label', zone === 'hand' ? '出牌' : '收牌');
    layer.dataset.zone = zone;
    if (zone === 'table') {
      const area = handRect();
      const areas = Array.isArray(area) ? area : [area];
      while (shields.length > areas.length) shields.pop().remove();
      while (shields.length < areas.length) {
        const extra = document.createElement('div');
        extra.className = shield.className;
        layer.insertBefore(extra, row);
        shields.push(extra);
      }
      areas.forEach(({ left, top, width, height }, index) => {
        Object.assign(shields[index].style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      });
      const { left, top, width, height } = areas[0];
      row.style.left = `${left + width / 2}px`;
      row.style.top = `${top + height / 2}px`;
    } else {
      row.style.left = '';
      row.style.top = '';
    }
    row.dataset.busy = String(busy);
  }

  function clear() {
    if (!zone && !selected.size) return;
    selected.clear();
    zone = null;
    stroke = null;
    paint();
  }

  function toggle(record, add) {
    if (!record.entry.playable || record.zone !== zone) return;
    if (add) selected.add(record.entry.id);
    else selected.delete(record.entry.id);
  }

  function settle() {
    if (!selected.size) zone = null;
    paint();
  }

  // Every snapshot: cards that left the zone drop out; the selection ends when input closes or nothing is left.
  function sync() {
    if (!enabled || !zone) return;
    for (const id of [...selected]) {
      const record = cards.get(id);
      if (!record || record.zone !== zone || !record.node.isConnected || !record.entry.playable) selected.delete(id);
    }
    if (!busy && (!selectable() || !selected.size)) { clear(); return; }
    paint();
  }

  const untilReady = async (kind) => {
    const end = performance.now() + 3000;
    while (!signal.aborted && !canSend(kind)) {
      if (performance.now() > end || !selectable()) return false;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    return !signal.aborted;
  };

  // The cards move on screen one after another right away (present), each two stage frames after the one before, while
  // the server gets them one at a time in table order (left to right), each after it answered the one before.
  async function run(kind) {
    if (busy || !zone) return;
    const from = zone;
    const parent = from === 'hand' ? hands.player : hands.playerTable;
    const order = [...parent.children].map(node => Number(node.dataset.cardId))
      .filter(id => selected.has(id) && cards.get(id)?.entry.playable);
    if (!order.length) return;
    const command = kind === 'rotate' ? 'rotate' : from === 'hand' ? 'add' : 'remove';
    busy = true;
    paint();
    if (command !== 'rotate') {
      // The selection ends as the cards leave.
      selected.clear();
      zone = null;
      paint();
    }
    hold(true);
    const shown = present(command, order).catch(() => {});
    try {
      for (const id of order) {
        if (!(await untilReady(command))) break;
        if (!cards.has(id)) continue;
        await send(command, id);
      }
    } finally {
      await shown;
      busy = false;
      hold(false);
      if (command !== 'rotate') clear();
      else sync();
    }
  }

  function onDown(event) {
    if (!enabled || event.isPrimary === false || busy) return;
    const onShield = shields.includes(event.target);
    if (layer.contains(event.target) && !onShield) return;
    const record = onShield ? null : recordOf(event.target);
    if (zone && record && record.zone === zone) {
      if (busy) return;
      const add = !selected.has(record.entry.id);
      stroke = { add, pointer: event.pointerId };
      toggle(record, add);
      settle();
      return;
    }
    if (zone) {
      if (onShield) return;
      clear();
    }
    if (!record || !record.entry.playable || !selectable()) return;
    press = {
      record, x: event.clientX, y: event.clientY, pointer: event.pointerId,
      timer: setTimeout(() => {
        if (!press || press.record !== record) return;
        press = null;
        if (!record.entry.playable || !selectable() || !record.node.isConnected) return;
        zone = record.zone;
        selected.clear();
        selected.add(record.entry.id);
        stroke = { add: true, pointer: event.pointerId };
        navigator.vibrate?.(12);
        paint();
      }, LONG_PRESS_MS),
    };
  }

  function onMove(event) {
    if (press && press.pointer === event.pointerId
        && Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP_PX) {
      clearTimeout(press.timer);
      press = null;
    }
    if (!stroke || stroke.pointer !== event.pointerId || busy) return;
    const record = recordOf(document.elementFromPoint(event.clientX, event.clientY));
    if (!record || record.zone !== zone) return;
    if (selected.has(record.entry.id) === stroke.add) return;
    toggle(record, stroke.add);
    settle();
  }

  function onUp(event) {
    if (press && press.pointer === event.pointerId) { clearTimeout(press.timer); press = null; }
    if (stroke && stroke.pointer === event.pointerId) stroke = null;
  }

  if (enabled) {
    document.addEventListener('pointerdown', onDown, { capture: true, signal });
    document.addEventListener('pointermove', onMove, { capture: true, signal });
    document.addEventListener('pointerup', onUp, { capture: true, signal });
    document.addEventListener('pointercancel', onUp, { capture: true, signal });
    signal.addEventListener('abort', () => { if (press) clearTimeout(press.timer); layer.remove(); }, { once: true });
  }

  return { enabled, sync, clear, active: () => Boolean(zone) };
}
