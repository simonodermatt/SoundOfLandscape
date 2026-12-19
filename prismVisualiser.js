/**
 * prismVisualiser.js
 * ---------------------------------------------------------------------------
 * Glowing 2D-Canvas Voice-Lines Visualiser (Prism Synth Studio Style)
 * im Alpine-Theme mit Smoothstep-Kurven, Playhead-Orbs,
 * Schimmer-Partikeln, Noten-Labels und optionaler Panorama-Silhouette.
 * ---------------------------------------------------------------------------
 */
(function(root) {
    'use strict';

    const THEMES = {
        alpine: {
            id: 'alpine',
            name: 'Alpine',
            stage: '#162432',
            stageDeep: '#070b10',
            foreground: '#e5e0d8',
            voices: ['#ffffff', '#00BFFF', '#FF6600', '#7dffb0', '#f7d77a']
        }
    };

    const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

    function mount(canvas, options) {
        if (!canvas) throw new Error('Canvas-Element fehlt');
        const ctx = canvas.getContext('2d');
        const opts = options || {};

        let state = {
            chords: ['G', 'B', 'C', 'Cm'],
            voices: [[71, 67, 62, 59, 43], [71, 66, 63, 59, 47], [72, 67, 64, 60, 48], [72, 67, 63, 60, 48]],
            theme: THEMES.alpine,
            panoramaCurve: null,
            anchors: null,
            getPlaybackState: opts.getPlaybackState || (() => ({ currentTime: 0, totalDuration: 10.67, secondsPerChord: 2.67, playing: false })),
            onSeek: opts.onSeek || null,
            onFrame: opts.onFrame || null
        };

        let rafId = 0;
        let lastFrameTs = 0;
        let wasConnected = Boolean(canvas.isConnected);
        const reducedMotion = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

        function setTheme(themeId) {
            state.theme = THEMES[themeId] || THEMES.alpine;
        }

        function setData(chords, voices, panoramaCurve, anchors) {
            if (Array.isArray(chords)) state.chords = chords.slice();
            if (Array.isArray(voices) && voices.length > 0) state.voices = voices.map(v => v.slice());
            state.panoramaCurve = Array.isArray(panoramaCurve) && panoramaCurve.length > 2 ? panoramaCurve : null;
            state.anchors = Array.isArray(anchors) && anchors.length > 0 ? anchors.slice() : null;
        }

        function drawPanoramaBackdrop(w, h, pb, ts) {
            const curve = state.panoramaCurve;
            if (!curve || curve.length < 3) return;
            const getCurveY = pt => {
                if (typeof pt === 'number') return pt;
                if (pt && pt.y !== undefined && Number.isFinite(Number(pt.y))) return Number(pt.y);
                return Number((pt && pt.rawY) || 0);
            };
            // minY / maxY über die gesamte Kurve berechnen (damit scharfe Gipfel nicht durch Downsampling verloren gehen)
            let minY = Infinity;
            let maxY = -Infinity;
            for (let i = 0; i < curve.length; i++) {
                const y = getCurveY(curve[i]);
                if (Number.isFinite(y)) {
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
            const step = Math.max(1, Math.floor(curve.length / 400));
            const ys = [];
            for (let i = 0; i < curve.length; i += step) {
                const y = getCurveY(curve[i]);
                if (Number.isFinite(y)) ys.push(y);
            }
            if (curve.length > 1) {
                const lastY = getCurveY(curve[curve.length - 1]);
                if (Number.isFinite(lastY)) ys[ys.length - 1] = lastY;
            }
            if (ys.length < 2 || !Number.isFinite(minY) || !Number.isFinite(maxY)) return;
            const span = (maxY - minY) || 1;
            const silhouetteYAtNorm = normX => {
                const idx = Math.max(0, Math.min(ys.length - 1, Math.round(normX * (ys.length - 1))));
                const norm = (maxY - ys[idx]) / span;
                return h - 18 - norm * (h * 0.28);
            };

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(0, h);
            for (let i = 0; i < ys.length; i++) {
                const x = (i / (ys.length - 1)) * w;
                const norm = (maxY - ys[i]) / span;
                const y = h - 18 - norm * (h * 0.28);
                ctx.lineTo(x, y);
            }
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fillStyle = state.theme.foreground;
            ctx.globalAlpha = 0.06;
            ctx.fill();

            if (Array.isArray(state.anchors) && state.anchors.length > 0) {
                const activeIdx = pb && Number.isFinite(pb.chordIndex) ? pb.chordIndex : -1;
                const pulse = reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin((ts || 0) / 180));

                for (let i = 0; i < state.anchors.length; i++) {
                    const anchor = state.anchors[i];
                    if (!anchor) continue;
                    const xNorm = Number.isFinite(anchor.xNorm)
                        ? Math.max(0, Math.min(1, anchor.xNorm))
                        : (state.anchors.length > 1 ? i / (state.anchors.length - 1) : 0.5);
                    const ax = xNorm * w;
                    const anchorNormY = Number.isFinite(anchor.hoehe)
                        ? Math.max(0, Math.min(1, anchor.hoehe / 100))
                        : null;
                    const ay = anchorNormY !== null
                        ? (h - 18 - anchorNormY * (h * 0.28))
                        : silhouetteYAtNorm(xNorm);
                    const color = anchor.kind === 'peak' ? '#FFD700' : '#00BFFF';
                    const isActive = i === activeIdx;

                    // Dezente vertikale Segment-Markierung
                    ctx.save();
                    ctx.strokeStyle = state.theme.foreground;
                    ctx.globalAlpha = isActive ? 0.28 : 0.12;
                    ctx.lineWidth = isActive ? 1.5 : 1;
                    ctx.setLineDash([3, 4]);
                    ctx.beginPath();
                    ctx.moveTo(ax, ay);
                    ctx.lineTo(ax, h - 18);
                    ctx.stroke();
                    ctx.restore();

                    if (isActive) {
                        ctx.save();
                        ctx.strokeStyle = color;
                        ctx.lineWidth = 2;
                        ctx.shadowColor = color;
                        ctx.shadowBlur = 12;
                        ctx.globalAlpha = 0.55 + pulse * 0.35;
                        ctx.beginPath();
                        ctx.arc(ax, ay, 7 + pulse * 4, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.restore();
                    }

                    ctx.save();
                    ctx.fillStyle = color;
                    ctx.shadowColor = color;
                    ctx.shadowBlur = isActive ? 14 : 6;
                    ctx.globalAlpha = isActive ? 1 : 0.85;
                    ctx.beginPath();
                    ctx.arc(ax, ay, isActive ? 4.5 : 3.2, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                }
            }
            ctx.restore();
        }

        function render(ts) {
            if (canvas.isConnected) {
                wasConnected = true;
            } else if (wasConnected) {
                rafId = 0;
                canvas.removeEventListener('pointerdown', handlePointerDown);
                return;
            }
            rafId = root.requestAnimationFrame(render);
            const minInterval = reducedMotion ? 100 : 22;
            if (ts - lastFrameTs < minInterval) return;
            lastFrameTs = ts;

            const dpr = Math.min(root.devicePixelRatio || 1, 2);
            const w = canvas.clientWidth;
            const h = canvas.clientHeight;
            if (!w || !h) return;

            const targetW = Math.round(w * dpr);
            const targetH = Math.round(h * dpr);
            if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const pb = state.getPlaybackState();
            const chordCount = Math.max(1, state.voices.length);
            const secPerChord = pb.secondsPerChord || (10.67 / chordCount);
            const tl = (pb && pb.timeline && Array.isArray(pb.timeline.chordStarts) && pb.timeline.chordStarts.length === chordCount && pb.timeline.totalDuration > 0)
                ? pb.timeline
                : null;
            const totalDur = tl ? tl.totalDuration : (secPerChord * chordCount);
            const z = Number.isFinite(pb.currentTime) ? pb.currentTime : 0;
            const playing = !!pb.playing;

            const flatNotes = state.voices.flat();
            const minNote = (flatNotes.length ? Math.min(...flatNotes) : 40) - 2;
            const maxNote = (flatNotes.length ? Math.max(...flatNotes) : 76) + 3;
            const noteSpan = Math.max(12, maxNote - minNote);

            const playheadX = w * 0.35;
            const pxPerSec = Math.max(95, Math.min(250, w * 0.32)) / secPerChord;
            const topPad = 42;
            const bottomPad = 24;
            const usableH = Math.max(80, h - topPad - bottomPad);
            const noteToY = midi => (h - bottomPad) - ((midi - minNote) / noteSpan) * usableH;

            // 1. Radialer Hintergrund
            const bg = ctx.createRadialGradient(w * 0.45, h * 0.4, 0, w * 0.5, h * 0.5, w * 0.85);
            bg.addColorStop(0, state.theme.stage);
            bg.addColorStop(1, state.theme.stageDeep);
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h);

            // Optionale Berg-Silhouette bei Panorama-Daten
            drawPanoramaBackdrop(w, h, pb, ts);

            // 2. Horizontale Oktav-Linien
            ctx.font = '11px ui-sans-serif, system-ui, -apple-system, sans-serif';
            ctx.strokeStyle = state.theme.foreground;
            ctx.fillStyle = state.theme.foreground;
            ctx.globalAlpha = 0.1;
            ctx.lineWidth = 1;
            for (let m = Math.ceil(minNote / 12) * 12; m < maxNote; m += 12) {
                const y = noteToY(m);
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(w, y);
                ctx.stroke();
            }

            // 3. Vertikale Akkord-Taktstriche & Akkordnamen (oben klar lesbar)
            const tMin = z - playheadX / pxPerSec;
            const tMax = z + (w - playheadX) / pxPerSec;
            const activeChordIdx = pb && Number.isFinite(pb.chordIndex) ? pb.chordIndex : -1;
            const drawBarLabel = (barX, chordIdx, maxChars) => {
                const isActive = chordIdx === activeChordIdx;
                const chordName = String(state.chords[chordIdx] || '');
                const anchor = state.anchors && state.anchors[chordIdx];
                const rawAnchorLabel = (anchor && anchor.label) ? String(anchor.label) : '';
                const sepIdx = rawAnchorLabel.indexOf(' · ');
                const titlePart = sepIdx > 0 ? rawAnchorLabel.slice(0, sepIdx) : '';

                ctx.fillStyle = isActive ? '#FFD700' : state.theme.foreground;
                ctx.globalAlpha = isActive ? 0.95 : 0.62;
                ctx.font = 'bold 12px ui-sans-serif, system-ui, -apple-system, sans-serif';
                ctx.fillText(chordName || rawAnchorLabel, barX + 6, 19);

                if (titlePart) {
                    const shortTitle = titlePart.length > maxChars
                        ? titlePart.slice(0, Math.max(2, maxChars - 1)) + '…'
                        : titlePart;
                    ctx.fillStyle = state.theme.foreground;
                    ctx.globalAlpha = isActive ? 0.68 : 0.4;
                    ctx.font = '9.5px ui-sans-serif, system-ui, -apple-system, sans-serif';
                    ctx.fillText(shortTitle, barX + 6, 32);
                }
                ctx.strokeStyle = state.theme.foreground;
                ctx.globalAlpha = 0.28;
            };

            if (tl) {
                const minCycle = Math.floor(tMin / totalDur);
                const maxCycle = Math.ceil(tMax / totalDur);
                let lastLabelX = -Infinity;
                for (let cycle = minCycle; cycle <= maxCycle; cycle++) {
                    for (let i = 0; i < chordCount; i++) {
                        const barTime = cycle * totalDur + tl.chordStarts[i];
                        if (barTime < tMin - 0.5 || barTime > tMax + 0.5) continue;
                        const barX = playheadX + (barTime - z) * pxPerSec;
                        ctx.globalAlpha = 0.28;
                        ctx.beginPath();
                        ctx.moveTo(barX, topPad - 4);
                        ctx.lineTo(barX, h - bottomPad);
                        ctx.stroke();

                        if (chordCount <= 16 || (barX - lastLabelX >= 52)) {
                            const durPx = (tl.chordDurations[i] || secPerChord) * pxPerSec;
                            const maxChars = chordCount > 16 ? 14 : Math.max(7, Math.floor((durPx - 12) / 6));
                            drawBarLabel(barX, i, maxChars);
                            lastLabelX = barX;
                        }
                    }
                }
            } else {
                const startBar = Math.floor(tMin / secPerChord);
                const endBar = Math.ceil(tMax / secPerChord);
                const maxLabelChars = Math.max(7, Math.floor((secPerChord * pxPerSec - 12) / 6));
                let lastLabelX = -Infinity;
                for (let b = startBar; b <= endBar; b++) {
                    const barX = playheadX + (b * secPerChord - z) * pxPerSec;
                    ctx.globalAlpha = 0.28;
                    ctx.beginPath();
                    ctx.moveTo(barX, topPad - 4);
                    ctx.lineTo(barX, h - bottomPad);
                    ctx.stroke();
                    const chordIdx = ((b % chordCount) + chordCount) % chordCount;
                    if (chordCount <= 16 || (barX - lastLabelX >= 52)) {
                        drawBarLabel(barX, chordIdx, maxLabelChars);
                        lastLabelX = barX;
                    }
                }
            }

            // Dezente Playhead-Linie
            ctx.globalAlpha = 0.2;
            ctx.beginPath();
            ctx.moveTo(playheadX, 6);
            ctx.lineTo(playheadX, h - 14);
            ctx.stroke();

            // 4. Fünf leuchtende Voice-Linien (Bass hinten, Top-Stimme vorne)
            ctx.globalAlpha = 1;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            const sampleFn = root.PrismChordEngine && root.PrismChordEngine.sampleVoiceMidi;
            const voiceLabels = [];
            for (let v = 4; v >= 0; v--) {
                const color = state.theme.voices[v] || state.theme.foreground;
                ctx.beginPath();
                for (let x = -3; x <= w + 3; x += 3) {
                    const tAtX = z + (x - playheadX) / pxPerSec;
                    const midiAtX = sampleFn
                        ? sampleFn(state.voices, v, tAtX, secPerChord, tl)
                        : 60;
                    const y = noteToY(midiAtX);
                    if (x === -3) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                ctx.strokeStyle = color;
                ctx.lineWidth = 2.5;
                ctx.shadowColor = color;
                ctx.shadowBlur = 8;
                ctx.stroke();

                // Playhead-Orb
                const currentMidi = sampleFn ? sampleFn(state.voices, v, z, secPerChord, tl) : 60;
                const orbY = noteToY(currentMidi);
                ctx.fillStyle = color;
                ctx.shadowBlur = 16;
                ctx.beginPath();
                ctx.arc(playheadX, orbY, 5.5, 0, Math.PI * 2);
                ctx.fill();

                // Schimmer-Partikel während Playback
                if (playing && !reducedMotion) {
                    for (let p = 0; p < 4; p++) {
                        ctx.globalAlpha = (1 - p / 4) * 0.5;
                        ctx.beginPath();
                        ctx.arc(
                            playheadX - 9 - p * 8,
                            orbY + Math.sin(ts / 160 + p + v) * 4,
                            1.6,
                            0,
                            Math.PI * 2
                        );
                        ctx.fill();
                    }
                }

                const rounded = Math.round(currentMidi);
                const noteStr = `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
                voiceLabels.push({ noteStr, y: orbY - 5, color });
            }

            // Live-Notennamen sauber ohne Überlappung (z.B. bei Halbton-Abstand G5 / F#5)
            voiceLabels.sort((a, b) => a.y - b.y);
            const minLabelGap = 13;
            for (let i = 1; i < voiceLabels.length; i++) {
                if (voiceLabels[i].y - voiceLabels[i - 1].y < minLabelGap) {
                    voiceLabels[i].y = voiceLabels[i - 1].y + minLabelGap;
                }
            }
            const maxLabelY = h - 10;
            if (voiceLabels.length > 0 && voiceLabels[voiceLabels.length - 1].y > maxLabelY) {
                const shift = voiceLabels[voiceLabels.length - 1].y - maxLabelY;
                voiceLabels.forEach(l => { l.y -= shift; });
            }
            ctx.globalAlpha = 1;
            ctx.shadowBlur = 0;
            ctx.font = 'bold 11.5px ui-sans-serif, system-ui, -apple-system, sans-serif';
            voiceLabels.forEach(l => {
                ctx.fillStyle = l.color;
                ctx.fillText(l.noteStr, playheadX + 13, Math.max(topPad + 6, l.y));
            });

            ctx.shadowBlur = 0;
            ctx.globalAlpha = 1;

            if (typeof state.onFrame === 'function') {
                state.onFrame(pb, totalDur);
            }
        }

        // Interaktives Klicken auf den Canvas zum Seeken
        function handlePointerDown(ev) {
            if (typeof state.onSeek !== 'function') return;
            const rect = canvas.getBoundingClientRect();
            const clickX = ev.clientX - rect.left;
            const pb = state.getPlaybackState();
            const chordCount = Math.max(1, state.voices.length);
            const secPerChord = pb.secondsPerChord || (10.67 / chordCount);
            const playheadX = rect.width * 0.35;
            const pxPerSec = Math.max(95, Math.min(250, rect.width * 0.32)) / secPerChord;
            const deltaSec = (clickX - playheadX) / pxPerSec;
            state.onSeek((pb.currentTime || 0) + deltaSec);
        }

        canvas.addEventListener('pointerdown', handlePointerDown);
        rafId = root.requestAnimationFrame(render);

        return {
            setTheme,
            setData,
            destroy() {
                if (rafId) root.cancelAnimationFrame(rafId);
                canvas.removeEventListener('pointerdown', handlePointerDown);
            }
        };
    }

    root.PrismVisualiser = {
        THEMES,
        mount
    };
})(window);
