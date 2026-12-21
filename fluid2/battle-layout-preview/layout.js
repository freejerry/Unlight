// Opt-in layout previews: the battle's own DOM, card and animation renderers stay in use.
const variants = ['a', 'b', 'c'];
const query = new URLSearchParams(location.search);
const requested = query.get('battleLayout');
const enabled = variants.includes(requested);
const root = document.documentElement;
let variant = requested;
let page = 0;
let expanded = false;
let chatOpen = false;
let battle;
let toolbar;
let stageObserver;

export function previewHandRect(side) {
  if (!root.dataset.battleLayout) return null;
  if (root.dataset.frame === 'portrait-preview') {
    const height = parseFloat(root.style.getPropertyValue('--preview-height')) || 1200;
    const top = 680;
    return { left: 8, right: 752, top, height: Math.max(100, height - top - 122) };
  }
  const split = side >= 200;
  const left = 168 - side;
  const right = split ? 580 : 520;
  if ((variant === 'b' && expanded) || (variant === 'c' && !chatOpen)) {
    return { left, right: split ? 580 + side : right, top: 464, height: 184 };
  }
  return { left, right, top: 464, height: split ? 184 : 92 };
}

function geometry(count, side) {
  const rect = previewHandRect(side);
  if (!rect) return null;
  const gap = 7;
  const zoom = parseFloat(root.style.getPropertyValue('--frame-zoom')) || 1;
  const portrait = root.dataset.frame === 'portrait-preview';
  const maxScale = portrait ? (expanded ? 3.1 : variant === 'c' ? 2.25 : 2.65) : 1.65;
  const minimum = Math.max(1, 44 / (56 * zoom));
  const singleRow = (rect.right - rect.left - 12 - Math.max(0, count - 1) * gap) / (Math.max(1, count) * 56);
  const desired = portrait ? maxScale : Math.max(minimum, Math.min(maxScale, singleRow));
  const scale = Math.max(.65, Math.min(maxScale, desired, (rect.height - 12) / 86));
  const columns = Math.max(1, Math.floor((rect.right - rect.left - 12 + gap) / (56 * scale + gap)));
  const rows = Math.max(1, Math.floor((rect.height - 12 + gap) / (86 * scale + gap)));
  const capacity = columns * rows;
  const pages = Math.max(1, Math.ceil(count / capacity));
  return { ...rect, gap, scale, columns, rows, capacity, pages };
}

export function previewHandPosition(index, count, side) {
  const fit = geometry(count, side);
  if (!fit) return null;
  const local = index % fit.capacity;
  const row = Math.floor(local / fit.columns);
  const pageCount = Math.min(fit.capacity, Math.max(1, count - Math.floor(index / fit.capacity) * fit.capacity));
  const rows = Math.ceil(pageCount / fit.columns);
  const columns = Math.min(fit.columns, pageCount - row * fit.columns);
  const blockHeight = rows * 86 * fit.scale + (rows - 1) * fit.gap;
  const centered = root.dataset.frame === 'portrait-preview';
  const insetX = centered ? (fit.right - fit.left - columns * 56 * fit.scale - (columns - 1) * fit.gap) / 2 : 6;
  const insetY = Math.max(6, (fit.height - blockHeight) / 2);
  return {
    x: Math.round(fit.left + insetX + fit.scale * 28 + (local % fit.columns) * (56 * fit.scale + fit.gap)),
    y: Math.round(fit.top + insetY + fit.scale * 43 + row * (86 * fit.scale + fit.gap)),
    scale: fit.scale,
  };
}

export function previewHandHidden(index, count, side) {
  const fit = geometry(count, side);
  return fit ? Math.floor(index / fit.capacity) !== Math.min(page, fit.pages - 1) : false;
}

function updateToolbar() {
  if (!battle || !toolbar) return;
  const hand = battle.querySelector('#quest-battle-player-hand');
  const count = Number(hand?.dataset.count ?? hand?.children.length ?? 0);
  const side = Math.max(0, (parseFloat(root.style.getPropertyValue('--frame-width')) - 760) / 2);
  const fit = geometry(count, side);
  page = Math.min(page, (fit?.pages ?? 1) - 1);
  const status = toolbar.querySelector('[data-count]');
  status.textContent = (page + 1) + '/' + (fit?.pages ?? 1) + '・' + count + ' 張';
  toolbar.querySelector('[data-page="-1"]').disabled = page === 0;
  toolbar.querySelector('[data-page="1"]').disabled = page >= (fit?.pages ?? 1) - 1;
  const expand = toolbar.querySelector('[data-expand]');
  expand.hidden = variant !== 'b';
  expand.textContent = expanded ? '收合手牌' : '展開手牌';
  const chat = toolbar.querySelector('[data-chat]');
  chat.hidden = variant !== 'c' && root.dataset.frame !== 'portrait-preview';
  chat.textContent = chatOpen ? '收合紀錄' : '紀錄';
  for (const button of toolbar.querySelectorAll('[data-variant]')) button.setAttribute('aria-pressed', String(button.dataset.variant === variant));
}

function changed(resize = false) {
  if (!battle) return;
  root.dataset.battleLayout = variant;
  root.toggleAttribute('data-battle-hand-expanded', expanded);
  root.toggleAttribute('data-battle-chat-open', chatOpen);
  if (resize) window.dispatchEvent(new Event('resize'));
  const rect = previewHandRect(Math.max(0, (parseFloat(root.style.getPropertyValue('--frame-width')) - 760) / 2));
  if (rect) {
    for (const [key, value] of Object.entries(rect)) root.style.setProperty('--layout-hand-' + key, value + 'px');
  }
  window.dispatchEvent(new Event('fluid2handlayoutchange'));
  updateToolbar();
}

function mount(next) {
  stageObserver?.disconnect();
  toolbar?.remove();
  battle = next;
  page = 0;
  expanded = false;
  chatOpen = false;
  if (!battle) {
    delete root.dataset.battleLayout;
    root.removeAttribute('data-battle-hand-expanded');
    root.removeAttribute('data-battle-chat-open');
    window.dispatchEvent(new Event('resize'));
    return;
  }
  toolbar = document.createElement('div');
  toolbar.id = 'battle-layout-toolbar';
  toolbar.setAttribute('aria-label', '戰鬥佈局預覽');
  toolbar.innerHTML = '<button type="button" data-variant="a">A</button><button type="button" data-variant="b">B</button><button type="button" data-variant="c">C</button><button type="button" data-page="-1" aria-label="上一頁手牌">‹</button><span data-count></span><button type="button" data-page="1" aria-label="下一頁手牌">›</button><button type="button" data-expand>展開手牌</button><button type="button" data-chat>紀錄</button>';
  document.body.append(toolbar);
  toolbar.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.variant) {
      variant = button.dataset.variant; expanded = false; chatOpen = false; page = 0;
      query.set('battleLayout', variant);
      history.replaceState(null, '', '?' + query);
    } else if (button.dataset.page) page += Number(button.dataset.page);
    else if ('expand' in button.dataset) { expanded = !expanded; page = 0; }
    else if ('chat' in button.dataset) { chatOpen = !chatOpen; page = 0; }
    changed();
  });
  stageObserver = new MutationObserver(records => {
    if (expanded && records.some(record => record.attributeName === 'data-phase')) {
      expanded = false; page = 0; changed();
    }
    updateToolbar();
  });
  stageObserver.observe(battle, { attributes: true, attributeFilter: ['data-phase'] });
  stageObserver.observe(battle.querySelector('#quest-battle-player-hand'), { childList: true, attributes: true, attributeFilter: ['data-count'] });
  // Close the hands drawer before a confirmed phase advances into the unchanged reveal/dice/feat sequence.
  battle.addEventListener('click', event => {
    if (expanded && event.target.closest('[data-move-command="done"],[data-combat-command="done"]')) {
      expanded = false; page = 0; changed();
    }
  }, { capture: true });
  changed(true);
}

if (enabled) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/fluid2/battle-layout-preview/preview.css';
  document.head.append(link);
  new MutationObserver(() => {
    const next = document.querySelector('#quest-map-battle:not([data-phase="opening"]):not([data-phase="terminal"]):has(#quest-battle-player-hand)');
    if (next !== battle) mount(next);
  }).observe(document.getElementById('stage'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] });
  window.addEventListener('resize', () => {
    if (battle) requestAnimationFrame(() => changed());
  });
}
