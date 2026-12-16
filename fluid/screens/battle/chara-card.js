// The character card of the duel, as CharaCardClip shows it: the card's own face (art, frame, level, HP, ATK, DEF —
// character-card.js draws it, damage included) and, turned over, the reverse with one tab per feat: phase, ranges,
// name, the cards it asks for, and the text of the tab chosen. A feat that is ready lights its tab.
// The card is built at its authored 168x240 and scaled by CSS (--cc-k); nothing of it is restyled.
import { renderCharacterCard } from '/source-login/character-card.js';
import { BATTLE_CARD_ART, battleCharacterReverse, formatBattleSkill } from '/source-login/battle-card.js';
import { h, clear } from '../../lib/dom.js';
import { sound } from '../../lib/audio.js';

const W = 168;
const H = 240;
const CHIP_TYPES = { 近: 'swd', 遠: 'gun', 移: 'mov', 特: 'str', 防: 'shd', 無: 'wld' };

// FeatInfo's requirement chips: one 19x11 chip per card asked for (type and number, + or - variants).
function chips(raw) {
  return String(raw ?? '').split(',').flatMap((token) => {
    const set = /\[([^\]]+)\]/.exec(token);
    const symbol = Object.keys(CHIP_TYPES).find((value) => token.includes(value));
    const type = set ? set[1].length > 1 && 'wld3' : CHIP_TYPES[symbol];
    const number = token.match(/[0-9]/)?.[0];
    if (!type || number === undefined) return [];
    const category = token.includes('+') ? 1 : token.includes('-') ? 2 : 0;
    return [{ type, frame: category * 10 + (Number(number) || 10) }];
  });
}

function sprite(layer, dx = 0, dy = 0) {
  const node = new Image();
  node.src = BATTLE_CARD_ART + layer.file;
  node.alt = '';
  node.draggable = false;
  Object.assign(node.style, { left: `${layer.x + dx}px`, top: `${layer.y + dy}px`, width: `${layer.width}px`, height: `${layer.height}px` });
  return node;
}

/**
 * createCharaCard({ signal }) → { node, update({ definition, damage, readyIds }), turn(back?) }
 * definition: a deck-character-catalog card (with skills); damage: maxHp - hp; readyIds: feats whose condition is met.
 */
export function createCharaCard({ signal } = {}) {
  const canvas = h('canvas.cc-front', { width: W, height: H });
  const rear = h('div.cc-rear', { hidden: true });
  const flip = h('div.cc-flip', null, canvas, rear);
  const node = h('div.cc', { dataset: { face: 'front' }, role: 'button', tabIndex: 0, 'aria-label': '角色卡（點一下翻面）' }, flip);
  const state = { key: '', skills: [], ready: new Set(), selected: 0, art: null, turning: false, definition: null };
  const artReady = battleCharacterReverse(signal).then((art) => { state.art = art; paintRear(); });

  function paintRear() {
    const { art, skills } = state;
    if (!art) return;
    clear(rear).append(sprite(art.plate));
    skills.forEach((skill, index) => {
      const y = 24 + index * 30;
      const selected = index === state.selected;
      const detail = formatBattleSkill(skill);
      const range = detail?.requirements.find(([name]) => name === '距離')?.[1] ?? '';
      rear.append(sprite(selected ? art.tab.selected : art.tab.up, 5, y));
      if (art.tab.phases[skill.kind]) rear.append(sprite(art.tab.phases[skill.kind], 5, y));
      for (const [key, frames] of Object.entries(art.tab.ranges)) rear.append(sprite(frames[Number(range.startsWith('全') || range.includes(key))], 5, y));
      const hit = art.tab.selected;
      const tab = h('button.cc-feat', { type: 'button', 'aria-pressed': String(selected),
        dataset: { ready: String(state.ready.has(skill.id)), kind: skill.kind ?? '' },
        style: { left: `${hit.x + 5}px`, top: `${hit.y + y}px`, width: `${hit.width}px`, height: `${hit.height}px` } },
      h('span.cc-feat-name', null, skill.name));
      tab.addEventListener('click', (event) => {
        event.stopPropagation();
        if (state.selected === index) return;
        sound('click');
        state.selected = index;
        paintRear();
      });
      rear.append(tab);
      const atlas = art.requirementChips;
      if (atlas) {
        chips(detail?.cardCondition).forEach(({ type, frame }, at) => {
          const source = atlas.sources[type];
          if (!source) return;
          const sx = (frame - 1) % atlas.columns * atlas.width;
          const sy = (source.row + Math.floor((frame - 1) / atlas.columns)) * atlas.height;
          rear.append(h('span.cc-chip', { style: { left: `${atlas.origin[0] + atlas.offset[0] + atlas.stepX * at}px`,
            top: `${atlas.origin[1] + atlas.offset[1] + atlas.stepY * index}px`, width: `${atlas.width}px`, height: `${atlas.height}px`,
            'background-image': `url("${BATTLE_CARD_ART}${atlas.file}")`, 'background-position': `-${sx}px -${sy}px` } }));
        });
      }
      if (selected && detail) rear.append(h('p.cc-text', null, detail.description));
    });
  }

  function show(back) {
    node.dataset.face = back ? 'back' : 'front';
    canvas.hidden = back;
    rear.hidden = !back;
  }

  // CharaCardClip turns on its vertical axis: the face closes to its edge, the other opens (0.3 s in all).
  async function turn(back = node.dataset.face === 'front') {
    if (state.turning || (back && !state.skills.length)) return;
    await artReady;
    state.turning = true;
    sound('flip');
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      if (!still) await flip.animate([{ transform: 'translateX(0) scaleX(1)' }, { transform: `translateX(${W / 2}px) scaleX(0)` }], { duration: 150, easing: 'ease-in' }).finished;
      show(back);
      if (!still) await flip.animate([{ transform: `translateX(${W / 2}px) scaleX(0)` }, { transform: 'translateX(0) scaleX(1)' }], { duration: 150, easing: 'ease-out' }).finished;
    } catch { /* removed while turning */ } finally { state.turning = false; }
  }
  node.addEventListener('click', () => void turn());
  node.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void turn(); } });

  function update({ definition, damage = 0, readyIds = [] }) {
    if (!definition) return;
    const key = `${definition.id}:${damage}`;
    if (key !== state.key) {
      state.key = key;
      void renderCharacterCard(canvas, definition, { signal, damage: Math.max(0, damage | 0) }).catch(() => false);
    }
    const skills = definition.skills ?? [];
    const ready = new Set(readyIds);
    const readyKey = skills.map((skill) => `${skill.id}${ready.has(skill.id) ? '!' : ''}`).join(',');
    if (definition !== state.definition || readyKey !== state.readyKey) {
      if (definition !== state.definition) state.selected = 0;
      state.definition = definition;
      state.skills = skills;
      state.ready = ready;
      state.readyKey = readyKey;
      node.dataset.ready = String(skills.some((skill) => ready.has(skill.id)));
      paintRear();
    }
  }

  return { node, update, turn, show };
}
