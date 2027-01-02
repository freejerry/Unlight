import { viewportPoint, viewportRect } from './stage-zoom.js';
// The Flex ComboBox dropdown in the Halo skin, as the original draws it: it opens under the field, shows at most
// `rowCount` rows, marks the selected row with the theme colour and scrolls by whole rows with a 16 px scroll bar.
// The <select> stays the value holder and keyboard control. Responsive layouts can place the list using its height.
// flex-combo.js is the button based ComboBox of the Match and Raid panels.
export function mountFlexSelectList(select, list, { x, y, width, position, rowHeight = 20, rowCount = 5, signal } = {}) {
  let top = 0;
  let drag;
  list.hidden = true;
  list.classList?.add('flex-combobox-list');
  list.setAttribute('aria-hidden', 'true');
  list.style.setProperty?.('--flex-combobox-row', `${rowHeight}px`);
  const part = (parent, name) => {
    const node = document.createElement('span');
    node.className = `flex-combobox-${name}`;
    parent.append(node);
    return node;
  };
  const close = () => {
    if (drag && list.hasPointerCapture(drag.id)) list.releasePointerCapture(drag.id);
    drag = undefined;
    list.hidden = true;
  };
  const paint = () => {
    const options = [...select.children];
    const shown = Math.min(rowCount, options.length);
    const range = options.length - shown;
    top = Math.max(0, Math.min(range, top));
    const height = shown * rowHeight + 2;
    const box = position?.(height) ?? { left: x, top: y, width };
    Object.assign(list.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${height}px` });
    list.replaceChildren();
    for (const option of options.slice(top, top + shown)) {
      const row = part(list, 'row');
      row.textContent = option.textContent;
      row.dataset.value = option.value;
      if (option.value === select.value) row.dataset.selected = 'true';
    }
    list.dataset.scrollable = String(range > 0);
    if (range < 1) return;
    const bar = part(list, 'bar');
    const track = shown * rowHeight - 32;
    const size = Math.max(12, Math.round(track * shown / options.length));
    const thumb = part(bar, 'thumb');
    thumb.style.height = `${size}px`;
    thumb.style.top = `${16 + Math.round((track - size) * top / range)}px`;
    part(bar, 'up').dataset.step = '-1';
    part(bar, 'down').dataset.step = '1';
  };
  const scroll = rows => {
    top += rows;
    paint();
  };
  select.addEventListener('mousedown', event => {
    if (event.button !== 0 || select.disabled || select.options.length === 0) return;
    event.preventDefault();
    if (!list.hidden) return close();
    // ComboBox.displayDropdown starts one row above the selected index.
    top = [...select.children].findIndex(option => option.value === select.value) - 1;
    list.hidden = false;
    paint();
  }, { signal });
  list.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0 || event.target.className !== 'flex-combobox-thumb') return;

    const thumb = event.target;
    const bar = thumb.parentElement;
    const travel = bar.offsetHeight - 32 - thumb.offsetHeight;
    if (travel <= 0) return;

    event.preventDefault();
    // Capture on the list, since paint replaces the thumb and bar as the visible rows change.
    list.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId,
      startY: viewportPoint(event, list).clientY,
      startOffset: thumb.offsetTop - 16,
      scale: viewportRect(bar).height / bar.offsetHeight || 1,
      travel,
      range: select.children.length - rowCount,
    };
  }, { signal });
  list.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (select.children.length - rowCount !== drag.range) return close();

    const offset = Math.max(0, Math.min(drag.travel, drag.startOffset + (viewportPoint(event, list).clientY - drag.startY) / drag.scale));
    const nextTop = Math.round(offset / drag.travel * drag.range);
    if (nextTop !== top) {
      top = nextTop;
      paint();
    }
    list.querySelector('.flex-combobox-thumb').style.top = `${16 + offset}px`;
  }, { signal });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    list.addEventListener(type, event => {
      if (drag?.id === event.pointerId) drag = undefined;
    }, { signal });
  }
  select.ownerDocument.addEventListener('pointerdown', event => {
    if (!list.hidden && !list.contains(event.target) && event.target !== select) close();
  }, { capture: true, signal });
  select.ownerDocument.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.key === 'Tab') close();
  }, { capture: true, signal });
  select.addEventListener('blur', close, { signal });
  select.addEventListener('keydown', close, { signal });
  list.addEventListener('mousedown', event => {
    event.preventDefault();
    const { value, step } = event.target.dataset ?? {};
    if (step) return scroll(Number(step));
    if (event.target.className === 'flex-combobox-bar') {
      const thumb = viewportRect(list.querySelector('.flex-combobox-thumb'));
      return scroll(viewportPoint(event, list).clientY < thumb.top ? 1 - rowCount : rowCount - 1);
    }
    if (value === undefined) return;
    close();
    if (select.value === value) return;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, { signal });
  list.addEventListener('wheel', event => {
    event.preventDefault();
    scroll(Math.sign(event.deltaY) * 3);
  }, { signal, passive: false });
  return { close };
}
