import { viewportRect } from './stage-zoom.js';
import { playBackClick } from './bgm.js';
import { openDialog } from './input-focus.js';
import { recordDiagnosticNavigation } from './diagnostics.js';

// The title can appear while the main game modules are still downloading.
const stage = document.querySelector('#stage');
const loginEntry = document.querySelector('#login-entry');
const loginDialog = document.querySelector('#login-dialog');
const loginAlert = document.querySelector('#login-alert');
const fields = document.querySelector('#login-fields');
const verification = document.querySelector('#login-verification');
const verificationMessage = document.querySelector('#login-verification-message');
const retryDevice = document.querySelector('#login-retry-device');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let loginResize;
let mayOpen = () => true;
let beginRestore = () => {};

export function connectTitleLogin(onOpen, canOpen) {
  beginRestore = onOpen;
  mayOpen = canOpen;
  if (loginDialog.open) onOpen();
}

export function handleLoginLoadFailure() {
  connectTitleLogin(() => {
    loginDialog.removeAttribute('data-verifying');
    verification.hidden = true;
    fields.hidden = true;
    document.querySelector('#login-status').textContent = '登入畫面載入失敗，請重新載入。';
    retryDevice.textContent = '重新載入';
    retryDevice.hidden = false;
    retryDevice.onclick = () => {
      recordDiagnosticNavigation('login-retry-reload');
      location.reload();
    };
  }, () => true);
}

const titleControls = '#news, .attribution, #language-gate, dialog, a[href], button:not(#login-entry), input, select';
let touchStartedOnTitleControl = false;
document.addEventListener('pointerdown', event => {
  // Safari can retarget a tap from the announcement to the adjacent cover button.
  touchStartedOnTitleControl = event.pointerType === 'touch' && Boolean(event.target.closest?.(titleControls));
}, { capture: true });

document.addEventListener('click', event => {
  const fromTitleControl = touchStartedOnTitleControl && event.detail !== 0;
  touchStartedOnTitleControl = false;
  if (fromTitleControl || event.defaultPrevented || event.target.closest?.(titleControls)
      || !stage.matches('[data-screen="title"]:is([data-entry="entering"], [data-entry="ready"]):not([data-login-transition])')
      || document.documentElement.hasAttribute('data-turn') || loginDialog.open || loginAlert.open || !mayOpen()) return;
  retryDevice.hidden = true;
  playBackClick();
  setLoginVerification('正在驗證登入…');
  openDialog(loginDialog);
  beginRestore();
});
loginDialog.addEventListener('cancel', event => event.preventDefault());
loginEntry.hidden = false;

export function setLoginVerification(message = '') {
  const waiting = Boolean(message);
  const resize = loginDialog.open && waiting === verification.hidden && !reducedMotion.matches;
  const from = resize ? viewportRect(loginDialog) : null;
  loginResize?.cancel();
  loginResize = undefined;
  delete loginDialog.dataset.resizing;
  loginDialog.toggleAttribute('data-verifying', waiting);
  verificationMessage.textContent = message;
  verification.hidden = !waiting;
  fields.hidden = waiting;
  if (!from || from.height === 0) return;

  const to = viewportRect(loginDialog);
  if (Math.abs(from.width - to.width) < 1 && Math.abs(from.height - to.height) < 1) return;
  loginDialog.dataset.resizing = '';
  const animation = loginDialog.animate([
    { width: `${from.width}px`, height: `${from.height}px` },
    { width: `${to.width}px`, height: `${to.height}px` },
  ], { duration: 240, easing: 'cubic-bezier(.2,.7,.2,1)' });
  loginResize = animation;
  return animation.finished.catch(() => {}).then(() => {
    if (loginResize !== animation) return;
    loginResize = undefined;
    delete loginDialog.dataset.resizing;
  });
}
