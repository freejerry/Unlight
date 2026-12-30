import { viewportPoint, viewportRect } from './stage-zoom.js';
// A scrollable Flash List uses the Halo bar and moves by whole rows.
import { focusForKeyboard } from './input-focus.js';

export function mountFlexListScroll(options, rowHeight, signal) {
  const document = options.ownerDocument;
  const hide = () => { if (bar) bar.hidden = true; };
  let bar;
  const scrollRows = rows => {
    const range = options.scrollHeight - options.clientHeight;
    options.scrollTop = Math.max(0, Math.min(range, (Math.round(options.scrollTop / rowHeight()) + rows) * rowHeight()));
  };
  const syncBar = () => {
    const range = options.scrollHeight - options.clientHeight;
    options.dataset.scrollable = String(range > 0);
    if (range < 1) { hide(); return; }
    if (!bar) {
      const part = name => {
        const node = document.createElement('span');
        node.className = `flex-combobox-${name}`;
        return node;
      };
      bar = part('bar');
      const thumb = part('thumb');
      bar.append(thumb, part('up'), part('down'));
      options.after(bar);
      bar.addEventListener('pointerdown', event => {
        event.preventDefault();
        const name = event.target.className;
        if (name === 'flex-combobox-up') return scrollRows(-1);
        if (name === 'flex-combobox-down') return scrollRows(1);
        const page = Math.max(1, Math.round(options.clientHeight / rowHeight()) - 1);
        if (event.target === bar) return scrollRows(viewportPoint(event, bar).clientY < viewportRect(thumb).top ? -page : page);
        thumb.setPointerCapture(event.pointerId);
        const startY = viewportPoint(event, bar).clientY;
        const startTop = options.scrollTop;
        const scale = viewportRect(bar).height / bar.offsetHeight || 1;
        const move = moved => {
          const travel = bar.offsetHeight - 32 - thumb.offsetHeight;
          if (travel < 1) return;
          const wanted = startTop + (viewportPoint(moved, bar).clientY - startY) / scale / travel * (options.scrollHeight - options.clientHeight);
          options.scrollTop = Math.round(wanted / rowHeight()) * rowHeight();
        };
        const end = () => {
          thumb.removeEventListener('pointermove', move);
          thumb.removeEventListener('pointerup', end);
          thumb.removeEventListener('pointercancel', end);
        };
        thumb.addEventListener('pointermove', move);
        thumb.addEventListener('pointerup', end);
        thumb.addEventListener('pointercancel', end);
      }, { signal });
    }
    bar.hidden = false;
    Object.assign(bar.style, {
      left: `${options.offsetLeft + options.offsetWidth - 16}px`, top: `${options.offsetTop}px`, right: 'auto',
      height: `${options.offsetHeight}px`, zIndex: getComputedStyle(options).zIndex,
    });
    const track = options.offsetHeight - 32;
    const size = Math.max(12, Math.round(track * options.clientHeight / options.scrollHeight));
    const thumb = bar.firstChild;
    thumb.style.height = `${size}px`;
    thumb.style.top = `${16 + Math.round((track - size) * options.scrollTop / range)}px`;
  };
  options.addEventListener('scroll', () => { if (!options.hidden) syncBar(); }, { signal });
  options.addEventListener('wheel', event => {
    event.preventDefault();
    scrollRows(Math.sign(event.deltaY) * 3);
  }, { signal, passive: false });
  return { sync: syncBar, hide };
}

// A Flex ComboBox: a trigger button with a listbox of options below it. The caller places and styles both nodes.
export function mountFlexComboBox(trigger, options, label, values, onChange, signal) {
  const document = trigger.ownerDocument;
  const text = trigger.querySelector('span');
  const choices = [];
  let selected = 0;
  let active = 0;
  const setActive = (index, scroll = false) => {
    active = index;
    trigger.setAttribute('aria-activedescendant', choices[active].id);
    choices.forEach((option, position) => { option.dataset.active = String(position === active); });
    if (scroll) {
      const { offsetTop, offsetHeight } = choices[active];
      const bottom = offsetTop + offsetHeight - options.clientHeight;
      options.scrollTop = Math.min(offsetTop, Math.max(options.scrollTop, bottom));
    }
  };
  const scrollbar = mountFlexListScroll(options, () => choices[0].offsetHeight || 1, signal);
  const close = () => {
    options.hidden = true;
    scrollbar.hide();
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
  };
  const open = () => {
    options.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    setActive(selected);
    options.scrollTop = Math.max(0, selected - 1) * choices[0].offsetHeight;
    scrollbar.sync();
  };
  const show = index => {
    selected = index;
    text.textContent = values[index];
    choices.forEach((option, position) => option.setAttribute('aria-selected', String(position === selected)));
  };
  const select = index => {
    show(index);
    close();
    onChange?.(selected);
  };
  trigger.setAttribute('aria-label', label);
  for (const [index, value] of values.entries()) {
    const option = document.createElement('div');
    option.id = `${trigger.id}-option-${index}`;
    option.setAttribute('role', 'option');
    option.textContent = value;
    option.addEventListener('pointermove', () => setActive(index), { signal });
    option.addEventListener('pointerdown', event => event.preventDefault(), { signal });
    option.addEventListener('click', () => { select(index); focusForKeyboard(trigger); }, { signal });
    choices.push(option);
  }
  options.replaceChildren(...choices);
  select(0);
  trigger.addEventListener('click', () => { if (options.hidden) open(); else close(); }, { signal });
  trigger.addEventListener('blur', close, { signal });
  trigger.addEventListener('keydown', event => {
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (direction) {
      event.preventDefault();
      if (options.hidden) open();
      else setActive(Math.min(choices.length - 1, Math.max(0, active + direction)), true);
    } else if (!options.hidden && ['Enter', ' ', 'Escape'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Escape') close();
      else select(active);
    }
  }, { signal });
  return { value: () => selected, close, show };
}
