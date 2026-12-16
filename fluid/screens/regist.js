// Character creation (RegistView's NameInput, AvatarStyleEditor and CardSelector) as one responsive stepper.
import { SessionError } from '/session.js';
import { renderLobbyAvatar } from '/source-login/lobby-avatar.js';
import { decodeRegistrationInviteCode } from '/source-login/friend-invite-code.js';
import { h } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog, busy } from '../lib/dialog.js';

const ART = '/source-login/regist-art/';
const TEXT = Object.freeze({
  tooShort: '最少需要3個字',
  ngWord: '虛擬人物名稱包含NG Word',
  unselected: '有未選擇的項目',
  nameTaken: '此名稱已存在。請輸入其他名稱',
  noCard: '未選擇卡片',
  nameUnusable: '此虛擬人物名無法使用。',
  inviteError: '邀請Code error',
});
const STARTERS = [
  { id: 1, art: 'chara-a.png', intro: '雄心壯志，智勇雙全的帝國騎士。' },
  { id: 21, art: 'chara-b.png', intro: '受毀滅衝動所控制的黑暗王子。' },
  { id: 31, art: 'chara-c.png', intro: '追求力量，流浪世界的劍聖之子。' },
  { id: 101, art: 'chara-d.png', intro: '存在於黑暗裡的不滅人偶' },
  { id: 111, art: 'chara-e.png', intro: '為了奪回失去的光明而戰的異界少女' },
];
const TYPES = [
  { label: 'Body', name: '身體' }, { label: 'Eyes', name: '眼睛' }, { label: 'Mouth', name: '嘴巴' }, { label: 'Hair', name: '頭髮' },
];
const STEPS = [
  { key: 'name', title: 'ENTER NAME', label: '輸入名字', hint: '請輸入名字。（3個字以上）' },
  { key: 'avatar', title: 'CREATE AVATAR', label: '創建虛擬人物', hint: '決定虛擬人物的樣貌　請點選種類選擇零部件' },
  { key: 'card', title: 'SELECT CARD', label: '選擇人物卡片', hint: '請選擇一同啟程的1名戰士' },
];

export function mountRegist(host, { signal, app }) {
  const session = app.session;
  const options = session.avatarRegistrationOptions;
  playScene('title');
  const partGroups = options?.partGroups ?? [[], [], [], []];
  const cardIds = new Set(options?.cardIds ?? STARTERS.map(card => card.id));
  const starters = STARTERS.filter(card => cardIds.has(card.id));
  const chosen = { name: '', code: '', parts: [partGroups[0][0] ?? -1, -1, -1, -1], card: -1, type: 0 };
  let step = 0;
  let reached = 0;
  let working = false;

  const stepper = h('ol.regist-steps', { 'aria-label': '建立角色步驟' }, STEPS.map((s, index) => h('li', { dataset: { index } },
    h('button', { type: 'button', on: { click: () => { if (index <= reached && !working) show(index); } } },
      h('span.regist-step-no.display', null, `0${index + 1}`), h('span', null, s.label)))));
  const heading = h('h1.regist-title.display');
  const hint = h('p.regist-hint');
  const body = h('div.regist-body');
  const backButton = h('button.btn.ghost.regist-back', { type: 'button', on: { click: () => { if (step > 0 && !working) { sound('back'); show(step - 1); } } } }, '✤ Back');
  const okButton = h('button.btn.primary.regist-ok', { type: 'button', on: { click: () => next() } }, 'OK');
  const root = h('section.screen.regist', null,
    h('div.regist-bg', { 'aria-hidden': 'true' }),
    h('header.regist-head', null, heading, hint),
    stepper, body,
    h('footer.regist-foot', null, backButton, okButton));
  host.append(root);
  signal.addEventListener('abort', () => { root.dataset.leaving = ''; setTimeout(() => root.remove(), 400); }, { once: true });

  // ---- Name ---------------------------------------------------------------------------------------------------
  const nameInput = h('input.input.regist-name-input', { type: 'text', maxLength: 12, spellcheck: false, autocomplete: 'off', 'aria-label': '角色名稱' });
  const codeInput = h('input.input', { type: 'text', maxLength: 12, spellcheck: false, autocomplete: 'off', autocapitalize: 'characters', 'aria-label': '招待碼' });
  const restrict = (input, allowed) => {
    const clean = () => { const value = [...input.value].filter(allowed).join(''); if (value !== input.value) input.value = value; };
    input.addEventListener('input', event => { if (!event.isComposing) clean(); });
    input.addEventListener('compositionend', clean);
  };
  restrict(nameInput, char => !' 　",'.includes(char));
  restrict(codeInput, char => /^[0-9A-NP-Z]$/.test(char.toUpperCase()));
  codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase(); });
  for (const input of [nameInput, codeInput]) input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) next(); });
  const namePane = h('div.regist-pane.regist-name', null,
    h('div.glass.regist-name-card', null,
      h('label.field', null, h('span', null, 'Name'), nameInput, h('small.dim', null, '3–12 個字，不能包含空白、引號或逗號')),
      h('label.field', null, h('span', null, '招待碼'), codeInput, h('small.dim', null, '請輸入招待碼（沒有可留白）'))));

  // ---- Avatar -------------------------------------------------------------------------------------------------
  const preview = h('canvas.regist-avatar-canvas', { width: 290, height: 450, 'aria-label': '虛擬人物預覽', role: 'img' });
  const typeTabs = h('div.regist-types', { role: 'tablist', 'aria-label': '部位' });
  const partGrid = h('div.regist-parts', { role: 'radiogroup' });
  const avatarPane = h('div.regist-pane.regist-avatar', null,
    h('div.regist-avatar-stage', null, preview),
    h('div.glass.regist-avatar-picker', null, typeTabs, partGrid));
  let previewRequest = 0;
  const drawPreview = () => {
    const request = ++previewRequest;
    const ids = chosen.parts.filter(id => id > 0);
    void renderLobbyAvatar(preview, ids, { signal, arrival: 'none' }).catch(() => {}).then(() => { if (request !== previewRequest) return; });
  };
  const renderTypes = () => {
    typeTabs.replaceChildren(...TYPES.map((type, index) => h('button.regist-type', {
      type: 'button', role: 'tab', 'aria-selected': String(index === chosen.type), dataset: { done: String(chosen.parts[index] > 0) },
      on: { click: () => { sound('choice'); chosen.type = index; renderTypes(); renderParts(); } },
    }, h('span.display', null, type.label), h('small', null, type.name))));
  };
  const renderParts = () => {
    const group = partGroups[chosen.type] ?? [];
    partGrid.setAttribute('aria-label', TYPES[chosen.type].name);
    partGrid.replaceChildren(...group.map(id => h('button.regist-part', {
      type: 'button', role: 'radio', 'aria-checked': String(chosen.parts[chosen.type] === id),
      on: { click: () => { sound('choice'); chosen.parts[chosen.type] = id; renderParts(); renderTypes(); drawPreview(); } },
    }, h('img', { src: `/source-login/assets/starter-parts/${id}`, alt: `${TYPES[chosen.type].name} ${id}`, loading: 'lazy' }))));
  };

  // ---- Card ---------------------------------------------------------------------------------------------------
  const cardHero = h('div.regist-card-hero');
  const cardList = h('div.regist-cards', { role: 'radiogroup', 'aria-label': '起始角色卡' });
  const cardIntro = h('p.regist-card-intro');
  const cardPane = h('div.regist-pane.regist-card', null, cardList, h('div.regist-card-stage', null, cardHero, cardIntro));
  const renderCards = () => {
    cardList.replaceChildren(...starters.map(card => h('button.regist-card-pick', {
      type: 'button', role: 'radio', 'aria-checked': String(chosen.card === card.id),
      on: { click: () => { sound('choice'); chosen.card = card.id; renderCards(); } },
    }, h('img', { src: `/source-login/assets/starter-cards/${card.id}`, alt: '' }), h('span.display', null, '選擇'))));
    const card = starters.find(c => c.id === chosen.card);
    cardHero.replaceChildren(card ? h('img', { src: ART + card.art, alt: card.intro }) : h('p.dim.regist-card-empty', null, '請選擇一張卡片。'));
    cardIntro.textContent = card?.intro ?? '';
    okButton.disabled = false;
  };

  const panes = [namePane, avatarPane, cardPane];
  function show(index) {
    step = index;
    reached = Math.max(reached, index);
    const s = STEPS[index];
    heading.textContent = s.title;
    hint.textContent = s.hint;
    root.dataset.step = s.key;
    for (const li of stepper.children) {
      li.dataset.state = Number(li.dataset.index) === index ? 'current' : Number(li.dataset.index) <= reached ? 'done' : 'todo';
    }
    body.replaceChildren(panes[index]);
    backButton.hidden = index === 0;
    if (index === 0) requestAnimationFrame(() => nameInput.focus({ preventScroll: true }));
    if (index === 1) { renderTypes(); renderParts(); drawPreview(); }
    if (index === 2) renderCards();
  }

  async function next() {
    if (working) return;
    sound('back');
    if (step === 0) await nameOk();
    else if (step === 1) {
      if (chosen.parts.some(id => id <= 0)) {
        const missing = chosen.parts.findIndex(id => id <= 0);
        await alertDialog('Error', TEXT.unselected);
        chosen.type = missing; renderTypes(); renderParts();
      } else show(2);
    } else if (step === 2) {
      if (chosen.card === -1) await alertDialog('Error', TEXT.noCard);
      else await register();
    }
  }

  function invitedPlayerId() {
    const result = decodeRegistrationInviteCode(chosen.code, session.playerId);
    if (result.alert) void alertDialog('Invite code error', TEXT.inviteError);
    return result.playerId;
  }

  async function nameOk() {
    const value = nameInput.value;
    chosen.code = codeInput.value;
    if (value === '') return;
    if (value.length < 3) { await alertDialog('Error', TEXT.tooShort); nameInput.focus(); return; }
    if (value.includes('***')) { await alertDialog('Error', TEXT.ngWord); nameInput.focus(); return; }
    if (chosen.code.length && invitedPlayerId() <= 0) return;
    working = true;
    const done = busy(root);
    try {
      await session.checkAvatarName(value, { signal });
      chosen.name = value;
      show(1);
    } catch (error) {
      if (signal.aborted) return;
      const kind = error?.kind;
      await alertDialog('Error', kind === 'avatar-name-taken' ? TEXT.nameTaken
        : kind === 'avatar-name-unusable' || kind === 'avatar-name-invalid' ? TEXT.nameUnusable
          : '尚未確認名稱是否可用。請稍後再試。');
      nameInput.focus();
    } finally { working = false; done(); }
  }

  async function register() {
    working = true;
    const done = busy(root);
    let receipt;
    try {
      receipt = await session.createAvatar({
        name: chosen.name, partIds: chosen.parts, cardId: chosen.card, invitedPlayerId: invitedPlayerId(),
      }, { signal });
      if (!Number.isSafeInteger(receipt?.avatarId) || receipt.avatarId <= 0 || receipt.name !== chosen.name) {
        throw new SessionError('avatar-create-uncertain');
      }
      const entered = await session.enterAvatarTutorial({ signal });
      if (entered?.id !== receipt.avatarId) throw new SessionError('avatar-tutorial-uncertain');
    } catch (error) {
      done();
      working = false;
      if (signal.aborted) return;
      if (error?.kind === 'avatar-create-rejected') {
        await alertDialog('Error', TEXT.nameTaken);
        show(0);
      } else {
        await alertDialog('Error', receipt ? '角色已建立。請重新整理並登入以讀取角色資料。' : '目前無法建立角色。請重新整理並登入後再試。');
      }
      return;
    }
    done();
    working = false;
    app.go('lobby', { firstVisit: true });
  }

  show(0);
  return root;
}
