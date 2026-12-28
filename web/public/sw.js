// =========================================================================
// FAIL-CLOSED STATIC-SHELL SERVICE WORKER (PROMPT 9/10)
// CHỈ cache static shell công khai (offline.html, manifest, icons, /assets/*.js|css).
// TUYỆT ĐỐI KHÔNG BAO GIỜ cache:
//   - /api/*, /socket.io/*
//   - Request có Authorization header hoặc query token/signature
//   - Cross-origin (Cloudinary, CDN, API khác domain)
//   - Tệp .pdf, media authenticated hoặc response Cache-Control: no-store / private
// =========================================================================

const CACHE_NAME = 'apt-static-shell-v1';
const PRECACHE_URLS = [
  '/offline.html',
  '/manifest.json',
  '/favicon.ico',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

function isDeniedRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') return true;
  if (url.pathname.startsWith('/socket.io')) return true;
  if (request.headers.has('authorization') || request.headers.has('Authorization')) return true;
  if (url.searchParams.has('token') || url.searchParams.has('signature') || url.searchParams.has('sig')) return true;
  if (/\.pdf(\?|$)/i.test(url.pathname)) return true;
  return false;
}

function isAllowedStaticAsset(pathname) {
  if (PRECACHE_URLS.includes(pathname)) return true;
  if (pathname.startsWith('/icons/')) return true;
  if (pathname.startsWith('/assets/') && /\.(js|css|svg|png|webp|woff2?)$/i.test(pathname)) return true;
  return false;
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.type !== 'basic') return false;
  const cc = (response.headers.get('cache-control') || '').toLowerCase();
  if (cc.includes('no-store') || cc.includes('private')) return false;
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Hard deny: never intercept API, sockets, cross-origin, auth headers, PDFs, or mutations
  if (isDeniedRequest(request, url)) return;

  // Navigation requests: network-first, NEVER cache HTML shell containing session context; fallback offline.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline.html'))
    );
    return;
  }

  // Static allowlist only
  if (!isAllowedStaticAsset(url.pathname)) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((networkRes) => {
        if (isCacheableResponse(networkRes)) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return networkRes;
      });
    })
  );
});
