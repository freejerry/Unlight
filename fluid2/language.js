// The player's interface language, chosen on the title's language gate before any game module loads.
// zh is the Traditional Chinese the port was built from; ja and en follow the original Flash builds.
export const LANGUAGE_LABELS = Object.freeze({ zh: '繁體中文', en: 'English', ja: '日本語' });
export const LANGUAGES = Object.keys(LANGUAGE_LABELS);
const HTML_LANG = { zh: 'zh-Hant-TW', en: 'en', ja: 'ja' };
const STORAGE_KEY = 'unlight.fluid2.language';

let resolveChoice;
export const languageChosen = new Promise(resolve => { resolveChoice = resolve; });
export let LANG = 'zh';

export function rememberedLanguage() {
  const query = new URLSearchParams(location.search).get('lang');
  if (LANGUAGES.includes(query)) return query;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (LANGUAGES.includes(stored)) return stored;
  } catch {}
  return null;
}

export function chooseLanguage(lang) {
  if (!LANGUAGES.includes(lang)) lang = 'zh';
  LANG = lang;
  document.documentElement.lang = HTML_LANG[lang];
  document.documentElement.dataset.lang = lang;
  saveLanguage(lang);
  resolveChoice(lang);
  return lang;
}

export function saveLanguage(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
    return true;
  } catch {
    return false;
  }
}
