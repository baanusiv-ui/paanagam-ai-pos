// Pass-through service worker. It exists so browsers treat the app as installable and it NEVER caches:
// finance, authentication and session responses must always come from the network.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
