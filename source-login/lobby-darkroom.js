import { renderCharacterCard } from './character-card.js';
import { loadItemInventoryData } from './item-inventory-data.js';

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
  node.src = layer.url ?? new URL(layer.file, base);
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
}

function prizeCard(tier, row, inventory, signal, manifest) {
  const holder = document.createElement('div');
  holder.className = 'lobby-darkroom-prize-cell';
  holder.dataset.articleKind = String(row.kind);
  holder.dataset.articleId = String(row.id);
  const card = add(holder, 'div', 'lobby-darkroom-prize');
  if (row.kind === 4) {
    const canvas = add(card, 'canvas', 'lobby-darkroom-prize-front');
    canvas.hidden = true;
    if (row.visible) canvas.style.filter = 'sepia(1)';
    void renderCharacterCard(canvas, row.character, { signal }).then(painted => {
      if (painted && !signal.aborted) canvas.hidden = false;
    });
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
  if (row.amount > 1) {
    const quantity = add(card, 'span', 'lobby-darkroom-prize-quantity');
    quantity.append('x');
    add(quantity, 'strong').textContent = String(row.amount);
  }
  holder.style.setProperty('--lobby-darkroom-genre', tier.colors[row.genre]);
  holder.classList.toggle('lobby-darkroom-genre-start', row.start);
  holder.classList.toggle('lobby-darkroom-genre-end', row.end);
  return holder;
}

function mountPreview(view, manifest, inventory, signal, showCaption) {
  const preview = add(view, 'div', 'lobby-darkroom-preview', 'preview');
  preview.setAttribute('aria-hidden', 'true');
  image(preview, manifest.probability).classList.add('lobby-darkroom-probability');
  const aperture = add(preview, 'div', 'lobby-darkroom-preview-aperture');
  const strip = add(aperture, 'div', 'lobby-darkroom-preview-strip');
  const cards = new Map();
  let frame;
  let active;

  function show(tier) {
    if (tier === active || signal.aborted) return;
    active = tier;
    cancelAnimationFrame(frame);
    view.dataset.preview = tier?.key ?? '';
    showCaption(tier?.caption ?? manifest.welcome);
    if (!tier) return;
    const start = performance.now();
    let displayed = -1;
    function draw(now) {
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const step = reduced ? 0 : Math.max(0, Math.floor((now - start) / scrollStep));
      const first = Math.floor(step / stepsPerCard) % tier.prizes.length;
      if (first !== displayed) {
        const entries = Array.from({ length: visibleCards }, (_, index) => {
          const row = tier.prizes[(first + index) % tier.prizes.length];
          if (!cards.has(row)) cards.set(row, prizeCard(tier, row, inventory, signal, manifest));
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

export function mountLobbyDarkroom(host, { session, signal, onBack } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  const view = add(host, 'section');
  view.id = 'lobby-darkroom';
  view.dataset.state = 'loading';
  view.dataset.drawEnabled = 'false';
  view.setAttribute('aria-labelledby', 'lobby-darkroom-title');
  const artLayer = add(view, 'div', 'lobby-darkroom-static');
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
  const back = artworkButton(view, 'back', '返回大廳', { hit: [712, 0, 48, 32], up: backArt,
    over: { ...backArt, url: new URL('./option-art/back-over.png', import.meta.url).href } });
  let leaving = false;

  function listen(node, name, handler) { node.addEventListener(name, handler, { signal: lifetime }); }
  listen(back, 'click', () => {
    if (leaving || lifetime.aborted) return;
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

  function updateTickets(snapshot) {
    const status = snapshot?.status ?? 'unknown';
    stock.dataset.state = status;
    stock.value = status === 'ready' ? String(snapshot.rows.filter(item => item.itemId === 9).length) : '';
  }
  if (!lifetime.aborted) {
    updateTickets(session?.readAvatarItems?.());
    session?.subscribeAvatarItems?.(updateTickets, { signal: lifetime });
  }

  async function initialize() {
    if (lifetime.aborted) return false;
    try {
      const request = fetch(new URL('index.json', art), {
        redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
      }).then(response => {
        if (!response.ok) throw new Error('Darkroom artwork unavailable.');
        return response.json();
      });
      const [manifest, inventory] = await Promise.all([request, loadItemInventoryData(lifetime)]);
      if (lifetime.aborted) return false;
      const background = image(artLayer, manifest.background);
      caption.textContent = manifest.welcome;
      const show = mountPreview(view, manifest, inventory, lifetime, text => { caption.textContent = text; });
      let pointer;
      let focused;
      for (const tier of manifest.tiers) {
        const button = artworkButton(view, tier.key, `${tier.label}預覽`, tier.button);
        button.dataset.ticketCost = String(tier.cost);
        listen(button, 'pointerenter', () => { pointer = tier; show(tier); });
        listen(button, 'pointerleave', () => { pointer = undefined; show(focused); });
        listen(button, 'focus', () => {
          if (button.matches(':focus-visible')) { focused = tier; show(tier); }
        });
        listen(button, 'blur', () => { focused = undefined; show(pointer); });
        listen(button, 'click', () => { show(tier); });
        listen(button, 'keydown', event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          focused = pointer = undefined;
          show();
        });
      }
      await background.decode();
      if (lifetime.aborted) return false;
      titles.classList.add('lobby-darkroom-title-visible');
      const fade = matchMedia('(prefers-reduced-motion: reduce)').matches ? undefined
        : titles.animate([{ opacity: 0 }, { opacity: 1 }], { duration: titleTime, easing: titleEasing });
      const cancel = () => fade?.cancel();
      lifetime.addEventListener('abort', cancel, { once: true });
      await fade?.finished.catch(() => {});
      lifetime.removeEventListener('abort', cancel);
      if (lifetime.aborted) return false;
      view.dataset.state = 'ready';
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
