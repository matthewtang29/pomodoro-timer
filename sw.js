// Service worker: makes the installed app open instantly and work offline.
// Files come from the saved copy right away; each one is re-checked with GitHub in
// the background, so an update you push is used from the next launch (and an open
// window offers to reload into it straight away).
const CACHE = 'pomegranate-v142';
const ASSETS = [
  'index.html', 'style.css',
  'boardsync.js', 'claudestatus.js', 'app.js', 'localtimer.js', 'notify.js', 'score.js', 'analytics.js', 'tasks.js', 'calendar.js', 'planning.js', 'timelinemove.js', 'journal.js', 'journalvideo.js', 'habits.js', 'sleep.js', 'dashboard.js', 'points.js', 'sync.js', 'livesync.js', 'push.js', 'theme.js', 'shortcuts.js', 'minitimer.js', 'mobile.js', 'recap.js', 'chat.js', 'chatpage.js', 'main.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/gabarito.woff2', 'fonts/instrument-sans.woff2', 'art/window-day.webp', 'art/window-night.webp', 'art/branch-shadow.webp',
  'phonewidget.js', 'widget/pomegranate-widget.js',
];

// One saved copy per file: the cache key is the file's address without the ?v= release
// number the page adds (and every launch URL, ./?do=add…, is the one index.html), so an
// update replaces the copy in place instead of piling up ?v= variants.
function cacheKey(url, nav) {
  const u = new URL(url, self.registration.scope);
  if (nav) return new URL('index.html', self.registration.scope).href;
  u.searchParams.delete('v');
  u.hash = '';
  return u.href;
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(ASSETS.map(async u => {
      const res = await fetch(new Request(u, { cache: 'reload' }));
      if (!res.ok) throw new Error(u + ' ' + res.status);
      await c.put(cacheKey(u), res);
    })))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Saved copy first (so the app opens instantly), then check GitHub in the background
// and save whatever is newer for next time. When the page itself (index.html) has
// changed, the open window is told so it can offer "Reload".
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // the app page itself, opened as ./, ./index.html, ./?do=add, ./#tasks… (other pages such as
  // privacy.html are their own files)
  const scopePath = new URL(self.registration.scope).pathname;
  const nav = req.mode === 'navigate' && (url.pathname === scopePath || url.pathname === scopePath + 'index.html');
  const key = cacheKey(req.url, nav);

  const work = (async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(key);
    const oldPage = nav && cached ? cached.clone() : null;
    const fresh = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async res => {
      if (res.ok) {
        if (oldPage) {
          const [a, b] = await Promise.all([oldPage.text(), res.clone().text()]);
          if (a !== b) tellPagesUpdated();
        }
        await cache.put(key, res.clone());
      }
      return res;
    });
    // the widget script is for copying to the phone, where an old one would stay: newest first
    if (cached && url.pathname.endsWith('/widget/pomegranate-widget.js')) return { cached: await fresh.catch(() => null) || cached, fresh };
    return { cached, fresh };
  })();

  e.respondWith(work.then(async ({ cached, fresh }) => {
    if (cached) return cached;
    try { return await fresh; }
    catch (err) {   // offline and never saved
      return (await caches.match(key)) || Response.error();
      // (a page that was never opened online, like privacy.html, just shows the browser's offline page)
    }
  }));
  e.waitUntil(work.then(w => w.fresh).catch(() => {}));
});

function tellPagesUpdated() {
  return self.clients.matchAll({ type: 'window' }).then(list => list.forEach(c => c.postMessage({ type: 'app-updated' })));
}

// Alerts sent by the cloud function (focus done, break over, session complete).
// They arrive even when the app is closed. If the app is on screen it already shows
// its own message, so the system notification is skipped there, except on Apple
// devices, which require every alert to be shown.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const onScreen = list.some(c => c.visibilityState === 'visible' && c.focused);   // behind another window counts as away
    const ua = self.navigator.userAgent;
    const apple = /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua);
    if (onScreen && !apple && !d.test) return;
    // the open app already showed this alert itself in the last minute: don't buzz twice
    if (!d.test && !apple) {
      const shown = await self.registration.getNotifications({ tag: d.tag || 'pomodoro-timer' });
      if (shown.some(n => Date.now() - (n.timestamp || 0) < 60000)) return;
    }
    await self.registration.showNotification(d.title || 'Pomegranate', {
      body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
      tag: d.tag || 'pomodoro-timer', renotify: true, vibrate: [200, 100, 200], data: { url: './' },
    });
  })());
});

// Clicking a "timer finished" notification brings the app back to the front
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
