import { loadItemInventoryData, paintItemAtlas } from './item-inventory-data.js';
import { positionStageDialog, stageRect } from './stage-zoom.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
const art = new URL('./lobby-item-art/', import.meta.url);
const listStates = new WeakMap();
const empty = { status: 'unknown', rows: [] };

function add(parent, tag, name, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (name) node.id = `lobby-item${name === true ? '' : `-${name}`}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

const pixels = value => `${value}px`;
const itemLength = value => `calc(${value}px * var(--lobby-item-scale, 1))`;

function place(node, x, y, width, height, length = itemLength) {
  Object.assign(node.style, { left: length(x), top: length(y), width: length(width), height: length(height) });
}

function sprite(parent, layer, { skin, anchor, dx = 0, dy = 0 } = {}) {
  if (!layer) return;
  const image = add(parent, layer.atlas ? 'span' : 'img', null, 'lobby-item-art');
  const url = layer.url ?? new URL(layer.file, art).href;
  const { x = 0, y = 0, scale = 1 } = anchor ?? {};
  if (layer.atlas) paintItemAtlas(image, layer, url, scale, itemLength);
  else {
    image.alt = '';
    image.src = url;
  }
  if (skin) image.dataset.skin = skin;
  place(image, dx + x + layer.x * scale, dy + y + layer.y * scale, layer.width * scale, layer.height * scale);
}

function artButton(parent, id, label, source, dx = 0, dy = 0) {
  const [x, y, width, height] = source.hit;
  const button = add(parent, 'button', id, 'lobby-item-button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, dx + x, dy + y, width, height);
  for (const skin of ['up', 'over', 'down', 'selected']) sprite(button, source[skin], { skin, dx: -x, dy: -y });
  return button;
}

function slide(panel, axis, from, to, duration, easing, signal) {
  return new Promise(resolve => {
    let frame;
    const start = performance.now();
    const move = value => { panel.style.transform = `translate${axis}(${value}px)`; };
    function finish(completed) {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', cancel);
      resolve(completed);
    }
    function cancel() { finish(false); }
    function step(now) {
      const time = Math.min(1, Math.max(0, (now - start) / duration));
      move(from + (to - from) * easing(time));
      if (time === 1) finish(true);
      else frame = requestAnimationFrame(step);
    }
    if (signal.aborted) return resolve(false);
    if (panel.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move(to);
      return resolve(true);
    }
    move(from);
    signal.addEventListener('abort', cancel, { once: true });
    frame = requestAnimationFrame(step);
  });
}

function groupItems(snapshot, definitions, tiles) {
  const groups = new Map(tiles.map(id => [id, null]));
  // WindowItemListPanel.useItemHandler sends AvatarItemInventory.getInventory: the first physical copy.
  for (const row of snapshot.rows) {
    if (!groups.has(row.itemId)) continue;
    const group = groups.get(row.itemId);
    if (group) group.count++;
    else groups.set(row.itemId, { row, definition: definitions[row.itemId], count: 1 });
  }
  for (const [id, group] of groups) if (!group) groups.delete(id);
  return groups;
}

// ItemListView builds one WindowItemListPanel per visit. Its init sorts the shared inventory once; afterwards
// a grant of a kind it does not list appends a tile and a kind used up loses its tile (BaseItemListPanel handlers).
function followQuickTiles(saved, session, definitions, itemKind) {
  if (saved.tiles) return;
  saved.tiles = [];
  function follow(snapshot) {
    const present = [];
    for (const { itemId } of snapshot?.rows ?? []) {
      const definition = definitions[itemId];
      if (definition && (definition.kind === itemKind || definition.subTypes?.includes(itemKind))
          && !present.includes(itemId)) present.push(itemId);
    }
    const kept = saved.tiles.filter(id => present.includes(id));
    saved.tiles = [...kept, ...present.filter(id => !kept.includes(id))];
  }
  follow(session?.sortAvatarItems?.() ?? session?.readAvatarItems?.());
  session?.subscribeAvatarItems?.(follow);
}

export function mountLobbyItem(view, { session, trigger, signal, canOpen, canMutate, onOpen, onClose, onRowClick, onUse,
  itemKind = 0, canUseItem = row => session?.canUseLobbyAvatarItem?.(row.inventoryId), listenTrigger = true,
  fitWithin, fitBelow, slideFromTop = false } = {}) {
  const lifetime = new AbortController();
  const axis = slideFromTop ? 'Y' : 'X';
  const shared = listStates.get(session) ?? { tabs: new Map(), unconfirmed: new Set(), lastUseAt: -Infinity };
  if (session) listStates.set(session, shared);
  const saved = shared.tabs.get(itemKind) ?? { page: 0 };
  shared.tabs.set(itemKind, saved);
  let current = null;
  let manifest;
  let loading = false;
  let using = false;
  const isOpen = () => loading || current !== null;

  function dispose() {
    lifetime.abort();
    current?.controller.abort();
    current?.shell.remove();
    current = null;
    loading = false;
    trigger?.setAttribute('aria-expanded', 'false');
    signal?.removeEventListener('abort', dispose);
  }

  async function close() {
    const instance = current;
    if (!instance || instance.panel.dataset.state === 'closing') return false;
    const { shell, panel, controller, opening, geometry: { x, start } } = instance;
    const panelBox = stageRect(panel);
    const shellBox = stageRect(shell);
    const offset = slideFromTop ? panelBox.top - shellBox.top : panelBox.left - shellBox.left - x;
    panel.dataset.state = 'closing';
    panel.inert = true;
    opening.abort();
    if (!await slide(panel, axis, offset, start, manifest.motion.closeMs, time => Math.sin(time * Math.PI / 2), controller.signal)) return false;
    controller.abort();
    shell.remove();
    current = null;
    trigger?.setAttribute('aria-expanded', 'false');
    if (trigger?.isConnected) focusForKeyboard(trigger);
    onClose?.();
    return true;
  }

  async function open() {
    if (isOpen() || lifetime.signal.aborted || !view.isConnected || canOpen?.() === false) return false;
    if (!manifest) {
      loading = true;
      try {
        const response = await fetch(new URL('index.json', art), { signal: lifetime.signal });
        if (!response.ok) return false;
        const drawer = await response.json();
        if (itemKind !== 0) {
          const catalogue = await loadItemInventoryData(lifetime.signal);
          drawer.items = catalogue.items;
        }
        manifest = drawer;
      } catch {
        return false;
      } finally {
        loading = false;
      }
    }
    if (lifetime.signal.aborted || !view.isConnected || canOpen?.() === false) return false;

    const [x, y] = manifest.origin;
    const { initialX, openMs } = manifest.motion;
    const { step, maxRows, x: listX, y: listY } = manifest.list;
    const geometry = { x, start: initialX - x };
    const controller = new AbortController();
    const opening = new AbortController();
    const scope = controller.signal;
    scope.addEventListener('abort', () => opening.abort(), { once: true });
    const shell = add(view, 'dialog', 'shell');
    shell.setAttribute('aria-label', '道具');
    const panel = add(shell, 'section', true);
    panel.dataset.state = 'opening';
    const stage = view.closest('#stage') ?? view;
    const window = view.ownerDocument.defaultView;
    function position() {
      const box = stageRect(fitWithin ?? stage);
      const { width, height } = manifest.plate;
      if (fitWithin) {
        const top = fitBelow ? Math.max(box.top, stageRect(fitBelow).bottom) : box.top;
        const scale = Math.min((box.bottom - top) / height, box.width / width);
        const panelWidth = width * scale;
        const panelHeight = height * scale;
        geometry.x = box.width - panelWidth;
        geometry.start = slideFromTop ? stageRect(stage).top - top - panelHeight : panelWidth;
        panel.style.setProperty('--lobby-item-scale', scale);
        positionStageDialog(shell, box.left, top);
        Object.assign(shell.style, { width: pixels(box.width), height: pixels(box.bottom - top) });
        place(panel, geometry.x, 0, panelWidth, panelHeight, pixels);
      } else {
        positionStageDialog(shell, box.left, box.top);
        Object.assign(shell.style, { width: '780px', height: '680px' });
        place(panel, x, y, width, height, pixels);
      }
    }
    window.addEventListener('resize', position, { signal: scope });
    window.addEventListener('scroll', position, { capture: true, signal: scope });
    position();
    panel.style.transform = `translate${axis}(${geometry.start}px)`;
    if (fitWithin) {
      const observer = new ResizeObserver(position);
      observer.observe(fitWithin);
      if (fitBelow) observer.observe(fitBelow);
      scope.addEventListener('abort', () => observer.disconnect(), { once: true });
    }

    sprite(panel, manifest.plate);
    const rows = add(panel, 'div', 'rows');
    rows.setAttribute('role', 'group');
    rows.setAttribute('aria-label', '持有道具');
    const detail = add(panel, 'div', 'detail');
    const icon = add(detail, 'div');
    const fields = {};
    for (const key of ['name', 'count', 'duration', 'caption', 'page']) {
      // The caption Text stays on the panel with no selection (its I-beam box shows while empty).
      const field = add(key === 'page' || key === 'caption' ? panel : detail, 'span', key, 'lobby-item-label');
      place(field, ...manifest.labels[key]);
      fields[key] = field;
    }
    const closeButton = artButton(panel, 'close', '關閉道具', manifest.controls.close);
    const use = artButton(panel, 'use', '使用', manifest.controls.use);
    const prev = artButton(panel, 'prev', '上一頁', manifest.controls.back);
    const next = artButton(panel, 'next', '下一頁', manifest.controls.next);
    let selected = null;
    followQuickTiles(saved, session, manifest.items, itemKind);
    let snapshot = session?.readAvatarItems?.() ?? empty;
    let groups = groupItems(snapshot, manifest.items, saved.tiles);
    let cooldown = 0;
    let pointerUsed = false;
    const instance = { shell, panel, controller, opening, geometry, refreshSelection };
    current = instance;

    function canUse(group) {
      return !!onUse && canMutate?.() !== false && snapshot.status === 'ready' && group?.row.state === 0 &&
        !shared.unconfirmed.has(group.row.inventoryId) && canUseItem(group.row) === true;
    }

    function refreshSelection() {
      const group = groups.get(selected);
      const uncertain = !!group && shared.unconfirmed.has(group.row.inventoryId);
      panel.dataset.useState = using ? 'using' : uncertain ? 'uncertain' : 'idle';
      for (const button of rows.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.itemId) === selected));
      }
      detail.hidden = !group;
      if (group) detail.dataset.itemId = String(selected);
      else delete detail.dataset.itemId;
      icon.replaceChildren();
      fields.name.textContent = group?.definition.name ?? '';
      fields.count.textContent = group ? String(group.count) : '';
      fields.duration.textContent = group ? manifest.wording.duration : '';
      fields.caption.textContent = group?.definition.caption ?? '';
      sprite(icon, group?.definition.icon, { anchor: manifest.iconAnchors.detail });
      use.hidden = !group;
      const available = canUse(group);
      use.dataset.available = String(available);
      use.disabled = panel.dataset.state !== 'open' || using || !available || performance.now() - shared.lastUseAt < 2000;
      use.setAttribute('aria-busy', String(using));
    }

    function paint() {
      panel.dataset.status = snapshot.status;
      const items = [...groups];
      const pageCount = Math.ceil(items.length / maxRows);
      if (pageCount > 0 || snapshot.status === 'ready') saved.page = Math.min(saved.page, Math.max(0, pageCount - 1));
      const focused = rows.contains(view.ownerDocument.activeElement) ? view.ownerDocument.activeElement.dataset.itemId : undefined;
      rows.replaceChildren();
      let focusedRow;
      for (const [index, [itemId, group]] of items.slice(saved.page * maxRows, (saved.page + 1) * maxRows).entries()) {
        const [hitX, hitY] = manifest.row.hit;
        const button = artButton(rows, null, `${group.definition.name} x${group.count}`, manifest.row, listX, listY + step * index);
        const id = String(itemId);
        button.dataset.itemId = id;
        button.dataset.inventoryId = String(group.row.inventoryId);
        button.dataset.count = String(group.count);
        sprite(button, group.definition.icon, { anchor: manifest.iconAnchors.row, dx: -hitX, dy: -hitY });
        const quantity = add(button, 'span', null, 'lobby-item-label lobby-item-row-count');
        const [countX, countY, countWidth, countHeight] = manifest.labels.rowCount;
        place(quantity, countX - hitX, countY - hitY, countWidth, countHeight);
        quantity.textContent = `x${group.count}`;
        button.addEventListener('click', () => {
          onRowClick?.();
          selected = itemId;
          refreshSelection();
        });
        if (id === focused) focusedRow = button;
      }
      if (focused) focusForKeyboard(focusedRow ?? closeButton);
      if (!groups.has(selected)) selected = null;
      prev.hidden = next.hidden = pageCount <= 1;
      fields.page.textContent = pageCount > 1 ? `${saved.page + 1}/${pageCount}` : '';
      refreshSelection();
    }

    function changePage(delta) {
      const pages = Math.ceil(groups.size / maxRows);
      if (pages <= 1) return;
      saved.page = (saved.page + delta + pages) % pages;
      paint();
    }

    function releaseCooldown() {
      clearTimeout(cooldown);
      const remaining = 2000 - (performance.now() - shared.lastUseAt);
      // A timer can fire a fraction of a millisecond early, which would leave the button disabled for good.
      if (remaining > 0) cooldown = setTimeout(() => { refreshSelection(); releaseCooldown(); }, Math.ceil(remaining));
    }

    async function useItem(event) {
      const group = groups.get(selected);
      const byPointer = event.detail > 0;
      if (use.disabled || using || !canUse(group) || (byPointer && pointerUsed)) return;
      if (byPointer) pointerUsed = true;
      const { row } = group;
      shared.lastUseAt = performance.now();
      using = true;
      refreshSelection();
      releaseCooldown();
      try {
        const proof = await onUse(row, { signal: lifetime.signal, itemName: group.definition.name, itemType: group.definition.kind });
        if (!lifetime.signal.aborted && proof !== null && (proof?.inventoryId !== row.inventoryId || proof.itemId !== row.itemId)) {
          shared.unconfirmed.add(row.inventoryId);
        }
      } catch (error) {
        if (['lobby-item-uncertain', 'quest-item-uncertain'].includes(error?.kind)) shared.unconfirmed.add(row.inventoryId);
      } finally {
        using = false;
        current?.refreshSelection();
      }
    }

    const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: scope });
    listen(closeButton, 'click', () => { void close(); });
    listen(use, 'click', event => { void useItem(event); });
    listen(use, 'pointerleave', () => { pointerUsed = false; });
    listen(prev, 'click', () => changePage(-1));
    listen(next, 'click', () => changePage(1));
    listen(shell, 'cancel', event => {
      event.preventDefault();
      void close();
    });
    scope.addEventListener('abort', () => clearTimeout(cooldown), { once: true });
    paint();
    releaseCooldown();
    session?.subscribeAvatarItems?.(nextSnapshot => {
      snapshot = nextSnapshot;
      groups = groupItems(snapshot, manifest.items, saved.tiles);
      paint();
    }, { signal: scope });
    openDialog(shell);
    trigger?.setAttribute('aria-expanded', 'true');
    onOpen?.();
    if (!await slide(panel, axis, geometry.start, 0, openMs, time => 1 - (1 - time) ** 2, opening.signal)) return false;
    panel.dataset.state = 'open';
    refreshSelection();
    return true;
  }

  trigger?.setAttribute('aria-haspopup', 'dialog');
  trigger?.setAttribute('aria-expanded', 'false');
  if (listenTrigger) trigger?.addEventListener('click', () => { void open(); }, { signal: lifetime.signal });
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  return { open, close, isOpen, dispose, refreshActions: () => current?.refreshSelection() };
}
