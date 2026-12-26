import { mountAvatarLayer } from './avatar-layer.js';

export function directoryButton(parent, id, label) {
  const button = parent.ownerDocument.createElement('button');
  if (id) button.id = id;
  button.type = 'button';
  button.className = 'lobby-directory-button';
  button.textContent = label;
  parent.append(button);
  return button;
}

export function mountLobbyDirectory(host, { session, signal, onBack, ...handlers }, { title, kind, mount }) {
  const doc = host.ownerDocument;
  const view = doc.createElement('section');
  view.className = `lobby-directory lobby-directory-${kind}`;
  const header = view.appendChild(doc.createElement('header'));
  const status = header.appendChild(doc.createElement('div'));
  status.className = 'avatar-layer';
  const back = header.appendChild(doc.createElement('button'));
  back.type = 'button';
  back.id = `lobby-directory-${kind}-back`;
  back.className = 'avatar-topbar-back';
  back.setAttribute('aria-label', '返回大廳');
  const heading = doc.createElement('h1');
  heading.className = 'lobby-directory-title';
  heading.id = `lobby-directory-${kind}-title`;
  heading.textContent = title;
  heading.tabIndex = -1;
  view.setAttribute('aria-labelledby', heading.id);
  back.addEventListener('click', onBack, { signal });
  host.append(view);
  void mountAvatarLayer(status, { session, signal, idPrefix: `lobby-${kind}`, statusLayout: 'top', statusOnly: true });
  const page = mount(view, { ...handlers, session, signal, standalone: true, heading });
  const ready = page.open().then(opened => {
    if (!opened && !signal.aborted) throw new Error(`Unable to open ${kind}`);
  });
  return {
    ready,
    dispose() {
      page.dispose();
      view.remove();
    },
  };
}
