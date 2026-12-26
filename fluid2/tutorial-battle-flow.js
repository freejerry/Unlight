const battleArt = '/source-login/battle-card-art/';
const portraits = '/fluid2/lobby-tutorial-reflow/flow/';

export const battleFlowArt = {
  back: '/fluid2/hd/battle-card-art/action-back-large.png',
  castle: '/source-login/quest-art/quest-battle-stage00-castle.png',
  evaristStand: battleArt + 'stand-1-stand.png',
  izacStand: battleArt + 'stand-11-stand.png',
  attackCrest: battleArt + 'dice-result-attack.png',
  defenseCrest: battleArt + 'dice-result-defense.png',
  portraits,
};

const copy = {
  zh: {
    draw: '抽牌階段', move: '移動階段', attack: '攻撃階段', defense: '防禦階段',
    descriptions: {
      draw: '從牌堆抽取規定數量的牌，加入手牌。',
      move: '調整距離、回復體力、更換角色，並決定攻擊順序。',
      attack: '依照攻擊順序進行攻擊與防禦。',
      defense: '交換攻守，抵擋對手的攻擊。',
    },
  },
  en: {
    draw: 'Draw Phase', move: 'Move Phase', attack: 'Attack Phase', defense: 'Defense Phase',
    descriptions: {
      draw: 'Draw the specified number of cards and add them to your hand.',
      move: 'Adjust distance, recover HP, switch characters, and determine attack order.',
      attack: 'Attack and defend according to the attack order.',
      defense: 'Switch roles and defend against the opponent’s attack.',
    },
  },
  ja: {
    draw: 'ドローフェイズ', move: '移動フェイズ', attack: '攻撃フェイズ', defense: '防御フェイズ',
    descriptions: {
      draw: '山札から規定枚数のカードを引き、手札に加える。',
      move: '距離の調整、体力の回復、キャラクターの交代を行い、攻撃順を決める。',
      attack: '攻撃順に従って攻撃と防御を行う。',
      defense: '攻守を交代し、相手の攻撃を防御する。',
    },
  },
};

const codes = { draw: 'DRAW', move: 'MOVE', attack: 'ATK', defense: 'DEF' };
const detailChoices = new Set(['draw', 'movement', 'attack', 'defense']);
const detailText = {
  zh: '看更詳細的說明',
  en: 'Click for details',
  ja: '詳しい説明を見る',
};

export function renderBattleFlowChoice(name, art, language) {
  if (!detailChoices.has(name)) return false;
  art.classList.add('tutorial-flow-choice');
  art.setAttribute('data-i18n-skip', '');
  art.lang = language === 'zh' ? 'zh-Hant' : language;
  art.textContent = detailText[language] ?? detailText.zh;
  return true;
}

function image(src, className) {
  return `<img src="${src}" class="tutorial-flow-${className}" alt="" draggable="false">`;
}

function drawArt() {
  return `
    <div class="tutorial-flow-deck"><span class="tutorial-flow-deck-card"></span></div>
    <span class="tutorial-flow-draw-arrow"></span>
    <div class="tutorial-flow-drawn-hand">${'<span class="tutorial-flow-draw-card"></span>'.repeat(5)}</div>`;
}

function moveArt(art) {
  return `
    ${image(art.evaristStand, 'move-actor tutorial-flow-move-actor--left')}
    <div class="tutorial-flow-move-directions">
      <span class="tutorial-flow-move-direction tutorial-flow-move-direction--left"></span>
      <span class="tutorial-flow-move-direction"></span>
    </div>
    ${image(art.izacStand, 'move-actor tutorial-flow-move-actor--right')}`;
}

function combatRole(pose, role, art) {
  return `<div class="tutorial-flow-role tutorial-flow-role--${role}">
    ${image(`${art.portraits}${pose}-${role}.png`, `role-portrait tutorial-flow-pose--${pose}-${role}`)}
    <div class="tutorial-flow-role-label">
      ${image(art[`${role}Crest`], 'role-crest')}
      <b lang="en">${codes[role]}</b>
    </div>
  </div>`;
}

export function createBattleFlowCard(phase, language, art = battleFlowArt) {
  const labels = copy[language] ?? copy.zh;
  const card = document.createElement('div');
  card.className = `tutorial-flow-phase-card tutorial-flow-phase-card--${phase}`;
  card.lang = language === 'zh' ? 'zh-Hant' : language;
  let header;
  let illustration;
  if (phase === 'attack' || phase === 'defense') {
    const other = phase === 'attack' ? 'defense' : 'attack';
    header = `<header class="tutorial-flow-phase-header tutorial-flow-phase-header--combat">
      <span class="tutorial-flow-combat-heading">${labels.attack}
        <b class="tutorial-flow-combat-code tutorial-flow-combat-code--${phase}" lang="en">${codes[phase]}</b>
      </span>
      <span class="tutorial-flow-combat-heading">${labels.defense}
        <b class="tutorial-flow-combat-code tutorial-flow-combat-code--${other}" lang="en">${codes[other]}</b>
      </span>
    </header>`;
    illustration = `<div class="tutorial-flow-art tutorial-flow-art--combat" aria-hidden="true">
      ${combatRole('evarist', phase, art)}
      ${combatRole('izac', other, art)}
    </div>`;
  } else {
    header = `<header class="tutorial-flow-phase-header">
      <span>${labels[phase]}</span><span class="tutorial-flow-phase-code" lang="en">${codes[phase]}</span>
    </header>`;
    illustration = `<div class="tutorial-flow-art tutorial-flow-art--${phase}" aria-hidden="true">
      ${phase === 'draw' ? drawArt() : moveArt(art)}
    </div>`;
    if (phase === 'draw') card.style.setProperty('--tutorial-flow-back', `url("${art.back}")`);
    if (phase === 'move') card.style.setProperty('--tutorial-flow-castle', `url("${art.castle}")`);
  }
  card.innerHTML = `${header}${illustration}<p class="tutorial-flow-phase-copy">${labels.descriptions[phase]}</p>`;
  return card;
}

// Positions and per-frame alpha multipliers from the SWF's four panel tracks.
// The opacity columns follow draw, move, attack, defense in that order, on a 0–256 scale.
const panels = [
  ['draw', 96, 184], ['move', 416, 184], ['attack', 416, 384], ['defense', 96, 384],
];
export const battleOverviewEnd = 105;
const panelOpacity = [
  [35, 0, 0, 0, 0],
  [50, 64, 26, 26, 26],
  [51, 128, 39, 39, 39],
  [52, 192, 51, 51, 51],
  [53, 256, 64, 64, 64],
  [61, 192, 128, 64, 64],
  [62, 128, 192, 64, 64],
  [63, 64, 256, 64, 64],
  [68, 64, 192, 128, 64],
  [69, 64, 128, 192, 64],
  [70, 64, 64, 256, 64],
  [74, 64, 64, 192, 128],
  [75, 64, 64, 128, 192],
  [76, 64, 64, 64, 256],
  [80, 128, 64, 64, 192],
  [81, 192, 64, 64, 128],
  [82, 256, 64, 64, 64],
  [86, 256, 112, 112, 112],
  [87, 256, 160, 160, 160],
  [88, 256, 208, 208, 208],
  [89, 256, 256, 256, 256],
];

export function mountBattleFlow(host, language, signal, {
  frameOffset = 0, panelReveal, overviewEnd = battleOverviewEnd - frameOffset, panelTrack,
}) {
  // The two battle tutorials share the highlight track after the initial four-frame reveal.
  const timeline = panelTrack ?? panelOpacity.map(([frame, ...values]) => [
    frame >= 50 && frame <= 53 ? frame - 50 + panelReveal : frame - frameOffset, ...values,
  ]);
  const stage = document.createElement('div');
  stage.className = 'tutorial-flow-stage';
  stage.hidden = true;
  stage.setAttribute('aria-hidden', 'true');
  stage.setAttribute('data-i18n-skip', '');
  let arrows;
  if (panelTrack) {
    arrows = document.createElement('img');
    arrows.className = 'tutorial-flow-arrows';
    arrows.alt = '';
    arrows.src = '/fluid2/lobby-tutorial-reflow/outline-battle-zh-90.webp';
    stage.append(arrows);
  }
  const slots = panels.map(([phase, x, y]) => {
    const slot = document.createElement('div');
    slot.className = 'tutorial-flow-slot';
    slot.style.left = `${x}px`;
    slot.style.top = `${y}px`;
    if (phase === 'attack' && language !== 'en') {
      const order = document.createElement('div');
      order.className = 'tutorial-flow-order';
      order.lang = language === 'ja' ? 'ja' : 'zh-Hant';
      order.innerHTML = '<span>先攻</span><span>後攻</span>';
      slot.append(order);
    }
    slot.append(createBattleFlowCard(phase, language));
    return slot;
  });
  stage.append(...slots);
  host.append(stage);
  signal.addEventListener('abort', () => stage.remove(), { once: true });

  function apply([, ...values]) {
    slots.forEach((slot, i) => { slot.style.opacity = String(values[i] / 256); });
    if (arrows) arrows.style.opacity = String(values[4] / 256);
  }

  return (start, stop, schedule) => {
    stage.hidden = start < timeline[0][0] || stop > overviewEnd;
    if (stage.hidden) return;
    apply(timeline.findLast(([frame]) => frame <= start));
    for (const row of timeline) {
      if (row[0] > start && row[0] < stop) schedule(row[0], () => apply(row));
    }
  };
}
