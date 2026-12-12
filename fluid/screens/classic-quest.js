// Touch controls for the classic quest map on phones. The map itself (lands, routes, the avatar walking, story
// and treasure screens) stays the classic client's; the dock gives the small quest list, the quest commands, the
// deck switch, AP, items and the way back a readable size, and forwards each tap to the classic control.
import { h } from '../lib/dom.js';
import { layout } from '../lib/layout.js';

const MAP = { x: 0, y: 0, w: 760, h: 632 };

const visible = node => !!node && !node.hidden && !node.closest('[hidden]') && node.getClientRects().length > 0
  && node.ownerDocument.defaultView.getComputedStyle(node).visibility !== 'hidden';

function mapRoot(doc) {
  const node = doc.getElementById('quest-map-view');
  if (!visible(node)) return null;
  if (visible(doc.getElementById('quest-map-battle'))) return null;
  return node;
}

export const questDock = {
  match: doc => layout() !== 'wide' && !!mapRoot(doc),
  mount(host, doc) {
    host.classList.add('quest-dock');
    const ap = h('span.qd-ap');
    const back = h('button.btn.ghost.qd-back', { type: 'button', on: { click: () => doc.getElementById('quest-map-back')?.click() } }, '‹ 大廳');
    const list = h('ol.qd-list', { 'aria-label': '任務列表' });
    const capacity = h('span.qd-capacity');
    const commands = h('div.qd-commands');
    const deckName = h('span.qd-deck-name');
    const deckPrev = h('button.btn.ghost.qd-deck-btn', { type: 'button', 'aria-label': '上一個牌組', on: { click: () => doc.getElementById('quest-map-deck-previous')?.click() } }, '‹');
    const deckNext = h('button.btn.ghost.qd-deck-btn', { type: 'button', 'aria-label': '下一個牌組', on: { click: () => doc.getElementById('quest-map-deck-next')?.click() } }, '›');
    const region = h('button.btn.qd-region', { type: 'button', on: { click: () => doc.getElementById('quest-map-region-open')?.click() } }, '選擇地圖');
    const item = h('button.btn.qd-item', { type: 'button', on: { click: () => doc.getElementById('quest-map-item-open')?.click() } }, '道具');
    const help = h('p.qd-help');
    host.replaceChildren(
      h('header.qd-head', null, back, h('span.qd-title.display', null, 'Quest'), h('span.spacer'), ap),
      h('section.glass.qd-list-panel', null, h('header', null, '任務列表', h('span.spacer'), capacity), list, help),
      commands,
      h('div.qd-deck', null, deckPrev, deckName, deckNext),
      h('div.qd-foot', null, region, item));

    let key = '';
    function paint() {
      const rows = [...doc.querySelectorAll('#quest-map-inventory > li')];
      const shownCommands = [...doc.querySelectorAll('#quest-map-view .quest-map-art-button')]
        .filter(button => visible(button) && !['quest-map-deck-previous', 'quest-map-deck-next', 'quest-map-region-open'].includes(button.id));
      const next = [
        rows.map(li => `${li.dataset.inventoryId}:${li.dataset.questStatus}:${li.querySelector('.quest-map-row-state')?.getAttribute('src') ?? ''}`).join(','),
        shownCommands.map(button => `${button.getAttribute('aria-label')}:${button.getAttribute('aria-disabled')}:${button.disabled}`).join(','),
      ].join('|');
      ap.textContent = doc.getElementById('quest-map-ap-gauge')?.getAttribute('aria-label') ?? '';
      capacity.textContent = doc.getElementById('quest-map-capacity')?.textContent ?? '';
      deckName.textContent = doc.getElementById('quest-map-active-deck-name')?.textContent ?? '';
      deckPrev.disabled = !visible(doc.getElementById('quest-map-deck-previous'));
      deckNext.disabled = !visible(doc.getElementById('quest-map-deck-next'));
      region.hidden = !visible(doc.getElementById('quest-map-region-open'));
      item.disabled = !visible(doc.getElementById('quest-map-item-open'));
      back.disabled = !visible(doc.getElementById('quest-map-back'));
      if (next === key) return;
      key = next;
      list.replaceChildren(...rows.map(li => {
        const open = li.querySelector('.quest-map-row-open');
        const text = selector => li.querySelector(selector)?.textContent ?? '';
        const state = li.querySelector('.quest-map-row-state')?.getAttribute('src');
        const kind = li.querySelector('.quest-map-row-kind')?.getAttribute('src');
        return h('li', null, h('button.qd-row', {
          type: 'button', disabled: !open || open.disabled, dataset: { status: li.dataset.questStatus ?? '' },
          on: { click: () => { open?.click(); help.textContent = li.dataset.help ?? ''; } },
        },
        h('span.qd-state', null, state ? h('img', { src: state, alt: '' }) : null),
        kind ? h('img.qd-kind', { src: kind, alt: '' }) : null,
        h('span.qd-level', null, text('.quest-map-row-level')),
        h('span.qd-name', null, text('.quest-map-row-name')),
        h('span.qd-rarity', null, h('img', { src: li.querySelector('.quest-map-row-rarity-art')?.getAttribute('src') ?? '', alt: '' }), text('.quest-map-row-rarity')),
        h('span.qd-cost', null, h('img', { src: li.querySelector('.quest-map-row-ap-art')?.getAttribute('src') ?? '', alt: '' }), text('.quest-map-row-ap')),
        h('span.sr-only', null, text('.sr-only'))));
      }));
      if (!rows.length) list.append(h('li.qd-empty', null, '點地圖上的地區搜尋新任務。'));
      commands.replaceChildren(...shownCommands.map(button => {
        const art = button.querySelector('img:not([class*="over"])')?.getAttribute('src');
        return h('button.btn.qd-command', { type: 'button', disabled: button.disabled || button.getAttribute('aria-disabled') === 'true',
          on: { click: () => button.click() } }, art ? h('img', { src: art, alt: '' }) : null, button.getAttribute('aria-label') ?? '');
      }));
    }
    paint();
    return {
      update: paint,
      crop: () => MAP,
      destroy() { host.classList.remove('quest-dock'); host.replaceChildren(); },
    };
  },
};
