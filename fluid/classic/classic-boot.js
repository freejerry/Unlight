// Drives the classic client inside the frame: signs in with the shared session, opens the requested Lobby entrance,
// and tells the framing page when the player is back in the classic Lobby so the responsive Lobby can take over.
const bridge = window.parent.fluidClassicBridge;
const ENTRANCES = {
  shop: '#lobby-shop-open', darkroom: '#lobby-darkroom-open', deck: '#lobby-deck-open', library: '#lobby-library-open',
  item: '#lobby-main-item-open', options: '#lobby-option-open', tutorial: '#lobby-tutorial-open', match: '#lobby-match-open',
  raid: '#lobby-raid-open', quest: '#lobby-quest-load',
  record: '#lobby-record-open', friend: '#lobby-friend-open', bag: '#lobby-item-open', serial: '#lobby-serial-open',
};
const DRAWERS = new Set(['record', 'friend', 'bag', 'serial']);
const stage = document.getElementById('stage');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(test, { timeout = 30000, interval = 100 } = {}) {
  const began = performance.now();
  for (;;) {
    let value;
    try { value = test(); } catch { value = null; }
    if (value) return value;
    if (performance.now() - began > timeout) throw new Error('timeout');
    await sleep(interval);
  }
}

const modalOpen = () => !!document.querySelector('#stage dialog[open]');
let sceneSeen = false;
let revealed = false;

function reveal(options) {
  if (revealed && !options?.lobby) { bridge.reveal(options); return; }
  revealed = true;
  bridge.reveal(options);
}

function watchScreens() {
  new MutationObserver(() => {
    const screen = stage.dataset.screen;
    if (screen === 'title') bridge.exit('title');
    else if (screen === 'lobby') { if (sceneSeen) bridge.exit('lobby'); }
    else if (screen) { sceneSeen = true; reveal(); }
  }).observe(stage, { attributes: true, attributeFilter: ['data-screen'] });
}

async function boot() {
  if (!bridge) return;
  const target = ENTRANCES[bridge.target] ? bridge.target : null;
  await until(() => document.getElementById('login-fields') && !document.getElementById('login-fields').disabled);
  document.getElementById('username').value = 'fluid';
  document.getElementById('password').value = 'fluid';
  watchScreens();
  document.getElementById('login').requestSubmit();

  // The classic Lobby shows the update news on a fresh page; the responsive Lobby already did.
  const news = await until(() => document.getElementById('lobby-news'), { timeout: 60000 }).catch(() => null);
  if (!news) { reveal({ lobby: true }); return; }
  const closeNews = () => { if (news.open) news.close(); };
  closeNews();
  news.addEventListener('toggle', closeNews);
  if (!target) { reveal({ lobby: true }); return; }
  const find = () => {
    const node = document.querySelector(ENTRANCES[target]);
    return node && !node.disabled && node;
  };
  await until(find, { timeout: 30000 }).catch(() => null);
  if (DRAWERS.has(target)) {
    await until(() => !modalOpen(), { timeout: 600000, interval: 300 }).catch(() => null);
    find()?.click();
    reveal({ lobby: true });
    watchDrawer(target);
    news.removeEventListener('toggle', closeNews);
    return;
  }
  // The Lobby ignores its entrances while notices are up or it is still checking them. Show it when a notice needs
  // the player, and keep asking for the scene until it starts.
  const began = performance.now();
  for (;;) {
    if (stage.dataset.screen !== 'lobby' || stage.dataset.lobbyTransition) break;
    if (modalOpen() || performance.now() - began > 6000) reveal({ lobby: true });
    if (!modalOpen()) find()?.click();
    await sleep(800);
    if (!bridge || !window.parent.fluidClassicBridge) return;
  }
  news.removeEventListener('toggle', closeNews);
}

// A drawer target (record, friend, item list, serial) ends when its panel closes again.
function watchDrawer(target) {
  const trigger = document.querySelector(ENTRANCES[target]);
  let seenOpen = false;
  const timer = setInterval(() => {
    const open = trigger?.getAttribute('aria-expanded') === 'true' || modalOpen();
    if (open) seenOpen = true;
    else if (seenOpen) { clearInterval(timer); bridge.exit('lobby'); }
  }, 250);
}

void boot();
