// view.scene.common.AvatarStateScene and view.image.common.AvatarStateImage: the bonus icons beside the avatar.
const ART = new URL('./lobby-art/', import.meta.url);
// AvatarView places the scene at its container's origin; types LOBBY, MATCH and QUEST share (785, 330).
const ORIGIN = [785, 330];
const HIDDEN_X = 30; // AvatarStateImage.X
const SHOWN_X = -25;
const START_Y = -5; // AvatarStateImage.Y
const STEP = 32; // AvatarStateImage.H
const RECOVERY_SEC = 1800; // Const.AVATAR_RECOVERY_SEC
const QUEST_MAX = 4; // Const.QUEST_MAX
// _typeTextSet and _typeTextWidth of LOCALE_TCN, in the order EXP_POW, GEM_POW, AP_RECOV, INC_QUEST, SHORTEN_QUEST.
const CAPTIONS = ['Exp__POW__%UP', 'Gem__POW__%UP', '縮短AP回復時間__POW__分鐘', '探索數+__POW__', '縮短__POW__%的探索時間'];
const WIDTHS = [80, 80, 110, 80, 110];
const SINE_OUT = 'linear(0, .1564, .309, .454, .5878, .7071, .809, .891, .9511, .9877, 1)';

/** AvatarStateScene.setState: which icons show, top to bottom, and the number each caption carries. */
export function avatarStates({ expPow, gemsPow, energyRecoveryInterval, questMax, questFindPow }) {
  const known = Number.isSafeInteger;
  const states = [];
  if (known(expPow) && expPow > 100) states.push({ type: 0, pow: expPow - 100 });
  if (known(gemsPow) && gemsPow > 100) states.push({ type: 1, pow: gemsPow - 100 });
  // setPow takes an int: the minutes are truncated.
  if (known(energyRecoveryInterval) && energyRecoveryInterval < RECOVERY_SEC) {
    states.push({ type: 2, pow: Math.trunc((RECOVERY_SEC - energyRecoveryInterval) / 60) });
  }
  if (known(questMax) && questMax > QUEST_MAX) states.push({ type: 3, pow: questMax - QUEST_MAX });
  if (known(questFindPow) && questFindPow < 100) states.push({ type: 4, pow: 100 - questFindPow });
  return states;
}

export function mountAvatarState(layer, { session, signal, compact = false }) {
  const document = layer.ownerDocument;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scene = document.createElement('div');
  scene.className = 'avatar-state';
  layer.append(scene);
  const icons = CAPTIONS.map((_, type) => {
    const icon = document.createElement('div');
    icon.className = 'avatar-state-icon';
    icon.dataset.type = String(type);
    icon.tabIndex = 0;
    const image = document.createElement('img');
    image.src = new URL(`avatar-state-${type}.png`, ART).href;
    image.alt = '';
    image.draggable = false;
    const label = document.createElement('span');
    label.className = 'avatar-state-label';
    label.style.width = `${WIDTHS[type]}px`;
    icon.append(image);
    const state = { icon, label, x: HIDDEN_X, y: START_Y + STEP * type, labelMotion: null };
    const place = compact
      ? () => { icon.style.left = `${state.x - SHOWN_X}px`; }
      : () => { icon.style.left = `${ORIGIN[0] + state.x}px`; icon.style.top = `${ORIGIN[1] + state.y}px`; };
    state.place = place;
    place();
    const slide = (show) => {
      state.labelMotion?.cancel();
      if (show) icon.append(label);
      if (reduced || typeof label.animate !== 'function') {
        if (!show) label.remove();
        return;
      }
      const closed = { transform: `translateX(${WIDTHS[type]}px)`, opacity: 0 };
      const open = { transform: 'translateX(0)', opacity: 1 };
      const motion = label.animate(show ? [closed, open] : [open, closed], { duration: show ? 150 : 200, easing: SINE_OUT });
      state.labelMotion = motion;
      if (!show) motion.finished.then(() => { if (state.labelMotion === motion) label.remove(); }).catch(() => {});
    };
    icon.addEventListener('pointerenter', () => slide(true), { signal });
    icon.addEventListener('pointerleave', () => slide(false), { signal });
    icon.addEventListener('focus', () => slide(true), { signal });
    icon.addEventListener('blur', () => slide(false), { signal });
    return state;
  });

  async function move(state, target, duration) {
    const from = { x: state.x, y: state.y };
    Object.assign(state, target);
    if (!reduced && state.icon.isConnected && typeof state.icon.animate === 'function' && (from.x !== state.x || from.y !== state.y)) {
      state.place();
      await state.icon.animate([{ transform: `translate(${from.x - state.x}px, ${from.y - state.y}px)` }, { transform: 'none' }],
        { duration }).finished.catch(() => {});
    } else state.place();
  }

  let queue = Promise.resolve();
  let shownKey;
  function update(avatar) {
    const states = avatarStates(avatar);
    const key = states.map(({ type, pow }) => `${type}:${pow}`).join(',');
    if (key === shownKey) return;
    shownKey = key;
    queue = queue.then(async () => {
      if (signal.aborted) return;
      const visible = states.map(({ type, pow }) => {
        icons[type].label.textContent = CAPTIONS[type].replace('__POW__', String(pow));
        icons[type].icon.setAttribute('aria-label', icons[type].label.textContent);
        return icons[type];
      });
      // updateTween: the icons that no longer apply leave, the others enter, then all line up.
      await Promise.all(icons.filter(state => !visible.includes(state)).map(async (state) => {
        await move(state, { x: HIDDEN_X }, 200);
        state.icon.remove();
      }));
      if (signal.aborted) return;
      await Promise.all(visible.map((state) => {
        scene.append(state.icon);
        return move(state, { x: SHOWN_X }, 150);
      }));
      if (signal.aborted || compact) return;
      await Promise.all(visible.map((state, index) => move(state, { y: index * STEP }, 100)));
    });
  }

  update(session.initialData.avatar);
  session.subscribeAvatar?.(update, { signal });
  signal.addEventListener('abort', () => scene.remove(), { once: true });
  return scene;
}
