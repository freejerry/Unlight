import { h } from '../lib/dom.js';
export function mountLobby(host, { signal, app }) {
  const root = h('section.screen.lobby', null, h('p', null, 'Lobby: ', app.session?.initialData?.avatar?.name ?? '?'),
    ['shop', 'deck', 'quest', 'library', 'record'].map(t => h('button.btn', { dataset: { target: t }, on: { click: () => app.go('classic', { target: t }) } }, t)));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });
}
