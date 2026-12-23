
const synthIcons = {
    peaks: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M12 3l7 12H5z"/><path d="M12 18V8"/><path d="M9 11l3-3 3 3"/></svg>`,
    valleys: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M12 21L5 9h14z"/><path d="M12 6v10"/><path d="M9 13l3 3 3-3"/></svg>`,
    spacing: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M21 12H3"/><path d="M18 9l3 3-3 3"/><path d="M6 9l-3 3 3 3"/></svg>`,
    sensibilitaet: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`,
    oktaven: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M12 20V4"/><path d="M8 8l4-4 4 4"/><path d="M8 16l4 4 4-4"/></svg>`,
    range: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M3 21h4v-4h4v-4h4v-4h4V5"/></svg>`,
    duration: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M10 2h4"/></svg>`,
    echo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>`,
    attack: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M3 20h6l12-14"/></svg>`,
    release: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M3 6h6l12 14"/></svg>`,
    volume: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
    mutation: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.5" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.5" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
    gridLines: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M3 6h18M3 12h18M3 18h18"/></svg>`
};

// ui.js - Karte, Canvas, App-Navigation, Profiles Rack, Vinyl & Panorama Synth Host

function escapeUiHtml(str) {
    if (typeof str !== 'string') return '';
    return str.replace(/[&<>'"]/g, tag => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[tag]));
}

const map = L.map('map', { tap: false }).setView([46.8182, 8.2275], 8);
window.map = map;
map.attributionControl.setPrefix(false);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map);
window.markerClusterGroup = L.markerClusterGroup({ maxClusterRadius: 40, spiderfyOnMaxZoom: true });
map.addLayer(window.markerClusterGroup);

window.updateCoordTelemetry = function(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return;
    const latStr = `${Math.abs(nLat).toFixed(4)}° ${nLat >= 0 ? 'N' : 'S'}`;
    const lngStr = `${Math.abs(nLng).toFixed(4)}° ${nLng >= 0 ? 'E' : 'W'}`;
    const headerCoords = document.getElementById('telemetry-coords');
    if (headerCoords) headerCoords.innerText = `${latStr}, ${lngStr}`;
    const gpsCoords = document.getElementById('gps-telemetry-coords');
    if (gpsCoords) gpsCoords.innerText = `LAT: ${latStr} // LON: ${lngStr}`;
};

map.on('moveend zoomend', function() {
    const c = map.getCenter();
    if (c) window.updateCoordTelemetry(c.lat, c.lng);
});

window.wechsleAnsicht = function(ansicht) {
    if (ansicht === 'schweiz') map.flyTo([46.8182, 8.2275], 8);
    else if (ansicht === 'europa') map.flyTo([51.0, 10.0], 4);
    else if (ansicht === 'welt') map.flyTo([20.0, 0.0], 2);
};

// --- APP NAVIGATION & MODALS ---
window.currentAppTab = 'gps';
window._lastNonSynthTab = 'gps';
window.getActiveAppTab = function() {
    return window.currentAppTab;
};

window.switchAppTab = function(tabName) {
    const valid = ['gps', 'profiles', 'rec', 'synth'];
    const target = valid.includes(tabName) ? tabName : 'gps';
    window.currentAppTab = target;
    if (target !== 'synth') {
        window._lastNonSynthTab = target;
    }

    document.querySelectorAll('[data-tab-view]').forEach(view => {
        const isMatch = view.getAttribute('data-tab-view') === target;
        view.classList.toggle('hidden', !isMatch);
        if (isMatch) {
            view.removeAttribute('hidden');
        } else {
            view.setAttribute('hidden', 'hidden');
        }
    });

    document.querySelectorAll('[data-tab-target]').forEach(btn => {
        if (btn.getAttribute('data-tab-target') === target) {
            btn.classList.add('is-active');
        } else {
            btn.classList.remove('is-active');
        }
    });

    if (target === 'gps' && window.map && typeof window.map.invalidateSize === 'function') {
        setTimeout(() => { window.map.invalidateSize(); }, 60);
    }
    if (target === 'rec') {
        setTimeout(() => {
            if (typeof window.drawVinylCanvas === 'function') window.drawVinylCanvas();
            if (typeof window.setupVinylFaderObserver === 'function') window.setupVinylFaderObserver();
            if (typeof window.updateVinylDurationBadge === 'function') window.updateVinylDurationBadge();
            if (typeof window.loadVinylPresets === 'function' && !window._vinylPresetsLoadedOnce) {
                window._vinylPresetsLoadedOnce = true;
                window.loadVinylPresets();
            }
        }, 40);
    }
    if (target === 'profiles' && typeof window.renderProfilesRack === 'function') {
        window.renderProfilesRack();
    }
    if (window.PrismAppBridge && typeof window.PrismAppBridge.onTabSwitch === 'function') {
        window.PrismAppBridge.onTabSwitch(target);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
};

window.openInfoModal = function() {
    const m = document.getElementById('modal-projekt-info');
    if (m) m.style.display = 'flex';
};

window.closeInfoModal = function() {
    const m = document.getElementById('modal-projekt-info');
    if (m) m.style.display = 'none';
};

window.openContactModal = function() {
    const m = document.getElementById('modal-kontakt');
    if (m) m.style.display = 'flex';
};

window.closeContactModal = function() {
    const m = document.getElementById('modal-kontakt');
    if (m) m.style.display = 'none';
};

function uiT(key, fallback, vars) {
    return (typeof window.solT === 'function') ? window.solT(key, fallback, vars) : (fallback || key);
}

window.changeLanguage = function(lang) {
    window.currentLang = lang;
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem('sol_lang', lang);
    } catch (_) {}
    if (typeof window.applyDeclarativeTranslations === 'function') {
        window.applyDeclarativeTranslations(lang);
    }
    if (typeof text === "undefined" || !text[lang]) return;

    const lblSprache = document.getElementById('lbl-sprache');
    if (lblSprache && text[lang].sprache) lblSprache.innerText = text[lang].sprache;

    const lblView = document.getElementById('lbl-view');
    if (lblView && text[lang].ausschnitt) lblView.innerText = text[lang].ausschnitt;

    const optCh = document.getElementById('opt-ch');
    if (optCh && text[lang].schweiz) optCh.innerText = text[lang].schweiz;

    const optEu = document.getElementById('opt-eu');
    if (optEu && text[lang].europa) optEu.innerText = text[lang].europa;

    const optWorld = document.getElementById('opt-world');
    if (optWorld && text[lang].welt) optWorld.innerText = text[lang].welt;

    const btnVinylMode = document.getElementById('btn-vinyl-mode');
    if (btnVinylMode) btnVinylMode.innerText = text[lang].vinyl_mode || "VINYL";

    const btnReliefScan = document.getElementById('btn-relief-scan');
    if (btnReliefScan && text[lang].btn_relief_scan) {
        const labelSpan = btnReliefScan.querySelector('.btn-label');
        if (labelSpan) labelSpan.innerText = text[lang].btn_relief_scan;
    }

    const reliefBannerText = document.getElementById('relief-guidance-text');
    if (reliefBannerText) {
        if (window.reliefState === 1 && text[lang].guidance_start) {
            reliefBannerText.innerText = text[lang].guidance_start;
        } else if (window.reliefState === 2 && text[lang].guidance_end) {
            reliefBannerText.innerText = text[lang].guidance_end;
        } else {
            reliefBannerText.innerText = text[lang].relief_guidance || "Klicke auf der Karte auf deinen Startpunkt und wähle danach das Ziel.";
        }
    } else {
        const reliefBanner = document.getElementById('relief-guidance-banner');
        if (reliefBanner) reliefBanner.innerText = text[lang].relief_guidance || "Klicke auf der Karte auf deinen Startpunkt und wähle danach das Ziel.";
    }

    const btnReliefQuery = document.getElementById('btn-relief-query');
    if (btnReliefQuery) btnReliefQuery.innerText = text[lang].btn_relief_query || "Relief abfragen";
    const btnReliefReselect = document.getElementById('btn-relief-reselect');
    if (btnReliefReselect) btnReliefReselect.innerText = text[lang].btn_relief_reselect || "Neu selektieren";
    const btnReliefCancel = document.getElementById('btn-relief-cancel');
    if (btnReliefCancel) btnReliefCancel.innerText = text[lang].btn_relief_cancel || "Abbrechen";

    const btnGen = document.getElementById('btn-vinyl-generate');
    if (btnGen) btnGen.title = text[lang].vinyl_generate || "Generate";
    const btnPlay = document.getElementById('btn-vinyl-play');
    if (btnPlay) btnPlay.title = text[lang].vinyl_play || "Play";
    const btnSave = document.getElementById('btn-vinyl-save');
    if (btnSave) btnSave.title = text[lang].vinyl_save || "Save";
    const btnLoad = document.getElementById('btn-vinyl-load');
    if (btnLoad) btnLoad.title = text[lang].vinyl_load || "Load";
    const lblMutation = document.getElementById('lbl_mutation');
    if (lblMutation) lblMutation.innerText = (text[lang].vinyl_mutation || "Mutation") + ": ";
    const btnJodelGenVinyl = document.getElementById('btn-jodel-compose');
    if (btnJodelGenVinyl) btnJodelGenVinyl.title = text[lang].hint_jodel_gen || "Schritt 1: Jodel-Sequenz berechnen";
    const btnJodelPlayVinyl = document.getElementById('btn-jodel-play');
    if (btnJodelPlayVinyl) btnJodelPlayVinyl.title = text[lang].hint_jodel_play || "Schritt 2: Jodel-Stimme abspielen";
    const lblVinylVoice = document.getElementById('lbl_vinyl_voice_text');
    if (lblVinylVoice) lblVinylVoice.innerText = text[lang].jodel_voice_label || "Stimme (M↔F)";
    const lblVinylJump = document.getElementById('lbl_vinyl_jump_text');
    if (lblVinylJump) lblVinylJump.innerText = text[lang].jodel_jump_label || "Jodelsprung";

    const selVinylOctaves = document.getElementById('sel_vinyl_octaves');
    if (selVinylOctaves) {
        for (let i = 0; i < selVinylOctaves.options.length; i++) {
            const opt = selVinylOctaves.options[i];
            const key = 'oktave_' + opt.value;
            if (text[lang][key]) opt.text = text[lang][key];
        }
    }

    const selVinylScale = document.getElementById('sel_vinyl_scale');
    if (selVinylScale) {
        for (let i = 0; i < selVinylScale.options.length; i++) {
            const opt = selVinylScale.options[i];
            const key = 'scale_' + opt.value;
            if (text[lang][key]) opt.text = text[lang][key];
        }
    }

    const selVinylWave = document.getElementById('sel_vinyl_wave');
    if (selVinylWave) {
        for (let i = 0; i < selVinylWave.options.length; i++) {
            const opt = selVinylWave.options[i];
            const key = 'wave_' + opt.value;
            if (text[lang][key]) opt.text = text[lang][key];
        }
    }

    if (typeof window.updateUserNameDisplay === 'function') {
        window.updateUserNameDisplay();
    }

    if (Array.isArray(window.panoramenDaten)) {
        const cStr = String(window.panoramenDaten.filter(p => p && p.id).length).padStart(2, '0');
        const td = document.getElementById('telemetry-dataset');
        if (td) td.innerText = uiT('lbl_standorte_count', `${cStr} STANDORTE`, { n: cStr });
        const gdc = document.getElementById('gps-dataset-count');
        if (gdc) gdc.innerText = uiT('lbl_standorte_count', `${cStr} STANDORTE`, { n: cStr });
    }
    if (typeof window._cachedGlobalPresetsTotal === 'number') {
        const gpc = document.getElementById('gps-presets-count');
        const pStr = String(window._cachedGlobalPresetsTotal).padStart(2, '0');
        if (gpc) gpc.innerText = uiT('lbl_presets_count', `${pStr} PRESETS`, { n: pStr });
    }

    const btnMidiInit = document.getElementById('btn-init-midi');
    if (btnMidiInit) {
        btnMidiInit.innerText = window.midiAccess
            ? uiT('btn_midi_active', '[ MIDI ACTIVE ]')
            : uiT('btn_connect_midi', '[ CONNECT MIDI ]');
    }

    const synthHost = document.getElementById('pano-synth-host');
    if (synthHost && window.currentOpenPano) {
        const openId = window.currentOpenPano.id;
        const wasPrismOpen = Boolean(window.PrismAppBridge && typeof window.PrismAppBridge.isPanoOpen === 'function' && window.PrismAppBridge.isPanoOpen(openId));
        if (window.PrismAppBridge && typeof window.PrismAppBridge.onBeforePanoRerender === 'function') {
            window.PrismAppBridge.onBeforePanoRerender(openId);
        }
        if (window.panoAnatomyControllers && window.panoAnatomyControllers[openId]) {
            try { window.panoAnatomyControllers[openId].destroy(); } catch (_) {}
            delete window.panoAnatomyControllers[openId];
        }
        synthHost.innerHTML = window.getPopupHTML(window.currentOpenPano);
        setTimeout(() => {
            synthHost.querySelectorAll('.te-fader').forEach(input => { input.dispatchEvent(new Event('input')); });
            window.drawLines(openId);
            if (wasPrismOpen && window.PrismAppBridge && typeof window.PrismAppBridge.togglePanoPrism === 'function') {
                window.PrismAppBridge.togglePanoPrism(openId, true);
            }
            window.loadPresets(openId);
        }, 50);
    }

    if (typeof window.renderHomeCarousel === 'function') window.renderHomeCarousel();
    if (typeof window.renderProfilesRack === 'function') window.renderProfilesRack();
    if (window.currentAppTab === 'rec' && typeof window.loadVinylPresets === 'function') {
        window.loadVinylPresets();
    }
    if (window.SolPwa) {
        if (typeof window.SolPwa.updateNetworkTelemetry === 'function') window.SolPwa.updateNetworkTelemetry();
        if (typeof window.SolPwa.updateModalInstallState === 'function') window.SolPwa.updateModalInstallState();
        if (typeof window.SolPwa.updateInstallButtonUI === 'function') window.SolPwa.updateInstallButtonUI();
    }
};

window.openLightbox = function(url) {
    document.getElementById('lightbox-img').src = url;
    document.getElementById('lightbox').style.display = 'flex';
};

window.openMapOverlay = function(panoId, url) {
    const overlay = document.getElementById('map-overlay-fullscreen');
    const content = document.getElementById('map-overlay-content');
    const origContainer = document.getElementById(`bild-container-${panoId}`);

    if (origContainer) {
        // Clone the container to show it full map size
        const cloned = origContainer.cloneNode(true);
        cloned.id = `bild-container-${panoId}-fullscreen`;
        // Ensure no duplicate IDs inside cloned tree
        cloned.querySelectorAll('[id]').forEach(el => {
            el.id = `${el.id}-fullscreen`;
        });
        // Ensure click doesn't re-trigger
        cloned.onclick = null;
        cloned.style.cursor = 'default';

        // We need to redraw the canvas on the cloned container
        content.innerHTML = '';
        content.appendChild(cloned);
        overlay.style.display = 'flex';

        // Redraw canvas in full resolution
        setTimeout(() => {
            // Re-draw onto the cloned canvas by faking a drawLines call
            const clonedCanvas = cloned.querySelector(`#canvas_${panoId}-fullscreen`) || cloned.querySelector('canvas');
            if (clonedCanvas) {
                clonedCanvas.id = `canvas_${panoId}_fullscreen`;
                // Briefly override the id reference in drawLines to draw to fullscreen canvas
                const origDrawLines = window.drawLines;
                const tempCanvasId = `canvas_${panoId}_fullscreen`;

                // Helper to draw to the fullscreen canvas
                const daten = window.panoDataCache[panoId];
                if(daten) {
                    const s = window.activeSynth[panoId];
                    const ptsRes = typeof window.findeLandschaftsPunkte === 'function'
                        ? window.findeLandschaftsPunkte(daten.kurve_y, s)
                        : {
                            peaks: window.findePunkte(daten.kurve_y, s.peaks, s.spacing, s.sensibilitaet, 'gipfel'),
                            valleys: window.findePunkte(daten.kurve_y, s.valleys, s.spacing, s.sensibilitaet, 'tal')
                        };
                    const topGipfel = ptsRes.peaks;
                    const tiefeTaeler = ptsRes.valleys;

                    const ctx = clonedCanvas.getContext('2d');
                    clonedCanvas.width = daten.bild_breite || 2500;
                    clonedCanvas.height = daten.bild_hoehe || 1200;
                    ctx.clearRect(0, 0, clonedCanvas.width, clonedCanvas.height);
                    ctx.lineWidth = Math.max(4, Math.round(clonedCanvas.width / 600));

                    const isRaster = cloned.classList.contains('raster-mode');

                    if (daten.kurve_y && daten.kurve_y.length > 0) {
                        const stepX = (daten.kurve_y.length === clonedCanvas.width) ? 1 : (clonedCanvas.width / (daten.kurve_y.length - 1 || 1));
                        ctx.beginPath();
                        ctx.moveTo(0, daten.kurve_y[0]);
                        for(let i = 1; i < daten.kurve_y.length; i++) {
                            ctx.lineTo(i * stepX, daten.kurve_y[i]);
                        }
                        if (isRaster) {
                            ctx.strokeStyle = '#1a1a1a';
                            ctx.lineWidth = Math.max(3, Math.round(clonedCanvas.width / 600));
                            ctx.shadowColor = 'transparent';
                            ctx.shadowBlur = 0;
                        } else {
                            ctx.strokeStyle = '#FF0033'; // Signalrote Horizontlinie
                            ctx.lineWidth = Math.max(3, Math.round(clonedCanvas.width / 600));
                            ctx.lineCap = 'round';
                            ctx.lineJoin = 'round';
                            ctx.shadowColor = 'rgba(255, 0, 51, 0.6)';
                            ctx.shadowBlur = 6;
                        }
                        ctx.stroke();
                        ctx.shadowColor = 'transparent';
                        ctx.shadowBlur = 0;
                    }

                    ctx.strokeStyle = 'rgba(255, 215, 0, 0.9)';
                    if (isRaster) {
                        ctx.fillStyle = 'rgba(255, 215, 0, 0.9)';
                    }
                    topGipfel.forEach(p => {
                        ctx.beginPath();
                        ctx.moveTo(p.x, 0);
                        ctx.lineTo(p.x, clonedCanvas.height);
                        ctx.stroke();
                        if (isRaster) {
                            ctx.beginPath();
                            ctx.arc(p.x, p.y, ctx.lineWidth * 2, 0, 2 * Math.PI);
                            ctx.fill();
                        }
                    });

                    ctx.strokeStyle = 'rgba(0, 191, 255, 0.9)';
                    if (isRaster) {
                        ctx.fillStyle = 'rgba(0, 191, 255, 0.9)';
                    }
                    tiefeTaeler.forEach(p => {
                        ctx.beginPath();
                        ctx.moveTo(p.x, 0);
                        ctx.lineTo(p.x, clonedCanvas.height);
                        ctx.stroke();
                        if (isRaster) {
                            ctx.beginPath();
                            ctx.arc(p.x, p.y, ctx.lineWidth * 2, 0, 2 * Math.PI);
                            ctx.fill();
                        }
                    });

                    if (s.gridLines && s.gridLines > 0) {
                        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
                        ctx.lineWidth = 1;
                        for (let i = 1; i <= s.gridLines; i++) {
                            let lineY = (i / (s.gridLines + 1)) * clonedCanvas.height;
                            ctx.beginPath();
                            ctx.moveTo(0, lineY);
                            ctx.lineTo(clonedCanvas.width, lineY);
                            ctx.stroke();
                        }

                        if (window.findeSchnittpunkte) {
                            const schnittpunkte = window.findeSchnittpunkte(daten.kurve_y, s.gridLines, clonedCanvas.height);
                            ctx.fillStyle = 'rgba(255, 20, 147, 0.9)'; // Neon-Pink
                            schnittpunkte.forEach(p => {
                                ctx.beginPath();
                                ctx.arc(p.x, p.y, 3, 0, 2 * Math.PI);
                                ctx.fill();
                            });
                        }
                    }

                }
            }
        }, 50);

        // #map-overlay-fullscreen is fixed at <body> root (z-index: 2000), no tab switch needed
    }
};

window.closeMapOverlay = function() {
    const overlay = document.getElementById('map-overlay-fullscreen');
    const content = document.getElementById('map-overlay-content');

    if (overlay) overlay.style.display = 'none';
    if (content) content.innerHTML = '';
};

window.toggleViewMode = function(panoId, isRaster) {
    const img = document.getElementById(`popup-img-${panoId}`);
    const container = document.getElementById(`bild-container-${panoId}`);
    if (!img || !container) return;

    if (isRaster) {
        img.style.opacity = '0';
        container.classList.add('raster-mode');
    } else {
        img.style.opacity = '1';
        container.classList.remove('raster-mode');
    }
    // Redraw lines to handle the curve drawing logic depending on the mode
    window.drawLines(panoId);
};


window.drawLines = function(panoId) {
    const daten = window.panoDataCache ? window.panoDataCache[panoId] : null;
    if (!daten) return;

    const s = (window.activeSynth && window.activeSynth[panoId]) || {};
    const canvas = document.getElementById(`canvas_${panoId}`);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const isRelief = Boolean(daten.is_relief);

    let kurve = null;
    let srcHeight = daten.bild_hoehe || 1200;

    if (isRelief) {
        let rawData = daten.kurve_y_array;
        let dataArray = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
        if (!Array.isArray(dataArray) || dataArray.length === 0) return;

        kurve = dataArray.map(pt => (typeof pt === 'number'
            ? pt
            : ((pt && pt.y !== undefined && Number.isFinite(Number(pt.y))) ? Number(pt.y) : Number((pt && pt.rawY) || 0))));
        srcHeight = 400;

        const reliefContainer = document.getElementById('relief-display');
        canvas.width = (reliefContainer && reliefContainer.clientWidth) || 800;
        canvas.height = (reliefContainer && reliefContainer.clientHeight) || 220;
    } else {
        if (!Array.isArray(daten.kurve_y) || daten.kurve_y.length === 0) return;
        kurve = daten.kurve_y;
        const imgEl = document.getElementById(`popup-img-${panoId}`);
        const naturalW = imgEl ? (imgEl.naturalWidth || imgEl.width) : 0;
        const naturalH = imgEl ? (imgEl.naturalHeight || imgEl.height) : 0;
        canvas.width = daten.bild_breite || naturalW || 2500;
        canvas.height = daten.bild_hoehe || naturalH || 1200;
        srcHeight = canvas.height;
    }

    const yScale = (srcHeight > 0 && canvas.height !== srcHeight) ? (canvas.height / srcHeight) : 1;
    const scaledKurve = (yScale === 1) ? kurve : kurve.map(y => y * yScale);
    const stepX = scaledKurve.length > 1 ? (canvas.width / (scaledKurve.length - 1)) : 1;

    const ptsRes = typeof window.findeLandschaftsPunkte === 'function'
        ? window.findeLandschaftsPunkte(kurve, s)
        : {
            peaks: window.findePunkte(kurve, s.peaks, s.spacing, s.sensibilitaet, 'gipfel'),
            valleys: window.findePunkte(kurve, s.valleys, s.spacing, s.sensibilitaet, 'tal')
        };
    const topGipfel = (yScale === 1) ? ptsRes.peaks : ptsRes.peaks.map(p => ({ ...p, y: p.y * yScale }));
    const tiefeTaeler = (yScale === 1) ? ptsRes.valleys : ptsRes.valleys.map(p => ({ ...p, y: p.y * yScale }));

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = isRelief ? 2 : Math.max(4, Math.round(canvas.width / 600));

    const container = document.getElementById(`bild-container-${panoId}`);
    const isRaster = !isRelief && container && container.classList.contains('raster-mode');

    // 1. Horizontlinie (Relief-Kurve) zeichnen
    if (scaledKurve.length > 0) {
        ctx.beginPath();
        ctx.moveTo(0, scaledKurve[0]);
        for (let i = 1; i < scaledKurve.length; i++) {
            ctx.lineTo(i * stepX, scaledKurve[i]);
        }
        if (isRelief) {
            ctx.strokeStyle = '#00BFFF';
            ctx.lineWidth = 2;
            ctx.shadowColor = '#00BFFF';
            ctx.shadowBlur = 10;
        } else if (isRaster) {
            ctx.strokeStyle = '#1a1a1a';
            ctx.lineWidth = Math.max(3, Math.round(canvas.width / 600));
            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
        } else {
            ctx.strokeStyle = '#FF0033';
            ctx.lineWidth = Math.max(3, Math.round(canvas.width / 600));
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.shadowColor = 'rgba(255, 0, 51, 0.6)';
            ctx.shadowBlur = 6;
        }
        ctx.stroke();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
    }

    // 2. Gipfel-Linien & Marker
    ctx.lineWidth = isRelief ? 2 : Math.max(3, Math.round(canvas.width / 600));
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.9)';
    if (isRaster || isRelief) {
        ctx.fillStyle = 'rgba(255, 215, 0, 0.9)';
    }
    topGipfel.forEach(p => {
        const px = p.x * stepX;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, canvas.height);
        ctx.stroke();
        if (isRaster || isRelief) {
            ctx.beginPath();
            ctx.arc(px, p.y, isRelief ? 4 : ctx.lineWidth * 2, 0, 2 * Math.PI);
            ctx.fill();
        }
    });

    // 3. Tal-Linien & Marker
    ctx.strokeStyle = 'rgba(0, 191, 255, 0.9)';
    if (isRaster || isRelief) {
        ctx.fillStyle = 'rgba(0, 191, 255, 0.9)';
    }
    tiefeTaeler.forEach(p => {
        const px = p.x * stepX;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, canvas.height);
        ctx.stroke();
        if (isRaster || isRelief) {
            ctx.beginPath();
            ctx.arc(px, p.y, isRelief ? 4 : ctx.lineWidth * 2, 0, 2 * Math.PI);
            ctx.fill();
        }
    });

    // 4. Raster-Linien & Schnittpunkte
    if (s.gridLines && s.gridLines > 0) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        ctx.lineWidth = 1;
        for (let i = 1; i <= s.gridLines; i++) {
            let lineY = (i / (s.gridLines + 1)) * canvas.height;
            ctx.beginPath();
            ctx.moveTo(0, lineY);
            ctx.lineTo(canvas.width, lineY);
            ctx.stroke();
        }

        if (window.findeSchnittpunkte) {
            const schnittpunkte = window.findeSchnittpunkte(scaledKurve, s.gridLines, canvas.height);
            ctx.fillStyle = 'rgba(255, 20, 147, 0.9)';
            schnittpunkte.forEach(p => {
                ctx.beginPath();
                ctx.arc(p.x * stepX, p.y, isRelief ? 3 : 3, 0, 2 * Math.PI);
                ctx.fill();
            });
        }
    }

    if (window.PrismAppBridge && typeof window.PrismAppBridge.onDrawLines === 'function') {
        window.PrismAppBridge.onDrawLines(panoId);
    }
};

window._panoJodelDirty = window._panoJodelDirty || {};
window._panoJodelRecomposeTimers = window._panoJodelRecomposeTimers || {};
window._panoJodelVoiceTimers = window._panoJodelVoiceTimers || {};

window.scheduleRecomposePanoJodel = function(panoId, delayMs = 200) {
    if (!panoId) return;
    if (!window.panoJodelSequences || !window.panoJodelSequences[panoId]) return;
    window._panoJodelDirty[panoId] = true;
    if (window._panoJodelRecomposeTimers[panoId]) {
        clearTimeout(window._panoJodelRecomposeTimers[panoId]);
    }
    window._panoJodelRecomposeTimers[panoId] = setTimeout(() => {
        delete window._panoJodelRecomposeTimers[panoId];
        if (window.panoJodelSequences && window.panoJodelSequences[panoId] && typeof window.jodelComposePano === 'function') {
            void window.jodelComposePano(panoId, { silent: true });
        }
    }, delayMs);
};

window.onPanoVoiceSliderChange = function(panoId, voiceVal) {
    if (window.activeSynth && window.activeSynth[panoId]) {
        window.activeSynth[panoId].voiceCharacter = voiceVal;
    }
    const lbl = document.getElementById(`lbl-voice-${panoId}`);
    if (lbl) lbl.innerText = Math.round(voiceVal * 100) + '%';
    if (window.ChimeraJodelBridge && typeof window.ChimeraJodelBridge.setVoiceCharacter === 'function') {
        window.ChimeraJodelBridge.setVoiceCharacter(voiceVal);
    }
    if (window.panoJodelSequences && window.panoJodelSequences[panoId]) {
        if (window._panoJodelVoiceTimers[panoId]) {
            clearTimeout(window._panoJodelVoiceTimers[panoId]);
        }
        window._panoJodelVoiceTimers[panoId] = setTimeout(() => {
            delete window._panoJodelVoiceTimers[panoId];
            if (typeof window.renderPanoHqCache === 'function') {
                void window.renderPanoHqCache(panoId, { silent: true });
            }
        }, 220);
    }
};

window.invalidatePanoJodelSequence = function(panoId) {
    // Bereits generierte Stimme NICHT löschen — sondern sauber mit neuen Reglerwerten neu berechnen!
    if (window.panoJodelSequences && window.panoJodelSequences[panoId]) {
        window.scheduleRecomposePanoJodel(panoId, 180);
        return;
    }
    const jodelBtn = document.getElementById(`btn-jodel-compose-${panoId}`);
    if (jodelBtn) {
        jodelBtn.style.background = '';
        jodelBtn.style.color = '';
    }
};

window.buildKnob = function(panoId, key, label, min, max, step, isInt, displayMult, unit = "") {
    let val = (window.activeSynth && window.activeSynth[panoId] && window.activeSynth[panoId][key]) !== undefined ? window.activeSynth[panoId][key] : min;
    let displayVal = key === 'mutation' ? parseFloat(val).toFixed(1) : (displayMult ? Math.round(val * displayMult) : val);
    let triggerDraw = ['peaks', 'valleys', 'spacing', 'sensibilitaet', 'gridLines'].includes(key) ? `window.drawLines('${panoId}');` : '';
    let triggerPrism = ['oktaven', 'range', 'mutation'].includes(key) ? `if (window.PrismAppBridge) window.PrismAppBridge.onSynthParamChange('${panoId}');` : '';
    let affectsJodelMelody = ['peaks', 'valleys', 'spacing', 'sensibilitaet', 'oktaven', 'range', 'duration', 'mutation'].includes(key);

    let jsAction = `
        window.activeSynth['${panoId}'].${key} = ${isInt ? 'parseInt' : 'parseFloat'}(this.value);
        ${key === 'volume' ? "if (typeof window.syncMasterGain === 'function') window.syncMasterGain(parseFloat(this.value));" : ''}
        let dVal = ${key === 'mutation' ? 'parseFloat(this.value).toFixed(1)' : (displayMult ? 'Math.round(this.value * '+displayMult+')' : 'this.value')};
        let tooltip = document.getElementById('tt_val_${key}_${panoId}'); if(tooltip) { tooltip.innerText = dVal; }
        ${affectsJodelMelody ? `if (window.invalidatePanoJodelSequence) window.invalidatePanoJodelSequence('${panoId}');` : ''}
        ${triggerDraw}
        ${triggerPrism}
    `.replace(/\n/g, '').replace(/\s+/g, ' ');
    
    let icon = synthIcons[key] || '';

    return `
    <div class="fader-box te-tooltip-container">
        <div class="te-tooltip" id="tt_${key}_${panoId}"><span class="tt-label">${label}: </span><span id="tt_val_${key}_${panoId}">${displayVal}</span><span class="tt-unit">${unit}</span></div>
        <div class="fader-icon-container">
            ${icon}
        </div>
        <div class="fader-container">
            <input type="range" id="range_${key}_${panoId}" class="te-fader" min="${min}" max="${max}" step="${step}" value="${val}" aria-label="${escapeUiHtml(String(label))}" oninput="${jsAction}">
        </div>
    </div>`;
};

window.openPanoModal = async function(pano) {
    if (!pano) return;
    if (window.PrismAppBridge && typeof window.PrismAppBridge.onClosePano === 'function') {
        try { window.PrismAppBridge.onClosePano(); } catch (_) {}
    }
    window.currentOpenPano = pano;
    window.selectedProfilePanoId = pano.id;

    // Header-Schloss ebenfalls direkt auf den aktuellen Panorama-Eintrag zeigen lassen
    const headerLock = document.getElementById('admin-lock-btn');
    if (headerLock) {
        if (!pano.is_relief && pano.id !== undefined && pano.id !== null) {
            headerLock.setAttribute('href', `admin.html?table=panoramas&edit=${encodeURIComponent(String(pano.id))}`);
        } else {
            headerLock.setAttribute('href', 'admin.html');
        }
    }

    if (!window.activeSynth) window.activeSynth = {};
    if (!window.activeSynth[pano.id]) {
        const intOr = (v, fb) => (v !== undefined && v !== null && v !== '' && !Number.isNaN(parseInt(v, 10))) ? parseInt(v, 10) : fb;
        const floatOr = (v, fb) => (v !== undefined && v !== null && v !== '' && Number.isFinite(parseFloat(v))) ? parseFloat(v) : fb;
        window.activeSynth[pano.id] = {
            peaks: intOr(pano.peaks, 4),
            valleys: intOr(pano.valleys, 2),
            spacing: intOr(pano.spacing, 35),
            sensibilitaet: intOr(pano.sensibilitaet ?? pano.sensibility, 0),
            gridLines: intOr(pano.gridLines ?? pano.grid_lines, 5),
            mode: pano.mode || 'chord',
            scale: pano.scale || 'lydian',
            oktaven: intOr(pano.oktaven ?? pano.octaves, 3),
            range: intOr(pano.range, 100),
            wave: pano.wave || 'darkpad',
            volume: floatOr(pano.volume, 0.2),
            duration: floatOr(pano.duration, 5.0),
            attack: floatOr(pano.attack, 1.0),
            release: floatOr(pano.release, 2.0),
            echo: floatOr(pano.echo, 0.3),
            mutation: floatOr(pano.mutation, 1.0)
        };
    }

    const host = document.getElementById('pano-synth-host');
    const emptyState = document.getElementById('synth-empty-state');
    if (emptyState) {
        emptyState.setAttribute('hidden', 'hidden');
        emptyState.style.display = 'none';
    }
    if (host) {
        host.innerHTML = window.getPopupHTML(pano);
    }

    if (typeof window.switchAppTab === 'function') {
        window.switchAppTab('synth');
    }

    if (typeof window.parsePanoCoords === 'function' && typeof window.updateCoordTelemetry === 'function') {
        const [lat, lng] = window.parsePanoCoords(pano);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            window.updateCoordTelemetry(lat, lng);
        }
    }
    if (typeof window.updateProfilesHero === 'function') {
        window.updateProfilesHero(pano);
    }

    setTimeout(async () => {
        if (host) {
            host.querySelectorAll('.te-fader').forEach(input => { input.dispatchEvent(new Event('input')); });
        }

        if (!window.panoDataCache[pano.id]) {
            try {
                const rawArray = pano.arrayUrl || pano.array_url;
                if (typeof rawArray === 'string' && (rawArray.trim().startsWith('{') || rawArray.trim().startsWith('['))) {
                    window.panoDataCache[pano.id] = JSON.parse(rawArray);
                } else if (typeof rawArray === 'object' && rawArray !== null) {
                    window.panoDataCache[pano.id] = rawArray;
                } else if (rawArray) {
                    const r = await fetch(rawArray);
                    window.panoDataCache[pano.id] = await r.json();
                }
            } catch (e) { console.error(e); }
        }
        window.drawLines(pano.id);
        window.loadPresets(pano.id);

        const popupImg = document.getElementById(`popup-img-${pano.id}`);
        if (popupImg && !popupImg.complete) {
            popupImg.onload = () => window.drawLines(pano.id);
        }
    }, 50);
};

window.closePanoModal = function() {
    if (typeof window.stopAllAudio === 'function') {
        window.stopAllAudio();
    }
    if (typeof window.stopAllAnatomyViews === 'function') {
        window.stopAllAnatomyViews();
    }
    if (window.PrismAppBridge && typeof window.PrismAppBridge.onClosePano === 'function') {
        try { window.PrismAppBridge.onClosePano(); } catch (e) {}
    }
    window.currentOpenPano = null;
    const headerLock = document.getElementById('admin-lock-btn');
    if (headerLock) {
        headerLock.setAttribute('href', 'admin.html');
    }
    const host = document.getElementById('pano-synth-host');
    if (host) host.innerHTML = '';
    const emptyState = document.getElementById('synth-empty-state');
    if (emptyState) {
        emptyState.removeAttribute('hidden');
        emptyState.style.display = '';
    }
    if (window.currentAppTab === 'synth' && typeof window.switchAppTab === 'function') {
        const backTab = (window._lastNonSynthTab && window._lastNonSynthTab !== 'synth') ? window._lastNonSynthTab : 'gps';
        window.switchAppTab(backTab);
    }
};

window.panoAnatomyControllers = window.panoAnatomyControllers || {};
window.vinylAnatomyController = window.vinylAnatomyController || null;
window._vinylJodelMode = window._vinylJodelMode || 'solo'; // 'solo' (1-stimmig) | 'chor' (4-stimmig)

window._getVoxModeForTarget = function(panoId) {
    if (panoId) {
        const s = window.activeSynth ? window.activeSynth[panoId] : null;
        return (s && s.mode === 'chord') ? 'chor' : 'solo';
    }
    return (window._vinylJodelMode === 'chor') ? 'chor' : 'solo';
};

window._syncVoxScopeButtons = function(scope, mode) {
    document.querySelectorAll(`[data-vox-scope="${scope}"][data-vox-mode]`).forEach(btn => {
        const active = btn.getAttribute('data-vox-mode') === mode;
        btn.style.background = active ? '#FF6600' : '#14171c';
        btn.style.color = active ? '#111111' : '#d4d4d8';
        btn.style.borderColor = active ? '#FF6600' : '#333333';
    });
};

window._setVoxViewMode = function(mode, canvasId, panoId, opts) {
    const nextMode = (mode === 'chor') ? 'chor' : 'solo';
    const isSolo = nextMode === 'solo';
    const prevVinylMode = window._vinylJodelMode;
    if (!panoId) {
        window._vinylJodelMode = nextMode;
    }

    const canvas = document.getElementById(canvasId);
    if (canvas) {
        canvas.style.height = (nextMode === 'chor') ? '420px' : '260px';
    }
    const ctrl = panoId ? window.panoAnatomyControllers[panoId] : window.vinylAnatomyController;
    if (ctrl && typeof ctrl.resize === 'function') {
        ctrl.resize();
    }
    const scope = panoId ? `pano-${panoId}` : 'vinyl';
    window._syncVoxScopeButtons(scope, nextMode);

    if (opts && opts.skipAudioSync) return;

    if (panoId) {
        const sel = document.getElementById(`sel_mode_${panoId}`);
        const s = window.activeSynth ? window.activeSynth[panoId] : null;
        if (s && sel) {
            const targetSynthMode = isSolo ? (s.mode === 'rl' ? 'rl' : 'lr') : 'chord';
            if (s.mode !== targetSynthMode) {
                s.mode = targetSynthMode;
                sel.value = targetSynthMode;
                if (typeof window.invalidatePanoJodelSequence === 'function') {
                    window.invalidatePanoJodelSequence(panoId);
                }
                if (window.PrismAppBridge && typeof window.PrismAppBridge.onSynthParamChange === 'function') {
                    window.PrismAppBridge.onSynthParamChange(panoId);
                }
            }
        }
    } else if (prevVinylMode !== nextMode && window.vinylJodelSequence && window.ChimeraJodelBridge) {
        const voiceVal = parseFloat(document.getElementById('range_vinyl_voice')?.value ?? 0.25);
        if (typeof window.ChimeraJodelBridge.prefetchVinylHq === 'function') {
            void window.ChimeraJodelBridge.prefetchVinylHq(window.vinylJodelSequence, 0, 2, voiceVal, isSolo);
        }
        if (window.vinylIsPlaying && window.isPlayingJodelVinyl && typeof window._playVinylJodelSequenceAt === 'function') {
            const progress = (typeof window.vinylProgress !== 'undefined') ? window.vinylProgress : 0;
            const startOffsetSec = progress * (window.vinylJodelSequence.totalTime || 36);
            void window._playVinylJodelSequenceAt(startOffsetSec);
        }
    }
};

window._ensureVoxPanelMarkup = function(opts) {
    const { panel, canvasId, hudId, panoId } = opts;
    if (!panel) return null;
    const scope = panoId ? `pano-${panoId}` : 'vinyl';
    const mode = window._getVoxModeForTarget(panoId);
    const canvasH = mode === 'chor' ? '420px' : '260px';
    const playCall = panoId
        ? `if(window.playJodelPanoAudio) window.playJodelPanoAudio('${panoId}');`
        : `if(window.playJodelVinyl) window.playJodelVinyl();`;
    const voicePct = panoId
        ? (document.getElementById(`lbl-voice-${panoId}`)?.innerText || '25%')
        : (document.getElementById('lbl_vinyl_voice_val')?.innerText || '25%');
    const jumpPct = panoId
        ? (document.getElementById(`lbl-jump-${panoId}`)?.innerText || '70%')
        : (document.getElementById('lbl_vinyl_jump_val')?.innerText || '70%');

    panel.innerHTML = `
        <div style="background:#0d0f13; border:1px solid #2b2f36; padding:10px; color:#e5e0d8; font-family:ui-monospace, SFMono-Regular, Menlo, monospace;">
            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #23272e;">
                <div style="display:flex; align-items:center; gap:6px;">
                    <span style="width:7px; height:7px; background:#FF6600; display:inline-block;"></span>
                    <span style="font-size:11px; font-weight:bold; letter-spacing:0.06em;">[ VOX // CHIMERA ]</span>
                </div>
                <div id="${hudId}" style="font-size:11px; font-weight:bold; color:#00BFFF;">BEREIT</div>
            </div>

            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; margin-bottom:8px;">
                <div style="display:flex; align-items:center; gap:5px;">
                    <button type="button" data-vox-scope="${scope}" data-vox-mode="solo" onclick="window._setVoxViewMode('solo', '${canvasId}', ${panoId ? `'${panoId}'` : 'null'})" style="padding:3px 9px; border:1px solid ${mode === 'solo' ? '#FF6600' : '#333333'}; background:${mode === 'solo' ? '#FF6600' : '#14171c'}; color:${mode === 'solo' ? '#111111' : '#d4d4d8'}; font-size:10px; font-weight:bold; cursor:pointer;">SOLO</button>
                    <button type="button" data-vox-scope="${scope}" data-vox-mode="chor" onclick="window._setVoxViewMode('chor', '${canvasId}', ${panoId ? `'${panoId}'` : 'null'})" style="padding:3px 9px; border:1px solid ${mode === 'chor' ? '#FF6600' : '#333333'}; background:${mode === 'chor' ? '#FF6600' : '#14171c'}; color:${mode === 'chor' ? '#111111' : '#d4d4d8'}; font-size:10px; font-weight:bold; cursor:pointer;">CHOR</button>
                </div>
                <div style="display:flex; align-items:center; gap:8px; font-size:10px; color:#a1a1aa;">
                    <span>M↔F: <strong style="color:#e5e0d8;">${voicePct}</strong></span>
                    <span>SPRUNG: <strong style="color:#e5e0d8;">${jumpPct}</strong></span>
                    <button type="button" onclick="${playCall}" style="padding:4px 9px; background:#FF6600; color:#111111; border:1px solid #000000; font-size:10px; font-weight:bold; cursor:pointer;">▶ JODEL</button>
                </div>
            </div>

            <canvas id="${canvasId}" style="width:100%; height:${canvasH}; display:block; border:1px solid #262a31; background:#070b10;"></canvas>
        </div>
    `;
    return document.getElementById(canvasId);
};

window._getChimeraAnatomyState = function(panoIdOverride) {
    if (!window.ChimeraJodelBridge) return null;
    const status = typeof window.ChimeraJodelBridge.getStatus === 'function'
        ? window.ChimeraJodelBridge.getStatus()
        : null;
    const sampleRate = typeof window.ChimeraJodelBridge.getSampleRate === 'function'
        ? window.ChimeraJodelBridge.getSampleRate()
        : ((status && status.sampleRate) || 48000);
    const defaultBody = typeof window.ChimeraJodelBridge.getCurrentBody === 'function'
        ? window.ChimeraJodelBridge.getCurrentBody()
        : { female: 0.25, child: 0 };
    const bridgePlaying = Boolean(status && status.playing);
    const nowSec = performance.now() / 1000;
    const synthTeleFn = typeof window.ChimeraJodelBridge.getSynthTelemetryForVoice === 'function'
        ? window.ChimeraJodelBridge.getSynthTelemetryForVoice
        : null;

    const enrichFace = (face) => {
        const fBody = face.body || defaultBody;
        const female = Number.isFinite(fBody.female) ? fBody.female : defaultBody.female;
        const vowel = face.vowel || (face.kind === 'peak' ? 'i' : 'o');
        const f0Hz = face.f0Hz || 0;
        const isPlaying = Boolean(face.playing && bridgePlaying);
        let tele = face.telemetry || null;
        if ((!tele || !tele.t || !Array.isArray(tele.t.pressureRms)) && synthTeleFn) {
            tele = synthTeleFn(female, vowel, f0Hz > 30 ? f0Hz : (face.kind === 'peak' ? 392 : 196), isPlaying, nowSec);
        }
        return {
            ...face,
            body: fBody,
            sampleRate: face.sampleRate || sampleRate,
            vowel,
            playing: isPlaying,
            telemetry: tele
        };
    };

    const pid = panoIdOverride !== undefined
        ? panoIdOverride
        : (window.currentOpenPano ? window.currentOpenPano.id : null);

    const hudEl = pid
        ? document.getElementById(`pano-vox-hud-${pid}`)
        : document.getElementById('vinyl-vox-hud');

    const updateHud = (textStr) => {
        if (hudEl && hudEl.dataset.lastHud !== textStr) {
            hudEl.dataset.lastHud = textStr;
            hudEl.textContent = textStr;
        }
    };

    const rawTele = typeof window.ChimeraJodelBridge.getRawTelemetry === 'function'
        ? window.ChimeraJodelBridge.getRawTelemetry()
        : null;
    const stepMeta = typeof window.ChimeraJodelBridge.getCurrentStepMeta === 'function'
        ? window.ChimeraJodelBridge.getCurrentStepMeta()
        : null;
    const syllableLabel = typeof window.ChimeraJodelBridge.getCurrentSyllableLabel === 'function'
        ? window.ChimeraJodelBridge.getCurrentSyllableLabel()
        : '';

    const activeFaces = typeof window.ChimeraJodelBridge.getChoirFaces === 'function'
        ? window.ChimeraJodelBridge.getChoirFaces()
        : null;

    const voxMode = window._getVoxModeForTarget(pid);
    if (voxMode === 'chor') {
        let chorList = null;
        if (Array.isArray(activeFaces) && activeFaces.length > 1) {
            chorList = activeFaces;
        } else if (pid === null && window.vinylJodelSequence && Array.isArray(window.vinylJodelSequence.chordSegments) && window.vinylJodelSequence.chordSegments.length > 0) {
            const seg0 = window.vinylJodelSequence.chordSegments[0];
            if (seg0 && Array.isArray(seg0.chordVoices) && seg0.chordVoices.length > 1) {
                chorList = seg0.chordVoices.map(v => ({
                    telemetry: null,
                    body: v.body || defaultBody,
                    sampleRate,
                    syllableLabel: v.syllableLabel,
                    vowel: v.vowel,
                    kind: v.kind,
                    f0Hz: v.f0Hz,
                    playing: false
                }));
            }
        } else if (pid) {
            const s = window.activeSynth ? window.activeSynth[pid] : null;
            const seq = window.panoJodelSequences ? window.panoJodelSequences[pid] : null;
            if (seq && seq.mode === 'chord' && Array.isArray(seq.chordVoices) && seq.chordVoices.length > 1) {
                chorList = seq.chordVoices.map(v => ({
                    telemetry: null,
                    body: v.body || defaultBody,
                    sampleRate,
                    syllableLabel: v.syllableLabel,
                    vowel: v.vowel,
                    kind: v.kind,
                    f0Hz: v.f0Hz,
                    playing: false
                }));
            } else {
                const daten = window.panoDataCache ? window.panoDataCache[pid] : null;
                let kurve = daten && daten.kurve_y;
                if (!kurve && daten && daten.kurve_y_array) {
                    try {
                        const raw = typeof daten.kurve_y_array === 'string' ? JSON.parse(daten.kurve_y_array) : daten.kurve_y_array;
                        kurve = raw.map(pt => (typeof pt === 'object' && pt !== null) ? Number(pt.y) : Number(pt));
                    } catch (_) {}
                }
                if (Array.isArray(kurve) && kurve.length > 0 && (typeof window.findeLandschaftsPunkte === 'function' || typeof window.findePunkte === 'function') && s) {
                    const pCount = (s.peaks !== undefined && s.peaks !== null && !Number.isNaN(parseInt(s.peaks, 10))) ? parseInt(s.peaks, 10) : 4;
                    const vCount = (s.valleys !== undefined && s.valleys !== null && !Number.isNaN(parseInt(s.valleys, 10))) ? parseInt(s.valleys, 10) : 2;
                    const spVal = parseInt(s.spacing, 10) || 35;
                    const snVal = parseInt(s.sensibilitaet, 10) || 0;
                    let all;
                    if (typeof window.findeLandschaftsPunkte === 'function') {
                        all = window.findeLandschaftsPunkte(kurve, { peaks: pCount, valleys: vCount, spacing: spVal, sensibilitaet: snVal }).all.slice(0, 6);
                    } else {
                        const peaks = window.findePunkte(kurve, pCount, spVal, snVal, 'gipfel').map(p => ({ ...p, kind: 'peak' }));
                        const valleys = window.findePunkte(kurve, vCount, spVal, snVal, 'tal').map(p => ({ ...p, kind: 'valley' }));
                        all = peaks.concat(valleys).sort((a, b) => a.x - b.x).slice(0, 6);
                    }
                    if (all.length > 1) {
                        const baseVc = s.voiceCharacter !== undefined ? s.voiceCharacter : defaultBody.female;
                        chorList = all.map((p, idx) => {
                            const isPeak = p.kind === 'peak';
                            const fMorph = isPeak
                                ? Math.min(0.98, Math.max(0.45, baseVc + 0.25))
                                : Math.max(0.02, Math.min(0.55, baseVc - 0.22));
                            const vowel = isPeak ? (idx % 2 === 0 ? 'i' : 'e') : (idx % 2 === 0 ? 'o' : 'u');
                            return {
                                telemetry: null,
                                body: { female: fMorph, child: 0 },
                                sampleRate,
                                syllableLabel: `/${vowel}/ ${isPeak ? 'FALSETT' : 'BRUST'}`,
                                vowel,
                                kind: p.kind,
                                f0Hz: isPeak ? 440 : 196,
                                playing: false
                            };
                        });
                    }
                }
            }
        }
        if (chorList && chorList.length > 1) {
            const enriched = chorList.slice(0, 6).map(enrichFace);
            updateHud(bridgePlaying ? `CHOR AKTIV · ${enriched.length} STIMMEN` : `CHOR BEREIT · ${enriched.length} STIMMEN`);
            return { telemetry: null, body: defaultBody, sampleRate, faces: enriched };
        }
    }

    // Solo / Lead Focus (zeigt aktive Stimme mit Partikelstrom & Druckfeld)
    let leadFace = null;
    if (Array.isArray(activeFaces) && activeFaces.length > 0 && bridgePlaying) {
        leadFace = activeFaces.find(f => f.kind === 'peak' && f.playing) || activeFaces[activeFaces.length - 1] || activeFaces[0];
    } else if (pid === null && window.vinylJodelSequence && Array.isArray(window.vinylJodelSequence.chordSegments) && window.vinylJodelSequence.chordSegments.length > 0) {
        const seg0 = window.vinylJodelSequence.chordSegments[0];
        const v0 = seg0.soloVoice || (seg0.chordVoices && (seg0.chordVoices[seg0.chordVoices.length - 1] || seg0.chordVoices[0])) || null;
        if (v0) {
            leadFace = {
                body: bridgePlaying ? (v0.body || defaultBody) : defaultBody,
                vowel: v0.vowel,
                kind: v0.kind,
                f0Hz: v0.f0Hz,
                syllableLabel: v0.syllableLabel,
                playing: false
            };
        }
    }

    const soloVowel = (stepMeta && stepMeta.vowel) || (leadFace && leadFace.vowel) || 'o';
    const soloKind = (stepMeta && stepMeta.kind) || (leadFace && leadFace.kind) || 'valley';
    const soloF0 = (rawTele && rawTele.t && rawTele.t.f0 > 30)
        ? rawTele.t.f0
        : ((stepMeta && stepMeta.f0Hz) || (leadFace && leadFace.f0Hz) || 0);
    const soloPlaying = Boolean(bridgePlaying && (stepMeta ? stepMeta.playing : (leadFace ? leadFace.playing : true)));
    const soloBody = (soloPlaying && leadFace && leadFace.body) ? leadFace.body : defaultBody;
    const soloLabel = syllableLabel || (leadFace && leadFace.syllableLabel) || `/${soloVowel}/ ${soloKind === 'peak' ? 'FALSETT' : 'BRUST'}`;

    const faceObj = enrichFace({
        telemetry: rawTele,
        body: soloBody,
        sampleRate,
        syllableLabel: soloLabel,
        vowel: soloVowel,
        kind: soloKind,
        f0Hz: soloF0,
        playing: soloPlaying
    });

    if (soloPlaying && soloF0 > 30) {
        updateHud(`♪ ${Math.round(soloF0)} HZ · ${soloLabel.toUpperCase()}`);
    } else if (soloPlaying) {
        updateHud(`♪ SINGT · ${soloLabel.toUpperCase()}`);
    } else {
        updateHud(`BEREIT · M↔F ${Math.round((defaultBody.female || 0.25) * 100)}%`);
    }

    return {
        telemetry: faceObj.telemetry,
        body: faceObj.body,
        sampleRate,
        syllableLabel: faceObj.syllableLabel,
        faces: [faceObj]
    };
};

window._mountSafeAnatomyCanvas = async function(canvas, wasmSource, getState) {
    if (!canvas || !window.ChimeraAnatomy || typeof window.ChimeraAnatomy.mountAnatomyCanvas !== 'function') {
        return null;
    }
    if (!canvas._origGetBoundingClientRect && typeof canvas.getBoundingClientRect === 'function') {
        const origRect = canvas.getBoundingClientRect.bind(canvas);
        canvas._origGetBoundingClientRect = origRect;
        // Backing-Pixel vernünftig deckeln (CSS-Größe bleibt >= 220px hoch, damit compact-Mode nicht auf scale=1 schrumpft)
        canvas.getBoundingClientRect = () => {
            const r = origRect();
            const rawW = r.width || canvas.clientWidth || 320;
            const rawH = Math.max(220, r.height || canvas.clientHeight || 260);
            const scale = Math.min(1, 920 / Math.max(1, rawW), 520 / Math.max(1, rawH));
            return {
                top: r.top, left: r.left, right: r.right, bottom: r.bottom, x: r.x, y: r.y,
                width: Math.max(200, Math.round(rawW * scale)),
                height: Math.max(220, Math.round(rawH * scale))
            };
        };
    }
    return await window.ChimeraAnatomy.mountAnatomyCanvas(canvas, wasmSource, getState);
};

window._getChimeraWasmSource = async function() {
    if (!window.ChimeraJodelBridge) return null;
    if (typeof window.ChimeraJodelBridge.init === 'function') {
        try { await window.ChimeraJodelBridge.init(); } catch (_) {}
    }
    if (typeof window.ChimeraJodelBridge.getWasmBuffer === 'function') {
        const buf = window.ChimeraJodelBridge.getWasmBuffer();
        if (buf) return buf;
    }
    const url = typeof window.ChimeraJodelBridge.getWasmUrl === 'function'
        ? window.ChimeraJodelBridge.getWasmUrl()
        : 'experimental/chimera-jodel/dist/chimera.wasm';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to load chimera.wasm (' + res.status + ')');
    return await res.arrayBuffer();
};

window.startPanoAnatomyView = async function(panoId) {
    const panel = document.getElementById(`vox-pano-panel-${panoId}`);
    const btn = document.getElementById(`btn-vox-toggle-${panoId}`);
    if (!panel) return null;

    panel.style.display = 'block';
    if (btn) {
        btn.style.background = '#FF6600';
        btn.style.color = '#1a1a1a';
    }

    if (window.panoAnatomyControllers[panoId] && document.getElementById(`anatomy-canvas-${panoId}`)) {
        window.panoAnatomyControllers[panoId].resize();
        return window.panoAnatomyControllers[panoId];
    }

    const canvas = window._ensureVoxPanelMarkup({
        panel,
        canvasId: `anatomy-canvas-${panoId}`,
        hudId: `pano-vox-hud-${panoId}`,
        panoId
    });
    if (!canvas || !window.ChimeraAnatomy || typeof window.ChimeraAnatomy.mountAnatomyCanvas !== 'function') {
        return null;
    }

    try {
        const wasmSource = await window._getChimeraWasmSource();
        if (!wasmSource) return null;
        const ctrl = await window._mountSafeAnatomyCanvas(
            canvas,
            wasmSource,
            () => window._getChimeraAnatomyState(panoId)
        );
        window.panoAnatomyControllers[panoId] = ctrl;
        return ctrl;
    } catch (e) {
        console.warn('Chimera anatomy mount failed:', e);
        return null;
    }
};

window.togglePanoAnatomyView = async function(panoId, forceShow) {
    const panel = document.getElementById(`vox-pano-panel-${panoId}`);
    const btn = document.getElementById(`btn-vox-toggle-${panoId}`);
    if (!panel) return;

    const currentlyVisible = panel.style.display === 'block';
    const shouldShow = (typeof forceShow === 'boolean') ? forceShow : !currentlyVisible;

    if (shouldShow) {
        await window.startPanoAnatomyView(panoId);
    } else {
        panel.style.display = 'none';
        panel.innerHTML = '';
        if (btn) {
            btn.style.background = '';
            btn.style.color = '';
        }
        if (window.panoAnatomyControllers[panoId]) {
            try { window.panoAnatomyControllers[panoId].destroy(); } catch (e) {}
            delete window.panoAnatomyControllers[panoId];
        }
    }
};

window.startVinylAnatomyView = async function() {
    const panel = document.getElementById('vinyl-vox-panel');
    if (!panel) return null;
    panel.style.display = 'block';

    const btn = document.getElementById('btn-vinyl-vox-toggle');
    if (btn) {
        btn.style.background = '#FF6600';
        btn.style.color = '#1a1a1a';
    }

    if (window.vinylAnatomyController && document.getElementById('vinyl-anatomy-canvas')) {
        window.vinylAnatomyController.resize();
        return window.vinylAnatomyController;
    }

    const canvas = window._ensureVoxPanelMarkup({
        panel,
        canvasId: 'vinyl-anatomy-canvas',
        hudId: 'vinyl-vox-hud',
        panoId: null
    });
    if (!canvas || !window.ChimeraAnatomy || typeof window.ChimeraAnatomy.mountAnatomyCanvas !== 'function') {
        return null;
    }

    try {
        const wasmSource = await window._getChimeraWasmSource();
        if (!wasmSource) return null;
        const ctrl = await window._mountSafeAnatomyCanvas(
            canvas,
            wasmSource,
            () => window._getChimeraAnatomyState(null)
        );
        window.vinylAnatomyController = ctrl;
        return ctrl;
    } catch (e) {
        console.warn('Vinyl Chimera anatomy mount failed:', e);
        return null;
    }
};

window.toggleVinylAnatomyView = async function(forceShow) {
    const panel = document.getElementById('vinyl-vox-panel');
    const btn = document.getElementById('btn-vinyl-vox-toggle');
    if (!panel) return;

    const currentlyVisible = panel.style.display === 'block';
    const shouldShow = (typeof forceShow === 'boolean') ? forceShow : !currentlyVisible;

    if (shouldShow) {
        await window.startVinylAnatomyView();
    } else {
        panel.style.display = 'none';
        panel.innerHTML = '';
        if (btn) {
            btn.style.background = '';
            btn.style.color = '';
        }
        if (window.vinylAnatomyController) {
            try { window.vinylAnatomyController.destroy(); } catch (e) {}
            window.vinylAnatomyController = null;
        }
    }
};

window.stopAllAnatomyViews = function() {
    Object.keys(window.panoAnatomyControllers || {}).forEach(id => {
        try { window.panoAnatomyControllers[id].destroy(); } catch (e) {}
    });
    window.panoAnatomyControllers = {};
    document.querySelectorAll('[id^="vox-pano-panel-"]').forEach(p => {
        p.style.display = 'none';
        p.innerHTML = '';
    });
    document.querySelectorAll('[id^="btn-vox-toggle-"], #btn-vinyl-vox-toggle').forEach(btn => {
        btn.style.background = '';
        btn.style.color = '';
    });

    if (window.vinylAnatomyController) {
        try { window.vinylAnatomyController.destroy(); } catch (e) {}
        window.vinylAnatomyController = null;
    }
    const vinylVox = document.getElementById('vinyl-vox-panel');
    if (vinylVox) {
        vinylVox.style.display = 'none';
        vinylVox.innerHTML = '';
    }
};

window.JODEL_ICONS = {
    gen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 19l6.5-11 4.5 6.5 3.5-4.5L22 19H2z"/><path d="M18 3v4M16 5h4"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9c1.5 0 2.5 3 4 3s2.5-6 4-6 2.5 9 4 9"/><polygon points="17 8 22 12 17 16 17 8" fill="currentColor"/></svg>'
};

window.getPopupHTML = function(pano) {
    const s = window.activeSynth && window.activeSynth[pano.id] ? window.activeSynth[pano.id] : { mode: 'chord', scale: 'lydian', wave: 'darkpad' };
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    const isRelief = !!pano.is_relief;
    const hasJodelSeq = Boolean(window.panoJodelSequences && window.panoJodelSequences[pano.id]);
    const jodelActiveStyle = hasJodelSeq ? 'style="background:#FF6600; color:#1a1a1a;"' : '';
    const safeTitle = escapeUiHtml(pano.titel || pano.title || `Panorama ${pano.id}`);
    const safeDate = escapeUiHtml(pano.datum || pano.date_added || '--');
    const safeCam = escapeUiHtml(pano.kamera || (isRelief ? uiT('lbl_relief', 'Relief') : uiT('lbl_optisch', 'Optisch')));
    const containerMediaHTML = (!isRelief && pano.bildUrl)
        ? `<img id="popup-img-${pano.id}" src="${escapeUiHtml(pano.bildUrl)}" class="popup-img" />`
        : `<div id="relief-display" style="width:100%; height:220px; background:#09090b;"></div>`;
    const containerOnClick = (!isRelief && pano.bildUrl)
        ? `onclick="window.openMapOverlay('${pano.id}', '${escapeUiHtml(pano.bildUrl)}')" title="${escapeUiHtml(t.vergroessern || 'Vergrößern (Vollbild)')}"`
        : '';

    const wavLabel = escapeUiHtml(uiT('btn_export_wav', 'WAV exportieren'));
    const midLabel = escapeUiHtml(uiT('btn_export_mid', 'MIDI exportieren'));
    const closeLabel = escapeUiHtml(uiT('btn_close_detail', 'Schliessen'));
    const adminLabel = escapeUiHtml(uiT('btn_admin_edit', 'Im Admin bearbeiten'));
    const adminLockHTML = (!isRelief && pano.id !== undefined && pano.id !== null)
        ? `<a href="admin.html?table=panoramas&amp;edit=${encodeURIComponent(String(pano.id))}" title="${adminLabel}" aria-label="${adminLabel}" class="w-8 h-8 inline-flex items-center justify-center bg-surface-rack border border-border-hardware text-text-chalk hover:border-primary-container hover:text-primary-container cursor-pointer shrink-0">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                        </svg>
                    </a>`
        : '';

    return `
        <div class="popup-content">
            <div class="flex items-center justify-between gap-2 bg-cavity-black border border-border-hardware px-2.5 sm:px-3 py-2 mb-3">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                    <span class="w-2 h-2 bg-primary-container shrink-0"></span>
                    <h3 class="truncate text-sm sm:text-base">${safeTitle}</h3>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" onclick="window.exportPanoWav('${pano.id}')" title="${wavLabel}" aria-label="${wavLabel}" class="w-8 h-8 inline-flex items-center justify-center bg-surface-rack border border-border-hardware text-secondary hover:bg-secondary hover:text-cavity-black font-label-micro font-bold cursor-pointer shrink-0">
                        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M3 12v-1M7 14V9M11 16V7M15 13V10"/>
                            <path d="M19 9v9M16 15l3 3 3-3"/>
                        </svg>
                    </button>
                    <button type="button" onclick="window.exportPanoMidi('${pano.id}')" title="${midLabel}" aria-label="${midLabel}" class="w-8 h-8 inline-flex items-center justify-center bg-surface-rack border border-border-hardware text-tertiary hover:bg-tertiary hover:text-cavity-black font-label-micro font-bold cursor-pointer shrink-0">
                        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <circle cx="8" cy="17" r="2.5"/>
                            <path d="M10.5 17V6l6 2v4"/>
                            <path d="M19 10v9M16 16l3 3 3-3"/>
                        </svg>
                    </button>
                    ${adminLockHTML}
                    <button type="button" id="btn-synth-esc-${pano.id}" onclick="window.closePanoModal()" title="${closeLabel}" aria-label="${closeLabel}" class="w-8 h-8 inline-flex items-center justify-center bg-hazard-red text-cavity-black border border-cavity-black font-label-micro font-bold cursor-pointer shadow-[1px_1px_0_#000] shrink-0">✕</button>
                </div>
            </div>
            <div class="text-[11px] text-text-dim mb-2.5 font-body-mono uppercase">📅 ${safeDate} &nbsp;|&nbsp; 📷 ${safeCam}</div>
            
            <div id="bild-container-${pano.id}" class="bild-container" style="${isRelief ? 'cursor:default;' : ''}" ${containerOnClick}>
                ${containerMediaHTML}
                <canvas id="canvas_${pano.id}" class="punktOverlay"></canvas>
                <canvas id="prism-image-overlay-${pano.id}" class="punktOverlay" style="z-index:3;"></canvas>
            </div>

            <div class="view-toggle-container" style="display:flex; align-items:center; justify-content:${isRelief ? 'flex-end' : 'space-between'}; gap:8px;">
                ${isRelief ? '' : `<div style="display:flex; align-items:center; gap:6px;">
                    <label class="te-switch">
                        <input type="checkbox" id="view-toggle-${pano.id}" onchange="window.toggleViewMode('${pano.id}', this.checked)">
                        <span class="te-slider"></span>
                    </label>
                    <span class="te-switch-label" id="lbl-view-toggle-${pano.id}">${t.raster_view || 'Raster'}</span>
                </div>`}
                <div style="display:flex; align-items:center; gap:6px;">
                    <button type="button" class="icon-btn" id="btn-vox-toggle-${pano.id}" onclick="event.stopPropagation(); window.togglePanoAnatomyView('${pano.id}')" title="Chimera Vocal Tract" style="font-size:10px; padding:2px 8px; height:auto; width:auto;">[ VOX ]</button>
                    <button type="button" class="icon-btn" id="btn-prism-toggle-${pano.id}" onclick="event.stopPropagation(); if(window.PrismAppBridge) window.PrismAppBridge.togglePanoPrism('${pano.id}');" title="Prism Harmony Studio" style="font-size:10px; padding:2px 8px; height:auto; width:auto;">[ PRISM ]</button>
                </div>
            </div>


            <div class="synth-layout-container">
                <div class="synth-layout-left">
                    <div class="synth-grid" style="grid-template-columns: 40px 20px repeat(12, 40px);">
                        ${window.buildKnob(pano.id, 'mutation', t.vinyl_mutation || 'Mutation', 0.5, 1.5, 0.1, false, null)}
                        <div class="synth-grid-spacer"></div>
                        ${window.buildKnob(pano.id, 'peaks', t.gipfel || 'Gipfel', 0, 12, 1, true, null)}
                        ${window.buildKnob(pano.id, 'valleys', t.taeler || 'Täler', 0, 12, 1, true, null)}
                        ${window.buildKnob(pano.id, 'spacing', t.abstand || 'Abstand', 10, 150, 5, true, null, 'px')}
                        ${window.buildKnob(pano.id, 'sensibilitaet', t.sensibilitaet || 'Sensib.', 0, 30, 1, true, null)}
                        ${window.buildKnob(pano.id, 'gridLines', t.raster_view || 'Raster', 0, 20, 1, true, null)}

                        ${window.buildKnob(pano.id, 'oktaven', t.oktaven || 'Oktaven', 1, 6, 1, true, null)}
                        ${window.buildKnob(pano.id, 'range', t.range || 'Scale', 20, 100, 5, true, null, '%')}
                        ${window.buildKnob(pano.id, 'duration', t.dauer || 'Dauer', 0.5, 15, 0.5, false, null, 's')}

                        ${window.buildKnob(pano.id, 'attack', t.attack || 'Attack', 0.1, 5.0, 0.1, false, null, 's')}
                        ${window.buildKnob(pano.id, 'release', t.release || 'Release', 0.1, 8.0, 0.1, false, null, 's')}
                        ${window.buildKnob(pano.id, 'echo', t.echo || 'Echo', 0, 0.8, 0.05, false, 100, '%')}
                        ${window.buildKnob(pano.id, 'volume', t.lautstaerke || 'Vol', 0.05, 0.5, 0.05, false, 100, '%')}
                    </div>
                </div>
                <div class="synth-layout-right">
                    <div class="dropdown-box">

                        <select id="sel_mode_${pano.id}" aria-label="Modus" onchange="window.activeSynth['${pano.id}'].mode = this.value; if(window._setVoxViewMode) window._setVoxViewMode(this.value === 'chord' ? 'chor' : 'solo', 'anatomy-canvas-${pano.id}', '${pano.id}', { skipAudioSync: true }); if(window.invalidatePanoJodelSequence) window.invalidatePanoJodelSequence('${pano.id}'); if(window.PrismAppBridge) window.PrismAppBridge.onSynthParamChange('${pano.id}');">
                            <option value="chord" ${s.mode === 'chord' ? 'selected' : ''}>${t.mod_gleich || "Akkord"}</option>
                            <option value="lr" ${s.mode === 'lr' ? 'selected' : ''}>${t.mod_lr || "L -> R"}</option>
                            <option value="rl" ${s.mode === 'rl' ? 'selected' : ''}>${t.mod_rl || "R -> L"}</option>
                        </select>
                    </div>
                    <div class="dropdown-box">

                        <select id="sel_scale_${pano.id}" aria-label="Tonleiter" onchange="window.activeSynth['${pano.id}'].scale = this.value; if(window.invalidatePanoJodelSequence) window.invalidatePanoJodelSequence('${pano.id}'); if(window.PrismAppBridge) window.PrismAppBridge.onSynthParamChange('${pano.id}');">
                            <option value="major" ${s.scale === 'major' ? 'selected' : ''}>${t.scale_major || "Dur"}</option>
                            <option value="minor" ${s.scale === 'minor' ? 'selected' : ''}>${t.scale_minor || "Moll"}</option>
                            <option value="lydian" ${s.scale === 'lydian' ? 'selected' : ''}>${t.scale_lydian || "Lydisch"}</option>
                            <option value="dorian" ${s.scale === 'dorian' ? 'selected' : ''}>${t.scale_dorian || "Dorisch"}</option>
                            <option value="pentatonic" ${s.scale === 'pentatonic' ? 'selected' : ''}>${t.scale_pentatonic || "Pentatonik"}</option>
                            <option value="hirajoshi" ${s.scale === 'hirajoshi' ? 'selected' : ''}>${t.scale_hirajoshi || "Hirajōshi"}</option>
                        </select>
                    </div>
                    <div class="dropdown-box">

                        <select id="sel_wave_${pano.id}" aria-label="Wellenform" onchange="window.activeSynth['${pano.id}'].wave = this.value; if(window.PrismAppBridge) window.PrismAppBridge.onSynthParamChange('${pano.id}');">
                            <option value="sine" ${s.wave === 'sine' ? 'selected' : ''}>${t.wave_sine || "Sinus"}</option>
                            <option value="triangle" ${s.wave === 'triangle' ? 'selected' : ''}>${t.wave_triangle || "Dreieck"}</option>
                            <option value="sawtooth" ${s.wave === 'sawtooth' ? 'selected' : ''}>${t.wave_sawtooth || "Sägezahn"}</option>
                            <option value="square" ${s.wave === 'square' ? 'selected' : ''}>${t.wave_square || "Rechteck"}</option>
                            <option value="organ" ${s.wave === 'organ' ? 'selected' : ''}>${t.wave_organ || "Orgel"}</option>
                            <option value="darkpad" ${s.wave === 'darkpad' ? 'selected' : ''}>${t.wave_darkpad || "Dark Pad"}</option>
                            <option value="chime" ${s.wave === 'chime' ? 'selected' : ''}>${t.wave_chime || "Glöckchen"}</option>
                            <option value="detuned_saw" ${s.wave === 'detuned_saw' ? 'selected' : ''}>${t.wave_detuned_saw || "Verstimmte Säge"}</option>
                            <option value="noise" ${s.wave === 'noise' ? 'selected' : ''}>${t.wave_noise || "Rauschen"}</option>
                            <option value="warm_paper" ${s.wave === 'warm_paper' ? 'selected' : ''}>${t.wave_warm_paper || "Warm Paper"}</option>
                        </select>
                    </div>
                </div>
            </div>

            <div class="action-btn-row">
                <button type="button" class="icon-btn" id="btn-jodel-compose-${pano.id}" ${jodelActiveStyle} onclick="window.jodelComposePano('${pano.id}')" title="${escapeUiHtml(t.hint_jodel_gen || 'Schritt 1: Jodel-Stimme aus Kontur berechnen')}">${window.JODEL_ICONS.gen}</button>
                <button type="button" class="icon-btn" id="btn-jodel-play-${pano.id}" onclick="window.playJodelPanoAudio('${pano.id}')" title="${escapeUiHtml(t.hint_jodel_play || 'Schritt 2: Jodel-Stimme abspielen')}">${window.JODEL_ICONS.play}</button>
                <button type="button" class="icon-btn" title="${escapeUiHtml(t.hint_play_current || 'Play')}" onclick="window.playMultiPanorama('${pano.id}', null, false)">▶</button>
                <button type="button" class="icon-btn" title="${escapeUiHtml(t.hint_play_sel || 'Play Selection')}" onclick="window.playMultiPanorama('${pano.id}', null, true)">♫</button>
                <button type="button" class="icon-btn" title="${escapeUiHtml(t.hint_load_sel || 'Load Preset')}" onclick="window.loadSelectedPreset('${pano.id}')">⇪</button>
                <button type="button" class="icon-btn" id="save-btn-${pano.id}" title="${escapeUiHtml(t.hint_save || 'Save')}" onclick="window.savePreset('${pano.id}')">⚑</button>
            </div>

            <div id="vox-pano-panel-${pano.id}" style="display:none; margin-top:8px;"></div>
            <div id="prism-pano-panel-${pano.id}" style="display:none; margin-top:8px;"></div>

            <div class="chimera-voice-bar" style="display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin:6px 0 8px 0; padding:8px; background:#141414; border:1px solid #333; font-size:10px; text-transform:uppercase; color:#ccc;">
                <label style="flex:1; min-width:120px; display:flex; flex-direction:column; gap:6px;">
                    <span style="display:flex; justify-content:space-between; gap:6px;"><span>${t.jodel_voice_label || 'Stimme (M↔F)'}</span><strong id="lbl-voice-${pano.id}" style="color:#00BFFF;">${Math.round(((s.voiceCharacter !== undefined ? s.voiceCharacter : 0.25)) * 100)}%</strong></span>
                    <input type="range" id="range_voice_${pano.id}" class="te-horiz-range" min="0" max="1" step="0.05" value="${s.voiceCharacter !== undefined ? s.voiceCharacter : 0.25}" oninput="if(window.onPanoVoiceSliderChange) window.onPanoVoiceSliderChange('${pano.id}', parseFloat(this.value));">
                </label>
                <label style="flex:1; min-width:120px; display:flex; flex-direction:column; gap:6px;">
                    <span style="display:flex; justify-content:space-between; gap:6px;"><span>${t.jodel_jump_label || 'Jodelsprung'}</span><strong id="lbl-jump-${pano.id}" style="color:#00BFFF;">${Math.round(((s.jumpIntensity !== undefined ? s.jumpIntensity : 0.70)) * 100)}%</strong></span>
                    <input type="range" id="range_jump_${pano.id}" class="te-horiz-range" min="0" max="1" step="0.05" value="${s.jumpIntensity !== undefined ? s.jumpIntensity : 0.70}" oninput="window.activeSynth['${pano.id}'].jumpIntensity = parseFloat(this.value); document.getElementById('lbl-jump-${pano.id}').innerText = Math.round(this.value*100)+'%'; if(window.invalidatePanoJodelSequence) window.invalidatePanoJodelSequence('${pano.id}');">
                </label>
                <button type="button" id="btn-hq-wasm-${pano.id}" onclick="window.renderPanoHqCache('${pano.id}')" title="${escapeUiHtml(uiT('btn_hq_tooltip', 'Optional: Volle Chimera-WASM-Qualität einmalig im Hintergrund rendern & cachen'))}" style="padding:5px 8px; background:#1a1c20; border:1px solid #444; color:#e5e0d8; font-size:9px; font-weight:bold; cursor:pointer; white-space:nowrap;">${escapeUiHtml(uiT('btn_hq_wasm', 'HQ WASM'))}</button>
            </div>

            <div class="presets-section">
                <div class="preset-header" style="font-weight:bold; margin-bottom:5px; font-size:14px;">${escapeUiHtml(uiT('lbl_community_presets', 'Community Presets'))}</div>
                <div id="preset-container-${pano.id}" class="preset-list-container">
                    <div id="preset-list-${pano.id}"></div>
                </div>
            </div>
        </div>
    `;
};

// --- VINYL MODUS ---
window.vinylArray = [];
window.vinylSegments = [];
window.isVinylGenerating = false;
window.vinylRotationInterval = null;
window.vinylRotationAngle = 0;

window.setupVinylFaderObserver = function() {
    if (window.vinylFaderObserver) return;
    const speedBox = document.getElementById('vinyl-speed-box');
    const rangeSpeed = document.getElementById('range_vinyl_speed');
    const mutationBox = document.getElementById('vinyl-mutation-box');
    const rangeMutation = document.getElementById('range_vinyl_mutation');
    if (speedBox && rangeSpeed) {
        window.vinylFaderObserver = new ResizeObserver(entries => {
            for (const entry of entries) {
                const h = entry.contentRect.height;
                const availableHeight = h - 60;
                if (availableHeight > 20) {
                    rangeSpeed.style.width = availableHeight + 'px';
                    if (rangeMutation) {
                        rangeMutation.style.width = availableHeight + 'px';
                    }
                }
            }
        });
        window.vinylFaderObserver.observe(speedBox);
        if (mutationBox) {
            window.vinylFaderObserver.observe(mutationBox);
        }
    }
};

window.VINYL_POINTS_PER_GROOVE = 600;

window.getVinylTotalRotations = function(arrLenOverride) {
    const len = Number.isFinite(arrLenOverride)
        ? arrLenOverride
        : (Array.isArray(window.vinylArray) ? window.vinylArray.length : 0);
    if (!len || len <= 0) return 20;
    return Math.max(4, Math.round(len / (window.VINYL_POINTS_PER_GROOVE || 600)));
};

window.updateVinylDurationBadge = function() {
    const badge = document.getElementById('vinyl-duration-badge');
    if (!badge) return;
    const rotations = window.getVinylTotalRotations();
    const rpm = Math.max(1, parseFloat(document.getElementById('range_vinyl_speed')?.value || 33));
    const totalSec = Math.round((rotations / rpm) * 60);
    const mm = Math.floor(totalSec / 60);
    const ss = String(totalSec % 60).padStart(2, '0');
    badge.innerText = `${rotations} RILLEN · ${mm}:${ss}`;
};

window.syncRpmToggleLabel = function(rpmVal) {
    const btn = document.getElementById('btn-rpm-toggle');
    if (!btn) return;
    const rpm = Math.round(parseFloat(rpmVal) || 33);
    if (rpm === 33) btn.innerText = '[ 33⅓ RPM ]';
    else btn.innerText = `[ ${rpm} RPM ]`;
};

window.toggleVinylRpmPreset = function() {
    const rangeSpeed = document.getElementById('range_vinyl_speed');
    const tt = document.getElementById('tt_val_vinyl_speed');
    const current = parseFloat(rangeSpeed?.value || 33);
    const nextRpm = (Math.round(current) === 45) ? 33 : 45;
    if (rangeSpeed) rangeSpeed.value = String(nextRpm);
    if (tt) tt.innerText = String(nextRpm);
    window.syncRpmToggleLabel(nextRpm);
    if (typeof window.updateVinylDurationBadge === 'function') {
        window.updateVinylDurationBadge();
    }
    if (typeof window.updateVinylSpeed === 'function') {
        window.updateVinylSpeed(nextRpm);
    }
};

window.toggleVinylMode = function() {
    if (window.currentAppTab === 'rec') {
        const backTab = (window._lastNonSynthTab && window._lastNonSynthTab !== 'rec') ? window._lastNonSynthTab : 'gps';
        window.switchAppTab(backTab);
    } else {
        window.switchAppTab('rec');
    }
};

window.generateVinyl = async function() {
    if (window.isVinylGenerating) return;
    window.isVinylGenerating = true;
    window.vinylArray = [];
    window.vinylSegments = [];
    window.vinylProgress = 0;

    let btnGen = document.getElementById('btn-vinyl-generate');
    let originalText = btnGen.innerHTML;
    btnGen.innerHTML = "⧖";

    // Scratching animation
    if (window.vinylSpinOutReq) { cancelAnimationFrame(window.vinylSpinOutReq); window.vinylSpinOutReq = null; }
    window.vinylRotationInterval = setInterval(() => {
        window.vinylRotationAngle += 15;
        let canvas = document.getElementById('vinyl-canvas');
        if (canvas) {
            canvas.style.transform = `rotate(${window.vinylRotationAngle}deg)`;
        }
    }, 50);

    // Randomize panoramas
    let shuffledPanos = [...window.panoramenDaten].sort(() => Math.random() - 0.5);

    for (let i = 0; i < shuffledPanos.length; i++) {
        let pano = shuffledPanos[i];
        if (!pano || !pano.id || (!pano.arrayUrl && !pano.array_url)) continue;

        if (!window.panoDataCache[pano.id]) {
            try {
                const rawArray = pano.arrayUrl || pano.array_url;
                if (typeof rawArray === 'string' && (rawArray.trim().startsWith('{') || rawArray.trim().startsWith('['))) {
                    window.panoDataCache[pano.id] = JSON.parse(rawArray);
                } else if (typeof rawArray === 'object' && rawArray !== null) {
                    window.panoDataCache[pano.id] = rawArray;
                } else if (rawArray) {
                    let res = await fetch(rawArray);
                    window.panoDataCache[pano.id] = await res.json();
                }
            } catch(e) {
                console.error("Error fetching data for", pano.id);
            }
        }

        if (window.panoDataCache[pano.id] && window.panoDataCache[pano.id].kurve_y) {
            // Append data
            // Use concat or loop to avoid RangeError: Maximum call stack size exceeded with spread operator
            const segKurve = window.panoDataCache[pano.id].kurve_y;
            const startIdx = window.vinylArray.length;
            window.vinylArray = window.vinylArray.concat(segKurve);
            const endIdx = window.vinylArray.length;
            window.vinylSegments.push({
                panoId: pano.id,
                titel: pano.titel || pano.title || (`Panorama ${pano.id}`),
                lat: pano.lat,
                lng: pano.lng,
                startIdx,
                endIdx
            });
        }
    }

    clearInterval(window.vinylRotationInterval);
    window.vinylRotationInterval = null;
    let canvas = document.getElementById('vinyl-canvas');
    if (canvas) {
        canvas.style.transform = `rotate(0deg)`;
    }

    btnGen.innerHTML = originalText;
    window.isVinylGenerating = false;
    window.vinylTotalRotations = window.getVinylTotalRotations();
    window.updateVinylDurationBadge();
    window.vinylJodelSequence = null; // Reset Jodel sequence only when generating a brand-new vinyl array
    window._vinylJodelDirty = false;
    const btnVinylJodel = document.getElementById('btn-jodel-compose');
    if (btnVinylJodel) {
        btnVinylJodel.style.background = '';
        btnVinylJodel.style.color = '';
    }
    window.drawVinylCanvas();
    if (window.PrismAppBridge && typeof window.PrismAppBridge.onVinylGenerated === 'function') {
        window.PrismAppBridge.onVinylGenerated();
    }
};

window._panoHqRenderPromises = window._panoHqRenderPromises || {};

window.renderPanoHqCache = async function(panoId, opts) {
    const silent = Boolean(opts && opts.silent);
    const btn = document.getElementById(`btn-hq-wasm-${panoId}`);
    if (!window.ChimeraJodelBridge || typeof window.ChimeraJodelBridge.renderHqToCache !== 'function') {
        if (!silent) alert('Chimera HQ-Renderer ist nicht verfügbar.');
        return;
    }
    if (btn && btn.dataset.rendering === '1') {
        if (silent) {
            return window._panoHqRenderPromises[panoId] || Promise.resolve();
        }
        window.ChimeraJodelBridge.cancelHqRender();
        return;
    }

    let sequence = window.panoJodelSequences ? window.panoJodelSequences[panoId] : null;
    if (!sequence || sequence.engine !== 'chimera') {
        if (typeof window.jodelComposePano === 'function') {
            await window.jodelComposePano(panoId);
            sequence = window.panoJodelSequences ? window.panoJodelSequences[panoId] : null;
        }
    }
    if (!sequence || sequence.engine !== 'chimera') return;

    const activeVoice = (window.activeSynth && window.activeSynth[panoId] && window.activeSynth[panoId].voiceCharacter !== undefined)
        ? window.activeSynth[panoId].voiceCharacter
        : (sequence.body ? sequence.body.female : 0.25);

    if (btn) {
        btn.dataset.rendering = '1';
        btn.innerText = 'HQ 0%';
        btn.style.background = '#2a1a0e';
        btn.style.borderColor = '#FF6600';
        btn.style.color = '#FF6600';
    }

    const renderPromise = (async () => {
        try {
            await window.ChimeraJodelBridge.renderHqToCache(sequence, {
                body: { female: activeVoice, child: 0 }
            }, (progress) => {
                const pct = Math.min(100, Math.round((progress || 0) * 100));
                if (btn) btn.innerText = `HQ ${pct}%`;
                if (typeof window.setTelemetryState === 'function') {
                    window.setTelemetryState(`STATUS: HQ RENDER // ${pct}%`, 'ENGINE: CHIMERA WASM');
                }
            });
            if (btn) {
                btn.dataset.rendering = '0';
                btn.innerText = 'HQ ✓';
                btn.style.background = '#FF6600';
                btn.style.borderColor = '#FF6600';
                btn.style.color = '#111111';
            }
            if (typeof window.setTelemetryState === 'function') {
                window.setTelemetryState('STATUS: READY // HQ WASM CACHED', 'ENGINE: HQ CACHE');
            }
        } catch (e) {
            if (btn) {
                btn.dataset.rendering = '0';
                btn.innerText = 'HQ WASM';
                btn.style.background = '#1a1c20';
                btn.style.borderColor = '#444';
                btn.style.color = '#e5e0d8';
            }
            if (e && String(e.message || e).includes('abgebrochen')) {
                if (typeof window.setTelemetryState === 'function') {
                    window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
                }
                return;
            }
            console.warn('HQ WASM Render Fehler:', e);
            if (!silent) {
                alert('HQ WASM Render fehlgeschlagen: ' + (e && e.message ? e.message : e));
            }
        } finally {
            if (window._panoHqRenderPromises && window._panoHqRenderPromises[panoId] === renderPromise) {
                delete window._panoHqRenderPromises[panoId];
            }
        }
    })();

    window._panoHqRenderPromises[panoId] = renderPromise;
    return renderPromise;
};

window.panoJodelSequences = {};
window._pendingPanoRecompose = window._pendingPanoRecompose || {};

window.jodelComposePano = async function(panoId, opts) {
    const silent = Boolean(opts && opts.silent);
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    let btnJodel = document.getElementById(`btn-jodel-compose-${panoId}`);
    if (!btnJodel) return null;
    if (window.isJodelComposing) {
        if (silent) window._pendingPanoRecompose[panoId] = true;
        return null;
    }

    const daten = window.panoDataCache[panoId];
    const s = window.activeSynth[panoId];
    if (!daten || !s) {
        if (!silent) alert(t.alert_data_not_found || "Daten nicht gefunden.");
        return null;
    }

    if (!window.ChimeraJodelBridge || typeof window.ChimeraJodelBridge.planFromContour !== 'function') {
        if (!silent) alert("Chimera Vocal-Engine ist nicht geladen.");
        return null;
    }

    window.panoJodelSequences = window.panoJodelSequences || {};
    window.isJodelComposing = true;
    window._pendingPanoRecompose[panoId] = false;
    let originalText = btnJodel.innerHTML;
    let originalStyle = btnJodel.getAttribute('style') || '';
    if (!silent) btnJodel.disabled = true;

    let blinkState = false;
    let blinkInterval = silent ? null : setInterval(() => {
        blinkState = !blinkState;
        btnJodel.innerHTML = blinkState ? "⏳" : "•••";
        btnJodel.style.background = blinkState ? "#FF6600" : "#1a1a1a";
        btnJodel.style.color = blinkState ? "#1a1a1a" : "#FF6600";
    }, 300);

    try {
        const voiceVal = document.getElementById(`range_voice_${panoId}`)
            ? parseFloat(document.getElementById(`range_voice_${panoId}`).value)
            : (s.voiceCharacter !== undefined ? s.voiceCharacter : 0.25);
        const jumpVal = document.getElementById(`range_jump_${panoId}`)
            ? parseFloat(document.getElementById(`range_jump_${panoId}`).value)
            : (s.jumpIntensity !== undefined ? s.jumpIntensity : 0.7);
        s.voiceCharacter = voiceVal;
        s.jumpIntensity = jumpVal;

        const plan = await window.ChimeraJodelBridge.planFromContour(daten, s, {
            voiceCharacter: voiceVal,
            jumpIntensity: jumpVal,
            title: (window.currentOpenPano && window.currentOpenPano.titel) || `Panorama ${panoId}`
        });
        window.panoJodelSequences[panoId] = plan;
        if (window._panoJodelDirty) window._panoJodelDirty[panoId] = false;

        btnJodel.style.background = "#FF6600";
        btnJodel.style.color = "#1a1a1a";
        if (!silent) btnJodel.innerHTML = window.JODEL_ICONS.gen;
        btnJodel.disabled = false;

        if (typeof window.renderPanoHqCache === 'function') {
            void window.renderPanoHqCache(panoId, { silent: true });
        }
        return plan;
    } catch (e) {
        console.error("Fehler bei Chimera-Jodel-Generierung:", e);
        if (!silent) alert((t.alert_ai_error || "Fehler bei der Chimera-Jodel-Generierung: ") + e.message);

        if (!silent) {
            btnJodel.innerHTML = originalText;
            btnJodel.setAttribute('style', originalStyle);
            btnJodel.disabled = false;
        }
        return null;
    } finally {
        if (blinkInterval) clearInterval(blinkInterval);
        window.isJodelComposing = false;
        if (window._pendingPanoRecompose[panoId]) {
            window._pendingPanoRecompose[panoId] = false;
            setTimeout(() => void window.jodelComposePano(panoId, { silent: true }), 0);
        }
    }
};

window._vinylJodelDirty = false;
window._vinylJodelRecomposeTimer = null;
window._pendingVinylRecompose = false;

window.scheduleRecomposeVinylJodel = function(delayMs = 200) {
    if (!window.vinylJodelSequence) return;
    window._vinylJodelDirty = true;
    if (window._vinylJodelRecomposeTimer) {
        clearTimeout(window._vinylJodelRecomposeTimer);
    }
    window._vinylJodelRecomposeTimer = setTimeout(async () => {
        window._vinylJodelRecomposeTimer = null;
        if (!window.vinylJodelSequence || typeof window.jodelComposeVinyl !== 'function') return;
        const wasPlaying = Boolean(window.vinylIsPlaying && window.isPlayingJodelVinyl);
        const curProgress = (typeof window.vinylProgress !== 'undefined') ? window.vinylProgress : 0;
        const updatedSeq = await window.jodelComposeVinyl({ silent: true });
        if (wasPlaying && updatedSeq && typeof window._playVinylJodelSequenceAt === 'function') {
            const startOffsetSec = curProgress * (updatedSeq.totalTime || 36);
            void window._playVinylJodelSequenceAt(startOffsetSec);
        }
    }, delayMs);
};

window.invalidateVinylJodelSequence = function() {
    if (window.vinylJodelSequence) {
        window.scheduleRecomposeVinylJodel(200);
    }
};

window.onVinylVoiceSliderChange = function(voiceVal) {
    if (window.ChimeraJodelBridge && typeof window.ChimeraJodelBridge.setVoiceCharacter === 'function') {
        window.ChimeraJodelBridge.setVoiceCharacter(voiceVal);
    }
    if (window.vinylJodelSequence) {
        window.scheduleRecomposeVinylJodel(220);
    }
};

window.jodelComposeVinyl = async function(opts) {
    const silent = Boolean(opts && opts.silent);
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};

    let btnJodel = document.getElementById('btn-jodel-compose');
    if (!btnJodel) return null;
    if (window.isJodelComposing) {
        if (silent) window._pendingVinylRecompose = true;
        return null;
    }

    if (!window.vinylArray || window.vinylArray.length < 16) {
        if (!silent) alert(t.alert_gen_vinyl_array_data || "Bitte generiere zuerst ein Vinyl-Array mit ausreichend Daten (mind. 16 Punkte)!");
        return null;
    }

    if (!window.ChimeraJodelBridge || typeof window.ChimeraJodelBridge.planFromContour !== 'function') {
        if (!silent) alert("Chimera Vocal-Engine ist nicht geladen.");
        return null;
    }

    window.isJodelComposing = true;
    window._pendingVinylRecompose = false;
    if (!silent) window.vinylProgress = 0;
    let originalText = btnJodel.innerHTML;
    let originalStyle = btnJodel.getAttribute('style') || '';
    if (!silent) btnJodel.disabled = true;

    let blinkState = false;
    let blinkInterval = silent ? null : setInterval(() => {
        blinkState = !blinkState;
        btnJodel.innerHTML = blinkState ? "⏳" : "•••";
        btnJodel.style.background = blinkState ? "#FF6600" : "#1a1a1a";
        btnJodel.style.color = blinkState ? "#1a1a1a" : "#FF6600";
    }, 300);

    try {
        const totalRotations = (typeof window.getVinylTotalRotations === 'function')
            ? window.getVinylTotalRotations()
            : ((typeof window.vinylTotalRotations !== 'undefined') ? window.vinylTotalRotations : 20);
        const baseDurationAt33 = (totalRotations / 33) * 60;
        const voiceVal = parseFloat(document.getElementById('range_vinyl_voice')?.value ?? 0.25);
        const jumpVal = parseFloat(document.getElementById('range_vinyl_yodel_jump')?.value ?? 0.70);

        const synthSettings = {
            mode: 'lr',
            scale: document.getElementById('sel_vinyl_scale')?.value || 'pentatonic',
            oktaven: parseInt(document.getElementById('sel_vinyl_octaves')?.value, 10) || 4,
            mutation: parseFloat(document.getElementById('range_vinyl_mutation')?.value || 1.0),
            voiceCharacter: voiceVal,
            jumpIntensity: jumpVal
        };

        let nextSeq = null;
        if (typeof window.ChimeraJodelBridge.planVinylChords === 'function') {
            nextSeq = await window.ChimeraJodelBridge.planVinylChords(window.vinylSegments, window.vinylArray, synthSettings, {
                targetDurationSec: baseDurationAt33,
                voiceCharacter: voiceVal,
                jumpIntensity: jumpVal
            });
        } else {
            nextSeq = await window.ChimeraJodelBridge.planFromContour(window.vinylArray, synthSettings, {
                isVinyl: true,
                targetDurationSec: baseDurationAt33,
                voiceCharacter: voiceVal,
                jumpIntensity: jumpVal,
                title: 'Vinyl'
            });
        }
        window.vinylJodelSequence = nextSeq;
        window._vinylJodelDirty = false;
        if (window.vinylJodelSequence && typeof window.ChimeraJodelBridge.prefetchVinylHq === 'function') {
            void window.ChimeraJodelBridge.prefetchVinylHq(window.vinylJodelSequence, 0, 2, voiceVal, window._getVoxModeForTarget(null) === 'solo');
        }
        return nextSeq;
    } catch (e) {
        console.error("Fehler bei Chimera Vinyl Jodel Generierung:", e);
        if (!silent) alert((t.alert_ai_error || "Fehler bei der Chimera-Jodel-Generierung: ") + e.message);
        return null;
    } finally {
        if (blinkInterval) clearInterval(blinkInterval);
        if (window.vinylJodelSequence) {
            btnJodel.style.background = "#FF6600";
            btnJodel.style.color = "#1a1a1a";
            if (!silent) btnJodel.innerHTML = originalText;
        } else if (!silent) {
            btnJodel.innerHTML = originalText;
            btnJodel.setAttribute('style', originalStyle);
        }
        btnJodel.disabled = false;
        window.isJodelComposing = false;
        if (typeof window.updateVinylDurationBadge === 'function') {
            window.updateVinylDurationBadge();
        }
        if (window._pendingVinylRecompose) {
            window._pendingVinylRecompose = false;
            setTimeout(() => void window.jodelComposeVinyl({ silent: true }), 0);
        }
    }
};

window.drawVinylCanvas = function() {
    let canvas = document.getElementById('vinyl-canvas');
    if (!canvas) return;
    let ctx = canvas.getContext('2d');

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw record base
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2, 0, 2 * Math.PI);
    ctx.fillStyle = '#222';
    ctx.fill();

    // Draw record label
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 6, 0, 2 * Math.PI);
    ctx.fillStyle = '#1e1e1e';
    ctx.fill();
    ctx.strokeStyle = '#444';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Draw center hole
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 4, 0, 2 * Math.PI);
    ctx.fillStyle = '#000';
    ctx.fill();

    if (window.vinylArray && window.vinylArray.length > 0) {
        let cx = canvas.width / 2;
        let cy = canvas.height / 2;
        let maxRadius = (canvas.width / 2) - 10;
        let minRadius = (canvas.width / 6) + 10;

        ctx.beginPath();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 0.5;

        // Spiral drawing logic
        let totalPoints = window.vinylArray && window.vinylArray.length > 0 ? window.vinylArray.length : 1000;
        let rotations = 20; // Number of spirals

        // Find min/max for normalization (safe for large arrays)
        let maxY = -Infinity;
        let minY = Infinity;
        if (window.vinylArray && window.vinylArray.length > 0) {
            for (let i = 0; i < window.vinylArray.length; i++) {
                let val = window.vinylArray[i];
                if (val > maxY) maxY = val;
                if (val < minY) minY = val;
            }
        } else {
            maxY = 1;
            minY = -1;
        }
        let rangeY = maxY - minY || 1;

        for (let i = 0; i < totalPoints; i++) {
            let progress = i / totalPoints;
            let currentRadius = maxRadius - (progress * (maxRadius - minRadius));
            let angle = progress * rotations * 2 * Math.PI;

            // Add slight variation based on data
            let normalizedY = (window.vinylArray[i] - minY) / rangeY;
            let variation = (normalizedY - 0.5) * 4; // +/- 2px variation
            currentRadius += variation;

            let x = cx + currentRadius * Math.cos(angle);
            let y = cy + currentRadius * Math.sin(angle);

            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.stroke();
    }
};

window.vinylIsPlaying = false;
window.isPlayingJodelVinyl = false;
window.vinylDotAnimationReq = null;
window.vinylStartTime = null;
window.vinylProgress = 0;
window.vinylTotalRotations = 20;

window.startVinylDotAnimation = function() {
    let overlayCanvas = document.getElementById('vinyl-overlay-canvas');
    if (!overlayCanvas) return;
    let ctx = overlayCanvas.getContext('2d');

    if (window.vinylDotAnimationReq) {
        cancelAnimationFrame(window.vinylDotAnimationReq);
    }
    ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);


    let totalPoints = window.vinylArray && window.vinylArray.length > 0 ? window.vinylArray.length : 1000;

    // Duration in ms based on dynamic vinyl rotations and current RPM (or Jodel generated sequence time).
    let getDuration = () => {
        let rpm = Math.max(1, parseFloat(document.getElementById('range_vinyl_speed')?.value || 33));
        if (window.isPlayingJodelVinyl && window.vinylJodelSequence) {
            let speedMultiplier = rpm / 33.0;
            return (window.vinylJodelSequence.totalTime / speedMultiplier) * 1000;
        }
        const totalRot = typeof window.getVinylTotalRotations === 'function'
            ? window.getVinylTotalRotations()
            : (window.vinylTotalRotations || 20);
        return (totalRot / rpm) * 60 * 1000;
    };

    // We already have max/min and rotations from drawVinylCanvas logic
    let rotations = window.vinylTotalRotations;
    let maxRadius = (overlayCanvas.width / 2) - 10;
    let minRadius = (overlayCanvas.width / 6) + 10;
    let cx = overlayCanvas.width / 2;
    let cy = overlayCanvas.height / 2;

    let maxY = -Infinity;
    let minY = Infinity;
    if (window.vinylArray && window.vinylArray.length > 0) {
        for (let i = 0; i < window.vinylArray.length; i++) {
            let val = window.vinylArray[i];
            if (val > maxY) maxY = val;
            if (val < minY) minY = val;
        }
    } else {
        maxY = 1;
        minY = -1;
    }
    let rangeY = maxY - minY || 1;

    window.vinylStartTime = performance.now();
    let lastTime = window.vinylStartTime;

    // Reset progress only if we've reached the end
    if (window.vinylProgress >= 1.0) {
        window.vinylProgress = 0;
    }

    function drawDot(time) {
        ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

        let duration = getDuration();
        let delta = time - lastTime;
        lastTime = time;

        if (window.vinylIsPlaying) {
            if (window.vinylAudioState && window.vinylAudioState.isPrism && window.PrismSynthEngine) {
                window.vinylProgress = window.PrismSynthEngine.getProgress().progress;
            } else {
                window.vinylProgress += delta / duration;
            }
        }

        let progress = Math.min(window.vinylProgress, 1.0);

        let actualTotalPoints = window.vinylArray && window.vinylArray.length > 0 ? window.vinylArray.length : 1000;

        if (progress < 1.0 && window.vinylIsPlaying) {
            let index = Math.floor(progress * actualTotalPoints);
            if (index >= actualTotalPoints) index = actualTotalPoints - 1;

            // Needle moves inwards
            let currentRadius = maxRadius - (progress * (maxRadius - minRadius));
            let fixedAngleRad = 0; // Point needle to the right (3 o'clock)

            let normalizedY = 0.5;
            if (window.vinylArray && window.vinylArray.length > 0) {
                normalizedY = (window.vinylArray[index] - minY) / rangeY;
            }
            let variation = (normalizedY - 0.5) * 4;

            // To make the needle exactly on the groove, we add the variation.
            // But wait, the record spins. The groove that is currently at 3 o'clock
            // corresponds to a specific point on the spiral.
            // Since the spiral is drawn with angle = progress * rotations * 2PI
            // and then rotated by vinylRotationAngle...
            // Actually, the simplest way is to just let currentRadius = maxRadius - progress * (maxRadius - minRadius)
            // and add variation.
            currentRadius += variation;

            let x = cx + currentRadius * Math.cos(fixedAngleRad);
            let y = cy + currentRadius * Math.sin(fixedAngleRad);

            ctx.beginPath();
            ctx.arc(x, y, 4, 0, 2 * Math.PI);
            ctx.fillStyle = '#FF6600'; // Orange Needle Point
            ctx.fill();

            window.vinylDotAnimationReq = requestAnimationFrame(drawDot);
        } else {
            if (!window.vinylIsPlaying && progress < 1.0) {
                let index = Math.floor(progress * actualTotalPoints);
                if (index >= actualTotalPoints) index = actualTotalPoints - 1;

                let currentRadius = maxRadius - (progress * (maxRadius - minRadius));
                let normalizedY = 0.5;
                if (window.vinylArray && window.vinylArray.length > 0) {
                    normalizedY = (window.vinylArray[index] - minY) / rangeY;
                }
                let variation = (normalizedY - 0.5) * 4;
                currentRadius += variation;

                let fixedAngleRad = 0; // Point needle to the right
                let x = cx + currentRadius * Math.cos(fixedAngleRad);
                let y = cy + currentRadius * Math.sin(fixedAngleRad);

                ctx.beginPath();
                ctx.arc(x, y, 4, 0, 2 * Math.PI);
                ctx.fillStyle = '#FF6600';
                ctx.fill();

                window.vinylDotAnimationReq = requestAnimationFrame(drawDot);
            } else {
                ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
                if (progress >= 1.0) {
                    window.stopVinylRotation();
                    if (window.vinylIsPlaying) {
                        window.vinylIsPlaying = false;
                        let btnPlay = document.getElementById('btn-vinyl-play');
                        if (btnPlay) { btnPlay.style.background = ''; btnPlay.style.color = ''; }
                        let btnJodelPlay = document.getElementById('btn-jodel-play');
                        if (btnJodelPlay) { btnJodelPlay.style.background = ''; btnJodelPlay.style.color = ''; }
                    }
                }
            }
        }
    }

    window.vinylDotAnimationReq = requestAnimationFrame(drawDot);
};

window.updateVinylSpeed = function(newRPM) {
    if (window.vinylIsPlaying && typeof window.updateVinylAudioSpeed === 'function') {
        window.updateVinylAudioSpeed(parseFloat(newRPM));
    }
};

window.vinylRotationSpeed = 0; // Current actual speed for easing
window.vinylSpinOutReq = null;

window.stopVinylRotation = function() {
    if (window.vinylRotationInterval) {
        clearInterval(window.vinylRotationInterval);
        window.vinylRotationInterval = null;
    }

    // Start spin out animation
    let rpm = parseFloat(document.getElementById('range_vinyl_speed')?.value || 33);
    window.vinylRotationSpeed = rpm; // Start easing out from current RPM

    if (window.vinylSpinOutReq) {
        cancelAnimationFrame(window.vinylSpinOutReq);
    }

    let canvas = document.getElementById('vinyl-canvas');
    let lastTime = performance.now();

    function spinOut(time) {
        if (!canvas) return;

        let delta = time - lastTime;
        lastTime = time;

        window.vinylRotationSpeed *= 0.95; // Friction factor

        if (window.vinylRotationSpeed > 0.1) {
            let speedPerMs = window.vinylRotationSpeed / 60000;
            let degreesDelta = (speedPerMs * 360) * delta;
            window.vinylRotationAngle += degreesDelta;
            canvas.style.transform = `rotate(${window.vinylRotationAngle}deg)`;

            window.vinylSpinOutReq = requestAnimationFrame(spinOut);
        } else {
            window.vinylRotationSpeed = 0;
            window.vinylSpinOutReq = null;
        }
    }
    window.vinylSpinOutReq = requestAnimationFrame(spinOut);

    if (window.vinylDotAnimationReq) {
        cancelAnimationFrame(window.vinylDotAnimationReq);
        window.vinylDotAnimationReq = null;
    }
    let overlayCanvas = document.getElementById('vinyl-overlay-canvas');
    if (overlayCanvas) overlayCanvas.getContext('2d').clearRect(0,0,overlayCanvas.width,overlayCanvas.height);

    let btnPlay = document.getElementById('btn-vinyl-play');
    if (btnPlay) {
        btnPlay.style.background = '';
        btnPlay.style.color = '';
    }
    let btnJodelPlay = document.getElementById('btn-jodel-play');
    if (btnJodelPlay) {
        btnJodelPlay.style.background = '';
        btnJodelPlay.style.color = '';
    }
    window.vinylIsPlaying = false;
    window.isPlayingJodelVinyl = false;
};



window._playVinylJodelSequenceAt = async function(startOffsetSec = 0) {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    if (!window.vinylJodelSequence || window.vinylJodelSequence.engine !== 'chimera') return;
    if (!window.ChimeraJodelBridge || typeof window.ChimeraJodelBridge.playPlan !== 'function') return;

    const btnJodelPlay = document.getElementById('btn-jodel-play');
    if (typeof window.unlockAudioSynchronously === 'function') {
        window.unlockAudioSynchronously(0.7);
    }
    if (typeof window.stopAllAudio === 'function') {
        window.stopAllAudio();
    }
    if (typeof window.ChimeraJodelBridge.unlockAudio === 'function') {
        window.ChimeraJodelBridge.unlockAudio();
    }

    const rpm = Math.max(1, parseFloat(document.getElementById('range_vinyl_speed')?.value || 33));
    const totalRotations = (typeof window.getVinylTotalRotations === 'function')
        ? window.getVinylTotalRotations()
        : ((typeof window.vinylTotalRotations !== 'undefined') ? window.vinylTotalRotations : 20);
    const seqTotalTime = window.vinylJodelSequence.totalTime || ((totalRotations / 33) * 60);
    const voiceVal = parseFloat(document.getElementById('range_vinyl_voice')?.value ?? 0.25);

    window.vinylProgress = Math.max(0, Math.min(1, seqTotalTime > 0 ? (startOffsetSec / seqTotalTime) : 0));
    window.vinylAudioState = {
        isJodel: true,
        totalOriginalTime: seqTotalTime,
        getVinylDuration: (currentRpm) => seqTotalTime / ((currentRpm || 33) / 33.0)
    };

    window.vinylIsPlaying = true;
    window.isPlayingJodelVinyl = true;
    if (btnJodelPlay) {
        btnJodelPlay.style.background = '#FF6600';
        btnJodelPlay.style.color = '#1a1a1a';
    }
    if (typeof window.setTelemetryState === 'function') {
        window.setTelemetryState('STATUS: PLAYING // CHIMERA JODEL', 'ENGINE: CHIMERA JODEL');
    }

    const canvas = document.getElementById('vinyl-canvas');
    if (canvas) {
        let angle = window.vinylRotationAngle || 0;
        if (window.vinylSpinOutReq) { cancelAnimationFrame(window.vinylSpinOutReq); window.vinylSpinOutReq = null; }
        if (window.vinylRotationInterval) clearInterval(window.vinylRotationInterval);
        window.vinylRotationLastTime = performance.now();
        window.vinylRotationInterval = setInterval(() => {
            let currentRpm = parseFloat(document.getElementById('range_vinyl_speed')?.value || 33);
            let now = performance.now();
            let delta = now - window.vinylRotationLastTime;
            window.vinylRotationLastTime = now;
            let degPerMs = (currentRpm * 360) / 60000;
            angle += degPerMs * delta;
            window.vinylRotationAngle = angle;
            canvas.style.transform = `rotate(${angle}deg)`;
        }, 30);
    }

    window.startVinylDotAnimation();
    if (typeof window.startVinylAnatomyView === 'function') {
        void window.startVinylAnatomyView();
    }

    try {
        await window.ChimeraJodelBridge.playPlan(window.vinylJodelSequence, {
            speedMultiplier: rpm / 33.0,
            startOffsetSec,
            body: { female: voiceVal, child: 0 },
            solo: window._getVoxModeForTarget(null) === 'solo'
        }, {
            onComplete: () => {
                if (typeof window.stopVinylRotation === 'function') {
                    window.stopVinylRotation();
                }
                window.vinylIsPlaying = false;
                window.isPlayingJodelVinyl = false;
                if (btnJodelPlay) {
                    btnJodelPlay.style.background = '';
                    btnJodelPlay.style.color = '';
                }
                if (typeof window.setTelemetryState === 'function') {
                    window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
                }
            }
        });
    } catch (e) {
        console.error("Chimera Vinyl Playback Fehler:", e);
        if (typeof window.stopAllAudio === 'function') {
            window.stopAllAudio();
        }
        window.vinylIsPlaying = false;
        window.isPlayingJodelVinyl = false;
        alert((t.alert_audio_error || "Audio-Fehler: ") + e.message);
    }
};

window.playJodelVinyl = async function() {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};

    if (!window.vinylJodelSequence || window.vinylJodelSequence.engine !== 'chimera') {
        window.vinylJodelSequence = null;
        alert(t.alert_gen_ai_seq_first || "Bitte klicke zuerst auf das Berg-Symbol (Jodel generieren), um die Jodel-Sequenz für diese Vinyl-Platte zu berechnen!");
        return;
    }

    if (!window.ChimeraJodelBridge || typeof window.ChimeraJodelBridge.playPlan !== 'function') {
        alert("Chimera Vocal-Engine ist nicht geladen.");
        return;
    }

    let btnJodelPlay = document.getElementById('btn-jodel-play');

    if (window.vinylIsPlaying) {
        window.stopVinylRotation();
        if (typeof window.stopAllAudio === 'function') {
            window.stopAllAudio();
        }
        window.vinylIsPlaying = false;
        window.isPlayingJodelVinyl = false;
        if (btnJodelPlay) {
            btnJodelPlay.style.background = '';
            btnJodelPlay.style.color = '';
        }
        return;
    }

    if (window._vinylJodelDirty) {
        if (window._vinylJodelRecomposeTimer) {
            clearTimeout(window._vinylJodelRecomposeTimer);
            window._vinylJodelRecomposeTimer = null;
        }
        await window.jodelComposeVinyl({ silent: true });
    }

    await window._playVinylJodelSequenceAt(0);
};

window.playVinyl = function() {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    const selectedWave = document.getElementById('sel_vinyl_wave')?.value || '';
    const usePrism = selectedWave.startsWith('prism_') ||
        (window.PrismAppBridge && typeof window.PrismAppBridge.isVinylOpen === 'function' && window.PrismAppBridge.isVinylOpen());

    if (!window.vinylArray || window.vinylArray.length === 0) {
        const canAutoGenPrism = usePrism && Array.isArray(window.panoramenDaten) && window.panoramenDaten.length > 0;
        if (!canAutoGenPrism) {
            alert(t.alert_gen_vinyl_array_first || "Bitte generiere zuerst das Vinyl-Array!");
            return;
        }
    }

    let btnPlay = document.getElementById('btn-vinyl-play');

    if (window.vinylIsPlaying) {
        window.stopVinylRotation();
        if (typeof window.stopAllAudio === 'function') {
            window.stopAllAudio();
        }
        window.vinylIsPlaying = false;
        if (btnPlay) {
            btnPlay.style.background = '';
            btnPlay.style.color = '';
        }
        return;
    }

    if (usePrism && window.PrismAppBridge && typeof window.PrismAppBridge.playVinylPrism === 'function') {
        void window.playVinylAudio(window.vinylArray);
        return;
    }

    if (typeof window.playVinylAudio === 'function') {
        window.playVinylAudio(window.vinylArray);
    }

    window.vinylIsPlaying = true;
    window.isPlayingJodelVinyl = false;
    if (btnPlay) {
        btnPlay.style.background = '#FF6600';
        btnPlay.style.color = '#1a1a1a';
    }

    let canvas = document.getElementById('vinyl-canvas');
    if (canvas) {
        let angle = window.vinylRotationAngle || 0;
        if (window.vinylSpinOutReq) { cancelAnimationFrame(window.vinylSpinOutReq); window.vinylSpinOutReq = null; }
        if (window.vinylRotationInterval) clearInterval(window.vinylRotationInterval);
        window.vinylRotationLastTime = performance.now();
        window.vinylRotationInterval = setInterval(() => {
            let rpm = parseFloat(document.getElementById('range_vinyl_speed')?.value || 33);
            let now = performance.now();
            let delta = now - window.vinylRotationLastTime;
            window.vinylRotationLastTime = now;

            // Degrees per ms: (RPM * 360) / 60000
            let degPerMs = (rpm * 360) / 60000;
            angle += degPerMs * delta;
            window.vinylRotationAngle = angle;
            canvas.style.transform = `rotate(${angle}deg)`;
        }, 30);
    }

    window.startVinylDotAnimation();
};


// ============================================================================
// QUICK TONE MATRIX, HOME CAROUSEL & PROFILES RACK
// ============================================================================

window.quickFilterState = {
    elevationMin: 0,
    scale: 'all',
    carouselTag: 'all',
    profileTag: 'all',
    profileSearch: '',
    profileSort: 'id'
};
window.selectedProfilePanoId = null;
window._heroAuditioningId = null;
window._originalPanoScales = null;
window._originalVinylScale = null;

window.resetHeroAuditionUi = function() {
    if (!window._heroAuditioningId) return;
    window._heroAuditioningId = null;
    const btnAudition = document.getElementById('btn-hero-audition');
    if (btnAudition) {
        btnAudition.innerHTML = `<span class="material-symbols-outlined text-[16px]">play_arrow</span><span>${escapeUiHtml(uiT('btn_audition', 'AUDITION'))}</span>`;
    }
};
window.onAudioPlaybackComplete = window.resetHeroAuditionUi;
window.onAudioPlaybackReset = window.resetHeroAuditionUi;

window.extractKurveFromCache = function(cached) {
    if (!cached) return null;
    if (Array.isArray(cached.kurve_y) && cached.kurve_y.length > 0) {
        return cached.kurve_y;
    }
    if (cached.kurve_y_array) {
        try {
            const parsed = typeof cached.kurve_y_array === 'string'
                ? JSON.parse(cached.kurve_y_array)
                : cached.kurve_y_array;
            if (Array.isArray(parsed) && parsed.length > 0) {
                return parsed.map(pt => (typeof pt === 'number'
                    ? pt
                    : ((pt && pt.y !== undefined && Number.isFinite(Number(pt.y))) ? Number(pt.y) : Number((pt && pt.rawY) || 0))));
            }
        } catch (_) {}
    }
    return null;
};

window.parsePanoCoords = function(pano) {
    if (!pano) return [46.8182, 8.2275];
    if (pano.lat !== undefined && pano.lng !== undefined && !isNaN(parseFloat(pano.lat)) && !isNaN(parseFloat(pano.lng))) {
        return [parseFloat(pano.lat), parseFloat(pano.lng)];
    }
    if (pano.position && typeof pano.position === 'string') {
        const parts = pano.position.split(',').map(c => parseFloat(c.trim()));
        if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
            return [parts[0], parts[1]];
        }
    }
    return [46.8182, 8.2275];
};

window.getPanoElevationMetric = function(pano) {
    if (!pano) return 0;
    const explicit = parseFloat(pano.elevation ?? pano.hoehe ?? pano.altitude);
    if (Number.isFinite(explicit)) return explicit;

    const cached = window.panoDataCache && window.panoDataCache[pano.id];
    const kurve = window.extractKurveFromCache(cached);
    if (kurve && kurve.length > 0) {
        let minY = Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < kurve.length; i++) {
            if (kurve[i] < minY) minY = kurve[i];
            if (kurve[i] > maxY) maxY = kurve[i];
        }
        const refH = (cached && cached.bild_hoehe) || (cached && cached.is_relief ? 400 : Math.max(maxY, 1200));
        const prominenceRatio = Math.max(0, Math.min(1, (maxY - minY) / refH));
        return Math.round(prominenceRatio * 4500);
    }

    const peaks = parseInt(pano.peaks, 10) || 4;
    const [lat] = window.parsePanoCoords(pano);
    return Math.round(Math.min(4500, peaks * 320 + Math.abs(lat - 45) * 380));
};

window.getPanoTags = function(pano) {
    if (!pano) return [];
    const tags = [];
    if (pano.kategorie) tags.push(String(pano.kategorie).trim().toUpperCase());
    if (pano.region) tags.push(String(pano.region).trim().toUpperCase());
    if (pano.kamera) tags.push(String(pano.kamera).trim().toUpperCase());
    if (pano.scale) tags.push(String(pano.scale).trim().toUpperCase());
    if (pano.mode) tags.push(String(pano.mode).trim().toUpperCase());
    return Array.from(new Set(tags.filter(Boolean)));
};

window.buildHorizonSvgPath = function(kurve, width = 220, height = 56) {
    if (!Array.isArray(kurve) || kurve.length < 2) {
        return `M0,${height - 8} L${width},${height - 8}`;
    }
    const samples = Math.min(72, kurve.length);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < kurve.length; i++) {
        if (kurve[i] < minY) minY = kurve[i];
        if (kurve[i] > maxY) maxY = kurve[i];
    }
    const span = (maxY - minY) || 1;
    const pad = 6;
    const usableH = Math.max(8, height - pad * 2);

    let d = '';
    for (let i = 0; i < samples; i++) {
        const idx = Math.min(kurve.length - 1, Math.round((i / (samples - 1)) * (kurve.length - 1)));
        const x = ((i / (samples - 1)) * width).toFixed(1);
        const norm = (kurve[idx] - minY) / span; // smaller Y in photo = higher peak
        const y = (pad + norm * usableH).toFixed(1);
        d += (i === 0 ? `M${x},${y}` : ` L${x},${y}`);
    }
    return d;
};

window.refreshMapMarkersFromFilter = function() {
    if (!window.markerClusterGroup || !Array.isArray(window.panoramenDaten)) return;
    window.markerClusterGroup.clearLayers();
    const minElev = window.quickFilterState.elevationMin || 0;

    window.panoramenDaten.forEach(pano => {
        if (!pano || !pano.id) return;
        if (minElev > 0 && window.getPanoElevationMetric(pano) < minElev) return;
        const coords = window.parsePanoCoords(pano);
        const marker = L.marker(coords);
        marker.panoId = pano.id;
        marker.on('click', function() {
            window.openPanoModal(pano);
        });
        window.markerClusterGroup.addLayer(marker);
    });

    if (window.reliefState === 1 || window.reliefState === 2) {
        setTimeout(() => {
            if (window.reliefState === 1 || window.reliefState === 2) {
                document.querySelectorAll('.leaflet-marker-icon:not(.relief-marker-start):not(.relief-marker-end)')
                    .forEach(m => { m.style.pointerEvents = 'none'; });
            }
        }, 0);
    }
};

window.applyQuickScale = function(scaleName) {
    window.quickFilterState.scale = scaleName || 'all';
    const container = document.getElementById('quick-scale-buttons');
    if (container) {
        container.querySelectorAll('[data-scale]').forEach(btn => {
            const match = btn.getAttribute('data-scale') === window.quickFilterState.scale;
            if (match) {
                btn.classList.add('is-active', 'bg-secondary', 'text-cavity-black');
                btn.classList.remove('bg-surface-rack', 'text-text-chalk');
            } else {
                btn.classList.remove('is-active', 'bg-secondary', 'text-cavity-black');
                btn.classList.add('bg-surface-rack', 'text-text-chalk');
            }
        });
    }

    const vinylScale = document.getElementById('sel_vinyl_scale');

    if (scaleName && scaleName !== 'all') {
        if (window.activeSynth) {
            if (!window._originalPanoScales) {
                window._originalPanoScales = {};
                Object.keys(window.activeSynth).forEach(id => {
                    if (window.activeSynth[id] && window.activeSynth[id].scale) {
                        window._originalPanoScales[id] = window.activeSynth[id].scale;
                    }
                });
            }
            Object.keys(window.activeSynth).forEach(id => {
                if (window.activeSynth[id]) {
                    if (window._originalPanoScales[id] === undefined) {
                        window._originalPanoScales[id] = window.activeSynth[id].scale;
                    }
                    if (window.activeSynth[id].scale !== scaleName) {
                        window.activeSynth[id].scale = scaleName;
                        if (typeof window.invalidatePanoJodelSequence === 'function') {
                            window.invalidatePanoJodelSequence(id);
                        }
                    }
                }
            });
        }
        if (window.currentOpenPano) {
            const openSel = document.getElementById(`sel_scale_${window.currentOpenPano.id}`);
            if (openSel) openSel.value = scaleName;
        }
        if (vinylScale) {
            if (window._originalVinylScale === null) {
                window._originalVinylScale = vinylScale.value;
            }
            if (vinylScale.value !== scaleName) {
                vinylScale.value = scaleName;
                if (typeof window.invalidateVinylJodelSequence === 'function') {
                    window.invalidateVinylJodelSequence();
                }
            }
        }
        if (typeof window.setTelemetryState === 'function') {
            window.setTelemetryState(`STATUS: SCALE // ${scaleName.toUpperCase()}`);
        }
    } else if (scaleName === 'all') {
        if (window._originalPanoScales && window.activeSynth) {
            Object.keys(window._originalPanoScales).forEach(id => {
                if (window.activeSynth[id] && window.activeSynth[id].scale !== window._originalPanoScales[id]) {
                    window.activeSynth[id].scale = window._originalPanoScales[id];
                    if (typeof window.invalidatePanoJodelSequence === 'function') {
                        window.invalidatePanoJodelSequence(id);
                    }
                }
            });
            if (window.currentOpenPano && window.activeSynth[window.currentOpenPano.id]) {
                const openSel = document.getElementById(`sel_scale_${window.currentOpenPano.id}`);
                if (openSel) openSel.value = window.activeSynth[window.currentOpenPano.id].scale;
            }
            window._originalPanoScales = null;
        }
        if (window._originalVinylScale !== null && vinylScale) {
            if (vinylScale.value !== window._originalVinylScale) {
                vinylScale.value = window._originalVinylScale;
                if (typeof window.invalidateVinylJodelSequence === 'function') {
                    window.invalidateVinylJodelSequence();
                }
            }
            window._originalVinylScale = null;
        }
        if (typeof window.setTelemetryState === 'function') {
            window.setTelemetryState('STATUS: READY // CHIMERA JODEL');
        }
    }

    if (typeof window.renderProfilesRack === 'function') {
        window.renderProfilesRack();
    }
};

window.renderHomeCarousel = function() {
    const filtersEl = document.getElementById('home-carousel-filters');
    const stripEl = document.getElementById('home-horizon-carousel');
    if (!stripEl) return;

    const allPanos = Array.isArray(window.panoramenDaten) ? window.panoramenDaten.filter(p => p && p.id) : [];
    const tagSet = new Set();
    allPanos.forEach(p => window.getPanoTags(p).forEach(tag => tagSet.add(tag)));
    const tags = ['all', ...Array.from(tagSet).slice(0, 12)];

    if (filtersEl) {
        filtersEl.innerHTML = tags.map(tag => {
            const isActive = window.quickFilterState.carouselTag === tag;
            const cls = isActive
                ? 'bg-primary-container text-cavity-black'
                : 'bg-cavity-black text-text-chalk border border-border-hardware hover:border-primary-container';
            const label = tag === 'all' ? uiT('lbl_all', 'ALLE') : escapeUiHtml(tag);
            return `<button type="button" data-filter-tag="${escapeUiHtml(tag)}" class="px-2.5 py-1 ${cls} font-label-micro font-bold uppercase shadow-[1px_1px_0_#000] cursor-pointer shrink-0">${label}</button>`;
        }).join('');

        filtersEl.querySelectorAll('button[data-filter-tag]').forEach(btn => {
            btn.addEventListener('click', () => {
                window.quickFilterState.carouselTag = btn.getAttribute('data-filter-tag') || 'all';
                window.renderHomeCarousel();
            });
        });
    }

    const minElev = window.quickFilterState.elevationMin || 0;
    const filtered = allPanos.filter(p => {
        if (minElev > 0 && window.getPanoElevationMetric(p) < minElev) return false;
        if (window.quickFilterState.carouselTag !== 'all') {
            return window.getPanoTags(p).includes(window.quickFilterState.carouselTag);
        }
        return true;
    });

    if (filtered.length === 0) {
        stripEl.innerHTML = `<div class="w-full bg-cavity-black border border-border-hardware p-4 flex items-center justify-center text-label-micro text-text-dim uppercase">${escapeUiHtml(uiT('lbl_none_panoramas', 'KEINE PANORAMEN FÜR AKTIVEN FILTER'))}</div>`;
        return;
    }

    stripEl.innerHTML = filtered.map(pano => {
        const cached = window.panoDataCache && window.panoDataCache[pano.id];
        const kurve = window.extractKurveFromCache(cached);
        const svgPath = window.buildHorizonSvgPath(kurve, 220, 44);
        const safeTitle = escapeUiHtml(pano.titel || `Panorama ${pano.id}`);
        const safeMeta = escapeUiHtml(`${pano.datum || '--'} // ${pano.kamera || (pano.scale || 'OPTICAL').toUpperCase()}`);
        const thumbHtml = pano.bildUrl
            ? `<img src="${escapeUiHtml(pano.bildUrl)}" alt="${safeTitle}" loading="lazy" class="w-full h-24 object-cover border-b border-border-hardware opacity-90 group-hover:opacity-100" onerror="this.style.display='none'" />`
            : `<div class="w-full h-24 bg-surface-rack border-b border-border-hardware flex items-center justify-center text-[10px] text-text-dim uppercase">${escapeUiHtml(uiT('lbl_no_image', 'NO IMAGE'))}</div>`;

        return `
        <article data-pano-id="${escapeUiHtml(String(pano.id))}" tabindex="0" role="button" aria-label="${safeTitle}" class="min-w-[235px] max-w-[250px] shrink-0 bg-cavity-black border border-border-hardware hover:border-primary-container focus:border-primary-container focus:outline-none flex flex-col cursor-pointer group shadow-[2px_2px_0_#0e0e0e]">
            ${thumbHtml}
            <div class="px-2.5 pt-2 pb-1 bg-surface-container-lowest border-b border-border-hardware">
                <svg viewBox="0 0 220 44" preserveAspectRatio="none" class="w-full h-9">
                    <path d="M0,38 L220,38" stroke="#2a2a2a" stroke-width="1" fill="none"></path>
                    <path d="${svgPath}" stroke="#ff6600" stroke-width="1.8" fill="none"></path>
                </svg>
            </div>
            <div class="p-2.5 flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                    <div class="text-[11px] font-bold text-text-chalk uppercase truncate">${safeTitle}</div>
                    <div class="text-[9px] text-text-dim uppercase truncate">${safeMeta}</div>
                </div>
                <button type="button" data-quick-play="${escapeUiHtml(String(pano.id))}" title="Play" aria-label="Play ${safeTitle}" class="min-w-[44px] min-h-[44px] w-11 h-11 shrink-0 bg-primary-container text-cavity-black font-bold text-sm flex items-center justify-center border border-cavity-black shadow-[1px_1px_0_#000] hover:bg-tertiary cursor-pointer">▶</button>
            </div>
        </article>`;
    }).join('');

    stripEl.querySelectorAll('article[data-pano-id]').forEach(card => {
        const openCard = () => {
            const id = card.getAttribute('data-pano-id');
            const pano = allPanos.find(p => String(p.id) === String(id));
            if (pano) window.openPanoModal(pano);
        };
        card.addEventListener('click', openCard);
        card.addEventListener('keydown', ev => {
            if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                openCard();
            }
        });
    });

    stripEl.querySelectorAll('button[data-quick-play]').forEach(btn => {
        btn.addEventListener('click', ev => {
            ev.stopPropagation();
            const id = btn.getAttribute('data-quick-play');
            window.playMultiPanorama(id, null, false);
        });
    });
};

window.updateProfilesHero = function(pano) {
    const titleEl = document.getElementById('hero-title');
    const metaEl = document.getElementById('hero-meta');
    const svgEl = document.getElementById('hero-waveform-svg');
    const metricsEl = document.getElementById('hero-metrics');
    const btnAudition = document.getElementById('btn-hero-audition');
    const btnLoadSynth = document.getElementById('btn-hero-load-synth');
    if (!titleEl || !pano) return;

    window.selectedProfilePanoId = pano.id;
    const [lat, lng] = window.parsePanoCoords(pano);
    const s = (window.activeSynth && window.activeSynth[pano.id]) || {};
    const cached = window.panoDataCache && window.panoDataCache[pano.id];
    const kurve = window.extractKurveFromCache(cached) || window.extractKurveFromCache(pano);

    titleEl.innerText = pano.titel || `Panorama ${pano.id}`;
    if (metaEl) {
        metaEl.innerText = `${pano.datum || '--'} // ${pano.kamera || (pano.is_relief ? uiT('lbl_relief', 'RELIEF') : uiT('lbl_optisch', 'OPTISCH')).toUpperCase()} // ${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
    }
    if (svgEl) {
        const d = window.buildHorizonSvgPath(kurve, 320, 80);
        svgEl.innerHTML = `<path d="M0,70 L320,70" fill="none" stroke="#353535" stroke-width="1"></path><path d="${d}" fill="none" stroke="#ff6600" stroke-width="2"></path>`;
    }
    if (metricsEl) {
        const pointsStr = kurve ? `${kurve.length} PX` : '-- PX';
        const pMetric = (s.peaks !== undefined && s.peaks !== null && !Number.isNaN(parseInt(s.peaks, 10))) ? parseInt(s.peaks, 10) : 4;
        const vMetric = (s.valleys !== undefined && s.valleys !== null && !Number.isNaN(parseInt(s.valleys, 10))) ? parseInt(s.valleys, 10) : 2;
        const pvStr = `${pMetric}P / ${vMetric}V`;
        const coordStr = `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`;
        const engineStr = `${String(s.wave || 'darkpad').toUpperCase()} / ${String(s.scale || 'lydian').toUpperCase()}`;
        metricsEl.innerHTML = `
            <div class="bg-surface-hardware p-1.5 flex flex-col">
                <span class="font-label-micro text-surface-container-highest uppercase">${escapeUiHtml(uiT('lbl_analyzed', 'HORIZONT'))}</span>
                <span class="font-bold text-xs uppercase">${pointsStr}</span>
            </div>
            <div class="bg-surface-hardware p-1.5 flex flex-col">
                <span class="font-label-micro text-surface-container-highest uppercase">${escapeUiHtml(uiT('lbl_peaks_valleys', 'PEAKS / TÄLER'))}</span>
                <span class="font-bold text-xs uppercase">${pvStr}</span>
            </div>
            <div class="bg-surface-hardware p-1.5 flex flex-col">
                <span class="font-label-micro text-surface-container-highest uppercase">${escapeUiHtml(uiT('lbl_coords', 'KOORDINATEN'))}</span>
                <span class="font-bold text-xs uppercase">${coordStr}</span>
            </div>
            <div class="bg-surface-hardware p-1.5 flex flex-col">
                <span class="font-label-micro text-surface-container-highest uppercase">${escapeUiHtml(uiT('lbl_synth_scale', 'SYNTH // SCALE'))}</span>
                <span class="font-bold text-xs uppercase text-on-primary-fixed-variant truncate">${escapeUiHtml(engineStr)}</span>
            </div>`;
    }

    if (btnAudition) {
        const isAuditioningThis = String(window._heroAuditioningId) === String(pano.id);
        btnAudition.innerHTML = isAuditioningThis
            ? `<span class="material-symbols-outlined text-[16px]">stop</span><span>${escapeUiHtml(uiT('btn_stop_audio', 'STOPP'))}</span>`
            : `<span class="material-symbols-outlined text-[16px]">play_arrow</span><span>${escapeUiHtml(uiT('btn_audition', 'AUDITION'))}</span>`;
        btnAudition.onclick = () => {
            if (String(window._heroAuditioningId) === String(pano.id)) {
                window._heroAuditioningId = null;
                if (typeof window.stopAllAudio === 'function') window.stopAllAudio();
                window.updateProfilesHero(pano);
            } else {
                window.playMultiPanorama(pano.id, null, false);
                window._heroAuditioningId = pano.id;
                window.updateProfilesHero(pano);
            }
        };
    }

    if (btnLoadSynth) {
        btnLoadSynth.onclick = () => {
            window.openPanoModal(pano);
        };
    }
};

window.renderProfilesRack = function() {
    const filterBar = document.getElementById('profiles-filter-bar');
    const listEl = document.getElementById('profiles-list');
    const badgeEl = document.getElementById('profiles-count-badge');
    if (!listEl) return;

    const allPanos = Array.isArray(window.panoramenDaten) ? window.panoramenDaten.filter(p => p && p.id) : [];
    const tagSet = new Set();
    allPanos.forEach(p => window.getPanoTags(p).forEach(tag => tagSet.add(tag)));
    const tags = ['all', ...Array.from(tagSet).slice(0, 12)];

    if (filterBar) {
        filterBar.innerHTML = tags.map(tag => {
            const isActive = window.quickFilterState.profileTag === tag;
            const cls = isActive
                ? 'bg-primary-container text-cavity-black'
                : 'bg-cavity-black text-text-chalk border border-border-hardware hover:border-primary-container';
            const label = tag === 'all' ? uiT('lbl_all', 'ALLE') : escapeUiHtml(tag);
            return `<button type="button" data-filter-tag="${escapeUiHtml(tag)}" class="px-3 py-1.5 ${cls} font-label-micro font-bold uppercase shadow-[2px_2px_0_#000] cursor-pointer shrink-0">${label}</button>`;
        }).join('');

        filterBar.querySelectorAll('button[data-filter-tag]').forEach(btn => {
            btn.addEventListener('click', () => {
                window.quickFilterState.profileTag = btn.getAttribute('data-filter-tag') || 'all';
                window.renderProfilesRack();
            });
        });
    }

    const q = (window.quickFilterState.profileSearch || '').trim().toLowerCase();
    const minElev = window.quickFilterState.elevationMin || 0;
    const sortBy = window.quickFilterState.profileSort || 'id';

    let filtered = allPanos.filter(p => {
        if (minElev > 0 && window.getPanoElevationMetric(p) < minElev) return false;
        if (window.quickFilterState.profileTag !== 'all') {
            if (!window.getPanoTags(p).includes(window.quickFilterState.profileTag)) return false;
        }
        if (q) {
            const hay = `${p.id} ${p.titel || ''} ${p.kamera || ''} ${p.comment || ''} ${p.position || ''} ${p.scale || ''} ${p.wave || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    filtered.sort((a, b) => {
        if (sortBy === 'titel') return String(a.titel || '').localeCompare(String(b.titel || ''));
        if (sortBy === 'datum') return String(b.datum || '').localeCompare(String(a.datum || ''));
        if (sortBy === 'elevation') return window.getPanoElevationMetric(b) - window.getPanoElevationMetric(a);
        return (parseInt(a.id, 10) || 0) - (parseInt(b.id, 10) || 0);
    });

    if (badgeEl) {
        const fStr = String(filtered.length).padStart(2, '0');
        badgeEl.innerText = uiT('lbl_profiles_count', `${fStr} PROFILES`, { n: fStr });
    }

    if (filtered.length === 0) {
        listEl.innerHTML = `<div class="col-span-full bg-surface-rack border border-border-hardware p-6 text-center text-label-micro text-text-dim uppercase">${escapeUiHtml(uiT('lbl_profiles_none', 'KEINE KLANGPROFILE GEFUNDEN'))}</div>`;
        return;
    }

    const heroTarget = filtered.find(p => String(p.id) === String(window.selectedProfilePanoId)) || filtered[0];
    window.updateProfilesHero(heroTarget);

    listEl.innerHTML = filtered.map(pano => {
        const isSelected = String(pano.id) === String(window.selectedProfilePanoId);
        const cached = window.panoDataCache && window.panoDataCache[pano.id];
        const kurve = window.extractKurveFromCache(cached);
        const svgPath = window.buildHorizonSvgPath(kurve, 260, 48);
        const s = (window.activeSynth && window.activeSynth[pano.id]) || {};
        const [lat, lng] = window.parsePanoCoords(pano);
        const borderCls = isSelected ? 'border-primary-container' : 'border-border-hardware hover:border-primary-container';
        const safeTitle = escapeUiHtml(pano.titel || `Panorama ${pano.id}`);

        return `
        <article data-profile-id="${escapeUiHtml(String(pano.id))}" tabindex="0" role="button" aria-label="${safeTitle}" class="bg-surface-rack border ${borderCls} focus:border-primary-container focus:outline-none p-3 flex flex-col gap-2.5 shadow-[3px_3px_0_#0e0e0e] cursor-pointer">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="font-label-micro text-primary-container uppercase">#${escapeUiHtml(String(pano.id))} // ${escapeUiHtml(String(s.scale || 'lydian').toUpperCase())}</div>
                    <h3 class="font-headline-sm text-text-chalk uppercase truncate">${safeTitle}</h3>
                    <div class="text-[10px] text-text-dim uppercase truncate">${escapeUiHtml(pano.datum || '--')} · ${lat.toFixed(2)}°, ${lng.toFixed(2)}°</div>
                </div>
                ${pano.bildUrl ? `<img src="${escapeUiHtml(pano.bildUrl)}" alt="${safeTitle}" loading="lazy" class="w-16 h-12 object-cover border border-border-hardware shrink-0" onerror="this.style.display='none'" />` : ''}
            </div>
            <div class="bg-cavity-black border border-border-hardware px-2 py-1.5">
                <svg viewBox="0 0 260 48" preserveAspectRatio="none" class="w-full h-10">
                    <path d="M0,42 L260,42" stroke="#2a2a2a" stroke-width="1" fill="none"></path>
                    <path d="${svgPath}" stroke="#ff6600" stroke-width="1.8" fill="none"></path>
                </svg>
            </div>
            <div class="flex items-center justify-between gap-2 pt-0.5">
                <span class="text-[9px] text-secondary uppercase">${escapeUiHtml(String(s.wave || 'darkpad').toUpperCase())} · ${(s.peaks !== undefined && s.peaks !== null && !Number.isNaN(parseInt(s.peaks, 10))) ? parseInt(s.peaks, 10) : 4}P/${(s.valleys !== undefined && s.valleys !== null && !Number.isNaN(parseInt(s.valleys, 10))) ? parseInt(s.valleys, 10) : 2}V</span>
                <div class="flex items-center gap-1.5">
                    <button type="button" data-profile-play="${escapeUiHtml(String(pano.id))}" aria-label="Play ${safeTitle}" class="min-h-[40px] px-3 py-2 bg-cavity-black border border-border-hardware text-primary-container hover:bg-primary-container hover:text-cavity-black font-label-micro font-bold uppercase cursor-pointer">${escapeUiHtml(uiT('btn_play', '▶ PLAY'))}</button>
                    <button type="button" data-profile-load="${escapeUiHtml(String(pano.id))}" aria-label="Load ${safeTitle} in Synth" class="min-h-[40px] px-3 py-2 bg-primary-container text-cavity-black border border-cavity-black font-label-micro font-bold uppercase cursor-pointer">${escapeUiHtml(uiT('btn_synth', 'SYNTH'))}</button>
                </div>
            </div>
        </article>`;
    }).join('');

    listEl.querySelectorAll('article[data-profile-id]').forEach(card => {
        const selectCard = () => {
            const id = card.getAttribute('data-profile-id');
            const pano = filtered.find(p => String(p.id) === String(id));
            if (pano) {
                window.updateProfilesHero(pano);
                listEl.querySelectorAll('article[data-profile-id]').forEach(c => {
                    const m = c.getAttribute('data-profile-id') === id;
                    c.classList.toggle('border-primary-container', m);
                    c.classList.toggle('border-border-hardware', !m);
                });
            }
        };
        card.addEventListener('click', selectCard);
        card.addEventListener('keydown', ev => {
            if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                selectCard();
            }
        });
    });

    listEl.querySelectorAll('button[data-profile-play]').forEach(btn => {
        btn.addEventListener('click', ev => {
            ev.stopPropagation();
            const id = btn.getAttribute('data-profile-play');
            const pano = filtered.find(p => String(p.id) === String(id));
            if (pano) window.updateProfilesHero(pano);
            window.playMultiPanorama(id, null, false);
        });
    });

    listEl.querySelectorAll('button[data-profile-load]').forEach(btn => {
        btn.addEventListener('click', ev => {
            ev.stopPropagation();
            const id = btn.getAttribute('data-profile-load');
            const pano = filtered.find(p => String(p.id) === String(id));
            if (pano) window.openPanoModal(pano);
        });
    });
};

window.prefetchContourCurves = async function(panos) {
    if (!Array.isArray(panos)) return;
    let updated = false;
    for (const pano of panos) {
        if (!pano || !pano.id || window.panoDataCache[pano.id]) continue;
        const url = pano.arrayUrl || pano.array_url;
        if (typeof url === 'string' && !url.trim().startsWith('{') && !url.trim().startsWith('[')) {
            try {
                const res = await fetch(url);
                if (res.ok) {
                    window.panoDataCache[pano.id] = await res.json();
                    updated = true;
                }
            } catch (_) {}
        }
    }
    if (updated) {
        window.renderHomeCarousel();
        if (window.currentAppTab === 'profiles') {
            window.renderProfilesRack();
        } else if (window.selectedProfilePanoId) {
            const p = panos.find(item => String(item.id) === String(window.selectedProfilePanoId));
            if (p) window.updateProfilesHero(p);
        }
    }
};

window.onPanoramasUpdated = function(data) {
    const panos = Array.isArray(data) ? data : (window.panoramenDaten || []);
    window.refreshMapMarkersFromFilter();
    window.renderHomeCarousel();
    window.renderProfilesRack();
    if (panos.length > 0 && typeof window.prefetchContourCurves === 'function') {
        void window.prefetchContourCurves(panos);
    }
};

// --- START SETUP ---
document.addEventListener("DOMContentLoaded", async () => {
    // 0. Auf Übersetzungen warten
    if (window.translationsPromise) {
        try {
            await window.translationsPromise;
        } catch (e) {
            console.error("Fehler beim Warten auf Übersetzungen:", e);
        }
    }
    if (typeof window.changeLanguage === 'function') {
        window.changeLanguage(window.currentLang || 'de');
    }

    // 1. Benutzernamen oben rechts initialisieren
    if (typeof window.updateUserNameDisplay === 'function') {
        window.updateUserNameDisplay();
    }

    // 2. Hardware Controls & Export Buttons verdrahten
    const btnRpm = document.getElementById('btn-rpm-toggle');
    if (btnRpm) {
        btnRpm.addEventListener('click', window.toggleVinylRpmPreset);
        const speedInput = document.getElementById('range_vinyl_speed');
        if (speedInput) window.syncRpmToggleLabel(speedInput.value);
    }

    const btnRecDub = document.getElementById('btn-rec-dub');
    if (btnRecDub) {
        btnRecDub.addEventListener('click', () => {
            if (typeof window.toggleRecDub === 'function') window.toggleRecDub();
        });
    }

    const btnVinylWav = document.getElementById('btn-vinyl-export-wav');
    if (btnVinylWav) {
        btnVinylWav.addEventListener('click', () => {
            if (typeof window.exportVinylWav === 'function') window.exportVinylWav();
        });
    }

    const btnVinylMid = document.getElementById('btn-vinyl-export-mid');
    if (btnVinylMid) {
        btnVinylMid.addEventListener('click', () => {
            if (typeof window.exportVinylMidi === 'function') window.exportVinylMidi();
        });
    }

    const btnProfilesWav = document.getElementById('btn-profiles-export-wav');
    if (btnProfilesWav) {
        btnProfilesWav.addEventListener('click', () => {
            if (typeof window.exportActiveSelectionWav === 'function') window.exportActiveSelectionWav();
        });
    }

    const btnProfilesMid = document.getElementById('btn-profiles-export-mid');
    if (btnProfilesMid) {
        btnProfilesMid.addEventListener('click', () => {
            if (typeof window.exportActiveSelectionMidi === 'function') window.exportActiveSelectionMidi();
        });
    }

    // Quick Tone Matrix wiring
    const elevSlider = document.getElementById('quick-elevation-cutoff');
    const elevVal = document.getElementById('quick-elevation-val');
    if (elevSlider) {
        elevSlider.addEventListener('input', () => {
            const val = parseInt(elevSlider.value, 10) || 0;
            window.quickFilterState.elevationMin = val;
            if (elevVal) elevVal.innerText = val === 0 ? 'ALLE' : `≥ ${val}M`;
            window.refreshMapMarkersFromFilter();
            window.renderHomeCarousel();
            window.renderProfilesRack();
        });
    }

    const scaleBtns = document.getElementById('quick-scale-buttons');
    if (scaleBtns) {
        scaleBtns.querySelectorAll('[data-scale]').forEach(btn => {
            btn.addEventListener('click', () => {
                window.applyQuickScale(btn.getAttribute('data-scale') || 'all');
            });
        });
    }

    // Profiles Search & Sort wiring
    const profSearch = document.getElementById('profiles-search');
    if (profSearch) {
        profSearch.addEventListener('input', () => {
            window.quickFilterState.profileSearch = profSearch.value || '';
            window.renderProfilesRack();
        });
    }

    const profSort = document.getElementById('profiles-sort');
    if (profSort) {
        profSort.addEventListener('change', () => {
            window.quickFilterState.profileSort = profSort.value || 'id';
            window.renderProfilesRack();
        });
    }

    // Escape key handling for modals / overlays / relief scanner
    document.addEventListener('keydown', ev => {
        if (ev.key !== 'Escape') return;
        const infoM = document.getElementById('modal-projekt-info');
        if (infoM && infoM.style.display !== 'none') { window.closeInfoModal(); return; }
        const contactM = document.getElementById('modal-kontakt');
        if (contactM && contactM.style.display !== 'none') { window.closeContactModal(); return; }
        const lb = document.getElementById('lightbox');
        if (lb && lb.style.display !== 'none' && lb.style.display !== '') { lb.style.display = 'none'; return; }
        const mapOverlay = document.getElementById('map-overlay-fullscreen');
        if (mapOverlay && mapOverlay.style.display !== 'none' && mapOverlay.style.display !== '') { window.closeMapOverlay(); return; }
        if (window.reliefState && window.reliefState > 0 && typeof window.cancelReliefScan === 'function') {
            window.cancelReliefScan();
        }
    });

    // 3. Initiale GPS-Koordinaten Telemetrie setzen
    window.updateCoordTelemetry(46.8182, 8.2275);

    // 4. Panoramen aus Supabase-Datenbank abrufen und Karte + Carousel + Profiles füllen
    if (typeof window.loadPanoramas === 'function') {
        window.loadPanoramas();
    }

    // 5. Supabase Realtime für Live-Aktualisierungen initialisieren
    if (typeof window.initAppRealtime === 'function') {
        window.initAppRealtime();
    }
});