// A plain dock for classic screens whose main panel reads well when cropped and enlarged on a phone: the rest of the
// screen's controls become labelled buttons that forward to the classic ones, and its status lines become text.
import { h } from '../lib/dom.js';
import { layout } from '../lib/layout.js';

const visible = node => !!node && !node.hidden && !node.closest('[hidden]') && node.getClientRects().length > 0
  && node.ownerDocument.defaultView.getComputedStyle(node).visibility !== 'hidden';

export function simpleDock({ name, title, root, exclude = [], crop, share = .7, fullWhen = [], texts = [], buttons = [], groups = [] }) {
  return {
    name,
    match(doc) {
      if (layout() === 'wide') return false;
      const node = doc.querySelector(root);
      if (!visible(node)) return false;
      return !exclude.some(selector => visible(doc.querySelector(selector)));
    },
    mount(host, doc) {
      host.classList.add('simple-dock');
      const find = selector => doc.querySelector(selector);
      const back = buttons.find(entry => entry.back);
      const backButton = back ? h('button.btn.ghost.qd-back', { type: 'button', on: { click: () => find(back.selector)?.click() } }, back.label) : null;
      const textNodes = texts.map(entry => ({ entry, node: h('span.sd-text', null) }));
      const buttonNodes = buttons.filter(entry => !entry.back).map(entry => ({
        entry,
        node: h(`button.btn${entry.primary ? '.primary' : ''}.sd-btn`, { type: 'button', on: { click: () => find(entry.selector)?.click() } }, entry.label),
      }));
      const layoutGroups = groups.length ? groups : [buttonNodes.map(item => item.entry.label)];
      const rows = layoutGroups.map(labels => h('div.sd-row', null,
        ...buttonNodes.filter(item => labels.includes(item.entry.label)).map(item => item.node)));
      host.replaceChildren(
        h('header.qd-head', null, backButton, h('span.qd-title.display', null, title), h('span.spacer')),
        textNodes.length ? h('dl.sd-texts', null, ...textNodes.map(({ entry, node }) => h('div', null, h('dt', null, entry.label), h('dd', null, node)))) : null,
        ...rows);
      function update() {
        for (const { entry, node } of textNodes) {
          const source = find(entry.selector);
          node.textContent = (entry.attr ? source?.getAttribute(entry.attr) : source?.textContent)?.trim() ?? '';
        }
        for (const { entry, node } of buttonNodes) {
          const source = find(entry.selector);
          node.hidden = !visible(source);
          node.disabled = !!source?.disabled || source?.getAttribute('aria-disabled') === 'true';
        }
        if (backButton) backButton.disabled = !visible(find(back.selector));
      }
      update();
      return {
        share,
        update,
        // Panels the classic screen centres on the whole stage need the whole stage.
        crop: () => (fullWhen.some(selector => visible(find(selector))) ? null : typeof crop === 'function' ? crop(layout()) : crop),
        destroy() { host.classList.remove('simple-dock'); host.replaceChildren(); },
      };
    },
  };
}

// MatchingLobby: the channel and room lists, the create / quick buttons and the chat stay on the enlarged left panel.
export const matchDock = simpleDock({
  name: 'match',
  title: 'Duel',
  root: '#lobby-match',
  exclude: ['#quest-map-battle'],
  crop: { x: 0, y: 0, w: 368, h: 636 },
  fullWhen: ['#lobby-match .match-room-overlay'],
  texts: [
    { label: '牌組', selector: '#lobby-match-deck-label' },
    { label: 'Cost', selector: '#lobby-match-deck-cost' },
    { label: 'BP', selector: '#lobby-match-battle-point' },
    { label: '戰績', selector: '#lobby-match-battle-record' },
    { label: 'AP', selector: '#lobby-match-ap-gauge', attr: 'aria-label' },
  ],
  buttons: [
    { label: '‹ 大廳', selector: '#lobby-match-back', back: true },
    { label: '‹ 上一個牌組', selector: '#lobby-match-deck-back' },
    { label: '下一個牌組 ›', selector: '#lobby-match-deck-next' },
    { label: '紀錄', selector: '#lobby-match .source-record-open' },
    { label: '好友', selector: '#lobby-match .source-friend-open' },
    { label: '道具', selector: '#lobby-match .source-item-open' },
  ],
  groups: [['‹ 上一個牌組', '下一個牌組 ›'], ['紀錄', '好友', '道具']],
});

// Raid: the boss list and the world map stay on the enlarged stage; the rest becomes buttons.
export const raidDock = simpleDock({
  name: 'raid',
  title: 'Raid',
  root: '#lobby-raid',
  exclude: ['#quest-map-battle'],
  crop: { x: 0, y: 0, w: 760, h: 632 },
  share: .45,
  texts: [
    { label: '牌組', selector: '#lobby-raid-active-deck-name' },
    { label: '渦', selector: '#lobby-raid-count' },
    { label: 'AP', selector: '#lobby-raid-energy' },
  ],
  buttons: [
    { label: '‹ 大廳', selector: '#lobby-raid-back', back: true },
    { label: '‹ 上一個牌組', selector: '#lobby-raid-deck-back' },
    { label: '下一個牌組 ›', selector: '#lobby-raid-deck-next' },
    { label: '剩餘時間', selector: '#lobby-raid-sort-time' },
    { label: '發現者', selector: '#lobby-raid-sort-name' },
    { label: '稀有度', selector: '#lobby-raid-sort-rare' },
    { label: '輸入 Raid 代碼', selector: '#lobby-raid-code', primary: true },
    { label: '聊天', selector: '#lobby-raid-chat-open' },
    { label: '道具', selector: '#lobby-raid-item-open' },
  ],
  groups: [['輸入 Raid 代碼'], ['剩餘時間', '發現者', '稀有度'], ['‹ 上一個牌組', '下一個牌組 ›'], ['聊天', '道具']],
});

// Screens whose main panel is enough on a phone: the panel is cropped and enlarged, and every classic control left
// outside the crop (back, record, friends, items, page buttons...) becomes a labelled dock button automatically.
export function panelDock({ screen, title, crop: base, share = .62, wideOnShort = false }) {
  // Phone landscape is height-bound: a screen can then keep its whole width (the avatar, the fitting room) for free.
  const cropFor = () => (wideOnShort && layout() === 'short' ? { ...base, x: 0, w: 760 } : base);
  return {
    name: screen,
    match(doc) {
      if (layout() === 'wide') return false;
      const stage = doc.getElementById('stage');
      return stage?.dataset.screen === screen && !visible(doc.getElementById('quest-map-battle'));
    },
    mount(host, doc) {
      host.classList.add('simple-dock');
      const stage = doc.getElementById('stage');
      const row = h('div.sd-row.sd-auto');
      const backButton = h('button.btn.ghost.qd-back', { type: 'button' }, '‹ 返回');
      host.replaceChildren(h('header.qd-head', null, backButton, h('span.qd-title.display', null, title), h('span.spacer')), row);
      let key = '';
      let back = null;
      backButton.addEventListener('click', () => back?.click());
      function outside(button) {
        const crop = cropFor();
        const origin = stage.getBoundingClientRect();
        const box = button.getBoundingClientRect();
        const x = box.left - origin.left + box.width / 2;
        const y = box.top - origin.top + box.height / 2;
        return x < crop.x || x > crop.x + crop.w || y < crop.y || y > crop.y + crop.h;
      }
      function update() {
        const all = [...stage.querySelectorAll('button')].filter(button => visible(button) && !button.closest('dialog') && button.getAttribute('aria-label'));
        // The classic back button sits at the stage's top right (712, 0).
        back = all.find(button => /返回大廳/.test(button.getAttribute('aria-label'))
          && button.getBoundingClientRect().top - stage.getBoundingClientRect().top < 40) ?? null;
        backButton.disabled = !back;
        // The AP gauge only opens a tooltip.
        const rest = all.filter(button => button !== back && outside(button) && !/^AP\b/.test(button.getAttribute('aria-label')));
        const next = rest.map(button => `${button.getAttribute('aria-label')}:${button.disabled}:${button.getAttribute('aria-pressed')}`).join('|');
        if (next === key) return;
        key = next;
        row.replaceChildren(...rest.map(button => h('button.btn.sd-btn', {
          type: 'button', disabled: button.disabled || button.getAttribute('aria-disabled') === 'true',
          'aria-pressed': button.getAttribute('aria-pressed') ?? undefined, on: { click: () => button.click() },
        }, button.getAttribute('aria-label'))));
      }
      update();
      return {
        share,
        // A narrow button column beside the panel on phone landscape, so the panel keeps the height.
        side: (mode, width) => (mode === 'short' ? Math.min(170, width * .22) : Math.min(Math.max(width * .24, 300), 420)),
        update,
        crop: cropFor,
        destroy() { host.classList.remove('simple-dock'); host.replaceChildren(); },
      };
    },
  };
}

export const panelDocks = [
  panelDock({ screen: 'shop', wideOnShort: true, title: 'Shop', crop: { x: 0, y: 0, w: 580, h: 656 } }),
  panelDock({ screen: 'main-item', wideOnShort: true, title: 'Item', crop: { x: 0, y: 0, w: 580, h: 656 } }),
  panelDock({ screen: 'darkroom', title: 'DarkRoom', crop: { x: 0, y: 0, w: 760, h: 656 }, share: .55 }),
  panelDock({ screen: 'library', title: 'Library', crop: { x: 0, y: 0, w: 760, h: 660 }, share: .6 }),
  panelDock({ screen: 'options', title: 'Option', crop: { x: 220, y: 88, w: 320, h: 400 }, share: .6 }),
];

// Lobby drawers opened from the responsive Lobby (friends, bag): the drawer panel alone, enlarged.
function drawerDock({ selector, title, crop }) {
  return {
    name: selector,
    match: doc => layout() !== 'wide' && doc.getElementById('stage')?.dataset.screen === 'lobby' && visible(doc.querySelector(selector)),
    mount(host, doc) {
      host.classList.add('simple-dock');
      const panel = doc.querySelector(selector);
      const close = () => [...panel.querySelectorAll('button')].find(button => /關閉|close/i.test(button.getAttribute('aria-label') ?? ''));
      const backButton = h('button.btn.ghost.qd-back', { type: 'button', on: { click: () => close()?.click() } }, '‹ 關閉');
      host.replaceChildren(h('header.qd-head', null, backButton, h('span.qd-title.display', null, title), h('span.spacer')));
      const update = () => { backButton.disabled = !close(); };
      update();
      return { owns: node => node.contains(panel) || panel.contains(node), share: .62, side: (mode, width) => (mode === 'short' ? Math.min(170, width * .22) : 320), update, crop: () => crop,
        destroy() { host.classList.remove('simple-dock'); host.replaceChildren(); } };
    },
  };
}
panelDocks.push(
  drawerDock({ selector: '#lobby-friend', title: 'Friend', crop: { x: 121, y: 146, w: 536, h: 416 } }),
  drawerDock({ selector: '#lobby-item', title: 'Item', crop: { x: 494, y: 103, w: 216, h: 368 } }),
  drawerDock({ selector: '#lobby-record', title: 'Records', crop: { x: 50, y: 98, w: 656, h: 526 } }),
);
