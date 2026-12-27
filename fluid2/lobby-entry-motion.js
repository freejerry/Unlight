// Original lobby button layers and selected poses, exported from the existing entrance art.
const art = new URL('./lobby-entry-art/', import.meta.url);
const files = {
  'duel-mask.webp': 756,
  'duel-sky.webp': 68,
  'duel-cloud.webp': 4376,
  'duel-ink.webp': 1062,
  'duel-left-actor.webp': 13370,
  'duel-right-poses.webp': 13774,
  'duel-top-up.webp': 8604,
  'duel-top-over.webp': 12538,
  'quest-mask.webp': 770,
  'quest-map.webp': 15536,
  'quest-road.webp': 242,
  'quest-walker.webp': 608,
  'quest-top-up.webp': 10050,
  'quest-top-over.webp': 12038,
  'raid-top-up.webp': 1304,
  'raid-top-over.webp': 1918,
  'item-poses.webp': 65634,
  'item-flare.webp': 3094,
  'deck-poses.webp': 88586,
  'source-serif-4-labels.woff2': 4112,
  'micro-5-labels.woff2': 880,
};

const assetUrl = name => new URL(name, art).href;
export const lobbyEntryMotionAssets = Object.entries(files).map(([name, bytes]) => ({ url: assetUrl(name), bytes }));

const img = (name, className) =>
  `<img src="${assetUrl(`${name}.webp`)}" alt="" class="${className}" draggable="false" decoding="async">`;

const roundLabels = {
  btn_f: { effect: 'duel', title: 'DUEL', caption: 'VS PLAYER' },
  btn_b: { effect: 'quest', title: 'QUEST', caption: 'VS CPU' },
  btn_k: { effect: 'raid', title: 'RAID', caption: 'VS BOSS' },
};

const details = {
  btn_f: `
    <span class="entry-animated duel-stage">
      ${img('duel-sky', 'duel-sky')}
      <span class="duel-clouds"><span class="duel-track">
        ${img('duel-cloud', 'tile-first')}${img('duel-cloud', 'tile-second')}
      </span></span>
      <span class="duel-ink"><span class="duel-track">
        ${[0, 1].map(() => `<span class="duel-ink-tile">
          ${img('duel-ink', 'ink-first')}${img('duel-ink', 'ink-second')}
        </span>`).join('')}
      </span></span>
      <span class="duel-right-actor">${img('duel-right-poses', 'actor-poses')}</span>
      ${img('duel-left-actor', 'duel-left-actor')}
    </span>`,
  btn_b: `
    <span class="entry-animated">
      <span class="quest-stage">
        ${img('quest-map', 'quest-map')}
        <span class="quest-road">${Array.from({ length: 6 }, () => img('quest-road', 'road-tile')).join('')}</span>
      </span>
      <span class="quest-walker">${img('quest-walker', 'walk-poses')}</span>
    </span>`,
  btn_e: `
    <span class="entry-animated pose-window item-poses">
      ${img('item-poses', 'poses')}
      ${[1, 2, 3, 4].map(index => `<span class="spark spark-${index}">${img('item-flare', 'flare-poses')}</span>`).join('')}
    </span>`,
  btn_g: `<span class="entry-animated pose-window deck-poses">${img('deck-poses', 'poses')}</span>`,
};

export function hasLobbyEntryMotion(symbol) {
  return Object.hasOwn(roundLabels, symbol) || Object.hasOwn(details, symbol);
}

export function replacesLobbyEntryAsset(url) {
  const file = /^\/source-login\/lobby-art\/hover\/(btn_\w+)-(up|over|frames)\.png$/.exec(url);
  if (!file) return false;
  const [, symbol, state] = file;
  return state === 'frames' ? hasLobbyEntryMotion(symbol) : Object.hasOwn(roundLabels, symbol);
}

export function lobbyEntryArt(symbol, idle) {
  const round = roundLabels[symbol];
  if (round) {
    const { effect, title, caption } = round;
    const over = `${effect}-top-over`;
    return `
      <span class="lobby-entry-motion native-round" data-effect="${effect}" aria-hidden="true">
        <span class="round-disk"></span>
        <span class="round-picture">
          ${img(`${effect}-top-up`, 'entry-idle')}
          ${img(over, 'entry-highlight')}
          ${details[symbol] ?? img(over, 'entry-animated vortex')}
        </span>
        <span class="round-caption"><strong>${title}</strong><small>${caption}</small></span>
      </span>`;
  }
  if (!hasLobbyEntryMotion(symbol)) return `<img class="lobby-entry-idle" src="${idle}" alt="" draggable="false">`;
  const over = `/source-login/lobby-art/hover/${symbol}-over.png`;
  return `
    <span class="lobby-entry-motion" aria-hidden="true">
      <img src="${idle}" alt="" draggable="false">
      <img class="entry-highlight" src="${over}" alt="" draggable="false">
      ${details[symbol]}
    </span>`;
}
