// Title language gate. The page first shows the plain title background under a translucent black veil with the three
// interface languages. Choosing one starts the original entrance (loading rose, title fade) and, because the choice is
// a user gesture, lets the title music start without a separate "enable music" button.
import { chooseLanguage, languageChosen, rememberedLanguage } from './language.js';
import { loadTranslations, observeTranslations } from './i18n.js';

const stage = document.getElementById('stage');
const OPTIONS = [
  ['zh', '繁體中文'],
  ['en', 'English'],
  ['ja', '日本語'],
];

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
    const registration = await workers.register('/fluid2/i18n-sw.js', { scope: '/fluid2/' });
    if (!mine()) {
      await new Promise(resolve => {
        workers.addEventListener('controllerchange', () => { if (mine()) resolve(); });
        setTimeout(resolve, 3000);
      });
    }
    if (foreign && mine()) {
      let again = false;
      try {
        again = sessionStorage.getItem(RELOADED) !== '1';
        sessionStorage.setItem(RELOADED, '1');
      } catch {}
      if (again) {
        location.reload();
        await new Promise(() => {});
      }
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
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-label', 'Language');
  const list = document.createElement('div');
  list.className = 'language-gate-options';
  const remembered = rememberedLanguage();
  for (const [lang, label] of OPTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.lang = lang === 'zh' ? 'zh-Hant' : lang;
    button.dataset.lang = lang;
    button.textContent = label;
    button.addEventListener('click', () => {
      gate.remove();
      chooseLanguage(lang);
    });
    list.append(button);
  }
  gate.append(list);
  stage.append(gate);
  (list.querySelector(`[data-lang="${remembered}"]`) ?? list.firstElementChild).focus({ preventScroll: true });
}

const preset = new URLSearchParams(location.search).get('lang');
if (preset && ['zh', 'en', 'ja'].includes(preset)) chooseLanguage(preset);
else showGate();

const lang = await languageChosen;

// i18n-sw.js swaps the Traditional Chinese art for the chosen language. Wait for its answer so no art request of the
// game modules goes out before the worker knows the language. The message goes only to fluid2's own worker
// (ownArtWorker above), never to the original page's.
async function tellArtWorker(lang) {
  const worker = await ownWorker;
  if (!worker) return;
  try {
    await new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = resolve;
      worker.postMessage({ type: 'unlight-language', lang }, [channel.port2]);
      setTimeout(resolve, 5000);
    });
  } catch (error) {
    console.warn('Localized art unavailable', error);
  }
}
await tellArtWorker(lang);
try {
  await loadTranslations();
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
await import('./login.js');
await import('./news.js');
