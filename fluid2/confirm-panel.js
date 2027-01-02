import { playBackClick } from './bgm.js';
import { focusForKeyboard, openDialog } from './input-focus.js';

// ConfirmPanel.show uses the same message plate for lobby confirmations.
export function showConfirmPanel(dialog, action, heading, message, {
  focus, signal, localizedActions = false, choices, labels,
}) {
  if (signal.aborted || dialog.open) return Promise.resolve(choices ? null : false);

  const form = dialog.querySelector('form');
  const prompt = dialog.querySelector('.message-dialog-body > p');
  const [yesLabel, noLabel] = choices ?? labels ?? (localizedActions ? ['確認', '取消'] : ['YES', 'NO']);
  dialog.dataset.action = action;
  dialog.querySelector('h2').textContent = heading;
  prompt.textContent = message;
  form.lang = choices || localizedActions ? dialog.ownerDocument.documentElement.lang : 'en';
  form.querySelector('[value="yes"]').textContent = yesLabel;
  form.querySelector('[value="no"]').textContent = noLabel;
  openDialog(dialog);

  return new Promise(resolve => {
    const listeners = new AbortController();
    function finish(answer, clicked) {
      listeners.abort();
      dialog.close();
      delete dialog.dataset.action;
      prompt.textContent = '';
      if (clicked) playBackClick();
      if (!signal.aborted && focus?.isConnected) focusForKeyboard(focus);
      resolve(choices ? (signal.aborted || !clicked ? null : answer) : answer && !signal.aborted);
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      finish(event.submitter?.value === 'yes', true);
    }, { signal: listeners.signal });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish(false, !choices);
    }, { signal: listeners.signal });
    dialog.addEventListener('close', () => {
      if (!dialog.open) finish(false, false);
    }, { signal: listeners.signal });
    signal.addEventListener('abort', () => finish(false, false), { once: true, signal: listeners.signal });
  });
}
