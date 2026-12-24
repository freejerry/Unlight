import { renderCharacterCard } from './character-card.js';
import { readTreasureCatalog, treasureCardFace } from './treasure-card-face.js';
import { stageRect } from './stage-zoom.js';
import { focusForKeyboard, openDialog } from './input-focus.js';

const art = new URL('./quest-result-art/', import.meta.url);
const width = 780;
const height = 680;
const focalLength = width / (2 * Math.tan(15 * Math.PI / 360));
const gemNameFont = 'Unlight Treasure Mincho';
const gemFonts = new WeakMap();
const presentations = new WeakMap();
const alreadyShown = { ready: Promise.resolve(true), dispose() {} };
const unavailable = { ready: Promise.resolve(false), dispose() {} };

function add(parent, tag, id) {
  const node = parent.ownerDocument.createElement(tag);
  if (id) node.id = id;
  parent.append(node);
  return node;
}

function put(node, { x, y, width, height }) {
  Object.assign(node.style, { position: 'absolute', left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function validArea(layer) {
  return Boolean(layer && [layer.x, layer.y, layer.width, layer.height].every(Number.isFinite)
    && layer.width > 0 && layer.height > 0);
}

function layerSource(layer) {
  return validArea(layer) && typeof layer.file === 'string' && /^[a-zA-Z0-9_-]+\.png$/.test(layer.file)
    ? new URL(layer.file, art).href : null;
}

async function prepareLayer(layer) {
  const src = layerSource(layer);
  if (!src) return null;
  const image = new Image();
  image.src = src;
  await image.decode();
  return { ...layer, src };
}

function graphic(parent, layer, id) {
  const node = add(parent, 'img', id);
  node.alt = '';
  node.src = layer.src;
  node.style.pointerEvents = 'none';
  put(node, layer);
  return node;
}

function liveResult(promise, signal) {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    function finish(value) {
      signal.removeEventListener('abort', cancel);
      resolve(value);
    }
    function cancel() { finish(null); }
    signal.addEventListener('abort', cancel, { once: true });
    void promise.then(finish, cancel);
  });
}

function wait(ms, signal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const timer = setTimeout(() => done(true), ms);
    function done(value) {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      resolve(value);
    }
    function stop() { done(false); }
    signal.addEventListener('abort', stop, { once: true });
  });
}

function tween(ms, signal, render) {
  if (signal.aborted) return Promise.resolve(false);
  const start = performance.now();
  return new Promise(resolve => {
    let request;
    function done(value) {
      cancelAnimationFrame(request);
      signal.removeEventListener('abort', stop);
      resolve(value);
    }
    function stop() { done(false); }
    function frame(now) {
      if (signal.aborted) return done(false);
      const ratio = Math.max(0, Math.min(1, (now - start) / ms));
      render(ratio);
      if (ratio >= 1) return done(true);
      request = requestAnimationFrame(frame);
    }
    signal.addEventListener('abort', stop, { once: true });
    request = requestAnimationFrame(frame);
  });
}

async function loadArt(assets, signal) {
  if (assets?.treasure) return assets.treasure;
  const response = await fetch(new URL('index.json', art), { redirect: 'error', signal });
  return response.ok ? (await response.json()).treasure : null;
}

function loadGemFont(document, file) {
  if (file !== 'treasure-gem-name.woff') return Promise.resolve(false);
  if (!gemFonts.has(document)) {
    const font = new FontFace(gemNameFont, `url("${new URL(file, art)}")`);
    gemFonts.set(document, font.load().then(loaded => {
      document.fonts.add(loaded);
      return true;
    }).catch(() => {
      gemFonts.delete(document);
      return false;
    }));
  }
  return gemFonts.get(document);
}

async function prepareGemFace(face, gem, amount) {
  if (!validArea(gem?.title) || gem.title.text !== 'GET GEM!!' || !validArea(gem.caption)) return false;
  const [frame, icon, fontReady] = await Promise.all([
    prepareLayer(gem.frame), prepareLayer(gem.icon), loadGemFont(face.ownerDocument, gem.title.font),
    face.ownerDocument.fonts.load?.('24px "Bradley Gratis"', '0123456789Gem'),
  ]);
  if (!frame || !icon || !fontReady) return false;

  const glow = { color: '#000', textAlign: 'center', letterSpacing: '1px', paddingTop: '2px',
    paintOrder: 'stroke fill', WebkitTextStroke: '2px #fff', textShadow: '0 0 2px #fff' };
  graphic(face, frame);
  const caption = add(face, 'span', 'quest-map-treasure-gem-caption');
  put(caption, gem.caption);
  Object.assign(caption.style, glow, { font: '24px "Bradley Gratis", serif', whiteSpace: 'nowrap' });
  // GemCardClip's centered Flash caption begins with one Bradley space before the larger number.
  add(caption, 'span').textContent = '\u00a0';
  const number = add(caption, 'span', 'quest-map-treasure-gem-amount');
  number.style.fontSize = '50px';
  number.textContent = String(amount);
  add(caption, 'span').textContent = 'Gem';
  graphic(face, icon);
  const title = add(face, 'span', 'quest-map-treasure-gem-name');
  put(title, gem.title);
  Object.assign(title.style, glow, { font: `12px "${gemNameFont}", serif` });
  title.textContent = gem.title.text;
  face.setAttribute('role', 'img');
  face.setAttribute('aria-label', `${amount} Gem`);
  return true;
}

function granted(treasure) {
  return [2, 3].includes(treasure?.type) && !treasure.card && Number.isSafeInteger(treasure.value) && treasure.value > 0
    && Number.isSafeInteger(treasure.grant?.inventoryId) && treasure.grant.inventoryId > 0;
}

/** WeaponCardClip, EventCardClip or ItemCardClip inside the panel's card. */
async function prepareGrantedFace(face, { type, slotType, value }, signal) {
  const reward = { type, id: value, slotType };
  const catalog = await readTreasureCatalog([reward], null, signal);
  const built = catalog && await treasureCardFace(face.ownerDocument, reward, catalog, signal).catch(() => null);
  if (!built || signal.aborted) return false;
  Object.assign(built.style, { position: 'absolute', left: '0', top: '0' });
  face.append(built);
  face.setAttribute('role', 'img');
  const name = catalog.names?.[`${type}_${value}_${type === 2 ? slotType : 0}`];
  if (typeof name === 'string') face.setAttribute('aria-label', name);
  return true;
}

function rewardKey(treasure, card, land) {
  const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
  if (!positiveInteger(treasure?.treasureId)) return null;
  if ([1, 6].includes(treasure.type) && treasure.slotType === 1 && card && treasure.value === card.id
      && treasure.card?.cardId === card.id && [card.id, treasure.card.inventoryId].every(positiveInteger)) {
    return `card:${treasure.card.inventoryId}`;
  }
  // TG_SLOT_CARD and TG_AVATAR_ITEM: the inventory row the server created for this chest.
  if (granted(treasure)) return `grant:${treasure.type}:${treasure.grant.inventoryId}`;
  // A fixed Gem award belongs to the matched quest inventory and land and grants no physical card.
  if (treasure.card || card || !positiveInteger(treasure.amount) || !Number.isSafeInteger(treasure.balance)
      || treasure.balance < treasure.amount || (treasure.type !== undefined && treasure.type !== 5)
      || (treasure.slotType !== undefined && treasure.slotType !== 1)
      || (treasure.value !== undefined && treasure.value !== treasure.amount)
      || !positiveInteger(land?.inventoryId) || !Number.isInteger(land.slot) || land.slot < 0 || land.slot >= 15) return null;
  // The restart door can award the same chest on the same land again.
  return `gem:${land.inventoryId}:${land.restartCount ?? 0}:${land.slot}:${treasure.treasureId}`;
}

/** Present a confirmed fixed treasure and acknowledge it locally before advancing the quest. */
export function mountQuestTreasurePanel(view, { treasure, card, land, assets, signal, onConfirm, onSound }) {
  const key = rewardKey(treasure, card, land);
  const map = view?.querySelector('.quest-map-map-pane');
  if (!map || signal?.aborted || !key || typeof onConfirm !== 'function') return unavailable;
  const physical = !card && granted(treasure);
  const isGem = !card && !physical;
  const state = presentations.get(view) ?? { active: null, acknowledged: new Set() };
  if (state.acknowledged.has(key)) return alreadyShown;
  if (state.active) return state.active.key === key ? state.active.handle : unavailable;
  presentations.set(view, state);

  const controller = new AbortController();
  const visual = controller.signal;
  const dialog = add(view, 'dialog', 'quest-map-treasure');
  dialog.className = 'quest-map-dialog';
  dialog.setAttribute('aria-labelledby', 'quest-map-treasure-title');
  dialog.style.overflow = 'hidden';
  Object.assign(dialog.dataset, { state: 'loading', treasureId: String(treasure.treasureId),
    type: String(isGem ? 5 : treasure.type), value: String(isGem ? treasure.amount : treasure.value) });
  if (treasure.slotType !== undefined) dialog.dataset.slotType = String(treasure.slotType);
  if (land) Object.assign(dialog.dataset, { questInventoryId: String(land.inventoryId), landSlot: String(land.slot) });
  if (isGem) dialog.dataset.gemBalance = String(treasure.balance);
  else if (physical) dialog.dataset.grantInventoryId = String(treasure.grant.inventoryId);
  else Object.assign(dialog.dataset, { cardId: String(card.id), cardInventoryId: String(treasure.card.inventoryId) });
  const title = add(dialog, 'h2', 'quest-map-treasure-title');
  title.className = 'sr-only';
  title.tabIndex = -1;
  title.textContent = '獲得寶箱';
  const content = add(dialog, 'div');
  Object.assign(content.style, { position: 'absolute', width: `${width}px`, height: `${height}px`, pointerEvents: 'none',
    perspective: `${focalLength}px`, perspectiveOrigin: `${width / 2}px ${height / 2}px` });
  const face = view.ownerDocument.createElement(card ? 'canvas' : 'div');
  face.id = isGem ? 'quest-map-treasure-gem' : 'quest-map-treasure-card';
  if (card) face.dataset.cardId = String(card.id);

  function dispose() {
    if (visual.aborted) return;
    controller.abort();
    signal?.removeEventListener('abort', dispose);
    if (dialog.open) dialog.close();
    dialog.remove();
    if (state.active?.key === key) state.active = null;
  }

  signal?.addEventListener('abort', dispose, { once: true });
  dialog.addEventListener('cancel', event => event.preventDefault(), { signal: visual });

  async function show() {
    const source = await liveResult(loadArt(assets, visual), visual);
    if (!source?.motion || !validArea(source.panel) || !validArea(source.card?.face)) return false;
    const { panel, ok, card: layers, motion } = source;
    const [pivotX, pivotY] = layers.pivot ?? [];
    if (![pivotX, pivotY, motion.slideFromY, motion.flipDegrees, motion.showFaceAtDeg].every(Number.isFinite)
        || ![motion.slideDelayMs, motion.slideDurationMs, motion.holdMs, motion.flipDurationMs].every(ms => Number.isFinite(ms) && ms > 0)
        || !Array.isArray(ok?.hit) || ok.hit.length !== 4 || !ok.hit.every(Number.isFinite)) return false;

    const loaded = await liveResult(Promise.all([
      prepareLayer(panel), prepareLayer(layers.back), prepareLayer(ok.up), prepareLayer(ok.over), prepareLayer(ok.down),
      isGem ? prepareGemFace(face, source.gem, treasure.amount)
        : physical ? prepareGrantedFace(face, treasure, visual) : renderCharacterCard(face, card, { signal: visual, enlarged: true }),
    ]), visual);
    if (!loaded || visual.aborted || !loaded[0] || !loaded[1] || !loaded[2] || !loaded[5]) return false;
    const [plate, backArt, up, over, down] = loaded;
    graphic(content, plate, 'quest-map-treasure-plate');

    const button = add(content, 'button', 'quest-map-treasure-ok');
    button.type = 'button';
    button.disabled = true;
    button.setAttribute('aria-label', 'OK');
    Object.assign(button.style, { border: '0', padding: '0', background: 'transparent', pointerEvents: 'auto' });
    const [x, y, buttonWidth, buttonHeight] = ok.hit;
    put(button, { x, y, width: buttonWidth, height: buttonHeight });
    const buttons = layer => ({ ...layer, x: layer.x - x, y: layer.y - y });
    const skin = graphic(button, buttons(up));
    for (const [event, layer] of [['pointerenter', over], ['pointerdown', down], ['pointerup', over], ['pointerleave', up],
      ['pointercancel', up]]) {
      button.addEventListener(event, () => {
        const selected = buttons(button.disabled ? up : layer ?? up);
        skin.src = selected.src;
        put(skin, selected);
      }, { signal: visual });
    }
    async function confirmReward() {
      let confirmed;
      try { confirmed = await onConfirm(); }
      catch { confirmed = false; }
      if (confirmed === false) {
        if (!visual.aborted) {
          button.disabled = false;
          focusForKeyboard(button);
        }
        return;
      }
      state.acknowledged.add(key);
      dispose();
    }
    button.addEventListener('click', () => {
      if (button.disabled || dialog.dataset.state !== 'ready' || visual.aborted) return;
      button.disabled = true;
      // A chest met on the way waits for the session before the route opens again.
      if (treasure.type !== 1 || land) {
        void confirmReward();
        return;
      }
      state.acknowledged.add(key);
      dispose();
      onConfirm();
    }, { signal: visual });

    const pivot = add(content, 'div');
    Object.assign(pivot.style, { position: 'absolute', inset: '0', transformOrigin: `${pivotX}px ${pivotY}px` });
    const back = graphic(pivot, backArt, 'quest-map-treasure-back');
    pivot.append(face);
    const reverse = { ...layers.face, x: 2 * pivotX - layers.face.x - layers.face.width };
    put(face, reverse);
    face.style.transform = 'scaleX(-1)';
    face.hidden = true;

    function position() {
      const box = stageRect(map);
      if (!box.width || !box.height) return;
      // The dialog clips the slide to the map. Layout zoom keeps the artwork, live text and hit areas in sync.
      const scale = .8 * Math.min(box.width / plate.width, box.height / plate.height);
      Object.assign(dialog.style, { left: `${box.left}px`, top: `${box.top}px`,
        width: `${box.width}px`, height: `${box.height}px` });
      Object.assign(content.style, {
        zoom: String(scale),
        left: `${(box.width / scale - plate.width) / 2 - plate.x}px`,
        top: `${(box.height / scale - plate.height) / 2 - plate.y}px`,
      });
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    content.style.transform = reduced ? 'none' : `translateY(${motion.slideFromY}px)`;
    dialog.dataset.state = 'entering';
    position();
    openDialog(dialog);
    title.focus({ preventScroll: true });
    const window = view.ownerDocument.defaultView;
    window?.addEventListener('resize', position, { signal: visual });
    window?.addEventListener('scroll', position, { signal: visual, passive: true });
    const observer = new ResizeObserver(position);
    observer.observe(map);
    visual.addEventListener('abort', () => observer.disconnect(), { once: true });

    if (!reduced) {
      if (!await wait(motion.slideDelayMs, visual) || !await tween(motion.slideDurationMs, visual, ratio => {
        const y = ratio < 1 ? motion.slideFromY * (1 - Math.sin(Math.PI * ratio / 2)) : 0;
        content.style.transform = `translateY(${y}px)`;
      })) return false;
      content.style.transform = 'none';
      dialog.dataset.state = 'holding';
      if (!await wait(motion.holdMs, visual)) return false;
    }
    if (visual.aborted) return false;
    dialog.dataset.state = 'flipping';
    try { void Promise.resolve(onSound?.('flip')).catch(() => {}); } catch { /* A sound failure doesn't delay the displayed receipt. */ }
    if (!reduced && !await tween(motion.flipDurationMs, visual, ratio => {
      const angle = motion.flipDegrees * (ratio === 1 ? 1 : 1 - 2 ** (-10 * ratio));
      pivot.style.transform = `rotateY(${angle}deg)`;
      face.hidden = angle < motion.showFaceAtDeg;
      back.hidden = !face.hidden;
    })) return false;
    if (visual.aborted) return false;

    pivot.style.transform = face.style.transform = 'none';
    put(face, layers.face);
    back.hidden = true;
    face.hidden = false;
    dialog.dataset.state = 'ready';
    button.disabled = false;
    button.style.cursor = 'pointer';
    if (over && button.matches(':hover')) {
      const selected = buttons(over);
      skin.src = selected.src;
      put(skin, selected);
    }
    focusForKeyboard(button);
    return true;
  }

  const handle = { dispose, ready: show().catch(() => false).then(ready => {
    if (!ready) dispose();
    return ready;
  }) };
  state.active = { key, handle };
  return handle;
}

// ProfoundNoticePanel builds the same GemCardClip for a Gem reward.
export { loadArt as loadTreasureArt, prepareGemFace as renderGemCardFace };
