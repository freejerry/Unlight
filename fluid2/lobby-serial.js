import { stageRect } from './stage-zoom.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
// SerialInputPanel: the Flex TitleWindow behind the lobby's btn_serial, with the three LOCALE_TCN tabs.
const tabs = [
  // [label, message, serial length, serial pattern, has a password row]
  ['Serial', '請輸入虛擬寶物序號', 20, /[^0-9A-Za-z-]/g, false],
  ['Serial&Pass', '請輸入虛擬寶物序號與密碼', 12, /\D/g, true],
  ['Infection', 'Infection的合作序號', 15, /[^0-9A-Za-z-]/g, false],
];

/** Mount the serial code window above the lobby. `canOpen` is the lobby's own gate for its modal layers. */
export function mountLobbySerial(view, { session, trigger, signal, canOpen = () => true } = {}) {
  const doc = view.ownerDocument;
  const dialog = doc.createElement('dialog');
  dialog.id = 'lobby-serial';
  dialog.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', 'lobby-serial-title');
  dialog.innerHTML = `
    <h2 id="lobby-serial-title" lang="en">Serial CodeInput</h2>
    <button id="lobby-serial-close" type="button" aria-label="關閉序號輸入"></button>
    <div id="lobby-serial-tabs" role="tablist"></div>
    <div id="lobby-serial-body"></div>`;
  const tabList = dialog.querySelector('#lobby-serial-tabs');
  const body = dialog.querySelector('#lobby-serial-body');
  const pages = tabs.map(([label, message, length, pattern, password], index) => {
    const tab = tabList.appendChild(doc.createElement('button'));
    tab.type = 'button';
    tab.id = `lobby-serial-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `lobby-serial-page-${index}`);
    tab.lang = 'en';
    tab.textContent = label;
    const page = body.appendChild(doc.createElement('form'));
    page.id = `lobby-serial-page-${index}`;
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', tab.id);
    page.dataset.rows = password ? '2' : '1';
    page.noValidate = true;
    const field = (name, text, type, maxLength, restrict) => {
      const row = page.appendChild(doc.createElement('label'));
      row.className = `lobby-serial-${name}`;
      const caption = row.appendChild(doc.createElement('span'));
      caption.lang = 'en';
      caption.textContent = text;
      const input = row.appendChild(doc.createElement('input'));
      input.type = type;
      input.maxLength = maxLength;
      input.autocomplete = 'off';
      input.spellcheck = false;
      // TextInput.restrict drops the other characters as they are typed.
      input.addEventListener('input', () => {
        const value = input.value.replace(restrict, '').slice(0, maxLength);
        if (value !== input.value) input.value = value;
      }, { signal });
      return input;
    };
    page.appendChild(doc.createElement('p')).textContent = message;
    const serial = field('serial', 'Serial:', 'text', length, pattern);
    const pass = password ? field('pass', 'Pass:', 'password', 12, /\D/g) : null;
    const ok = page.appendChild(doc.createElement('button'));
    ok.type = 'submit';
    ok.lang = 'en';
    ok.textContent = 'OK';
    page.addEventListener('submit', event => {
      event.preventDefault();
      // buttonClick*Handler: an empty field leaves the window as it is; otherwise send, clear and hide.
      if (!serial.value || (pass && !pass.value)) return;
      if (index === 2) session.sendLobbyInfectionSerial(serial.value);
      else session.sendLobbySerialCode(serial.value, pass?.value ?? '');
      serial.value = '';
      if (pass) pass.value = '';
      dialog.close();
    }, { signal });
    tab.addEventListener('click', () => select(index), { signal });
    return { tab, page, serial };
  });

  function select(index) {
    for (const [at, { tab, page }] of pages.entries()) {
      tab.setAttribute('aria-selected', String(at === index));
      page.hidden = at !== index;
    }
  }

  function position() {
    const stage = view.closest('#stage') ?? view;
    const { left, top } = stageRect(stage);
    dialog.style.left = `${left + 280}px`;
    dialog.style.top = `${top + 235}px`;
  }

  function open() {
    if (signal?.aborted || dialog.open || !view.isConnected || !canOpen()) return false;
    position();
    // TopView.enable(false): the scene below stops taking input; the window itself appears at once.
    openDialog(dialog);
    // SerialInputPanel never calls setFocus: the window opens with no field focused and no caret.
    return true;
  }

  select(0);
  view.append(dialog);
  const win = doc.defaultView ?? globalThis;
  win.addEventListener('resize', position, { signal });
  dialog.querySelector('#lobby-serial-close').addEventListener('click', () => dialog.close(), { signal });
  dialog.addEventListener('close', () => {
    if (trigger?.isConnected) focusForKeyboard(trigger);
  }, { signal });
  trigger?.addEventListener('click', open, { signal });
  signal?.addEventListener('abort', () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  }, { once: true });
  return { open, isOpen: () => dialog.open };
}
