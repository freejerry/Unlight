// A small element builder: h('div.panel#id', { attrs, on: { click } }, children...)
export function h(tag, props = null, ...children) {
  const [, name = 'div', rest = ''] = /^([a-z0-9-]*)(.*)$/i.exec(tag);
  const node = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) ?? []) {
    if (part[0] === '.') node.classList.add(part.slice(1));
    else node.id = part.slice(1);
  }
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'style') for (const [prop, v] of Object.entries(value)) node.style.setProperty(prop, v);
      else if (key === 'text') node.textContent = value;
      else if (key in node && typeof value !== 'string') node[key] = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function fmt(number) {
  return Number.isFinite(number) ? number.toLocaleString('en-US') : '—';
}

export const wait = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

export function toast(message, { kind = 'info', ms = 3600 } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = h('div.toast', { dataset: { kind }, role: kind === 'error' ? 'alert' : 'status' }, message);
  host.append(node);
  setTimeout(() => { node.dataset.leaving = ''; setTimeout(() => node.remove(), 400); }, ms);
}
