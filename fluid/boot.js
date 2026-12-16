// First module of the full-screen client. It shares an origin with the original-layout client (/source-login/), so
// two things of that client would otherwise reach these pages. Both are closed here, before any game module loads,
// and nothing here writes outside this client's own names:
//
//   1. Saved settings. The shared modules this client imports (preferences.js, language.js) keep their values in
//      localStorage under `unlight.…` keys. In this page those keys are stored as `unlight.fluid.…`, so each client
//      has its own volumes, help switches and language and neither sees the other's.
//   2. The language art worker. The original client registers source-login/i18n-sw.js for the whole site; it answers
//      art requests with the Japanese or English export. This client registers its own worker for /fluid/ only
//      (sw.js, which answers nothing). A page is controlled by the worker with the longest matching scope, so pages
//      here always read the files they ask for, and pages outside /fluid/ never meet this worker.
const OWN = 'unlight.fluid.';
const SHARED = 'unlight.';

function ownKey(key) {
  const name = String(key);
  return name.startsWith(SHARED) && !name.startsWith(OWN) ? OWN + name.slice(SHARED.length) : name;
}

function separateStorage() {
  let local;
  try { local = globalThis.localStorage; } catch { return; }
  if (!local) return;
  const proto = Storage.prototype;
  for (const method of ['getItem', 'setItem', 'removeItem']) {
    const original = proto[method];
    proto[method] = function (key, ...rest) {
      return original.call(this, this === local ? ownKey(key) : key, ...rest);
    };
  }
}

const WORKER = '/fluid/sw.js';
const RELOADED = 'unlight.fluid.worker-reload';

async function separateWorker() {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  const own = new URL(WORKER, location.href).href;
  const mine = () => workers.controller?.scriptURL === own;
  if (mine()) return;
  // Another worker answered this page's first requests: once ours is in control, load the page again so that every
  // request of the game goes past it. Once only, so a browser that refuses the worker still opens the game.
  const foreign = Boolean(workers.controller);
  try {
    const registration = await workers.register(WORKER, { scope: '/fluid/' });
    await new Promise(resolve => {
      const worker = registration.installing ?? registration.waiting ?? registration.active;
      const done = () => {
        if (foreign ? mine() : worker?.state === 'activated') resolve();
      };
      workers.addEventListener('controllerchange', done);
      worker?.addEventListener('statechange', done);
      setTimeout(resolve, 5000);
      done();
    });
  } catch (error) {
    console.warn('The full-screen client could not register its own worker', error);
    return;
  }
  if (!foreign || !mine()) return;
  let again = false;
  try {
    again = sessionStorage.getItem(RELOADED) !== '1';
    sessionStorage.setItem(RELOADED, '1');
  } catch {}
  if (again) {
    location.reload();
    await new Promise(() => {});
  }
}

separateStorage();
await separateWorker();
await import('/fluid/app.js');
