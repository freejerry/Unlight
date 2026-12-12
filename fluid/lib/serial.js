// SerialInputPanel (source-login/lobby-serial.js) as a fluid modal: the three LOCALE_TCN tabs, the same input
// restrictions and the same session calls. The server answers through the Lobby notices, which the Lobby shows.
import { h } from './dom.js';
import { sound } from './audio.js';

const TABS = [
  // label, message, serial length, characters dropped while typing, has a password row
  { label: 'Serial', message: '請輸入虛擬寶物序號', length: 20, drop: /[^0-9A-Za-z-]/g, pass: false },
  { label: 'Serial&Pass', message: '請輸入虛擬寶物序號與密碼', length: 12, drop: /\D/g, pass: true },
  { label: 'Infection', message: 'Infection的合作序號', length: 15, drop: /[^0-9A-Za-z-]/g, pass: false },
];

export function openSerialDialog(session) {
  let current = 0;
  const restrict = (input, drop, max) => input.addEventListener('input', () => {
    const value = input.value.replace(drop, '').slice(0, max);
    if (value !== input.value) input.value = value;
  });
  const serial = h('input.serial-input', { type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Serial' });
  const pass = h('input.serial-input', { type: 'password', autocomplete: 'off', inputmode: 'numeric', maxLength: 12, 'aria-label': 'Pass' });
  restrict(pass, /\D/g, 12);
  let drop = TABS[0].drop;
  serial.addEventListener('input', () => {
    const value = serial.value.replace(drop, '').slice(0, TABS[current].length);
    if (value !== serial.value) serial.value = value;
  });
  const message = h('p.serial-message');
  const passRow = h('label.serial-row', null, h('span', { lang: 'en' }, 'Pass'), pass);
  const tabs = TABS.map((tab, index) => h('button.serial-tab', { type: 'button', role: 'tab', lang: 'en',
    on: { click: () => { sound('click'); select(index); } } }, tab.label));
  const ok = h('button.btn.primary', { type: 'submit' }, 'OK');
  const form = h('form.serial-form', { novalidate: true },
    h('div.serial-tabs', { role: 'tablist' }, tabs),
    message,
    h('label.serial-row', null, h('span', { lang: 'en' }, 'Serial'), serial),
    passRow,
    h('footer', null, h('button.btn', { type: 'button', on: { click: () => { sound('back'); dialog.close(); } } }, '關閉'), ok));
  const dialog = h('dialog.modal.serial', { 'aria-label': 'Serial Code Input' }, h('header', { lang: 'en' }, 'Serial Code Input'), form);

  function select(index) {
    current = index;
    const tab = TABS[index];
    drop = tab.drop;
    tabs.forEach((node, at) => node.setAttribute('aria-selected', String(at === index)));
    message.textContent = tab.message;
    serial.maxLength = tab.length;
    serial.inputMode = tab.pass ? 'numeric' : 'text';
    serial.value = '';
    pass.value = '';
    passRow.hidden = !tab.pass;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const tab = TABS[current];
    // buttonClick*Handler: an empty field leaves the window as it is; otherwise send, clear and close.
    if (!serial.value || (tab.pass && !pass.value)) return;
    sound('click');
    if (current === 2) session.sendLobbyInfectionSerial(serial.value);
    else session.sendLobbySerialCode(serial.value, tab.pass ? pass.value : '');
    dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());
  select(0);
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
