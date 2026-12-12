// Title language gate. The page first shows the plain title background under a translucent black veil with the three
// interface languages. Choosing one starts the original entrance (loading rose, title fade) and, because the choice is
// a user gesture, lets the title music start without a separate "enable music" button.
import { chooseLanguage, languageChosen, rememberedLanguage } from './language.js';
import { loadTranslations, translateText } from './i18n.js';

const stage = document.getElementById('stage');
const OPTIONS = [
  ['zh', '繁體中文'],
  ['en', 'English'],
  ['ja', '日本語'],
];

function translateStatic(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    if (!text) continue;
    const translated = translateText(text);
    if (translated !== text) node.nodeValue = node.nodeValue.replace(text, translated);
  }
  for (const element of root.querySelectorAll('[aria-label]')) {
    element.setAttribute('aria-label', translateText(element.getAttribute('aria-label')));
  }
  for (const template of root.querySelectorAll('template')) translateStatic(template.content);
}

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
try {
  await loadTranslations();
} catch (error) {
  console.warn('Interface translations unavailable', error);
}
if (lang !== 'zh') {
  translateStatic(stage);
  const footer = document.querySelector('.attribution');
  if (footer) translateStatic(footer);
}
await import('./login.js');
await import('./news.js');
