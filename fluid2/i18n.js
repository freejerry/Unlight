// Interface text lookup. Every string in the port is written in Traditional Chinese (the TCN Flash build); the
// tables map that text to the original Flash JP/EN strings (CONFIG::LOCALE_JP/EN), and to new translations where
// the Flash client had none. English entries the original lacks fall back to Japanese when the table is built
// (tools/legacy-web/build_i18n.py).
import { LANG } from './language.js';

let table = {};
let patterns = [];

export async function loadTranslations({ title = false } = {}) {
  if (LANG === 'zh') return;
  const response = await fetch(title ? `/fluid2/title-${LANG}.json` : `/source-login/i18n/${LANG}.json`);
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
      names.forEach((name, index) => { args[name] = translateText(match[index + 1]); });
      return fill(target, args);
    }
  }
  return text;
}

export function currentLanguage() { return LANG; }

const ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'alt', 'aria-valuetext', 'aria-roledescription'];
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/;
const KANA = /[\u3040-\u30ff]/;
export const misses = new Set();
const debug = typeof location !== 'undefined' && new URLSearchParams(location.search).has('i18n-debug');

// Text this module wrote. A translation can itself contain Han text that some entry or pattern would rewrite again,
// and a value written back by the page would ping-pong with us: never translate our own output.
const written = new WeakMap();

function translateNode(node) {
  const value = node.nodeValue;
  if (!value || !CJK.test(value) || written.get(node) === value) return;
  const text = value.trim();
  const translated = translateText(text);
  if (translated !== text) {
    const output = value.replace(text, translated);
    written.set(node, output);
    node.nodeValue = output;
  } else if (debug && !KANA.test(text) && !node.parentElement?.closest('[data-i18n-skip]')) misses.add(text);
}

function translateAttributes(element) {
  for (const name of ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (!value || !CJK.test(value)) continue;
    let own = written.get(element);
    if (own?.[name] === value) continue;
    const translated = translateText(value);
    if (translated !== value) {
      if (!own || typeof own !== 'object') written.set(element, own = {});
      own[name] = translated;
      element.setAttribute(name, translated);
    } else if (debug && !KANA.test(value)) misses.add(`@${name}: ${value}`);
  }
}

function translateTree(root) {
  if (root.nodeType === Node.TEXT_NODE) return translateNode(root);
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) {
    if (root.closest('[data-i18n-skip]')) return;
    translateAttributes(root);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) translateNode(node);
    else {
      if (node.hasAttribute('data-i18n-skip')) continue;
      translateAttributes(node);
      if (node.tagName === 'TEMPLATE') translateTree(node.content);
    }
  }
}

/**
 * Translates everything already under root and every text node or label attribute added later. The port writes its
 * Chinese text into the DOM; the observer swaps it before the next paint, so screens keep their Flash structure.
 */
export function observeTranslations(root) {
  if (LANG === 'zh') return;
  translateTree(root);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') translateNode(record.target);
      else if (record.type === 'attributes') translateAttributes(record.target);
      else for (const node of record.addedNodes) translateTree(node);
    }
  });
  observer.observe(root, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES,
  });
  if (debug) window.__i18nMisses = misses;
}
