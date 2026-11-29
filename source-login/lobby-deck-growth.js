import { playBackClick, playQuestBattleEffect } from './bgm.js';

const art = new URL('./lobby-deck-growth-art/', import.meta.url);
const targetPositions = [[246], [142, 350], [38, 246, 454], [142, 246, 350, 454], [38, 142, 246, 350, 454]];

function element(parent, tag, name, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (name) node.id = `lobby-deck-growth-${name}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function draw(parent, layer, offsetX = 0, offsetY = 0) {
  const image = element(parent, 'img', null, 'lobby-deck-art');
  image.src = new URL(layer.file, art).href;
  image.alt = '';
  image.draggable = false;
  place(image, layer.x - offsetX, layer.y - offsetY, layer.width, layer.height);
  return image;
}

export async function loadDeckGrowthArt(signal) {
  const response = await fetch(new URL('index.json', art), {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Deck growth artwork unavailable');
  return response.json();
}

export function createDeckGrowthButton(parent, name, label, artwork) {
  const { up, over, down, hit } = artwork;
  const [x, y, width, height] = hit ?? [up.x, up.y, up.width, up.height];
  const button = element(parent, 'button', name, 'lobby-deck-art-button lobby-deck-growth-button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, x, y, width, height);
  draw(button, up, x, y).dataset.skin = 'up';
  if (over) draw(button, over, x, y).dataset.skin = 'over';
  if (down) draw(button, down, x, y).dataset.skin = 'down';
  return button;
}

function materialLabels(parent, requirement, owned, index) {
  const required = element(parent, 'span', null, 'lobby-deck-growth-required');
  required.textContent = String(requirement.count);
  required.dataset.enough = String(owned >= requirement.count);
  place(required, 413 - 100 * index, 349, 100, 100);
  const count = element(parent, 'span', null, 'lobby-deck-growth-owned');
  count.textContent = `所持數x${owned}`;
  place(count, 412 - 100 * index, 512, 100, 100);
}

export function mountLobbyDeckGrowth(view, {
  source, session, manifest, signal: route, loadCards, paintCard,
  fallbackFocus, onVerified, onRejected, onClose, onBackLock,
}) {
  const scope = new AbortController();
  const { signal } = scope;
  const win = view.ownerDocument.defaultView;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { layers, arrows, buttons, effects } = manifest;
  const growth = element(view, 'section');
  growth.id = 'lobby-deck-growth';
  growth.setAttribute('aria-label', '卡片成長');
  draw(growth, layers.background);
  const targets = element(growth, 'div', 'targets', 'lobby-deck-growth-plane');
  const cardDetails = element(growth, 'div', 'details', 'lobby-deck-growth-plane');
  const actions = element(growth, 'div', 'actions', 'lobby-deck-growth-plane');
  const status = element(growth, 'p', 'status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  let result;
  let unlock;
  let quantity;
  let detailReady = false;
  let selected;
  let retry = false;
  let definitions;
  let animationFrame;
  let detailVersion = 0;
  const controls = new Map();
  const recipes = source.card.growth.upgrades;
  const catalogIds = [source.cardId, ...new Set(recipes.flatMap(recipe => [recipe.cardId, ...recipe.requirements.map(row => row.cardId)]))];

  function setState(state, text = '') {
    growth.dataset.state = state;
    status.textContent = text;
    status.hidden = !text;
    onBackLock(state === 'pending' || state === 'result' || state === 'closing');
  }

  function dispose() {
    scope.abort();
    if (animationFrame !== undefined) win.cancelAnimationFrame(animationFrame);
    route.removeEventListener('abort', dispose);
    result?.remove();
    growth.remove();
  }
  route.addEventListener('abort', dispose, { once: true });

  function animate(node, from, to, ms) {
    if (reducedMotion || signal.aborted || typeof node.animate !== 'function') return Promise.resolve();
    const animation = node.animate([{ opacity: from }, { opacity: to }], {
      duration: ms, easing: 'cubic-bezier(.39,.575,.565,1)', fill: 'forwards',
    });
    return animation.finished.catch(() => {});
  }

  function card(parent, cardId, x, y, scale, { button, focus, chains } = {}) {
    const node = button ?? element(parent, 'div', null, 'lobby-deck-growth-card');
    const target = button && buttons.target;
    const [left, top, width, height] = target?.hit ?? [0, 0, 168, 240];
    place(node, x + left * scale, y + top * scale, width * scale, height * scale);
    const fullFace = element(node, 'span', null, 'lobby-deck-growth-card-content');
    fullFace.style.left = `${-left * scale}px`;
    fullFace.style.top = `${-top * scale}px`;
    fullFace.style.scale = String(scale);
    if (target) {
      draw(fullFace, target.up).dataset.skin = 'up';
      if (target.over) draw(fullFace, target.over).dataset.skin = 'over';
    }
    if (focus && layers.targetFocus) draw(fullFace, layers.targetFocus).classList.add('lobby-deck-growth-target-focus');
    const face = element(fullFace, 'span', null, 'lobby-deck-growth-face');
    paintCard(face, { cardId, card: definitions?.get(cardId) ?? (cardId === source.cardId ? source.card : undefined) });
    const chain = effects?.chain?.lockedByCount?.[chains] ?? (chains === 1 ? effects?.chain?.locked : null);
    if (chain) return draw(fullFace, chain);
    return null;
  }

  function binderCount(cardId) {
    return session.initialData?.deckCollection?.binder?.filter(row => row.cardId === cardId).length ?? 0;
  }

  function syncUnlock() {
    if (!unlock || !selected) return;
    const eligible = selected.standardLevelUp && selected.requirements.length > 0
      && selected.requirements.every(row => binderCount(row.cardId) >= row.count);
    const state = growth.dataset.state;
    quantity.hidden = !eligible || !detailReady;
    unlock.hidden = quantity.hidden || state === 'result' || state === 'uncertain';
    unlock.disabled = state !== 'browse' || session.getLobbyDeckGrowthState?.() !== 'idle';
  }

  function choose(recipe) {
    if (growth.dataset.state !== 'browse' || selected === recipe) return;
    playBackClick();
    selected = recipe;
    detailReady = false;
    const version = ++detailVersion;
    for (const [id, button] of controls) button.setAttribute('aria-pressed', String(id === recipe.cardId));
    cardDetails.replaceChildren();
    cardDetails.hidden = false;
    actions.replaceChildren();
    unlock = quantity = null;
    if (!recipe.requirements.length) return;
    draw(cardDetails, layers.detail);
    draw(cardDetails, layers.numbers);
    card(cardDetails, recipe.cardId, 580, 304, 1);
    recipe.requirements.forEach((requirement, index) => {
      const material = element(cardDetails, 'div');
      material.dataset.growthMaterialId = String(requirement.cardId);
      material.dataset.requiredCount = String(requirement.count);
      const owned = binderCount(requirement.cardId);
      material.dataset.ownedCount = String(owned);
      card(material, requirement.cardId, 422 - 100 * index, 407, .5);
      materialLabels(material, requirement, owned, index);
    });
    unlock = createDeckGrowthButton(actions, 'unlock', '釋放', buttons.upgrade);
    quantity = element(actions, 'span', 'quantity', 'lobby-deck-growth-required');
    quantity.textContent = '1';
    place(quantity, 568, 560, 100, 100);
    syncUnlock();
    unlock.addEventListener('click', upgrade, { signal });
    void animate(cardDetails, 0, 1, 1000 / 1.7).then(() => {
      if (signal.aborted || version !== detailVersion) return;
      detailReady = true;
      syncUnlock();
    });
  }

  function animateChain(image, chain) {
    if (!image || !chain?.open?.length) {
      result.dataset.animation = 'settled';
      return;
    }
    if (reducedMotion) {
      image.hidden = true;
      result.dataset.animation = 'settled';
      return;
    }
    result.dataset.animation = 'chain';
    const timePerFrame = 1000 / chain.framesPerSecond;
    let start;
    let index = -1;
    function tick(now) {
      if (signal.aborted || result.hidden) return;
      start ??= now;
      const frame = Math.floor((now - start) / timePerFrame);
      if (frame >= chain.open.length) {
        image.hidden = true;
        result.dataset.animation = 'settled';
        return;
      }
      if (frame !== index) {
        index = frame;
        const layer = chain.open[frame];
        image.hidden = !layer;
        if (layer) {
          image.src = new URL(layer.file, art).href;
          place(image, layer.x, layer.y, layer.width, layer.height);
        }
      }
      animationFrame = win.requestAnimationFrame(tick);
    }
    animationFrame = win.requestAnimationFrame(tick);
  }

  function showResult(receipt) {
    setState('result');
    growth.inert = true;
    syncUnlock();
    result = element(view, 'section', 'result');
    result.dataset.cardId = String(receipt.targetCardId);
    result.dataset.inventoryId = String(receipt.inventoryId);
    result.dataset.animation = 'opening';
    result.setAttribute('role', 'dialog');
    result.setAttribute('aria-modal', 'true');
    result.setAttribute('aria-label', '成長結果');
    draw(result, layers.result);
    const chain = card(result, receipt.targetCardId, 204, 347, 1, { chains: selected.requirements.length });
    const ok = createDeckGrowthButton(result, 'ok', 'OK', buttons.ok);
    ok.addEventListener('click', () => finish(true), { signal });
    ok.focus({ preventScroll: true });
    void animate(result, 0, 1, 500 / 1.7).then(() => {
      if (!signal.aborted && growth.dataset.state === 'result') animateChain(chain, effects?.chain);
    });
  }

  async function upgrade() {
    if (retry || growth.dataset.state !== 'browse' || unlock.hidden || unlock.disabled) return;
    setState('pending');
    syncUnlock();
    cardDetails.hidden = true;
    const focus = unlock;
    try {
      const receipt = await session.levelUpLobbyDeckCard({ sourceCardId: source.cardId, targetCardId: selected.cardId }, { signal });
      if (signal.aborted) return;
      onVerified(definitions);
      playQuestBattleEffect('deck-growth', route);
      showResult(receipt);
    } catch (error) {
      if (signal.aborted) return;
      if (error.kind === 'deck-growth-rejected') {
        setState('browse');
        syncUnlock();
        retry = true;
        try {
          if (onRejected) await onRejected(focus, signal);
          else setState('browse', '合成失敗');
        } finally {
          retry = false;
        }
      } else if (error.kind === 'deck-growth-unavailable' || error.kind === 'busy') {
        setState('browse');
        syncUnlock();
      } else {
        setState('uncertain', '卡片成長尚未確認。請重新登入查看。');
        syncUnlock();
      }
    }
  }

  function finish(confirmed = false) {
    if (signal.aborted || ['pending', 'closing'].includes(growth.dataset.state)
      || (growth.dataset.state === 'result' && !confirmed)) return;
    if (confirmed) playBackClick();
    if (result) result.hidden = true;
    setState('closing');
    growth.inert = true;
    void animate(growth, 1, 0, 200 / 1.7).then(() => {
      if (signal.aborted) return;
      dispose();
      onClose();
    });
  }

  setState('loading');
  const entering = animate(growth, 0, 1, 500 / 1.7);
  card(growth, source.cardId, 580, 38, 1);
  void Promise.all([entering, loadCards([...new Set(catalogIds)], signal)]).then(([, cards]) => {
    if (signal.aborted || growth.dataset.state !== 'loading') return;
    definitions = cards;
    const positions = targetPositions[recipes.length - 1];
    if (!positions) throw new Error('Invalid growth tree');
    if (arrows[recipes.length]) draw(targets, arrows[recipes.length]);
    recipes.forEach((recipe, index) => {
      const x = positions[index];
      const button = element(targets, 'button', null, 'lobby-deck-growth-target');
      button.type = 'button';
      button.dataset.growthTargetId = String(recipe.cardId);
      const definition = definitions.get(recipe.cardId);
      button.setAttribute('aria-label', definition ? `${definition.name} Lv${definition.level}` : `卡片 #${recipe.cardId}`);
      button.setAttribute('aria-pressed', 'false');
      controls.set(recipe.cardId, button);
      card(targets, recipe.cardId, x, 160, .5, { button, focus: true, chains: recipe.requirements.length });
      button.addEventListener('click', () => choose(recipe), { signal });
    });
    setState(session.getLobbyDeckGrowthState?.() === 'uncertain' ? 'uncertain' : 'browse');
    const focused = view.ownerDocument.activeElement;
    if (focused === fallbackFocus || !view.contains(focused)) controls.values().next().value?.focus({ preventScroll: true });
    void animate(targets, 0, 1, 200 / 1.7);
  }).catch(() => {
    if (!signal.aborted && growth.dataset.state === 'loading') setState('unavailable', '無法讀取卡片成長資料。');
  });

  return { close: finish };
}
