// Title assets are available before sign-in. The original game's shared directories
// are served at both /source-login/ and /fluid2/ by Pages, but only list them once.
const title = new Set([
  'source-login/assets/panel_gene.png', 'public/panel_gene.png',
  'source-login/fonts/device.woff', 'source-login/fonts/bradley-gratis.ttf',
  'public/sound/bgm/ulbgm01.mp3', 'public/sound/se/ulse01.mp3', 'public/sound/se/ulse02.mp3',
]);
const types = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml', json: 'application/json',
  flm: 'application/octet-stream', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
};

// Both the build and the worker use site-relative paths without the leading slash.
export function coreMime(path) {
  const original = path.replace(/^fluid2\//, 'source-login/');
  if (title.has(original) || original.startsWith('source-login/title-art/')) return;
  if (/^source-login\/assets\/starter-(cards|parts)\/\d+$/.test(original)) return 'image/png';
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (extension === 'json' && (path.startsWith('public/') ||
      /^fluid2\/(?:manifest|core-files|title-(?:ja|en))\.json$/.test(path))) return;
  return Object.hasOwn(types, extension) ? types[extension] : undefined;
}
