import { mountAvatarLayer } from './avatar-layer.js';
import { renderCharacterCard } from './character-card.js';
import { loadCharacterNextGrowthCatalog, readCharacterNextGrowth } from './character-card-next.js';
import { loadItemInventoryData } from './item-inventory-data.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { pageZoom, viewportPoint } from './stage-zoom.js';
import { artUrl } from './hd-art.js';

const art = new URL('./lobby-darkroom-art/', import.meta.url);
const resultArt = new URL('./quest-result-art/', import.meta.url);
const blueFrame = new URL('treasure-gem-frame.png', resultArt);
const sineIn = 'cubic-bezier(.47, 0, .745, .715)';
const cardTravel = 500 / 1.7;
const cardTop = -112;
const cardBottom = 112;
const orbitWidth = Math.trunc((cardBottom - cardTop) * .552);
const arcDurations = [200, 200, 300, 300, 400, 400, 500, 500];
const orbitDuration = cardTravel + arcDurations.reduce((sum, duration) => sum + duration, 0);
const delaySets = [[0, 200, 400], [0, 400, 200], [200, 0, 400], [200, 400, 0], [400, 0, 200], [400, 200, 0]];
const previewSpeed = 10 / (2000 / 40.8);
const dragThreshold = 6;
const prizeOdds = [
  ['紅', 3, '#f60000'],
  ['黃', 5, '#fffe02'],
  ['綠', 15, '#01fb00'],
  ['藍', 30, '#0000fe', '#1681ff'],
  ['白', 47, '#fcfcfc'],
];
// Const.LOT_TYPE_BRONZE, LOT_TYPE_SILVER and LOT_TYPE_GOLD are the original CS30 values.
const drawTiers = new Map([['bronze', 0], ['silver', 1], ['gold', 2]]);

function add(parent, tag, className, id) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (id) node.id = `lobby-darkroom-${id}`;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function image(parent, layer, base = art) {
  const node = add(parent, 'img', 'lobby-darkroom-art');
  node.src = artUrl(layer.url ?? new URL(layer.file, base));
  node.alt = '';
  node.draggable = false;
  place(node, layer.x, layer.y, layer.width, layer.height);
  return node;
}

function artworkButton(parent, id, label, states) {
  const button = add(parent, 'button', 'lobby-darkroom-button', id);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  const [x, y, width, height] = states.hit;
  place(button, x, y, width, height);
  for (const state of ['up', 'over']) {
    const layer = states[state];
    image(button, { ...layer, x: layer.x - x, y: layer.y - y }).dataset.skin = state;
  }
  if (states.glow) {
    const { file, x: glowX, y: glowY, width: glowWidth, height: glowHeight } = states.glow;
    const glow = add(button, 'span', 'lobby-darkroom-button-glow');
    place(glow, glowX - x, glowY - y, glowWidth, glowHeight);
    glow.style.backgroundImage = `url("${new URL(file, art)}")`;
  }
  return button;
}

function stockIcon(parent, icon, x, y, scale = 1) {
  if (!icon) return;
  const width = icon.width * scale;
  const height = icon.height * scale;
  const left = x + icon.x * scale;
  const top = y + icon.y * scale;
  if (!icon.atlas) return image(parent, { ...icon, x: left, y: top, width, height });
  const node = add(parent, 'span', 'lobby-darkroom-art');
  place(node, left, top, width, height);
  const { atlas } = icon;
  node.style.backgroundImage = `url("${icon.url}")`;
  node.style.backgroundPosition = `${-atlas.x * scale}px ${-atlas.y * scale}px`;
  node.style.backgroundSize = `${atlas.sheetWidth * scale}px ${atlas.sheetHeight * scale}px`;
  return node;
}

function prizeFace(card, row, inventory, signal, manifest, preview) {
  let painting;
  if (row.kind === 4) {
    const canvas = add(card, 'canvas', 'lobby-darkroom-prize-front');
    canvas.hidden = true;
    if (preview && row.visible) canvas.style.filter = 'sepia(1)';
    const paint = () => renderCharacterCard(canvas, row.character, { signal, nextGrowth: preview?.read(row.id) }).then(painted => {
      if (painted && !signal.aborted) canvas.hidden = false;
    });
    preview?.faces.set(canvas, paint);
    painting = paint();
  } else {
    const frame = manifest.eventFrames?.[row.color];
    image(card, frame ?? { url: blueFrame.href, x: 0, y: 0, width: 168, height: 240 });
    if (row.kind === 0) stockIcon(card, inventory.items[row.id]?.icon, 83, 100);
    else if (row.kind === 1) stockIcon(card, inventory.parts[row.id]?.icon, 28, 55);
    else if (row.icon) image(card, row.icon);
    if (row.star) image(card, row.star);
    add(card, 'span', 'lobby-darkroom-prize-name').textContent = row.name;
    add(card, 'span', 'lobby-darkroom-prize-caption').textContent = row.caption;
  }
  if (row.amount > 1 && (row.kind === 0 || (preview && row.kind === 4))) {
    const quantity = add(card, 'span', 'lobby-darkroom-prize-quantity');
    quantity.append('x');
    add(quantity, 'strong').textContent = String(row.amount);
  }
  return painting;
}

function textButton(parent, id, text) {
  const button = add(parent, 'button', null, id);
  button.type = 'button';
  button.textContent = text;
  return button;
}

function mountPrizeInspection(preview, manifest, inventory, signal, onChange) {
  const dialog = add(preview, 'dialog', 'lobby-darkroom-inspection', 'inspection');
  dialog.setAttribute('aria-labelledby', 'lobby-darkroom-inspection-title');
  const header = add(dialog, 'header', 'lobby-darkroom-inspection-header');
  const title = add(header, 'h2', null, 'inspection-title');
  const close = textButton(header, 'inspection-close', '×');
  close.setAttribute('aria-label', '關閉獎品詳情');
  const body = add(dialog, 'div', 'lobby-darkroom-inspection-body');
  const picture = add(body, 'div', 'lobby-darkroom-inspection-picture');
  const copy = add(body, 'div', 'lobby-darkroom-inspection-copy');
  const quantity = add(copy, 'p', 'lobby-darkroom-inspection-quantity');
  const caption = add(copy, 'p');
  let inspectionScope;

  close.addEventListener('click', () => dialog.close(), { signal });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  }, { signal });
  dialog.addEventListener('close', () => {
    inspectionScope?.abort();
    picture.replaceChildren();
    onChange();
  }, { signal });
  signal.addEventListener('abort', () => {
    inspectionScope?.abort();
    if (dialog.open) dialog.close();
  }, { once: true });

  return {
    dialog,
    show(row, growth) {
      inspectionScope = new AbortController();
      title.textContent = row.name;
      quantity.hidden = row.amount <= 1;
      quantity.textContent = `數量 ${row.amount}`;
      caption.textContent = row.caption;
      copy.hidden = !row.caption && row.amount <= 1;
      const card = add(picture, 'div', 'lobby-darkroom-inspection-card');
      openDialog(dialog);
      void prizeFace(card, row, inventory, inspectionScope.signal, manifest, { read: growth.read, faces: new Map() });
      onChange();
    },
  };
}

function mountPreview(preview, manifest, inventory, session, signal) {
  const aperture = add(preview, 'div', 'lobby-darkroom-preview-aperture');
  aperture.tabIndex = 0;
  aperture.setAttribute('role', 'region');
  aperture.setAttribute('aria-label', '獎品預覽');
  const strip = add(aperture, 'ul', 'lobby-darkroom-preview-strip');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const inspection = mountPrizeInspection(preview, manifest, inventory, signal, refresh);
  const prizeRows = new WeakMap();
  let selection;
  let frame;
  let paused = false;
  let hovering = false;
  let focused = false;
  let pointer;
  let suppressClick = false;
  let width = aperture.clientWidth;
  let cardStride = 128;
  let nextCollection = session.initialData?.deckCollection;
  let nextDecks = session.initialData?.deckChoices;

  function repaint() {
    for (const paint of selection?.growth.faces.values() ?? []) void paint();
  }

  function makeCard(tier, row) {
    const holder = document.createElement('li');
    holder.className = 'lobby-darkroom-prize-cell';
    holder.style.setProperty('--lobby-darkroom-genre', tier.colors[row.genre]);
    holder.classList.toggle('lobby-darkroom-genre-start', row.start);
    holder.classList.toggle('lobby-darkroom-genre-end', row.end);
    const button = textButton(holder, null, '');
    button.className = 'lobby-darkroom-prize-button';
    button.setAttribute('aria-label', `檢視${row.name}`);
    button.setAttribute('aria-haspopup', 'dialog');
    prizeRows.set(button, row);
    const card = add(button, 'span', 'lobby-darkroom-prize');
    card.setAttribute('aria-hidden', 'true');
    void prizeFace(card, row, inventory, selection.controller.signal, manifest, selection.growth);
    return holder;
  }

  function draw(now) {
    const current = selection;
    if (!current || signal.aborted) return;
    const { tier, cards } = current;
    const rolling = !paused && !pointer && !inspection.dialog.open &&
      !hovering && !focused && !document.hidden && !reducedMotion.matches;
    if (rolling && current.lastTime !== null) current.position += Math.max(0, now - current.lastTime) * previewSpeed;
    current.lastTime = rolling ? now : null;

    const cycle = tier.prizes.length * cardStride;
    const distance = ((current.position % cycle) + cycle) % cycle;
    const first = Math.floor(distance / cardStride);
    const count = Math.min(tier.prizes.length, Math.ceil(width / cardStride) + 1);
    if (current.first !== first || current.count !== count) {
      const entries = Array.from({ length: count }, (_, index) => {
        const row = tier.prizes[(first + index) % tier.prizes.length];
        if (!cards.has(row)) cards.set(row, makeCard(tier, row));
        return cards.get(row);
      });
      const next = new Set(entries);
      for (const entry of [...strip.children]) {
        if (!next.has(entry)) entry.remove();
      }
      for (const [index, entry] of entries.entries()) {
        if (strip.children[index] !== entry) strip.insertBefore(entry, strip.children[index] ?? null);
      }
      current.first = first;
      current.count = count;
    }
    const offset = distance % cardStride;
    if (offset !== current.offset) {
      strip.style.transform = `translateX(${-offset}px)`;
      current.offset = offset;
    }
    if (rolling) frame = requestAnimationFrame(draw);
  }

  function refresh() {
    cancelAnimationFrame(frame);
    if (selection) selection.lastTime = null;
    draw(performance.now());
  }

  const resize = new ResizeObserver(() => {
    width = aperture.clientWidth;
    const scale = Number(getComputedStyle(aperture).getPropertyValue('--darkroom-prize-scale'));
    const nextStride = 168 * scale + 2;
    if (selection) selection.position *= nextStride / cardStride;
    cardStride = nextStride;
    refresh();
  });
  resize.observe(aperture);
  aperture.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return;
    hovering = true;
    refresh();
  }, { signal });
  aperture.addEventListener('pointerleave', () => {
    hovering = false;
    refresh();
  }, { signal });
  aperture.addEventListener('focusin', event => {
    focused = event.target.matches(':focus-visible');
    queueMicrotask(refresh);
  }, { signal });
  aperture.addEventListener('focusout', event => {
    if (aperture.contains(event.relatedTarget)) return;
    focused = false;
    // Moving a focused card can dispatch focusout before the DOM move finishes.
    queueMicrotask(refresh);
  }, { signal });
  aperture.addEventListener('pointerdown', event => {
    if (!selection || paused || pointer || event.button !== 0) return;
    suppressClick = false;
    focused = false;
    const { clientX, clientY } = viewportPoint(event, aperture);
    pointer = { id: event.pointerId, x: clientX, y: clientY, start: selection.position, dragging: false };
    refresh();
  }, { signal });
  document.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer?.id || !selection) return;
    const { clientX, clientY } = viewportPoint(event, aperture);
    const delta = clientX - pointer.x;
    if (!pointer.dragging && Math.hypot(delta, clientY - pointer.y) < dragThreshold) return;
    pointer.dragging = true;
    aperture.dataset.dragging = '';
    selection.position = pointer.start - delta / pageZoom(aperture);
    refresh();
  }, { signal });

  function endPointer() {
    if (!pointer) return;
    suppressClick = pointer.dragging;
    pointer = undefined;
    delete aperture.dataset.dragging;
    refresh();
  }
  for (const type of ['pointerup', 'pointercancel']) {
    document.addEventListener(type, event => {
      if (event.pointerId === pointer?.id) endPointer();
    }, { signal });
  }
  window.addEventListener('blur', endPointer, { signal });
  aperture.addEventListener('contextmenu', event => event.preventDefault(), { signal });
  aperture.addEventListener('click', event => {
    if (!selection || paused || (suppressClick && event.detail > 0)) return;
    const button = event.target.closest('.lobby-darkroom-prize-button');
    const row = prizeRows.get(button);
    if (row) inspection.show(row, selection.growth);
  }, { signal });
  aperture.addEventListener('keydown', event => {
    if (!selection || paused || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    aperture.focus({ preventScroll: true });
    selection.position += direction * cardStride;
    refresh();
  }, { signal });
  reducedMotion.addEventListener('change', refresh, { signal });
  document.addEventListener('visibilitychange', refresh, { signal });
  session.subscribeAvatar?.(() => {
    const { deckCollection, deckChoices } = session.initialData ?? {};
    if (deckCollection === nextCollection && deckChoices === nextDecks) return;
    nextCollection = deckCollection;
    nextDecks = deckChoices;
    repaint();
  }, { signal });
  signal.addEventListener('abort', () => {
    selection?.controller.abort();
    cancelAnimationFrame(frame);
    resize.disconnect();
  }, { once: true });

  function show(tier) {
    endPointer();
    selection?.controller.abort();
    const controller = new AbortController();
    const definitions = new Map();
    const growth = {
      faces: new Map(),
      read: id => readCharacterNextGrowth(session.initialData, definitions.get(id)),
    };
    selection = { tier, controller, growth, cards: new Map(), position: 0, lastTime: null };
    width = aperture.clientWidth;
    refresh();
    const ids = tier.prizes.filter(row => row.kind === 4).map(row => row.id);
    void loadCharacterNextGrowthCatalog(ids, controller.signal).then(catalog => {
      if (controller.signal.aborted) return;
      for (const [id, definition] of catalog) definitions.set(id, definition);
      repaint();
    }).catch(() => {});
  }

  return {
    show,
    setPaused(value) {
      paused = value;
      refresh();
    },
  };
}

function wait(duration, signal) {
  return new Promise(resolve => {
    if (signal.aborted || !duration) { resolve(); return; }
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, duration);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function animate(node, keyframes, options, signal) {
  if (signal.aborted || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const animation = node.animate(keyframes, { fill: 'both', ...options });
  const cancel = () => animation.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  await animation.finished.catch(() => {});
  signal.removeEventListener('abort', cancel);
  animation.cancel();
}

function cardPosition(x, y) {
  return `translate(${x}px, ${y}px) scale(.75)`;
}

function orbitFrames() {
  const frames = [{ transform: cardPosition(0, -270), offset: 0, easing: sineIn },
    { transform: cardPosition(0, cardTop), offset: cardTravel / orbitDuration }];
  let elapsed = cardTravel;
  for (const [index, duration] of arcDurations.entries()) {
    const downward = index % 2 === 0;
    const fromY = downward ? cardTop : cardBottom;
    const toY = downward ? cardBottom : cardTop;
    const side = downward ? -1 : 1;
    for (let point = 1; point <= 16; point++) {
      const t = point / 16;
      const x = 3 * orbitWidth * side * t * (1 - t);
      const y = fromY + (toY - fromY) * t * t * (3 - 2 * t);
      frames.push({ transform: cardPosition(x, y), offset: (elapsed + duration * t) / orbitDuration });
    }
    elapsed += duration;
  }
  return frames;
}

function awardCaption(row) {
  let name = row.name;
  if (row.kind === 0 && row.amount > 1) name += ` x ${row.amount}`;
  if (row.kind === 4 && row.character.kind === 0) {
    name = `Lv.${row.character.level}${name}`;
    if (row.character.rarity > 5) name = `稀有卡片（${name})`;
  }
  return `恭喜您得到了「${name}」`;
}

async function playDraw(table, draws, inventory, manifest, caption, signal) {
  const panel = add(table, 'div', 'lobby-darkroom-draw', 'draw');
  panel.setAttribute('aria-hidden', 'true');
  panel.dataset.state = 'loading';
  const painted = [];
  const cards = draws.map(({ proof, prize }, index) => {
    const card = add(panel, 'div', 'lobby-darkroom-draw-card');
    card.dataset.articleKind = String(proof.kind);
    card.dataset.articleId = String(proof.id);
    card.dataset.count = String(proof.count);
    card.dataset.outcome = index === 0 ? 'award' : 'alternative';
    card.style.transform = cardPosition(0, -270);
    if (prize) painted.push(prizeFace(card, prize, inventory, signal, manifest));
    return card;
  });
  for (const image of panel.querySelectorAll('img')) painted.push(image.decode());
  const timeout = new AbortController();
  try {
    await Promise.race([Promise.allSettled(painted), wait(5000, AbortSignal.any([signal, timeout.signal]))]);
  } finally {
    timeout.abort();
  }
  if (signal.aborted) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const delays = delaySets[Math.floor(Math.random() * delaySets.length)];
  const frames = orbitFrames();
  panel.dataset.state = 'orbit';
  await Promise.all(cards.map(async (card, index) => {
    card.style.zIndex = String(10 + Math.floor(Math.random() * 10));
    await animate(card, frames, { duration: orbitDuration, delay: delays[index] }, signal);
    card.style.transform = cardPosition(0, cardTop);
  }));
  if (signal.aborted) return;
  const [winner, ...others] = cards;
  await wait(reduced ? 0 : cardTravel, signal);
  if (signal.aborted) return;
  const winnerPosition = cardPosition(0, 0);
  caption.textContent = '';
  panel.dataset.state = 'winner';
  const dismiss = others.map(async other => {
    await animate(other, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 / 1.7, easing: sineIn }, signal);
    other.hidden = true;
  });
  await animate(winner, [{ transform: cardPosition(0, cardTop) }, { transform: winnerPosition }],
    { duration: cardTravel, easing: sineIn }, signal);
  if (signal.aborted) return;
  winner.style.transform = winnerPosition;
  const noGlow = 'drop-shadow(0 0 0 transparent)';
  const glow = 'drop-shadow(0 0 15px white) drop-shadow(0 0 10px white)';
  const ease = 'cubic-bezier(.455, .03, .515, .955)';
  await wait(reduced ? 0 : 100 / 1.7, signal);
  await animate(winner, [{ filter: noGlow }, { filter: glow }], { duration: 1000, easing: ease }, signal);
  if (signal.aborted) return;
  winner.style.filter = glow;
  await animate(winner, [{ filter: glow }, { filter: noGlow }], { duration: 1000, easing: ease }, signal);
  winner.style.filter = '';
  await wait(reduced ? 0 : 550 / 1.7, signal);
  await animate(winner, [{ opacity: 1 }, { opacity: 0 }], { duration: cardTravel, easing: sineIn }, signal);
  await Promise.all(dismiss);
  panel.remove();
}

export function mountLobbyDarkroom(host, { session, signal, onBack, onDrawConfirm, onDrawResult, onRejected } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  const view = add(host, 'section');
  view.id = 'lobby-darkroom';
  view.dataset.state = 'loading';
  view.dataset.drawState = 'idle';
  view.setAttribute('aria-labelledby', 'lobby-darkroom-title');
  const workspace = add(view, 'div', 'lobby-darkroom-workspace');
  const intro = add(workspace, 'header', 'lobby-darkroom-intro');
  const scene = add(intro, 'div', 'lobby-darkroom-scene');
  scene.setAttribute('aria-hidden', 'true');
  const attendant = add(workspace, 'img', 'lobby-darkroom-attendant');
  attendant.src = new URL('blau.png', art);
  attendant.alt = '';
  attendant.width = 144;
  attendant.height = 486;
  attendant.draggable = false;
  const copy = add(intro, 'div', 'lobby-darkroom-copy');
  const heading = add(copy, 'div', 'lobby-darkroom-heading');
  const title = add(heading, 'h1', null, 'title');
  title.textContent = 'RareCardLot';
  title.lang = 'en';
  title.tabIndex = -1;
  add(heading, 'p', null, 'subtitle').textContent = '稀有卡抽獎';
  const welcome = add(copy, 'p', null, 'welcome');
  const back = textButton(view.ownerDocument.createDocumentFragment(), 'back', '');
  back.className = 'avatar-topbar-back';
  back.setAttribute('aria-label', '返回大廳');
  const balance = add(intro, 'div', 'lobby-darkroom-balance');
  add(balance, 'span', 'lobby-darkroom-stock-label').setAttribute('aria-hidden', 'true');
  add(balance, 'span', 'lobby-darkroom-stock-art').setAttribute('aria-hidden', 'true');
  const stock = add(balance, 'output', null, 'ticket-count');
  stock.setAttribute('aria-label', '持有抽獎券');
  const table = add(workspace, 'div', 'lobby-darkroom-table');
  const lots = add(table, 'div', 'lobby-darkroom-lots');
  const odds = add(lots, 'section', 'lobby-darkroom-odds');
  odds.hidden = true;
  const oddsFrame = add(odds, 'img', 'lobby-darkroom-odds-frame');
  oddsFrame.alt = '';
  oddsFrame.draggable = false;
  add(odds, 'h2', 'lobby-darkroom-odds-heading').textContent = '關於提供比例';
  const rates = add(odds, 'ul', 'lobby-darkroom-odds-rates');
  rates.setAttribute('role', 'list');
  for (const [name, chance, border, glow = border] of prizeOdds) {
    const rate = add(rates, 'li');
    rate.style.setProperty('--odds-border', border);
    rate.style.setProperty('--odds-glow', glow);
    add(rate, 'span', 'sr-only').textContent = `${name}框 `;
    add(rate, 'span', 'lobby-darkroom-odds-number').textContent = `${chance}%`;
  }
  add(odds, 'p', 'lobby-darkroom-odds-caption').textContent = '每一次卡片取得會按照上述比例以及同顏色範圍內的卡片為準';
  const drawControls = add(lots, 'div', 'lobby-darkroom-draw-controls');
  const pools = add(drawControls, 'div', 'lobby-darkroom-pools');
  pools.setAttribute('role', 'group');
  pools.setAttribute('aria-label', '選擇獎池');
  const drawButton = textButton(drawControls, 'draw-action', '');
  drawButton.setAttribute('aria-haspopup', 'dialog');
  const drawFace = add(drawButton, 'span', 'lobby-darkroom-draw-face');
  const drawLabel = add(drawFace, 'span');
  drawLabel.textContent = '抽獎';
  const drawCost = add(drawFace, 'span', 'lobby-darkroom-draw-cost');
  drawCost.setAttribute('aria-hidden', 'true');
  add(drawCost, 'span', 'lobby-darkroom-ticket-art');
  const drawPrice = add(drawCost, 'span');
  drawButton.disabled = true;
  drawControls.hidden = true;
  const caption = add(table, 'p', null, 'caption');
  caption.setAttribute('role', 'status');
  caption.textContent = '正在載入暗房…';
  const preview = add(table, 'div', 'lobby-darkroom-preview', 'preview');
  const avatar = add(view, 'div', 'avatar-layer');
  let leaving = false;
  let tickets;
  let ticketCount;
  let selected;
  let confirming = false;
  let drawing = false;
  let uncertain = false;
  const tierButtons = [];

  const canUseStage = () => !leaving && !view.inert && view.dataset.state === 'ready' &&
    !view.ownerDocument.querySelector('dialog[open]');

  function listen(node, name, handler) { node.addEventListener(name, handler, { signal: lifetime }); }
  listen(back, 'click', () => {
    if (leaving || confirming || drawing || lifetime.aborted) return;
    leaving = true;
    onBack?.();
  });
  function dispose() {
    scope.abort();
    signal?.removeEventListener('abort', dispose);
    view.remove();
  }
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });

  function syncDrawControls() {
    const state = session?.getLobbyDarkroomDrawState?.() ?? 'idle';
    if (state === 'uncertain' && !drawing && view.dataset.drawState !== 'uncertain') {
      view.dataset.drawState = 'uncertain';
      caption.textContent = '無法確認抽獎結果。';
    }
    const ready = view.dataset.state === 'ready' && !drawing && !uncertain && state === 'idle'
      && typeof session?.drawLobbyDarkroom === 'function' && typeof onDrawConfirm === 'function';
    const enabled = ready && drawTiers.has(selected?.key) && ticketCount >= selected.cost;
    drawButton.disabled = !enabled;
    drawLabel.textContent = drawing ? '抽獎中…' : ready && ticketCount < selected?.cost ? '抽獎券不足' : '抽獎';
  }
  function paintTickets() {
    const status = tickets?.status ?? 'unknown';
    stock.dataset.state = status;
    ticketCount = status === 'ready' ? tickets.rows.filter(item => item.itemId === 9).length : undefined;
    stock.value = ticketCount === undefined ? '—' : String(ticketCount);
  }
  function updateTickets(snapshot) {
    tickets = snapshot;
    if (!drawing) paintTickets();
    syncDrawControls();
  }
  if (!lifetime.aborted) {
    updateTickets(session?.readAvatarItems?.());
    session?.subscribeAvatarItems?.(updateTickets, { signal: lifetime });
  }

  async function initialize() {
    if (lifetime.aborted) return false;
    try {
      const avatarArrival = mountAvatarLayer(avatar, {
        session, signal: lifetime, idPrefix: 'lobby-darkroom', statusLayout: 'top', statusOnly: true, navigation: [back],
      });
      const request = fetch(new URL('index.json', art), {
        redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
      }).then(response => {
        if (!response.ok) throw new Error('Darkroom artwork unavailable.');
        return response.json();
      });
      const [manifest, inventory] = await Promise.all([request, loadItemInventoryData(lifetime)]);
      if (lifetime.aborted) return false;
      view.style.setProperty('--lobby-darkroom-art', `url("${new URL(manifest.background.file, art)}")`);
      oddsFrame.width = manifest.probability.width;
      oddsFrame.height = manifest.probability.height;
      oddsFrame.src = artUrl(new URL(manifest.probability.file, art));
      odds.hidden = false;
      welcome.textContent = manifest.welcome;
      const carousel = mountPreview(preview, manifest, inventory, session, lifetime);
      function select(tier) {
        if (drawing) return;
        if (view.dataset.drawState !== 'uncertain') caption.textContent = tier.caption;
        if (selected === tier) return;
        selected = tier;
        view.dataset.preview = tier.key;
        drawPrice.textContent = `× ${tier.cost}`;
        drawButton.setAttribute('aria-description', `消耗 ${tier.cost} 張抽獎券`);
        for (const { tier: choice, button } of tierButtons) button.setAttribute('aria-pressed', String(choice === tier));
        carousel.show(tier);
        syncDrawControls();
      }

      async function draw() {
        if (!canUseStage() || confirming || lifetime.aborted || drawButton.disabled) return;
        const tier = selected;
        confirming = true;
        carousel.setPaused(true);
        let confirmed;
        try {
          const message = `確定要從${tier.label}牌獎池抽獎嗎？\n將消耗 ${tier.cost} 張抽獎券。`;
          confirmed = await onDrawConfirm(message, { focus: drawButton, signal: lifetime });
        } catch {
          if (!lifetime.aborted) caption.textContent = '無法開啟抽獎確認。';
        } finally {
          confirming = false;
        }
        if (!lifetime.aborted) syncDrawControls();
        if (!confirmed || lifetime.aborted || !canUseStage() || drawButton.disabled || selected !== tier) {
          carousel.setPaused(false);
          return;
        }

        const tierId = drawTiers.get(tier.key);
        const restoreKeyboard = document.activeElement === drawButton && drawButton.matches(':focus-visible');
        drawing = true;
        syncDrawControls();
        view.dataset.drawState = 'awaiting-result';
        view.dataset.drawBusy = 'true';
        back.disabled = true;
        for (const { button } of tierButtons) button.disabled = true;
        preview.inert = true;
        caption.textContent = '正在確認抽獎…';
        let receipt;
        let rejection;
        let resultMessage;
        try {
          receipt = await session.drawLobbyDarkroom(tierId, { signal: lifetime });
        } catch (error) {
          rejection = error;
        }
        if (lifetime.aborted) return;
        if (receipt?.tier === tierId) {
          view.dataset.drawState = 'revealing';
          caption.textContent = '您的命運會是···';
          const draws = [receipt.award, ...receipt.decoys].map(proof => {
            const row = tier.prizes.find(prize => prize.kind === proof.kind && prize.id === proof.id);
            return { proof, prize: row && { ...row, amount: proof.count } };
          });
          try {
            await playDraw(table, draws, inventory, manifest, caption, lifetime);
          } catch {
            view.querySelector('#lobby-darkroom-draw')?.remove();
          }
          if (lifetime.aborted) return;
          view.dataset.drawState = 'complete';
          caption.textContent = tier.caption;
          const award = draws[0].prize;
          resultMessage = award ? awardCaption(award) : '獎品已入庫。';
        } else if (rejection?.kind === 'lobby-darkroom-rejected' && rejection.code === 70) {
          view.dataset.drawState = 'rejected';
          caption.textContent = '抽獎券不足。';
          onRejected?.(title, lifetime);
        } else if (receipt || rejection?.kind === 'lobby-darkroom-uncertain') {
          uncertain = true;
          view.dataset.drawState = 'uncertain';
          caption.textContent = '無法確認抽獎結果。';
        } else {
          view.dataset.drawState = 'idle';
          caption.textContent = '抽獎未完成，請再試一次。';
        }
        paintTickets();
        view.dataset.drawBusy = 'false';
        back.disabled = false;
        preview.inert = false;
        for (const { button } of tierButtons) button.disabled = false;
        drawing = false;
        carousel.setPaused(false);
        syncDrawControls();
        if (resultMessage) {
          onDrawResult?.(resultMessage, { focus: drawButton.disabled ? title : drawButton, signal: lifetime });
        }
        if (restoreKeyboard && document.activeElement === document.body) {
          focusForKeyboard(drawButton.disabled ? title : drawButton);
        }
      }

      for (const tier of [...manifest.tiers].sort((a, b) => a.button.hit[0] - b.button.hit[0])) {
        const slot = add(pools, 'div', 'lobby-darkroom-tier');
        const [x, y, width, height] = tier.button.hit;
        const local = layer => ({ ...layer, x: layer.x - x, y: layer.y - y });
        const button = artworkButton(slot, tier.key, `預覽${tier.label}牌獎池，需 ${tier.cost} 張抽獎券`, {
          hit: [0, 0, width, height],
          up: local(tier.button.up), over: local(tier.button.over), glow: tier.button.glow && local(tier.button.glow),
        });
        button.setAttribute('aria-controls', preview.id);
        tierButtons.push({ tier, button });
        listen(button, 'click', () => { if (canUseStage()) select(tier); });
      }
      listen(drawButton, 'click', () => { void draw(); });
      select(tierButtons.at(-1).tier);
      drawControls.hidden = false;
      await avatarArrival;
      if (lifetime.aborted) return false;
      view.dataset.state = 'ready';
      syncDrawControls();
      return true;
    } catch {
      if (!lifetime.aborted) {
        view.dataset.state = 'unavailable';
        caption.textContent = '無法載入暗房資料。';
      }
      return false;
    }
  }

  return { ready: initialize(), dispose };
}
