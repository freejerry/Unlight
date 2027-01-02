const root = globalThis.document?.documentElement;
const navigationKeys = new Set([
  'Tab', 'Enter', ' ', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
]);

globalThis.document?.addEventListener('keydown', event => {
  if (!navigationKeys.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const editing = event.target.isContentEditable || event.target.matches?.(
    'textarea, input:not([type="button"], [type="submit"], [type="reset"], [type="checkbox"], [type="radio"], [type="range"])',
  );
  if (!editing || event.key === 'Tab' || event.key === 'Escape') root.setAttribute('data-keyboard-navigation', '');
}, true);

globalThis.document?.addEventListener('pointerdown', () => root.removeAttribute('data-keyboard-navigation'), true);

export function focusForKeyboard(target) {
  if (root?.hasAttribute('data-keyboard-navigation')) target?.focus({ preventScroll: true });
}

export function openDialog(dialog, { modal = true } = {}) {
  // Start at the dialog's label, so the browser never picks a default action.
  const labelId = dialog.getAttribute('aria-labelledby');
  const label = labelId && dialog.ownerDocument.getElementById(labelId);
  let target = label;
  if (!label?.textContent?.trim() || label.hidden || !dialog.contains(label)) {
    target = dialog.querySelector(':scope > .dialog-focus-anchor');
    if (!target) {
      target = dialog.ownerDocument.createElement('span');
      target.className = 'dialog-focus-anchor';
      dialog.prepend(target);
    }
  }
  const previous = dialog.querySelector('[autofocus]');
  if (previous && previous !== target) previous.autofocus = false;
  target.tabIndex = -1;
  target.autofocus = true;
  if (modal) dialog.showModal();
  else dialog.show();

  if (modal && dialog.matches('.message-dialog, #login-dialog')) {
    // The border box follows text, font and progress changes independently of
    // the visual scale, so even an oversized message never needs a scroll pane.
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize[0].blockSize;
      if (height) dialog.style.setProperty('--modal-content-height', String(height));
    });
    observer.observe(dialog, { box: 'border-box' });
    dialog.addEventListener('close', () => observer.disconnect(), { once: true });
  }
}
