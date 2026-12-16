// The full-screen client's own service worker (registered by boot.js with the scope /fluid/). It has no fetch
// handler: every request of a page under /fluid/ goes straight to the network. It exists so that those pages are not
// controlled by the original client's site-wide language worker (source-login/i18n-sw.js), which swaps art files.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
