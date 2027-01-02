// Title language gate. The page first shows the plain title background under a translucent black veil with the three
// interface languages. Choosing one starts the title fade after the progress bar and, because the choice is
// a user gesture, lets the title music start without a separate "enable music" button.
import { chooseLanguage, languageChosen, LANGUAGE_LABELS, rememberedLanguage } from './language.js';
import { playBackClick } from './bgm.js';
import { loadTranslations, observeTranslations } from './i18n.js';
import { handleLoginLoadFailure } from './login-entry.js';
import { navigateFromGame, takeInterruptedQuest } from './quest-recovery.js';

const stage = document.getElementById('stage');

// fluid2 registers its own copy of the language art worker for /fluid2/ only. A page opened while the original page's
// worker (scope /) still controlled it would have its art swapped by that worker's language, so once ours has taken
// over such a page it loads again (once, before the gate is shown) and every request of the game goes past ours.
const OWN_WORKER = new URL('/fluid2/i18n-sw.js', location.href).href;
const RELOADED = 'unlight.fluid2.worker-reload';
async function ownArtWorker() {
  const workers = navigator.serviceWorker;
  if (!workers) return null;
  const mine = () => workers.controller?.scriptURL === OWN_WORKER;
  try {
    const foreign = Boolean(workers.controller) && !mine();
    const registration = await workers.register('/fluid2/i18n-sw.js', { scope: '/fluid2/', type: 'module', updateViaCache: 'none' });
    if (!mine()) {
      await new Promise(resolve => {
        workers.addEventListener('controllerchange', () => { if (mine()) resolve(); });
        setTimeout(resolve, 3000);
      });
    }
    if (foreign && mine() && !document.documentElement.hasAttribute('data-login-update')) {
      let again = false;
      try {
        again = sessionStorage.getItem(RELOADED) !== '1';
        sessionStorage.setItem(RELOADED, '1');
      } catch {}
      if (again && navigateFromGame('language-worker-reload')) await new Promise(() => {});
    }
    const worker = mine() ? workers.controller : registration.active;
    return worker?.scriptURL === OWN_WORKER ? worker : null;
  } catch (error) {
    console.warn('Localized art unavailable', error);
    return null;
  }
}
const ownWorker = ownArtWorker();
if (navigator.serviceWorker?.controller && navigator.serviceWorker.controller.scriptURL !== OWN_WORKER) await ownWorker;

function showGate() {
  const gate = document.createElement('div');
  gate.id = 'language-gate';
  gate.tabIndex = -1;
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-label', 'Language');
  const list = document.createElement('div');
  list.className = 'language-gate-options';
  for (const [lang, label] of Object.entries(LANGUAGE_LABELS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.lang = lang === 'zh' ? 'zh-Hant' : lang;
    button.dataset.lang = lang;
    button.textContent = label;
    button.addEventListener('click', () => {
      playBackClick();
      gate.remove();
      chooseLanguage(lang);
    });
    list.append(button);
  }
  gate.append(list);
  stage.append(gate);
  gate.focus({ preventScroll: true });
}

const preset = rememberedLanguage();
if (preset) chooseLanguage(preset);
else showGate();

const lang = await languageChosen;

try {
  await loadTranslations({ title: true });
} catch (error) {
  console.warn('Interface translations unavailable', error);
}
if (lang !== 'zh') {
  const fonts = document.createElement('link');
  fonts.rel = 'stylesheet';
  fonts.href = '/source-login/i18n/fonts.css';
  document.head.append(fonts);
}
observeTranslations(document.body);
await ownWorker;
try {
  await import('./login.js');
} catch (error) {
  takeInterruptedQuest();
  handleLoginLoadFailure();
  console.warn('Login modules unavailable', error);
}
await import('./news.js');
