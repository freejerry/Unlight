// view.scene.ranking.RankingArea with RankingList and view.image.ranking.BG: the Lobby's ranking panel.
const PAGE_ROWS = 10; // RankingList._PAGE_NUM
const LAST_PAGE = 9;
const ARROW_FRAMES = [-1, 1, 3, 4, 5]; // ArrowImage._DIRECTIN_FRAME
const EVENT_TAB = 4;

function box(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return node;
}

/** Mounts the panel into the Lobby's ranking slot; coordinates are the Flash stage's. */
export async function mountLobbyRanking(slot, session, signal) {
  const art = new URL('./lobby-art/', import.meta.url);
  let index;
  try {
    const response = await fetch(new URL('ranking.json', art), { redirect: 'error', signal });
    index = response.ok ? await response.json() : null;
  } catch { index = null; }
  if (!index || signal.aborted || typeof session.readLobbyRanking !== 'function') return;
  const doc = slot.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'lobby-ranking';
  const add = (tag, className, parent = root) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    parent.append(node);
    return node;
  };
  const picture = (layer, parent = root) => {
    const image = add('img', 'lobby-ranking-art', parent);
    image.alt = '';
    image.draggable = false;
    image.src = new URL(layer.file, art).href;
    return box(image, layer.x, layer.y, layer.width, layer.height);
  };
  picture(index.frame);
  const top = picture(index.top);

  // RankingArea: RANK_EVENT_OFF opens on tab 1 and keeps a page per tab.
  let selected = 1;
  const pages = [0, 0, 0, 0, 0];
  const rows = [];
  for (let row = 0; row < PAGE_ROWS; row += 1) {
    const y = 471 + 16 * row;
    const rank = box(add('span', 'lobby-ranking-rank'), 4, y, 32, 20);
    rank.textContent = '*';
    const arrow = box(add('img', 'lobby-ranking-art'), 32, y, 16, 16);
    arrow.alt = '';
    arrow.hidden = true;
    const name = box(add('span', 'lobby-ranking-name'), 54, y, 170, 20);
    name.textContent = '----------------';
    const point = box(add('span', 'lobby-ranking-point'), 54, y, 170, 20);
    rows.push({ rank, arrow, name, point });
  }
  const myRank = box(add('span', 'lobby-ranking-my-rank'), 48, 635, 60, 32);
  myRank.textContent = '123456';
  const myPoint = box(add('span', 'lobby-ranking-my-point'), 163, 635, 60, 32);

  function pageChange() {
    const start = pages[selected];
    const list = session.readLobbyRanking(selected)?.getRanking(start * PAGE_ROWS, PAGE_ROWS);
    if (!list) return;
    rows.forEach(({ rank, arrow, name, point }, row) => {
      if (list.names[row] === null || list.names[row] === undefined) return;
      rank.textContent = String(start * PAGE_ROWS + row + 1);
      const layer = index.arrows[ARROW_FRAMES[list.arrows[row]]];
      arrow.hidden = !layer;
      if (layer) arrow.src = new URL(layer.file, art).href;
      name.textContent = list.names[row];
      point.textContent = `[${list.points[row]}]`;
    });
  }
  function updateMyRank() {
    // RankingList.updateMyRank reads the model of RankingData.getRankType(tab).
    const model = session.readLobbyRanking(selected);
    const rank = model?.myRank ?? 0;
    const point = model?.myPoint ?? 0;
    myRank.textContent = rank === 0 ? '--' : String(rank);
    myPoint.textContent = point === 0 ? '' : String(point);
  }
  function update() {
    pageChange();
    updateMyRank();
    top.hidden = pages[selected] !== 0; // BG.setPage
  }

  function button(name, label, onClick) {
    const source = index.buttons[name];
    const control = add('button', 'lobby-ranking-button');
    control.type = 'button';
    control.setAttribute('aria-label', label);
    const [x, y, width, height] = source.hit;
    box(control, x, y, width, height);
    for (const state of ['up', 'over', 'down']) {
      const image = picture(source[state], control);
      image.dataset.state = state;
      box(image, source[state].x - x, source[state].y - y, source[state].width, source[state].height);
    }
    control.addEventListener('click', onClick, { signal });
    return control;
  }
  const labels = ['Battle.P weekly', 'Battle.P total', 'Quest.P total', 'Quest.P weekly', 'EVENT'];
  const tabs = index.tabs.map((name, tab) => button(name, labels[tab], () => {
    // BG.tabClickHandler hides the clicked tab; RankingArea reads RankingData.getList()[tab].
    tabs.forEach((other, position) => { other.hidden = position === tab; });
    selected = tab;
    update();
  }));
  tabs[1].hidden = true; // BG.swfinit: _totalDuelTab.visible = false
  tabs[EVENT_TAB].disabled = true; // RANK_EVENT_OFF: _totalEventTab.mouseEnabled = false
  button('btn_back', '上一頁', () => {
    pages[selected] = Math.max(0, pages[selected] - 1);
    update();
  });
  button('btn_next', '下一頁', () => {
    pages[selected] = Math.min(LAST_PAGE, pages[selected] + 1);
    update();
  });

  session.subscribeLobbyRanking?.((event) => {
    if (event.kind === 'list') pageChange();
    else if (event.kind === 'my-rank') updateMyRank();
  }, { signal });
  slot.dataset.live = 'true';
  slot.removeAttribute('role');
  slot.setAttribute('aria-label', '排行榜');
  slot.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });
  update();
}
