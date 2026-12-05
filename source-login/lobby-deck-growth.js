import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { UNKNOWN_CHARACTER_CARD } from './character-card.js';

const art = new URL('./lobby-deck-growth-art/', import.meta.url);
const targetPositions = [[246], [142, 350], [38, 246, 454], [142, 246, 350, 454], [38, 142, 246, 350, 454]];
const exchangeLimit = 10; // RequirementsView._EXCH_MAX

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
  source, session, manifest, signal: route, loadCards, paintCard, inspectCard,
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
  let ok;
  let confirmation;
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
    removeConfirmation();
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
    const controlsHidden = quantity.hidden || settled || (state === 'pending' && verifiedCount > 0);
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
      (opposite.hidden ? unlock : opposite).focus({ preventScroll: true });
    }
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
    cardDetails.hidden = false;
    actions.replaceChildren();
    unlock = increase = decrease = quantity = null;
    if (!recipe.requirements.length) return;
    draw(cardDetails, layers.detail);
    detailScope?.abort();
    detailScope = new AbortController();
    const detailDefinition = definitions?.get(recipe.cardId);
    let detailCard;
    if (inspectCard && detailDefinition) {
      // _cccSelect comes from getShowThread like DataArea's card: its turn button shows the silver CLICK cue and a
      // click flips it to the skill side.
      detailCard = element(cardDetails, 'div', 'detail-card', 'lobby-deck-growth-card');
      place(detailCard, 580, 304, 168, 240);
      inspectCard(detailCard, detailDefinition, AbortSignal.any([signal, detailScope.signal]));
    } else {
      card(cardDetails, recipe.cardId, 580, 304, 1);
      detailCard = cardDetails.lastElementChild;
    }
    // CharaCardClip's Flex labels own the _GAME_HELP tips: name (32,10 110x20), HP/ATK/DEF (18/66/127,214 30x20).
    // They sit over the turn button, and their click still reaches the card, which turns it.
    for (const [x, y, width, help] of [[32, 10, 110, '角色名稱。'], [18, 214, 30, '角色的最大生命值'],
      [66, 214, 30, '角色的攻擊力。\n影響攻擊骰子的數量。'], [127, 214, 30, '角色的防禦力。\n影響防禦骰子的數量。']]) {
      const label = element(detailCard, 'span', null, 'lobby-deck-growth-label');
      place(label, x, y, width, 20);
      label.dataset.help = help;
      label.addEventListener('click', () => detailCard.querySelector('.quest-battle-character-flip:not([hidden])')?.click(),
        { signal: detailScope.signal });
    }
    recipe.requirements.forEach((requirement, index) => {
      const material = element(cardDetails, 'div');
      material.dataset.growthMaterialId = String(requirement.cardId);
      material.dataset.requiredCount = String(requirement.count);
      const owned = binderCount(requirement.cardId);
      material.dataset.ownedCount = String(owned);
      card(material, requirement.cardId, 422 - 100 * index, 407, .5, { showNextGrowth: false });
      materialLabels(material, requirement, owned, index);
    });
    draw(cardDetails, layers.numbers).classList.add('lobby-deck-growth-count-plate');
    unlock = createDeckGrowthButton(actions, 'unlock', '釋放', buttons.upgrade);
    increase = createDeckGrowthButton(actions, 'increase', '增加數量', buttons.increase);
    decrease = createDeckGrowthButton(actions, 'decrease', '減少數量', buttons.decrease);
    quantity = element(actions, 'span', 'quantity', 'lobby-deck-growth-required');
    place(quantity, 568, 560, 100, 100);
    syncControls();
    unlock.addEventListener('click', requestUpgrade, { signal });
    increase.addEventListener('click', () => adjustQuantity(1, increase, decrease), { signal });
    decrease.addEventListener('click', () => adjustQuantity(-1, decrease, increase), { signal });
    void animate(cardDetails, 0, 1, 1000 / 1.7).then(() => {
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
      draw(result, layers.result);
      const chainCount = selected.chainCount ?? selected.requirements.length;
      const chain = card(result, targetCardId, 204, 347, 1, { chains: chainCount });
      ok = createDeckGrowthButton(result, 'ok', 'OK', buttons.ok);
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
      ok.focus({ preventScroll: true });
    }
  }

  async function showRejection(focus) {
    retry = true;
    try {
      if (onRejected) await onRejected(focus, signal);
      else {
        status.textContent = '合成失敗';
        status.hidden = false;
      }
    } finally {
      retry = false;
    }
  }

  function removeConfirmation() {
    if (!confirmation) return;
    const { dialog, controller } = confirmation;
    confirmation = null;
    controller.abort();
    dialog.close();
    dialog.remove();
  }

  function confirmConversion(target) {
    const { name, level } = source.card;
    const controller = new AbortController();
    const dialog = element(view, 'dialog', 'confirm');
    confirmation = { dialog, controller };
    const modalSignal = controller.signal;
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', 'lobby-deck-growth-confirm-title');
    dialog.setAttribute('aria-describedby', 'lobby-deck-growth-confirm-message');
    const panel = element(dialog, 'div', 'confirm-panel', 'stage-panel');
    element(panel, 'h2', 'confirm-title').textContent = '警告';
    const message = element(panel, 'p', 'confirm-message');
    message.textContent = `要將${name} R${level}換成${target.name}嗎？`;
    const buttons = element(panel, 'form');
    buttons.method = 'dialog';
    buttons.lang = 'en';
    const yes = element(buttons, 'button', 'confirm-yes');
    yes.type = 'submit';
    yes.value = 'yes';
    yes.textContent = 'YES';
    const no = element(buttons, 'button', 'confirm-no');
    no.type = 'submit';
    no.value = 'no';
    no.textContent = 'NO';
    no.autofocus = true;

    function position() {
      const stage = view.getBoundingClientRect();
      place(dialog, stage.left, stage.top, 760, 680);
    }
    function fitPanel() {
      // Keep both scale-9 edges on stage pixels when the text has a fractional width.
      const half = Math.floor(message.getBoundingClientRect().width / 2);
      if (!half) return;
      panel.style.width = `${2 * half}px`;
      panel.style.left = `${380 - half}px`;
    }
    function answer(confirmed) {
      if (signal.aborted || confirmation?.dialog !== dialog) return;
      removeConfirmation();
      playBackClick();
      if (confirmed) {
        void upgrade();
        return;
      }
      const focus = controls.get(selected.cardId);
      for (const button of controls.values()) button.setAttribute('aria-pressed', 'false');
      selected = null;
      detailReady = false;
      detailVersion++;
      cardDetails.replaceChildren();
      actions.replaceChildren();
      unlock = increase = decrease = quantity = null;
      setState('browse');
      focus?.focus({ preventScroll: true });
    }
    buttons.addEventListener('submit', event => {
      event.preventDefault();
      answer(event.submitter === yes);
    }, { signal: modalSignal });
    dialog.addEventListener('cancel', event => event.preventDefault(), { signal: modalSignal });
    win.addEventListener('resize', position, { signal: modalSignal });
    win.addEventListener('scroll', position, { capture: true, signal: modalSignal });
    position();
    dialog.showModal();
    const measured = new ResizeObserver(fitPanel);
    measured.observe(message);
    modalSignal.addEventListener('abort', () => measured.disconnect(), { once: true });
    fitPanel();
    no.focus({ preventScroll: true });
  }

  function requestUpgrade() {
    if (retry || growth.dataset.state !== 'browse' || unlock.hidden || unlock.disabled) return;
    syncControls();
    if (unlock.hidden || unlock.disabled) return;
    requestedMaximum = maximumQuantity();
    if (selected.chaosConversion) {
      const target = definitions.get(selected.cardId);
      if (!target?.name) return;
      cardDetails.hidden = true;
      setState('confirming');
      syncControls();
      confirmConversion(target);
      return;
    }
    void upgrade();
  }

  async function upgrade() {
    verifiedCount = 0;
    growth.dataset.confirmedQuantity = '0';
    setState('pending');
    syncControls();
    cardDetails.hidden = true;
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
        cardDetails.hidden = false;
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
  card(growth, source.cardId, 580, 38, 1);
  void Promise.all([entering, loadCards([...new Set(catalogIds)], signal)]).then(([, cards]) => {
    if (signal.aborted || growth.dataset.state !== 'loading') return;
    definitions = cards;
    // RequirementsView#createCards lays out GrowthTree#up; an empty tree leaves only the source card and no arrow.
    const positions = recipes.length ? targetPositions[recipes.length - 1] : [];
    if (!positions) throw new Error('Invalid growth tree');
    if (arrows[recipes.length]) draw(targets, arrows[recipes.length]);
    recipes.forEach((recipe, index) => {
      const x = positions[index];
      if (recipe.cardId === 0) {
        card(targets, 0, x, 160, .5, { showNextGrowth: false });
        return;
      }
      const button = element(targets, 'button', null, 'lobby-deck-growth-target');
      button.type = 'button';
      button.dataset.growthTargetId = String(recipe.cardId);
      const definition = definitions.get(recipe.cardId);
      const label = definition ? definition.name : `卡片 #${recipe.cardId}`;
      const level = definition && definition.kind !== 2 ? ` Lv${definition.level}` : '';
      button.setAttribute('aria-label', `${label}${level}`);
      button.setAttribute('aria-pressed', 'false');
      controls.set(recipe.cardId, button);
      const chains = recipe.chainCount ?? recipe.requirements.length;
      card(targets, recipe.cardId, x, 160, .5, { button, focus: true, chains });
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
