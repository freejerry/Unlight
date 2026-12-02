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
