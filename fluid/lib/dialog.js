import { h } from './dom.js';
import { sound } from './audio.js';

// Alerter.showWithSize's role in the new client: one modal at a time, Enter/Esc close it.
export function alertDialog(title, message, { ok = 'OK', silent = false } = {}) {
  return choose(title, message, [{ label: ok, value: true, primary: true }], { silent });
}

export function confirmDialog(title, message, { yes = 'YES', no = 'NO' } = {}) {
  return choose(title, message, [{ label: no, value: false }, { label: yes, value: true, primary: true }]);
}

export function choose(title, message, buttons, { silent = false } = {}) {
  return new Promise(resolve => {
    const dialog = h('dialog.modal', { role: 'alertdialog' },
      title ? h('header', null, title) : null,
      h('div.body', null, message),
      h('footer', null, buttons.map(({ label, value, primary }) => h(`button.btn${primary ? '.primary' : ''}`, {
        type: 'button', on: { click: () => { dialog.close(); finish(value); } },
      }, label))));
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      dialog.remove();
      resolve(value);
    };
    dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); finish(buttons[0].value); });
    document.body.append(dialog);
    if (!silent) sound('alert');
    dialog.showModal();
    dialog.querySelector('.btn.primary')?.focus();
  });
}

export function busy(parent = document.getElementById('app')) {
  const node = h('div.loading', { role: 'progressbar', 'aria-label': '處理中' }, h('i'));
  parent.append(node);
  return () => node.remove();
}
