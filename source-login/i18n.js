// Interface text lookup. Every string in the port is written in Traditional Chinese (the TCN Flash build); the
// tables map that text to the original Flash JP/EN strings (CONFIG::LOCALE_JP/EN), and to new translations where
// the Flash client had none. English entries the original lacks fall back to Japanese when the table is built
// (tools/legacy-web/build_i18n.py).
import { LANG } from './language.js';

let table = {};
let patterns = [];

export async function loadTranslations() {
  if (LANG === 'zh') return;
  const response = await fetch(`/source-login/i18n/${LANG}.json`);
  if (!response.ok) throw new Error(`Translations returned HTTP ${response.status}`);
  const data = await response.json();
  table = data.strings ?? {};
  patterns = (data.patterns ?? []).map(([source, target]) => [compilePattern(source), target]);
}

function compilePattern(source) {
  const names = [];
  const body = source.split(/(\{\d+\})/).map(part => {
    const slot = /^\{(\d+)\}$/.exec(part);
    if (slot) {
      names.push(slot[1]);
      return '([\\s\\S]*?)';
    }
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return { regex: new RegExp(`^${body}$`), names };
}

function fill(text, args) {
  return text.replace(/\{(\d+)\}/g, (match, index) => (index < args.length ? String(args[index]) : match));
}

/** Translates a Traditional Chinese interface string; `{0}`, `{1}`… are filled from args. */
export function t(zh, ...args) {
  return fill(LANG === 'zh' ? zh : table[zh] ?? zh, args);
}

/** Translates text that was already composed in Chinese (server or legacy formatting) by exact text or pattern. */
export function translateText(text) {
  if (LANG === 'zh' || typeof text !== 'string' || !text) return text;
  const exact = table[text];
  if (exact !== undefined) return exact;
  for (const [{ regex, names }, target] of patterns) {
    const match = regex.exec(text);
    if (match) {
      const args = [];
      names.forEach((name, index) => { args[name] = match[index + 1]; });
      return fill(target, args);
    }
  }
  return text;
}

export function currentLanguage() { return LANG; }
