// The end of a battle: the original WIN / LOSE / DRAW / TIME UP art, the gems and experience, the bonus game
// (High / Low, take, next) with its original buttons, and the way back. It watches the same battle snapshot as the
// battle view (outcome, reward) and calls the port's reward commands.
import { h, clear } from '../../lib/dom.js';
import { sound } from '../../lib/audio.js';

const RA = '/source-login/quest-result-art/';
const OUTCOME_ART = { 0: 'win-10.png', 1: 'lose-23.png', 2: 'draw-18.png', 6: 'timeup-12.png' };
const OUTCOME_NAME = { 0: 'WIN', 1: 'LOSE', 2: 'DRAW', 3: 'DEAD END', 6: 'TIME UP' };
const GENRE = ['Gem', 'EXP', '道具', '角色卡', '武器卡', '活動卡', '寶石', '道具'];

function img(file, className = '') {
  const node = new Image();
  node.src = RA + file;
  node.alt = '';
  node.draggable = false;
  if (className) node.className = className;
  return node;
}

// The bonus controls are authored as 163x164 sprites around an 80x80 hit circle: crop each button to its hit box.
let controls = null;
const controlsReady = fetch(`${RA}index.json`).then((response) => response.json()).then((index) => { controls = index.bonus?.controls ?? null; })
  .catch(() => {});
function artButton(name, label, onClick) {
  const control = controls?.[name];
  if (!control?.hit) return h('button.btn.br-text-btn', { type: 'button', on: { click: onClick } }, label);
  const [hx, hy, hw, hh] = control.hit;
  const part = (sprite, className) => {
    const node = img(sprite.file, className);
    node.style.left = `${(sprite.x - hx) / hw * 100}%`;
    node.style.top = `${(sprite.y - hy) / hh * 100}%`;
    node.style.width = `${sprite.width / hw * 100}%`;
    node.style.height = `${sprite.height / hh * 100}%`;
    return node;
  };
  return h('button.art-btn.br-art', { type: 'button', 'aria-label': label, title: label, on: { click: onClick } },
    part(control.up, 'up'), part(control.over, 'over'));
}

export function mountBattleResult(battleRoot, { signal, port, onLeave }) {
  void controlsReady.then(() => { if (!signal?.aborted) paint(port.snapshot); });
  const overlay = h('section.br', { hidden: true, role: 'dialog', 'aria-label': '戰鬥結果' });
  battleRoot.append(overlay);
  let busy = false;
  let leaving = false;
  let shownKey = '';
  let appearing = false;
  let decisionHeard = '';

  async function run(work) {
    if (busy) return;
    busy = true;
    overlay.dataset.busy = 'true';
    try { await work(); } catch (error) { console.warn('battle result', error); } finally {
      busy = false;
      overlay.dataset.busy = 'false';
      paint(port.snapshot);
    }
  }

  function paint(snapshot) {
    const outcome = snapshot?.outcome;
    const finish = outcome?.duel ?? snapshot?.exchange?.duelFinish ?? null;
    if (!outcome && !finish) { overlay.hidden = true; return; }
    const reward = snapshot.reward ?? null;
    const key = JSON.stringify([outcome?.state, finish?.result, reward?.phase, reward?.round, reward?.decision, reward?.rolledDice, outcome?.canReturn, busy]);
    if (key === shownKey) return;
    const result = finish?.result;
    if (overlay.hidden) {
      // The battle view has shown the last hit by now (its port is the one the view presents); the hand fades
      // (getVanishAllHandCards, 0.5 s at the client's speed), then the result with its own cue (ulse16 / ulse15).
      if (!appearing) {
        appearing = true;
        setTimeout(() => {
          if (signal?.aborted) return;
          overlay.hidden = false;
          appearing = false;
          if (result === 0) sound('win'); else if (result === 1) sound('lose');
          paint(port.snapshot);
        }, Math.trunc(500 / 1.7));
      }
      return;
    }
    shownKey = key;
    if (reward?.decision && decisionHeard !== `${reward.round}:${reward.decision.won}`) {
      decisionHeard = `${reward.round}:${reward.decision.won}`;
      sound(reward.decision.won === false ? 'bonus-failure' : 'bonus-success');
    }
    const art = OUTCOME_ART[result];
    const awards = finish && Number.isInteger(finish.gems)
      ? h('div.br-awards', null,
        h('span', null, h('small', null, 'GEM'), h('b', null, `+${finish.gems}`)),
        h('span', null, h('small', null, 'EXP'), h('b', null, `+${finish.exp + (finish.expBonus ?? 0)}`)))
      : null;
    const parts = [
      h('div.br-outcome', null, art ? img(art) : h('b.display', null, OUTCOME_NAME[result] ?? 'FINISH')),
      awards,
    ];
    if (reward && reward.phase !== 'claimed') parts.push(bonus(reward));
    const canLeave = outcome?.canReturn === true;
    parts.push(h('footer.br-foot', null,
      outcome?.state === 'land-cleared' ? h('span.br-note', null, '這個地形已經通過。') : null,
      h('button.btn.primary.br-ok', { type: 'button', disabled: !canLeave || leaving, on: { click: () => {
        if (leaving) return;
        leaving = true;
        sound('click');
        void Promise.resolve(onLeave?.()).then((left) => { if (!left) leaving = false; paint(port.snapshot); });
      } } }, 'OK')));
    clear(overlay).append(h('div.br-card', null, ...parts));
  }

  function bonus(reward) {
    const dice = (reward.rolledDice?.length ? reward.rolledDice : reward.baseDice) ?? [];
    const total = dice.reduce((sum, value) => sum + value, 0);
    const choice = reward.choices?.find(Boolean);
    const decision = reward.decision;
    return h('section.br-bonus', null,
      h('header', null, 'Bonus Game', h('small', null, `第 ${reward.round ?? 1} 回`)),
      h('div.br-dice', null, dice.map((value) => h('span.br-die', null, String(value))),
        dice.length ? h('b.br-total', null, `= ${total}`) : null),
      h('ul.br-choices', null, (reward.choices ?? []).map((entry, index) => entry
        ? h('li', { dataset: { rank: String(index) } }, `${GENRE[entry.genre] ?? '獎勵'} ×${entry.amount}`) : null)),
      decision ? h('p.br-decision', null, decision.won === false ? '猜錯了…' : '猜對了！') : null,
      h('div.br-controls', null,
        reward.canGuess ? artButton('high', 'High', () => { sound('bonus-select'); return run(() => port.guessReward('high', { signal })); }) : null,
        reward.canGuess ? artButton('low', 'Low', () => { sound('bonus-select'); return run(() => port.guessReward('low', { signal })); }) : null,
        reward.canNext ? artButton('next', '繼續', () => { sound('click'); return run(() => port.nextReward({ signal })); }) : null,
        reward.canTake ? artButton('get', choice ? '拿取' : '結束', () => { sound('click'); return run(() => port.takeReward({ signal })); }) : null));
  }

  port.subscribe?.((snapshot) => paint(snapshot), { signal });
  paint(port.snapshot);
  return { paint };
}
