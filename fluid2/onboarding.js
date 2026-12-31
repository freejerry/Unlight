// RegistView as the Traditional Chinese build runs it: PreStory, then NameInput, AvatarStyleEditor and CardSelector
// inside RegistFrame over RegistBG, then the first TutorialView. The artwork is rendered from the original movies by
// tools/legacy-web/extract_regist_art.py; the Flex text fields, labels, selection outlines and avatar preview are
// drawn here as the original components draw them.
import { SessionError } from '/session.js';
import { decodeRegistrationInviteCode } from './friend-invite-code.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { renderLobbyAvatar } from './lobby-avatar.js';
import { playOnboardingPrestory } from './onboarding-prestory.js';
import { mountOnboardingTutorial } from './onboarding-tutorial.js';
import { getPreferences } from './preferences.js';
import { focusForKeyboard } from './input-focus.js';

const artPath = '/source-login/regist-art/';
const tutorialExitMs = 1500 / 1.7;
// BeTweenAS3 Sine.easeOut and Quad.easeIn.
const SINE_OUT = 'cubic-bezier(0.61, 1, 0.88, 1)';
const QUAD_IN = 'cubic-bezier(0.11, 0, 0.5, 0)';

// RegistView, NameInput, CardSelector and Player, CONFIG::LOCALE_TCN.
const TEXT = Object.freeze({
  tooShort: '最少需要3個字',
  ngWord: '虛擬人物名稱包含NG Word',
  unselected: '有未選擇的項目',
  nameTaken: '此名稱已存在。請輸入其他名稱',
  noCard: '未選擇卡片',
  nameUnusable: '此虛擬人物名無法使用。',
  inviteError: '邀請Code error',
  nameHelp: '請輸入名字。（3個字以上）',
  codeHelp: '請輸入招待碼',
  codeLabel: '招待碼',
  cardHelp: '請選擇一張卡片。',
});
// CardSelector.card1ClickHandler … card5ClickHandler. Stats match the fixed Lv. 1 cards in deck-characters.json.
const STARTER_CARDS = [
  { id: 1, name: '艾伯李斯特', hp: 8, atk: 4, def: 5, intro: '雄心壯志，智勇雙全的帝國騎士。' },
  { id: 21, name: '古魯瓦爾多', hp: 7, atk: 5, def: 5, intro: '受毀滅衝動所控制的黑暗王子。' },
  { id: 31, name: '阿貝爾', hp: 7, atk: 6, def: 4, intro: '追求力量，流浪世界的劍聖之子。' },
  { id: 101, name: '雪莉', hp: 10, atk: 3, def: 4, intro: '存在於黑暗裡的不滅人偶' },
  { id: 111, name: '艾茵', hp: 7, atk: 5, def: 6, intro: '為了奪回失去的光明而戰的異界少女' },
];
// AvatarStyleEditor.TYPE_LABEL_NAME.
const TYPE_LABELS = ['Body', 'Eyes', 'Mouth', 'Hair'];
// Messages for states the original has no counterpart for: a reply that never comes or a lost connection.
const failureMessages = {
  'avatar-name-uncertain': '尚未確認名稱是否可用。請重新整理並登入後再試。',
  'avatar-create-uncertain': '尚未確認角色是否已建立。請重新整理並登入後再試。',
  'avatar-registration-unavailable': '目前無法建立角色。請重新整理並登入後再試。',
  'avatar-tutorial-uncertain': '角色已建立。請重新整理並登入以讀取角色資料。',
  'regist-art-unavailable': '暫時無法讀取建立角色的畫面。請重新整理後再試。',
};
// Kept for the case where an authored tutorial chapter cannot open.
const chapters = [
  ['任務', '探索時，在任務地圖選擇區域並搜尋。取得任務後，打開任務卡、選擇牌組，再進入關卡。'],
  ['戰鬥', '每回合依序進行移動、攻擊與防禦。選擇手牌後確認操作。攻防的擲骰結果會影響造成的傷害。'],
  ['進入大廳', '準備好後，進入大廳查看剛建立的角色與任務資料。'],
];

const EDIT_NAME = 1;
const EDIT_AVATAR = 2;
const EDIT_CARD = 3;
const REGISTRATION = 4;
const STEPS = { [EDIT_NAME]: 'name', [EDIT_AVATAR]: 'appearance', [EDIT_CARD]: 'starter', [REGISTRATION]: 'registering' };

function place(node, { x, y, width, height }) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return node;
}

function art(document, layer, className = '') {
  const image = document.createElement('img');
  image.alt = '';
  image.draggable = false;
  if (className) image.className = className;
  image.src = artPath + layer.file;
  return place(image, layer);
}

function fade(node, from, to, duration, easing = SINE_OUT, delay = 0) {
  node.style.opacity = String(to);
  if (typeof node.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  return node.animate([{ opacity: from }, { opacity: to }], { duration, easing, delay, fill: 'backwards' });
}

function starterCardInfo(document, { name, hp, atk, def, intro }) {
  const info = document.createElement('div');
  info.className = 'regist-card-info';
  info.style.opacity = '0';
  info.setAttribute('aria-hidden', 'true');
  info.innerHTML = `
    <div class="regist-card-lettering">
      <h3 class="regist-card-name"></h3>
      <dl class="regist-card-stats">
        <div><dt>HP</dt><dd></dd></div>
        <div><dt>ATK</dt><dd></dd></div>
        <div><dt>DEF</dt><dd></dd></div>
      </dl>
      <p class="regist-card-intro"></p>
    </div>`;
  info.querySelector('.regist-card-name').textContent = name;
  info.querySelector('.regist-card-intro').textContent = intro;
  const stats = [hp, atk, def];
  info.querySelectorAll('dd').forEach((element, index) => { element.textContent = stats[index]; });
  return info;
}

/** A SimpleButton from its rendered states: an invisible hit button over up, over and down artwork. */
function simpleButton(document, definition, { id, label, flow = false }) {
  const holder = document.createElement('div');
  holder.className = 'regist-button';
  const button = place(document.createElement('button'), {
    x: definition.hit[0], y: definition.hit[1], width: definition.hit[2], height: definition.hit[3],
  });
  button.type = 'button';
  if (id) button.id = id;
  button.setAttribute('aria-label', label);
  const states = document.createElement('div');
  states.className = 'regist-button-art';
  for (const state of ['up', 'over', 'down']) {
    const layer = definition.states[state];
    if (!layer) continue;
    const image = art(document, layer);
    image.dataset.buttonState = state;
    states.append(image);
  }
  if (flow) {
    for (const element of [button, ...states.children]) {
      element.style.removeProperty('left');
      element.style.removeProperty('top');
    }
  }
  holder.append(button, states);
  return { holder, button };
}

export function mountOnboarding(host, { session, onComplete, onAlert, onTutorialStart, onTutorialFinish }) {
  const controller = new AbortController();
  const { signal } = controller;
  const document = host.ownerDocument;
  const root = document.createElement('section');
  root.id = 'onboarding';
  root.dataset.step = 'story';
  root.setAttribute('aria-labelledby', 'onboarding-title');
  root.innerHTML = `
    <h1 id="onboarding-title" class="sr-only" tabindex="-1">建立角色</h1>
    <div class="regist-bg" aria-hidden="true" hidden></div>
    <div class="regist-card" hidden>
      <div class="regist-scene-heading" aria-hidden="true"></div>
      <div class="regist-card-buttons" role="radiogroup" aria-label="起始角色卡"></div>
      <div class="regist-card-details">
        <div class="regist-card-portraits" aria-hidden="true"></div>
        <div class="regist-card-infos"></div>
      </div>
    </div>
    <div class="regist-prestory"></div>
    <div class="regist-chrome" hidden>
      <div class="regist-frame" aria-hidden="true"><div class="regist-frame-steps"></div></div>
      <nav class="regist-footer" aria-label="創角操作"></nav>
    </div>
    <form class="regist-name" autocomplete="off" novalidate hidden>
      <div class="regist-scene-heading" aria-hidden="true"></div>
      <div class="regist-name-fields">
        <div class="regist-name-entry">
          <label for="onboarding-name" class="regist-name-label"><span class="sr-only">角色名稱</span></label>
          <input id="onboarding-name" type="text" maxlength="12" spellcheck="false" autocomplete="off">
        </div>
        <div class="regist-name-invite">
          <label for="onboarding-code" class="regist-code-label">${TEXT.codeLabel}</label>
          <input id="onboarding-code" type="text" maxlength="12" spellcheck="false" autocomplete="off" autocapitalize="characters">
        </div>
      </div>
    </form>
    <div class="regist-avatar" hidden>
      <div class="regist-scene-heading" aria-hidden="true"></div>
      <div class="regist-avatar-preview" aria-hidden="true"></div>
      <div class="regist-avatar-picker">
        <div class="regist-avatar-types" role="tablist" aria-label="部位"></div>
        <div class="regist-avatar-items" role="radiogroup"></div>
        <span class="regist-avatar-type-outline" aria-hidden="true" hidden></span>
        <span class="regist-avatar-item-outline" aria-hidden="true" hidden></span>
        <div class="regist-avatar-icons" aria-hidden="true"></div>
        <span class="regist-avatar-type-label" aria-hidden="true">none</span>
      </div>
    </div>
    <div class="regist-guidance" hidden>
      <h2 id="onboarding-chapter-title"></h2>
      <p id="onboarding-chapter-copy"></p>
      <div class="onboarding-actions">
        <button id="onboarding-tutorial-skip" type="button">略過教學</button>
        <button class="onboarding-primary" id="onboarding-tutorial-next" type="button">下一段</button>
      </div>
    </div>
    <p id="onboarding-status" class="sr-only" role="status" aria-atomic="true"></p>`;
  host.replaceChildren(root);

  const find = selector => root.querySelector(selector);
  const status = find('#onboarding-status');
  const prestoryHolder = find('.regist-prestory');
  const bg = find('.regist-bg');
  const chrome = find('.regist-chrome');
  const frameHolder = find('.regist-frame');
  const footer = find('.regist-footer');
  const nameScene = find('.regist-name');
  const name = find('#onboarding-name');
  const code = find('#onboarding-code');
  const avatarScene = find('.regist-avatar');
  const cardScene = find('.regist-card');
  const guidance = find('.regist-guidance');
  const options = session.avatarRegistrationOptions;
  const partGroups = options?.partGroups ?? [[], [], [], []];

  let manifest;
  let registState = 0;
  let alreadyState = 0;
  let invitedCode = '';
  let busy = false;
  let receipt;
  let chapter = 0;
  let movieLifetime;
  let completed = false;
  const frame = {};
  const avatar = {
    selectedType: -1,
    // AvatarStyleEditor: body part 1 is chosen from the start; the preview shows the first body.
    selected: [1, -1, -1, -1],
    selectedIndex: [0, -1, -1, -1],
    outlinePoints: [[468, 232], [0, 0], [0, 0], [0, 0]],
    categories: [],
    items: [],
    icons: [[], [], [], []],
    preview: null,
  };
  const card = { selected: -1, buttons: [], portraits: [], infos: [] };

  function announce(message) {
    status.textContent = message;
  }

  function alert(kind, message, focus) {
    announce(message);
    onAlert?.(kind, 'Error', message, focus);
  }

  function failure(error, fallback) {
    const kind = error instanceof SessionError && Object.hasOwn(failureMessages, error.kind) ? error.kind : fallback;
    alert(kind, failureMessages[kind]);
  }

  // RegistView.registState: going back keeps how far the player has been for the Next arrow.
  function setRegistState(next) {
    const previous = registState;
    registState = next;
    alreadyState = Math.max(alreadyState, next);
    if (previous !== next) changeScene(previous);
  }

  function updateArrows() {
    frame.prev.holder.hidden = registState === EDIT_NAME;
    frame.next.holder.hidden = !(registState !== EDIT_CARD && alreadyState > registState);
  }

  function setPhase(phase) {
    for (const [index, mark] of frame.marks.entries()) {
      mark.en.hidden = index !== phase;
      mark.dis.hidden = index === phase;
    }
  }

  function showScene(scene, duration = 200) {
    scene.hidden = false;
    fade(scene, 0, 1, duration);
  }

  function hideScene(scene) {
    const animation = fade(scene, Number(getComputedStyle(scene).opacity), 0, 150);
    const done = () => { if (scene.style.opacity === '0') scene.hidden = true; };
    if (animation) animation.finished.then(done, () => {});
    else done();
  }

  function changeScene(previous) {
    const scenes = { [EDIT_NAME]: nameScene, [EDIT_AVATAR]: avatarScene, [EDIT_CARD]: cardScene };
    if (scenes[previous]) hideScene(scenes[previous]);
    root.dataset.step = STEPS[registState] ?? root.dataset.step;
    if (registState === EDIT_NAME) {
      updateArrows();
      setPhase(0);
      showScene(nameScene);
      focusForKeyboard(name);
    } else if (registState === EDIT_AVATAR) {
      updateArrows();
      showScene(avatarScene);
      setPhase(1);
    } else if (registState === EDIT_CARD) {
      updateArrows();
      setPhase(2);
      resetCards();
      showScene(cardScene);
    } else if (registState === REGISTRATION) {
      void register();
    }
  }

  // ---- PreStory -------------------------------------------------------------------------------------------------

  let stopStory;
  let storyEnded = false;

  function endStory() {
    if (storyEnded || signal.aborted) return;
    storyEnded = true;
    stopStory?.();
    stopStory = null;
    prestoryHolder.querySelector('.regist-skip')?.setAttribute('inert', '');
    const leaving = fade(prestoryHolder, 1, 0, 1000);
    const remove = () => prestoryHolder.remove();
    if (leaving) leaving.finished.then(remove, remove);
    else remove();
    bg.hidden = false;
    fade(bg, 0, 1, 3000);
    showScene(chrome, 2000);
    setRegistState(EDIT_NAME);
  }

  // ---- NameInput ------------------------------------------------------------------------------------------------

  // TextInput.restrict: the name refuses spaces, double quotes and commas; the invitation code 0-9 and A-Z but O.
  function restrict(input, allowed) {
    const clean = () => {
      const value = [...input.value].filter(allowed).join('');
      if (value !== input.value) input.value = value;
    };
    input.addEventListener('input', event => { if (!event.isComposing) clean(); }, { signal });
    input.addEventListener('compositionend', clean, { signal });
  }
  restrict(name, char => !' 　",'.includes(char));
  restrict(code, char => /^[0-9A-NP-Z]$/.test(char));

  // NameInput.enterHandler: Enter in the name field or the OK button; an empty name does nothing.
  function enterName() {
    invitedCode = code.value;
    if (name.value !== '') nameOk();
  }

  // RegistView.nameOk.
  function nameOk() {
    if (busy) return;
    const value = name.value;
    if (value.length < 3) {
      alert('avatar-name-invalid', TEXT.tooShort, name);
      return;
    }
    if (value.includes('***')) {
      alert('avatar-name-invalid', TEXT.ngWord, name);
      return;
    }
    if (invitedCode.length === 0 || invitedPlayerId() > 0) void checkName(value);
  }

  // Player.invitedPID: an invalid code shows its alert each time it is read.
  function invitedPlayerId() {
    const result = decodeRegistrationInviteCode(invitedCode, session.playerId);
    if (result.alert) onAlert?.('invite-code-invalid', 'Invite code error', TEXT.inviteError, code);
    return result.playerId;
  }

  async function checkName(value) {
    busy = true;
    try {
      await session.checkAvatarName(value, { signal });
      if (signal.aborted) return;
      busy = false;
      setRegistState(EDIT_AVATAR);
    } catch (error) {
      busy = false;
      if (signal.aborted) return;
      if (error?.kind === 'avatar-name-taken') alert('avatar-name-taken', TEXT.nameTaken, name);
      else if (error?.kind === 'avatar-name-invalid') alert('avatar-name-invalid', TEXT.nameUnusable, name);
      else failure(error, 'avatar-registration-unavailable');
    }
  }

  nameScene.addEventListener('submit', event => event.preventDefault(), { signal });
  name.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      enterName();
    }
  }, { signal });
  // A plain TextInput: Enter in the code field does nothing.
  code.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); }, { signal });

  // ---- AvatarStyleEditor ------------------------------------------------------------------------------------------

  function updateTypeButton() {
    const typeOutline = find('.regist-avatar-type-outline');
    const itemOutline = find('.regist-avatar-item-outline');
    const label = find('.regist-avatar-type-label');
    if (avatar.selectedType === -1) {
      typeOutline.hidden = true;
      itemOutline.hidden = true;
      avatar.items.forEach(({ holder }) => { holder.hidden = true; });
      label.textContent = 'none';
      return;
    }
    typeOutline.hidden = false;
    updateItemButton();
    label.textContent = TYPE_LABELS[avatar.selectedType];
  }

  function updateItemButton() {
    const type = avatar.selectedType;
    avatar.icons.forEach((icons, index) => {
      icons.forEach(icon => { icon.hidden = index !== type; });
    });
    avatar.items.forEach(({ holder, button }, index) => {
      const part = partGroups[type]?.[index];
      holder.hidden = part === undefined;
      button.dataset.part = part === undefined ? '' : String(part);
      button.setAttribute('aria-label', part === undefined ? '' : String(part));
      button.setAttribute('aria-checked', String(part !== undefined && avatar.selected[type] === part));
    });
    const outline = find('.regist-avatar-item-outline');
    if (avatar.selected[type] === -1) outline.hidden = true;
    else {
      const [x, y] = avatar.outlinePoints[type];
      outline.style.left = `${x - 1}px`;
      outline.style.top = `${y - 1}px`;
      outline.hidden = false;
    }
  }

  function selectType(index) {
    avatar.selectedType = index;
    const outline = find('.regist-avatar-type-outline');
    // The outline is drawn at the clicked button's x, with a 2 px line around (0, 138, 63, 47).
    outline.style.left = `${manifest.parts.categories[index].origin[0] - 1}px`;
    avatar.categories.forEach(({ button }, other) => button.setAttribute('aria-selected', String(other === index)));
    find('.regist-avatar-items').setAttribute('aria-label', TYPE_LABELS[index]);
    updateTypeButton();
  }

  function selectItem(index) {
    const type = avatar.selectedType;
    const part = partGroups[type]?.[index];
    if (type === -1 || part === undefined) return;
    avatar.selected[type] = part;
    avatar.outlinePoints[type] = [...manifest.parts.items[index].origin];
    updateItemButton();
    if (avatar.selectedIndex[type] !== index) {
      avatar.selectedIndex[type] = index;
      updateAvatar();
    }
  }

  // AvatarStyleEditor.updateAvatar: the new parts go on top at once; the previous preview fades out after 280 ms.
  function updateAvatar() {
    const holder = find('.regist-avatar-preview');
    const ids = avatar.selectedIndex.map((index, type) => partGroups[type]?.[index]).filter(id => id !== undefined);
    const canvas = document.createElement('canvas');
    canvas.className = 'regist-avatar-canvas';
    const previous = avatar.preview;
    avatar.preview = canvas;
    holder.append(canvas);
    void renderLobbyAvatar(canvas, ids, { signal, arrival: 'none' }).catch(() => {});
    if (previous) {
      const leaving = fade(previous, 1, 0, 250, SINE_OUT, 280);
      const remove = () => previous.remove();
      if (leaving) leaving.finished.then(remove, remove);
      else remove();
    }
  }

  function styleOk() {
    if (avatar.selected.every(id => id !== -1)) setRegistState(EDIT_CARD);
    else alert('avatar-starter-invalid', TEXT.unselected);
  }

  // ---- CardSelector -----------------------------------------------------------------------------------------------

  function textOn(index) {
    for (let i = 0; i < card.portraits.length; i += 1) {
      const target = i === index ? 1 : 0;
      card.infos[i].setAttribute('aria-hidden', String(i !== index));
      for (const node of [card.portraits[i], card.infos[i]]) {
        const current = Number(getComputedStyle(node).opacity);
        fade(node, current, target, 100, QUAD_IN);
      }
    }
  }

  function resetCards() {
    // CardSelector.getShowThread clears the choice and fades the details out.
    card.selected = -1;
    card.buttons.forEach(({ button }) => {
      button.disabled = false;
      button.setAttribute('aria-checked', 'false');
    });
    textOn(-1);
  }

  function selectCard(index) {
    card.buttons.forEach(({ button }, other) => {
      const selected = other === index;
      button.disabled = selected;
      button.setAttribute('aria-checked', String(selected));
    });
    textOn(index);
    card.portraits.forEach((portrait, other) => { portrait.hidden = other !== index; });
    card.selected = STARTER_CARDS[index].id;
  }

  function cardOk() {
    if (card.selected === -1) alert('avatar-starter-invalid', TEXT.noCard);
    else setRegistState(REGISTRATION);
  }

  // RegistView.registration: Lobby CS10 with the name, the chosen parts, the card and Player.invitedPID.
  async function register() {
    busy = true;
    const partIds = avatar.selected.filter(id => id !== -1);
    try {
      receipt = await session.createAvatar({
        name: name.value, partIds, cardId: card.selected, invitedPlayerId: invitedPlayerId(),
      }, { signal });
      if (signal.aborted) return;
      if (!Number.isSafeInteger(receipt?.avatarId) || receipt.avatarId <= 0 || receipt.name !== name.value) {
        throw new SessionError('avatar-create-uncertain');
      }
    } catch (error) {
      busy = false;
      if (signal.aborted) return;
      if (error?.kind === 'avatar-create-rejected') {
        // Player.STATE_REGIST after a refused CS10: the name is taken; back to NameInput.
        alert('avatar-name-taken', TEXT.nameTaken, name);
        setRegistState(EDIT_NAME);
      } else failure(error, 'avatar-registration-unavailable');
      return;
    }
    // RegistView.hide: RegistBG and RegistFrame leave without a tween; exit fades the BGM under the tutorial.
    bg.hidden = true;
    chrome.hidden = true;
    await enterTutorial();
  }

  // ---- RegistFrame ------------------------------------------------------------------------------------------------

  function okClick() {
    if (busy) return;
    if (registState === EDIT_NAME) enterName();
    else if (registState === EDIT_AVATAR) styleOk();
    else if (registState === EDIT_CARD) cardOk();
  }

  function prevClick() {
    if (busy || registState <= EDIT_NAME || registState > EDIT_CARD) return;
    setRegistState(registState - 1);
  }

  function nextClick() {
    if (busy) return;
    if (registState === EDIT_NAME) nameOk();
    else if (registState < EDIT_CARD) setRegistState(registState + 1);
  }

  // ---- Tutorial -------------------------------------------------------------------------------------------------

  function showChapter() {
    const [heading, content] = chapters[chapter];
    const last = chapter === chapters.length - 1;
    find('#onboarding-chapter-title').textContent = heading;
    find('#onboarding-chapter-copy').textContent = content;
    root.dataset.chapter = String(chapter + 1);
    tutorialNext.textContent = last ? '進入大廳' : '下一段';
    tutorialSkip.hidden = last;
    root.dataset.step = 'tutorial';
    guidance.hidden = false;
    focusForKeyboard(tutorialNext);
  }

  function showGuidance(chapterNumber, reason) {
    movieLifetime?.abort();
    delete root.dataset.tutorialMode;
    root.setAttribute('aria-labelledby', 'onboarding-title');
    chapter = chapterNumber - 1;
    showChapter();
    if (reason === 'progress') announce('暫時無法記錄教學進度。');
  }

  function showMovie(chapterIndex) {
    movieLifetime?.abort();
    movieLifetime = new AbortController();
    const lifetime = AbortSignal.any([signal, movieLifetime.signal]);
    guidance.hidden = true;
    root.dataset.step = 'tutorial';
    root.dataset.chapter = String(chapterIndex);
    root.dataset.tutorialMode = 'authored';
    root.setAttribute('aria-labelledby', 'onboarding-tutorial-title');
    mountOnboardingTutorial(root, {
      chapter: chapterIndex,
      signal: lifetime,
      onEnter: chapterIndex ? () => session.recordAvatarTutorialChapter(chapterIndex, { signal: lifetime }) : undefined,
      onNext: () => {
        if (lifetime.aborted) return;
        if (chapterIndex < 3) showMovie(chapterIndex + 1);
        else finish(true);
      },
      onUnavailable: reason => {
        if (!lifetime.aborted) showGuidance(Math.max(1, chapterIndex), reason);
      },
    });
  }

  async function enterTutorial() {
    root.dataset.step = 'registering';
    try {
      const entered = await session.enterAvatarTutorial({ signal });
      if (signal.aborted) return;
      const published = session.initialData?.avatar;
      if (entered?.id !== receipt.avatarId || entered.name !== receipt.name || published?.id !== receipt.avatarId
          || published.name !== receipt.name || session.initialData.registration) {
        throw new SessionError('avatar-tutorial-uncertain');
      }
    } catch (error) {
      if (!signal.aborted) failure(error, 'avatar-tutorial-uncertain');
      return;
    }
    showMovie(0);
    onTutorialStart?.();
  }

  function finish(fromMovie = false) {
    if (completed || signal.aborted) return;
    completed = true;
    const complete = () => {
      if (!signal.aborted) onComplete(session, receipt);
    };
    if (!fromMovie) return complete();
    onTutorialFinish?.();
    // TutorialView and AvatarView fade in series behind the separate movie.
    const timer = window.setTimeout(complete, tutorialExitMs);
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  }

  const tutorialNext = find('#onboarding-tutorial-next');
  const tutorialSkip = find('#onboarding-tutorial-skip');
  tutorialSkip.addEventListener('click', () => finish(), { signal });
  tutorialNext.addEventListener('click', () => {
    if (chapter === chapters.length - 1) finish();
    else {
      chapter += 1;
      showChapter();
    }
  }, { signal });

  // ---- Assembly ---------------------------------------------------------------------------------------------------

  function build() {
    const layers = manifest;
    const backdrop = art(document, layers.bg);
    bg.append(backdrop);
    bg.style.setProperty('--regist-backdrop', `url("${backdrop.src}")`);

    const skip = simpleButton(document, layers.prestory.skip, { id: 'onboarding-skip', label: 'Skip' });
    skip.holder.classList.add('regist-skip');
    // The illustration and the Skip hit target are placed in the responsive frame.
    skip.button.removeAttribute('style');
    for (const image of skip.holder.querySelectorAll('img')) image.removeAttribute('style');
    prestoryHolder.append(skip.holder);
    skip.button.addEventListener('click', endStory, { signal });

    const frameBase = art(document, layers.frame.base, 'regist-frame-base');
    const frameSteps = find('.regist-frame-steps');
    frameHolder.prepend(frameBase);
    frameSteps.style.setProperty('--regist-frame-art', `url("${frameBase.src}")`);
    frame.marks = ['phase_a', 'phase_b', 'phase_c'].map(key => {
      const en = art(document, layers.frame.marks[key].en);
      const dis = art(document, layers.frame.marks[key].dis);
      frameSteps.append(en, dis);
      return { en, dis };
    });
    frame.prev = simpleButton(document, layers.frame.prev, { id: 'onboarding-back', label: 'Back', flow: true });
    frame.next = simpleButton(document, layers.frame.next, { id: 'onboarding-next', label: 'Next', flow: true });
    frame.ok = simpleButton(document, layers.frame.ok, { id: 'onboarding-ok', label: 'OK', flow: true });
    frame.prev.holder.classList.add('regist-frame-back');
    frame.next.holder.classList.add('regist-frame-next');
    frame.ok.holder.classList.add('regist-frame-ok');
    footer.append(frame.prev.holder, frame.ok.holder, frame.next.holder);
    frame.prev.button.addEventListener('click', prevClick, { signal });
    frame.next.button.addEventListener('click', nextClick, { signal });
    frame.ok.button.addEventListener('click', okClick, { signal });
    setPhase(0);
    frame.prev.holder.hidden = true;
    frame.next.holder.hidden = true;

    nameScene.style.setProperty('--regist-scene-art', `url("${artPath}${layers.name.file}")`);
    avatarScene.style.setProperty('--regist-scene-art', `url("${artPath}${layers.avatar.file}")`);
    layers.parts.categories.forEach((definition, index) => {
      const button = simpleButton(document, definition, { label: TYPE_LABELS[index] });
      button.button.setAttribute('role', 'tab');
      button.button.dataset.type = String(index);
      button.button.addEventListener('click', () => selectType(index), { signal });
      find('.regist-avatar-types').append(button.holder);
      avatar.categories.push(button);
    });
    layers.parts.items.forEach((definition, index) => {
      const button = simpleButton(document, definition, { label: '' });
      button.button.setAttribute('role', 'radio');
      button.button.dataset.index = String(index);
      button.holder.hidden = true;
      button.button.addEventListener('click', () => selectItem(index), { signal });
      find('.regist-avatar-items').append(button.holder);
      avatar.items.push(button);
    });
    // AvatarPartIcon: half-size icons 8 px right of and 20 px below each list button.
    const icons = find('.regist-avatar-icons');
    partGroups.forEach((group, type) => group.forEach((id, index) => {
      const slot = layers.parts.items[index];
      if (!slot) return;
      const icon = document.createElement('img');
      icon.alt = '';
      icon.draggable = false;
      icon.className = 'regist-avatar-icon';
      icon.src = `/source-login/assets/starter-parts/${id}`;
      icon.style.left = `${slot.origin[0] + 8}px`;
      icon.style.top = `${slot.origin[1] + 20}px`;
      icon.hidden = true;
      icons.append(icon);
      avatar.icons[type].push(icon);
    }));
    updateAvatar();

    cardScene.style.setProperty('--regist-scene-art', `url("${artPath}${layers.card.base.file}")`);
    STARTER_CARDS.forEach((starter, index) => {
      const button = simpleButton(document, layers.card.buttons[index], { label: starter.intro, flow: true });
      button.button.setAttribute('role', 'radio');
      button.button.dataset.card = String(starter.id);
      button.button.addEventListener('click', () => selectCard(index), { signal });
      find('.regist-card-buttons').append(button.holder);
      card.buttons.push(button);
      const portrait = art(document, { ...layers.chara[index], file: `starter-portrait-${starter.id}.webp` }, 'regist-card-portrait');
      portrait.hidden = true;
      portrait.style.opacity = '0';
      find('.regist-card-portraits').append(portrait);
      card.portraits.push(portrait);
      const info = starterCardInfo(document, starter);
      find('.regist-card-infos').append(info);
      card.infos.push(info);
    });

    // BaseScene.updateHelp: NameInput as a whole and its code field; CardSelector as a whole.
    attachFlexComponentToolTips(root, {
      stage: root,
      rules: [
        ['#onboarding-code, .regist-code-label', TEXT.codeHelp],
        ['.regist-name > :not(.sr-only)', TEXT.nameHelp],
        ['.regist-card *', TEXT.cardHelp],
      ],
      enabled: () => getPreferences().toolTip && !document.querySelector('dialog[open]'),
      signal,
    });
  }

  void (async () => {
    try {
      const response = await fetch(`${artPath}index.json`, { signal });
      if (!response.ok) throw new Error('Registration artwork unavailable');
      manifest = await response.json();
      if (signal.aborted) return;
      build();
    } catch {
      if (!signal.aborted) alert('regist-art-unavailable', failureMessages['regist-art-unavailable']);
      return;
    }
    if (!session.initialData?.registration || session.avatarRegistrationState !== 'available' || !options) {
      alert('avatar-registration-unavailable', failureMessages['avatar-registration-unavailable']);
      return;
    }
    stopStory = playOnboardingPrestory(prestoryHolder, { signal, onEnd: endStory });
  })();

  return () => {
    controller.abort();
    root.remove();
  };
}
