import {
  DIAGNOSTIC_EVENTS, DIAGNOSTIC_FILES, DIAGNOSTIC_MAX_AGE, DIAGNOSTIC_STEPS, DIAGNOSTIC_TRAIL_LIMIT,
  NAVIGATION_TYPES, QUEST_SCREENS,
} from './diagnostic-events.js';

const storageKey = 'unlight.fluid2.quest-diagnostics';
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const navigation = performance.getEntriesByType('navigation')[0]?.type;
const navigationType = NAVIGATION_TYPES.has(navigation) ? navigation : 'unknown';
const release = document.querySelector('meta[name="unlight-fluid2-release"]')?.content ?? 'unknown';
const page = { screen: 'title', release, trail: [], at: Date.now(), navigation: null, cached: false };
let storage;
let previous;
try {
  storage = standalone ? localStorage : sessionStorage;
  previous = JSON.parse(storage.getItem(storageKey));
} catch { /* Diagnostics are optional when storage is unavailable. */ }

let pending;
let sending = false;
const reported = new Set();

function withinDiagnosticWindow(timestamp, maxAge = DIAGNOSTIC_MAX_AGE) {
  const age = Date.now() - timestamp;
  return Number.isSafeInteger(timestamp) && age >= 0 && age <= maxAge;
}

// A killed standalone page may restart as a history traversal. Only the interrupted
// handoff qualifies. A normal pagehide, returning to the map or replaying a saved
// result all leave a different final step. persist() consumes the old page at boot.
const lastPage = previous?.page;
export function interruptedQuestResult() {
  return standalone && (navigationType === 'back_forward' || navigationType === 'reload')
    && lastPage?.screen === 'quest-map' && !lastPage.navigation && !lastPage.cached
    && withinDiagnosticWindow(lastPage.at, 30_000) && Array.isArray(lastPage.trail)
    && ['battle-result-opening', 'battle-hud-leaving', 'battle-result-mounted'].includes(lastPage.trail.at(-1)?.[0]);
}

function persist() {
  try { storage?.setItem(storageKey, JSON.stringify({ page, pending })); } catch { /* Best effort. */ }
}

function reportData(kind, source, frame) {
  return {
    id: crypto.randomUUID().replaceAll('-', ''),
    kind,
    timestamp: Date.now(),
    screen: source.screen,
    release,
    previousRelease: source.release,
    navigationType,
    displayMode: standalone ? 'standalone' : 'browser',
    trail: source.trail.slice(-DIAGNOSTIC_TRAIL_LIMIT),
    ...(frame ? { frame } : {}),
  };
}

async function send(report) {
  try {
    const response = await fetch('/api/fluid2/diagnostics', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
      keepalive: true,
      credentials: 'omit',
      referrerPolicy: 'origin',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok || (response.status >= 400 && response.status < 500);
  } catch { return false; }
}

async function flushPreviousPage() {
  if (sending || !pending || !navigator.onLine) return;
  sending = true;
  if (!withinDiagnosticWindow(pending.timestamp) || await send(pending)) {
    pending = undefined;
    persist();
  }
  sending = false;
}

export function recordQuestDiagnostic(step) {
  if (!QUEST_SCREENS.has(page.screen) || !DIAGNOSTIC_STEPS.has(step)) return;
  if (page.trail.at(-1)?.[0] === step) return;
  page.at = Date.now();
  page.trail = [...page.trail.slice(1 - DIAGNOSTIC_TRAIL_LIMIT), [step, page.at]];
  persist();
}

export function recordDiagnosticScreen(screen) {
  const wasInQuest = QUEST_SCREENS.has(page.screen);
  const inQuest = QUEST_SCREENS.has(screen);
  const next = inQuest ? screen : 'title';
  if (page.screen === next) return;
  if (wasInQuest && !inQuest) {
    recordQuestDiagnostic(DIAGNOSTIC_STEPS.has(screen) ? screen : 'other-screen');
  }
  if (!wasInQuest && inQuest) {
    page.trail = [];
    page.frame = undefined;
    page.navigation = null;
  }
  page.screen = next;
  if (inQuest) recordQuestDiagnostic(screen);
  else persist();
}

export function recordDiagnosticNavigation(reason) {
  if (!DIAGNOSTIC_STEPS.has(reason)) return;
  page.navigation = reason;
  if (QUEST_SCREENS.has(page.screen)) recordQuestDiagnostic(reason);
  else persist();
}

export function reportQuestDiagnostic(kind, step, frame) {
  if (!QUEST_SCREENS.has(page.screen) || !Object.hasOwn(DIAGNOSTIC_EVENTS, kind)) return;
  if (frame) page.frame = frame;
  recordQuestDiagnostic(step);
  if (reported.has(kind) || typeof crypto.randomUUID !== 'function') return;
  reported.add(kind);
  void send(reportData(kind, page, frame));
}

if (typeof crypto.randomUUID === 'function') {
  if (QUEST_SCREENS.has(lastPage?.screen) && withinDiagnosticWindow(lastPage.at) && Array.isArray(lastPage.trail)
      && !lastPage.cached) {
    pending = reportData(lastPage.navigation ? 'quest-navigation' : 'quest-reopened', lastPage, lastPage.frame);
  } else if (withinDiagnosticWindow(previous?.pending?.timestamp)) {
    pending = previous.pending;
  }
}
persist();
void flushPreviousPage();
window.addEventListener('online', flushPreviousPage);
document.addEventListener('visibilitychange', () => recordQuestDiagnostic(document.hidden ? 'background' : 'foreground'));
window.addEventListener('pagehide', event => {
  page.cached = event.persisted;
  recordQuestDiagnostic(event.persisted ? 'pagehide-cached' : 'pagehide');
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  page.cached = false;
  recordQuestDiagnostic('pageshow-cached');
});

window.addEventListener('error', event => {
  if (!QUEST_SCREENS.has(page.screen) || !(event instanceof ErrorEvent)) return;
  let frame;
  if (event.filename) {
    try {
      const file = new URL(event.filename);
      if (file.origin === location.origin && DIAGNOSTIC_FILES.has(file.pathname)) {
        frame = { file: file.pathname, line: event.lineno, column: event.colno };
      }
    } catch { /* No source location was available. */ }
  }
  reportQuestDiagnostic('quest-script-error', 'script-error', frame);
});
window.addEventListener('unhandledrejection', () => {
  reportQuestDiagnostic('quest-unhandled-rejection', 'unhandled-rejection');
});
