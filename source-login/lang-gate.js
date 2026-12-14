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
// game modules goes out before the worker knows the language.
async function tellArtWorker(lang) {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('/source-login/i18n-sw.js', { scope: '/' });
    const registration = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
        setTimeout(resolve, 3000);
      });
    }
    const worker = navigator.serviceWorker.controller ?? registration.active;
    if (!worker) return;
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
