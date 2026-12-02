// The Flex ComboBox dropdown in the Halo skin, as the original draws it: it opens under the field, shows at most
// `rowCount` rows, marks the selected row with the theme colour and scrolls by whole rows with a 16 px scroll bar.
// The <select> stays the value holder and keyboard control; `list` is an empty positioned sibling.
// flex-combo.js is the button based ComboBox of the Match and Raid panels.
export function mountFlexSelectList(select, list, { x, y, width, rowHeight = 20, rowCount = 5, signal } = {}) {
  let top = 0;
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
  const close = () => { list.hidden = true; };
  const paint = () => {
    const options = [...select.children];
    const shown = Math.min(rowCount, options.length);
    const range = options.length - shown;
    top = Math.max(0, Math.min(range, top));
    Object.assign(list.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${shown * rowHeight + 2}px` });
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
    if (event.button !== 0) return;
    event.preventDefault();
    select.focus({ preventScroll: true });
    if (!list.hidden) return close();
    // ComboBox.displayDropdown starts one row above the selected index.
    top = [...select.children].findIndex(option => option.value === select.value) - 1;
    list.hidden = false;
    paint();
  }, { signal });
  select.addEventListener('blur', close, { signal });
  select.addEventListener('keydown', close, { signal });
  list.addEventListener('mousedown', event => {
    event.preventDefault();
    const { value, step } = event.target.dataset ?? {};
    if (step) return scroll(Number(step));
    if (event.target.className === 'flex-combobox-bar') {
      const thumb = list.querySelector('.flex-combobox-thumb').getBoundingClientRect();
      return scroll(event.clientY < thumb.top ? 1 - rowCount : rowCount - 1);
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
