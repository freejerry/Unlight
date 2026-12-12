// Records (achievements): the original tab, row icon and category art in a full screen list with a detail panel.
// Filtering, ordering and the progress lines follow source-login/lobby-record.js (AchievementListView).
import { h, clear } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';

const RA = '/source-login/lobby-record-art/';
const CATEGORIES = [['all', 'ALL', null], ['avatar', 'Avatar', 0], ['duel', 'Duel', 1], ['quest', 'Quest', 2], ['event', 'Event', 4], ['friend', 'Friend', 3]];
const TABS = [['active', '進行中'], ['finished', '已完成']];

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
function displayText(value) {
  return (value ?? '').replace(/<br\s*\/?\s*>|\\n/gi, '\n').replace(/<\/?(?:font|b|i|u)(?:\s+[^>]*)?>/gi, '')
    .replace(/&(?:amp|lt|gt|quot|nbsp);/g, entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&nbsp;': ' ' })[entity]);
}
function deadlineText(value) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return value || '---';
  return `${date.getMonth() + 1}/${date.getDate()}(${'日一二三四五六'[date.getDay()]}) ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}
// AchievementInfoScene: up to three lines, already-cleared early criteria are skipped.
function recordConditions(row, entry, catalogue) {
  if (!(entry.successCondition > 0)) return [];
  const type = entry.conditionType;
  const multiple = [5, 6, 7, 16].includes(type);
  const criteria = multiple ? entry.condition.split('_').map(part => part.split(',')) : [[entry.condition.split(',')[0], entry.successCondition]];
  const progress = row.progress?.split(',');
  const visible = [];
  for (const [index, [id, target]] of criteria.entries()) {
    const goal = Number(target);
    if (!Number.isFinite(goal)) continue;
    const current = progress ? Number(progress[index] ?? 0) || 0 : null;
    const met = current !== null && current >= goal;
    if (met && criteria.length - 3 + visible.length > index) continue;
    const counted = goal < 99999;
    const name = catalogue.conditionNames?.[type]?.[id] ?? '';
    const title = counted ? (catalogue.conditionLabels?.[type] ?? '').replaceAll('__NAME__', name) : '';
    visible.push({ title, current, goal, counted, met: met && counted });
    if (visible.length === 3) break;
  }
  return visible;
}

export async function mountRecord(host, { signal, app }) {
  const { session } = app;
  playScene('lobby');
  const manifest = await readJSON(`${RA}index.json`, signal);
  const catalogue = await readJSON(RA + manifest.catalogue, signal);
  const state = { tab: 0, category: 0, selected: null, snapshot: session.readAchievementRecords?.() ?? { status: 'unknown', rows: [] } };

  const tabs = h('nav.rc-tabs');
  const chips = h('div.rc-chips');
  const list = h('div.rc-list', { role: 'listbox', 'aria-label': '紀錄' });
  const detail = h('section.rc-detail.glass');
  const root = h('div.record', { dataset: { selected: 'false' } },
    h('header.s-head', null,
      h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
      h('h1.s-title.display', null, 'Record', h('small', null, '紀錄')), h('span.spacer')),
    h('main.rc-main', null, h('section.rc-browse', null, h('div.rc-bar', null, tabs, chips), h('div.rc-scroll', null, list)), detail));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });

  function rows() {
    const kind = CATEGORIES[state.category][2];
    const now = Date.now();
    const visible = [];
    for (const row of state.snapshot.rows ?? []) {
      const entry = catalogue.entries[row.achievementId];
      if (!entry || ![0, 1, 2, 3, 4].includes(entry.kind) || (kind !== null && entry.kind !== kind)) continue;
      if (state.tab === 0 ? row.state !== 0 : row.state !== 1 && row.state !== 2) continue;
      if (entry.deadline && !(new Date(entry.deadline) > now)) continue;
      visible.push({ row, entry });
    }
    return visible.sort((a, b) => a.entry.kind - b.entry.kind || a.row.achievementId - b.row.achievementId);
  }

  function paintBar() {
    clear(tabs);
    for (const [index, [, label]] of TABS.entries()) {
      const skin = manifest.tabs[index];
      tabs.append(h('button.rc-tab', { type: 'button', 'aria-label': label, 'aria-pressed': String(state.tab === index),
        on: { click: () => { if (state.tab === index) return; sound('click'); state.tab = index; state.selected = null; paint(); } } },
      h('img.up', { src: RA + skin.up.file, alt: '' }), h('img.over', { src: RA + skin.over.file, alt: '' })));
    }
    clear(chips);
    for (const [index, [, label]] of CATEGORIES.entries()) {
      chips.append(h('button.rc-chip', { type: 'button', 'aria-pressed': String(state.category === index),
        on: { click: () => { if (state.category === index) return; sound('click'); state.category = index; state.selected = null; paint(); } } }, label));
    }
  }

  function paintList() {
    clear(list);
    const visible = rows();
    if (state.snapshot.status !== 'ready') list.append(h('p.rc-empty', null, '讀取紀錄中…'));
    else if (!visible.length) list.append(h('p.rc-empty', null, '沒有紀錄。'));
    for (const { row, entry } of visible) {
      const icon = manifest.rows.icons[entry.kind];
      const time = entry.deadline || row.endAt;
      list.append(h('button.rc-row', { type: 'button', role: 'option', 'aria-selected': String(state.selected === row.achievementId),
        dataset: { state: String(row.state) }, on: { click: () => { sound('click'); state.selected = row.achievementId; paintList(); paintDetail(); } } },
      icon ? h('img.rc-icon', { src: RA + icon.file, alt: '' }) : h('span.rc-icon'),
      h('span.rc-name', null, displayText(entry.caption)),
      h('span.rc-deadline', { dataset: { late: String(Boolean(time) && row.state === 2) } }, time ? deadlineText(time) : '')));
    }
  }

  function paintDetail() {
    clear(detail);
    const found = rows().find(({ row }) => row.achievementId === state.selected);
    root.dataset.selected = String(Boolean(found));
    detail.append(h('header', null, h('span.display', null, found ? CATEGORIES.find(([, , kind]) => kind === found.entry.kind)?.[1] ?? '' : 'Record'),
      h('span.spacer'), found ? h('button.icon-btn.rc-close', { type: 'button', 'aria-label': '關閉', on: { click: () => { state.selected = null; paintList(); paintDetail(); } } }, '×') : null));
    if (!found) {
      detail.append(h('p.s-hint', null, '選擇一筆紀錄查看達成條件。'));
      return;
    }
    const { row, entry } = found;
    const time = entry.deadline || row.endAt;
    detail.append(h('div.rc-body', null,
      h('h2.rc-title', null, displayText(entry.caption)),
      entry.explanation ? h('p.rc-explain', null, displayText(entry.explanation)) : null,
      h('div.rc-conditions', null, recordConditions(row, entry, catalogue).map(line => h('div.rc-cond', { dataset: { met: String(line.met) } },
        h('span.rc-cond-title', null, line.title || '進度'),
        line.counted && line.current !== null ? h('span.rc-gauge', { style: { '--p': String(Math.min(1, line.current / line.goal)) } }, h('i')) : null,
        h('b', null, line.current === null ? '' : line.counted ? `${line.met ? line.goal : line.current}/${line.goal}` : String(line.current))))),
      h('p.rc-meta', null, '有效期限：', h('span', { dataset: { late: String(Boolean(time) && row.state === 2) } }, deadlineText(time))),
      row.code ? h('p.rc-meta', null, '達成代碼：', h('b', null, row.code)) : null,
      h('p.rc-meta', null, '狀態：', row.state === 0 ? '進行中' : row.state === 1 ? '已達成' : '已結束')));
  }

  function paint() {
    root.dataset.tab = TABS[state.tab][0];
    paintBar();
    paintList();
    paintDetail();
  }
  session.subscribeAchievementRecords?.(snapshot => { state.snapshot = snapshot; paintList(); paintDetail(); }, { signal });
  paint();
}
