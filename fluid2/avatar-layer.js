import { mountAvatarState } from './avatar-state.js';
import { renderLobbyAvatar } from './lobby-avatar.js';
import { getPreferences, subscribePreferences } from './preferences.js';
import { attachFlexToolTip } from './flex-tooltip.js';
import { mountLobbyApTooltip } from './lobby-ap-tooltip.js';
import { stageRect } from './stage-zoom.js';

const sideEntries = `
  <ul class="side-entries" aria-label="角色入口">
    <li data-symbol="record"><span class="sr-only">紀錄</span><img class="record-art" src="/source-login/lobby-art/record.png" width="48" height="32" alt="" /></li>
    <li data-symbol="friend"><span class="sr-only">好友</span><img class="friend-art" src="/source-login/lobby-art/friend.png" width="48" height="37" alt="" /></li>
    <li data-symbol="item"><span class="sr-only">道具</span><img class="item-art" src="/source-login/lobby-art/item.png" width="48" height="32" alt="" /></li>
  </ul>`;

// AvatarView carries ActionPointGauge into every scene that shows the player's status. The lobby and the darkroom
// place their own gauge; Raid has no AvatarView.
const apTooltipScenes = new Set(['options', 'quest-map', 'lobby-main-item', 'lobby-shop', 'lobby-deck', 'lobby-library',
  'lobby-tutorial', 'lobby-match']);

function avatarMarkup(idPrefix) {
  return `
  <div class="art-slot avatar" aria-hidden="true"></div>
  <canvas id="${idPrefix}-avatar" class="avatar-portrait" width="290" height="450" aria-label="虛擬人物"></canvas>
  ${['lobby', 'options', 'lobby-shop', 'lobby-darkroom', 'lobby-tutorial', 'lobby-match'].includes(idPrefix) ? sideEntries : ''}
  <dl id="${idPrefix}-profile" class="avatar-status" data-source="gene.swf" aria-label="角色狀態">
    <div class="name">
      <dt class="sr-only">Name</dt>
      <dd><span id="${idPrefix}-level-label" hidden>Lv.<span id="${idPrefix}-level"></span> </span><span id="${idPrefix}-avatar-name"></span></dd>
    </div>
    <div class="gem"><dt class="sr-only">Gem</dt><dd id="${idPrefix}-gems"></dd></div>
    <div class="exp"><dt class="sr-only">Exp</dt><dd><span id="${idPrefix}-exp"></span><span id="${idPrefix}-exp-next"></span></dd></div>
    <div class="ap">
      <dt class="sr-only">AP</dt>
      <dd><span class="lobby-ap-liquid" aria-hidden="true"></span><span id="${idPrefix}-energy" class="avatar-energy"></span></dd>
    </div>
    <div class="free-duel" hidden>
      <dt class="sr-only">不消耗AP可進行的對戰次數</dt>
      <dd><span id="${idPrefix}-free-duel-count" class="sr-only"></span><img id="${idPrefix}-free-duel-stars" class="avatar-free-duel-stars" width="43" height="13" alt="" /></dd>
    </div>
    <div id="${idPrefix}-deck-row" hidden><dt>牌組</dt><dd id="${idPrefix}-deck-name"></dd></div>
  </dl>
  ${idPrefix === 'lobby' ? '<span id="lobby-ap-tooltip" role="tooltip" data-visible="false"></span>' : ''}
  ${apTooltipScenes.has(idPrefix) ? `<button id="${idPrefix}-ap-gauge" class="avatar-ap-gauge" type="button" aria-label="AP"
    aria-describedby="${idPrefix}-ap-tooltip"></button>
  <span id="${idPrefix}-ap-tooltip" class="avatar-ap-tooltip" role="tooltip" data-visible="false"></span>` : ''}
  <span id="${idPrefix}-player-id" hidden></span>
  <span id="${idPrefix}-avatar-id" hidden></span>`;
}

const hoverArtPath = '/source-login/lobby-art/hover/';

async function loadHoverImage(filename, width, height) {
  if (typeof filename !== 'string' || !/^[a-zA-Z0-9_-]+\.png$/.test(filename)) {
    throw new Error('Invalid lobby artwork filename.');
  }
  const image = new Image(width, height);
  image.alt = '';
  image.src = hoverArtPath + filename;
  await image.decode();
  if (image.naturalWidth !== width || image.naturalHeight !== height) {
    throw new Error('Invalid lobby artwork size.');
  }
  return image;
}

async function prepareHoverMotion(target, { file, frameCount, frameMs, loop, loopStart = 0 }, width, height, signal) {
  if (!Number.isSafeInteger(frameCount) || frameCount < 2 ||
      !Number.isSafeInteger(loopStart) || loopStart < 0 || loopStart >= frameCount ||
      !Number.isFinite(frameMs) || frameMs <= 0) return;
  try {
    const sprite = await loadHoverImage(file, width, height * frameCount);
    if (signal.aborted) return;
    const intro = loop === true ? loopStart : 0;
    const steps = loop === true ? frameCount - intro : frameCount - 1;
    sprite.className = 'lobby-art-motion';
    sprite.style.setProperty('--lobby-art-motion-start', `${-height * intro}px`);
    sprite.style.setProperty('--lobby-art-motion-end', `${-height * (intro + steps)}px`);
    sprite.style.animationDuration = `${frameMs * steps}ms`;
    sprite.style.animationTimingFunction = `steps(${steps}, end)`;
    sprite.style.animationIterationCount = loop === true ? 'infinite' : '1';
    if (intro) {
      const introDuration = `${frameMs * intro}ms`;
      sprite.style.animationName = 'lobby-art-over-intro, lobby-art-over-frames';
      sprite.style.animationDuration = `${introDuration}, ${sprite.style.animationDuration}`;
      sprite.style.animationTimingFunction = `steps(${intro}, end), ${sprite.style.animationTimingFunction}`;
      sprite.style.animationDelay = `0ms, ${introDuration}`;
      sprite.style.animationIterationCount = '1, infinite';
      sprite.style.animationFillMode = 'forwards, none';
    }
    target.append(sprite);
  } catch {
    // The exact static hover frame remains usable without its optional animation.
  }
}

export async function prepareLobbyArt(view, signal) {
  try {
    const response = await fetch(hoverArtPath + 'index.json', {
      cache: 'no-cache', // the art names change when the art does; the lobby-art cache rule would keep a stale list
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) return;
    const { entrancesBase, buttons } = await response.json();
    const anchors = view.querySelectorAll('.entrance-layer [data-symbol], .avatar-layer [data-symbol]');
    const entranceArt = view.querySelector('.entrance-art');
    const [base, ...sprites] = await Promise.all([
      entranceArt && loadHoverImage(entrancesBase, 760, 680),
      ...Array.from(anchors, async anchor => {
        const { x, y, width, height, up, over, animation } = buttons[anchor.dataset.symbol];
        if (![x, y, width, height].every(Number.isSafeInteger) ||
            x < 0 || y < 0 || width < 1 || height < 1 || x + width > 780 || y + height > 680) {
          throw new Error('Invalid lobby artwork bounds.');
        }
        const [idle, hovered] = await Promise.all([loadHoverImage(up, width, height), loadHoverImage(over, width, height)]);
        return { anchor, x, y, idle, hovered, animation };
      }),
    ]);
    if (signal.aborted) return;

    const scene = stageRect(view);
    // fluid2: frame.css moves some edge widgets sideways (--frame-shift, a translate); the art is placed as if they
    // had not moved, and moves with them, so it lands on its anchor wherever the frame puts it.
    const frameShift = (node) => {
      let left = 0;
      for (let at = node; at && at !== view; at = at.parentElement) {
        left += Number.parseFloat(getComputedStyle(at).getPropertyValue('--frame-shift')) || 0;
      }
      return { left, top: 0 };
    };
    for (const { anchor, x, y, idle, hovered, animation } of sprites) {
      const moved = stageRect(anchor);
      const shift = frameShift(anchor);
      const bounds = { left: moved.left - shift.left, top: moved.top - shift.top };
      const oldArt = anchor.querySelector(':scope > img');
      const overLayer = document.createElement('span');
      idle.className = 'lobby-art-up';
      overLayer.className = 'lobby-art-over';
      hovered.className = 'lobby-art-still';
      overLayer.append(hovered);
      for (const layer of [idle, overLayer]) {
        layer.style.left = `${x - (bounds.left - scene.left)}px`;
        layer.style.top = `${y - (bounds.top - scene.top)}px`;
      }
      if (oldArt) {
        idle.classList.add(...oldArt.classList);
        oldArt.replaceWith(idle, overLayer);
      } else {
        anchor.append(idle, overLayer);
      }
      if (animation) {
        overLayer.style.width = `${hovered.width}px`;
        overLayer.style.height = `${hovered.height}px`;
        void prepareHoverMotion(overLayer, animation, hovered.width, hovered.height, signal);
      }
    }
    if (base) {
      base.className = 'entrance-art';
      entranceArt.replaceWith(base);
    }
    view.dataset.hoverArt = 'ready';
  } catch {
    // Keep the approved default artwork if the optional state bundle is incomplete.
  }
}

function displayProfile(layer, idPrefix, playerId, avatar) {
  const { id, name, level, gems, exp, energy, energyMax, freeDuelCount, questDecks } = avatar;
  const hasEnergyRange = Number.isSafeInteger(energy) && Number.isSafeInteger(energyMax) &&
    energy >= 0 && energyMax > 0;
  const fields = {
    'player-id': playerId,
    'avatar-name': name,
    'avatar-id': id,
    level,
    gems,
    exp,
    energy: hasEnergyRange ? `${energy}/${energyMax}` : energy,
  };
  for (const [field, value] of Object.entries(fields)) {
    layer.querySelector(`#${idPrefix}-${field}`).textContent = value ?? '—';
  }
  layer.querySelector(`#${idPrefix}-level-label`).hidden = !Number.isSafeInteger(level);
  const gauge = layer.querySelector('.ap');
  if (hasEnergyRange) {
    // The original scales the liquid by AP and clips it to the heart, including forced recovery above cap.
    gauge.style.setProperty('--lobby-ap-ratio', 0.98 * energy / energyMax);
  } else {
    gauge.style.removeProperty('--lobby-ap-ratio');
  }
  const count = layer.querySelector(`#${idPrefix}-free-duel-count`);
  const stars = layer.querySelector(`#${idPrefix}-free-duel-stars`);
  const hasCount = Number.isSafeInteger(freeDuelCount) && freeDuelCount >= 0 && freeDuelCount <= 3;
  count.textContent = hasCount ? freeDuelCount : '';
  count.closest('.free-duel').hidden = !hasCount;
  if (hasCount) {
    const art = `/source-login/lobby-art/duel-stars-${freeDuelCount}.png`;
    if (stars.getAttribute('src') !== art) stars.src = art;
  } else {
    stars.removeAttribute('src');
  }
  const firstDeck = questDecks?.find(deck => deck.index === 1);
  layer.querySelector(`#${idPrefix}-deck-name`).textContent =
    typeof firstDeck?.name === 'string' && firstDeck.name.trim() ? firstDeck.name : '';
}

export async function loadExperienceTable(signal) {
  try {
    const response = await fetch('/source-login/avatar-levels.json', {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    });
    if (!response.ok) return null;
    const { levelMax, thresholds, apBonusLevels } = await response.json();
    return Number.isSafeInteger(levelMax) && levelMax > 0 ? { levelMax, thresholds, apBonusLevels } : null;
  } catch {
    // The current experience value is available even without the original table.
    return null;
  }
}

const SPEED = 1.7;
const sineOut = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';

// `firstShow` is the Lobby right after login, where the new AvatarClip slides in. Every later view only gets
// AvatarView#getShowThread: the whole view fades in over 1.5 / SPEED after 0.2 / SPEED.
export function mountAvatarLayer(layer, { session, signal, idPrefix = 'lobby', firstShow = false }) {
  const avatar = session.initialData?.avatar;
  if (!avatar || !Number.isSafeInteger(session.playerId) || session.playerId < 1) {
    throw new Error('A verified player and avatar are required.');
  }
  if (!['lobby', 'options', 'quest-map', 'lobby-main-item', 'lobby-shop', 'lobby-deck', 'lobby-darkroom',
    'lobby-library', 'lobby-tutorial', 'lobby-match', 'lobby-raid'].includes(idPrefix)) {
    throw new Error('Unknown avatar layer.');
  }
  if (signal.aborted) return Promise.resolve();

  layer.dataset.avatarMode = idPrefix;
  layer.innerHTML = avatarMarkup(idPrefix);
  if (apTooltipScenes.has(idPrefix)) {
    mountLobbyApTooltip(layer, { session, signal, gauge: layer.querySelector(`#${idPrefix}-ap-gauge`),
      tooltip: layer.querySelector(`#${idPrefix}-ap-tooltip`) });
  }
  const avatarName = layer.querySelector(`#${idPrefix}-avatar-name`);
  const freeDuel = layer.querySelector('.free-duel');
  const expNext = layer.querySelector(`#${idPrefix}-exp-next`);
  const portrait = layer.querySelector('.avatar-portrait');
  portrait.hidden = idPrefix === 'lobby-deck' || idPrefix === 'lobby-library';
  let drawnParts;
  let experienceTable;
  let displayedExperienceLevel;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A view built in a template is not in the page yet, and an animation started there never runs: hold the layer clear
  // until it is attached.
  const viewFade = reducedMotion || typeof layer.animate !== 'function' ? null : new Promise(resolve => {
    layer.style.opacity = '0';
    const start = () => {
      if (signal.aborted) { resolve(); return; }
      if (!layer.isConnected) { requestAnimationFrame(start); return; }
      layer.style.opacity = '';
      const fade = layer.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 1500 / SPEED, delay: 200 / SPEED, easing: sineOut, fill: 'backwards' });
      signal.addEventListener('abort', () => fade.cancel(), { once: true });
      fade.finished.then(resolve, resolve);
    };
    start();
  });
  let drawn = false;
  const drawPortrait = equippedParts => {
    drawnParts = equippedParts;
    // The first draw of a view shows the existing clip; a later draw is a parts change, which fades the new clip in.
    const arrival = drawn ? 'fade' : firstShow ? 'slide' : 'none';
    drawn = true;
    return renderLobbyAvatar(portrait, equippedParts, { signal, arrival })
      // Views that wait for the portrait keep the pace of the fade they used to wait for.
      .then(() => (arrival === 'none' && !reducedMotion
        ? new Promise(resolve => { setTimeout(resolve, 500 / SPEED); })
        : Promise.allSettled(portrait.getAnimations().map(animation => animation.finished))))
      .catch(() => {
        // The renderer marks an unavailable portrait without blocking this view.
      });
  };
  const applyHints = ({ toolTip }) => {
    if (toolTip) avatarName.title = avatarName.textContent;
    else avatarName.removeAttribute('title');
  };
  // FreeDuelCountScene: created at stage x 541, 32 px above the roll-over point, only while Option help is on.
  attachFlexToolTip(freeDuel, {
    stage: layer, text: '不消耗AP可進行的對戰次數', place: (x, y) => [541, y - 32],
    enabled: () => getPreferences().toolTip, signal,
  });
  const paint = snapshot => {
    if (signal.aborted || snapshot?.id !== avatar.id) return;
    displayProfile(layer, idPrefix, session.playerId, snapshot);
    applyHints(getPreferences());
    if (idPrefix === 'lobby-main-item' && snapshot.equippedPartIds !== drawnParts) void drawPortrait(snapshot.equippedPartIds);
    const { level, exp } = snapshot;
    const nextLevel = Number.isSafeInteger(level) && level > 0 && Number.isSafeInteger(exp) ? level : null;
    if (nextLevel === displayedExperienceLevel) return;
    displayedExperienceLevel = nextLevel;
    expNext.textContent = '';
    if (nextLevel === null) return;
    experienceTable ??= loadExperienceTable(signal);
    void experienceTable.then(table => {
      if (!table || signal.aborted || displayedExperienceLevel !== nextLevel) return;
      const target = nextLevel >= table.levelMax ? 0 : table.thresholds?.[nextLevel];
      if (Number.isSafeInteger(target) && target >= 0) expNext.textContent = `/${target || '-----'}`;
    });
  };
  const arrival = portrait.hidden ? Promise.resolve() : drawPortrait(avatar.equippedPartIds);
  paint(avatar);
  session.subscribeAvatar?.(paint, { signal });
  // AvatarView._AVATAR_STATE_VISIBLE_SET: the EDIT type (deck and library) hides the bonus icons.
  if (idPrefix !== 'lobby-deck' && idPrefix !== 'lobby-library') mountAvatarState(layer, { session, signal });
  const unsubscribe = subscribePreferences(applyHints);
  signal.addEventListener('abort', unsubscribe, { once: true });

  // LobbyView joins the AvatarView show thread before it lets the entrances work.
  return idPrefix === 'lobby' && viewFade
    ? Promise.allSettled([arrival, viewFade]).then(() => {}) : arrival;
}
