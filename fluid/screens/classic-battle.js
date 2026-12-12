// Touch controls for the classic battle stage (Quest, Duel and Raid share #quest-map-battle's layers).
// The battle itself stays the classic client's: this dock only mirrors its hand, table, move commands, OK button,
// phase and log, and forwards taps to the classic controls, so every rule and animation is the original's.
import { h } from '../lib/dom.js';
import { layout } from '../lib/layout.js';

// The field: opponent bar, phase bar, stands, range, HP bars (stage y 0..448). The classic bottom panel (own card,
// hand, log, OK, avatar) is what the dock replaces.
const FIELD = { x: 0, y: 0, w: 760, h: 448 };

const visible = node => !!node && !node.hidden && node.getClientRects().length > 0
  && node.ownerDocument.defaultView.getComputedStyle(node).visibility !== 'hidden';

function battleRoot(doc) {
  const node = doc.getElementById('quest-map-battle');
  return visible(node) ? node : null;
}

// The classic battle needs its whole stage for anything outside the field: results, dialogs, the character change,
// the opening and the event screens. The dock shows the full stage then.
function needsFullStage(doc, root) {
  if (doc.querySelector('#stage dialog[open]')) return true;
  for (const node of root.querySelectorAll('[id$="-result"], [class*="-result"]')) if (visible(node) && node.getBoundingClientRect().height > 100) return true;
  return false;
}

function cardKey(li) {
  return [li.dataset.cardId, li.dataset.up, li.dataset.playable, li.dataset.zone,
    li.querySelector('.quest-battle-card-primary')?.getAttribute('aria-disabled'),
    visible(li.querySelector('.quest-battle-card-rotate')) ? 'r' : ''].join(':');
}

export const battleDock = {
  match: doc => !!battleRoot(doc),
  mount(host, doc, { onFullChange }) {
    const root = battleRoot(doc);
    let full = false;
    let forced = false;

    const phase = h('span.bd-phase');
    const turn = h('span.bd-turn');
    const fullToggle = h('button.btn.ghost.bd-full', { type: 'button', on: { click: () => { full = !full; paint(); onFullChange(); } } }, '全畫面');
    const table = h('div.bd-table', { role: 'list', 'aria-label': '已出的牌' });
    const hand = h('div.bd-hand', { role: 'list', 'aria-label': '手牌' });
    const moves = h('div.bd-moves');
    const ok = h('button.btn.primary.bd-ok', { type: 'button', on: { click: () => pressDone() } }, 'OK');
    const log = h('div.bd-log', { 'aria-live': 'polite' });
    const logToggle = h('button.bd-log-toggle', { type: 'button', 'aria-label': '展開紀錄', on: { click: () => host.toggleAttribute('data-log-open') } }, '紀錄');
    host.replaceChildren(
      h('header.bd-head', null, phase, turn, h('span.spacer'), fullToggle),
      h('div.bd-table-wrap', null, h('span.bd-label', null, '已出'), table),
      hand,
      h('div.bd-actions', null, moves, ok),
      h('div.bd-log-wrap', null, logToggle, log));
    host.classList.add('battle-dock');

    const mirrors = new Map(); // classic li → { node, canvas, source }
    let handKey = '';
    let tableKey = '';

    function mirrorCard(li, small) {
      const source = li.querySelector('.quest-battle-card-primary canvas');
      const canvas = h('canvas', { width: source?.width ?? 56, height: source?.height ?? 86 });
      const primary = li.querySelector('.quest-battle-card-primary');
      const rotate = li.querySelector('.quest-battle-card-rotate');
      const disabled = primary?.getAttribute('aria-disabled') === 'true' || li.dataset.playable === 'false';
      const node = h('div.bd-card', { role: 'listitem', dataset: { up: li.dataset.up ?? '', disabled: String(disabled) } },
        h('button.bd-card-face', { type: 'button', 'aria-label': primary?.getAttribute('aria-label') ?? '', disabled,
          on: { click: () => primary?.click() } }, canvas),
        !small && visible(rotate) ? h('button.bd-rotate', { type: 'button', 'aria-label': rotate.getAttribute('aria-label') ?? '翻轉',
          on: { click: () => rotate.click() } }, '⟲') : null);
      mirrors.set(li, { canvas, source });
      return node;
    }

    function paintCards() {
      const handItems = [...doc.querySelectorAll('#quest-battle-player-hand > li')].filter(li => li.dataset.zone !== 'table');
      const tableItems = [...doc.querySelectorAll('#quest-battle-player-table > li')];
      const nextHand = handItems.map(cardKey).join('|');
      const nextTable = tableItems.map(cardKey).join('|');
      if (nextHand !== handKey || nextTable !== tableKey) {
        mirrors.clear();
        handKey = nextHand;
        tableKey = nextTable;
        hand.replaceChildren(...handItems.map(li => mirrorCard(li, false)));
        table.replaceChildren(...tableItems.map(li => mirrorCard(li, true)));
        host.style.setProperty('--cols', String(Math.max(3, Math.ceil(handItems.length / 2))));
      }
      for (const { canvas, source } of mirrors.values()) {
        if (!source) continue;
        if (canvas.width !== source.width || canvas.height !== source.height) { canvas.width = source.width; canvas.height = source.height; }
        const context = canvas.getContext('2d');
        context.clearRect(0, 0, canvas.width, canvas.height);
        try { context.drawImage(source, 0, 0); } catch { /* a canvas being resized */ }
      }
    }

    let movesKey = '';
    function paintMoves() {
      const buttons = [...doc.querySelectorAll('#quest-battle-move-controls button[data-move-command]')]
        .filter(button => button.dataset.moveCommand !== 'done');
      const shown = buttons.filter(visible);
      const key = shown.map(button => `${button.dataset.moveCommand}:${button.getAttribute('aria-disabled')}:${button.getAttribute('aria-pressed')}`).join('|');
      if (key === movesKey) return;
      movesKey = key;
      // The command icons are drawn on the table layer under the buttons; the buttons hold only their frames.
      const icons = [...doc.querySelectorAll('.quest-battle-table img')];
      moves.replaceChildren(...shown.map(button => {
        const box = button.getBoundingClientRect();
        const icon = icons.find(img => {
          const r = img.getBoundingClientRect();
          return r.width < 60 && r.left >= box.left - 2 && r.right <= box.right + 2 && r.top >= box.top - 2 && r.bottom <= box.bottom + 2;
        })?.getAttribute('src');
        const art = button.querySelector('.quest-battle-art-up')?.getAttribute('src');
        return h('button.bd-move', {
          type: 'button', 'aria-label': button.getAttribute('aria-label') ?? '', title: button.getAttribute('aria-label') ?? '',
          disabled: button.getAttribute('aria-disabled') === 'true', 'aria-pressed': button.getAttribute('aria-pressed') ?? 'false',
          dataset: { command: button.dataset.moveCommand }, on: { click: () => button.click() },
        }, art ? h('img.frame', { src: art, alt: '' }) : null, icon ? h('img.icon', { src: icon, alt: '' }) : null,
        art || icon ? null : button.getAttribute('aria-label'));
      }));
    }

    function doneButton() {
      return [...doc.querySelectorAll('#quest-battle-move-controls button[data-move-command="done"], #quest-battle-combat-controls button[data-combat-command="done"]')]
        .find(button => visible(button) && button.getAttribute('aria-disabled') !== 'true') ?? null;
    }
    function pressDone() { doneButton()?.click(); }

    let logText = '';
    function paintText() {
      // The classic status line empties while a card is being placed; keep the last phase shown.
      const status = doc.getElementById('quest-battle-status')?.textContent?.trim();
      if (status) phase.textContent = status;
      const turnValue = doc.getElementById('quest-battle-turn')?.textContent;
      turn.textContent = turnValue ? `第 ${turnValue} 回合` : '';
      const text = doc.getElementById('quest-battle-game-log')?.innerText ?? '';
      if (text !== logText) {
        logText = text;
        const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
        log.replaceChildren(...lines.slice(-40).map(line => h('p', null, line)));
        log.scrollTop = log.scrollHeight;
      }
      ok.disabled = !doneButton();
    }

    function paint() {
      fullToggle.setAttribute('aria-pressed', String(full));
      fullToggle.textContent = full ? '戰場' : '全畫面';
      paintCards();
      paintMoves();
      paintText();
    }
    paint();

    return {
      update() {
        const want = needsFullStage(doc, root);
        if (want !== forced) { forced = want; onFullChange(); }
        paint();
      },
      crop: () => (full || forced || layout() === 'wide' ? null : FIELD),
      destroy() { host.classList.remove('battle-dock'); host.removeAttribute('data-log-open'); host.replaceChildren(); },
    };
  },
};
