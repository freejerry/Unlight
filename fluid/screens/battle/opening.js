// The duel opening (Opening#getBringOnThread) redrawn for any window: the original top strip and the bottom
// "VS" band with its name lines (native art, scaled by the band's height), the two lead characters' opening
// portraits sliding in from the sides, each roster dropping in as cards, then the speech balloons.
// Tapping skips it. `playBattleOpening` resolves when the overlay is gone; the caller then sends cs_start_ok.
import { renderCharacterCard, UNKNOWN_CHARACTER_CARD } from '/source-login/character-card.js';
import { replaceAvatarName } from '/source-login/dialogue-text.js';
import { h } from '../../lib/dom.js';

const QA = '/source-login/quest-art/';
const BA = '/source-login/battle-card-art/';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function wait(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

function animate(node, frames, options, signal) {
  if (!node || signal.aborted || reduced()) return Promise.resolve();
  const animation = node.animate(frames, { fill: 'both', ...options });
  signal.addEventListener('abort', () => animation.finish(), { once: true });
  return animation.finished.catch(() => {});
}

function abbreviation(definition) {
  const text = definition?.abName ?? '';
  const first = text.indexOf('-');
  return first === -1 ? text : text.slice(first + 1, text.lastIndexOf('-')).trim();
}

export async function playBattleOpening(host, { context, signal }) {
  const { encounter, characters, stands, names = {} } = context;
  const opening = context.stages?.opening ?? {};
  const skip = new AbortController();
  const scope = AbortSignal.any([signal, skip.signal]);
  const single = encounter.playerCardIds.length === 1 && encounter.opponentCardIds.length === 1;
  const definitionOf = (id) => (id === 0 ? UNKNOWN_CHARACTER_CARD : characters.get(id) ?? null);

  // ---- Bands ------------------------------------------------------------------------------------------------------
  const upFile = opening.up?.frames?.findLast?.(Boolean)?.file ?? 'quest-battle-opening-up-10.png';
  const downFile = opening.down?.frames?.findLast?.(Boolean)?.file ?? 'quest-battle-opening-down-19.png';
  const namesArt = opening.names?.[single ? '1on1' : '3on3'];
  const band = h('div.bo-band', { style: { 'background-image': `url("${QA}${downFile}")` } },
    namesArt ? h('img.bo-names-art', { src: QA + namesArt.file, alt: '', draggable: false,
      style: { left: `${namesArt.x}px`, top: `${namesArt.y - 584}px`, width: `${namesArt.width}px`, height: `${namesArt.height}px` } }) : null);
  const nameLayer = h('div.bo-name-layer');
  for (const [ids, x, step] of [[encounter.playerCardIds, 104, 12], [encounter.opponentCardIds, 432, -12]]) {
    ids.forEach((id, index) => {
      const definition = definitionOf(id);
      if (!definition?.name) return;
      const title = abbreviation(definition);
      nameLayer.append(h('div.bo-name', { style: { left: `${x + (single ? step : step * index)}px`, top: `${598 - 584 + (single ? 24 : 24 * index)}px` } },
        definition.name, title ? h('small', null, title) : null));
    });
  }
  band.append(nameLayer);
  const art = { '--up': `url("${QA}${upFile}")`, '--down': `url("${QA}${downFile}")` };
  const top = h('div.bo-top', { style: art });
  const bottom = h('div.bo-bottom', { style: art }, band);

  // ---- Sides ------------------------------------------------------------------------------------------------------
  function side(key, ids, damage, label) {
    const lead = ids[0];
    const pose = stands?.[lead];
    const art = pose?.opening ?? pose?.baseOpening ?? pose?.stand;
    const portrait = art ? h('img.bo-portrait', { src: BA + art.file, alt: '', draggable: false }) : null;
    const cards = ids.map((id, index) => {
      const canvas = h('canvas', { width: 160, height: 224 });
      const definition = definitionOf(id);
      const ready = renderCharacterCard(canvas, definition, { signal }).catch(() => {});
      const hp = definition?.hp ?? 0;
      const left = Math.max(0, hp - (damage?.[index] ?? 0));
      return { node: h('span.bo-card', { dataset: { index: String(index) } }, canvas,
        damage?.[index] ? h('b.bo-card-hp', null, `${left}/${hp}`) : null), ready, index };
    });
    const node = h(`div.bo-side.${key}`, null, portrait,
      h('div.bo-cards', null, ...cards.map((card) => card.node)),
      label ? h('div.bo-player', null, label) : null);
    return { node, portrait, cards };
  }
  const me = side('me', encounter.playerCardIds, encounter.playerDamage, names.player);
  const foe = side('foe', encounter.opponentCardIds, encounter.opponentDamage, names.opponent);

  // ---- Balloons ---------------------------------------------------------------------------------------------------
  const lines = encounter.openingDialogues ?? {};
  const balloon = (key, text) => (text ? h(`div.bo-balloon.${key}`, { hidden: true,
    style: { 'background-image': `url("${QA}${opening.bubbles?.[key === 'me' ? 'player' : 'foe']?.file ?? ''}")` } }, h('p', null, text)) : null);
  const meLine = balloon('me', replaceAvatarName(lines.player, names.player));
  const foeLine = balloon('foe', replaceAvatarName(lines.foe, names.player));

  const skipHint = h('div.bo-skip', null, '點擊略過');
  const root = h('div.bo', { role: 'presentation', on: { click: () => skip.abort() } },
    h('div.bo-dim'), me.node, foe.node, top, bottom, meLine, foeLine, skipHint);
  host.append(root);
  // The bottom band is the widest piece (760 native px): never wider than the window, and on phones as wide as it.
  const fitBand = () => {
    const un = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--un')) || 1;
    const preset = { wide: 1.25, short: 0.8, tall: 1 }[document.documentElement.dataset.layout] ?? 1;
    root.style.setProperty('--band', String(Math.min(preset, root.clientWidth / (760 * un))));
  };
  fitBand();
  const resize = new ResizeObserver(fitBand);
  resize.observe(root);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  const sideOut = (key) => (key === 'me' ? '-60%' : '60%');
  for (const [key, entry] of [['me', me], ['foe', foe]]) {
    if (entry.portrait) entry.portrait.style.translate = sideOut(key);
    for (const card of entry.cards) card.node.style.opacity = '0';
  }

  // ---- Timeline (Opening: bands, avatars 0.9 s, roster drop 0.5 s staggered, stands, balloons, exit 0.9 s) -------
  await Promise.all([
    animate(root.querySelector('.bo-dim'), [{ opacity: 0 }, { opacity: 1 }], { duration: 400 }, scope),
    animate(top, [{ translate: '0 -100%' }, { translate: '0 0' }], { duration: 400, easing: 'cubic-bezier(.25,.46,.45,.94)' }, scope),
    animate(bottom, [{ translate: '0 100%' }, { translate: '0 0' }], { duration: 400, easing: 'cubic-bezier(.25,.46,.45,.94)' }, scope),
  ]);
  const portraits = [['me', me], ['foe', foe]].map(([key, entry]) => entry.portrait && animate(entry.portrait,
    [{ translate: sideOut(key), opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 900, easing: 'cubic-bezier(.22,.61,.36,1)' }, scope)
    .then(() => { entry.portrait.style.translate = '0 0'; }));
  await Promise.all([...me.cards, ...foe.cards].map((card) => card.ready));
  const drops = [...me.cards, ...foe.cards].map((card) => animate(card.node,
    [{ translate: '0 -120vh', opacity: 1 }, { translate: '0 0', opacity: 1 }],
    { duration: 500, delay: 300 + 200 * (card.index === 0 ? 2 : card.index === 2 ? 0 : 1), easing: 'cubic-bezier(.25,.46,.45,.94)' }, scope)
    .then(() => { card.node.style.opacity = '1'; }));
  const namesIn = animate(nameLayer, [{ opacity: 0 }, { opacity: 1 }], { duration: 800, delay: 400 }, scope);
  await Promise.all([...portraits, ...drops, namesIn]);
  for (const card of [...me.cards, ...foe.cards]) card.node.style.opacity = '1';
  if (meLine || foeLine) {
    for (const node of [meLine, foeLine]) {
      if (!node || scope.aborted) continue;
      node.hidden = false;
      await animate(node, [{ opacity: 0, scale: '.85' }, { opacity: 1, scale: '1' }], { duration: 300, easing: 'cubic-bezier(.34,1.56,.64,1)' }, scope);
      await wait(500, scope);
    }
    await wait(1800, scope);
  } else await wait(900, scope);
  // Exit: the overlay fades while the portraits slide back out (a skip runs this part at once).
  const exit = new AbortController();
  const exitScope = AbortSignal.any([signal, exit.signal]);
  await Promise.all([
    animate(root, [{ opacity: 1 }, { opacity: 0 }], { duration: scope.aborted && !signal.aborted ? 250 : 600 }, exitScope),
    ...[['me', me], ['foe', foe]].map(([key, entry]) => entry.portrait && animate(entry.portrait,
      [{ translate: '0 0' }, { translate: sideOut(key) }], { duration: 600, easing: 'ease-in' }, exitScope)),
  ]);
  resize.disconnect();
  root.remove();
}
