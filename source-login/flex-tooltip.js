// ToolTipManager.createToolTip(text, x, y) as the Flash scenes call it from ROLL_OVER: the tip is placed once and stays
// until ROLL_OUT. ToolTipBorder draws its face 3 px inside the left and 1 px inside the top of the ToolTip.
export function attachFlexToolTip(owner, { stage, text, place, enabled = () => true, signal }) {
  let tip;
  const hide = () => { tip?.remove(); tip = undefined; };
  owner.addEventListener('pointerenter', event => {
    if (tip || event.pointerType === 'touch' || !enabled()) return;
    const caption = typeof text === 'function' ? text() : text;
    if (!caption) return;
    const origin = stage.getBoundingClientRect();
    const scale = origin.width / stage.offsetWidth || 1;
    const [x, y] = place((event.clientX - origin.left) / scale, (event.clientY - origin.top) / scale);
    tip = stage.ownerDocument.createElement('span');
    tip.className = 'flex-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = caption;
    tip.style.left = `${Math.round(x) + 3}px`;
    tip.style.top = `${Math.round(y) + 1}px`;
    stage.append(tip);
  }, { signal });
  owner.addEventListener('pointerleave', hide, { signal });
  signal?.addEventListener('abort', hide, { once: true });
  return hide;
}

// A UIComponent's own `toolTip` (BaseScene.updateHelp): ToolTipManager shows it 500 ms after the pointer enters, at
// cursor + (11, 22) kept on the stage, and takes it away after 10 s or on roll out. `host` is where the
// tip is drawn when the owner sits in the top layer (a modal dialog); it is measured against `stage` either way.
export function attachFlexComponentToolTip(owner, { stage, host = stage, text, enabled = () => true, signal }) {
  let tip;
  let pointer;
  let showTimer;
  let hideTimer;
  const hide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    tip?.remove();
    tip = undefined;
  };
  const arm = event => {
    if (event.pointerType === 'touch' || !enabled()) return;
    hide();
    pointer = event;
    showTimer = setTimeout(() => {
      const caption = typeof text === 'function' ? text() : text;
      if (!caption || !owner.isConnected || !enabled()) return;
      const bounds = stage.getBoundingClientRect();
      const origin = host.getBoundingClientRect();
      const scale = bounds.width / stage.offsetWidth || 1;
      tip = host.ownerDocument.createElement('span');
      tip.className = 'flex-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.textContent = caption;
      host.append(tip);
      // The face sits (3, 1) inside the ToolTip and ends 3 px short of its right and bottom.
      const x = (pointer.clientX - bounds.left) / scale + 14;
      const y = (pointer.clientY - bounds.top) / scale + 23;
      const shift = [(origin.left - bounds.left) / scale, (origin.top - bounds.top) / scale];
      tip.style.left = `${Math.round(Math.min(x, stage.offsetWidth - 3 - tip.offsetWidth) - shift[0])}px`;
      tip.style.top = `${Math.round(Math.min(y, stage.offsetHeight - 3 - tip.offsetHeight) - shift[1])}px`;
      hideTimer = setTimeout(hide, 10000);
    }, 500);
  };
  owner.addEventListener('pointerenter', arm, { signal });
  owner.addEventListener('pointermove', event => { pointer = event; }, { signal });
  owner.addEventListener('pointerleave', hide, { signal });
  // A press takes the tip away; the clip that then changes under the cursor (a slider thumb) rolls over again.
  owner.addEventListener('pointerdown', arm, { signal });
  signal?.addEventListener('abort', hide, { once: true });
  return hide;
}
