const CACHE = 'aeon-v2-shell-f905adcf1fe4';
const shell = ["./","./index.html","./app-icon.png","./runtime-preview.css","./v2-storage.js","./manifest.webmanifest","./register-v2.js","./navigation.css","./catalogue.js","./feed-rules.js","./verified-covers.js","./english-cover-defaults.js","./english-covers.js","./cover-loader.js","./cover-palette.js","./icons.js","./aeon-local-config.js","./activity.js","./activity-insights.js","./reading.js","./custom-layouts.js","./detail-insights.js","./listing-cover-status.js","./navigation.js"].map(path => new URL(path, self.registration.scope).href);
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(shell))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('aeon-v2-shell-') && key !== CACHE).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shell.includes(event.request.url)) return;
  event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(event.request)) || fetch(event.request)));
});