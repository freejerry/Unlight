// Options: the original help switches and BGM/SE/VOICE volumes (the source-login/preferences.js module; boot.js
// keeps this client's values apart from the classic client's) on the original dome backdrop, with the account
// actions this client keeps in its menu.
import { getPreferences, setPreference, subscribePreferences } from '/source-login/preferences.js';
import { h } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';
import { confirmDialog } from '../lib/dialog.js';

const VOLUMES = [['bgm', 'BGM', '背景音樂'], ['se', 'SE', '音效'], ['cv', 'VOICE', '角色語音']];
const SWITCHES = [['toolTip', '顯示工具提示'], ['arrow', '顯示箭形符號嚮導']];

export function mountOptions(host, { signal, app }) {
  playScene('lobby');
  const checks = SWITCHES.map(([key, label]) => {
    const input = h('input', { type: 'checkbox', name: key, on: { change: () => setPreference(key, input.checked) } });
    return { key, input, node: h('label.o-check', null, input, h('span.o-box', { 'aria-hidden': 'true' }), h('span', null, label)) };
  });
  const sliders = VOLUMES.map(([key, label, name]) => {
    const value = h('output.o-value');
    const input = h('input.o-range', { type: 'range', min: '0', max: '100', step: '1', name: key, 'aria-label': name,
      on: { input: () => { setPreference(key, Number(input.value)); paintSlider(); }, change: () => { if (key === 'se') sound('click'); } } });
    const paintSlider = () => {
      value.textContent = input.value;
      input.style.setProperty('--fill', `${input.value}%`);
    };
    return { key, input, paint: paintSlider, node: h('div.o-volume', null, h('span.o-label.display', null, label, h('small', null, name)), input, value) };
  });
  const paint = preferences => {
    for (const { key, input } of checks) input.checked = Boolean(preferences[key]);
    for (const slider of sliders) {
      if (document.activeElement !== slider.input) slider.input.value = String(preferences[slider.key]);
      slider.paint();
    }
  };
  paint(getPreferences());
  const unsubscribe = subscribePreferences(paint);
  signal.addEventListener('abort', unsubscribe, { once: true });

  const name = app.session?.initialData?.avatar?.name ?? '';
  const root = h('div.options',
    null,
    h('header.s-head', null,
      h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
      h('h1.s-title.display', null, 'Option', h('small', null, '選項設定')), h('span.spacer')),
    h('main.o-main', null,
      h('section.glass.o-panel', null, h('header', null, h('span.display', null, 'Sound Option'), h('span', null, '聲音')),
        h('div.o-body', null, sliders.map(slider => slider.node))),
      h('section.glass.o-panel', null, h('header', null, h('span.display', null, 'Help Option'), h('span', null, '說明')),
        h('div.o-body', null, checks.map(check => check.node))),
      h('section.glass.o-panel', null, h('header', null, h('span.display', null, 'Account'), h('span', null, '帳號')),
        h('div.o-body.o-account', null, h('p', null, name ? `目前登入：${name}` : ''),
          h('div.o-actions', null,
            h('button.btn.danger', { type: 'button', on: { click: async () => { if (await confirmDialog('登出', '要登出並回到標題畫面嗎？')) app.logout(); } } }, '登出'))))));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });
}
