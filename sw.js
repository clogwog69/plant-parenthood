// The saved copy opens at once, even offline, while a newer one is fetched behind it for next time.
const CACHE = 'sprout-v7';
const HOME = self.registration.scope;

// A new page is only kept once every file it asks for is saved too, so a saved page can always open.
async function saveHome() {
  const res = await fetch(HOME, { cache: 'no-store' });
  if (!res.ok) return res;
  const html = await res.clone().text();
  const files = [...new Set([...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => new URL(m[1], HOME).href))];
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(async (f) => { if (!(await cache.match(f))) await cache.add(f); }));
  await cache.put(HOME, res.clone());
  // Main files of older versions are no use any more.
  for (const old of await cache.keys()) if (/\/assets\/index-/.test(old.url) && !files.includes(old.url)) await cache.delete(old);
  return res;
}

self.addEventListener('install', (e) => e.waitUntil(saveHome().catch(() => {}).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  if (await (await caches.open(CACHE)).match(HOME)) for (const k of await caches.keys()) if (/^sprout-v\d+$/.test(k) && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

async function keep(req) {
  const res = await fetch(req);
  if (res.ok && res.status === 200) { const copy = res.clone(); void caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const page = url.origin + url.pathname;
  if (page === HOME || page === HOME + 'index.html') {
    const fresh = saveHome();
    e.waitUntil(fresh.catch(() => {}));
    // The app asking "is there a newer version?" is not a page opening: that one gets the real answer.
    e.respondWith(req.mode === 'navigate' ? caches.match(HOME).then((r) => r || fresh) : fresh);
    return;
  }
  // Built files and pictures with a version in their address never change: the saved one is as good as new.
  if (url.pathname.includes('/assets/') || url.searchParams.has('v')) {
    e.respondWith(caches.match(req).then((r) => r || keep(req)));
    return;
  }
  e.respondWith(keep(req).catch(() => caches.match(req).then((r) => r || Response.error())));
});

// Notifications: "Prescott Drive / Simone watered Basil" and the morning list of jobs.
// When someone does the same job to several plants, the phone shows one
// "Simone watered 6 plants: Basil, Mint…" instead of six separate notifications.
// Longest first, so "added a photo of" wins over "added".
const VERBS = ['added a photo of', 'picked from', 'checked on', 'repotted', 'watered', 'added', 'fed'];
const BUNDLE_FOR = 30 * 60 * 1000;

function listPlants(names) {
  if (names.length <= 3) return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

async function show(data) {
  const title = data.title || 'Plant Parenthood';
  const body = data.body || '';
  const plain = { body, icon: './notify-icon.png', badge: './notify-badge.png', tag: data.tag };
  let who, verb, plant;
  for (const v of VERBS) {
    const at = body.indexOf(` ${v} `);
    if (at > 0) { who = body.slice(0, at); verb = v; plant = body.slice(at + v.length + 2); break; }
  }
  if (!verb) return self.registration.showNotification(title, plain);

  const tag = `did:${title}:${who}:${verb}`;
  const now = Date.now();
  const earlier = (await self.registration.getNotifications({ tag })).find((n) => n.data && now - n.data.at < BUNDLE_FOR);
  const plants = [...new Set([...(earlier ? earlier.data.plants : []), plant])];
  return self.registration.showNotification(title, {
    ...plain,
    body: plants.length === 1 ? body : `${who} ${verb} ${plants.length} plants: ${listPlants(plants)}`,
    tag,
    data: { at: earlier ? earlier.data.at : now, plants },
  });
}

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { /* not JSON */ }
  e.waitUntil(show(data));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(self.registration.scope));
      return open ? open.focus() : self.clients.openWindow(self.registration.scope);
    }),
  );
});
