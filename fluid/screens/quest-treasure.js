// Quest chest and Quest clear / failed panels on their original art (quest-result-art), each a native block
// fitted to the window: the chest slides in, holds, and its card turns over (TreasureCardClip timings).
import { renderCharacterCard } from '/source-login/character-card.js';
import { loadTreasureArt, renderGemCardFace } from '/source-login/quest-treasure-panel.js';
import { readTreasureCatalog, treasureCardFace } from '/source-login/treasure-card-face.js';
import { h } from '../lib/dom.js';
import { sound } from '../lib/audio.js';

const RA = '/source-login/quest-result-art/';
let index;
const readIndex = (signal) => (index ??= fetch(`${RA}index.json`, { redirect: 'error', signal })
  .then((response) => (response.ok ? response.json() : null)).catch(() => { index = undefined; return null; }));

const place = (node, { x, y, width, height }, ox = 0, oy = 0) => {
  Object.assign(node.style, { left: `${x - ox}px`, top: `${y - oy}px`, width: `${width}px`, height: `${height}px` });
  return node;
};
const pic = (layer, ox, oy) => place(h('img', { src: RA + layer.file, alt: '', draggable: false }), layer, ox, oy);
const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

// A block of native art (box = x, y, width, height on the 760x680 stage) fitted to the window.
function overlay(host, box, signal) {
  const art = h('div.qt-art', { style: { width: `${box.width}px`, height: `${box.height}px` } });
  const block = h('div.qt-block', { style: { '--bw': String(box.width), '--bh': String(box.height) } }, art);
  const root = h('div.qt-overlay', { role: 'dialog' }, block);
  host.append(root);
  const fit = () => block.style.setProperty('--g', String(Math.max(0.4, Math.min(1.6,
    (innerWidth - 24) / box.width, (innerHeight - 24) / box.height))));
  fit();
  addEventListener('resize', fit, { signal });
  return { root, art };
}

function okButton(ok, box, onClick) {
  const [x, y, width, height] = ok.hit;
  const button = place(h('button.qt-ok', { type: 'button', 'aria-label': 'OK', on: { click: onClick } }), { x, y, width, height }, box.x, box.y);
  button.append(pic(ok.up, x, y), Object.assign(pic(ok.over ?? ok.up, x, y), { className: 'qt-over' }));
  return button;
}

/** The face of a chest: a character card, a Gem card, or a weapon / event / item card. */
async function treasureFace(treasure, { loadCard, signal }) {
  if (treasure.card) {
    const card = await loadCard?.(treasure.value);
    const canvas = h('canvas', { width: 168, height: 240 });
    return card && await renderCharacterCard(canvas, card, { signal }).then(() => canvas, () => null);
  }
  if (treasure.type === 5 || (!treasure.grant && Number.isInteger(treasure.amount))) {
    const art = await loadTreasureArt(null, signal);
    const face = h('div');
    return art && await renderGemCardFace(face, art.gem, treasure.amount ?? treasure.value) ? face : null;
  }
  const reward = { type: treasure.type, id: treasure.value, slotType: treasure.slotType };
  const catalog = await readTreasureCatalog([reward], null, signal).catch(() => null);
  return catalog && await treasureCardFace(document, reward, catalog, signal).catch(() => null);
}

/** QuestTreasurePanel: resolves when OK is pressed (after the card has turned). */
export async function showQuestTreasure(host, treasure, { loadCard, signal }) {
  const all = await readIndex(signal);
  const art = all?.treasure;
  if (!art || signal.aborted) return;
  const lifetime = new AbortController();
  const scope = AbortSignal.any([signal, lifetime.signal]);
  const box = art.panel;
  const face = await treasureFace(treasure, { loadCard, signal: scope });
  const { root, art: stage } = overlay(host, box, scope);
  const pivot = h('div.qt-pivot', { style: { 'transform-origin': `${art.card.pivot[0] - box.x}px ${art.card.pivot[1] - box.y}px` } });
  const back = pic(art.card.back, box.x, box.y);
  pivot.append(back);
  if (face) {
    face.classList.add('qt-face');
    place(face, art.card.face, box.x, box.y);
    face.hidden = true;
    pivot.append(face);
  }
  let done;
  const finished = new Promise((resolve) => { done = resolve; });
  const ok = okButton(art.ok, box, () => { sound('click'); lifetime.abort(); root.remove(); done(); });
  ok.disabled = true;
  stage.append(pic(box, box.x, box.y), pivot, ok);
  signal.addEventListener('abort', () => { root.remove(); done(); }, { once: true });
  const { motion } = art;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduced) {
    stage.style.translate = `0 ${motion.slideFromY}px`;
    await pause(motion.slideDelayMs, scope);
    await stage.animate([{ translate: `0 ${motion.slideFromY}px` }, { translate: '0 0' }],
      { duration: motion.slideDurationMs, easing: 'cubic-bezier(.39,.575,.565,1)', fill: 'forwards' }).finished.catch(() => {});
    stage.style.translate = '0 0';
    await pause(motion.holdMs, scope);
  }
  if (face && !scope.aborted) {
    sound('click');
    const started = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        if (scope.aborted) return resolve();
        const ratio = reduced ? 1 : Math.min(1, (now - started) / motion.flipDurationMs);
        const angle = motion.flipDegrees * (ratio === 1 ? 1 : 1 - 2 ** (-10 * ratio));
        pivot.style.transform = `perspective(1400px) rotateY(${angle}deg)`;
        face.hidden = angle < motion.showFaceAtDeg;
        back.hidden = !face.hidden;
        if (ratio === 1) resolve(); else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    pivot.style.transform = 'none';
    face.style.transform = 'none';
  }
  ok.disabled = false;
  ok.focus({ preventScroll: true });
  return finished;
}

/** QuestView finish: the QUEST CLEAR or failed plate with its OK. */
export async function showQuestFinish(host, finish, { signal }) {
  const all = await readIndex(signal);
  const kind = finish?.result === 0 ? 'clear' : 'failed';
  const art = all?.quest?.[kind];
  if (!art || signal.aborted) return;
  const lifetime = new AbortController();
  const scope = AbortSignal.any([signal, lifetime.signal]);
  const { root, art: stage } = overlay(host, art.panel, scope);
  root.dataset.result = kind;
  sound(kind === 'clear' ? 'growth' : 'alert');
  return new Promise((resolve) => {
    const ok = okButton(art.ok, art.panel, () => { sound('click'); lifetime.abort(); root.remove(); resolve(); });
    // The plate's OK sits on its lower edge; the hit box may reach past the plate.
    stage.append(pic(art.panel, art.panel.x, art.panel.y), ok);
    stage.animate([{ opacity: 0, translate: '0 -30px' }, { opacity: 1, translate: '0 0' }], { duration: 300, easing: 'ease-out' });
    ok.focus({ preventScroll: true });
    signal.addEventListener('abort', () => { root.remove(); resolve(); }, { once: true });
  });
}
