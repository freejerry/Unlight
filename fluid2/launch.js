// Fullscreen alone can also be a browser tab. Only an app window may start the game.
const standalone = matchMedia('(display-mode: standalone)');
const appWindow = () => window.top === window && (navigator.standalone === true || standalone.matches);
const game = document.getElementById('game-screen');

if (appWindow()) {
  // Moving the app back into a browser tab must also restore the guide.
  matchMedia('(display-mode: browser)').addEventListener('change', event => {
    if (event.matches && !appWindow()) location.reload();
  });
  const { activateStyles } = await import('./asset-preload.js');
  await activateStyles('template[data-title-styles]');
  document.body.replaceChildren(game.content);
  await import('./game-entry.js');
} else {
  game.remove();
  document.head.querySelectorAll('template[data-title-styles], template[data-game-styles]').forEach(template => template.remove());
  document.querySelector('meta[name="viewport"]').content = 'width=device-width, initial-scale=1, viewport-fit=cover';
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = '/fluid2/install-guide.css';
  const styled = new Promise(resolve => { sheet.onload = sheet.onerror = resolve; });
  document.head.append(sheet);
  // Some browsers move the tab into its own app window after installation.
  standalone.addEventListener('change', () => { if (appWindow()) location.reload(); });
  const guide = Promise.all([import('./install-guide.js'), styled]).then(([module]) => module.showGuide());
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    guide.then(page => page.offer(event));
  });
  window.addEventListener('appinstalled', () => guide.then(page => page.complete()));
}
