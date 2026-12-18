/**
 * pwa.js — PWA Installation, Service Worker & Offline-Management
 * Orientiert an der direkten TouchMe Install-UX im Teenage-Engineering Rack-Design.
 */
(function (root) {
    'use strict';

    const STANDALONE_QUERY = '(display-mode: standalone), (display-mode: minimal-ui)';
    let deferredPrompt = root.__solDeferredInstallPrompt || null;
    let swRegistration = null;
    let isPrefetching = false;

    function pwaT(key, fallback, vars) {
        return (typeof root.solT === 'function') ? root.solT(key, fallback, vars) : fallback;
    }

    function isStandaloneMode() {
        try {
            if (root.matchMedia && root.matchMedia(STANDALONE_QUERY).matches) return true;
        } catch (_) {}
        if (root.navigator && root.navigator.standalone === true) return true;
        if (typeof document !== 'undefined' && document.referrer && document.referrer.startsWith('android-app://')) {
            return true;
        }
        return false;
    }

    function detectPlatform() {
        const ua = (root.navigator && root.navigator.userAgent) || '';
        const platform = (root.navigator && root.navigator.platform) || '';
        const maxTouch = (root.navigator && root.navigator.maxTouchPoints) || 0;
        const isIOS = /iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
        const isAndroid = /android/i.test(ua);
        const isEdge = /edg\//i.test(ua) || /edga\//i.test(ua) || /edgios\//i.test(ua);
        const isSafari = isIOS || (/safari/i.test(ua) && !/chrome|crios|fxios|edg/i.test(ua));
        return { isIOS, isAndroid, isEdge, isSafari };
    }

    function updateNetworkTelemetry() {
        const online = !(root.navigator && root.navigator.onLine === false);
        const badge = document.getElementById('pwa-net-badge');
        const statusEl = document.getElementById('telemetry-status');
        const standalone = isStandaloneMode();

        if (badge) {
            if (!online) {
                badge.textContent = pwaT('badge_offline', 'OFFLINE // CACHE');
                badge.className = 'inline-flex items-center px-1.5 py-0.5 text-[9px] font-bold uppercase border border-tertiary text-tertiary bg-tertiary/15 shrink-0';
            } else if (standalone) {
                badge.textContent = pwaT('badge_app', 'APP MODUS');
                badge.className = 'inline-flex items-center px-1.5 py-0.5 text-[9px] font-bold uppercase border border-secondary/60 text-secondary bg-cavity-black shrink-0';
            } else {
                badge.className = 'hidden';
            }
        }

        if (statusEl) {
            const currentText = (statusEl.textContent || '').trim();
            const readyTxt = pwaT('status_ready', 'STATUS: READY // CHIMERA JODEL');
            const offlineTxt = pwaT('status_offline', 'STATUS: OFFLINE // LOKALE ENGINE BEREIT');
            if (!online && (currentText === '' || currentText.startsWith('STATUS:') || currentText.startsWith('STATUT:') || currentText.startsWith('STATO:') || currentText.startsWith('ESTADO:') || currentText.startsWith('СТАТУС:'))) {
                statusEl.textContent = offlineTxt;
            } else if (online && (currentText === '' || currentText === offlineTxt || currentText.startsWith('STATUS: READY') || currentText.startsWith('STATUT: PRÊT') || currentText.startsWith('STATO: PRONTO') || currentText.startsWith('ESTADO: LISTO') || currentText.startsWith('СТАТУС: ГОТОВО') || currentText.startsWith('STATUS: OFFLINE'))) {
                statusEl.textContent = readyTxt;
            }
        }

        const modalNet = document.getElementById('pwa-stat-network');
        if (modalNet) {
            modalNet.textContent = online ? pwaT('pwa_net_online', 'ONLINE') : pwaT('pwa_net_offline', 'OFFLINE');
            modalNet.className = online
                ? 'font-bold text-secondary'
                : 'font-bold text-tertiary';
        }

        const btnPrefetch = document.getElementById('btn-prefetch-offline');
        if (btnPrefetch && !isPrefetching) {
            btnPrefetch.disabled = !online;
            btnPrefetch.style.opacity = online ? '' : '0.5';
        }
    }

    function updateInstallButtonUI() {
        const btn = document.getElementById('btn-install-app');
        if (!btn) return;

        const standalone = isStandaloneMode();
        if (standalone) {
            btn.classList.add('hidden');
            btn.style.display = 'none';
            return;
        }

        btn.classList.remove('hidden');
        btn.style.display = '';

        const iconEl = document.getElementById('btn-install-icon');
        const plat = detectPlatform();
        if (iconEl) {
            iconEl.textContent = (plat.isIOS || plat.isAndroid) ? 'install_mobile' : 'install_desktop';
        }

        if (deferredPrompt) {
            btn.classList.remove('bg-cavity-black', 'text-primary-container', 'border-primary-container/70');
            btn.classList.add('bg-primary-container', 'text-cavity-black', 'border-cavity-black', 'shadow-[0_0_8px_rgba(255,102,0,0.45)]');
            btn.title = pwaT('btn_install_tooltip', 'Jetzt als eigenständige App installieren (Offline-fähig)');
        } else {
            btn.classList.remove('bg-primary-container', 'text-cavity-black', 'border-cavity-black', 'shadow-[0_0_8px_rgba(255,102,0,0.45)]');
            btn.classList.add('bg-cavity-black', 'text-primary-container', 'border-primary-container/70');
            btn.title = pwaT('btn_install_tooltip', 'App installieren & Offline-Paket verwalten');
        }
    }

    function updateModalInstallState() {
        const standalone = isStandaloneMode();
        const plat = detectPlatform();

        const modeEl = document.getElementById('pwa-stat-mode');
        if (modeEl) {
            modeEl.textContent = standalone ? pwaT('pwa_mode_app', 'INSTALLIERT (APP)') : pwaT('pwa_mode_tab', 'BROWSER-TAB');
            modeEl.className = standalone ? 'font-bold text-primary-container' : 'font-bold text-text-chalk';
        }

        const swEl = document.getElementById('pwa-stat-sw');
        if (swEl) {
            const hasController = Boolean(root.navigator && root.navigator.serviceWorker && root.navigator.serviceWorker.controller);
            const isActive = hasController || Boolean(swRegistration && swRegistration.active);
            swEl.textContent = isActive
                ? pwaT('pwa_sw_active', 'AKTIV (OFFLINE BEREIT)')
                : (('serviceWorker' in root.navigator) ? pwaT('pwa_sw_init', 'INITIALISIERT...') : pwaT('pwa_sw_unsupported', 'NICHT UNTERSTÜTZT'));
            swEl.className = isActive ? 'font-bold text-secondary' : 'font-bold text-text-dim';
        }

        const nativeBox = document.getElementById('pwa-native-install-box');
        const guideBox = document.getElementById('pwa-platform-guide');
        const installedBox = document.getElementById('pwa-already-installed-box');
        const guideTextEl = document.getElementById('pwa-platform-guide-text');

        if (nativeBox && guideBox && installedBox) {
            if (standalone) {
                nativeBox.classList.add('hidden');
                guideBox.classList.add('hidden');
                installedBox.classList.remove('hidden');
            } else if (deferredPrompt) {
                nativeBox.classList.remove('hidden');
                guideBox.classList.add('hidden');
                installedBox.classList.add('hidden');
            } else {
                nativeBox.classList.add('hidden');
                installedBox.classList.add('hidden');
                guideBox.classList.remove('hidden');

                if (guideTextEl) {
                    if (plat.isIOS) {
                        guideTextEl.textContent = pwaT('pwa_guide_ios', 'iPhone / iPad (Safari): Tippe in der Safari-Leiste auf Teilen (□↑) und wähle „Zum Home-Bildschirm“.');
                    } else if (plat.isAndroid) {
                        guideTextEl.textContent = pwaT('pwa_guide_android', 'Android (Chrome / Edge): Tippe oben rechts auf das Browser-Menü (⋮) und wähle „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.');
                    } else if (plat.isEdge) {
                        guideTextEl.textContent = pwaT('pwa_guide_edge', 'Microsoft Edge (Desktop): Klicke rechts in der Adressleiste auf das App-Symbol (⊞+) oder über ··· → Apps → „Diese Site als App installieren“.');
                    } else {
                        guideTextEl.textContent = pwaT('pwa_guide_desktop', 'Desktop-Browser: Öffne die Seite in Chrome oder Edge und klicke in der Adressleiste auf das Installieren-Symbol (⊞+).');
                    }
                }
            }
        }
    }

    async function sendSwMessage(payload) {
        if (!('serviceWorker' in root.navigator)) {
            throw new Error('Service Worker wird in diesem Browser nicht unterstützt.');
        }
        const reg = swRegistration || (await root.navigator.serviceWorker.ready);
        const target = root.navigator.serviceWorker.controller || (reg && (reg.active || reg.waiting || reg.installing));
        if (!target) {
            throw new Error('Service Worker ist noch nicht aktiv — bitte Seite einmal neu laden.');
        }

        return new Promise((resolve, reject) => {
            const channel = new MessageChannel();
            const timer = setTimeout(() => reject(new Error('Service Worker Antwort-Timeout')), 15000);
            channel.port1.onmessage = (ev) => {
                clearTimeout(timer);
                resolve(ev.data);
            };
            try {
                target.postMessage(payload, [channel.port2]);
            } catch (err) {
                clearTimeout(timer);
                reject(err);
            }
        });
    }

    async function refreshCacheStats() {
        const shellEl = document.getElementById('pwa-cache-shell');
        const dataEl = document.getElementById('pwa-cache-daten');
        const tilesEl = document.getElementById('pwa-cache-tiles');

        try {
            const res = await sendSwMessage({ type: 'GET_CACHE_STATS' });
            if (res && res.ok && res.stats) {
                const s = res.stats;
                if (shellEl) shellEl.textContent = pwaT('pwa_stats_shell', `${s.shellCount} Shell + ${s.runtimeCount} CDN`, { shell: s.shellCount, runtime: s.runtimeCount });
                if (dataEl) dataEl.textContent = pwaT('pwa_stats_data', `${s.datenCount} Medien/Konturen (${s.apiCount} API)`, { daten: s.datenCount, api: s.apiCount });
                if (tilesEl) tilesEl.textContent = pwaT('pwa_stats_tiles', `${s.tileCount} Kacheln`, { tiles: s.tileCount });
            }
        } catch (_) {
            if (shellEl) shellEl.textContent = pwaT('pwa_stats_waiting', 'Wartet auf SW...');
        }
    }

    function collectOfflinePrefetchUrls() {
        const urls = [
            './experimental/chimera-jodel/dist/chimera.wasm',
            './experimental/chimera-jodel/dist/chimera-worklet.js',
            './experimental/chimera-jodel/dist/chimera-samples.bin'
        ];
        const panos = Array.isArray(root.panoramenDaten) ? root.panoramenDaten : [];
        panos.forEach((pano) => {
            if (!pano) return;
            const img = pano.bildUrl || pano.image_url;
            const arr = pano.arrayUrl || pano.array_url;
            if (typeof img === 'string' && img.trim() && !img.trim().startsWith('data:')) {
                urls.push(img.trim());
            }
            if (typeof arr === 'string' && arr.trim() && !arr.trim().startsWith('{') && !arr.trim().startsWith('[')) {
                urls.push(arr.trim());
            }
        });
        return Array.from(new Set(urls));
    }

    async function prefetchAllOfflineData() {
        if (isPrefetching) return;
        if (root.navigator && root.navigator.onLine === false) {
            alert(pwaT('err_offline_prefetch', 'Offline-Modus: Zum erstmaligen Laden aller Panoramas wird kurz eine Internetverbindung benötigt.'));
            return;
        }

        const urls = collectOfflinePrefetchUrls();
        const btn = document.getElementById('btn-prefetch-offline');
        const statusText = document.getElementById('pwa-prefetch-status');
        const barWrap = document.getElementById('pwa-prefetch-bar-wrap');
        const barEl = document.getElementById('pwa-prefetch-bar');

        isPrefetching = true;
        if (btn) {
            btn.disabled = true;
            btn.textContent = pwaT('pwa_btn_prefetching', 'SICHERE DATEN...');
        }
        if (barWrap) barWrap.classList.remove('hidden');
        if (barEl) barEl.style.width = '8%';
        if (statusText) statusText.textContent = pwaT('pwa_prefetch_checking', `Prüfe ${urls.length} Offline-Ressourcen...`, { total: urls.length });

        try {
            const reg = swRegistration || (await root.navigator.serviceWorker.ready);
            const target = root.navigator.serviceWorker.controller || (reg && (reg.active || reg.waiting));
            if (!target) {
                throw new Error('Service Worker noch nicht aktiv.');
            }

            const result = await new Promise((resolve, reject) => {
                const channel = new MessageChannel();
                const timeout = setTimeout(() => reject(new Error('Zeitüberschreitung beim Offline-Prefetch')), 180000);
                channel.port1.onmessage = (ev) => {
                    clearTimeout(timeout);
                    resolve(ev.data);
                };
                target.postMessage({ type: 'PREFETCH_URLS', urls }, [channel.port2]);
            });

            if (barEl) barEl.style.width = '100%';
            if (statusText && result) {
                const baseMsg = pwaT('pwa_prefetch_done', `Fertig: ${result.cached} neu gesichert, ${result.skipped} bereits im Cache`, result);
                const failMsg = result.failed ? pwaT('pwa_prefetch_done_failed', `, ${result.failed} übersprungen`, result) : '';
                statusText.textContent = `${baseMsg}${failMsg}.`;
            }
            await refreshCacheStats();
        } catch (err) {
            if (statusText) statusText.textContent = `Hinweis: ${err && err.message ? err.message : 'Cache-Aktion fehlgeschlagen.'}`;
        } finally {
            isPrefetching = false;
            if (btn) {
                btn.disabled = Boolean(root.navigator && root.navigator.onLine === false);
                btn.textContent = pwaT('pwa_btn_prefetch', 'ALLE PANORAMAS OFFLINE SICHERN');
            }
        }
    }

    async function clearOfflineDataCache() {
        const statusText = document.getElementById('pwa-prefetch-status');
        try {
            await sendSwMessage({ type: 'CLEAR_DATA_CACHE' });
            if (statusText) statusText.textContent = pwaT('pwa_cache_cleared', 'Medien- und Kachel-Cache wurde geleert.');
            await refreshCacheStats();
        } catch (err) {
            if (statusText) statusText.textContent = `Fehler: ${err && err.message ? err.message : 'Leeren fehlgeschlagen.'}`;
        }
    }

    async function triggerNativeInstall() {
        if (!deferredPrompt) {
            openPwaModal();
            return false;
        }
        const promptEvent = deferredPrompt;
        deferredPrompt = null;
        root.__solDeferredInstallPrompt = null;

        try {
            await promptEvent.prompt();
            const choice = await promptEvent.userChoice;
            if (choice && choice.outcome === 'accepted') {
                updateInstallButtonUI();
                updateModalInstallState();
                return true;
            }
        } catch (err) {
            console.warn('[PWA] Install Prompt Hinweis:', err);
        }

        updateInstallButtonUI();
        updateModalInstallState();
        return false;
    }

    function openPwaModal() {
        updateInstallButtonUI();
        updateModalInstallState();
        updateNetworkTelemetry();
        void refreshCacheStats();
        const modal = document.getElementById('modal-pwa-install');
        if (modal) modal.style.display = 'flex';
    }

    function closePwaModal() {
        const modal = document.getElementById('modal-pwa-install');
        if (modal) modal.style.display = 'none';
    }

    function syncLayoutChromeOffsets() {
        if (typeof document === 'undefined' || !document.documentElement) return;
        const header = document.getElementById('app-header');
        const mobileNav = document.getElementById('mobile-nav');
        if (header && header.offsetHeight > 0) {
            document.documentElement.style.setProperty('--sol-header-h', `${header.offsetHeight}px`);
        }
        if (mobileNav && mobileNav.offsetHeight > 0) {
            document.documentElement.style.setProperty('--sol-mobile-nav-h', `${mobileNav.offsetHeight}px`);
        } else {
            document.documentElement.style.setProperty('--sol-mobile-nav-h', '0px');
        }
    }

    function handleInstallButtonClick() {
        if (deferredPrompt) {
            void triggerNativeInstall();
        } else {
            openPwaModal();
        }
    }

    async function registerServiceWorker() {
        if (!('serviceWorker' in root.navigator)) return null;
        try {
            swRegistration = await root.navigator.serviceWorker.register('./sw.js', { scope: './' });

            root.navigator.serviceWorker.addEventListener('message', (ev) => {
                const msg = ev.data || {};
                if (msg.type === 'PREFETCH_PROGRESS') {
                    const barEl = document.getElementById('pwa-prefetch-bar');
                    const statusText = document.getElementById('pwa-prefetch-status');
                    const pct = msg.total > 0 ? Math.min(100, Math.round((msg.completed / msg.total) * 100)) : 100;
                    if (barEl) barEl.style.width = `${pct}%`;
                    if (statusText) {
                        statusText.textContent = `Sichere Offline-Paket: ${msg.completed} / ${msg.total} Dateien (${pct}%)`;
                    }
                }
            });

            swRegistration.addEventListener('updatefound', () => {
                const newWorker = swRegistration.installing;
                if (!newWorker) return;
                newWorker.addEventListener('statechange', () => {
                    if (newWorker.state === 'activated') {
                        updateModalInstallState();
                        void refreshCacheStats();
                    }
                });
            });

            updateModalInstallState();
            return swRegistration;
        } catch (err) {
            console.warn('[PWA] Service Worker Registrierung fehlgeschlagen:', err);
            return null;
        }
    }

    function applyInitialHashShortcut() {
        if (typeof root.location === 'undefined' || !root.location.hash) return;
        const tab = root.location.hash.replace(/^#/, '').trim().toLowerCase();
        if (['gps', 'profiles', 'rec', 'synth'].includes(tab) && typeof root.switchAppTab === 'function') {
            setTimeout(() => root.switchAppTab(tab), 30);
        }
    }

    root.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        root.__solDeferredInstallPrompt = e;
        updateInstallButtonUI();
        updateModalInstallState();
    });

    root.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        root.__solDeferredInstallPrompt = null;
        updateInstallButtonUI();
        updateModalInstallState();
        updateNetworkTelemetry();
    });

    root.addEventListener('online', () => {
        updateNetworkTelemetry();
        if ((!Array.isArray(root.panoramenDaten) || root.panoramenDaten.length === 0) && typeof root.loadPanoramas === 'function') {
            void root.loadPanoramas();
        }
        if (typeof root.initAppRealtime === 'function') {
            root.initAppRealtime();
        }
    });

    root.addEventListener('offline', () => {
        updateNetworkTelemetry();
    });

    root.addEventListener('resize', syncLayoutChromeOffsets);
    root.addEventListener('orientationchange', () => setTimeout(syncLayoutChromeOffsets, 120));

    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            updateInstallButtonUI();
            updateNetworkTelemetry();
            syncLayoutChromeOffsets();
            if (typeof ResizeObserver === 'function') {
                const ro = new ResizeObserver(syncLayoutChromeOffsets);
                const h = document.getElementById('app-header');
                const n = document.getElementById('mobile-nav');
                if (h) ro.observe(h);
                if (n) ro.observe(n);
            }
            applyInitialHashShortcut();
            void registerServiceWorker();
        });
    }

    // Globale API für UI-Buttons & Tests
    root.SolPwa = {
        isStandaloneMode,
        detectPlatform,
        openPwaModal,
        closePwaModal,
        handleInstallButtonClick,
        triggerNativeInstall,
        prefetchAllOfflineData,
        clearOfflineDataCache,
        refreshCacheStats,
        updateInstallButtonUI,
        updateModalInstallState,
        updateNetworkTelemetry,
        getDeferredPrompt: () => deferredPrompt,
        setDeferredPromptForTest: (p) => { deferredPrompt = p; updateInstallButtonUI(); updateModalInstallState(); }
    };

    root.openPwaModal = openPwaModal;
    root.closePwaModal = closePwaModal;
    root.handleInstallButtonClick = handleInstallButtonClick;
    root.triggerNativeInstall = triggerNativeInstall;
    root.prefetchAllOfflineData = prefetchAllOfflineData;
    root.clearOfflineDataCache = clearOfflineDataCache;
    root.refreshCacheStats = refreshCacheStats;
})(typeof window !== 'undefined' ? window : globalThis);
