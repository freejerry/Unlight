import { QUEST_SCREENS } from './diagnostic-events.js';
import { recordDiagnosticNavigation } from './diagnostics.js';

// Store a pointer to the server checkpoint and display-only flags. Never
// replay a move, claim a reward or reconstruct a battle from client data.
const key = 'unlight.fluid2.quest-recovery';
const maxAge = 30 * 60_000;
const retryWindow = 30_000;
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const navigation = performance.getEntriesByType('navigation')[0]?.type;
let storage;
let interrupted;
let restarts = [];
const validId = id => Number.isSafeInteger(id) && id > 0;

try {
  // An installed app can lose sessionStorage with the WebKit process. Ordinary
  // browser tabs must not recover one another's quests.
  storage = standalone ? localStorage : sessionStorage;
  const raw = storage.getItem(key);
  if (raw) {
    storage.removeItem(key);
    const saved = JSON.parse(raw);
    const now = Date.now();
    // A second interruption can occur just after returning to battle. Allow
    // recovery immediately, but stop if the same page repeatedly crashes.
    const recent = Array.isArray(saved?.restarts)
      ? saved.restarts.filter(at => Number.isSafeInteger(at) && at <= now && now - at < retryWindow) : [];
    if ((navigation === 'reload' || navigation === 'back_forward') && recent.length < 2 && validId(saved?.playerId)
        && ((saved.inventoryId === null && saved.questId === null) || (validId(saved.inventoryId) && validId(saved.questId)))
        && Number.isSafeInteger(saved.at) && saved.at <= now && now - saved.at <= maxAge
        && !document.documentElement.hasAttribute('data-login-update')) {
      interrupted = saved;
      restarts = [...recent, now];
      document.documentElement.dataset.questRecovery = '';
    }
  }
} catch { /* A page with unavailable storage can still reconnect in memory. */ }

export function takeInterruptedQuest() {
  const saved = interrupted;
  interrupted = null;
  delete document.documentElement.dataset.questRecovery;
  return saved && Date.now() - saved.at <= maxAge ? saved : null;
}

export function questNavigationLocked() {
  const stage = document.getElementById('stage');
  return !!interrupted || QUEST_SCREENS.has(stage?.dataset.screen) || stage?.hasAttribute('data-quest-transition');
}

// Check again after asynchronous cache clearing or an update prompt.
export function navigateFromGame(reason, target) {
  if (questNavigationLocked()) return false;
  recordDiagnosticNavigation(reason);
  if (!target || target.href === location.href) location.reload();
  else location.replace(target.href);
  return true;
}

export function matchesQuest(saved, offer) {
  return !!saved && validId(saved.inventoryId) && saved.inventoryId === offer?.inventoryId && saved.questId === offer.questId;
}

export function trackQuest(playerId, scene, signal, resume) {
  const worldMap = { playerId, inventoryId: null, questId: null };
  const pendingPanel = resume?.panel;
  let current = worldMap;
  let written;
  let away = false;
  let abandonedId;

  function clear() {
    try {
      if (written && storage?.getItem(key) === written) storage.removeItem(key);
    } catch { /* Best effort. */ }
    written = undefined;
  }

  function save() {
    if (!current || signal.aborted || away) return;
    try {
      const value = JSON.stringify({ ...current, at: Date.now(), restarts });
      storage?.setItem(key, value);
      written = value;
    } catch { /* The server retains the authoritative checkpoint. */ }
  }

  function stop() {
    current = null;
    clear();
  }

  function remember({ adventure }) {
    if (signal.aborted) return;
    if (!adventure) {
      if (current?.inventoryId != null) stop();
      return;
    }
    if (adventure.state === 'finished') return stop();
    // A delayed response to a confirmed give-up must not rearm the old run.
    if (adventure.inventoryId === abandonedId) return;
    // A new connection can label a saved manual pause as a restore pause.
    // Preserve the player's choice until the server confirms the timer resumed.
    const clock = scene.battleClock;
    const sameQuest = matchesQuest(current, adventure);
    const wasPaused = sameQuest ? current.manualPause : matchesQuest(resume, adventure) && resume.manualPause === true;
    const manualPause = adventure.state === 'encounter' && (clock?.pauseKind === 'manual'
      || (clock?.paused === true && wasPaused));
    if (sameQuest && current.manualPause === manualPause) return;
    const { inventoryId, questId } = adventure;
    current = { playerId, inventoryId, questId, manualPause };
    save();
  }

  // The server has already removed the completed quest. Only the read-only
  // Clear/Failed panel remains until OK. Never restore a reward or send a claim.
  function showPanel(inventoryId, result) {
    if (signal.aborted || !validId(inventoryId) || inventoryId === abandonedId || scene.snapshot.adventure) return;
    current = { ...worldMap, panel: { inventoryId, result: result === 0 ? 0 : 1 } };
    save();
  }

  if (scene.snapshot.adventure) remember(scene.snapshot);
  else if (pendingPanel && validId(pendingPanel.inventoryId) && [0, 1].includes(pendingPanel.result)
      && !scene.snapshot.rows.some(row => row.inventoryId === pendingPanel.inventoryId)) {
    showPanel(pendingPanel.inventoryId, pendingPanel.result);
  } else save();
  scene.subscribe(remember, { signal });
  const heartbeat = setInterval(save, 60_000);
  document.addEventListener('visibilitychange', save, { signal });
  window.addEventListener('pagehide', () => { away = true; clear(); }, { signal });
  window.addEventListener('pageshow', () => { away = false; save(); }, { signal });
  signal.addEventListener('abort', () => {
    clearInterval(heartbeat);
    stop();
  }, { once: true });
  return {
    autoResume: !!resume && !resume.manualPause,
    get current() { return current; },
    abandon() { abandonedId = current?.inventoryId; stop(); },
    showPanel,
    dismissPanel(inventoryId) {
      if (current?.panel?.inventoryId === inventoryId) stop();
    },
  };
}
