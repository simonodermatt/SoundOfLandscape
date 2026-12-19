/**
 * sw.js — Offline Service Worker für Sound of Landscape
 *
 * Cache-Architektur (relative URLs für GitHub Pages Subfolder UND Root-Server):
 *  - sol-shell-v1   : App-Shell, lokale JS/CSS-Module, Chimera WASM & Vokal-Atlas, Icons
 *  - sol-runtime-v1 : Externe CDNs (Tailwind, Leaflet, MarkerCluster, Supabase JS, Google Fonts)
 *  - sol-data-v1    : Panoramabilder/Konturen (/daten/*) und Supabase GET-Antworten
 *  - sol-tiles-v1   : OpenStreetMap Kartenausschnitte (mit Offline-Grid-Placeholder)
 */

const SHELL_CACHE = 'sol-shell-v13';
const RUNTIME_CACHE = 'sol-runtime-v1';
const DATA_CACHE = 'sol-data-v1';
const TILES_CACHE = 'sol-tiles-v1';
const MAX_TILES = 600;

const SHELL_ASSETS = [
    './',
    './index.html',
    './manifest.webmanifest',
    './style.css?v=25',
    './warmSynthEngine.js?v=6',
    './experimental/chimera-jodel/dist/chimera-anatomy.js?v=4',
    './experimental/chimera-jodel/chimera-jodel-bridge.js?v=25',
    './experimental/chimera-jodel/dist/chimera.wasm',
    './experimental/chimera-jodel/dist/chimera-worklet.js',
    './experimental/chimera-jodel/dist/chimera-samples.bin',
    './config.js?v=7',
    './lang.js?v=13',
    './exporter.js?v=5',
    './api.js?v=17',
    './audio.js?v=21',
    './relief.js?v=2',
    './midi.js?v=2',
    './prismChordEngine.js?v=5',
    './prismSynthEngine.js?v=2',
    './prismVisualiser.js?v=6',
    './prismAppBridge.js?v=6',
    './ui.js?v=32',
    './pwa.js?v=3',
    './yodel-engine.js',
    './Logo.png',
    './icon-192.png',
    './icon-512.png',
    './apple-touch-icon.png',
    './favicon-16x16.png',
    './favicon-32x32.png',
    './favicon.ico',
    './impressum.html',
    './datenschutz.html'
];

const CDN_WARM_URLS = [
    'https://cdn.tailwindcss.com/3.4.17',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/MarkerCluster.css',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/MarkerCluster.Default.css',
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/leaflet.markercluster.js',
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
    'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&family=Space+Mono:wght@400;700&display=swap',
    'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0,0'
];

const OFFLINE_TILE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="#161616"/>
  <path d="M0 64H256M0 128H256M0 192H256M64 0V256M128 0V256M192 0V256" stroke="#242424" stroke-width="1"/>
  <rect x="0" y="0" width="256" height="256" fill="none" stroke="#2b2b2b" stroke-width="1"/>
  <text x="128" y="132" text-anchor="middle" fill="#444444" font-family="monospace" font-size="10" letter-spacing="2">OFFLINE TILE</text>
</svg>`;

function getScopeBaseUrl() {
    return (self.registration && self.registration.scope) || new URL('./', self.location.href).href;
}

function isCacheableHttpResponse(res) {
    return Boolean(res && (res.status === 200 || res.type === 'opaque'));
}

async function fetchExternalWarm(url, visitedFontCss = false) {
    const cache = await caches.open(RUNTIME_CACHE);
    try {
        const res = await fetch(url, { mode: 'cors', redirect: 'follow' });
        if (isCacheableHttpResponse(res)) {
            await cache.put(url, res.clone());
            if (!visitedFontCss && res.type !== 'opaque' && url.startsWith('https://fonts.googleapis.com/')) {
                try {
                    const cssText = await res.clone().text();
                    const fontUrls = cssText.match(/https:\/\/fonts\.gstatic\.com\/[^)"'\s]+/g) || [];
                    await Promise.allSettled(
                        Array.from(new Set(fontUrls)).map((fUrl) => fetchExternalWarm(fUrl, true))
                    );
                } catch (_) {}
            }
            return true;
        }
    } catch (_) {
        // Fallback auf no-cors für Skripte ohne CORS-Header (z. B. cdn.tailwindcss.com)
    }
    try {
        const opaqueRes = await fetch(url, { mode: 'no-cors', redirect: 'follow' });
        if (isCacheableHttpResponse(opaqueRes)) {
            await cache.put(url, opaqueRes.clone());
            return true;
        }
    } catch (_) {}
    return false;
}

async function precacheShell() {
    const cache = await caches.open(SHELL_CACHE);
    const results = await Promise.allSettled(
        SHELL_ASSETS.map(async (relPath) => {
            const req = new Request(relPath, { cache: 'reload' });
            const res = await fetch(req);
            if (!res.ok) {
                throw new Error(`Precache HTTP ${res.status} für ${relPath}`);
            }
            await cache.put(relPath, res);
        })
    );
    const failures = results.filter((r) => r.status === 'rejected');
    if (failures.length > 0) {
        console.warn('[SW] Einige Shell-Assets konnten nicht vorgecached werden:', failures.length);
    }
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        await precacheShell();
        // Externe CDNs opportunisch vorwärmen (darf Install nie blockieren oder sprengen)
        await Promise.allSettled(CDN_WARM_URLS.map((u) => fetchExternalWarm(u)));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    const keepCaches = new Set([SHELL_CACHE, RUNTIME_CACHE, DATA_CACHE, TILES_CACHE]);
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys.map((key) => {
                if (!keepCaches.has(key)) {
                    return caches.delete(key);
                }
                return Promise.resolve();
            })
        );
        await self.clients.claim();
    })());
});

async function fetchWithTimeout(request, timeoutMs) {
    if (typeof AbortController !== 'function') {
        return fetch(request);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        return await fetch(request, { signal: ctrl.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function trimTileCache() {
    try {
        const cache = await caches.open(TILES_CACHE);
        const keys = await cache.keys();
        if (keys.length > MAX_TILES) {
            const deleteCount = keys.length - MAX_TILES;
            for (let i = 0; i < deleteCount; i++) {
                await cache.delete(keys[i]);
            }
        }
    } catch (_) {}
}

async function handleNavigate(request) {
    const shell = await caches.open(SHELL_CACHE);
    try {
        const netRes = await fetchWithTimeout(request, 2800);
        if (netRes && netRes.ok) {
            return netRes;
        }
    } catch (_) {}

    const exact = await shell.match(request, { ignoreSearch: true });
    if (exact) return exact;

    const url = new URL(request.url);
    if (url.pathname.endsWith('/impressum.html')) {
        const imp = await shell.match('./impressum.html', { ignoreSearch: true });
        if (imp) return imp;
    }
    if (url.pathname.endsWith('/datenschutz.html')) {
        const ds = await shell.match('./datenschutz.html', { ignoreSearch: true });
        if (ds) return ds;
    }

    const indexShell =
        (await shell.match('./index.html', { ignoreSearch: true })) ||
        (await shell.match('./', { ignoreSearch: true }));
    if (indexShell) return indexShell;

    return new Response('Offline — App-Shell nicht im Cache gefunden.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
}

async function handleSupabaseGet(request) {
    const cache = await caches.open(DATA_CACHE);
    const cacheKey = new Request(request.url, { method: 'GET' });
    try {
        const netRes = await fetchWithTimeout(request, 3200);
        if (netRes && netRes.ok) {
            await cache.put(cacheKey, netRes.clone());
            return netRes;
        }
    } catch (_) {}

    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    return new Response(JSON.stringify({ offline: true, cached: false }), {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
}

async function handleTileRequest(request) {
    const cache = await caches.open(TILES_CACHE);
    const cached = await cache.match(request);
    if (cached) {
        // Hintergrund-Refresh nur bei Online-Verbindung (ohne Antwort zu verzögern)
        fetch(request)
            .then((res) => {
                if (isCacheableHttpResponse(res)) {
                    cache.put(request, res.clone());
                }
            })
            .catch(() => {});
        return cached;
    }

    try {
        const netRes = await fetchWithTimeout(request, 3500);
        if (isCacheableHttpResponse(netRes)) {
            await cache.put(request, netRes.clone());
            void trimTileCache();
            return netRes;
        }
    } catch (_) {}

    return new Response(OFFLINE_TILE_SVG, {
        status: 200,
        headers: {
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Cache-Control': 'no-store'
        }
    });
}

async function handleStaleWhileRevalidate(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached =
        (await cache.match(request)) ||
        (await cache.match(request, { ignoreSearch: true }));

    const networkPromise = fetch(request)
        .then((res) => {
            if (isCacheableHttpResponse(res)) {
                cache.put(request, res.clone());
            }
            return res;
        })
        .catch(() => null);

    if (cached) {
        return cached;
    }

    const netRes = await networkPromise;
    if (netRes) return netRes;

    return new Response('Offline — Ressource nicht gecached.', {
        status: 504,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
}

async function handleShellAsset(request) {
    const shell = await caches.open(SHELL_CACHE);
    const exactCached = await shell.match(request);
    if (exactCached) {
        return exactCached;
    }

    try {
        const netRes = await fetch(request);
        if (netRes && netRes.ok) {
            await shell.put(request, netRes.clone());
            return netRes;
        }
    } catch (_) {}

    const looseCached = await shell.match(request, { ignoreSearch: true });
    if (looseCached) return looseCached;

    return new Response('Offline — Shell-Asset nicht verfügbar.', {
        status: 504,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
}

function isCdnHost(hostname) {
    return (
        hostname === 'cdn.tailwindcss.com' ||
        hostname === 'cdnjs.cloudflare.com' ||
        hostname === 'cdn.jsdelivr.net' ||
        hostname === 'fonts.googleapis.com' ||
        hostname === 'fonts.gstatic.com'
    );
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    if (req.headers.has('range')) return;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

    let url;
    try {
        url = new URL(req.url);
    } catch (_) {
        return;
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    // 1. Navigation (HTML Views)
    if (req.mode === 'navigate') {
        event.respondWith(handleNavigate(req));
        return;
    }

    // 2. Supabase REST GET Requests (Panoramas, Presets, Translations)
    if (url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/rest/v1/')) {
        event.respondWith(handleSupabaseGet(req));
        return;
    }

    // 3. OpenStreetMap Kartentiles
    if (url.hostname.endsWith('.tile.openstreetmap.org')) {
        event.respondWith(handleTileRequest(req));
        return;
    }

    // 4. Externe CDNs & Fonts
    if (isCdnHost(url.hostname)) {
        event.respondWith(handleStaleWhileRevalidate(req, RUNTIME_CACHE));
        return;
    }

    // 5. Same-Origin Requests (App-Shell vs /daten/*)
    const scopeUrl = new URL(getScopeBaseUrl());
    if (url.origin === scopeUrl.origin) {
        const relFromScope = url.pathname.startsWith(scopeUrl.pathname)
            ? url.pathname.slice(scopeUrl.pathname.length)
            : url.pathname.replace(/^\//, '');

        if (relFromScope.startsWith('daten/')) {
            event.respondWith(handleStaleWhileRevalidate(req, DATA_CACHE));
            return;
        }

        // Test- oder Admin-Dateien nicht unnötig in die PWA-Shell zwängen; normal stale-while-revalidate in Runtime
        if (relFromScope === 'admin.html' || relFromScope === 'admin.js' || relFromScope === 'test-audio.html') {
            event.respondWith(handleStaleWhileRevalidate(req, RUNTIME_CACHE));
            return;
        }

        event.respondWith(handleShellAsset(req));
    }
});

async function collectCacheStats() {
    const [shell, runtime, data, tiles] = await Promise.all([
        caches.open(SHELL_CACHE),
        caches.open(RUNTIME_CACHE),
        caches.open(DATA_CACHE),
        caches.open(TILES_CACHE)
    ]);
    const [shellKeys, runtimeKeys, dataKeys, tileKeys] = await Promise.all([
        shell.keys(),
        runtime.keys(),
        data.keys(),
        tiles.keys()
    ]);

    let datenCount = 0;
    let apiCount = 0;
    dataKeys.forEach((req) => {
        if (req.url.includes('/rest/v1/')) apiCount++;
        else datenCount++;
    });

    return {
        shellCount: shellKeys.length,
        runtimeCount: runtimeKeys.length,
        datenCount,
        apiCount,
        tileCount: tileKeys.length,
        shellCacheName: SHELL_CACHE
    };
}

async function prefetchDataUrls(urls, sourceClientId) {
    const list = Array.isArray(urls) ? Array.from(new Set(urls.filter(Boolean))) : [];
    const dataCache = await caches.open(DATA_CACHE);
    const total = list.length;
    let cached = 0;
    let skipped = 0;
    let failed = 0;

    const notifyProgress = async (done) => {
        if (!sourceClientId) return;
        try {
            const client = await self.clients.get(sourceClientId);
            if (client) {
                client.postMessage({
                    type: 'PREFETCH_PROGRESS',
                    cached,
                    skipped,
                    failed,
                    completed: done,
                    total
                });
            }
        } catch (_) {}
    };

    const scopeBase = getScopeBaseUrl();
    const concurrency = 4;
    let cursor = 0;

    async function worker() {
        while (cursor < list.length) {
            const idx = cursor++;
            const rawUrl = list[idx];
            try {
                const targetUrl = new URL(rawUrl, scopeBase).href;
                const existing = await dataCache.match(targetUrl);
                if (existing) {
                    skipped++;
                } else {
                    const res = await fetch(targetUrl);
                    if (res && res.ok) {
                        await dataCache.put(targetUrl, res);
                        cached++;
                    } else {
                        failed++;
                    }
                }
            } catch (_) {
                failed++;
            }
            if ((cached + skipped + failed) % 3 === 0 || (cached + skipped + failed) === total) {
                await notifyProgress(cached + skipped + failed);
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, list.length)) }, worker));
    await notifyProgress(total);
    return { ok: true, cached, skipped, failed, total };
}

self.addEventListener('message', (event) => {
    const data = event.data || {};
    const replyPort = event.ports && event.ports[0];

    if (data.type === 'SKIP_WAITING') {
        self.skipWaiting();
        return;
    }

    if (data.type === 'GET_CACHE_STATS') {
        event.waitUntil(
            collectCacheStats()
                .then((stats) => {
                    if (replyPort) replyPort.postMessage({ ok: true, stats });
                })
                .catch((err) => {
                    if (replyPort) replyPort.postMessage({ ok: false, error: String(err) });
                })
        );
        return;
    }

    if (data.type === 'PREFETCH_URLS') {
        const clientId = event.source && event.source.id ? event.source.id : null;
        event.waitUntil(
            prefetchDataUrls(data.urls, clientId)
                .then((summary) => {
                    if (replyPort) replyPort.postMessage(summary);
                })
                .catch((err) => {
                    if (replyPort) replyPort.postMessage({ ok: false, error: String(err) });
                })
        );
        return;
    }

    if (data.type === 'CLEAR_DATA_CACHE') {
        event.waitUntil(
            Promise.all([caches.delete(DATA_CACHE), caches.delete(TILES_CACHE)])
                .then(() => {
                    if (replyPort) replyPort.postMessage({ ok: true });
                })
                .catch((err) => {
                    if (replyPort) replyPort.postMessage({ ok: false, error: String(err) });
                })
        );
    }
});
