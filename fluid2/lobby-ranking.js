const RANK_LIMIT = 100;
const ARROW_FRAMES = [-1, 1, 3, 4, 5];
const EVENT_TAB = 4;

export async function mountLobbyRanking(slot, session, signal) {
  const art = new URL('./lobby-art/', import.meta.url);
  let index;
  try {
    const response = await fetch(new URL('ranking.json', art), { redirect: 'error', signal });
    index = response.ok ? await response.json() : null;
  } catch { index = null; }
  if (!index || signal.aborted || typeof session.readLobbyRanking !== 'function') return;

  const doc = slot.ownerDocument;
  const add = (parent, tag, className = '') => {
    const node = doc.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  };
  const root = add(slot, 'div', 'lobby-ranking');
  const filters = add(root, 'div', 'lobby-ranking-tabs');
  const list = add(root, 'ol', 'lobby-ranking-list');
  list.tabIndex = 0;
  list.setAttribute('aria-label', '排行榜名次');
  const footer = add(root, 'div', 'lobby-ranking-own');
  const myRank = add(footer, 'span', 'lobby-ranking-my-rank');
  myRank.setAttribute('aria-label', '我的名次');
  const myPoint = add(footer, 'span', 'lobby-ranking-my-point');
  myPoint.setAttribute('aria-label', '我的分數');
  let selected = 1;
  const offsets = index.tabs.map(() => 0);

  function updateList() {
    const data = session.readLobbyRanking(selected)?.getRanking(0, RANK_LIMIT);
    const scrollTop = list.scrollTop;
    const entries = doc.createDocumentFragment();
    for (const [position, name] of (data?.names ?? []).entries()) {
      if (!name || (name === '------' && !data.points[position] && !data.arrows[position])) continue;
      const row = add(entries, 'li', 'lobby-ranking-row');
      row.value = position + 1;
      const rank = add(row, 'span', 'lobby-ranking-rank');
      rank.textContent = String(row.value);
      const layer = index.arrows[ARROW_FRAMES[data.arrows[position]]];
      if (layer) {
        const arrow = add(row, 'img', 'lobby-ranking-arrow');
        arrow.src = new URL(layer.file, art).href;
        arrow.alt = '';
      }
      add(row, 'span', 'lobby-ranking-name').textContent = name;
      add(row, 'span', 'lobby-ranking-point').textContent = `[${data.points[position]}]`;
    }
    if (!entries.childNodes.length) {
      const empty = add(entries, 'li', 'lobby-ranking-empty');
      empty.textContent = '目前沒有排行資料。';
    }
    list.replaceChildren(entries);
    list.scrollTop = scrollTop;
  }

  function updateMyRank() {
    const model = session.readLobbyRanking(selected);
    myRank.textContent = model?.myRank || '--';
    myPoint.textContent = model?.myPoint || '';
  }

  const labels = ['Battle.P weekly', 'Battle.P total', 'Quest.P total', 'Quest.P weekly', 'EVENT'];
  const tabs = index.tabs.map((name, tab) => {
    const source = index.buttons[name];
    const control = add(filters, 'button', 'lobby-ranking-button');
    control.type = 'button';
    control.style.order = source.hit[0];
    control.disabled = tab === EVENT_TAB;
    control.setAttribute('aria-label', labels[tab]);
    control.setAttribute('aria-pressed', String(tab === selected));
    for (const state of ['up', 'over', 'down']) {
      const image = add(control, 'img');
      image.alt = '';
      image.draggable = false;
      image.dataset.state = state;
      image.src = new URL(source[state].file, art).href;
    }
    control.addEventListener('click', () => {
      if (tab === selected) return;
      offsets[selected] = list.scrollTop;
      tabs[selected].setAttribute('aria-pressed', 'false');
      selected = tab;
      control.setAttribute('aria-pressed', 'true');
      updateList();
      updateMyRank();
      list.scrollTop = offsets[selected];
    }, { signal });
    return control;
  });

  const dialog = slot.closest('dialog');
  function update() {
    if (!dialog.open) return;
    updateList();
    updateMyRank();
  }
  dialog.addEventListener('toggle', update, { signal });
  session.subscribeLobbyRanking?.(event => {
    if (!dialog.open) return;
    if (event.rankType !== undefined && event.rankType !== session.readLobbyRanking(selected)?.kind) return;
    if (event.kind === 'list') updateList();
    else if (event.kind === 'my-rank') updateMyRank();
  }, { signal });
  slot.dataset.live = 'true';
  signal.addEventListener('abort', () => root.remove(), { once: true });
  update();
}
