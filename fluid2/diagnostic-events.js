export const QUEST_SCREENS = new Set(['quest-pending', 'quest-map', 'quest-exiting']);
export const DIAGNOSTIC_MAX_AGE = 30 * 60_000;
export const DIAGNOSTIC_TRAIL_LIMIT = 16;
export const DIAGNOSTIC_STEPS = new Set([
  ...QUEST_SCREENS, 'lobby', 'title', 'app-update', 'other-screen',
  'background', 'foreground', 'pagehide', 'pagehide-cached', 'pageshow-cached',
  'login-update', 'lobby-update', 'options-navigation', 'title-cache-clear', 'login-retry-reload', 'language-worker-reload',
  'logout', 'connection-exit', 'login-failed', 'reconnect-failed',
  'session-connection-lost', 'session-closed', 'session-replaced', 'quest-connection-closed',
  'battle-resume-offered', 'quest-resume-offered', 'battle-restored', 'quest-restored',
  'battle-draw', 'battle-move', 'battle-attack', 'battle-defense', 'battle-resolving', 'battle-settled',
  'battle-result-opening', 'battle-hud-leaving', 'battle-result-mounted', 'battle-result-restored',
  'battle-returned', 'quest-resume-failed', 'script-error', 'unhandled-rejection',
]);

export const DIAGNOSTIC_EVENTS = Object.freeze({
  'quest-reopened': 'Fluid2 opened after a Quest page ended',
  'quest-navigation': 'Fluid2 navigated away from a Quest page',
  'quest-title': 'Fluid2 switched from Quest to the title screen',
  'quest-resume-error': 'Fluid2 could not restore Quest',
  'quest-script-error': 'Fluid2 Quest script error',
  'quest-unhandled-rejection': 'Fluid2 Quest unhandled promise rejection',
});

export const NAVIGATION_TYPES = new Set(['navigate', 'reload', 'back_forward', 'prerender', 'unknown']);
export const DISPLAY_MODES = new Set(['standalone', 'browser']);
export const DIAGNOSTIC_FILES = new Set([
  '/session.js', '/fluid2/login.js', '/fluid2/quest-map.js', '/fluid2/quest-battle-entry.js',
  '/fluid2/quest-battle-result.js', '/fluid2/quest-battle-exchange.js', '/fluid2/quest-battle-move.js',
]);
