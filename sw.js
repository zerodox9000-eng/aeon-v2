const CACHE = 'aeon-v2-shell-live-zone-v189-viewport-covers';
const shell = ["./","./index.html","./app-icon.png","./runtime-preview.css?v=128","./v2-storage.js","./manifest.webmanifest","./register-v2.js?v=2","./navigation.css?v=130","./catalogue.js","./feed-rules.js?v=3","./verified-covers.js","./english-cover-defaults.js","./english-covers.js","./cover-loader.js?v=4","./cover-palette.js","./icons.js","./aeon-local-config.js?v=3","./activity.js?v=92","./activity-insights.js","./reading.js","./custom-layouts.js?v=136","./detail-insights.js","./listing-cover-status.js","./live-zone.css?v=125","./live-zone.js?v=134","./live-zone-ui.js?v=154","./title-search.js?v=1","./navigation.js?v=156"].map(path => new URL(path, self.registration.scope).href);
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(shell)).then(()=>self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('aeon-v2-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shell.includes(event.request.url)) return;
  event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(event.request)) || fetch(event.request)));
});
