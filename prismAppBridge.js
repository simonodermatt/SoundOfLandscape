/**
 * prismAppBridge.js
 * ---------------------------------------------------------------------------
 * Verbindet PrismChordEngine, PrismSynthEngine und PrismVisualiser mit der
 * SoundOfLandscape-App (SYNTH-Rack, Bild-/Relief-Overlay, Leaflet-Karte und
 * VINYL/REC-Plattenspieler).
 *
 * Vanilla JS IIFE Modul -> window.PrismAppBridge
 * ---------------------------------------------------------------------------
 */
(function(root) {
    'use strict';

    const bridgeState = {
        activeMode: null, // 'pano' | 'vinyl' | null
        activePanoId: null,
        panoOpen: {},
        panoConfigs: {},
        panoResults: {},
        panoVisualisers: {},
        vinylOpen: false,
        prevVinylWave: null,
        vinylConfig: {
            sound: 'orchestra',
            theme: 'alpine',
            loop: false
        },
        vinylResult: null,
        vinylVisualiser: null,
        overlayRafId: 0,
        vinylRafId: 0,
        mapLayerGroup: null,
        mapPlayheadMarker: null,
        mapMarkers: [],
        lastMapChordIdx: -1,
        _prismStarting: false
    };

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function clamp(v, min, max) {
        return Math.max(min, Math.min(max, v));
    }

    function getPanoData(panoId) {
        if (!panoId) return null;
        return (root.panoDataCache && root.panoDataCache[panoId]) || null;
    }

    function getPanoMeta(panoId) {
        if (root.currentOpenPano && String(root.currentOpenPano.id) === String(panoId)) {
            return root.currentOpenPano;
        }
        if (Array.isArray(root.panoramenDaten)) {
            return root.panoramenDaten.find(p => String(p.id) === String(panoId)) || null;
        }
        return null;
    }

    function getPanoSynthSettings(panoId) {
        return (root.activeSynth && root.activeSynth[panoId]) || {
            peaks: 4,
            valleys: 2,
            spacing: 35,
            sensibilitaet: 0,
            gridLines: 0,
            scale: 'lydian',
            oktaven: 4,
            range: 100,
            mutation: 1.0
        };
    }

    function getPanoConfig(panoId) {
        const key = String(panoId);
        if (!bridgeState.panoConfigs[key]) {
            bridgeState.panoConfigs[key] = {
                sound: 'orchestra',
                theme: 'alpine',
                bpm: 90,
                beatsPerChord: 4,
                loop: true
            };
        }
        return bridgeState.panoConfigs[key];
    }

    function getVinylSynthSettings() {
        const scaleEl = document.getElementById('sel_vinyl_scale');
        const octEl = document.getElementById('sel_vinyl_octaves');
        const waveEl = document.getElementById('sel_vinyl_wave');
        const mutEl = document.getElementById('range_vinyl_mutation');
        return {
            scale: scaleEl ? scaleEl.value : 'pentatonic',
            oktaven: octEl ? (parseInt(octEl.value, 10) || 4) : 4,
            wave: waveEl ? waveEl.value : 'chime',
            range: 100,
            mutation: mutEl ? (parseFloat(mutEl.value) || 1.0) : 1.0
        };
    }

    function computePanoHarmony(panoId) {
        if (!root.PrismChordEngine) return null;
        const daten = getPanoData(panoId);
        const meta = getPanoMeta(panoId);
        if (!daten && !meta) return null;

        const settings = getPanoSynthSettings(panoId);
        const extra = {
            geoLine: (daten && daten.geoLine) || (meta && meta.geoLine) || null,
            lat: (meta && meta.lat !== undefined) ? meta.lat : (daten ? daten.lat : undefined),
            lng: (meta && meta.lng !== undefined) ? meta.lng : (daten ? daten.lng : undefined),
            titel: (meta && (meta.titel || meta.title)) || (daten && daten.titel) || `Panorama ${panoId}`,
            panoId,
            maxAnchors: 12
        };

        const sourceData = daten || meta;
        const result = root.PrismChordEngine.fromLandscapeData(sourceData, settings, extra);
        bridgeState.panoResults[String(panoId)] = result;
        return result;
    }

    function computeVinylHarmony(vinylArray, synthSettings) {
        if (!root.PrismChordEngine) return null;
        const arr = Array.isArray(vinylArray) ? vinylArray : (root.vinylArray || []);
        const segs = Array.isArray(root.vinylSegments) ? root.vinylSegments : [];
        const settings = Object.assign(getVinylSynthSettings(), synthSettings || {});
        const result = root.PrismChordEngine.fromVinylSegments(segs, arr, settings);
        bridgeState.vinylResult = result;
        return result;
    }

    function computeVinylTempo(rpm, chordCount, arrLen) {
        const safeRpm = Math.max(1, parseFloat(rpm) || 33);
        const len = Number.isFinite(arrLen) ? arrLen : ((root.vinylArray && root.vinylArray.length) || 0);
        const rotations = (typeof root.getVinylTotalRotations === 'function')
            ? root.getVinylTotalRotations(len)
            : ((typeof root.vinylTotalRotations === 'number' && root.vinylTotalRotations > 0) ? root.vinylTotalRotations : 20);
        const vinylDurationSec = (rotations / safeRpm) * 60;
        let bpm = clamp(90 * (safeRpm / 33), 30, 220);
        const count = Math.max(1, chordCount || 4);
        const idealBeats = (vinylDurationSec * bpm) / (60 * count);
        const beatsPerChord = clamp(idealBeats, 0.25, 32);
        if (Math.abs(beatsPerChord - idealBeats) > 1e-4 && vinylDurationSec > 0) {
            bpm = clamp((60 * beatsPerChord * count) / vinylDurationSec, 30, 220);
        }
        return { bpm, beatsPerChord, vinylDurationSec, rotations };
    }

    function stopAudioSafelyForPrism() {
        bridgeState._prismStarting = true;
        try {
            if (typeof root.stopAllAudio === 'function') {
                root.stopAllAudio();
            }
        } finally {
            bridgeState._prismStarting = false;
        }
    }

    // -----------------------------------------------------------------------
    // 1. Image / Relief Anchor & Playhead Overlay
    // -----------------------------------------------------------------------
    function getSegmentBounds(anchors, idx) {
        const len = anchors.length;
        const curr = anchors[idx].xNorm;
        const start = idx === 0 ? 0 : (anchors[idx - 1].xNorm + curr) * 0.5;
        const end = idx === len - 1 ? 1 : (curr + anchors[idx + 1].xNorm) * 0.5;
        return [start, end];
    }

    function renderImageOverlay(panoId) {
        const overlay = document.getElementById(`prism-image-overlay-${panoId}`);
        if (!overlay) return;
        const ctx = overlay.getContext('2d');
        if (!ctx) return;

        const key = String(panoId);
        const refCanvas = document.getElementById(`canvas_${panoId}`);
        const container = document.getElementById(`bild-container-${panoId}`);
        const targetW = (refCanvas && refCanvas.width) || (container && container.clientWidth) || 800;
        const targetH = (refCanvas && refCanvas.height) || (container && container.clientHeight) || 220;

        if (overlay.width !== targetW || overlay.height !== targetH) {
            overlay.width = targetW;
            overlay.height = targetH;
        }

        const w = overlay.width;
        const h = overlay.height;
        ctx.clearRect(0, 0, w, h);

        if (!bridgeState.panoOpen[key]) return;

        const result = bridgeState.panoResults[key] || computePanoHarmony(panoId);
        if (!result || !Array.isArray(result.anchors) || result.anchors.length === 0) return;

        const daten = getPanoData(panoId);
        const isRelief = Boolean(daten && daten.is_relief);
        const kurve = result.kurve || [];
        const srcHeight = isRelief ? 400 : ((daten && daten.bild_hoehe) || h);
        const yScale = (srcHeight > 0 && h !== srcHeight) ? (h / srcHeight) : 1;

        const isSession = bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key;
        const prog = isSession && root.PrismSynthEngine ? root.PrismSynthEngine.getProgress() : null;
        const isPlayingThis = Boolean(prog && prog.playing);
        const activeIdx = prog ? prog.chordIndex : -1;

        const uiScale = Math.max(1, w / 680);
        const anchors = result.anchors;

        ctx.save();

        // Aktives Segment leicht hervorheben
        if (activeIdx >= 0 && activeIdx < anchors.length) {
            const [sNorm, eNorm] = getSegmentBounds(anchors, activeIdx);
            ctx.fillStyle = 'rgba(255, 102, 0, 0.14)';
            ctx.fillRect(sNorm * w, 0, Math.max(2, (eNorm - sNorm) * w), h);
        }

        // Vertikale Segmentgrenzen
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1 * uiScale;
        ctx.setLineDash([4 * uiScale, 4 * uiScale]);
        for (let i = 1; i < anchors.length; i++) {
            const [sNorm] = getSegmentBounds(anchors, i);
            const bx = sNorm * w;
            ctx.beginPath();
            ctx.moveTo(bx, 0);
            ctx.lineTo(bx, h);
            ctx.stroke();
        }
        ctx.restore();

        // Ankerpunkte & Akkord-Badges zeichnen
        const fontSize = Math.round(10 * uiScale);
        ctx.font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.textBaseline = 'middle';

        const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const pulse = 0.5 + 0.5 * Math.sin(nowTs / 170);

        for (let i = 0; i < anchors.length; i++) {
            const anchor = anchors[i];
            const xNorm = clamp(Number(anchor.xNorm) || 0, 0, 1);
            const ax = xNorm * w;

            let rawY = anchor.y;
            if (kurve.length > 0) {
                const kIdx = clamp(Math.round(xNorm * (kurve.length - 1)), 0, kurve.length - 1);
                if (Number.isFinite(kurve[kIdx])) rawY = kurve[kIdx];
            }
            const ay = clamp((Number.isFinite(rawY) ? rawY : h * 0.5) * yScale, 8 * uiScale, h - 8 * uiScale);
            const color = anchor.kind === 'peak' ? '#FFD700' : '#00BFFF';
            const isActive = i === activeIdx;

            if (isActive && isPlayingThis) {
                ctx.save();
                ctx.strokeStyle = '#FF6600';
                ctx.lineWidth = 2.2 * uiScale;
                ctx.shadowColor = '#FF6600';
                ctx.shadowBlur = 12 * uiScale;
                ctx.globalAlpha = 0.55 + pulse * 0.4;
                ctx.beginPath();
                ctx.arc(ax, ay, (10 + pulse * 5) * uiScale, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }

            // Äußerer Anker-Ring + innerer Punkt
            ctx.save();
            ctx.strokeStyle = isActive ? '#FF6600' : color;
            ctx.fillStyle = color;
            ctx.lineWidth = (isActive ? 2.6 : 1.8) * uiScale;
            ctx.shadowColor = color;
            ctx.shadowBlur = (isActive ? 10 : 4) * uiScale;
            ctx.beginPath();
            ctx.arc(ax, ay, (isActive ? 6.5 : 4.8) * uiScale, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(ax, ay, (isActive ? 2.8 : 2.0) * uiScale, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            // Top Akkord-Badge
            const badgeText = `${i + 1} · ${anchor.chord}`;
            const textW = ctx.measureText(badgeText).width;
            const padX = 5 * uiScale;
            const boxW = textW + padX * 2;
            const boxH = 15 * uiScale;
            const boxX = clamp(ax - boxW * 0.5, 4 * uiScale, Math.max(4 * uiScale, w - boxW - 4 * uiScale));
            const boxY = (6 + (i % 2) * 18) * uiScale;

            ctx.save();
            ctx.fillStyle = isActive ? 'rgba(255, 102, 0, 0.92)' : 'rgba(10, 12, 16, 0.84)';
            ctx.strokeStyle = isActive ? '#ffffff' : color;
            ctx.lineWidth = 1 * uiScale;
            ctx.fillRect(boxX, boxY, boxW, boxH);
            ctx.strokeRect(boxX, boxY, boxW, boxH);
            ctx.fillStyle = isActive ? '#111111' : '#f4f4f5';
            ctx.fillText(badgeText, boxX + padX, boxY + boxH * 0.5 + 0.5);
            ctx.restore();
        }

        // Laufender Playhead über das Bild/Relief
        if (isSession && prog && (prog.playing || prog.currentTime > 0)) {
            const count = anchors.length;
            const f = clamp(prog.progress, 0, 0.9999) * count;
            const segIdx = clamp(Math.floor(f), 0, count - 1);
            const localT = f - segIdx;
            const [sNorm, eNorm] = getSegmentBounds(anchors, segIdx);
            const playX = (sNorm + (eNorm - sNorm) * localT) * w;

            ctx.save();
            ctx.strokeStyle = '#FF6600';
            ctx.lineWidth = 2.4 * uiScale;
            ctx.shadowColor = '#FF6600';
            ctx.shadowBlur = 10 * uiScale;
            ctx.beginPath();
            ctx.moveTo(playX, 0);
            ctx.lineTo(playX, h);
            ctx.stroke();

            ctx.fillStyle = '#FF6600';
            ctx.beginPath();
            ctx.moveTo(playX - 5 * uiScale, 0);
            ctx.lineTo(playX + 5 * uiScale, 0);
            ctx.lineTo(playX, 7 * uiScale);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }

        ctx.restore();
    }

    function stopPanoOverlayLoop() {
        if (bridgeState.overlayRafId) {
            root.cancelAnimationFrame(bridgeState.overlayRafId);
            bridgeState.overlayRafId = 0;
        }
    }

    function startPanoOverlayLoop(panoId) {
        stopPanoOverlayLoop();
        const key = String(panoId);

        function tick() {
            if (bridgeState.activeMode !== 'pano' || bridgeState.activePanoId !== key) {
                bridgeState.overlayRafId = 0;
                return;
            }
            const prog = root.PrismSynthEngine ? root.PrismSynthEngine.getProgress() : null;
            renderImageOverlay(panoId);

            const result = bridgeState.panoResults[key];
            if (prog && result && Array.isArray(result.anchors)) {
                const activeAnchor = result.anchors[prog.chordIndex] || null;
                updateMapPlayhead(prog.progress, activeAnchor, 'pano', getPanoData(panoId), prog.chordIndex);
            }

            if (prog && prog.playing) {
                bridgeState.overlayRafId = root.requestAnimationFrame(tick);
            } else {
                bridgeState.overlayRafId = 0;
            }
        }

        bridgeState.overlayRafId = root.requestAnimationFrame(tick);
    }

    // -----------------------------------------------------------------------
    // 2. Leaflet Map Visualization
    // -----------------------------------------------------------------------
    function ensureMapLayerGroup() {
        if (!root.map || !root.L) return null;
        if (!bridgeState.mapLayerGroup) {
            bridgeState.mapLayerGroup = root.L.layerGroup().addTo(root.map);
        } else if (!root.map.hasLayer(bridgeState.mapLayerGroup)) {
            bridgeState.mapLayerGroup.addTo(root.map);
        }
        return bridgeState.mapLayerGroup;
    }

    function clearMapVisuals() {
        if (bridgeState.mapLayerGroup) {
            try { bridgeState.mapLayerGroup.clearLayers(); } catch (_) {}
        }
        bridgeState.mapPlayheadMarker = null;
        bridgeState.mapMarkers = [];
        bridgeState.lastMapChordIdx = -1;
    }

    function syncMapMarkers(result, mode, daten) {
        clearMapVisuals();
        if (!root.map || !root.L || !result || !Array.isArray(result.anchors) || result.anchors.length === 0) {
            return;
        }
        const group = ensureMapLayerGroup();
        if (!group) return;

        if (mode === 'pano' && daten && daten.is_relief && daten.geoLine && daten.geoLine.start && daten.geoLine.end) {
            const start = daten.geoLine.start;
            const end = daten.geoLine.end;
            root.L.polyline(
                [[start.lat, start.lng], [end.lat, end.lng]],
                { color: '#00BFFF', weight: 3, dashArray: '6 4', opacity: 0.9 }
            ).addTo(group);

            result.anchors.forEach((a, idx) => {
                if (!a.latLng || !Number.isFinite(a.latLng.lat) || !Number.isFinite(a.latLng.lng)) return;
                const color = a.kind === 'peak' ? '#FFD700' : '#00BFFF';
                const marker = root.L.circleMarker([a.latLng.lat, a.latLng.lng], {
                    radius: 5,
                    color: '#111111',
                    fillColor: color,
                    fillOpacity: 0.92,
                    weight: 1.5
                }).bindTooltip(`${idx + 1} · ${a.chord}`, { direction: 'top', offset: [0, -6] });
                marker.addTo(group);
                bridgeState.mapMarkers[idx] = marker;
            });

            const firstA = result.anchors[0];
            bridgeState.mapPlayheadMarker = root.L.circleMarker([start.lat, start.lng], {
                radius: 8,
                color: '#ffffff',
                fillColor: '#FF6600',
                fillOpacity: 0.95,
                weight: 2.5
            }).bindTooltip(`▶ Relief · ${firstA ? firstA.chord : ''}`, { direction: 'top', offset: [0, -8] });
            bridgeState.mapPlayheadMarker.addTo(group);
            return;
        }

        if (mode === 'vinyl') {
            let firstLatLng = null;
            result.anchors.forEach((a, idx) => {
                if (!a.latLng || !Number.isFinite(a.latLng.lat) || !Number.isFinite(a.latLng.lng)) return;
                if (!firstLatLng) firstLatLng = a.latLng;
                const color = a.kind === 'peak' ? '#FFD700' : '#00BFFF';
                const marker = root.L.circleMarker([a.latLng.lat, a.latLng.lng], {
                    radius: 5.5,
                    color: '#111111',
                    fillColor: color,
                    fillOpacity: 0.85,
                    weight: 1.5
                }).bindTooltip(`${a.titel || 'Panorama'} · ${a.chord}`, { direction: 'top', offset: [0, -6] });
                marker.addTo(group);
                bridgeState.mapMarkers[idx] = marker;
            });

            if (firstLatLng) {
                const firstA = result.anchors[0];
                bridgeState.mapPlayheadMarker = root.L.circleMarker([firstLatLng.lat, firstLatLng.lng], {
                    radius: 9,
                    color: '#ffffff',
                    fillColor: '#FF6600',
                    fillOpacity: 0.95,
                    weight: 2.5
                }).bindTooltip(`▶ ${firstA.titel || 'Vinyl'} · ${firstA.chord}`, { direction: 'top', offset: [0, -8] });
                bridgeState.mapPlayheadMarker.addTo(group);
            }
            return;
        }

        // Einzel-Panorama
        const meta = bridgeState.activePanoId ? getPanoMeta(bridgeState.activePanoId) : null;
        const firstAnchor = result.anchors[0];
        const lat = (firstAnchor && firstAnchor.latLng && firstAnchor.latLng.lat) ?? (meta && Number(meta.lat));
        const lng = (firstAnchor && firstAnchor.latLng && firstAnchor.latLng.lng) ?? (meta && Number(meta.lng));
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            const title = (meta && (meta.titel || meta.title)) || 'Panorama';
            bridgeState.mapPlayheadMarker = root.L.circleMarker([lat, lng], {
                radius: 9,
                color: '#ffffff',
                fillColor: '#FF6600',
                fillOpacity: 0.9,
                weight: 2.5
            }).bindTooltip(`▶ ${title} · ${firstAnchor ? firstAnchor.chord : ''}`, { direction: 'top', offset: [0, -8] });
            bridgeState.mapPlayheadMarker.addTo(group);
        }
    }

    function updateMapPlayhead(progress, activeAnchor, mode, daten, chordIndex) {
        if (!root.map || !root.L || !bridgeState.mapPlayheadMarker) return;
        const p = clamp(Number(progress) || 0, 0, 1);

        if (mode === 'pano' && daten && daten.is_relief && daten.geoLine && daten.geoLine.start && daten.geoLine.end) {
            const s = daten.geoLine.start;
            const e = daten.geoLine.end;
            const lat = s.lat + (e.lat - s.lat) * p;
            const lng = s.lng + (e.lng - s.lng) * p;
            bridgeState.mapPlayheadMarker.setLatLng([lat, lng]);
        } else if (activeAnchor && activeAnchor.latLng && Number.isFinite(activeAnchor.latLng.lat) && Number.isFinite(activeAnchor.latLng.lng)) {
            bridgeState.mapPlayheadMarker.setLatLng([activeAnchor.latLng.lat, activeAnchor.latLng.lng]);
        }

        const idx = Number.isFinite(chordIndex) ? chordIndex : -1;
        if (idx !== bridgeState.lastMapChordIdx) {
            bridgeState.lastMapChordIdx = idx;
            bridgeState.mapMarkers.forEach((m, mIdx) => {
                if (!m || typeof m.setStyle !== 'function') return;
                const active = mIdx === idx;
                m.setStyle({ radius: active ? 7.5 : 5, weight: active ? 2.5 : 1.5, color: active ? '#FF6600' : '#111111' });
            });
            if (activeAnchor && typeof bridgeState.mapPlayheadMarker.setTooltipContent === 'function') {
                const meta = bridgeState.activePanoId ? getPanoMeta(bridgeState.activePanoId) : null;
                const name = activeAnchor.titel || (meta && (meta.titel || meta.title)) || 'Prism';
                bridgeState.mapPlayheadMarker.setTooltipContent(`▶ ${name} · ${activeAnchor.chord}`);
            }
        }
    }

    // -----------------------------------------------------------------------
    // 3. Shared Hardware-Style Panel Renderer
    // -----------------------------------------------------------------------
    function renderSoundButtons(selectedId, attrPrefix) {
        const sounds = (root.PrismSynthEngine && root.PrismSynthEngine.SOUNDS) || [];
        return sounds.map(s => {
            const active = s.id === selectedId;
            return `<button type="button" data-prism-sound="${s.id}" ${attrPrefix} style="padding:4px 7px; font-size:10px; font-weight:bold; text-transform:uppercase; border:1px solid ${active ? '#FF6600' : '#333'}; background:${active ? '#FF6600' : '#14171c'}; color:${active ? '#111' : '#d4d4d8'}; cursor:pointer;">${escapeHtml(s.name)}</button>`;
        }).join('');
    }

    function renderThemePills(selectedId, attrPrefix) {
        const themes = (root.PrismVisualiser && Object.values(root.PrismVisualiser.THEMES)) || [];
        return themes.map(th => {
            const active = th.id === selectedId;
            return `<button type="button" data-prism-theme="${th.id}" ${attrPrefix} style="display:inline-flex; align-items:center; gap:4px; padding:3px 7px; font-size:9px; font-weight:bold; text-transform:uppercase; border:1px solid ${active ? '#00BFFF' : '#333'}; background:${active ? '#1d2733' : '#121418'}; color:${active ? '#ffffff' : '#a1a1aa'}; cursor:pointer;"><span style="width:7px; height:7px; border-radius:50%; background:${th.voices[1]}; display:inline-block;"></span>${escapeHtml(th.name)}</button>`;
        }).join('');
    }

    function syncButtonGroup(container, attr, value, activeStyleFn) {
        if (!container) return;
        container.querySelectorAll(`[${attr}]`).forEach(btn => {
            const match = btn.getAttribute(attr) === value;
            activeStyleFn(btn, match);
        });
    }

    // -----------------------------------------------------------------------
    // 4. SYNTH-Rack Integration (Panorama & Relief)
    // -----------------------------------------------------------------------
    function destroyPanoVisualiser(panoId) {
        const key = String(panoId);
        if (bridgeState.panoVisualisers[key]) {
            try { bridgeState.panoVisualisers[key].destroy(); } catch (_) {}
            delete bridgeState.panoVisualisers[key];
        }
    }

    function updatePanoSummaryUI(panoId, result) {
        const sumEl = document.getElementById(`prism-pano-summary-${panoId}`);
        if (!sumEl) return;
        if (!result || !result.anchors) {
            sumEl.textContent = 'KEINE KONTURDATEN';
            return;
        }
        const seq = result.chords.slice(0, 8).join(' – ') + (result.chords.length > 8 ? ' …' : '');
        sumEl.textContent = `${result.anchors.length} ANKER · ${seq}`;
    }

    function mountPanoPanel(panoId) {
        const key = String(panoId);
        const panel = document.getElementById(`prism-pano-panel-${panoId}`);
        if (!panel) return;

        const cfg = getPanoConfig(panoId);
        destroyPanoVisualiser(panoId);

        panel.innerHTML = `
            <div style="background:#0d0f13; border:1px solid #2b2f36; padding:10px; color:#e5e0d8; font-family:ui-monospace, SFMono-Regular, Menlo, monospace;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #23272e;">
                    <div style="display:flex; align-items:center; gap:6px; min-width:0;">
                        <span style="width:7px; height:7px; background:#FF6600; display:inline-block; flex-shrink:0;"></span>
                        <span style="font-size:11px; font-weight:bold; letter-spacing:0.06em;">[ PRISM HARMONY ]</span>
                        <span id="prism-pano-summary-${key}" style="font-size:10px; color:#00BFFF; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">—</span>
                    </div>
                    <div id="prism-pano-hud-${key}" style="font-size:12px; font-weight:bold; color:#FFD700; letter-spacing:0.04em;">—</div>
                </div>

                <div style="display:flex; flex-wrap:wrap; gap:5px; margin-bottom:7px;" id="prism-pano-sounds-${key}">
                    ${renderSoundButtons(cfg.sound, `data-pano-id="${escapeHtml(key)}"`)}
                </div>

                <div style="display:flex; flex-wrap:wrap; gap:5px; margin-bottom:8px;" id="prism-pano-themes-${key}">
                    ${renderThemePills(cfg.theme, `data-pano-id="${escapeHtml(key)}"`)}
                </div>

                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-bottom:8px; padding:6px 8px; background:#14171c; border:1px solid #262a31; font-size:10px;">
                    <label style="display:flex; align-items:center; gap:6px; flex:1; min-width:130px;">
                        <span>BPM <strong id="prism-pano-bpm-val-${key}" style="color:#00BFFF;">${cfg.bpm}</strong></span>
                        <input type="range" id="prism-pano-bpm-${key}" min="40" max="200" step="1" value="${cfg.bpm}" style="flex:1; accent-color:#FF6600; cursor:pointer;">
                    </label>
                    <label style="display:flex; align-items:center; gap:6px; flex:1; min-width:120px;">
                        <span>BEATS/PT <strong id="prism-pano-beats-val-${key}" style="color:#00BFFF;">${cfg.beatsPerChord}</strong></span>
                        <input type="range" id="prism-pano-beats-${key}" min="1" max="8" step="1" value="${cfg.beatsPerChord}" style="flex:1; accent-color:#FF6600; cursor:pointer;">
                    </label>
                    <label style="display:inline-flex; align-items:center; gap:5px; cursor:pointer;">
                        <input type="checkbox" id="prism-pano-loop-${key}" ${cfg.loop ? 'checked' : ''} style="accent-color:#FF6600;">
                        <span>LOOP</span>
                    </label>
                </div>

                <canvas id="prism-pano-canvas-${key}" style="width:100%; height:240px; display:block; border:1px solid #262a31; background:#070b10; margin-bottom:8px; cursor:pointer;"></canvas>

                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
                    <button type="button" id="prism-pano-play-${key}" style="min-width:64px; padding:5px 10px; background:#FF6600; color:#111; border:1px solid #000; font-size:11px; font-weight:bold; cursor:pointer;">▶ PLAY</button>
                    <button type="button" id="prism-pano-restart-${key}" title="Neustart" style="padding:5px 8px; background:#181c22; color:#e5e0d8; border:1px solid #333; font-size:11px; cursor:pointer;">⏮</button>
                    <input type="range" id="prism-pano-seek-${key}" min="0" max="10" step="0.05" value="0" style="flex:1; min-width:110px; accent-color:#00BFFF; cursor:pointer;">
                    <span id="prism-pano-time-${key}" style="font-size:10px; color:#a1a1aa; min-width:74px; text-align:right;">0.0 / 0.0s</span>
                    <button type="button" id="prism-pano-midi-${key}" title="Prism MIDI (.mid) herunterladen" style="padding:5px 8px; background:#181c22; color:#7dffb0; border:1px solid #333; font-size:10px; font-weight:bold; cursor:pointer;">.MID</button>
                </div>
            </div>
        `;

        const canvas = document.getElementById(`prism-pano-canvas-${key}`);
        const seekInput = document.getElementById(`prism-pano-seek-${key}`);
        const timeEl = document.getElementById(`prism-pano-time-${key}`);
        const hudEl = document.getElementById(`prism-pano-hud-${key}`);
        const playBtn = document.getElementById(`prism-pano-play-${key}`);
        let isSeeking = false;

        if (canvas && root.PrismVisualiser) {
            const vis = root.PrismVisualiser.mount(canvas, {
                getPlaybackState: () => {
                    if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
                        return root.PrismSynthEngine.getPosition();
                    }
                    const res = bridgeState.panoResults[key];
                    const count = (res && res.voices && res.voices.length) || 4;
                    const secPerChord = (60 / cfg.bpm) * cfg.beatsPerChord;
                    return {
                        currentTime: 0,
                        totalDuration: secPerChord * count,
                        secondsPerChord: secPerChord,
                        chordIndex: 0,
                        playing: false
                    };
                },
                onSeek: targetSec => {
                    if (bridgeState.activeMode !== 'pano' || bridgeState.activePanoId !== key) {
                        void activatePanoSession(panoId, false);
                    }
                    if (root.PrismSynthEngine) {
                        const clamped = root.PrismSynthEngine.seek(targetSec);
                        if (seekInput) seekInput.value = clamped.toFixed(2);
                        renderImageOverlay(panoId);
                    }
                },
                onFrame: (pb, totalDur) => {
                    if (seekInput && !isSeeking) {
                        seekInput.max = totalDur.toFixed(2);
                        seekInput.value = pb.currentTime.toFixed(2);
                    }
                    if (timeEl) {
                        timeEl.textContent = `${pb.currentTime.toFixed(1)} / ${totalDur.toFixed(1)}s`;
                    }
                    const res = bridgeState.panoResults[key];
                    const anchor = res && res.anchors ? res.anchors[pb.chordIndex] : null;
                    const label = (anchor && anchor.label) || (res && res.chords && res.chords[pb.chordIndex]) || '—';
                    if (hudEl) hudEl.textContent = label;
                    if (playBtn) playBtn.textContent = pb.playing ? '❚❚ PAUSE' : '▶ PLAY';
                }
            });
            vis.setTheme(cfg.theme);
            bridgeState.panoVisualisers[key] = vis;
        }

        // Sound Buttons
        const soundWrap = document.getElementById(`prism-pano-sounds-${key}`);
        if (soundWrap) {
            soundWrap.addEventListener('click', ev => {
                const btn = ev.target.closest('[data-prism-sound]');
                if (!btn) return;
                cfg.sound = btn.getAttribute('data-prism-sound');
                syncButtonGroup(soundWrap, 'data-prism-sound', cfg.sound, (el, active) => {
                    el.style.borderColor = active ? '#FF6600' : '#333';
                    el.style.background = active ? '#FF6600' : '#14171c';
                    el.style.color = active ? '#111' : '#d4d4d8';
                });
                if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
                    root.PrismSynthEngine.setSound(cfg.sound);
                }
            });
        }

        // Theme Pills
        const themeWrap = document.getElementById(`prism-pano-themes-${key}`);
        if (themeWrap) {
            themeWrap.addEventListener('click', ev => {
                const btn = ev.target.closest('[data-prism-theme]');
                if (!btn) return;
                cfg.theme = btn.getAttribute('data-prism-theme');
                syncButtonGroup(themeWrap, 'data-prism-theme', cfg.theme, (el, active) => {
                    el.style.borderColor = active ? '#00BFFF' : '#333';
                    el.style.background = active ? '#1d2733' : '#121418';
                    el.style.color = active ? '#ffffff' : '#a1a1aa';
                });
                if (bridgeState.panoVisualisers[key]) {
                    bridgeState.panoVisualisers[key].setTheme(cfg.theme);
                }
            });
        }

        // BPM & Beats Sliders & Loop
        const bpmSlider = document.getElementById(`prism-pano-bpm-${key}`);
        const bpmVal = document.getElementById(`prism-pano-bpm-val-${key}`);
        if (bpmSlider) {
            bpmSlider.addEventListener('input', () => {
                cfg.bpm = parseInt(bpmSlider.value, 10) || 90;
                if (bpmVal) bpmVal.textContent = String(cfg.bpm);
                if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
                    root.PrismSynthEngine.setTempo(cfg.bpm, cfg.beatsPerChord);
                }
            });
        }

        const beatsSlider = document.getElementById(`prism-pano-beats-${key}`);
        const beatsVal = document.getElementById(`prism-pano-beats-val-${key}`);
        if (beatsSlider) {
            beatsSlider.addEventListener('input', () => {
                cfg.beatsPerChord = parseInt(beatsSlider.value, 10) || 4;
                if (beatsVal) beatsVal.textContent = String(cfg.beatsPerChord);
                if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
                    root.PrismSynthEngine.setTempo(cfg.bpm, cfg.beatsPerChord);
                }
            });
        }

        const loopChk = document.getElementById(`prism-pano-loop-${key}`);
        if (loopChk) {
            loopChk.addEventListener('change', () => {
                cfg.loop = loopChk.checked;
                if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
                    root.PrismSynthEngine.setLoop(cfg.loop);
                }
            });
        }

        if (playBtn) {
            playBtn.addEventListener('click', () => {
                void togglePlayPanoPrism(panoId);
            });
        }

        const restartBtn = document.getElementById(`prism-pano-restart-${key}`);
        if (restartBtn) {
            restartBtn.addEventListener('click', () => {
                if (bridgeState.activeMode !== 'pano' || bridgeState.activePanoId !== key) {
                    void activatePanoSession(panoId, true);
                } else if (root.PrismSynthEngine) {
                    root.PrismSynthEngine.seek(0);
                    if (!root.PrismSynthEngine.getPosition().playing) {
                        void root.PrismSynthEngine.play(0);
                        startPanoOverlayLoop(panoId);
                    }
                }
            });
        }

        if (seekInput) {
            seekInput.addEventListener('pointerdown', () => { isSeeking = true; });
            seekInput.addEventListener('pointerup', () => { isSeeking = false; });
            seekInput.addEventListener('change', () => { isSeeking = false; });
            seekInput.addEventListener('input', () => {
                if (bridgeState.activeMode !== 'pano' || bridgeState.activePanoId !== key) {
                    void activatePanoSession(panoId, false);
                }
                if (root.PrismSynthEngine) {
                    root.PrismSynthEngine.seek(parseFloat(seekInput.value));
                    renderImageOverlay(panoId);
                }
            });
        }

        const midiBtn = document.getElementById(`prism-pano-midi-${key}`);
        if (midiBtn) {
            midiBtn.addEventListener('click', () => {
                downloadPrismMidi(panoId ? `prism-pano-${panoId}.mid` : 'prism-harmony.mid', key);
            });
        }
    }

    function downloadPrismMidi(filename, panoKey) {
        if (!root.PrismSynthEngine) return;
        if (panoKey && (bridgeState.activeMode !== 'pano' || bridgeState.activePanoId !== panoKey)) {
            const res = bridgeState.panoResults[panoKey];
            const cfg = getPanoConfig(panoKey);
            if (res && res.voices && res.voices.length) {
                if (root.PrismSynthEngine.getPosition().playing) {
                    if (typeof root.stopAllAudio === 'function') root.stopAllAudio();
                    else root.PrismSynthEngine.stop();
                }
                root.PrismSynthEngine.setProgression(res.chords, res.voices);
                root.PrismSynthEngine.setTempo(cfg.bpm, cfg.beatsPerChord);
            }
        }
        const bytes = root.PrismSynthEngine.exportMidiBytes();
        const blob = new Blob([bytes], { type: 'audio/midi' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function activatePanoSession(panoId, startPlaying) {
        const key = String(panoId);
        const result = bridgeState.panoResults[key] || computePanoHarmony(panoId);
        if (!result || !result.voices || !result.voices.length || !root.PrismSynthEngine) return;
        const cfg = getPanoConfig(panoId);
        const daten = getPanoData(panoId);

        const hasOtherActive = bridgeState.activeMode && (bridgeState.activeMode !== 'pano' || bridgeState.activePanoId !== key);
        if (startPlaying) {
            stopAudioSafelyForPrism();
        } else if (hasOtherActive) {
            if (typeof root.stopAllAudio === 'function') root.stopAllAudio();
            else root.PrismSynthEngine.stop();
        }

        bridgeState.activeMode = 'pano';
        bridgeState.activePanoId = key;

        root.PrismSynthEngine.setLoop(cfg.loop);
        root.PrismSynthEngine.setSound(cfg.sound);
        root.PrismSynthEngine.setTempo(cfg.bpm, cfg.beatsPerChord);
        root.PrismSynthEngine.setProgression(result.chords, result.voices);
        root.PrismSynthEngine.setCallbacks({
            onChordChange: chordIdx => {
                const anchor = result.anchors && result.anchors[chordIdx];
                const prog = root.PrismSynthEngine.getProgress();
                updateMapPlayhead(prog.progress, anchor, 'pano', daten, chordIdx);
                renderImageOverlay(panoId);
            },
            onComplete: () => {
                stopPanoOverlayLoop();
                renderImageOverlay(panoId);
                clearMapVisuals();
                if (typeof root.setTelemetryState === 'function') {
                    root.setTelemetryState('STATUS: READY // PRISM STUDIO', 'ENGINE: READY');
                }
            }
        });

        syncMapMarkers(result, 'pano', daten);

        if (startPlaying) {
            if (typeof root.setTelemetryState === 'function') {
                root.setTelemetryState('STATUS: PLAYING // PRISM STUDIO', 'ENGINE: PRISM STUDIO');
            }
            await root.PrismSynthEngine.play();
            startPanoOverlayLoop(panoId);
        }
    }

    async function togglePlayPanoPrism(panoId) {
        const key = String(panoId);
        if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
            const pos = root.PrismSynthEngine.getPosition();
            if (pos.playing) {
                root.PrismSynthEngine.pause();
                stopPanoOverlayLoop();
                renderImageOverlay(panoId);
                if (typeof root.setTelemetryState === 'function') {
                    root.setTelemetryState('STATUS: PAUSED // PRISM STUDIO', 'ENGINE: PRISM STUDIO');
                }
                return;
            }
            stopAudioSafelyForPrism();
            bridgeState.activeMode = 'pano';
            bridgeState.activePanoId = key;
            const res = bridgeState.panoResults[key] || computePanoHarmony(panoId);
            syncMapMarkers(res, 'pano', getPanoData(panoId));
            if (typeof root.setTelemetryState === 'function') {
                root.setTelemetryState('STATUS: PLAYING // PRISM STUDIO', 'ENGINE: PRISM STUDIO');
            }
            await root.PrismSynthEngine.play();
            startPanoOverlayLoop(panoId);
            return;
        }
        await activatePanoSession(panoId, true);
    }

    function refreshPanoPrism(panoId) {
        const key = String(panoId);
        const result = computePanoHarmony(panoId);
        if (!result) return;

        updatePanoSummaryUI(panoId, result);

        const vis = bridgeState.panoVisualisers[key];
        if (vis) {
            vis.setData(result.chords, result.voices, result.kurve, result.anchors);
        }

        if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key && root.PrismSynthEngine) {
            root.PrismSynthEngine.setProgression(result.chords, result.voices);
            syncMapMarkers(result, 'pano', getPanoData(panoId));
        }

        renderImageOverlay(panoId);
    }

    function isPanoOpen(panoId) {
        return Boolean(bridgeState.panoOpen[String(panoId)]);
    }

    function onBeforePanoRerender(panoId) {
        destroyPanoVisualiser(panoId);
    }

    function togglePanoPrism(panoId, forceState) {
        const key = String(panoId);
        const panel = document.getElementById(`prism-pano-panel-${panoId}`);
        const btn = document.getElementById(`btn-prism-toggle-${panoId}`);
        if (!panel) return;

        const nextOpen = (typeof forceState === 'boolean') ? forceState : !bridgeState.panoOpen[key];
        bridgeState.panoOpen[key] = nextOpen;

        if (btn) {
            btn.style.background = nextOpen ? '#FF6600' : '';
            btn.style.color = nextOpen ? '#1a1a1a' : '';
        }

        if (nextOpen) {
            panel.style.display = 'block';
            mountPanoPanel(panoId);
            refreshPanoPrism(panoId);
        } else {
            panel.style.display = 'none';
            destroyPanoVisualiser(panoId);
            if (bridgeState.activeMode === 'pano' && bridgeState.activePanoId === key) {
                if (root.PrismSynthEngine) root.PrismSynthEngine.stop();
                stopPanoOverlayLoop();
                bridgeState.activeMode = null;
                bridgeState.activePanoId = null;
                clearMapVisuals();
            }
            renderImageOverlay(panoId);
        }
    }

    // -----------------------------------------------------------------------
    // 5. VINYL (REC) Integration
    // -----------------------------------------------------------------------
    function destroyVinylVisualiser() {
        if (bridgeState.vinylVisualiser) {
            try { bridgeState.vinylVisualiser.destroy(); } catch (_) {}
            bridgeState.vinylVisualiser = null;
        }
    }

    function stopVinylLoop() {
        if (bridgeState.vinylRafId) {
            root.cancelAnimationFrame(bridgeState.vinylRafId);
            bridgeState.vinylRafId = 0;
        }
    }

    function resetVinylPlaybackUI() {
        stopVinylLoop();
        root.vinylIsPlaying = false;
        root.vinylProgress = 0;
        root.vinylAudioState = null;
        if (typeof root.stopVinylRotation === 'function') {
            try { root.stopVinylRotation(); } catch (_) {}
        }
        const btnPlay = document.getElementById('btn-vinyl-play');
        if (btnPlay) {
            btnPlay.style.background = '';
            btnPlay.style.color = '';
        }
        const prismPlayBtn = document.getElementById('prism-vinyl-play');
        if (prismPlayBtn) {
            prismPlayBtn.textContent = '▶ PLAY';
        }
        const hudEl = document.getElementById('prism-vinyl-hud');
        if (hudEl) {
            const res = bridgeState.vinylResult;
            hudEl.textContent = res ? `${res.chords.length} SEGMENTE BEREIT` : 'KEIN VINYL-ARRAY';
        }
        if (typeof root.setTelemetryState === 'function') {
            root.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
        }
    }

    function startVinylPlatterSpin() {
        if (typeof root.startVinylPlatterSpin === 'function') {
            root.startVinylPlatterSpin();
            return;
        }
        const canvas = document.getElementById('vinyl-canvas');
        if (canvas) {
            let angle = root.vinylRotationAngle || 0;
            if (root.vinylSpinOutReq) {
                root.cancelAnimationFrame(root.vinylSpinOutReq);
                root.vinylSpinOutReq = null;
            }
            if (root.vinylRotationInterval) clearInterval(root.vinylRotationInterval);
            root.vinylRotationLastTime = performance.now();
            root.vinylRotationInterval = setInterval(() => {
                const rpm = parseFloat((document.getElementById('range_vinyl_speed') || {}).value || 33);
                const now = performance.now();
                const delta = now - root.vinylRotationLastTime;
                root.vinylRotationLastTime = now;
                const degPerMs = (rpm * 360) / 60000;
                angle += degPerMs * delta;
                root.vinylRotationAngle = angle;
                canvas.style.transform = `rotate(${angle}deg)`;
            }, 30);
        }
        if (typeof root.startVinylDotAnimation === 'function') {
            root.startVinylDotAnimation();
        }
    }

    function startVinylLoop() {
        stopVinylLoop();
        const hudEl = document.getElementById('prism-vinyl-hud');

        function tick() {
            if (bridgeState.activeMode !== 'vinyl' || !root.PrismSynthEngine) {
                bridgeState.vinylRafId = 0;
                return;
            }
            const prog = root.PrismSynthEngine.getProgress();
            root.vinylProgress = prog.progress;

            const res = bridgeState.vinylResult;
            const anchor = res && res.anchors ? res.anchors[prog.chordIndex] : null;
            if (hudEl && anchor) {
                const title = anchor.titel || 'Vinyl';
                hudEl.textContent = `NOW PLAYING: ${title} · ${anchor.chord}`;
            }
            updateMapPlayhead(prog.progress, anchor, 'vinyl', null, prog.chordIndex);

            if (prog.playing) {
                bridgeState.vinylRafId = root.requestAnimationFrame(tick);
            } else {
                bridgeState.vinylRafId = 0;
            }
        }

        bridgeState.vinylRafId = root.requestAnimationFrame(tick);
    }

    function mountVinylPanel() {
        const panel = document.getElementById('vinyl-prism-panel');
        if (!panel) return;
        destroyVinylVisualiser();

        const cfg = bridgeState.vinylConfig;
        panel.innerHTML = `
            <div style="background:#0d0f13; border:1px solid #2b2f36; padding:10px; color:#e5e0d8; font-family:ui-monospace, SFMono-Regular, Menlo, monospace;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; padding-bottom:6px; border-bottom:1px solid #23272e;">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <span style="width:7px; height:7px; background:#FF6600; display:inline-block;"></span>
                        <span style="font-size:11px; font-weight:bold; letter-spacing:0.06em;">[ PRISM VINYL ]</span>
                    </div>
                    <div id="prism-vinyl-hud" style="font-size:11px; font-weight:bold; color:#00BFFF;">BEREIT</div>
                </div>

                <div style="display:flex; flex-wrap:wrap; gap:5px; margin-bottom:7px;" id="prism-vinyl-sounds">
                    ${renderSoundButtons(cfg.sound, 'data-vinyl-prism="1"')}
                </div>

                <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
                    <div style="display:flex; flex-wrap:wrap; gap:5px;" id="prism-vinyl-themes">
                        ${renderThemePills(cfg.theme, 'data-vinyl-prism="1"')}
                    </div>
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:10px; cursor:pointer;">
                        <input type="checkbox" id="prism-vinyl-loop" ${cfg.loop ? 'checked' : ''} style="accent-color:#FF6600;">
                        <span>LOOP</span>
                    </label>
                </div>

                <canvas id="prism-vinyl-canvas" style="width:100%; height:220px; display:block; border:1px solid #262a31; background:#070b10; margin-bottom:8px; cursor:pointer;"></canvas>

                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
                    <button type="button" id="prism-vinyl-play" style="min-width:64px; padding:5px 10px; background:#FF6600; color:#111; border:1px solid #000; font-size:11px; font-weight:bold; cursor:pointer;">▶ PLAY</button>
                    <button type="button" id="prism-vinyl-restart" title="Neustart" style="padding:5px 8px; background:#181c22; color:#e5e0d8; border:1px solid #333; font-size:11px; cursor:pointer;">⏮</button>
                    <input type="range" id="prism-vinyl-seek" min="0" max="36" step="0.05" value="0" style="flex:1; min-width:110px; accent-color:#00BFFF; cursor:pointer;">
                    <span id="prism-vinyl-time" style="font-size:10px; color:#a1a1aa; min-width:74px; text-align:right;">0.0 / 0.0s</span>
                    <button type="button" id="prism-vinyl-midi" title="Prism Vinyl MIDI (.mid) herunterladen" style="padding:5px 8px; background:#181c22; color:#7dffb0; border:1px solid #333; font-size:10px; font-weight:bold; cursor:pointer;">.MID</button>
                </div>
            </div>
        `;

        const canvas = document.getElementById('prism-vinyl-canvas');
        const seekInput = document.getElementById('prism-vinyl-seek');
        const timeEl = document.getElementById('prism-vinyl-time');
        const playBtn = document.getElementById('prism-vinyl-play');
        let isSeeking = false;

        if (canvas && root.PrismVisualiser) {
            const vis = root.PrismVisualiser.mount(canvas, {
                getPlaybackState: () => {
                    if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                        return root.PrismSynthEngine.getPosition();
                    }
                    const res = bridgeState.vinylResult;
                    const count = (res && res.voices && res.voices.length) || 4;
                    const rpm = parseFloat((document.getElementById('range_vinyl_speed') || {}).value || 33);
                    const arrLen = (res && res.kurve && res.kurve.length) || (root.vinylArray && root.vinylArray.length) || 0;
                    const tempo = computeVinylTempo(rpm, count, arrLen);
                    const secPerChord = (60 / tempo.bpm) * tempo.beatsPerChord;
                    const timeline = (root.PrismChordEngine && typeof root.PrismChordEngine.computeTimeline === 'function')
                        ? root.PrismChordEngine.computeTimeline(count, secPerChord * count, res && res.weights)
                        : null;
                    return {
                        currentTime: 0,
                        totalDuration: secPerChord * count,
                        secondsPerChord: secPerChord,
                        chordIndex: 0,
                        playing: false,
                        timeline
                    };
                },
                onSeek: targetSec => {
                    if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                        const clamped = root.PrismSynthEngine.seek(targetSec);
                        if (seekInput) seekInput.value = clamped.toFixed(2);
                        root.vinylProgress = root.PrismSynthEngine.getProgress().progress;
                    }
                },
                onFrame: (pb, totalDur) => {
                    if (seekInput && !isSeeking) {
                        seekInput.max = totalDur.toFixed(2);
                        seekInput.value = pb.currentTime.toFixed(2);
                    }
                    if (timeEl) {
                        timeEl.textContent = `${pb.currentTime.toFixed(1)} / ${totalDur.toFixed(1)}s`;
                    }
                    if (playBtn) {
                        playBtn.textContent = (bridgeState.activeMode === 'vinyl' && pb.playing) ? '❚❚ PAUSE' : '▶ PLAY';
                    }
                }
            });
            vis.setTheme(cfg.theme);
            bridgeState.vinylVisualiser = vis;
        }

        const soundWrap = document.getElementById('prism-vinyl-sounds');
        if (soundWrap) {
            soundWrap.addEventListener('click', ev => {
                const btn = ev.target.closest('[data-prism-sound]');
                if (!btn) return;
                cfg.sound = btn.getAttribute('data-prism-sound');
                syncButtonGroup(soundWrap, 'data-prism-sound', cfg.sound, (el, active) => {
                    el.style.borderColor = active ? '#FF6600' : '#333';
                    el.style.background = active ? '#FF6600' : '#14171c';
                    el.style.color = active ? '#111' : '#d4d4d8';
                });
                const waveSel = document.getElementById('sel_vinyl_wave');
                if (waveSel) {
                    const candidate = `prism_${cfg.sound}`;
                    if (Array.from(waveSel.options).some(opt => opt.value === candidate)) {
                        waveSel.value = candidate;
                    }
                }
                if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                    root.PrismSynthEngine.setSound(cfg.sound);
                }
            });
        }

        const themeWrap = document.getElementById('prism-vinyl-themes');
        if (themeWrap) {
            themeWrap.addEventListener('click', ev => {
                const btn = ev.target.closest('[data-prism-theme]');
                if (!btn) return;
                cfg.theme = btn.getAttribute('data-prism-theme');
                syncButtonGroup(themeWrap, 'data-prism-theme', cfg.theme, (el, active) => {
                    el.style.borderColor = active ? '#00BFFF' : '#333';
                    el.style.background = active ? '#1d2733' : '#121418';
                    el.style.color = active ? '#ffffff' : '#a1a1aa';
                });
                if (bridgeState.vinylVisualiser) {
                    bridgeState.vinylVisualiser.setTheme(cfg.theme);
                }
            });
        }

        const loopChk = document.getElementById('prism-vinyl-loop');
        if (loopChk) {
            loopChk.addEventListener('change', () => {
                cfg.loop = loopChk.checked;
                if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                    root.PrismSynthEngine.setLoop(cfg.loop);
                }
            });
        }

        if (playBtn) {
            playBtn.addEventListener('click', () => {
                if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                    const pos = root.PrismSynthEngine.getPosition();
                    if (pos.playing) {
                        if (typeof root.stopAllAudio === 'function') {
                            root.stopAllAudio();
                        }
                        return;
                    }
                }
                void playVinylPrism(root.vinylArray, getVinylSynthSettings());
            });
        }

        const restartBtn = document.getElementById('prism-vinyl-restart');
        if (restartBtn) {
            restartBtn.addEventListener('click', () => {
                root.vinylProgress = 0;
                if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                    root.PrismSynthEngine.seek(0);
                    if (!root.PrismSynthEngine.getPosition().playing) {
                        void playVinylPrism(root.vinylArray, getVinylSynthSettings());
                    }
                } else {
                    void playVinylPrism(root.vinylArray, getVinylSynthSettings());
                }
            });
        }

        if (seekInput) {
            seekInput.addEventListener('pointerdown', () => { isSeeking = true; });
            seekInput.addEventListener('pointerup', () => { isSeeking = false; });
            seekInput.addEventListener('change', () => { isSeeking = false; });
            seekInput.addEventListener('input', () => {
                if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine) {
                    root.PrismSynthEngine.seek(parseFloat(seekInput.value));
                    root.vinylProgress = root.PrismSynthEngine.getProgress().progress;
                }
            });
        }

        const midiBtn = document.getElementById('prism-vinyl-midi');
        if (midiBtn) {
            midiBtn.addEventListener('click', () => {
                if (bridgeState.activeMode !== 'vinyl' && bridgeState.vinylResult && root.PrismSynthEngine) {
                    if (root.PrismSynthEngine.getPosition().playing) {
                        if (typeof root.stopAllAudio === 'function') root.stopAllAudio();
                        else root.PrismSynthEngine.stop();
                    }
                    const rpm = parseFloat((document.getElementById('range_vinyl_speed') || {}).value || 33);
                    const arrLen = (bridgeState.vinylResult.kurve && bridgeState.vinylResult.kurve.length) || (root.vinylArray && root.vinylArray.length) || 0;
                    const tempo = computeVinylTempo(rpm, bridgeState.vinylResult.chords.length, arrLen);
                    root.PrismSynthEngine.setProgression(bridgeState.vinylResult.chords, bridgeState.vinylResult.voices, bridgeState.vinylResult.weights);
                    root.PrismSynthEngine.setTempo(tempo.bpm, tempo.beatsPerChord);
                }
                downloadPrismMidi('prism-vinyl.mid', null);
            });
        }
    }

    function refreshVinylPrism() {
        if (!Array.isArray(root.vinylArray) || root.vinylArray.length === 0) {
            bridgeState.vinylResult = null;
            const hudEl = document.getElementById('prism-vinyl-hud');
            if (hudEl) hudEl.textContent = 'BITTE ZUERST VINYL GENERIEREN';
            return;
        }
        const result = computeVinylHarmony(root.vinylArray, getVinylSynthSettings());
        if (!result) return;

        const hudEl = document.getElementById('prism-vinyl-hud');
        const rpm = parseFloat((document.getElementById('range_vinyl_speed') || {}).value || 33);
        const tempo = computeVinylTempo(rpm, result.chords.length, result.kurve ? result.kurve.length : 0);
        if (hudEl && bridgeState.activeMode !== 'vinyl') {
            hudEl.textContent = `${result.chords.length} BILDER · ${Math.round(tempo.vinylDurationSec)}s`;
        }
        if (bridgeState.vinylVisualiser) {
            bridgeState.vinylVisualiser.setData(result.chords, result.voices, result.kurve, result.anchors);
        }

        if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine && root.PrismSynthEngine.getPosition().playing) {
            root.PrismSynthEngine.setTempo(tempo.bpm, tempo.beatsPerChord);
            root.PrismSynthEngine.setProgression(result.chords, result.voices, result.weights);
            syncMapMarkers(result, 'vinyl', null);
        }
    }

    function toggleVinylPrism() {
        const panel = document.getElementById('vinyl-prism-panel');
        const btn = document.getElementById('btn-vinyl-prism-toggle');
        if (!panel) return;

        bridgeState.vinylOpen = !bridgeState.vinylOpen;
        if (btn) {
            btn.style.background = bridgeState.vinylOpen ? '#FF6600' : '';
            btn.style.color = bridgeState.vinylOpen ? '#1a1a1a' : '';
        }

        const waveSel = document.getElementById('sel_vinyl_wave');
        if (bridgeState.vinylOpen) {
            if (waveSel && !String(waveSel.value || '').startsWith('prism_')) {
                bridgeState.prevVinylWave = waveSel.value;
                const candidate = `prism_${bridgeState.vinylConfig.sound}`;
                if (Array.from(waveSel.options).some(opt => opt.value === candidate)) {
                    waveSel.value = candidate;
                }
            }
            panel.style.display = 'block';
            mountVinylPanel();
            refreshVinylPrism();
        } else {
            if (waveSel && String(waveSel.value || '').startsWith('prism_') && bridgeState.prevVinylWave) {
                waveSel.value = bridgeState.prevVinylWave;
                bridgeState.prevVinylWave = null;
            }
            panel.style.display = 'none';
            destroyVinylVisualiser();
            if (bridgeState.activeMode === 'vinyl') {
                if (typeof root.stopAllAudio === 'function') {
                    root.stopAllAudio();
                }
            }
        }
    }

    async function playVinylPrism(vinylArray, synthSettings) {
        let arr = Array.isArray(vinylArray) && vinylArray.length ? vinylArray : root.vinylArray;
        if ((!arr || arr.length === 0) && typeof root.generateVinyl === 'function' && Array.isArray(root.panoramenDaten) && root.panoramenDaten.length > 0) {
            const hudEl = document.getElementById('prism-vinyl-hud');
            if (hudEl) hudEl.textContent = 'GENERIERE VINYL-DATEN…';
            await root.generateVinyl();
            arr = root.vinylArray;
        }
        if (!arr || arr.length === 0) {
            alert('Bitte generiere zuerst das Vinyl-Array!');
            return;
        }
        if (!root.PrismChordEngine || !root.PrismSynthEngine) return;

        const settings = synthSettings || getVinylSynthSettings();
        const wave = String(settings.wave || '');
        if (wave.startsWith('prism_')) {
            const picked = wave.slice(6);
            if (root.PrismSynthEngine.SOUNDS.some(s => s.id === picked)) {
                bridgeState.vinylConfig.sound = picked;
            }
        }

        try {
            stopAudioSafelyForPrism();

            const actx = typeof root.unlockAudioSynchronously === 'function' ? root.unlockAudioSynchronously() : null;
            const result = computeVinylHarmony(arr, settings);
            if (!result || !result.voices || !result.voices.length) return;

            const rpm = parseFloat((document.getElementById('range_vinyl_speed') || {}).value || 33);
            const tempo = computeVinylTempo(rpm, result.chords.length, arr.length);

            bridgeState.activeMode = 'vinyl';
            bridgeState.activePanoId = null;

            root.vinylAudioState = {
                isPrism: true,
                actx,
                synthSettings: settings,
                rpm
            };

            if (bridgeState.vinylVisualiser) {
                bridgeState.vinylVisualiser.setData(result.chords, result.voices, result.kurve, result.anchors);
            }

            const soundWrap = document.getElementById('prism-vinyl-sounds');
            if (soundWrap) {
                syncButtonGroup(soundWrap, 'data-prism-sound', bridgeState.vinylConfig.sound, (el, active) => {
                    el.style.borderColor = active ? '#FF6600' : '#333';
                    el.style.background = active ? '#FF6600' : '#14171c';
                    el.style.color = active ? '#111' : '#d4d4d8';
                });
            }

            root.PrismSynthEngine.setLoop(bridgeState.vinylConfig.loop);
            root.PrismSynthEngine.setSound(bridgeState.vinylConfig.sound);
            root.PrismSynthEngine.setTempo(tempo.bpm, tempo.beatsPerChord);
            root.PrismSynthEngine.setProgression(result.chords, result.voices, result.weights);
            root.PrismSynthEngine.setCallbacks({
                onChordChange: chordIdx => {
                    const anchor = result.anchors && result.anchors[chordIdx];
                    const prog = root.PrismSynthEngine.getProgress();
                    updateMapPlayhead(prog.progress, anchor, 'vinyl', null, chordIdx);
                },
                onComplete: () => {
                    bridgeState.activeMode = null;
                    clearMapVisuals();
                    resetVinylPlaybackUI();
                }
            });

            syncMapMarkers(result, 'vinyl', null);

            root.vinylIsPlaying = true;
            root.isPlayingJodelVinyl = false;
            const btnPlay = document.getElementById('btn-vinyl-play');
            if (btnPlay) {
                btnPlay.style.background = '#FF6600';
                btnPlay.style.color = '#1a1a1a';
            }
            startVinylPlatterSpin();

            if (typeof root.setTelemetryState === 'function') {
                root.setTelemetryState('STATUS: PLAYING // PRISM VINYL', 'ENGINE: PRISM STUDIO');
            }

            const actualTotalDur = (60 / tempo.bpm) * tempo.beatsPerChord * Math.max(1, result.chords.length);
            const startOffset = (root.vinylProgress > 0 && root.vinylProgress < 0.98)
                ? root.vinylProgress * actualTotalDur
                : 0;
            await root.PrismSynthEngine.play(startOffset);
            startVinylLoop();
        } catch (err) {
            console.error('Prism Vinyl playback error:', err);
            bridgeState.activeMode = null;
            clearMapVisuals();
            resetVinylPlaybackUI();
            if (typeof root.alert === 'function') {
                root.alert('Prism Vinyl Fehler: ' + (err && err.message ? err.message : err));
            }
        }
    }

    function updateVinylSpeed(newRPM) {
        if (bridgeState.activeMode !== 'vinyl' || !root.PrismSynthEngine) return;
        const rpm = Math.max(1, parseFloat(newRPM) || 33);
        const count = (bridgeState.vinylResult && bridgeState.vinylResult.chords.length) || 4;
        const arrLen = (bridgeState.vinylResult && bridgeState.vinylResult.kurve && bridgeState.vinylResult.kurve.length)
            || (root.vinylArray && root.vinylArray.length)
            || 0;
        const tempo = computeVinylTempo(rpm, count, arrLen);
        root.PrismSynthEngine.setTempo(tempo.bpm, tempo.beatsPerChord);
        if (root.vinylAudioState) {
            root.vinylAudioState.rpm = rpm;
        }
    }

    function onVinylGenerated() {
        const waveSel = document.getElementById('sel_vinyl_wave');
        const wave = waveSel ? String(waveSel.value || '') : '';
        if (wave.startsWith('prism_')) {
            const picked = wave.slice(6);
            if (root.PrismSynthEngine && root.PrismSynthEngine.SOUNDS.some(s => s.id === picked)) {
                bridgeState.vinylConfig.sound = picked;
            }
            if (!bridgeState.vinylOpen) {
                const panel = document.getElementById('vinyl-prism-panel');
                const btn = document.getElementById('btn-vinyl-prism-toggle');
                if (panel) {
                    bridgeState.vinylOpen = true;
                    panel.style.display = 'block';
                    if (btn) {
                        btn.style.background = '#FF6600';
                        btn.style.color = '#1a1a1a';
                    }
                    mountVinylPanel();
                }
            }
            const soundWrap = document.getElementById('prism-vinyl-sounds');
            if (soundWrap) {
                syncButtonGroup(soundWrap, 'data-prism-sound', bridgeState.vinylConfig.sound, (el, active) => {
                    el.style.borderColor = active ? '#FF6600' : '#333';
                    el.style.background = active ? '#FF6600' : '#14171c';
                    el.style.color = active ? '#111' : '#d4d4d8';
                });
            }
            if (bridgeState.activeMode === 'vinyl' && root.PrismSynthEngine && root.PrismSynthEngine.getPosition().playing) {
                root.PrismSynthEngine.setSound(bridgeState.vinylConfig.sound);
            }
        }
        if (bridgeState.vinylOpen) {
            refreshVinylPrism();
        } else {
            bridgeState.vinylResult = null;
        }
    }

    // -----------------------------------------------------------------------
    // 6. Lifecycle Hooks für ui.js & audio.js
    // -----------------------------------------------------------------------
    function onDrawLines(panoId) {
        if (bridgeState.panoOpen[String(panoId)]) {
            refreshPanoPrism(panoId);
        } else {
            renderImageOverlay(panoId);
        }
    }

    function onSynthParamChange(panoId) {
        if (bridgeState.panoOpen[String(panoId)]) {
            refreshPanoPrism(panoId);
        }
    }

    function onClosePano() {
        stopPanoOverlayLoop();
        Object.keys(bridgeState.panoVisualisers).forEach(destroyPanoVisualiser);
        bridgeState.panoOpen = {};
        if (bridgeState.activeMode === 'pano') {
            if (root.PrismSynthEngine) root.PrismSynthEngine.stop();
            bridgeState.activeMode = null;
            bridgeState.activePanoId = null;
            clearMapVisuals();
        }
    }

    function onTabSwitch(tabName) {
        if (tabName === 'synth' && root.currentOpenPano) {
            setTimeout(() => renderImageOverlay(root.currentOpenPano.id), 40);
        }
        if (tabName === 'rec' && bridgeState.vinylOpen) {
            setTimeout(refreshVinylPrism, 40);
        }
    }

    function onStopAll() {
        if (bridgeState._prismStarting) return;
        stopPanoOverlayLoop();
        stopVinylLoop();
        if (root.PrismSynthEngine) {
            root.PrismSynthEngine.stop();
        }
        const prevPanoId = bridgeState.activeMode === 'pano' ? bridgeState.activePanoId : null;
        bridgeState.activeMode = null;
        bridgeState.activePanoId = null;
        clearMapVisuals();
        if (prevPanoId) {
            renderImageOverlay(prevPanoId);
        }
        const btnPlay = document.getElementById('btn-vinyl-play');
        if (btnPlay) {
            btnPlay.style.background = '';
            btnPlay.style.color = '';
        }
        const prismPlayBtn = document.getElementById('prism-vinyl-play');
        if (prismPlayBtn) {
            prismPlayBtn.textContent = '▶ PLAY';
        }
    }

    const api = {
        renderImageOverlay,
        syncMapMarkers,
        updateMapPlayhead,
        clearMapVisuals,
        isPanoOpen,
        isVinylOpen: () => !!bridgeState.vinylOpen,
        onBeforePanoRerender,
        togglePanoPrism,
        mountPanoPanel,
        refreshPanoPrism,
        togglePlayPanoPrism,
        toggleVinylPrism,
        playVinylPrism,
        updateVinylSpeed,
        onVinylGenerated,
        onDrawLines,
        onSynthParamChange,
        onClosePano,
        onTabSwitch,
        onStopAll
    };

    Object.defineProperty(api, '_prismStarting', {
        get: () => bridgeState._prismStarting,
        set: v => { bridgeState._prismStarting = !!v; },
        enumerable: true
    });

    root.PrismAppBridge = api;
})(window);
