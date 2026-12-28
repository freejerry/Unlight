import { mountAvatarLayer } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { t } from './i18n.js';
import { LANG, LANGUAGE_LABELS } from './language.js';
import { getPreferences, setPreference, subscribePreferences } from './preferences.js';

const volumes = [['bgm', 'BGM'], ['se', 'SE'], ['cv', 'VOICE']];
const layout = `
  <section id="options-view" class="source-options" aria-labelledby="options-title">
    <button id="options-back" class="avatar-topbar-back" type="button" aria-label="返回大廳"></button>
    <div class="avatar-layer"></div>
    <div class="options-content">
      <div class="options-settings">
        <h1 id="options-title" tabindex="-1"><span lang="en">Option</span> <span class="options-title-tcn">選項設定</span></h1>
        <section id="options-help" class="message-plate" aria-labelledby="options-help-title">
          <h2 id="options-help-title" lang="en">Help Option</h2>
          <div class="options-help-fields message-plate-body">
            <span class="message-dialog-flourishes" aria-hidden="true"></span>
            <label class="options-check"><input id="option-tooltip" type="checkbox" name="toolTip">顯示工具提示</label>
            <label class="options-check"><input id="option-arrow" type="checkbox" name="arrow">顯示箭形符號嚮導</label>
          </div>
        </section>
        <section id="options-sound" class="message-plate" aria-labelledby="options-sound-title">
          <h2 id="options-sound-title" lang="en">Sound Option</h2>
          <div class="options-volume-fields message-plate-body">
            <span class="message-dialog-flourishes" aria-hidden="true"></span>
            ${volumes.map(([key, label]) => `
              <div class="option-volume">
                <label for="option-${key}" lang="en">${label}</label>
                <div class="option-slider">
                  <div class="option-scale" aria-hidden="true"><span>0</span><span>50</span><span>100</span></div>
                  <div class="option-ticks" aria-hidden="true"></div>
                  <div class="option-rail" aria-hidden="true"></div>
                  <input id="option-${key}" name="${key}" type="range" min="0" max="100" step="any">
                </div>
              </div>`).join('')}
          </div>
        </section>
        <div class="options-system-column">
          <section id="options-system" class="message-plate" aria-labelledby="options-system-title">
            <h2 id="options-system-title" lang="en">System</h2>
            <div class="options-system-fields message-plate-body">
              <span class="message-dialog-flourishes" aria-hidden="true"></span>
              <label class="options-language-field" for="options-language">
                <span>語言</span>
                <select id="options-language">
                  ${Object.entries(LANGUAGE_LABELS).map(([lang, label]) =>
                    `<option value="${lang}" lang="${lang === 'zh' ? 'zh-Hant' : lang}">${label}</option>`).join('')}
                </select>
              </label>
              <button id="options-cache-clear" type="button" data-option-exit="cache" aria-haspopup="dialog">清除快取</button>
            </div>
          </section>
          <section id="options-account" class="message-plate" aria-labelledby="options-account-title">
            <h2 id="options-account-title" lang="en">Account</h2>
            <div class="options-account-actions message-plate-body">
              <span class="message-dialog-flourishes" aria-hidden="true"></span>
              <button id="options-logout" type="button" data-option-exit="logout">登出</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  </section>`;

// HSlider width 200 with a 12 px thumb: the track starts 6 px in and is 188 px wide.
const TRACK_WIDTH = 188;

/**
 * SliderThumb.keyDownHandler for a horizontal slider without snapInterval: Left and Right move the thumb one pixel,
 * Home and End go to the ends, and the keys a vertical slider uses do nothing. Returns the new value, null for a key
 * the slider swallows without moving, or undefined for keys it leaves alone.
 */
export function flexSliderKey(value, key) {
  if (key === 'Home') return 0;
  if (key === 'End') return 100;
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(key)) return null;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return undefined;
  // getXFromValue, then moveXPos clamps to the track and getValueFromX snaps within 0.002 of either end.
  const x = Math.max(0, Math.min(TRACK_WIDTH, value * TRACK_WIDTH / 100 + (key === 'ArrowLeft' ? -1 : 1)));
  const next = x * 100 / TRACK_WIDTH;
  return next <= .002 ? 0 : 100 - next <= .002 ? 100 : next;
}

export function mountOptions(host, { session, onBack, confirmExit, onExit }) {
  const template = document.createElement('template');
  template.innerHTML = layout;
  const view = template.content.firstElementChild;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const back = view.querySelector('#options-back');
  mountAvatarLayer(view.querySelector('.avatar-layer'), { session, signal, idPrefix: 'options', statusLayout: 'top', navigation: [back] });

  const controls = view.querySelectorAll('#options-help input, #options-sound input');
  // The input serializes its value to about 14 digits; the Flex slider's Number is kept here.
  const exact = new WeakMap();
  const place = (control, value) => {
    exact.set(control, value);
    control.valueAsNumber = value;
    control.closest('.option-volume').style.setProperty('--option-volume', `${value}%`);
  };
  const paint = preferences => {
    for (const control of controls) {
      const value = preferences[control.name];
      if (control.type === 'range') {
        // The Flex slider keeps its Number value; Option stores it as an int, so a stored value that already
        // matches the thumb leaves the thumb where it is.
        if (Math.trunc(exact.get(control) ?? NaN) !== value) place(control, value);
      } else {
        control.checked = value;
      }
    }
  };
  paint(getPreferences());
  const unsubscribe = subscribePreferences(paint);
  for (const control of controls) {
    const isRange = control.type === 'range';
    control.addEventListener(isRange ? 'input' : 'change', () => {
      if (isRange) {
        // A pointer drag sets the input itself; a key step already stored its exact value.
        if (!(Math.abs(exact.get(control) - control.valueAsNumber) <= 1e-9)) exact.set(control, control.valueAsNumber);
        control.closest('.option-volume').style.setProperty('--option-volume', `${exact.get(control)}%`);
      }
      // SoundPanel hands SliderEvent.value (a Number) to Option's int setters, which truncate it.
      setPreference(control.name, isRange ? Math.trunc(exact.get(control)) : control.checked);
    }, { signal });
    if (isRange) control.addEventListener('keydown', event => {
      const value = exact.get(control) ?? control.valueAsNumber;
      const step = flexSliderKey(value, event.key);
      if (step === undefined) return;
      event.preventDefault();
      if (step === null || step === value) return;
      place(control, step);
      control.dispatchEvent(new Event('input', { bubbles: true }));
    }, { signal });
  }

  back.addEventListener('click', () => {
    back.disabled = true;
    playBackClick();
    onBack();
  }, { signal });

  const languageSelect = view.querySelector('#options-language');
  languageSelect.value = LANG;
  let exiting = false;
  async function requestExit(action, control, prompt, language) {
    if (exiting) return;
    exiting = true;
    playBackClick();
    if (prompt && !await confirmExit(action, ...prompt, { focus: control, signal })) {
      if (action === 'language') languageSelect.value = LANG;
      exiting = false;
      return;
    }
    if (signal.aborted) return;
    view.inert = true;
    if (action === 'cache') control.textContent = '清除中…';
    await onExit(action, language);
  }
  languageSelect.addEventListener('change', () => {
    const language = languageSelect.value;
    if (language === LANG || !Object.hasOwn(LANGUAGE_LABELS, language)) return;
    void requestExit('language', languageSelect, [
      '切換語言',
      t('將切換為「{0}」並回到標題畫面。確定切換？', LANGUAGE_LABELS[language]),
    ], language);
  }, { signal });
  const clearCache = view.querySelector('#options-cache-clear');
  clearCache.addEventListener('click', () => {
    void requestExit('cache', clearCache, [
      '清除快取',
      '清除快取後會回到標題畫面。所有遊戲資源都需重新下載，會額外消耗網路流量。確定執行？',
    ]);
  }, { signal });
  const logout = view.querySelector('#options-logout');
  logout.addEventListener('click', () => { void requestExit('logout', logout); }, { signal });

  host.append(view);
  view.querySelector('#options-title').focus({ preventScroll: true });

  return () => {
    lifetime.abort();
    unsubscribe();
    view.remove();
  };
}
