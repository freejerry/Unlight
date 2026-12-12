// Darkroom (RareCardLot): the original room, butler and tier medallions as a scene, the draw orbit of
// source-login/lobby-darkroom.js, and a panel with the chosen tier's full prize list (the original shows a
// scrolling strip only while the pointer hovers a medallion, which touch screens cannot do).
// Here a tap on a medallion chooses the tier; the draw is a separate button, so a tap never spends tickets.
import { renderCharacterCard } from '/source-login/character-card.js';
import { loadCharacterNextGrowthCatalog, readCharacterNextGrowth } from '/source-login/character-card-next.js';
import { loadItemInventoryData } from '/source-login/item-inventory-data.js';
import { h, clear } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';
import { layout, onLayout } from '../lib/layout.js';
import { alertDialog } from '../lib/dialog.js';
import { nativeBox } from './shop.js';

const DA = '/source-login/lobby-darkroom-art/';
const BLUE_FRAME = '/source-login/quest-result-art/treasure-gem-frame.png';
const TIER_ID = { bronze: 0, silver: 1, gold: 2 };
const TICKET_ITEM = 9;
const W = 760;
const H = 632;
// Orbit constants from lobby-darkroom.js (LotView's tweens), in stage coordinates with the background at y 0.
const CARD_X = 338;
const CARD_TOP = 125 - 24;
const CARD_BOTTOM = 380 - 24;
const CARD_TRAVEL = 500 / 1.7;
const ORBIT_WIDTH = Math.trunc((CARD_BOTTOM - CARD_TOP) * 0.552);
const ARCS = [200, 200, 300, 300, 400, 400, 500, 500];
const ORBIT = CARD_TRAVEL + ARCS.reduce((sum, d) => sum + d, 0);
const DELAYS = [[0, 200, 400], [0, 400, 200], [200, 0, 400], [200, 400, 0], [400, 0, 200], [400, 200, 0]];
const SINE_IN = 'cubic-bezier(.47, 0, .745, .715)';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const position = (x, y) => `translate(${x}px, ${y}px) scale(.75)`;
function orbitFrames() {
  const frames = [{ transform: position(CARD_X, -240), offset: 0, easing: SINE_IN }, { transform: position(CARD_X, CARD_TOP), offset: CARD_TRAVEL / ORBIT }];
  let elapsed = CARD_TRAVEL;
  for (const [index, duration] of ARCS.entries()) {
    const down = index % 2 === 0;
    const [from, to] = down ? [CARD_TOP, CARD_BOTTOM] : [CARD_BOTTOM, CARD_TOP];
    const side = down ? -1 : 1;
    for (let point = 1; point <= 16; point++) {
      const t = point / 16;
      frames.push({ transform: position(CARD_X + 3 * ORBIT_WIDTH * side * t * (1 - t), from + (to - from) * t * t * (3 - 2 * t)),
        offset: (elapsed + duration * t) / ORBIT });
    }
    elapsed += duration;
  }
  return frames;
}
async function animate(node, keyframes, options, signal) {
  if (signal.aborted || reduced()) return;
  const animation = node.animate(keyframes, { fill: 'both', ...options });
  const cancel = () => animation.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  await animation.finished.catch(() => {});
  signal.removeEventListener('abort', cancel);
  animation.cancel();
}
const wait = (ms, signal) => new Promise(resolve => {
  if (signal.aborted || !ms) return resolve();
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

function awardCaption(row) {
  let name = row.name;
  if (row.kind === 0 && row.amount > 1) name += ` x ${row.amount}`;
  if (row.kind === 4 && row.character.kind === 0) {
    name = `Lv.${row.character.level}${name}`;
    if (row.character.rarity > 5) name = `稀有卡片（${name})`;
  }
  return `恭喜您得到了「${name}」`;
}

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

export async function mountDarkroom(host, { signal, app }) {
  const { session } = app;
  playScene('darkroom');
  const [manifest, inventory] = await Promise.all([readJSON(`${DA}index.json`, signal), loadItemInventoryData(signal)]);
  const state = { tier: null, drawing: false, uncertain: false, tickets: session.readAvatarItems?.(), nextCards: new Map(), requested: new Set() };
  const faces = new Set();

  // ---- Card faces (168x240, original layout) -----------------------------------------------------------------
  function place(node, x, y, w, height) {
    Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${height}px` });
    return node;
  }
  function layer(parent, sprite, base = DA) {
    const node = h('img', { src: sprite.url ?? base + sprite.file, alt: '', draggable: false });
    parent.append(place(node, sprite.x, sprite.y, sprite.width, sprite.height));
    return node;
  }
  function stockIcon(parent, icon, x, y) {
    if (!icon) return;
    if (!icon.atlas) return layer(parent, { ...icon, x: x + icon.x, y: y + icon.y });
    const node = h('span');
    place(node, x + icon.x, y + icon.y, icon.width, icon.height);
    Object.assign(node.style, { backgroundImage: `url("${icon.url}")`, backgroundPosition: `${-icon.atlas.x}px ${-icon.atlas.y}px`,
      backgroundSize: `${icon.atlas.sheetWidth}px ${icon.atlas.sheetHeight}px` });
    parent.append(node);
  }
  function face(row, drawSignal, { preview = false } = {}) {
    const card = h('div.d-card');
    if (row.kind === 4) {
      const canvas = place(h('canvas', { width: 168, height: 240 }), 0, 0, 168, 240);
      if (preview && row.visible) canvas.style.filter = 'sepia(1)';
      card.append(canvas);
      const paint = () => void renderCharacterCard(canvas, row.character, { signal: drawSignal,
        nextGrowth: preview ? readCharacterNextGrowth(session.initialData, state.nextCards.get(row.id)) : undefined }).catch(() => {});
      if (preview) {
        faces.add(paint);
        drawSignal.addEventListener('abort', () => faces.delete(paint), { once: true });
      }
      paint();
    } else {
      layer(card, manifest.eventFrames?.[row.color] ?? { url: BLUE_FRAME, x: 0, y: 0, width: 168, height: 240 });
      if (row.kind === 0) stockIcon(card, inventory.items[row.id]?.icon, 83, 100);
      else if (row.kind === 1) stockIcon(card, inventory.parts[row.id]?.icon, 28, 55);
      else if (row.icon) layer(card, row.icon);
      if (row.star) layer(card, row.star);
      card.append(place(h('span.d-card-name', null, row.name), 0, 5, 164, 18), place(h('span.d-card-caption', null, row.caption), 15, 180, 144, 60));
    }
    if (row.amount > 1 && (row.kind === 0 || (preview && row.kind === 4))) card.append(h('span.d-card-qty', null, 'x', h('strong', null, String(row.amount))));
    return card;
  }

  // ---- Frame -----------------------------------------------------------------------------------------------------
  const ticketValue = h('b');
  const header = h('header.s-head.d-head', null,
    h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { if (state.drawing) return; sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
    h('h1.s-title.display', null, 'RareCardLot', h('small', null, '稀有卡抽獎')),
    h('span.spacer'),
    h('span.d-tickets', { title: '抽獎券' }, h('i.d-ticket-face', { 'aria-hidden': 'true' }), h('small', null, '×'), ticketValue));
  const stageInner = h('div.d-stage-inner', null,
    h('img.d-bg.d-ext-left', { src: `${DA}${manifest.background.file}`, alt: '', draggable: false }),
    h('img.d-bg.d-ext-right', { src: `${DA}${manifest.background.file}`, alt: '', draggable: false }),
    h('img.d-bg', { src: `${DA}${manifest.background.file}`, alt: '', draggable: false }));
  const stockValue = h('output.d-stock', { 'aria-label': '抽獎券' });
  stageInner.append(stockValue);
  const caption = h('p.d-caption', { role: 'status' }, manifest.welcome);
  const stage = h('div.d-stage', null, stageInner, h('div.d-bubble', null, caption));
  const tierInfo = h('div.d-tier-info');
  const drawButton = h('button.btn.primary.display.d-draw', { type: 'button', on: { click: () => void draw() } }, '抽獎');
  const prizes = h('div.d-prizes');
  const panel = h('section.d-panel.glass', null, h('header', null, h('span.display', null, 'Lot'), h('span', null, '獎品一覽')),
    tierInfo, h('div.d-prize-scroll', null, prizes), h('div.d-panel-foot', null, drawButton));
  const root = h('div.darkroom', null, header, h('main.d-main', null, stage, panel));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });

  function fitStage() {
    const { width, height } = stage.getBoundingClientRect();
    const k = Math.min(width / W, height / H);
    stageInner.style.transform = `translate(${(width - W * k) / 2}px, ${(height - H * k) / 2}px) scale(${k})`;
  }
  new ResizeObserver(fitStage).observe(stage);

  // Tier medallions at their original places; the glow pulses on the chosen tier.
  const medallions = new Map();
  for (const tier of manifest.tiers) {
    const { up, over, glow, hit } = tier.button;
    const [x, y, w, height] = hit;
    const button = place(h('button.d-tier', { type: 'button', 'aria-label': `${tier.label}抽獎`, 'aria-pressed': 'false',
      on: { click: () => choose(tier) } },
    place(h('span.d-glow', { style: { 'background-image': `url("${DA}${glow.file}")` } }), glow.x - x, glow.y - y - 24 + 24, glow.width, glow.height),
    place(h('img.up', { src: DA + up.file, alt: '', draggable: false }), up.x - x, up.y - y, up.width, up.height),
    place(h('img.over', { src: DA + over.file, alt: '', draggable: false }), over.x - x, over.y - y, over.width, over.height)), x, y - 24, w, height);
    stageInner.append(button);
    medallions.set(tier.key, button);
  }

  function ticketCount() {
    return state.tickets?.status === 'ready' ? state.tickets.rows.filter(row => row.itemId === TICKET_ITEM).length : null;
  }
  function canDraw() {
    const drawState = session.getLobbyDarkroomDrawState?.() ?? 'idle';
    return Boolean(state.tier) && !state.drawing && !state.uncertain && drawState === 'idle' && state.tickets?.status === 'ready'
      && typeof session.drawLobbyDarkroom === 'function';
  }
  function paintControls() {
    const count = ticketCount();
    ticketValue.textContent = count === null ? '—' : String(count);
    stockValue.textContent = count === null ? '' : String(count);
    drawButton.disabled = !canDraw();
    drawButton.textContent = state.tier ? `抽獎（抽獎券 ×${state.tier.cost}）` : '選擇抽獎種類';
    root.dataset.drawing = String(state.drawing);
    for (const [key, button] of medallions) {
      button.setAttribute('aria-pressed', String(state.tier?.key === key));
      button.disabled = state.drawing;
    }
  }

  let listScope;
  function choose(tier, force = false) {
    if (state.drawing || (state.tier === tier && !force)) return;
    sound('click');
    state.tier = tier;
    caption.textContent = tier.caption;
    listScope?.abort();
    listScope = new AbortController();
    const drawSignal = AbortSignal.any([signal, listScope.signal]);
    clear(tierInfo).append(
      h('img.d-tier-face', { src: DA + tier.button.up.file, alt: '' }),
      h('div', null, h('b.d-tier-name', null, `${tier.label}抽獎`), h('span.d-tier-cost', null, `每次消耗抽獎券 ×${tier.cost}`),
        h('span.d-tier-count', null, `獎品 ${tier.prizes.length} 種`)));
    clear(prizes);
    let genre = null;
    for (const row of tier.prizes) {
      if (row.genre !== genre) {
        genre = row.genre;
        prizes.append(h('span.d-genre', { style: { '--genre': tier.colors[row.genre] } }));
      }
      prizes.append(h('span.d-prize', { style: { '--genre': tier.colors[row.genre] }, title: row.name },
        nativeBox(face(row, drawSignal, { preview: true }), 168, 240, layout() === 'short' ? 0.3 : 0.42)));
    }
    if (!state.requested.has(tier.key)) {
      state.requested.add(tier.key);
      const ids = tier.prizes.filter(row => row.kind === 4).map(row => row.id);
      void loadCharacterNextGrowthCatalog(ids, signal).then(definitions => {
        for (const [id, definition] of definitions) state.nextCards.set(id, definition);
        for (const paint of faces) paint();
      }).catch(() => {});
    }
    paintControls();
  }

  // ---- Draw --------------------------------------------------------------------------------------------------------
  async function draw() {
    if (!canDraw()) return;
    const tier = state.tier;
    const count = ticketCount();
    if (count !== null && count < tier.cost) {
      await alertDialog('警告', '抽獎卷不足');
      return;
    }
    sound('click');
    state.drawing = true;
    paintControls();
    caption.textContent = '';
    let receipt;
    let rejection;
    try {
      receipt = await session.drawLobbyDarkroom(TIER_ID[tier.key], { signal });
    } catch (error) {
      rejection = error;
    }
    if (signal.aborted) return;
    if (receipt?.tier === TIER_ID[tier.key]) {
      caption.textContent = '您的命運會是···';
      root.dataset.reveal = 'true';
      try {
        await playDraw(tier, receipt);
      } catch {
        stageInner.querySelector('.d-draw-layer')?.remove();
      }
      root.dataset.reveal = 'false';
      const award = tier.prizes.find(row => row.kind === receipt.award.kind && row.id === receipt.award.id);
      caption.textContent = award ? awardCaption({ ...award, amount: receipt.award.count }) : '獎品已入庫。';
    } else if (rejection?.kind === 'lobby-darkroom-rejected' && rejection.code === 70) {
      caption.textContent = tier.caption;
      await alertDialog('警告', '抽獎卷不足');
    } else if (receipt || rejection?.kind === 'lobby-darkroom-uncertain') {
      state.uncertain = true;
      caption.textContent = '無法確認抽獎結果。';
    } else {
      caption.textContent = manifest.welcome;
    }
    await wait(reduced() ? 0 : 200, signal);
    state.drawing = false;
    state.tickets = session.readAvatarItems?.() ?? state.tickets;
    paintControls();
  }

  async function playDraw(tier, receipt) {
    const articles = [receipt.award, ...receipt.decoys].map(article => {
      const original = tier.prizes.find(row => row.kind === article.kind && row.id === article.id);
      return original && { ...original, amount: article.count };
    });
    const layerNode = h('div.d-draw-layer');
    stageInner.append(layerNode);
    const cards = articles.map(article => {
      const holder = h('div.d-draw-card', { style: { transform: position(CARD_X, -240) } });
      if (article) holder.append(face(article, signal));
      layerNode.append(holder);
      return holder;
    });
    await Promise.race([Promise.allSettled([...layerNode.querySelectorAll('img')].map(img => img.decode())), wait(3000, signal)]);
    const delays = DELAYS[Math.floor(Math.random() * DELAYS.length)];
    const frames = orbitFrames();
    await Promise.all(cards.map(async (card, index) => {
      card.style.zIndex = String(10 + Math.floor(Math.random() * 10));
      await animate(card, frames, { duration: ORBIT, delay: delays[index] }, signal);
      card.style.transform = position(CARD_X, CARD_TOP);
    }));
    const [winner, ...others] = cards;
    await wait(reduced() ? 0 : CARD_TRAVEL, signal);
    const winnerAt = position(CARD_X, 250 - 24);
    const dismiss = others.map(async other => {
      await animate(other, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 / 1.7, easing: SINE_IN }, signal);
      other.hidden = true;
    });
    await animate(winner, [{ transform: position(CARD_X, CARD_TOP) }, { transform: winnerAt }], { duration: CARD_TRAVEL, easing: SINE_IN }, signal);
    winner.style.transform = winnerAt;
    const noGlow = 'drop-shadow(0 0 0 transparent)';
    const glow = 'drop-shadow(0 0 15px white) drop-shadow(0 0 10px white)';
    const ease = 'cubic-bezier(.455, .03, .515, .955)';
    await animate(winner, [{ filter: noGlow }, { filter: glow }], { duration: 1000, easing: ease }, signal);
    winner.style.filter = glow;
    if (articles[0]) caption.textContent = awardCaption(articles[0]);
    await animate(winner, [{ filter: glow }, { filter: noGlow }], { duration: 1000, easing: ease }, signal);
    winner.style.filter = '';
    await wait(reduced() ? 0 : 550 / 1.7, signal);
    await animate(winner, [{ opacity: 1 }, { opacity: 0 }], { duration: CARD_TRAVEL, easing: SINE_IN }, signal);
    await Promise.all(dismiss);
    layerNode.remove();
  }

  session.subscribeAvatarItems?.(snapshot => { state.tickets = snapshot; if (!state.drawing) paintControls(); }, { signal });
  if (session.getLobbyDarkroomDrawState?.() === 'uncertain') {
    state.uncertain = true;
    caption.textContent = '無法確認抽獎結果。';
  }
  onLayout(() => { if (state.tier) choose(state.tier, true); }, signal);
  clear(tierInfo).append(h('p.s-hint', null, '點選銅、銀、金的抽獎台，查看獎品。'));
  paintControls();
}
