import { renderCharacterCard } from './character-card.js';
import { readTreasureCatalog, treasureCardFace, treasureKey } from './treasure-card-face.js';
import { mountFlexScrollBar } from './flex-scrollbar.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { pageZoom, stageRect } from './stage-zoom.js';

const art = new URL('./lobby-achievement-art/', import.meta.url);
const resultArt = new URL('./quest-result-art/', import.meta.url);
const noticeTypes = { achievement: 1, 'new-achievement': 2, 'quest-present': 6, 'selectable-achievement': 26 };

function add(parent, tag, name) {
  const node = parent.ownerDocument.createElement(tag);
  if (name) node.id = `lobby-achievement-notice${name === true ? '' : `-${name}`}`;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

async function decode(layer) {
  if (!layer || !/^[\w-]+\.png$/.test(layer.file) ||
      ![layer.x, layer.y, layer.width, layer.height].every(Number.isFinite)) return null;
  const image = new Image();
  const directory = layer.url === `/source-login/quest-result-art/${layer.file}` ? resultArt : art;
  image.src = new URL(layer.file, directory).href;
  try {
    await image.decode();
    return { ...layer, src: image.src };
  } catch {
    return null;
  }
}

function draw(parent, layer, offsetX = 0, offsetY = 0) {
  const image = add(parent, 'img');
  image.alt = '';
  image.src = layer.src;
  place(image, layer.x - offsetX, layer.y - offsetY, layer.width, layer.height);
  return image;
}

function animate(duration, signal, drawFrame) {
  if (signal.aborted) return Promise.resolve(false);
  if (duration === 0) {
    drawFrame(1);
    return Promise.resolve(true);
  }
  return new Promise(resolve => {
    const start = performance.now();
    let frame;
    function finish(visible) {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', cancel);
      resolve(visible);
    }
    function cancel() { finish(false); }
    function step(now) {
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      drawFrame(progress);
      if (progress === 1) finish(true);
      else frame = requestAnimationFrame(step);
    }
    drawFrame(0);
    signal.addEventListener('abort', cancel, { once: true });
    frame = requestAnimationFrame(step);
  });
}

function wait(ms, signal) {
  if (!ms || signal.aborted) return Promise.resolve(!signal.aborted);
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(true), ms);
    function finish(visible) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(visible);
    }
    function cancel() { finish(false); }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function loadArtwork(signal) {
  const response = await fetch(new URL('index.json', art), { redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]) });
  if (!response.ok) return null;
  const source = await response.json();
  const [portrait, back] = await Promise.all([decode(source.portrait), decode(source.card?.back)]);
  if (!portrait || !back || source.title?.text !== 'Record' || !source.card?.motion) return null;
  return { ...source, portrait, back };
}

function isAchievementReward(receipt) {
  return receipt?.kind === 'achievement' &&
    [receipt.achievementId, receipt.treasureType, receipt.amount].every(value => Number.isSafeInteger(value) && value > 0) &&
    [receipt.itemId, receipt.slotType].every(value => Number.isSafeInteger(value) && value >= 0);
}

function isNewAchievement(receipt) {
  return receipt?.kind === 'new-achievement' && Number.isSafeInteger(receipt.achievementId) && receipt.achievementId > 0;
}

function isSelectableAchievement(receipt) {
  return receipt?.kind === 'selectable-achievement' && Number.isSafeInteger(receipt.achievementId) && receipt.achievementId > 0;
}

function isQuestPresent(receipt) {
  return receipt?.kind === 'quest-present' && receipt.achievementId === 0 && Number.isSafeInteger(receipt.questId) &&
    receipt.questId > 0 && typeof receipt.friendName === 'string';
}

// NoticePanel.setNotice draws these other LobbyNotice types; each holds one treasure, or the sale for type 13.
const SALE_NOTICE = 13;
const LOBBY_NOTICE_TYPES = new Set([8, 10, 11, 12, SALE_NOTICE, 14, 20, 21, 23]);

function isLobbyNotice(receipt) {
  if (receipt?.kind !== 'lobby-notice' || receipt.achievementId !== 0 || !LOBBY_NOTICE_TYPES.has(receipt.noticeType)) return false;
  if (receipt.noticeType === SALE_NOTICE) return Number.isSafeInteger(receipt.saleType) && typeof receipt.text === 'string';
  return receipt.treasureType >= 1 && receipt.treasureType <= 5 &&
    [receipt.itemId, receipt.amount, receipt.slotType].every(value => Number.isSafeInteger(value) && value >= 0) &&
    (receipt.friendName === undefined || typeof receipt.friendName === 'string') &&
    (receipt.text === undefined || typeof receipt.text === 'string');
}

function isNotice(receipt) {
  return isAchievementReward(receipt) || isNewAchievement(receipt) || isSelectableAchievement(receipt) ||
    isQuestPresent(receipt) || isLobbyNotice(receipt);
}

function noticeType(receipt) {
  return receipt.kind === 'lobby-notice' ? receipt.noticeType : noticeTypes[receipt.kind];
}

// NoticePanel names Quest.ID(questID).name; the Quest catalogue serves the same master row.
async function questName(questId, signal) {
  const response = await fetch(`/api/quest-catalog?id=${questId}`, {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) return null;
  const { quests } = await response.json();
  const quest = Array.isArray(quests) ? quests.find(row => row?.id === questId) : null;
  return typeof quest?.name === 'string' ? quest.name : null;
}

function follows(first, next) {
  const [firstType, nextType] = [noticeType(first), noticeType(next)];
  return firstType === nextType ? first.achievementId > next.achievementId : firstType > nextType;
}

// LobbyNotice.as:545–565 returns -1 on ties. Vector.sort runs Adobe Flash Player's ArraySort::qsort (avmplus
// ArrayClass.cpp; Ruffle's array.rs:qsort ports it as is), so a stable Array.sort by ID would lose that order.
function sortNoticeList(list, start = 0, end = list.length) {
  const length = end - start;
  if (length < 2) return;
  const swap = (left, right) => { [list[left], list[right]] = [list[right], list[left]]; };
  if (length <= 3) {
    if (follows(list[start], list[start + 1])) swap(start, start + 1);
    if (length === 3 && follows(list[start + 1], list[start + 2])) {
      swap(start + 1, start + 2);
      if (follows(list[start], list[start + 1])) swap(start, start + 1);
    }
    return;
  }
  swap(start, start + Math.floor(length / 2));
  const pivot = list[start];
  let left = start;
  let right = end;
  for (;;) {
    do { left += 1; } while (left < end && !follows(list[left], pivot));
    do { right -= 1; } while (right > start && follows(list[right], pivot));
    if (right < left) break;
    swap(left, right);
  }
  swap(start, right);
  sortNoticeList(list, start, right);
  sortNoticeList(list, left, end);
}

// Direct receipt fields contain the master IDs. The authored manifest supplies names and card faces.
let recordCaptions;
// The notice art pins a few achievements; the Record catalogue holds every caption of the master.
async function achievementCaption(artSource, achievementId) {
  const pinned = artSource.achievements?.[achievementId];
  if (pinned) return pinned;
  recordCaptions ??= fetch(new URL('./lobby-record-art/catalogue.json', import.meta.url), { redirect: 'error' })
    .then(response => (response.ok ? response.json() : null)).catch(() => null);
  const caption = (await recordCaptions)?.entries?.[achievementId]?.caption;
  if (!caption) recordCaptions = undefined;
  return typeof caption === 'string' ? caption.replace(/<[^>]*>|\\n/g, '') : null;
}

// TreasureCardClip draws any other character card, slot card, item or avatar part of the master.
async function masterFace(doc, receipt, caption, signal) {
  const treasure = { type: receipt.treasureType, id: receipt.itemId, slotType: receipt.slotType };
  if (treasure.type < 1 || treasure.type > 4) return null;
  const catalog = await readTreasureCatalog([treasure], null, signal);
  if (!catalog || signal.aborted) return null;
  const card = await treasureCardFace(doc, treasure, catalog, signal).catch(() => null);
  if (!card) return null;
  const face = doc.createElement('div');
  face.className = 'lobby-achievement-card-face';
  face.append(card);
  return { caption, face, name: catalog.names?.[treasureKey(treasure)] ?? '' };
}

async function makeFace(doc, artSource, receipt, signal) {
  const caption = await achievementCaption(artSource, receipt.achievementId);
  return caption ? treasureFace(doc, artSource, receipt, caption, signal) : null;
}

// TreasureCardClip.createNoticeTreasure(type, slot type, ID, amount) at NoticePanel's (375,383).
async function treasureFace(doc, artSource, receipt, caption, signal) {
  const { treasureType, itemId, amount } = receipt;
  const gem = treasureType === 5 && itemId === 0;
  const character = treasureType === 1;
  const card = gem ? artSource.card.gem
    : treasureType === 3 ? artSource.card.items?.[itemId]
    : character ? artSource.card.characters?.[itemId] : null;
  if (!card) return masterFace(doc, receipt, caption, signal);
  const face = doc.createElement('div');
  face.className = 'lobby-achievement-card-face';
  if (character) {
    const canvas = add(face, 'canvas');
    if (!await renderCharacterCard(canvas, card, { signal })) return null;
  } else {
    const [frame, icon] = await Promise.all([decode(card.frame), decode(card.icon)]);
    if (!frame || !icon || !card.title || !card.caption) return null;
    draw(face, frame);
    const description = add(face, 'div');
    description.className = gem ? 'lobby-achievement-gem' : 'lobby-achievement-card-description';
    const bounds = card.caption;
    place(description, bounds.x, bounds.y, bounds.width, bounds.height);
    if (gem) {
      description.append('\u00a0');
      add(description, 'span').textContent = String(amount);
      description.append('Gem');
    } else description.textContent = bounds.text;
    draw(face, icon);
    const title = add(face, 'div');
    title.className = gem ? 'lobby-achievement-card-title lobby-achievement-gem-title' : 'lobby-achievement-card-title';
    place(title, card.title.x, card.title.y, card.title.width, card.title.height);
    title.textContent = card.title.text;
  }
  const name = gem ? `${amount} Gem` : card.name ?? card.title?.text;
  return { caption, face, name };
}

async function makePresentation(doc, source, receipt, signal) {
  if (receipt.kind === 'achievement') return makeFace(doc, source, receipt, signal);
  if (isQuestPresent(receipt)) {
    const name = await questName(receipt.questId, signal);
    return name === null ? null : { questName: name };
  }
  if (isLobbyNotice(receipt)) {
    const notices = source.notices;
    if (typeof notices?.titles?.[receipt.noticeType] !== 'string') return null;
    if (receipt.noticeType === SALE_NOTICE) {
      const artwork = await decode(notices.sale?.art);
      const discount = notices.sale?.discounts?.[receipt.saleType];
      // An unknown sale type reads as undefined × 10 in the original label.
      return artwork ? { artwork, value: String(typeof discount === 'number' ? discount * 10 : NaN) } : null;
    }
    return treasureFace(doc, source, receipt, null, signal);
  }
  const caption = await achievementCaption(source, receipt.achievementId);
  if (!caption) return null;
  if (isSelectableAchievement(receipt)) {
    const selectable = source.selectable;
    const authored = selectable?.choices?.[receipt.achievementId] ?? selectable?.choiceSets?.[receipt.achievementId];
    if (!Array.isArray(authored) || !authored.length || authored.length > 255 || typeof selectable.messageTemplate !== 'string') return null;
    // Each choice is [type, id, amount, slot type] of the master's S group, or a pinned character card ID.
    const rows = authored.map(row => (Array.isArray(row) ? row : [1, row, 1, 0]));
    const others = rows.filter(([type, id]) => type !== 1 || !source.card.characters?.[id])
      .map(([type, id, , slotType]) => ({ type, id, slotType }));
    const catalog = others.length ? await readTreasureCatalog(others, null, signal) : null;
    const choices = rows.map(([type, itemId, amount, slotType], index) => {
      if (![type, itemId, amount, slotType].every(Number.isSafeInteger) || itemId <= 0 || amount <= 0) return null;
      const definition = type === 1 ? source.card.characters?.[itemId] : null;
      const name = definition ? `${definition.name} Lv.${definition.level}`
        : catalog?.names?.[treasureKey({ type, id: itemId, slotType })];
      return name ? { itemId, index, type, amount, slotType, name } : null;
    });
    if (choices.some(choice => !choice)) return null;
    return { caption, choices };
  }
  const challenge = source.newChallenge;
  if (typeof challenge?.messageTemplate !== 'string') return null;
  const artLayer = challenge.beginnerIds.includes(receipt.achievementId) ? challenge.beginnerArt : challenge.art;
  const artwork = await decode(artLayer);
  if (!artwork) return null;
  return { caption, artwork };
}

// NoticePanel _MESSAGE_SET (TCN) of the other Lobby notices.
function lobbyNoticeMessage(receipt, card) {
  const friend = receipt.friendName ?? '';
  switch (receipt.noticeType) {
    case 8: return '\n開始遊戲了。請收下紀念的道具。';
    case 10: return `${friend}完成了任務。\n共有獎勵`;
    case 11: return `您的朋友${friend}回到了Unlight。\n請收下紀念物品。`;
    case 12: return `${friend},歡迎回來！\n請收下紀念物品。`;
    case SALE_NOTICE: return `開始進行${receipt.text}分鐘內的特賣活動！`;
    case 14: return '歡迎來到Unlight的世界。請收下紀念的道具。';
    case 20: return `非常感謝您登入Unlight！\n請收下為高雄加油所專屬設計的「${card.name}」。`;
    case 21: return `對於${receipt.text}系統上的錯誤造成各位玩家的不便，本公司深感抱歉。\n在此附上以下物品作為補償，請查收。`;
    default: return '歡迎來到Unlight的世界！\n請收下邀請優惠的道具。';
  }
}

function noticeMessage(receipt, source, caption, card) {
  if (isLobbyNotice(receipt)) return lobbyNoticeMessage(receipt, card);
  // NoticePanel _MESSAGE_SET[6] (TCN): the friend's name follows a space and the Quest name sits in brackets.
  if (isQuestPresent(receipt)) return `收到了來自 ${receipt.friendName}的禮品任務「${card.questName}」。`;
  const layout = isNewAchievement(receipt) ? source.newChallenge : isSelectableAchievement(receipt) ? source.selectable : null;
  if (layout) return layout.messageTemplate.replace('__ARCHIEVEMENT_CAPTION__', caption);
  return `恭喜。您達成了「${caption}」的成就。請收下紀念道具。`;
}

function rewardChoice(parent, options, layout, signal, onSelect) {
  const body = parent.closest('.lobby-notice-body');
  const win = parent.ownerDocument.defaultView;
  const viewport = win.visualViewport;
  const holder = add(parent, 'div', 'choice-container');
  const combo = add(holder, 'button', 'choice');
  const popup = add(holder, 'div', 'choice-popup');
  popup.className = 'lobby-notice-scroll-box';
  const menu = add(popup, 'ul', 'choice-list');
  const bar = add(popup, 'div');
  bar.className = 'flex-scrollbar';
  bar.setAttribute('aria-hidden', 'true');
  const syncScroll = mountFlexScrollBar(bar, menu, {
    line: 76, container: true, measureArrow: true, retainDraggedOffset: true, signal,
  });
  combo.type = 'button';
  combo.textContent = layout.prompt;
  combo.setAttribute('role', 'combobox');
  combo.setAttribute('aria-label', '選擇獎勵');
  combo.setAttribute('aria-controls', menu.id);
  combo.setAttribute('aria-expanded', 'false');
  combo.setAttribute('aria-haspopup', 'listbox');
  popup.hidden = true;
  menu.setAttribute('role', 'listbox');
  let cursor = 0;
  let selected = -1;

  const rows = options.map((option, position) => {
    const row = add(menu, 'li', `choice-option-${option.index}`);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.dataset.index = String(option.index);
    row.dataset.itemId = String(option.itemId);
    row.textContent = option.name;
    row.addEventListener('pointermove', () => highlight(position), { signal });
    row.addEventListener('mousedown', event => event.preventDefault(), { signal });
    row.addEventListener('click', () => choose(position), { signal });
    return row;
  });

  function highlight(position) {
    cursor = Math.min(rows.length - 1, Math.max(0, position));
    const current = rows[cursor];
    for (const row of rows) row.dataset.active = String(row === current);
    combo.setAttribute('aria-activedescendant', current.id);
    if (current.offsetTop < menu.scrollTop) menu.scrollTop = current.offsetTop;
    else if (current.offsetTop + current.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = current.offsetTop + current.offsetHeight - menu.clientHeight;
    }
  }

  function positionPopup() {
    if (popup.hidden) return;
    const zoom = pageZoom(parent);
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? win.innerHeight);
    const trigger = stageRect(combo);
    const below = bottom / zoom - trigger.bottom;
    const above = trigger.top - top / zoom;
    const opensAbove = below < trigger.height && above > below;
    popup.toggleAttribute('data-above', opensAbove);
    popup.style.setProperty('--choice-available-height', `${Math.max(0, opensAbove ? above : below)}px`);
  }

  const resize = new ResizeObserver(positionPopup);
  resize.observe(body);
  resize.observe(holder);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  (viewport ?? win).addEventListener('resize', positionPopup, { signal });
  viewport?.addEventListener('scroll', positionPopup, { signal });

  function open(position) {
    if (combo.disabled) return;
    popup.hidden = false;
    positionPopup();
    combo.setAttribute('aria-expanded', 'true');
    if (position !== undefined) highlight(position);
    else {
      cursor = Math.max(0, selected);
      for (const row of rows) delete row.dataset.active;
      menu.scrollTop = selected < 0 ? 0 : Math.max(0, rows[selected].offsetTop - menu.clientHeight + rows[selected].offsetHeight);
    }
    syncScroll();
  }

  function close() {
    popup.hidden = true;
    combo.setAttribute('aria-expanded', 'false');
    combo.removeAttribute('aria-activedescendant');
  }

  function choose(position) {
    if (combo.disabled || popup.hidden) return;
    close();
    focusForKeyboard(combo);
    if (position === selected) return;
    selected = position;
    for (const [rowIndex, row] of rows.entries()) row.setAttribute('aria-selected', String(rowIndex === position));
    combo.textContent = options[position].name;
    onSelect(options[position]);
  }

  combo.addEventListener('click', () => popup.hidden ? open() : close(), { signal });
  combo.addEventListener('keydown', event => {
    combo.dataset.keyboard = '';
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (popup.hidden) open(selected < 0 && event.key === 'ArrowUp' ? rows.length - 1 : Math.max(0, selected));
        else highlight(cursor + (event.key === 'ArrowDown' ? 1 : -1));
        break;
      case 'Home':
      case 'End':
      case 'PageUp':
      case 'PageDown': {
        if (popup.hidden) break;
        event.preventDefault();
        const pageRows = Math.max(1, Math.floor(menu.clientHeight / rows[0].offsetHeight));
        highlight(event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : cursor + (event.key === 'PageDown' ? pageRows : -pageRows));
        break;
      }
      case 'Enter':
      case ' ':
        if (!popup.hidden) { event.preventDefault(); choose(cursor); }
        break;
      case 'Escape':
      case 'Tab':
        if (!popup.hidden) {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
          close();
        }
        break;
    }
  }, { signal });
  body.closest('dialog').addEventListener('pointerdown', event => {
    if (!popup.hidden && !holder.contains(event.target)) close();
  }, { signal });
  return { combo, positionPopup, lock(locked) {
    close();
    combo.disabled = locked;
  } };
}

/** Present same-session server achievement receipts. OK only acknowledges the visible receipt. */
export function mountLobbyAchievementNotices(view, {
  signal, getSelectableState, onFlip, onChoice, onAcknowledge, onClaimSelectable, onSelectableClaimed, onSelectableError,
  onIdle, returnFocus,
} = {}) {
  const controller = new AbortController();
  const visual = controller.signal;
  const doc = view.ownerDocument;
  const win = doc.defaultView;
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  const received = new WeakSet();
  const queue = [];
  let artwork;
  let modal;
  let current;
  let processing = false;
  let friendLabel = '';

  function slide(panel, to, duration, ease) {
    panel.slide?.abort();
    panel.slide = new AbortController();
    const from = panel.y;
    return animate(reduced.matches ? 0 : duration, AbortSignal.any([visual, panel.slide.signal]), progress => {
      panel.y = from + (to - from) * ease(progress);
      panel.dialog.style.transform = `translateY(${panel.y}%)`;
    });
  }

  function open(source) {
    const dialog = add(view, 'dialog', true);
    dialog.className = 'lobby-notice';
    dialog.tabIndex = -1;
    const title = add(dialog, 'h2', 'title');
    title.className = 'lobby-notice-title';
    const body = add(dialog, 'div');
    body.className = 'lobby-notice-body';
    const portrait = add(body, 'img');
    portrait.className = 'lobby-notice-portrait';
    portrait.src = source.portrait.src;
    portrait.alt = '';
    const copy = add(body, 'div');
    copy.className = 'lobby-notice-copy';
    const text = add(copy, 'div');
    text.className = 'lobby-notice-scroll';
    text.tabIndex = 0;
    const friend = add(text, 'p', 'friend');
    friend.hidden = true;
    const message = add(text, 'p', 'message');
    const choice = add(copy, 'div', 'choice-slot');
    const reward = add(body, 'div', 'reward');
    const actions = add(dialog, 'div');
    actions.className = 'lobby-notice-actions';
    const ok = add(actions, 'button', 'ok');
    ok.className = 'lobby-notice-ok';
    title.lang = 'en';
    ok.type = 'button';
    ok.lang = 'en';
    ok.textContent = 'OK';
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.setAttribute('aria-describedby', message.id);
    dialog.dataset.state = 'entering';
    ok.addEventListener('click', activateOK, { signal: visual });
    dialog.addEventListener('cancel', event => event.preventDefault(), { signal: visual });
    modal = { dialog, choice, text, title, message, friend, reward, ok, portrait, y: -108 };
    return modal;
  }

  function finishClose() {
    modal?.dialog.close();
    modal?.dialog.remove();
    modal = undefined;
  }

  function removeReceipt(receipt) {
    const index = queue.indexOf(receipt);
    if (index >= 0) queue.splice(index, 1);
  }

  function show(entering, focus = modal.ok) {
    const { dialog } = modal;
    let arrival;
    if (entering) {
      dialog.dataset.state = 'entering';
      openDialog(dialog);
      arrival = slide(modal, 0, 300, ratio => 1 - (1 - ratio) ** 2);
    } else {
      dialog.dataset.state = 'waiting';
      focusForKeyboard(focus);
    }
    return arrival;
  }

  function drawCardBack(source) {
    const card = add(modal.reward, 'div');
    card.className = 'lobby-achievement-card';
    const back = draw(card, source.back, source.back.x, source.back.y);
    return { card, back };
  }

  async function reveal(receipt, source, face, signal, { selected, shown = false } = {}) {
    const { dialog, reward } = modal;
    const { width, height } = source.card;
    const { backHoldMs, flipDurationMs, flipDegrees, showFaceAtDeg } = source.card.motion;
    reward.replaceChildren();
    const { card, back } = drawCardBack(source);
    const quantity = add(card, 'span', 'quantity');
    quantity.className = 'lobby-achievement-quantity';
    quantity.append('x');
    add(quantity, 'span').textContent = String(selected?.amount ?? receipt.amount);
    quantity.hidden = true;
    card.append(face);
    face.hidden = true;
    place(face, 0, 0, width, height);
    face.style.transform = 'scaleX(-1)';
    if (!await wait(reduced.matches || selected ? 0 : backHoldMs, signal)) return;
    if (!shown) {
      if (!current?.claiming) dialog.dataset.state = 'flipping';
      try { void Promise.resolve(onFlip?.(receipt, selected)).catch(() => {}); } catch { /* The receipt remains visible without audio. */ }
      const settled = await animate(reduced.matches ? 0 : flipDurationMs, signal, ratio => {
        const angle = ratio === 1 ? flipDegrees : flipDegrees * (1 - 2 ** (-10 * ratio));
        card.style.transform = `rotateY(${angle}deg)`;
        face.hidden = angle < showFaceAtDeg;
        back.hidden = !face.hidden;
      });
      if (!settled || signal.aborted) return;
    }
    card.style.transform = face.style.transform = '';
    back.hidden = true;
    face.hidden = false;
    quantity.hidden = (selected?.type ?? receipt.treasureType) === 5 || (selected?.amount ?? receipt.amount) === 1;
    if (!current?.claiming) dialog.dataset.state = 'ready';
  }

  async function showStaticNotice(entering, signal) {
    const { dialog, ok } = modal;
    ok.disabled = false;
    await show(entering);
    if (!signal.aborted) dialog.dataset.state = 'ready';
  }

  async function showSelectable(entry, source, choices, signal, entering) {
    const resumed = getSelectableState?.(entry.receipt);
    if (resumed === 'uncertain' || resumed === 'claiming' || resumed === 'unavailable') {
      await showClaimFailure(entry, resumed === 'unavailable' ? 'unavailable' : 'uncertain');
      return;
    }
    const { dialog, choice: choiceSlot, ok } = modal;
    drawCardBack(source);
    ok.disabled = true;
    entry.faces = new Map();
    entry.revealed = new Set();
    entry.choiceControl = rewardChoice(choiceSlot, choices, source.selectable.dropdown, signal, choice => {
      void selectReward(entry, source, choice, signal);
    });
    const { combo } = entry.choiceControl;
    await show(entering, combo);
    if (signal.aborted) return;
    entry.choiceControl.positionPopup();
    if (!entry.selection) dialog.dataset.state = 'ready';
  }

  async function selectReward(entry, source, choice, signal) {
    if (signal.aborted || entry.claiming || current !== entry) return;
    const { dialog, reward, ok } = modal;
    entry.preview?.abort();
    entry.preview = new AbortController();
    const preview = AbortSignal.any([signal, entry.preview.signal]);
    entry.selection = choice;
    dialog.dataset.selectionIndex = String(choice.index);
    dialog.dataset.selectionItemId = String(choice.itemId);
    dialog.dataset.state = 'selection-loading';
    ok.disabled = false;
    reward.replaceChildren();
    reward.setAttribute('aria-label', choice.name);
    drawCardBack(source);
    try { void Promise.resolve(onChoice?.(entry.receipt, choice)).catch(() => {}); } catch { /* A muted choice still stays selected. */ }
    if (!entry.faces.has(choice.index)) {
      const proof = { ...entry.receipt, treasureType: choice.type, itemId: choice.itemId, amount: choice.amount, slotType: choice.slotType };
      entry.faces.set(choice.index, makeFace(doc, source, proof, signal).catch(() => null));
    }
    const card = await entry.faces.get(choice.index);
    if (preview.aborted || current !== entry) return;
    if (!card) {
      entry.faces.delete(choice.index);
      if (!entry.claiming) dialog.dataset.state = 'ready';
      return;
    }
    const shown = entry.revealed.has(choice.index);
    entry.revealed.add(choice.index);
    await reveal(entry.receipt, source, card.face, preview, { selected: choice, shown });
  }

  async function showClaimFailure(entry, outcome) {
    const message = {
      retry: '無法領取獎勵。請重新選擇或重試。',
      unavailable: '這項獎勵目前無法領取。',
      uncertain: '無法確認獎勵是否已領取。請重新登入後查看。',
    }[outcome];
    if (outcome === 'retry') {
      const { dialog, ok } = modal;
      try {
        await onSelectableError?.(message, entry.alive);
      } finally {
        if (!entry.alive.aborted) {
          entry.claiming = false;
          entry.choiceControl.lock(false);
          ok.disabled = false;
          dialog.dataset.state = 'ready';
          focusForKeyboard(ok);
        }
      }
      return;
    }

    removeReceipt(entry.receipt);
    entry.revealLifetime.abort();
    try {
      if (modal.dialog.open) await closeNotice();
      else finishClose();
      if (!visual.aborted) await onSelectableError?.(message, visual);
    } finally {
      current = undefined;
      if (!visual.aborted) void advance();
    }
  }

  async function closeNotice() {
    modal.dialog.dataset.state = 'leaving';
    await slide(modal, -108, 150, ratio => Math.sin(Math.PI * ratio / 2));
    if (visual.aborted) return;
    finishClose();
    focusForKeyboard(returnFocus ?? view.querySelector('#lobby-title'));
  }

  async function claimSelectable(entry) {
    const { receipt, selection, alive, confirmation } = entry;
    if (!selection || entry.claiming || alive.aborted) return;
    entry.claiming = true;
    const { dialog, ok } = modal;
    dialog.dataset.state = 'claiming';
    ok.disabled = true;
    entry.choiceControl.lock(true);
    const startedAt = performance.now();
    let result;
    try {
      result = await onClaimSelectable(receipt, selection, { signal: alive });
    } catch (error) {
      if (alive.aborted) return;
      const retry = error?.kind === 'busy' || error?.kind === 'cancelled';
      const unavailable = error?.kind === 'lobby-reward-unavailable';
      await showClaimFailure(entry, retry ? 'retry' : unavailable ? 'unavailable' : 'uncertain');
      return;
    }
    if (alive.aborted) return;
    if (result?.achievementId !== receipt.achievementId || result.selectionIndex !== selection.index ||
        !Array.isArray(result.grants) || (selection.type === 1 && result.grants.length !== selection.amount) ||
        !result.grants.every(grant => grant.cardId === selection.itemId && Number.isSafeInteger(grant.inventoryId) && grant.inventoryId > 0) ||
        new Set(result.grants.map(({ inventoryId }) => inventoryId)).size !== result.grants.length) {
      await showClaimFailure(entry, 'uncertain');
      return;
    }
    removeReceipt(receipt);
    entry.revealLifetime.abort();
    await closeNotice();
    const delay = Math.max(0, confirmation.delayMs - (performance.now() - startedAt));
    if (!await wait(delay, visual)) return;
    // The original alert is scheduled after OK. Display it only after the matched physical grant has committed.
    try { await onSelectableClaimed?.({ receipt, choice: selection, name: selection.name, grants: result.grants }); }
    finally {
      current = undefined;
      if (!visual.aborted) void advance();
    }
  }

  async function advance() {
    if (processing || current || visual.aborted) return;
    processing = true;
    try {
      if (queue.length) artwork ??= loadArtwork(visual).catch(() => null);
      const source = artwork ? await artwork : null;
      while (!visual.aborted && queue.length) {
        sortNoticeList(queue);
        const receipt = queue[0];
        const presentable = source && (!isSelectableAchievement(receipt) || typeof onClaimSelectable === 'function');
        const card = presentable ? await makePresentation(doc, source, receipt, visual).catch(() => null) : null;
        if (visual.aborted) return;
        if (!card) {
          removeReceipt(receipt);
          continue;
        }
        const entering = !modal;
        const { dialog, choice, text, message, friend, reward, portrait, ok } = modal ?? open(source);
        const { achievementId, treasureType, itemId, amount, slotType } = receipt;
        Object.assign(dialog.dataset, { kind: receipt.kind, achievementId: String(achievementId) });
        delete dialog.dataset.questId;
        delete dialog.dataset.noticeType;
        for (const key of ['treasureType', 'itemId', 'amount', 'slotType']) delete dialog.dataset[key];
        delete dialog.dataset.selectionIndex;
        delete dialog.dataset.selectionItemId;
        choice.replaceChildren();
        const lobbyNotice = isLobbyNotice(receipt);
        const sale = lobbyNotice && receipt.noticeType === SALE_NOTICE;
        if (lobbyNotice) dialog.dataset.noticeType = String(receipt.noticeType);
        if (receipt.kind === 'achievement' || (lobbyNotice && !sale)) Object.assign(dialog.dataset, {
          treasureType: String(treasureType), itemId: String(itemId), amount: String(amount), slotType: String(slotType) });
        message.textContent = noticeMessage(receipt, source, card.caption, card).trim();
        text.scrollTop = 0;
        // Only the invitation sets NoticePanel._friendName; the Quest bonus and comebacks show it as well,
        // so they repeat the last invitation's friend over their own message (nothing before any invitation).
        if (lobbyNotice && receipt.noticeType === 8) friendLabel = receipt.friendName ?? '';
        friend.hidden = !lobbyNotice || ![8, 10, 11, 12].includes(receipt.noticeType) || !friendLabel;
        friend.textContent = friend.hidden ? '' : friendLabel;
        // NoticePanel _TITLE_SET: Record for the records, Present for a Quest present, the type's own otherwise.
        modal.title.textContent = lobbyNotice ? source.notices.titles[receipt.noticeType]
          : isQuestPresent(receipt) ? 'Present' : source.title.text;
        reward.replaceChildren();
        portrait.hidden = isNewAchievement(receipt);
        reward.hidden = isQuestPresent(receipt);
        if (!isNewAchievement(receipt) && !isQuestPresent(receipt) && !sale) {
          reward.setAttribute('role', 'img');
          const name = isSelectableAchievement(receipt) ? source.selectable.dropdown.prompt :
            treasureType !== 5 && amount > 1 ? `${card.name} ×${amount}` : card.name;
          reward.setAttribute('aria-label', name);
        } else {
          reward.removeAttribute('role');
          reward.removeAttribute('aria-label');
        }
        const revealLifetime = new AbortController();
        const alive = AbortSignal.any([visual, revealLifetime.signal]);
        current = { receipt, revealLifetime, alive };
        if (isAchievementReward(receipt) || (lobbyNotice && !sale)) {
          ok.disabled = false;
          show(entering);
          void reveal(receipt, source, card.face, alive);
        } else if (sale) {
          // LoginInfoImage.setSaleMode: the sale art and, above it, its discount label, with no treasure.
          const banner = add(reward, 'div');
          banner.className = 'lobby-achievement-sale';
          const image = add(banner, 'img');
          image.alt = '';
          image.src = card.artwork.src;
          const value = add(banner, 'span', 'sale-value');
          value.className = 'lobby-achievement-sale-value';
          value.textContent = card.value;
          void showStaticNotice(entering, alive);
        } else if (isQuestPresent(receipt)) {
          // setNewsMode with no treasure clip: the portrait and the message only.
          dialog.dataset.questId = String(receipt.questId);
          void showStaticNotice(entering, alive);
        } else if (isNewAchievement(receipt)) {
          const image = add(reward, 'img', 'challenge');
          image.alt = '';
          image.src = card.artwork.src;
          void showStaticNotice(entering, alive);
        } else {
          current.confirmation = source.selectable.confirmation;
          void showSelectable(current, source, card.choices, alive, entering);
        }
        return;
      }
      if (visual.aborted) return;
      if (modal) await closeNotice();
    } finally {
      processing = false;
    }
    if (visual.aborted) return;
    if (queue.length) void advance();
    else onIdle?.();
  }

  function activateOK() {
    if (!current || visual.aborted || modal.ok.disabled) return;
    if (isSelectableAchievement(current.receipt)) {
      void claimSelectable(current);
      return;
    }
    const { receipt, revealLifetime } = current;
    current = undefined;
    revealLifetime.abort();
    modal.ok.disabled = true;
    modal.dialog.dataset.state = 'loading';
    removeReceipt(receipt);
    if (!isSelectableAchievement(receipt)) onAcknowledge?.(receipt);
    void advance();
  }

  function dispose() {
    controller.abort();
    queue.length = 0;
    finishClose();
    signal?.removeEventListener('abort', dispose);
  }

  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  return {
    enqueue(receipts) {
      if (visual.aborted) return;
      let inserted = false;
      for (const receipt of receipts) {
        if (!isNotice(receipt) || received.has(receipt)) continue;
        received.add(receipt);
        const prior = queue.findIndex(row => row.achievementId === receipt.achievementId);
        if (isNewAchievement(queue[prior])) {
          // The superseded offer is never shown; leaving it pending would replay it on the next lobby entry.
          onAcknowledge?.(queue[prior]);
          queue[prior] = receipt;
        } else queue.push(receipt);
        sortNoticeList(queue);
        inserted = true;
      }
      if (inserted) void advance();
    },
    hasPending: () => !!(processing || modal || queue.length),
    dispose,
  };
}
