import { LANG } from './language.js';
import { positionStageDialog, stageRect } from './stage-zoom.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { directoryButton } from './lobby-directory.js';
const art = new URL('./lobby-record-art/', import.meta.url);
const categories = [
  ['all', 'ALL', null], ['avatar', 'Avatar', 0], ['duel', 'Duel', 1],
  ['quest', 'Quest', 2], ['event', 'Event', 4], ['friend', 'Friend', 3],
];
const tabs = ['active', 'finished'];
const viewStates = new WeakMap();

function add(parent, tag, id, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (id) node.id = `lobby-record${id === true ? '' : `-${id}`}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function sprite(parent, layer, className, dx = 0, dy = 0) {
  if (!layer) return;
  const image = add(parent, 'img', null, className ?? 'lobby-record-art');
  image.alt = '';
  image.src = new URL(layer.file, art).href;
  place(image, layer.x + dx, layer.y + dy, layer.width, layer.height);
  return image;
}

function artButton(parent, id, label, model, dx = 0, dy = 0) {
  const [x, y, width, height] = model.hit;
  const button = add(parent, 'button', id, 'lobby-record-button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, x + dx, y + dy, width, height);
  for (const state of ['up', 'over', 'down']) {
    sprite(button, model[state], `lobby-record-art lobby-record-skin-${state}`, -x, -y);
  }
  return button;
}

function displayText(value) {
  return (value ?? '').replace(/<br\s*\/?\s*>|\\n/gi, '\n')
    .replace(/<\/?(?:font|b|i|u)(?:\s+[^>]*)?>/gi, '')
    .replace(/&(?:amp|lt|gt|quot|nbsp);/g, entity => ({
      '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&nbsp;': '\u00a0',
    })[entity]);
}

const WEEKDAYS = { ja: '日月火水木金土', en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] };

function parseDate(value) {
  return value ? new Date(value) : null;
}

function deadlineText(value) {
  const date = parseDate(value);
  if (!date || !Number.isFinite(date.getTime())) return value || '---';
  const weekday = WEEKDAYS[LANG] ? WEEKDAYS[LANG][date.getDay()] : '日一二三四五六'[date.getDay()];
  return `${date.getMonth() + 1}/${date.getDate()}(${weekday}) ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function categoryChooser(panel, current, signal, onChange) {
  const frame = add(panel, 'div', null, 'lobby-record-category-frame');
  const trigger = add(frame, 'button', 'category');
  trigger.type = 'button';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-label', '成就類別');
  trigger.setAttribute('aria-controls', 'lobby-record-category-menu');
  trigger.setAttribute('aria-expanded', 'false');
  const menu = add(frame, 'div', 'category-menu');
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', '成就類別');
  menu.hidden = true;
  let active = current;
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal });
  const options = categories.map(([category, label], index) => {
    const option = add(menu, 'button', `category-${category}`);
    option.type = 'button';
    option.tabIndex = -1;
    option.dataset.category = category;
    option.setAttribute('role', 'option');
    option.textContent = label;
    listen(option, 'pointermove', () => highlight(index));
    listen(option, 'pointerdown', event => event.preventDefault());
    listen(option, 'click', () => choose(index));
    return option;
  });

  function commitLabel() {
    trigger.dataset.category = categories[current][0];
    trigger.textContent = categories[current][1];
    for (const [index, option] of options.entries()) option.setAttribute('aria-selected', String(index === current));
  }

  function highlight(index) {
    active = Math.max(0, Math.min(options.length - 1, index));
    trigger.setAttribute('aria-activedescendant', options[active].id);
    for (const [i, option] of options.entries()) option.classList.toggle('lobby-record-category-active', i === active);
  }

  function toggle(expanded) {
    menu.hidden = !expanded;
    trigger.setAttribute('aria-expanded', String(expanded));
    if (expanded) highlight(current);
    else trigger.removeAttribute('aria-activedescendant');
  }

  function choose(index) {
    toggle(false);
    focusForKeyboard(trigger);
    if (index === current) return;
    current = index;
    commitLabel();
    onChange(index);
  }

  listen(trigger, 'click', () => toggle(menu.hidden));
  listen(trigger, 'keydown', event => {
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
        if (menu.hidden) toggle(true);
        else highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
        break;
      case 'Home':
      case 'End':
        if (menu.hidden) return;
        highlight(event.key === 'Home' ? 0 : options.length - 1);
        break;
      case 'Enter':
      case ' ':
        if (menu.hidden) return;
        choose(active);
        break;
      case 'Escape':
        if (menu.hidden) return;
        toggle(false);
        event.stopPropagation();
        break;
      case 'Tab':
        toggle(false);
        return;
      default:
        return;
    }
    event.preventDefault();
  });
  listen(panel.parentElement, 'pointerdown', event => {
    if (!menu.hidden && !frame.contains(event.target)) toggle(false);
  });
  commitLabel();
  return trigger;
}

function recordConditions(row, entry, catalogue) {
  if (!(entry.successCondition > 0)) return [];
  const type = entry.conditionType;
  const multiple = [5, 6, 7, 16].includes(type);
  const criteria = multiple ? entry.condition.split('_').map(part => part.split(',')) :
    [[entry.condition.split(',')[0], entry.successCondition]];
  const progress = row.progress?.split(',');
  const visible = [];
  // AchievementInfoScene keeps three lines and skips already cleared early criteria.
  for (const [index, [id, target]] of criteria.entries()) {
    const goal = Number(target);
    if (!Number.isFinite(goal)) continue;
    const current = progress ? Number(progress[index] ?? 0) || 0 : null;
    const met = current !== null && current >= goal;
    if (met && criteria.length - 3 + visible.length > index) continue;
    const counted = goal < 99999;
    const name = catalogue.conditionNames?.[type]?.[id] ?? '';
    const title = counted ? (catalogue.conditionLabels?.[type] ?? '').replaceAll('__NAME__', name) : '';
    const count = current === null ? '' : counted ? `${met ? goal : current}/${goal}` : String(current);
    visible.push({ title, count, met: met && counted });
    if (visible.length === 3) break;
  }
  return visible;
}

async function loadRecordArt(signal) {
  async function read(file) {
    const response = await fetch(new URL(file, art), { signal });
    if (!response.ok) throw new Error(file);
    return response.json();
  }
  const manifest = await read('index.json');
  const catalogue = await read(manifest.catalogue);
  return { manifest, catalogue };
}

// AchievementListView shows with Quad.easeOut and hides with Sine.easeOut.
function animate(panel, from, to, duration, easing, signal) {
  return new Promise(resolve => {
    let frame;
    const start = performance.now();
    const move = value => { panel.style.transform = `translateY(${value}px)`; };
    function finish(completed) {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', cancel);
      resolve(completed);
    }
    function cancel() { finish(false); }
    function step(now) {
      const time = Math.min(1, Math.max(0, (now - start) / duration));
      move(from + (to - from) * easing(time));
      if (time === 1) finish(true);
      else frame = requestAnimationFrame(step);
    }
    if (signal.aborted) return resolve(false);
    if (panel.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move(to);
      return resolve(true);
    }
    move(from);
    signal.addEventListener('abort', cancel, { once: true });
    frame = requestAnimationFrame(step);
  });
}

export function mountLobbyRecord(view, { session, trigger, signal, canOpen, onOpen, onClose, listenTrigger = true,
  standalone = false, heading: pageHeading } = {}) {
  const lifetime = new AbortController();
  let current = null;
  let pending = false;
  const pageSize = 16;
  const display = viewStates.get(session) ?? { tab: 0, category: 0, title: 0, pages: tabs.map(() => Array(categories.length).fill(0)) };
  if (session) viewStates.set(session, display);
  const isOpen = () => pending || current !== null;

  function dispose() {
    lifetime.abort();
    current?.controller.abort();
    current?.shell.remove();
    current = null;
    pending = false;
    trigger?.setAttribute('aria-expanded', 'false');
    signal?.removeEventListener('abort', dispose);
  }

  async function close() {
    const instance = current;
    if (!instance || instance.panel.dataset.state === 'closing') return false;
    const { panel, shell, controller, transition } = instance;
    const translate = stageRect(panel).top - stageRect(shell).top - instance.Y;
    panel.dataset.state = 'closing';
    panel.inert = true;
    transition.abort();
    if (!await animate(panel, translate, -220, 150, time => Math.sin(time * Math.PI / 2), controller.signal)) return false;
    controller.abort();
    shell.remove();
    current = null;
    trigger?.setAttribute('aria-expanded', 'false');
    if (trigger?.isConnected) focusForKeyboard(trigger);
    onClose?.();
    return true;
  }

  async function open() {
    if (isOpen() || lifetime.signal.aborted || !view.isConnected || canOpen?.() === false) return false;
    pending = true;
    let assets;
    try {
      assets = await loadRecordArt(lifetime.signal);
    } catch {
      pending = false;
      return false;
    }
    pending = false;
    if (lifetime.signal.aborted || !view.isConnected || canOpen?.() === false) return false;

    const { manifest, catalogue } = assets;
    const controller = new AbortController();
    const transition = new AbortController();
    const modal = controller.signal;
    modal.addEventListener('abort', () => transition.abort(), { once: true });
    const shell = add(view, standalone ? 'div' : 'dialog', 'shell');
    if (!standalone) shell.setAttribute('aria-label', '成就');
    const panel = add(shell, 'section', true);
    panel.dataset.state = 'opening';
    const [X, Y] = manifest.origin;
    current = { shell, panel, controller, transition, Y };
    if (!standalone) {
      panel.style.transform = 'translateY(-220px)';
      place(panel, X, Y, manifest.panel.width, manifest.panel.height);
      const stage = view.closest('#stage') ?? view;
      const position = () => {
        const box = stageRect(stage);
        positionStageDialog(shell, box.left, box.top);
        Object.assign(shell.style, { width: '780px', height: '680px' });
      };
      const window = view.ownerDocument.defaultView;
      window.addEventListener('resize', position, { signal: modal });
      window.addEventListener('scroll', position, { capture: true, signal: modal });
      position();
      sprite(panel, manifest.panel);
    }
    const button = (parent, id, label, model) => standalone
      ? directoryButton(parent, `lobby-record-${id}`, label) : artButton(parent, id, label, model);
    const heading = standalone ? null : add(panel, 'div', 'heading');
    const toolbar = standalone ? add(panel, 'div', null, 'lobby-directory-toolbar') : panel;
    if (pageHeading) toolbar.append(pageHeading);
    const tabGroup = standalone ? add(toolbar, 'div', null, 'lobby-directory-filters') : toolbar;
    const tabButtons = tabs.map((name, index) => button(tabGroup, `tab-${name}`, index ? '已完成' : '進行中', manifest.tabs[index]));
    const closeButton = standalone ? null : artButton(panel, 'close', '關閉成就', manifest.buttons.close);
    const category = categoryChooser(toolbar, display.category, modal, index => {
      display.category = index;
      display.title = index;
      selected = null;
      if (standalone) list.scrollTop = 0;
      render();
    });
    const list = add(panel, 'div', 'rows');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', '成就清單');
    if (standalone) list.tabIndex = 0;
    const prev = standalone ? null : button(panel, 'prev', '上一頁', manifest.buttons.previous);
    const page = standalone ? null : add(panel, 'output', 'page');
    const next = standalone ? null : button(panel, 'next', '下一頁', manifest.buttons.next);
    const emptyDetails = standalone ? add(panel, 'p', 'empty-detail') : null;
    if (emptyDetails) emptyDetails.textContent = '選擇一項成就以查看達成條件。';
    const details = add(panel, 'section', 'detail');
    const title = add(details, 'h2', 'detail-title');
    const explanation = add(details, 'p', 'detail-explanation');
    const conditions = add(details, 'div', 'detail-conditions');
    const deadline = add(details, 'div', 'detail-deadline');
    const deadlineLabel = add(deadline, 'span');
    const deadlineValue = add(deadline, 'span');
    const code = add(details, 'div', 'detail-code');
    let selected = null;
    let visibleRows = [];
    let snapshot = session?.readAchievementRecords?.() ?? { status: 'unknown', rows: [] };
    display.pages[display.tab][display.category] = 0;

    function showHeading() {
      if (!heading) return;
      heading.replaceChildren();
      sprite(heading, manifest.categoryTitles[display.title]);
    }

    function showDetails() {
      const data = visibleRows.find(({ row }) => row.achievementId === selected);
      details.hidden = !data;
      if (emptyDetails) emptyDetails.hidden = Boolean(data);
      if (!data) {
        delete details.dataset.achievementId;
        title.textContent = '';
        explanation.textContent = '';
        conditions.replaceChildren();
        deadlineLabel.textContent = '';
        deadlineValue.textContent = '';
        code.textContent = '';
        return;
      }
      const { row, entry } = data;
      details.dataset.achievementId = String(selected);
      title.textContent = displayText(entry.caption);
      explanation.textContent = displayText(entry.explanation);
      deadlineLabel.textContent = '有效期限';
      deadlineValue.textContent = deadlineText(entry.deadline || row.endAt);
      deadlineValue.classList.toggle('lobby-record-red', row.state === 2);
      code.textContent = row.code ? `達成代碼:   ${row.code}` : '';
      conditions.replaceChildren();
      for (const { title, count, met } of recordConditions(row, entry, catalogue)) {
        const line = add(conditions, 'div');
        add(line, 'span').textContent = title;
        const value = add(line, 'span');
        value.textContent = count;
        value.classList.toggle('lobby-record-red', met);
      }
    }

    function selectRecord(row, entry) {
      selected = row.achievementId;
      for (const button of list.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.achievementId) === selected));
      }
      if (display.category === 0) {
        display.title = entry.kind;
        showHeading();
      }
      showDetails();
    }

    function paintRows(index) {
      const focusedId = view.ownerDocument.activeElement?.dataset.achievementId;
      const scrollTop = list.scrollTop;
      list.replaceChildren();
      if (standalone && visibleRows.length === 0) {
        const status = add(list, 'p', null, 'lobby-directory-empty');
        status.setAttribute('role', 'status');
        status.textContent = snapshot.status === 'ready' ? '此類別沒有成就。'
          : snapshot.status === 'unavailable' ? '目前無法載入成就。' : '正在載入成就…';
        return;
      }
      const entries = standalone ? visibleRows : visibleRows.slice(index * pageSize, (index + 1) * pageSize);
      for (const [line, { row, entry }] of entries.entries()) {
        const y = 63 + line * 16;
        const rowModel = manifest.rows.panel;
        const [hitX, hitY] = rowModel.hit;
        const button = standalone ? directoryButton(list, null, '') : artButton(list, null, displayText(entry.caption), rowModel, 16, y);
        if (standalone) button.setAttribute('aria-label', displayText(entry.caption));
        button.classList.add('lobby-record-row');
        button.style.setProperty('--record-row-blend', rowModel.blendMode ?? 'normal');
        const id = String(row.achievementId);
        button.dataset.achievementId = id;
        button.dataset.state = String(row.state);
        if (row.progress !== null && row.progress !== undefined) button.dataset.progress = row.progress;
        button.setAttribute('aria-pressed', String(row.achievementId === selected));
        if (standalone) sprite(button, manifest.rows.icons[entry.kind], 'lobby-record-art lobby-record-row-icon');
        else {
          sprite(button, manifest.rows.selected, 'lobby-record-art lobby-record-selected', -hitX, -hitY);
          sprite(button, manifest.rows.icons[entry.kind], null, -hitX, -hitY);
          // AchievementClip: the row's mouse area is its skin plus the two 28 px Labels, _name (x 34, 355 wide) and
          // _endTime (x 415, 355 wide), so a press right of the deadline or on the next row's upper half still picks it.
          const hit = add(button, 'span', null, 'lobby-record-row-hit');
          place(hit, 34 - hitX, -hitY, 736, 28);
          const [left, top, right, bottom] = [hitX - 34, hitY, hitX - 34 + rowModel.hit[2], hitY + rowModel.hit[3]];
          hit.style.clipPath = `polygon(evenodd, 0 0, 736px 0, 736px 28px, 0 28px, 0 0, ${left}px ${top}px, ${right}px ${top}px, `
            + `${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`;
        }
        const name = add(button, 'span', null, 'lobby-record-row-name');
        if (!standalone) place(name, 34 - hitX, -hitY, 355, 16);
        name.textContent = displayText(entry.caption);
        const end = add(button, 'span', null, 'lobby-record-row-deadline');
        if (!standalone) place(end, 415 - hitX, -hitY, 176, 16);
        end.append('有效期限:');
        const endValue = add(end, 'span');
        const time = entry.deadline || row.endAt;
        endValue.textContent = deadlineText(time);
        endValue.classList.toggle('lobby-record-red', Boolean(time) && row.state === 2);
        button.addEventListener('click', () => selectRecord(row, entry));
        if (id === focusedId) focusForKeyboard(button);
      }
      if (standalone) list.scrollTop = scrollTop;
    }

    function render() {
      panel.dataset.status = snapshot.status;
      panel.dataset.tab = tabs[display.tab];
      panel.dataset.category = categories[display.category][0];
      const [, , kind] = categories[display.category];
      const now = Date.now();
      visibleRows = [];
      for (const row of snapshot.rows) {
        const entry = catalogue.entries[row.achievementId];
        if (!entry || ![0, 1, 2, 3, 4].includes(entry.kind) || (kind !== null && entry.kind !== kind)) continue;
        if (display.tab === 0 ? row.state !== 0 : row.state !== 1 && row.state !== 2) continue;
        if (entry.deadline && !(parseDate(entry.deadline) > now)) continue;
        visibleRows.push({ row, entry });
      }
      visibleRows.sort((left, right) => left.entry.kind - right.entry.kind || left.row.achievementId - right.row.achievementId);
      const pages = display.pages[display.tab];
      const max = Math.max(1, Math.ceil(visibleRows.length / pageSize));
      const index = pages[display.category] = Math.min(pages[display.category], max - 1);
      if (page) {
        const focused = view.ownerDocument.activeElement;
        prev.hidden = index === 0;
        next.hidden = index >= max - 1;
        page.textContent = `${index + 1}/${max}`;
        if (focused === prev && prev.hidden) focusForKeyboard(next.hidden ? category : next);
        if (focused === next && next.hidden) focusForKeyboard(prev.hidden ? category : prev);
      }
      for (const [i, button] of tabButtons.entries()) button.setAttribute('aria-pressed', String(display.tab === i));
      paintRows(index);
      showDetails();
      showHeading();
    }

    const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: modal });
    function changePage(delta) {
      display.pages[display.tab][display.category] += delta;
      render();
    }
    if (prev) listen(prev, 'click', () => { if (!prev.hidden) changePage(-1); });
    if (next) listen(next, 'click', () => { if (!next.hidden) changePage(1); });
    for (const [index, button] of tabButtons.entries()) listen(button, 'click', () => {
      if (display.tab === index) return;
      display.tab = index;
      selected = null;
      if (standalone) list.scrollTop = 0;
      render();
    });
    if (closeButton) listen(closeButton, 'click', () => { void close(); });
    listen(shell, 'cancel', event => {
      event.preventDefault();
      void close();
    });
    render();
    session?.subscribeAchievementRecords?.(nextSnapshot => {
      snapshot = nextSnapshot;
      render();
    }, { signal: modal });
    if (!standalone) openDialog(shell);
    trigger?.setAttribute('aria-expanded', 'true');
    onOpen?.();
    if (!standalone && !await animate(panel, -220, 0, 300, time => 1 - (1 - time) ** 2, transition.signal)) return false;
    panel.dataset.state = 'open';
    return true;
  }

  trigger?.setAttribute('aria-haspopup', 'dialog');
  trigger?.setAttribute('aria-expanded', 'false');
  if (listenTrigger) trigger?.addEventListener('click', () => { void open(); }, { signal: lifetime.signal });
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  return { open, close, isOpen, dispose };
}
