import { mountAvatarLayer } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { renderCharacterCard } from './character-card.js';
import { loadCharacterNextGrowthCatalog, readCharacterNextGrowth } from './character-card-next.js';
import { loadItemInventoryData } from './item-inventory-data.js';
import { bindLobbyFriendIndicator } from './lobby.js';
import { mountLobbyApTooltip } from './lobby-ap-tooltip.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyItem } from './lobby-item.js';
import { mountLobbyRecord } from './lobby-record.js';
import { focusForKeyboard } from './input-focus.js';
import { artUrl } from './hd-art.js';

const art = new URL('./lobby-darkroom-art/', import.meta.url);
const resultArt = new URL('./quest-result-art/', import.meta.url);
const blueFrame = new URL('treasure-gem-frame.png', resultArt);
const titleTime = 800 / 1.7;
const titleEasing = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';
const cardWidth = 127;
const stripWidth = 520;
const stepSize = 10;
const stepsPerCard = Math.ceil(cardWidth / stepSize);
const scrollStep = 2000 / 40.8;
const visibleCards = Math.ceil(stripWidth / cardWidth) + 1;
const sineIn = 'cubic-bezier(.47, 0, .745, .715)';
const cardTravel = 500 / 1.7;
const cardX = 338;
const cardTop = 125;
const cardBottom = 380;
const orbitWidth = Math.trunc((cardBottom - cardTop) * .552);
const arcDurations = [200, 200, 300, 300, 400, 400, 500, 500];
const orbitDuration = cardTravel + arcDurations.reduce((sum, duration) => sum + duration, 0);
const delaySets = [[0, 200, 400], [0, 400, 200], [200, 0, 400], [200, 400, 0], [400, 0, 200], [400, 200, 0]];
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
    const mask = add(button, 'span', 'lobby-darkroom-button-glow');
    const { file, x: glowX, y: glowY, width: glowW, height: glowH } = states.glow;
    place(mask, glowX - x, glowY - y, glowW, glowH);
    mask.style.backgroundImage = `url("${new URL(file, art)}")`;
  }
  return button;
}

function sidebarButton(avatar, key, label, y = 0) {
  const entry = avatar.querySelector(`[data-symbol="${key}"]`);
  entry.replaceChildren();
  const layer = { x: 0, y, width: 48, height: 32 };
  return artworkButton(entry, `${key}-open`, label, {
    hit: [0, y, 48, 32],
    up: { ...layer, url: new URL(`./lobby-art/hover/${key}-up.png`, import.meta.url).href },
    over: { ...layer, url: new URL(`./lobby-art/hover/${key}-over.png`, import.meta.url).href },
  });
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

function prizeCard(tier, row, inventory, signal, manifest, preview) {
  const holder = document.createElement('div');
  holder.className = 'lobby-darkroom-prize-cell';
  holder.dataset.articleKind = String(row.kind);
  holder.dataset.articleId = String(row.id);
  const card = add(holder, 'div', 'lobby-darkroom-prize');
  void prizeFace(card, row, inventory, signal, manifest, preview);
  holder.style.setProperty('--lobby-darkroom-genre', tier.colors[row.genre]);
  holder.classList.toggle('lobby-darkroom-genre-start', row.start);
  holder.classList.toggle('lobby-darkroom-genre-end', row.end);
  return holder;
}

function mountPreview(view, manifest, inventory, session, signal, showCaption) {
  const preview = add(view, 'div', 'lobby-darkroom-preview', 'preview');
  preview.setAttribute('aria-hidden', 'true');
  image(preview, manifest.probability).classList.add('lobby-darkroom-probability');
  const aperture = add(preview, 'div', 'lobby-darkroom-preview-aperture');
  const strip = add(aperture, 'div', 'lobby-darkroom-preview-strip');
  const cards = new Map();
  const nextCards = new Map();
  const requestedTiers = new Set();
  const previewGrowth = {
    faces: new Map(),
    read: id => readCharacterNextGrowth(session?.initialData, nextCards.get(id)),
  };
  let nextCollection = session?.initialData?.deckCollection;
  let nextDecks = session?.initialData?.deckChoices;
  let frame;
  let active;

  function repaintCharacterFaces() {
    for (const paint of previewGrowth.faces.values()) void paint();
  }

  session?.subscribeAvatar?.(() => {
    const { deckCollection, deckChoices } = session.initialData ?? {};
    if (deckCollection === nextCollection && deckChoices === nextDecks) return;
    nextCollection = deckCollection;
    nextDecks = deckChoices;
    repaintCharacterFaces();
  }, { signal });

  function show(tier) {
    if (tier === active || signal.aborted) return;
    active = tier;
    cancelAnimationFrame(frame);
    view.dataset.preview = tier?.key ?? '';
    showCaption(tier?.caption ?? manifest.welcome);
    if (!tier) return;
    if (!requestedTiers.has(tier)) {
      requestedTiers.add(tier);
      const ids = tier.prizes.filter(row => row.kind === 4).map(row => row.id);
      void loadCharacterNextGrowthCatalog(ids, signal).then(definitions => {
        if (signal.aborted) return;
        for (const [id, definition] of definitions) nextCards.set(id, definition);
        repaintCharacterFaces();
      }).catch(() => {});
    }
    const start = performance.now();
    let displayed = -1;
    function draw(now) {
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const step = reduced ? 0 : Math.max(0, Math.floor((now - start) / scrollStep));
      const first = Math.floor(step / stepsPerCard) % tier.prizes.length;
      if (first !== displayed) {
        const entries = Array.from({ length: visibleCards }, (_, index) => {
          const row = tier.prizes[(first + index) % tier.prizes.length];
          if (!cards.has(row)) cards.set(row, prizeCard(tier, row, inventory, signal, manifest, previewGrowth));
          return cards.get(row);
        });
        strip.replaceChildren(...entries);
        displayed = first;
      }
      strip.style.transform = `translateX(${-stepSize * (step % stepsPerCard)}px)`;
      if (!reduced) frame = requestAnimationFrame(draw);
    }
    draw(start);
  }

  signal.addEventListener('abort', () => cancelAnimationFrame(frame), { once: true });
  return show;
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
  const frames = [{ transform: cardPosition(cardX, -200), offset: 0, easing: sineIn },
    { transform: cardPosition(cardX, cardTop), offset: cardTravel / orbitDuration }];
  let elapsed = cardTravel;
  for (const [index, duration] of arcDurations.entries()) {
    const downward = index % 2 === 0;
    const fromY = downward ? cardTop : cardBottom;
    const toY = downward ? cardBottom : cardTop;
    const side = downward ? -1 : 1;
    for (let point = 1; point <= 16; point++) {
      const t = point / 16;
      const x = cardX + 3 * orbitWidth * side * t * (1 - t);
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

async function playDraw(view, tier, receipt, inventory, manifest, caption, signal) {
  const articles = [receipt.award, ...receipt.decoys].map(article => {
    const original = tier.prizes.find(row => row.kind === article.kind && row.id === article.id);
    return original && { ...original, amount: article.count };
  });
  const panel = add(view, 'div', 'lobby-darkroom-draw', 'draw');
  panel.dataset.state = 'loading';
  const painted = [];
  const cards = articles.map((article, index) => {
    const proof = index === 0 ? receipt.award : receipt.decoys[index - 1];
    const card = add(panel, 'div', 'lobby-darkroom-draw-card');
    card.dataset.articleKind = String(proof.kind);
    card.dataset.articleId = String(proof.id);
    card.dataset.count = String(proof.count);
    card.dataset.outcome = index === 0 ? 'award' : 'alternative';
    card.style.transform = cardPosition(cardX, -200);
    if (article) painted.push(prizeFace(card, article, inventory, signal, manifest));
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
    card.style.transform = cardPosition(cardX, cardTop);
  }));
  if (signal.aborted) return;
  const [winner, ...others] = cards;
  await wait(reduced ? 0 : cardTravel, signal);
  if (signal.aborted) return;
  const winnerPosition = cardPosition(cardX, 250);
  panel.dataset.state = 'winner';
  const dismiss = others.map(async other => {
    await animate(other, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 / 1.7, easing: sineIn }, signal);
    other.hidden = true;
  });
  await animate(winner, [{ transform: cardPosition(cardX, cardTop) }, { transform: winnerPosition }],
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
  caption.textContent = articles[0] ? awardCaption(articles[0]) : '獎品已入庫。';
  view.dataset.drawState = 'awarded';
  await animate(winner, [{ filter: glow }, { filter: noGlow }], { duration: 1000, easing: ease }, signal);
  winner.style.filter = '';
  await wait(reduced ? 0 : 550 / 1.7, signal);
  await animate(winner, [{ opacity: 1 }, { opacity: 0 }], { duration: cardTravel, easing: sineIn }, signal);
  await Promise.all(dismiss);
  panel.remove();
}

export function mountLobbyDarkroom(host, { session, signal, onBack, onRejected, onFriendSearchInvalid,
  onFriendConfirm, onFriendError } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  const view = add(host, 'section');
  view.id = 'lobby-darkroom';
  view.dataset.state = 'loading';
  view.dataset.drawEnabled = 'false';
  view.dataset.drawState = 'idle';
  view.setAttribute('aria-labelledby', 'lobby-darkroom-title');
  const artLayer = add(view, 'div', 'lobby-darkroom-static');
  const avatar = add(view, 'div', 'avatar-layer');
  const titles = add(view, 'div', 'lobby-darkroom-titles');
  const title = add(titles, 'h1', null, 'title');
  title.textContent = 'RareCardLot';
  title.tabIndex = -1;
  const subtitle = add(titles, 'p', null, 'subtitle');
  subtitle.textContent = '稀有卡抽獎';
  const caption = add(view, 'p', null, 'caption');
  const stock = add(view, 'output', null, 'ticket-count');
  stock.setAttribute('aria-label', '抽獎券');
  const backArt = { x: 712, y: 0, width: 48, height: 32, url: new URL('./option-art/back.png', import.meta.url).href };
  const back = artworkButton(view.ownerDocument.createDocumentFragment(), 'back', '返回大廳', { hit: [712, 0, 48, 32], up: backArt,
    over: { ...backArt, url: new URL('./option-art/back-over.png', import.meta.url).href } });
  let leaving = false;
  let tickets;
  let drawing = false;
  let uncertain = false;
  let checkAchievementsAfterDraw = false;
  let drawers = [];
  const tierButtons = [];

  const drawerOpen = () => drawers.some(drawer => drawer.isOpen());
  const canUseStage = () => !leaving && !view.inert && view.dataset.state === 'ready' && !drawerOpen() &&
    !view.ownerDocument.querySelector('dialog[open]');
  function checkFriendAchievements() {
    // Closing the original Friend window checks achievements. Their grants must follow any pending draw.
    checkAchievementsAfterDraw = drawing;
    if (!drawing) session.checkLobbyAchievements?.({ signal: AbortSignal.any([lifetime]) });
  }

  function listen(node, name, handler) { node.addEventListener(name, handler, { signal: lifetime }); }
  listen(back, 'click', () => {
    if (leaving || back.hidden || lifetime.aborted || drawerOpen()) return;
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
    if (state === 'uncertain' && view.dataset.drawState === 'idle') {
      view.dataset.drawState = 'uncertain';
      caption.textContent = '無法確認抽獎結果。';
    }
    const enabled = view.dataset.state === 'ready' && tickets?.status === 'ready' && !drawing && !uncertain
      && state === 'idle' && typeof session?.drawLobbyDarkroom === 'function';
    view.dataset.drawEnabled = String(enabled);
    for (const { tier, button } of tierButtons) {
      const action = enabled && drawTiers.has(tier.key) ? '抽獎' : '預覽';
      button.setAttribute('aria-label', `${tier.label}${action}`);
    }
    return enabled;
  }
  function paintTickets() {
    const status = tickets?.status ?? 'unknown';
    stock.dataset.state = status;
    stock.value = status === 'ready' ? String(tickets.rows.filter(item => item.itemId === 9).length) : '';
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
      const avatarArrival = mountAvatarLayer(avatar, { session, signal: lifetime, idPrefix: 'lobby-darkroom', navigation: [back] });
      const gauge = add(avatar, 'button', null, 'ap-gauge');
      gauge.type = 'button';
      const tooltip = add(avatar, 'span', null, 'ap-tooltip');
      tooltip.setAttribute('role', 'tooltip');
      tooltip.dataset.visible = 'false';
      gauge.setAttribute('aria-describedby', tooltip.id);
      const hideApTooltip = mountLobbyApTooltip(view, { session, signal: lifetime, gauge, tooltip, canShow: canUseStage });
      const recordTrigger = sidebarButton(avatar, 'record', '成就');
      // The shared Friend slot starts at y523. The normal and alert buttons share a hit area at y528.
      const friendTrigger = sidebarButton(avatar, 'friend', '好友', 5);
      friendTrigger.classList.add('source-friend-open');
      const itemTrigger = sidebarButton(avatar, 'item', '道具');
      const drawerOptions = { session, signal: lifetime, canOpen: canUseStage, onOpen: hideApTooltip };
      drawers = [
        mountLobbyRecord(view, { ...drawerOptions, trigger: recordTrigger }),
        mountLobbyFriend(view, {
          ...drawerOptions, trigger: friendTrigger, onClosing: checkFriendAchievements,
          onSearchInvalid: focus => onFriendSearchInvalid?.(focus, lifetime),
          onConfirm: onFriendConfirm,
          onError: onFriendError,
        }),
        mountLobbyItem(view, {
          ...drawerOptions, trigger: itemTrigger,
          onRowClick: playBackClick,
          onUse: (row, options) => session.useLobbyAvatarItem(row.inventoryId, options),
        }),
      ];
      bindLobbyFriendIndicator(friendTrigger, { session, signal: lifetime });
      const request = fetch(new URL('index.json', art), {
        redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
      }).then(response => {
        if (!response.ok) throw new Error('Darkroom artwork unavailable.');
        return response.json();
      });
      const [manifest, inventory] = await Promise.all([request, loadItemInventoryData(lifetime)]);
      if (lifetime.aborted) return false;
      const background = image(artLayer, manifest.background);
      image(artLayer, { x: 0, y: 0, width: 760, height: 32, url: new URL('./lobby-art/header.png', import.meta.url).href });
      if (view.dataset.drawState === 'idle') caption.textContent = manifest.welcome;
      const show = mountPreview(view, manifest, inventory, session, lifetime, text => { caption.textContent = text; });
      let pointer;
      let focused;
      function preview(tier) { if (!drawing) show(tier); }

      async function draw(tier, button) {
        const tierId = drawTiers.get(tier.key);
        if (leaving || lifetime.aborted || drawerOpen()) return;
        if (tierId === undefined || !syncDrawControls()) {
          preview(tier);
          return;
        }
        const restoreKeyboard = document.activeElement === button && button.matches(':focus-visible');
        drawing = true;
        syncDrawControls();
        view.dataset.drawTier = tier.key;
        view.dataset.drawState = 'awaiting-result';
        view.dataset.drawBusy = 'true';
        back.hidden = true;
        for (const { button } of tierButtons) button.disabled = true;
        pointer = focused = undefined;
        caption.textContent = '';
        let receipt;
        let rejection;
        try {
          receipt = await session.drawLobbyDarkroom(tierId, { signal: lifetime });
        } catch (error) {
          rejection = error;
        }
        if (lifetime.aborted) return;
        if (receipt?.tier === tierId) {
          // LotView stops the preview on draw success, after the buttons have begun hiding.
          show();
          view.dataset.drawState = 'revealing';
          caption.textContent = '您的命運會是···';
          try {
            await playDraw(view, tier, receipt, inventory, manifest, caption, lifetime);
          } catch {
            view.querySelector('#lobby-darkroom-draw')?.remove();
            const award = tier.prizes.find(row => row.kind === receipt.award.kind && row.id === receipt.award.id);
            caption.textContent = award ? awardCaption({ ...award, amount: receipt.award.count }) : '獎品已入庫。';
          }
          if (lifetime.aborted) return;
          view.dataset.drawState = 'complete';
        } else if (rejection?.kind === 'lobby-darkroom-rejected' && rejection.code === 70) {
          view.dataset.drawState = 'rejected';
          // The Alerter's modal blocker takes the pointer, so LotView's roll-out ends the preview;
          // a modal <dialog> sends no pointerleave to the button underneath.
          show();
          hideApTooltip();
          const focused = view.ownerDocument.activeElement;
          const dialog = view.querySelector(':scope > dialog[open]');
          const focus = dialog?.contains(focused) ? focused : (dialog?.querySelector('button[id$="-close"]') ?? button);
          onRejected?.(focus, lifetime);
        } else if (receipt || rejection?.kind === 'lobby-darkroom-uncertain') {
          show();
          uncertain = true;
          view.dataset.drawState = 'uncertain';
          caption.textContent = '無法確認抽獎結果。';
        } else {
          view.dataset.drawState = 'idle';
          caption.textContent = manifest.welcome;
        }
        paintTickets();
        view.dataset.drawBusy = 'false';
        back.hidden = false;
        await wait(matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200, lifetime);
        if (leaving || lifetime.aborted) return;
        for (const { button } of tierButtons) button.disabled = false;
        drawing = false;
        syncDrawControls();
        if (checkAchievementsAfterDraw) checkFriendAchievements();
        if (restoreKeyboard && document.activeElement === document.body) {
          focusForKeyboard(view.dataset.drawState === 'rejected' ? button : title);
        }
      }

      for (const tier of manifest.tiers) {
        const button = artworkButton(view, tier.key, `${tier.label}預覽`, tier.button);
        tierButtons.push({ tier, button });
        button.classList.add('lobby-darkroom-tier');
        button.dataset.ticketCost = String(tier.cost);
        listen(button, 'pointerenter', () => { pointer = tier; preview(tier); });
        listen(button, 'pointerleave', () => { pointer = undefined; preview(focused); });
        listen(button, 'focus', () => {
          if (button.matches(':focus-visible')) { focused = tier; preview(tier); }
        });
        listen(button, 'blur', () => { focused = undefined; preview(pointer); });
        listen(button, 'click', () => { void draw(tier, button); });
        listen(button, 'keydown', event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          focused = pointer = undefined;
          preview();
        });
      }
      await background.decode();
      if (lifetime.aborted) return false;
      titles.classList.add('lobby-darkroom-title-visible');
      const fade = matchMedia('(prefers-reduced-motion: reduce)').matches ? undefined
        : titles.animate([{ opacity: 0 }, { opacity: 1 }], { duration: titleTime, easing: titleEasing });
      const cancel = () => fade?.cancel();
      lifetime.addEventListener('abort', cancel, { once: true });
      await Promise.allSettled([avatarArrival, fade?.finished]);
      lifetime.removeEventListener('abort', cancel);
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
