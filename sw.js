// Gift List service worker: offline cache + Android share-target receiver.
const CACHE = 'giftlist-v2';
const ASSETS = ['./', './index.html', './app.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('giftlist', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('inbox')) d.createObjectStore('inbox', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function saveToInbox(entry) {
  const db = await openDB();
  await new Promise((res, rej) => {
    const t = db.transaction('inbox', 'readwrite');
    t.objectStore('inbox').put(entry);
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}

async function handleShare(request) {
  try {
    const fd = await request.formData();
    const files = fd.getAll('images').filter((f) => f && f.size);
    const images = [];
    for (const f of files) images.push(new Blob([await f.arrayBuffer()], { type: f.type || 'image/jpeg' }));
    await saveToInbox({
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      title: fd.get('title') || '',
      text: fd.get('text') || '',
      url: fd.get('url') || '',
      images,
      at: Date.now(),
    });
  } catch (err) {
    console.error('share failed', err);
  }
  return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Stale-while-revalidate for app files.
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((resp) => { if (resp.ok) cache.put(req, resp.clone()); return resp; })
        .catch(() => cached);
      return cached || network;
    })
  );
});
