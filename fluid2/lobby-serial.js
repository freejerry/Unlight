import { focusForKeyboard, openDialog } from './input-focus.js';
// SerialInputPanel: the Flex TitleWindow behind the lobby's btn_serial, with the three LOCALE_TCN tabs.
const tabs = [
  // [label, message, serial length, serial pattern, has a password row]
  ['Serial', '請輸入虛擬寶物序號', 20, /[^0-9A-Za-z-]/g, false],
  ['Serial & Pass', '請輸入虛擬寶物序號與密碼', 12, /\D/g, true],
  ['Infection', 'Infection的合作序號', 15, /[^0-9A-Za-z-]/g, false],
];

/** Mount the serial code window above the lobby. `canOpen` is the lobby's own gate for its modal layers. */
export function mountLobbySerial(view, { session, trigger, signal, canOpen = () => true } = {}) {
  const doc = view.ownerDocument;
  const dialog = doc.createElement('dialog');
  dialog.id = 'lobby-serial';
  dialog.className = 'message-dialog';
  dialog.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', 'lobby-serial-title');
  dialog.innerHTML = `
    <h2 id="lobby-serial-title" lang="en">Serial Code Input</h2>
    <button id="lobby-serial-close" type="button" aria-label="關閉序號輸入">×</button>
    <div class="message-dialog-body" id="lobby-serial-body">
      <span class="message-dialog-flourishes" aria-hidden="true"></span>
      <div id="lobby-serial-content">
        <div id="lobby-serial-tabs" role="tablist" aria-label="序號類型"></div>
        <div id="lobby-serial-panels"></div>
      </div>
    </div>`;
  const tabList = dialog.querySelector('#lobby-serial-tabs');
  const panels = dialog.querySelector('#lobby-serial-panels');
  const pages = tabs.map(([label, message, length, pattern, password], index) => {
    const tab = tabList.appendChild(doc.createElement('button'));
    tab.type = 'button';
    tab.id = `lobby-serial-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `lobby-serial-page-${index}`);
    tab.lang = 'en';
    tab.textContent = label;
    const page = panels.appendChild(doc.createElement('form'));
    page.id = `lobby-serial-page-${index}`;
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', tab.id);
    page.dataset.rows = password ? '2' : '1';
    page.noValidate = true;
    const hint = page.appendChild(doc.createElement('p'));
    hint.textContent = message;
    hint.id = `lobby-serial-hint-${index}`;
    page.setAttribute('aria-describedby', hint.id);
    const fields = page.appendChild(doc.createElement('div'));
    fields.className = 'lobby-serial-fields';
    const field = (name, text, type, maxLength, restrict) => {
      const row = fields.appendChild(doc.createElement('label'));
      const caption = row.appendChild(doc.createElement('span'));
      caption.lang = 'en';
      caption.textContent = text;
      const input = row.appendChild(doc.createElement('input'));
      input.name = name;
      input.type = type;
      input.required = true;
      input.maxLength = maxLength;
      input.autocomplete = 'off';
      input.autocapitalize = 'off';
      input.spellcheck = false;
      if (password) input.inputMode = 'numeric';
      // TextInput.restrict drops the other characters as they are typed.
      input.addEventListener('input', () => {
        const value = input.value.replace(restrict, '').slice(0, maxLength);
        if (value !== input.value) input.value = value;
      }, { signal });
      return input;
    };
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
    return { tab, page };
  });

  function select(index) {
    for (const [at, { tab, page }] of pages.entries()) {
      const selected = at === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      page.hidden = !selected;
    }
  }

  tabList.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = pages.findIndex(({ tab }) => tab === event.target);
    if (index < 0) return;
    const last = pages.length - 1;
    const next = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    select(next);
    focusForKeyboard(pages[next].tab);
  }, { signal });

  function open() {
    if (signal?.aborted || dialog.open || !view.isConnected || !canOpen()) return false;
    // TopView.enable(false): the scene below stops taking input; the window itself appears at once.
    openDialog(dialog);
    // SerialInputPanel never calls setFocus: the window opens with no field focused and no caret.
    return true;
  }

  select(0);
  view.append(dialog);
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
