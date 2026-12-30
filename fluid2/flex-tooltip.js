import { viewportPoint, viewportRect } from './stage-zoom.js';
// ToolTipManager.createToolTip(text, x, y) as the Flash scenes call it from ROLL_OVER: the tip is placed once and stays
// until ROLL_OUT. ToolTipBorder draws its face 3 px inside the left and 1 px inside the top of the ToolTip.
//
// Deliberate difference (user request 2026-12-12): in Flash a Lobby Entrance tip whose button still had the pointer
// when the scene faded out was never destroyed and stayed over the next scenes. Here every tip goes with its scene.
export function attachFlexToolTip(owner, { stage, text, place, enabled = () => true, touchToggle = false, signal }) {
  let tip;
  let openedByPress = false;
  const hide = () => {
    tip?.remove();
    tip = undefined;
    openedByPress = false;
  };
  const show = event => {
    const caption = typeof text === 'function' ? text() : text;
    if (!caption) return;
    const { clientX, clientY } = viewportPoint(event, stage);
    const origin = viewportRect(stage);
    const scale = origin.width / stage.offsetWidth || 1;
    const [x, y] = place((clientX - origin.left) / scale, (clientY - origin.top) / scale);
    tip = stage.ownerDocument.createElement('span');
    tip.className = 'flex-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = caption;
    tip.style.left = `${Math.round(x) + 3}px`;
    tip.style.top = `${Math.round(y) + 1}px`;
    stage.append(tip);
  };
  owner.addEventListener('pointerenter', event => {
    if (tip || event.pointerType === 'touch' || !enabled()) return;
    show(event);
  }, { signal });
  owner.addEventListener('pointerleave', () => {
    if (!openedByPress) hide();
  }, { signal });
  if (touchToggle) {
    const doc = owner.ownerDocument.defaultView ? owner.ownerDocument : document;
    owner.addEventListener('click', event => {
      if (openedByPress) hide();
      else {
        hide();
        show(event);
        openedByPress = !!tip;
      }
    }, { signal });
    owner.addEventListener('blur', hide, { signal });
    doc.addEventListener('pointerdown', event => {
      if (!owner.contains(event.target)) hide();
    }, { signal, capture: true });
  }
  signal?.addEventListener('abort', hide, { once: true });
  return hide;
}

// A UIComponent's own `toolTip` (BaseScene.updateHelp): ToolTipManager shows it 500 ms after the pointer enters, at
// cursor + (11, 22) kept on the stage, and takes it away after 10 s or on roll out. `host` is where the
// tip is drawn when the owner sits in the top layer (a modal dialog); it is measured against `stage` either way.
// `rules` lists [selector, text] for owners inside `root`, innermost owner first as Flex walks up from the target.
// With `regions`, owners are found by their boxes under the pointer, topmost rule first: for a stage whose pieces
// take no pointer events of their own. `stage` and `host` may be functions, for a stage that is mounted later.
export function attachFlexComponentToolTips(root, { stage, host = stage, rules, regions = false, enabled = () => true, signal }) {
  let tip;
  let owner;
  let caption;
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
    hide();
    pointer = event;
    showTimer = setTimeout(() => {
      if (!caption || !owner?.isConnected || !enabled()) return;
      const stageNode = typeof stage === 'function' ? stage() : stage;
      const hostNode = (typeof host === 'function' ? host() : host) ?? stageNode;
      const bounds = viewportRect(stageNode);
      const origin = viewportRect(hostNode);
      const scale = bounds.width / stageNode.offsetWidth || 1;
      tip = hostNode.ownerDocument.createElement('span');
      tip.className = 'flex-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.textContent = caption;
      hostNode.append(tip);
      // The face sits (3, 1) inside the ToolTip and ends 3 px short of its right and bottom.
      const { clientX, clientY } = viewportPoint(pointer, stageNode);
      const x = (clientX - bounds.left) / scale + 14;
      const y = (clientY - bounds.top) / scale + 23;
      const shift = [(origin.left - bounds.left) / scale, (origin.top - bounds.top) / scale];
      tip.style.left = `${Math.round(Math.min(x, stageNode.offsetWidth - 3 - tip.offsetWidth) - shift[0])}px`;
      tip.style.top = `${Math.round(Math.min(y, stageNode.offsetHeight - 3 - tip.offsetHeight) - shift[1])}px`;
      hideTimer = setTimeout(hide, 10000);
    }, 500);
  };
  const find = target => {
    for (let node = target; node instanceof Element && root.contains(node); node = node.parentElement) {
      for (const [selector, text] of rules) {
        if (!(typeof selector === 'function' ? selector(node) : node.matches(selector))) continue;
        const value = typeof text === 'function' ? text(node) : text;
        if (value) return [node, value];
      }
    }
    return [];
  };
  const findAt = event => {
    const { clientX, clientY } = viewportPoint(event, root);
    for (const [selector, text] of rules) {
      for (const node of root.querySelectorAll(selector)) {
        const box = viewportRect(node);
        if (clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom) continue;
        if (node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) continue;
        // A text function also gets the point inside the owner, in the owner's own pixels.
        const scale = box.width / node.offsetWidth || 1;
        const value = typeof text === 'function' ? text(node, (clientX - box.left) / scale, (clientY - box.top) / scale) : text;
        // null: this piece covers the owners below it and has no tip of its own.
        if (value === null) return [];
        if (value) return [node, value];
      }
    }
    return [];
  };
  // Outside a modal dialog the page is inert, so Chromium aims the pointer at the dialog itself: only a point inside
  // its box is over the panel (Flex rolls out of a PopUpManager panel as soon as the pointer leaves it).
  const outside = ({ target, clientX, clientY }) => {
    if (!(target instanceof Element) || target.localName !== 'dialog') return false;
    const box = target.getBoundingClientRect();
    return clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom;
  };
  const roll = event => {
    if (event.pointerType === 'touch' || !enabled()) return;
    const [next, text] = regions ? findAt(event) : outside(event) ? [] : find(event.target);
    if (next === owner && text === caption) return;
    [owner, caption] = [next, text];
    if (owner) arm(event);
    else hide();
  };
  root.addEventListener(regions ? 'pointermove' : 'pointerover', roll, { signal });
  root.addEventListener('pointermove', event => {
    pointer = event;
    // Moving across a modal dialog's edge does not change the target, so no pointerover fires.
    if (!regions && event.target instanceof Element && event.target.localName === 'dialog') roll(event);
  }, { signal });
  root.addEventListener('pointerleave', () => { owner = caption = undefined; hide(); }, { signal });
  // A press takes the tip away; the clip that then changes under the cursor (a slider thumb) rolls over again.
  root.addEventListener('pointerdown', event => { if (owner && event.pointerType !== 'touch' && enabled()) arm(event); }, { signal });
  signal?.addEventListener('abort', hide, { once: true });
  return hide;
}

export function attachFlexComponentToolTip(owner, { text, ...options }) {
  return attachFlexComponentToolTips(owner, { ...options, rules: [[node => node === owner, () => (typeof text === 'function' ? text() : text)]] });
}
