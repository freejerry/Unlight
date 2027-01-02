import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { UNKNOWN_CHARACTER_CARD } from './character-card.js';
import { focusForKeyboard } from './input-focus.js';
import { currentLanguage, t, translateText } from './i18n.js';

const art = new URL('./lobby-deck-growth-art/', import.meta.url);
const exchangeLimit = 10; // RequirementsView._EXCH_MAX
const treeWidth = 568;
const targetCenters = [[288], [184, 392], [80, 288, 496], [184, 288, 392, 496], [80, 184, 288, 392, 496]];
const materialSlots = 5;

function nameWithLevel(card) {
  const name = translateText(card.name);
  if (card.kind === 0 && card.rarity > 5) return `${name} R${card.level}`;
  if ([0, 8, 12, 13].includes(card.kind)) return `${name} Lv.${card.level}`;
  return name;
}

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

export function createDeckGrowthButton(parent, name, label, artwork, offsetX = 0, offsetY = 0) {
  const { up, over, down, hit } = artwork;
  const [x, y, width, height] = hit ?? [up.x, up.y, up.width, up.height];
  const button = element(parent, 'button', name, 'lobby-deck-art-button lobby-deck-growth-button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, x - offsetX, y - offsetY, width, height);
  draw(button, up, x, y).dataset.skin = 'up';
  if (over) draw(button, over, x, y).dataset.skin = 'over';
  if (down) draw(button, down, x, y).dataset.skin = 'down';
  return button;
}

export function mountLobbyDeckGrowth(view, {
  source, session, manifest, signal: route, loadCards, paintCard, inspectCard,
  fallbackFocus, onVerified, onConfirm, onMessage, onClose, onBackLock,
}) {
  const scope = new AbortController();
  const { signal } = scope;
  const win = view.ownerDocument.defaultView;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { layers, buttons, effects } = manifest;
  const growth = element(view, 'section');
  growth.id = 'lobby-deck-growth';
  growth.setAttribute('aria-labelledby', 'lobby-deck-growth-title');
  const title = element(growth, 'h2', 'title', 'sr-only');
  title.lang = 'en';
  title.textContent = 'LEVEL UP';
  const tree = element(growth, 'div', 'tree');
  const targets = element(tree, 'section', 'targets');
  targets.setAttribute('aria-label', '成長路線');
  const materials = element(tree, 'section', 'materials');
  materials.setAttribute('aria-labelledby', 'lobby-deck-growth-materials-title');
  const materialsHeader = element(materials, 'header', 'materials-header', 'lobby-deck-material-heading');
  element(materialsHeader, 'h3', 'materials-title').textContent = {
    zh: '為釋放所需的卡片',
    en: 'Cards to Discharge',
    ja: '解放に必要なカード',
  }[currentLanguage()];
  const cardDetails = element(materials, 'div', 'details');
  const preview = element(growth, 'aside', 'preview', 'lobby-card-detail');
  preview.setAttribute('aria-label', '目前卡片與成長結果預覽');
  const portraits = element(preview, 'div', 'portraits');
  const sourcePortrait = element(portraits, 'div', 'source');
  const portraitArrow = element(portraits, 'span', 'portrait-arrow', 'lobby-deck-card-transition-arrow');
  portraitArrow.setAttribute('aria-hidden', 'true');
  const portrait = element(portraits, 'div', 'portrait');
  const actions = element(preview, 'div', 'actions');
  materials.hidden = portraitArrow.hidden = portrait.hidden = true;
  const status = element(growth, 'p', 'status');
  status.setAttribute('role', 'status');
  status.hidden = true;
  let result;
  let ok;
  let unlock;
  let increase;
  let decrease;
  let quantity;
  let amount = 1;
  let requestedMaximum = 0;
  let verifiedCount = 0;
  let detailReady = false;
  let selected;
  let retry = false;
  let definitions;
  let animationFrame;
  let detailVersion = 0;
  let detailScope;
  const controls = new Map();
  const recipes = source.card.growth.upgrades;
  const catalogIds = [source.cardId, ...recipes.flatMap(recipe => [recipe.cardId, ...recipe.requirements.map(row => row.cardId)])]
    .filter(id => id > 0);

  function setState(state, text = '') {
    growth.dataset.state = state;
    status.textContent = text;
    status.hidden = !text;
    onBackLock(['confirming', 'pending', 'result', 'closing'].includes(state));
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

  function card(parent, cardId, x, y, scale, { button, focus, chains, showNextGrowth = true } = {}) {
    const node = button ?? element(parent, 'div', null, 'lobby-deck-growth-card');
    const unknown = cardId === 0;
    const target = (button || unknown) && buttons.target;
    if (unknown) {
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', UNKNOWN_CHARACTER_CARD.name);
    }
    const [left, top, width, height] = target?.hit ?? [0, 0, 168, 240];
    place(node, x + left * scale, y + top * scale, width * scale, height * scale);
    const fullFace = element(node, 'span', null, 'lobby-deck-growth-card-content');
    fullFace.style.left = `${-left * scale}px`;
    fullFace.style.top = `${-top * scale}px`;
    fullFace.style.scale = String(scale);
    if (target) {
      draw(fullFace, target.up).dataset.skin = 'up';
      if (button && target.over) draw(fullFace, target.over).dataset.skin = 'over';
    }
    if (focus && layers.targetFocus) draw(fullFace, layers.targetFocus).classList.add('lobby-deck-growth-target-focus');
    const face = element(fullFace, 'span', null, 'lobby-deck-growth-face');
    const definition = unknown ? UNKNOWN_CHARACTER_CARD
      : definitions?.get(cardId) ?? (cardId === source.cardId ? source.card : undefined);
    const nextGrowthScale = showNextGrowth && scale === .5 ? scale : undefined;
    paintCard(face, { cardId, card: definition }, { showNextGrowth, nextGrowthScale, signal });
    const chain = effects?.chain?.lockedByCount?.[chains] ?? (chains === 1 ? effects?.chain?.locked : null);
    if (chain) return draw(fullFace, chain);
    return null;
  }

  function binderCount(cardId) {
    return session.initialData?.deckCollection?.binder?.filter(row => row.cardId === cardId).length ?? 0;
  }

  function maximumQuantity() {
    if (!selected?.requirements?.length) return 0;
    return Math.min(exchangeLimit, ...selected.requirements.map(row => Math.floor(binderCount(row.cardId) / row.count)));
  }

  function syncControls() {
    if (!unlock || !selected) return;
    const state = growth.dataset.state;
    const settled = state === 'result' || state === 'uncertain';
    const awaiting = state === 'confirming' || state === 'pending' || settled;
    const maximum = awaiting ? requestedMaximum : maximumQuantity();
    if (!awaiting) amount = Math.max(1, Math.min(maximum, amount));
    quantity.textContent = String(amount);
    quantity.hidden = maximum < 1 || !detailReady;
    actions.hidden = maximum < 1 || settled || (state === 'pending' && verifiedCount > 0);
    const controlsHidden = actions.hidden || !detailReady;
    unlock.hidden = controlsHidden;
    increase.hidden = controlsHidden || amount >= maximum;
    decrease.hidden = controlsHidden || amount <= 1;
    const disabled = state !== 'browse' || session.getLobbyDeckGrowthState?.() !== 'idle';
    unlock.disabled = increase.disabled = decrease.disabled = disabled;
  }

  function adjustQuantity(delta, button, opposite) {
    if (growth.dataset.state !== 'browse' || button.hidden || button.disabled) return;
    amount += delta;
    syncControls();
    if (button.hidden && view.ownerDocument.activeElement === button) {
      focusForKeyboard(opposite.hidden ? unlock : opposite);
    }
  }

  function showPortrait(recipe) {
    detailScope?.abort();
    portrait.replaceChildren();
    if (!recipe) return;
    const definition = definitions?.get(recipe.cardId);
    if (!inspectCard || !definition) {
      card(portrait, recipe.cardId, 0, 0, 1);
      return;
    }
    detailScope = new AbortController();
    const detailCard = element(portrait, 'div', 'detail-card', 'lobby-deck-growth-card');
    place(detailCard, 0, 0, 168, 240);
    inspectCard(detailCard, definition, AbortSignal.any([signal, detailScope.signal]));
  }

  function action(name, text, artwork) {
    const button = createDeckGrowthButton(actions, name, text, artwork);
    button.removeAttribute('style');
    for (const image of button.children) image.removeAttribute('style');
    return button;
  }

  function showDetails(visible) {
    materials.hidden = portraitArrow.hidden = portrait.hidden = !visible;
  }

  function choose(recipe) {
    if (growth.dataset.state !== 'browse' || selected === recipe) return;
    playBackClick();
    selected = recipe;
    amount = 1;
    detailReady = false;
    const version = ++detailVersion;
    for (const [id, button] of controls) button.setAttribute('aria-pressed', String(id === recipe.cardId));
    cardDetails.replaceChildren();
    actions.replaceChildren();
    unlock = increase = decrease = quantity = null;
    showPortrait(recipe);
    showDetails(true);
    if (!recipe.requirements.length) return;
    // The original fills the five material wells from the side nearest the selected card.
    for (let index = materialSlots - 1; index >= 0; index--) {
      const material = element(cardDetails, 'div', null, 'lobby-deck-growth-material');
      const requirement = recipe.requirements[index];
      if (!requirement) continue;
      material.dataset.growthMaterialId = String(requirement.cardId);
      material.dataset.requiredCount = String(requirement.count);
      const owned = binderCount(requirement.cardId);
      material.dataset.ownedCount = String(owned);
      const required = element(material, 'span', null, 'lobby-deck-growth-required');
      required.textContent = String(requirement.count);
      required.dataset.enough = String(owned >= requirement.count);
      required.setAttribute('aria-label', `需要 ${requirement.count} 張`);
      card(material, requirement.cardId, 6, 62, .5, { showNextGrowth: false });
      const count = element(material, 'span', null, 'lobby-deck-growth-owned');
      count.textContent = `所持數x${owned}`;
      count.setAttribute('aria-label', `持有 ${owned}，需要 ${requirement.count}`);
    }
    decrease = action('decrease', '減少數量', buttons.decrease);
    quantity = element(actions, 'output', 'quantity');
    quantity.setAttribute('aria-label', '成長數量');
    increase = action('increase', '增加數量', buttons.increase);
    unlock = action('unlock', '釋放', buttons.upgrade);
    syncControls();
    unlock.addEventListener('click', requestUpgrade, { signal });
    increase.addEventListener('click', () => adjustQuantity(1, increase, decrease), { signal });
    decrease.addEventListener('click', () => adjustQuantity(-1, decrease, increase), { signal });
    void Promise.all([materials, portraitArrow, portrait].map(node => animate(node, 0, 1, 1000 / 1.7))).then(() => {
      if (signal.aborted || version !== detailVersion) return;
      detailReady = true;
      syncControls();
    });
  }

  function animateChain(image, chain, count) {
    const frames = chain?.openByCount?.[count] ?? (count === 1 ? chain?.open : null);
    if (!image || !frames?.length || reducedMotion) {
      if (image) image.hidden = true;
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
      if (frame >= frames.length) {
        image.hidden = true;
        result.dataset.animation = 'settled';
        return;
      }
      if (frame !== index) {
        index = frame;
        const layer = frames[frame];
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

  function showResult(receipts, outcome) {
    const { targetCardId, inventoryId } = receipts[0];
    const pending = outcome === 'pending';
    if (!result) {
      growth.inert = true;
      result = element(view, 'section', 'result');
      result.tabIndex = -1;
      result.dataset.cardId = String(targetCardId);
      result.dataset.inventoryId = String(inventoryId);
      result.dataset.requestedQuantity = String(amount);
      result.dataset.animation = 'opening';
      result.setAttribute('role', 'dialog');
      result.setAttribute('aria-modal', 'true');
      result.setAttribute('aria-label', '成長結果');
      result.setAttribute('aria-describedby', status.id);
      const { x, y } = layers.result;
      draw(result, layers.result, x, y);
      const chainCount = selected.chainCount ?? selected.requirements.length;
      const chain = card(result, targetCardId, 204 - x, 347 - y, 1, { chains: chainCount });
      ok = createDeckGrowthButton(result, 'ok', 'OK', buttons.ok, x, y);
      result.append(status);
      ok.addEventListener('click', () => finish(true), { signal });
      // The original shows one result card as soon as a verified exchange succeeds.
      void animate(result, 0, 1, 500 / 1.7).then(() => {
        if (!signal.aborted && !result.hidden) animateChain(chain, effects?.chain, chainCount);
      });
    }
    result.dataset.inventoryIds = receipts.map(receipt => receipt.inventoryId).join(',');
    result.dataset.quantity = String(receipts.length);
    result.dataset.outcome = outcome;
    ok.disabled = pending;
    if (pending) {
      if (receipts.length === 1) result.focus({ preventScroll: true });
    } else {
      setState('result', outcome === 'uncertain' ? '部分卡片成長尚未確認。請重新登入查看。' : '');
      syncControls();
      focusForKeyboard(ok);
    }
  }

  async function showRejection(focus) {
    retry = true;
    try {
      if (onMessage) await onMessage('lobby-deck-growth-rejected', '合成結果', '合成失敗', focus, signal);
      else {
        status.textContent = '合成失敗';
        status.hidden = false;
      }
    } finally {
      retry = false;
    }
  }

  async function requestUpgrade() {
    if (!onConfirm || retry || growth.dataset.state !== 'browse' || unlock.hidden || unlock.disabled) return;
    syncControls();
    if (unlock.hidden || unlock.disabled) return;
    const target = definitions.get(selected.cardId);
    if (!target?.name) return;

    const conversion = selected.chaosConversion;
    const targetName = nameWithLevel(target);
    const message = conversion ? t('要將{0}換成{1}嗎？', nameWithLevel(source.card), targetName) : {
      zh: `要消耗素材，取得 ${amount} 張「${targetName}」嗎？`,
      en: `Use the materials to obtain ${amount} × ${targetName}?`,
      ja: `素材を消費して「${targetName}」を${amount}枚獲得しますか？`,
    }[currentLanguage()];
    requestedMaximum = maximumQuantity();
    if (conversion) showDetails(false);
    setState('confirming');
    syncControls();
    const confirmed = await onConfirm(conversion ? 'lobby-deck-growth-conversion' : 'lobby-deck-growth-confirm',
      t(conversion ? '警告' : '確認'), message, { signal });
    if (signal.aborted) return;
    if (confirmed && amount <= maximumQuantity() && session.getLobbyDeckGrowthState?.() === 'idle') {
      void upgrade();
      return;
    }

    if (conversion && !confirmed) {
      const focus = controls.get(selected.cardId);
      for (const button of controls.values()) button.setAttribute('aria-pressed', 'false');
      selected = null;
      detailReady = false;
      detailVersion++;
      cardDetails.replaceChildren();
      showDetails(false);
      showPortrait(null);
      actions.replaceChildren();
      unlock = increase = decrease = quantity = null;
      setState('browse');
      focusForKeyboard(focus);
    } else {
      showDetails(true);
      setState('browse');
      syncControls();
      focusForKeyboard(unlock.hidden ? controls.get(selected.cardId) : unlock);
    }
  }

  async function upgrade() {
    verifiedCount = 0;
    growth.dataset.confirmedQuantity = '0';
    setState('pending');
    syncControls();
    showDetails(false);
    const focus = unlock;
    const accepted = new Map();
    function onReceipt(receipt) {
      if (signal.aborted || accepted.has(receipt.inventoryId)) return;
      accepted.set(receipt.inventoryId, receipt);
      verifiedCount = accepted.size;
      growth.dataset.confirmedQuantity = String(verifiedCount);
      playQuestBattleEffect('deck-growth', route);
      syncControls();
      showResult([...accepted.values()], 'pending');
    }
    let outcome = 'confirmed';
    try {
      const receipt = await session.levelUpLobbyDeckCard({
        sourceCardId: source.cardId, targetCardId: selected.cardId, quantity: amount,
      }, { signal, onReceipt });
      if (signal.aborted) return;
      for (const grant of receipt.receipts ?? [receipt]) onReceipt(grant);
      if (receipt.rejectedQuantity) outcome = 'rejected';
    } catch (error) {
      if (signal.aborted) return;
      for (const grant of error.batch?.receipts ?? []) onReceipt(grant);
      if (error.kind === 'deck-growth-unavailable' || error.kind === 'busy') {
        setState('browse');
        showDetails(true);
        syncControls();
        return;
      }
      outcome = error.kind === 'deck-growth-rejected' ? 'rejected' : 'uncertain';
    }
    if (accepted.size) {
      onVerified(definitions);
      showResult([...accepted.values()], outcome);
      if (outcome === 'rejected') void showRejection(ok);
    } else if (outcome === 'rejected') {
      setState('browse');
      showDetails(true);
      syncControls();
      void showRejection(focus);
    } else {
      setState('uncertain', '卡片成長尚未確認。請重新登入查看。');
      syncControls();
    }
  }

  function finish(confirmed = false) {
    if (signal.aborted || ['confirming', 'pending', 'closing'].includes(growth.dataset.state)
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
  card(sourcePortrait, source.cardId, 0, 0, 1);
  void Promise.all([entering, loadCards([...new Set(catalogIds)], signal)]).then(([, cards]) => {
    if (signal.aborted || growth.dataset.state !== 'loading') return;
    definitions = cards;
    const centers = recipes.length ? targetCenters[recipes.length - 1] : [];
    if (!centers) throw new Error('Invalid growth tree');
    const positions = centers.map(center => `${100 * center / treeWidth}%`);
    if (positions.length) targets.style.setProperty('--growth-first-route', positions[0]);
    for (const [index, recipe] of recipes.entries()) {
      const tile = element(targets, 'div', null, 'lobby-deck-growth-route');
      tile.style.left = positions[index];
      if (recipe.cardId === 0) {
        card(tile, 0, 0, 0, .5, { showNextGrowth: false });
        continue;
      }
      const button = element(tile, 'button', null, 'lobby-deck-growth-target');
      button.type = 'button';
      button.dataset.growthTargetId = String(recipe.cardId);
      const definition = definitions.get(recipe.cardId);
      const label = definition ? definition.name : `卡片 #${recipe.cardId}`;
      const level = !definition ? '' : recipe.chaosConversion ? '轉換'
        : `${recipe.episodeLevelUp ? 'EP' : recipe.rareLevelUp ? 'R' : 'Lv.'}${definition.level}`;
      button.setAttribute('aria-label', level ? `${label} ${level}` : label);
      button.setAttribute('aria-pressed', 'false');
      controls.set(recipe.cardId, button);
      const chains = recipe.chainCount ?? recipe.requirements.length;
      card(tile, recipe.cardId, 0, 0, .5, { button, focus: true, chains });
      button.addEventListener('click', () => choose(recipe), { signal });
    }
    setState(session.getLobbyDeckGrowthState?.() === 'uncertain' ? 'uncertain' : 'browse');
    const focused = view.ownerDocument.activeElement;
    if (focused === fallbackFocus || !growth.contains(focused)) focusForKeyboard(controls.values().next().value);
    void animate(targets, 0, 1, 200 / 1.7);
  }).catch(() => {
    if (!signal.aborted && growth.dataset.state === 'loading') setState('unavailable', '無法讀取卡片成長資料。');
  });

  return { close: finish };
}
