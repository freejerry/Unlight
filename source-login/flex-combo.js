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
  const close = () => {
    options.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
  };
  const open = () => {
    options.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    setActive(selected);
    options.scrollTop = Math.max(0, selected - 1) * choices[0].offsetHeight;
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
    option.addEventListener('click', () => { select(index); trigger.focus({ preventScroll: true }); }, { signal });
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
