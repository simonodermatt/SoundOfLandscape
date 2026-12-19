// exporter.js - WAV PCM Encoder, Live REC DUB, OfflineAudioContext Render & Standard MIDI File (.mid) Export

(function(root) {
    'use strict';

    const FALLBACK_SCALES = {
        major: [2, 2, 1, 2, 2, 2, 1],
        minor: [2, 1, 2, 2, 1, 2, 2],
        lydian: [2, 2, 2, 1, 2, 2, 1],
        dorian: [2, 1, 2, 2, 2, 1, 2],
        pentatonic: [2, 2, 3, 2, 3],
        hirajoshi: [2, 1, 4, 1, 4]
    };

    let recState = {
        active: false,
        ctx: null,
        tapNode: null,
        processor: null,
        muteSink: null,
        chunksL: [],
        chunksR: []
    };

    function slugify(str) {
        return String(str || 'sound-of-landscape')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'sound-of-landscape';
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            try { document.body.removeChild(a); } catch (_) {}
            URL.revokeObjectURL(url);
        }, 1000);
    }

    function getScaleFreqs(scaleName, octaves) {
        if (typeof root.generateScale === 'function') {
            return root.generateScale(scaleName, octaves);
        }
        const scaleTable = root.scales || FALLBACK_SCALES;
        const intervals = scaleTable[scaleName] || scaleTable.major;
        const freqs = [130.81];
        let currentFreq = 130.81;
        const octCount = Math.max(1, parseInt(octaves, 10) || 3);
        for (let o = 0; o < octCount; o++) {
            for (let i = 0; i < intervals.length; i++) {
                currentFreq = currentFreq * Math.pow(2, intervals[i] / 12);
                freqs.push(currentFreq);
            }
        }
        return freqs;
    }

    function toMidiPitch(freq) {
        if (typeof root.freqToMidiPitch === 'function') {
            return root.freqToMidiPitch(freq);
        }
        if (!freq || freq <= 0) return 60;
        return Math.max(0, Math.min(127, Math.round(12 * Math.log2(freq / 440) + 69)));
    }

    function normalizePanoData(raw) {
        if (!raw) return null;
        if (Array.isArray(raw.kurve_y) && raw.kurve_y.length > 0) {
            return raw;
        }
        if (raw.kurve_y_array) {
            const parsed = typeof raw.kurve_y_array === 'string'
                ? JSON.parse(raw.kurve_y_array)
                : raw.kurve_y_array;
            if (Array.isArray(parsed) && parsed.length > 0) {
                const ys = parsed.map(pt => (typeof pt === 'number'
                    ? pt
                    : ((pt && pt.y !== undefined && Number.isFinite(Number(pt.y))) ? Number(pt.y) : Number((pt && pt.rawY) || 0))));
                return {
                    bild_breite: raw.bild_breite || ys.length,
                    bild_hoehe: raw.bild_hoehe || Math.max(...ys, 1),
                    kurve_y: ys
                };
            }
        }
        return null;
    }

    async function ensurePanoDaten(panoId) {
        if (root.panoDataCache && root.panoDataCache[panoId]) {
            const normalized = normalizePanoData(root.panoDataCache[panoId]);
            if (normalized) return normalized;
        }
        const pano = (root.panoramenDaten || []).find(p => String(p.id) === String(panoId));
        if (!pano) return null;

        const rawArray = pano.arrayUrl || pano.array_url;
        if (rawArray) {
            let parsed = null;
            if (typeof rawArray === 'string' && (rawArray.trim().startsWith('{') || rawArray.trim().startsWith('['))) {
                parsed = JSON.parse(rawArray);
            } else if (typeof rawArray === 'object') {
                parsed = rawArray;
            } else {
                const res = await fetch(rawArray);
                if (res.ok) parsed = await res.json();
            }
            if (parsed) {
                root.panoDataCache = root.panoDataCache || {};
                root.panoDataCache[panoId] = parsed;
                return normalizePanoData(parsed);
            }
        }
        return null;
    }

    function getPanoSynthSettings(panoId) {
        const stored = root.activeSynth && root.activeSynth[panoId];
        if (stored) {
            const intOr = (v, fb) => (v !== undefined && v !== null && v !== '' && !Number.isNaN(parseInt(v, 10))) ? parseInt(v, 10) : fb;
            const floatOr = (v, fb) => (v !== undefined && v !== null && v !== '' && Number.isFinite(parseFloat(v))) ? parseFloat(v) : fb;
            return {
                peaks: intOr(stored.peaks, 4),
                valleys: intOr(stored.valleys, 2),
                spacing: intOr(stored.spacing, 35),
                sensibilitaet: intOr(stored.sensibilitaet, 0),
                gridLines: intOr(stored.gridLines, 5),
                mode: (stored.mode || 'chord').toLowerCase(),
                scale: (stored.scale || 'lydian').toLowerCase(),
                oktaven: intOr(stored.oktaven, 3),
                range: intOr(stored.range, 100),
                wave: (stored.wave || 'darkpad').toLowerCase(),
                volume: floatOr(stored.volume, 0.4),
                duration: floatOr(stored.duration, 5.0),
                attack: floatOr(stored.attack, 1.0),
                release: floatOr(stored.release, 2.0),
                echo: floatOr(stored.echo, 0.3)
            };
        }
        return {
            peaks: 4, valleys: 2, spacing: 35, sensibilitaet: 0, gridLines: 5,
            mode: 'chord', scale: 'lydian', oktaven: 3, range: 100,
            wave: 'darkpad', volume: 0.4, duration: 5.0, attack: 1.0, release: 2.0, echo: 0.3
        };
    }

    /**
     * Encodes Float32Array PCM channels into a valid 16-bit RIFF WAVE Blob.
     * @param {Float32Array[]} channels - [left] or [left, right]
     * @param {number} sampleRate
     * @returns {Blob}
     */
    root.encodeWavBlob = function(channels, sampleRate) {
        const sr = Math.max(8000, Math.round(sampleRate || 44100));
        const chList = Array.isArray(channels) && channels.length > 0 ? channels : [new Float32Array(0)];
        const numChannels = chList.length >= 2 ? 2 : 1;
        const length = chList[0] ? chList[0].length : 0;
        const bytesPerSample = 2;
        const blockAlign = numChannels * bytesPerSample;
        const byteRate = sr * blockAlign;
        const dataSize = length * blockAlign;
        const buffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(buffer);

        function writeStr(offset, str) {
            for (let i = 0; i < str.length; i++) {
                view.setUint8(offset + i, str.charCodeAt(i));
            }
        }

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + dataSize, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);          // Subchunk1Size (PCM)
        view.setUint16(20, 1, true);           // AudioFormat (1 = PCM)
        view.setUint16(22, numChannels, true);
        view.setUint32(24, sr, true);
        view.setUint32(28, byteRate, true);
        view.setUint16(32, blockAlign, true);
        view.setUint16(34, 16, true);          // BitsPerSample
        writeStr(36, 'data');
        view.setUint32(40, dataSize, true);

        let offset = 44;
        const left = chList[0];
        const right = numChannels === 2 ? (chList[1] || chList[0]) : null;

        for (let i = 0; i < length; i++) {
            const sL = Math.max(-1, Math.min(1, left[i] || 0));
            view.setInt16(offset, sL < 0 ? sL * 0x8000 : sL * 0x7FFF, true);
            offset += 2;
            if (numChannels === 2) {
                const sR = Math.max(-1, Math.min(1, right[i] || 0));
                view.setInt16(offset, sR < 0 ? sR * 0x8000 : sR * 0x7FFF, true);
                offset += 2;
            }
        }

        return new Blob([buffer], { type: 'audio/wav' });
    };

    function mergeFloat32Chunks(chunks) {
        const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
        const out = new Float32Array(totalLen);
        let offset = 0;
        for (let i = 0; i < chunks.length; i++) {
            out.set(chunks[i], offset);
            offset += chunks[i].length;
        }
        return out;
    }

    function updateRecDubButton(active) {
        const btn = document.getElementById('btn-rec-dub');
        if (!btn) return;
        if (active) {
            btn.classList.add('is-active');
            btn.style.background = '#FF4D4D';
            btn.style.color = '#111111';
            btn.style.borderColor = '#FF4D4D';
            btn.innerHTML = '<span class="w-2 h-2 rounded-full bg-cavity-black animate-pulse"></span><span>REC DUB ●</span>';
        } else {
            btn.classList.remove('is-active');
            btn.style.background = '';
            btn.style.color = '';
            btn.style.borderColor = '';
            btn.innerHTML = '<span class="w-2 h-2 rounded-full bg-hazard-red"></span><span>REC DUB</span>';
        }
    }

    /**
     * Toggles live stereo master bus recording (REC DUB) and downloads a .wav on stop.
     */
    root.toggleRecDub = async function() {
        if (!recState.active) {
            const actx = typeof root.unlockAudioSynchronously === 'function'
                ? root.unlockAudioSynchronously()
                : (typeof root.getAudioCtx === 'function' ? root.getAudioCtx() : null);
            if (!actx) {
                alert((root.solT ? root.solT('err_webaudio_unsupported', 'Web Audio API wird von diesem Browser nicht unterstützt.') : 'Web Audio API wird von diesem Browser nicht unterstützt.'));
                return;
            }
            if (actx.state === 'suspended') {
                try { await actx.resume(); } catch (_) {}
            }

            const tapNode = typeof root.getMasterTapNode === 'function'
                ? root.getMasterTapNode()
                : root.masterGain;
            if (!tapNode) {
                alert((root.solT ? root.solT('err_master_bus', 'Master-Bus konnte nicht initialisiert werden.') : 'Master-Bus konnte nicht initialisiert werden.'));
                return;
            }

            const processor = actx.createScriptProcessor(4096, 2, 2);
            const muteSink = actx.createGain();
            muteSink.gain.value = 0;

            recState.active = true;
            recState.ctx = actx;
            recState.tapNode = tapNode;
            recState.processor = processor;
            recState.muteSink = muteSink;
            recState.chunksL = [];
            recState.chunksR = [];

            processor.onaudioprocess = function(ev) {
                if (!recState.active) return;
                const inBuf = ev.inputBuffer;
                const l = inBuf.getChannelData(0);
                const r = inBuf.numberOfChannels > 1 ? inBuf.getChannelData(1) : l;
                recState.chunksL.push(new Float32Array(l));
                recState.chunksR.push(new Float32Array(r));
            };

            tapNode.connect(processor);
            processor.connect(muteSink);
            muteSink.connect(actx.destination);

            updateRecDubButton(true);
            if (typeof root.setTelemetryState === 'function') {
                root.setTelemetryState('STATUS: REC DUB ● // CAPTURING');
            }
        } else {
            recState.active = false;
            try { if (recState.tapNode && recState.processor) recState.tapNode.disconnect(recState.processor); } catch (_) {}
            try { if (recState.processor) { recState.processor.onaudioprocess = null; recState.processor.disconnect(); } } catch (_) {}
            try { if (recState.muteSink) recState.muteSink.disconnect(); } catch (_) {}

            const left = mergeFloat32Chunks(recState.chunksL);
            const right = mergeFloat32Chunks(recState.chunksR);
            const sr = recState.ctx ? recState.ctx.sampleRate : 44100;

            recState.chunksL = [];
            recState.chunksR = [];
            recState.processor = null;
            recState.muteSink = null;

            updateRecDubButton(false);
            if (typeof root.setTelemetryState === 'function') {
                root.setTelemetryState('STATUS: READY // WAV EXPORTED');
            }

            if (left.length > 0) {
                const wavBlob = root.encodeWavBlob([left, right], sr);
                const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                downloadBlob(wavBlob, `sound-of-landscape-dub-${ts}.wav`);
            } else {
                alert((root.solT ? root.solT('err_no_audio_rec', 'Keine Audiodaten aufgenommen.') : 'Keine Audiodaten aufgenommen.'));
            }
        }
    };

    function buildOfflineMasterChain(offlineCtx, masterVol) {
        const comp = offlineCtx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-24, 0);
        comp.knee.setValueAtTime(30, 0);
        comp.ratio.setValueAtTime(12, 0);
        comp.attack.setValueAtTime(0.003, 0);
        comp.release.setValueAtTime(0.25, 0);

        const gain = offlineCtx.createGain();
        gain.gain.setValueAtTime(Math.min(1.0, Math.max(0.05, masterVol || 0.7)), 0);

        comp.connect(gain);
        gain.connect(offlineCtx.destination);
        return comp;
    }

    function scheduleOfflineWarmPaperNote(offlineCtx, masterBus, delaySend, freq, panValue, t0, attackSec, decaySec, peakGain, cfg) {
        const t1 = t0 + attackSec;
        const tEnd = t1 + decaySec;

        const osc1 = offlineCtx.createOscillator();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(freq, t0);
        const gain1 = offlineCtx.createGain();
        gain1.gain.setValueAtTime(cfg.sineMix, t0);

        const osc2 = offlineCtx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freq, t0);
        osc2.detune.setValueAtTime(cfg.triangleDetuneCents, t0);
        const gain2 = offlineCtx.createGain();
        gain2.gain.setValueAtTime(cfg.triangleMix, t0);

        const filter = offlineCtx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.setValueAtTime(cfg.lowpassQ, t0);
        let cutoff = cfg.lowpassCutoffHz;
        if (cfg.lowpassDynamicTrack > 0) {
            cutoff = Math.max(450, Math.min(3500, cfg.lowpassCutoffHz + (freq - 261.63) * cfg.lowpassDynamicTrack));
        }
        filter.frequency.setValueAtTime(cutoff, t0);

        const safePeak = Math.max(0.0001, peakGain);
        const envGain = offlineCtx.createGain();
        envGain.gain.setValueAtTime(0.0001, t0);
        envGain.gain.linearRampToValueAtTime(safePeak, t1);
        envGain.gain.setValueAtTime(safePeak, t1);
        envGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

        const panner = offlineCtx.createStereoPanner ? offlineCtx.createStereoPanner() : offlineCtx.createGain();
        if (panner.pan) panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panValue)), t0);

        osc1.connect(gain1);
        osc2.connect(gain2);
        gain1.connect(filter);
        gain2.connect(filter);
        filter.connect(envGain);
        envGain.connect(panner);
        panner.connect(masterBus);
        if (delaySend) panner.connect(delaySend);

        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(tEnd + 0.05);
        osc2.stop(tEnd + 0.05);
        return tEnd + 0.05;
    }

    /**
     * Renders a Panorama synth configuration via OfflineAudioContext and downloads a .wav file.
     */
    root.exportPanoWav = async function(panoId) {
        if (root.ChimeraJodelBridge && typeof root.ChimeraJodelBridge.getStatus === 'function') {
            const st = root.ChimeraJodelBridge.getStatus();
            if (st && st.playing && (st.engineMode === 'chimera-wasm' || st.engineMode === 'chimera-samples')) {
                alert((root.solT ? root.solT('err_chimera_live_dub', 'Chimera Jodel läuft aktuell live. Nutze [ REC DUB ● ] im REC-Tab, um den Jodel-Mix direkt als WAV mitzuschneiden.') : 'Chimera Jodel läuft aktuell live. Nutze [ REC DUB ● ] im REC-Tab, um den Jodel-Mix direkt als WAV mitzuschneiden.'));
                return;
            }
        }

        const daten = await ensurePanoDaten(panoId);
        if (!daten || !Array.isArray(daten.kurve_y) || daten.kurve_y.length === 0) {
            alert((root.solT ? root.solT('err_no_horizon_wav', 'Keine Horizontdaten für WAV-Export gefunden.') : 'Keine Horizontdaten für WAV-Export gefunden.'));
            return;
        }

        const s = getPanoSynthSettings(panoId);
        const ptsResExp = typeof root.findeLandschaftsPunkte === 'function'
            ? root.findeLandschaftsPunkte(daten.kurve_y, s)
            : {
                all: root.findePunkte(daten.kurve_y, s.peaks, s.spacing, s.sensibilitaet, 'gipfel')
                    .concat(root.findePunkte(daten.kurve_y, s.valleys, s.spacing, s.sensibilitaet, 'tal'))
            };
        let allePunkte = (ptsResExp.all || []).slice();
        if (allePunkte.length === 0) {
            alert((root.solT ? root.solT('err_no_peaks_wav', 'Mit diesen Einstellungen wurden keine Gipfel/Täler für den Export gefunden.') : 'Mit diesen Einstellungen wurden keine Gipfel/Täler für den Export gefunden.'));
            return;
        }
        if (s.mode === 'lr') allePunkte.sort((a, b) => a.x - b.x);
        else if (s.mode === 'rl') allePunkte.sort((a, b) => b.x - a.x);

        const OfflineCtx = root.OfflineAudioContext || root.webkitOfflineAudioContext;
        if (!OfflineCtx) {
            alert((root.solT ? root.solT('err_offline_audio_unsupported', 'OfflineAudioContext wird von diesem Browser nicht unterstützt.') : 'OfflineAudioContext wird von diesem Browser nicht unterstützt.'));
            return;
        }

        const sampleRate = 44100;
        const widthRef = daten.bild_breite || daten.kurve_y.length || 1000;
        const isWarmPaper = s.wave === 'warm_paper';
        const cfg = (root.WarmSynthEngine && root.WarmSynthEngine.CONFIG) || {
            sineMix: 1.0, triangleMix: 0.25, triangleDetuneCents: 4,
            lowpassCutoffHz: 1100, lowpassDynamicTrack: 0.45, lowpassQ: 1.2,
            minAttackSec: 0.015, defaultAttackSec: 0.018, attackScale: 0.045,
            defaultReleaseSec: 1.4, releaseScale: 0.75,
            delayTimeSec: 0.18, delayFeedback: 0.2, delayLowpassHz: 1800,
            swingEnabled: true, swingOffsetMs: 18
        };

        const baseDur = (s.mode === 'lr' || s.mode === 'rl') ? (s.duration * 2) : s.duration;
        const totalSec = Math.min(60, Math.max(2.0, baseDur + s.attack + s.release + (s.echo > 0 ? 1.5 : 0.4)));
        const offlineCtx = new OfflineCtx(2, Math.ceil(totalSec * sampleRate), sampleRate);
        const masterComp = buildOfflineMasterChain(offlineCtx, s.volume);
        const tonleiter = getScaleFreqs(s.scale, s.oktaven);

        if (isWarmPaper) {
            const masterBus = offlineCtx.createGain();
            masterBus.gain.setValueAtTime(1.0, 0);
            masterBus.connect(masterComp);

            let delaySend = null;
            if (s.echo > 0 || cfg.delayFeedback > 0) {
                const delayNode = offlineCtx.createDelay(1.0);
                delayNode.delayTime.setValueAtTime(cfg.delayTimeSec, 0);
                const delayFilter = offlineCtx.createBiquadFilter();
                delayFilter.type = 'lowpass';
                delayFilter.frequency.setValueAtTime(cfg.delayLowpassHz, 0);
                const fb = offlineCtx.createGain();
                fb.gain.setValueAtTime(Math.min(0.65, cfg.delayFeedback + s.echo * 0.15), 0);
                delaySend = offlineCtx.createGain();
                delaySend.gain.setValueAtTime(Math.max(0.08, s.echo * 0.55), 0);
                const wet = offlineCtx.createGain();
                wet.gain.setValueAtTime(0.65, 0);
                delaySend.connect(delayNode);
                delayNode.connect(delayFilter);
                delayFilter.connect(fb);
                fb.connect(delayNode);
                delayFilter.connect(wet);
                wet.connect(masterBus);
            }

            const attackSec = Math.max(cfg.minAttackSec, s.attack * cfg.attackScale);
            const decaySec = Math.max(0.18, s.release * cfg.releaseScale);
            const peakGain = (s.mode === 'chord' && allePunkte.length > 1)
                ? Math.max(0.04, s.volume / Math.sqrt(allePunkte.length))
                : s.volume;

            allePunkte.forEach((punkt, idx) => {
                const yProzent = (punkt.hoehe / 100) * (s.range / 100);
                const freqIdx = Math.max(0, Math.min(tonleiter.length - 1, Math.floor(yProzent * (tonleiter.length - 1))));
                const freq = tonleiter[freqIdx] || 440;
                let startDelay = 0;
                if (s.mode === 'lr') startDelay = (punkt.x / widthRef) * s.duration;
                else if (s.mode === 'rl') startDelay = (1 - (punkt.x / widthRef)) * s.duration;
                const swingSec = (cfg.swingEnabled && (idx % 2 === 1)) ? (cfg.swingOffsetMs / 1000) : 0;
                const t0 = startDelay + 0.04 + swingSec;
                const panVal = (punkt.x / widthRef) * 2 - 1;
                scheduleOfflineWarmPaperNote(offlineCtx, masterBus, delaySend, freq, panVal, t0, attackSec, decaySec, peakGain, cfg);
            });
        } else {
            const delayNode = offlineCtx.createDelay();
            delayNode.delayTime.value = 0.4;
            const fbGain = offlineCtx.createGain();
            fbGain.gain.value = Math.min(s.echo || 0, 0.85);
            if (s.echo > 0) {
                delayNode.connect(fbGain);
                fbGain.connect(delayNode);
                delayNode.connect(masterComp);
            }

            allePunkte.forEach(punkt => {
                const yProzent = (punkt.hoehe / 100) * (s.range / 100);
                const freqIdx = Math.max(0, Math.min(tonleiter.length - 1, Math.floor(yProzent * (tonleiter.length - 1))));
                const freq = tonleiter[freqIdx] || 440;

                const env = offlineCtx.createGain();
                const panner = offlineCtx.createStereoPanner ? offlineCtx.createStereoPanner() : offlineCtx.createGain();
                if (panner.pan) panner.pan.value = Math.max(-1, Math.min(1, (punkt.x / widthRef) * 2 - 1));

                let startDelay = 0;
                if (s.mode === 'lr') startDelay = (punkt.x / widthRef) * s.duration;
                else if (s.mode === 'rl') startDelay = (1 - (punkt.x / widthRef)) * s.duration;

                const t0 = startDelay + 0.05;
                const t1 = t0 + Math.max(0.01, s.attack);
                const t2 = t1 + Math.max(0.01, s.duration);
                const t3 = t2 + Math.max(0.01, s.release);

                env.gain.setValueAtTime(0, t0);
                env.gain.linearRampToValueAtTime(0.45, t1);
                env.gain.setValueAtTime(0.45, t2);
                env.gain.linearRampToValueAtTime(0.0001, t3);

                env.connect(panner);
                panner.connect(masterComp);
                if (s.echo > 0) panner.connect(delayNode);

                const oscs = [];
                if (s.wave === 'organ') {
                    [['sine', freq / 2, 0.6], ['sine', freq, 1.0], ['triangle', freq * 2, 0.4]].forEach(([type, f, g]) => {
                        const o = offlineCtx.createOscillator(); o.type = type; o.frequency.value = f;
                        const gn = offlineCtx.createGain(); gn.gain.value = g;
                        o.connect(gn); gn.connect(env); oscs.push(o);
                    });
                } else if (s.wave === 'darkpad') {
                    const o = offlineCtx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq;
                    const flt = offlineCtx.createBiquadFilter(); flt.type = 'lowpass'; flt.Q.value = 2;
                    flt.frequency.setValueAtTime(300, t0);
                    flt.frequency.linearRampToValueAtTime(1000, t1);
                    flt.frequency.linearRampToValueAtTime(300, t3);
                    o.connect(flt); flt.connect(env); oscs.push(o);
                } else if (s.wave === 'chime') {
                    [[freq, 0.8], [freq * 2.76, 0.4]].forEach(([f, g]) => {
                        const o = offlineCtx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
                        const gn = offlineCtx.createGain(); gn.gain.value = g;
                        o.connect(gn); gn.connect(env); oscs.push(o);
                    });
                } else if (s.wave === 'detuned_saw') {
                    [[freq, 0.6], [freq * 1.015, 0.6]].forEach(([f, g]) => {
                        const o = offlineCtx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
                        const gn = offlineCtx.createGain(); gn.gain.value = g;
                        o.connect(gn); gn.connect(env); oscs.push(o);
                    });
                } else if (s.wave === 'noise') {
                    const bufLen = Math.max(1024, Math.ceil(sampleRate * (t3 - t0 + 0.2)));
                    const buf = offlineCtx.createBuffer(1, bufLen, sampleRate);
                    const ch = buf.getChannelData(0);
                    for (let i = 0; i < bufLen; i++) ch[i] = Math.random() * 2 - 1;
                    const ns = offlineCtx.createBufferSource(); ns.buffer = buf;
                    const flt = offlineCtx.createBiquadFilter(); flt.type = 'bandpass'; flt.frequency.value = freq; flt.Q.value = 1.5;
                    ns.connect(flt); flt.connect(env); oscs.push(ns);
                } else {
                    const o = offlineCtx.createOscillator();
                    o.type = ['sine', 'triangle', 'sawtooth', 'square'].includes(s.wave) ? s.wave : 'sine';
                    o.frequency.value = freq;
                    o.connect(env);
                    oscs.push(o);
                }

                oscs.forEach(o => { o.start(t0); o.stop(Math.min(totalSec, t3 + 0.15)); });
            });
        }

        if (typeof root.setTelemetryState === 'function') {
            root.setTelemetryState('STATUS: RENDERING WAV...');
        }
        const rendered = await offlineCtx.startRendering();
        const wavBlob = root.encodeWavBlob([rendered.getChannelData(0), rendered.getChannelData(1)], sampleRate);
        const pano = (root.panoramenDaten || []).find(p => String(p.id) === String(panoId));
        const nameSlug = slugify(pano ? pano.titel : `pano-${panoId}`);
        downloadBlob(wavBlob, `${nameSlug}.wav`);
        if (typeof root.setTelemetryState === 'function') {
            root.setTelemetryState('STATUS: READY // WAV EXPORTED');
        }
    };

    /**
     * Renders the active Vinyl Groove array via OfflineAudioContext and downloads a .wav file.
     */
    root.exportVinylWav = async function() {
        if (!root.vinylArray || root.vinylArray.length === 0) {
            alert((root.solT ? root.solT('alert_gen_vinyl_array_first', 'Bitte generiere zuerst das Vinyl-Array!') : 'Bitte generiere zuerst das Vinyl-Array!'));
            return;
        }
        if (root.isPlayingJodelVinyl || (root.ChimeraJodelBridge && typeof root.ChimeraJodelBridge.getStatus === 'function' && root.ChimeraJodelBridge.getStatus().playing)) {
            alert((root.solT ? root.solT('err_chimera_live_dub', 'Chimera Jodel läuft aktuell live. Nutze [ REC DUB ● ] im REC-Tab, um den Jodel-Mix direkt als WAV mitzuschneiden.') : 'Chimera Jodel läuft aktuell live. Nutze [ REC DUB ● ] im REC-Tab, um den Jodel-Mix direkt als WAV mitzuschneiden.'));
            return;
        }

        const OfflineCtx = root.OfflineAudioContext || root.webkitOfflineAudioContext;
        if (!OfflineCtx) {
            alert((root.solT ? root.solT('err_offline_audio_unsupported', 'OfflineAudioContext wird von diesem Browser nicht unterstützt.') : 'OfflineAudioContext wird von diesem Browser nicht unterstützt.'));
            return;
        }

        const scale = document.getElementById('sel_vinyl_scale')?.value || 'pentatonic';
        const octaves = parseInt(document.getElementById('sel_vinyl_octaves')?.value, 10) || 4;
        const wave = document.getElementById('sel_vinyl_wave')?.value || 'chime';
        const rpm = Math.max(1, parseFloat(document.getElementById('range_vinyl_speed')?.value || 33));
        const totalRotations = (typeof root.vinylTotalRotations !== 'undefined') ? root.vinylTotalRotations : 20;
        const totalTime = Math.min(90, (totalRotations / rpm) * 60);

        const stepSize = 30;
        const smoothArray = [];
        for (let i = 0; i < root.vinylArray.length; i += stepSize) {
            smoothArray.push(root.vinylArray[i]);
        }
        if (smoothArray.length === 0) return;

        const maxY = Math.max(...smoothArray);
        const minY = Math.min(...smoothArray);
        const span = (maxY - minY) || 1;
        const points = smoothArray.map((y, idx) => ({ relativeHoehe: 1.0 - ((y - minY) / span), x: idx }));
        const baseFreqs = getScaleFreqs(scale, octaves);

        const sampleRate = 44100;
        const renderDur = totalTime + 1.0;
        const offlineCtx = new OfflineCtx(2, Math.ceil(renderDur * sampleRate), sampleRate);
        const masterComp = buildOfflineMasterChain(offlineCtx, 0.7);

        if (wave === 'warm_paper') {
            const cfg = (root.WarmSynthEngine && root.WarmSynthEngine.CONFIG) || {
                sineMix: 1.0, triangleMix: 0.25, triangleDetuneCents: 4,
                lowpassCutoffHz: 1100, lowpassDynamicTrack: 0.45, lowpassQ: 1.2,
                minAttackSec: 0.015, delayTimeSec: 0.18, delayFeedback: 0.2,
                delayLowpassHz: 1800, swingEnabled: true, swingOffsetMs: 18
            };
            const masterBus = offlineCtx.createGain();
            masterBus.gain.setValueAtTime(1.0, 0);
            masterBus.connect(masterComp);

            const stepIntervalSec = totalTime / Math.max(1, points.length);
            const stride = Math.max(1, Math.round(0.11 / Math.max(0.005, stepIntervalSec)));
            const noteStepSec = stepIntervalSec * stride;
            let noteCounter = 0;
            let nextTime = 0.04;

            for (let i = 0; i < points.length; i += stride) {
                const p = points[i];
                const idx = Math.max(0, Math.min(baseFreqs.length - 1, Math.floor(p.relativeHoehe * (baseFreqs.length - 1))));
                const freq = baseFreqs[idx] || 440;
                const panValue = -0.5 + (i / points.length);
                const swingSec = (cfg.swingEnabled && (noteCounter % 2 === 1)) ? (cfg.swingOffsetMs / 1000) : 0;
                const t0 = Math.min(totalTime, nextTime + swingSec);
                const decaySec = Math.max(0.22, Math.min(1.1, noteStepSec * 2.8));
                scheduleOfflineWarmPaperNote(offlineCtx, masterBus, null, freq, panValue, t0, cfg.minAttackSec, decaySec, 0.2, cfg);
                nextTime += noteStepSec;
                noteCounter++;
            }
        } else {
            const osc = offlineCtx.createOscillator();
            const gain = offlineCtx.createGain();
            const panner = offlineCtx.createStereoPanner();
            let filter = null;
            let osc2 = null;

            if (wave === 'darkpad') {
                osc.type = 'sawtooth';
                filter = offlineCtx.createBiquadFilter();
                filter.type = 'lowpass'; filter.frequency.value = 800;
                osc.connect(filter); filter.connect(gain);
            } else if (wave === 'chime') {
                osc.type = 'sine';
                osc2 = offlineCtx.createOscillator(); osc2.type = 'triangle';
                osc2.connect(gain); osc.connect(gain);
            } else if (wave === 'detuned_saw') {
                osc.type = 'sawtooth';
                osc2 = offlineCtx.createOscillator(); osc2.type = 'sawtooth';
                osc2.connect(gain); osc.connect(gain);
            } else {
                osc.type = ['sine', 'triangle', 'sawtooth', 'square'].includes(wave) ? wave : 'sine';
                osc.connect(gain);
            }

            const delayNode = offlineCtx.createDelay();
            delayNode.delayTime.value = 0.4;
            const fb = offlineCtx.createGain();
            fb.gain.value = 0.4;
            gain.connect(delayNode);
            delayNode.connect(fb);
            fb.connect(delayNode);
            delayNode.connect(panner);
            panner.connect(masterComp);

            gain.gain.setValueAtTime(0, 0);
            gain.gain.linearRampToValueAtTime(0.2, 0.1);
            gain.gain.setValueAtTime(0.2, Math.max(0.1, totalTime - 0.5));
            gain.gain.linearRampToValueAtTime(0.001, totalTime);

            for (let i = 0; i < points.length; i++) {
                const p = points[i];
                const tNote = (i / points.length) * totalTime;
                const idx = Math.max(0, Math.min(baseFreqs.length - 1, Math.floor(p.relativeHoehe * (baseFreqs.length - 1))));
                const freq = baseFreqs[idx] || 440;
                panner.pan.setValueAtTime(-0.5 + (i / points.length), tNote);
                osc.frequency.setValueAtTime(freq, tNote);
                if (osc2 && wave === 'chime') osc2.frequency.setValueAtTime(freq * 2.01, tNote);
                else if (osc2 && wave === 'detuned_saw') osc2.frequency.setValueAtTime(freq * 1.02, tNote);
            }

            osc.start(0);
            osc.stop(totalTime);
            if (osc2) { osc2.start(0); osc2.stop(totalTime); }
        }

        if (typeof root.setTelemetryState === 'function') {
            root.setTelemetryState('STATUS: RENDERING VINYL WAV...');
        }
        const rendered = await offlineCtx.startRendering();
        const wavBlob = root.encodeWavBlob([rendered.getChannelData(0), rendered.getChannelData(1)], sampleRate);
        downloadBlob(wavBlob, `vinyl-groove-${Math.round(rpm)}rpm.wav`);
        if (typeof root.setTelemetryState === 'function') {
            root.setTelemetryState('STATUS: READY // WAV EXPORTED');
        }
    };

    // --- STANDARD MIDI FILE (.mid) TYPE-0 BUILDER ---
    function writeUint32BE(arr, val) {
        arr.push((val >>> 24) & 0xFF, (val >>> 16) & 0xFF, (val >>> 8) & 0xFF, val & 0xFF);
    }

    function writeUint16BE(arr, val) {
        arr.push((val >>> 8) & 0xFF, val & 0xFF);
    }

    function writeVarLen(arr, val) {
        let buffer = val & 0x7F;
        while ((val >>>= 7) > 0) {
            buffer <<= 8;
            buffer |= ((val & 0x7F) | 0x80);
        }
        while (true) {
            arr.push(buffer & 0xFF);
            if (buffer & 0x80) buffer >>>= 8;
            else break;
        }
    }

    function buildMidiFileBlob(noteEvents, bpm, trackName) {
        const PPQN = 480;
        const safeBpm = Math.max(30, Math.min(240, Number(bpm) || 120));
        const usPerQuarter = Math.round(60000000 / safeBpm);

        const trackEvents = [];
        // Tempo Meta-Event at tick 0
        trackEvents.push({
            tick: 0,
            order: 0,
            bytes: [0xFF, 0x51, 0x03, (usPerQuarter >> 16) & 0xFF, (usPerQuarter >> 8) & 0xFF, usPerQuarter & 0xFF]
        });

        // Track Name Meta-Event
        if (trackName) {
            const nameBytes = Array.from(String(trackName).slice(0, 60)).map(c => c.charCodeAt(0) & 0x7F);
            trackEvents.push({
                tick: 0,
                order: 1,
                bytes: [0xFF, 0x03, nameBytes.length, ...nameBytes]
            });
        }

        noteEvents.forEach(ev => {
            const pitch = Math.max(0, Math.min(127, Math.round(ev.pitch)));
            const vel = Math.max(1, Math.min(127, Math.round(ev.velocity || 100)));
            const ch = Math.max(0, Math.min(15, ev.channel || 0));
            const tickOn = Math.max(0, Math.round(ev.startSec * (safeBpm / 60) * PPQN));
            const tickOff = Math.max(tickOn + 24, Math.round((ev.startSec + Math.max(0.05, ev.durSec)) * (safeBpm / 60) * PPQN));
            trackEvents.push({ tick: tickOn, order: 3, bytes: [0x90 | ch, pitch, vel] });
            trackEvents.push({ tick: tickOff, order: 2, bytes: [0x80 | ch, pitch, 0] });
        });

        trackEvents.sort((a, b) => (a.tick - b.tick) || (a.order - b.order));

        const trackBytes = [];
        let prevTick = 0;
        for (let i = 0; i < trackEvents.length; i++) {
            const delta = Math.max(0, trackEvents[i].tick - prevTick);
            prevTick = trackEvents[i].tick;
            writeVarLen(trackBytes, delta);
            for (let j = 0; j < trackEvents[i].bytes.length; j++) {
                trackBytes.push(trackEvents[i].bytes[j]);
            }
        }
        // End of Track
        writeVarLen(trackBytes, 0);
        trackBytes.push(0xFF, 0x2F, 0x00);

        const fileBytes = [];
        // MThd
        fileBytes.push(0x4D, 0x54, 0x68, 0x64);
        writeUint32BE(fileBytes, 6);
        writeUint16BE(fileBytes, 0);     // Format 0
        writeUint16BE(fileBytes, 1);     // 1 Track
        writeUint16BE(fileBytes, PPQN);  // 480 PPQN
        // MTrk
        fileBytes.push(0x4D, 0x54, 0x72, 0x6B);
        writeUint32BE(fileBytes, trackBytes.length);
        for (let i = 0; i < trackBytes.length; i++) {
            fileBytes.push(trackBytes[i]);
        }

        return new Blob([new Uint8Array(fileBytes)], { type: 'audio/midi' });
    }

    function collectNotesFromJodelPlan(jodelSeq, channel) {
        const bpm = jodelSeq.bpm || 138;
        const beatSec = 60 / bpm;
        const events = [];

        if (jodelSeq.mode === 'chord' && Array.isArray(jodelSeq.chordVoices) && jodelSeq.chordVoices.length > 0) {
            jodelSeq.chordVoices.forEach(voice => {
                let cursor = 0;
                (voice.notes || []).forEach(n => {
                    const dur = Math.max(0.05, (n.beats || 0.5) * beatSec);
                    events.push({
                        startSec: cursor,
                        durSec: dur * 0.95,
                        pitch: n.midi,
                        velocity: n.isFalsetto ? 112 : 92,
                        channel
                    });
                    cursor += dur;
                });
            });
        } else {
            let cursor = 0;
            (jodelSeq.notes || []).forEach(n => {
                const dur = Math.max(0.05, (n.beats || 0.5) * beatSec);
                events.push({
                    startSec: cursor,
                    durSec: dur * 0.92,
                    pitch: n.midi,
                    velocity: n.isFalsetto ? 115 : 95,
                    channel
                });
                cursor += dur;
            });
        }
        return { events, bpm };
    }

    /**
     * Generates and downloads a valid Standard MIDI File (.mid) for a panorama.
     */
    root.exportPanoMidi = async function(panoId) {
        const chInput = document.getElementById('num_midi_channel');
        const channel = Math.max(0, Math.min(15, (parseInt(chInput?.value, 10) || 1) - 1));
        const pano = (root.panoramenDaten || []).find(p => String(p.id) === String(panoId));
        const title = pano ? pano.titel : `Panorama ${panoId}`;

        const jodelSeq = root.panoJodelSequences && root.panoJodelSequences[panoId];
        if (jodelSeq && jodelSeq.engine === 'chimera') {
            const { events, bpm } = collectNotesFromJodelPlan(jodelSeq, channel);
            if (events.length > 0) {
                const blob = buildMidiFileBlob(events, bpm, `${title} Jodel`);
                downloadBlob(blob, `${slugify(title)}-jodel.mid`);
                return;
            }
        }

        const daten = await ensurePanoDaten(panoId);
        if (!daten || !Array.isArray(daten.kurve_y) || daten.kurve_y.length === 0) {
            alert((root.solT ? root.solT('err_no_horizon_midi', 'Keine Horizontdaten für MIDI-Export gefunden.') : 'Keine Horizontdaten für MIDI-Export gefunden.'));
            return;
        }

        const s = getPanoSynthSettings(panoId);
        const ptsResExp = typeof root.findeLandschaftsPunkte === 'function'
            ? root.findeLandschaftsPunkte(daten.kurve_y, s)
            : {
                all: root.findePunkte(daten.kurve_y, s.peaks, s.spacing, s.sensibilitaet, 'gipfel')
                    .concat(root.findePunkte(daten.kurve_y, s.valleys, s.spacing, s.sensibilitaet, 'tal'))
            };
        let allePunkte = (ptsResExp.all || []).slice();
        if (allePunkte.length === 0) {
            alert((root.solT ? root.solT('err_no_points_midi', 'Mit diesen Einstellungen wurden keine Punkte für MIDI gefunden.') : 'Mit diesen Einstellungen wurden keine Punkte für MIDI gefunden.'));
            return;
        }
        if (s.mode === 'lr') allePunkte.sort((a, b) => a.x - b.x);
        else if (s.mode === 'rl') allePunkte.sort((a, b) => b.x - a.x);

        const tonleiter = getScaleFreqs(s.scale, s.oktaven);
        const widthRef = daten.bild_breite || daten.kurve_y.length || 1000;

        const events = allePunkte.map(punkt => {
            const yProzent = (punkt.hoehe / 100) * (s.range / 100);
            const freqIdx = Math.max(0, Math.min(tonleiter.length - 1, Math.floor(yProzent * (tonleiter.length - 1))));
            const freq = tonleiter[freqIdx] || 440;
            let startSec = 0;
            if (s.mode === 'lr') startSec = (punkt.x / widthRef) * s.duration;
            else if (s.mode === 'rl') startSec = (1 - (punkt.x / widthRef)) * s.duration;
            return {
                startSec,
                durSec: Math.max(0.2, s.duration / (s.mode === 'chord' ? 1 : Math.max(2, allePunkte.length * 0.6))),
                pitch: toMidiPitch(freq),
                velocity: Math.round(64 + (s.volume || 0.4) * 63),
                channel
            };
        });

        const blob = buildMidiFileBlob(events, 120, title);
        downloadBlob(blob, `${slugify(title)}.mid`);
    };

    /**
     * Generates and downloads a valid Standard MIDI File (.mid) for the Vinyl Groove Scanner.
     */
    root.exportVinylMidi = function() {
        const chInput = document.getElementById('num_midi_channel');
        const channel = Math.max(0, Math.min(15, (parseInt(chInput?.value, 10) || 1) - 1));
        const rpm = Math.max(1, parseFloat(document.getElementById('range_vinyl_speed')?.value || 33));

        if (root.vinylJodelSequence && root.vinylJodelSequence.engine === 'chimera') {
            const speedMult = rpm / 33.0;
            const scaledSeq = {
                ...root.vinylJodelSequence,
                bpm: (root.vinylJodelSequence.bpm || 138) * speedMult
            };
            const { events, bpm } = collectNotesFromJodelPlan(scaledSeq, channel);
            if (events.length > 0) {
                const blob = buildMidiFileBlob(events, bpm, 'Vinyl Jodel');
                downloadBlob(blob, `vinyl-jodel-${Math.round(rpm)}rpm.mid`);
                return;
            }
        }

        if (!root.vinylArray || root.vinylArray.length === 0) {
            alert((root.solT ? root.solT('alert_gen_vinyl_array_first', 'Bitte generiere zuerst das Vinyl-Array!') : 'Bitte generiere zuerst das Vinyl-Array!'));
            return;
        }

        const scale = document.getElementById('sel_vinyl_scale')?.value || 'pentatonic';
        const octaves = parseInt(document.getElementById('sel_vinyl_octaves')?.value, 10) || 4;
        const baseFreqs = getScaleFreqs(scale, octaves);
        const totalRotations = (typeof root.vinylTotalRotations !== 'undefined') ? root.vinylTotalRotations : 20;
        const totalTime = (totalRotations / rpm) * 60;

        const stepSize = 30;
        const smoothArray = [];
        for (let i = 0; i < root.vinylArray.length; i += stepSize) {
            smoothArray.push(root.vinylArray[i]);
        }
        if (smoothArray.length === 0) return;

        const maxY = Math.max(...smoothArray);
        const minY = Math.min(...smoothArray);
        const span = (maxY - minY) || 1;
        const dt = totalTime / smoothArray.length;

        const events = smoothArray.map((y, idx) => {
            const relH = 1.0 - ((y - minY) / span);
            const fIdx = Math.max(0, Math.min(baseFreqs.length - 1, Math.floor(relH * (baseFreqs.length - 1))));
            return {
                startSec: idx * dt,
                durSec: Math.max(0.08, dt * 0.9),
                pitch: toMidiPitch(baseFreqs[fIdx] || 440),
                velocity: 100,
                channel
            };
        });

        const blob = buildMidiFileBlob(events, 120, `Vinyl ${Math.round(rpm)}RPM`);
        downloadBlob(blob, `vinyl-groove-${Math.round(rpm)}rpm.mid`);
    };

    function resolveActiveExportTarget() {
        const activeTab = typeof root.getActiveAppTab === 'function'
            ? root.getActiveAppTab()
            : root.currentAppTab;

        if (activeTab === 'profiles') {
            if (root.selectedProfilePanoId) {
                return { type: 'pano', id: root.selectedProfilePanoId };
            }
            if (Array.isArray(root.panoramenDaten) && root.panoramenDaten.length > 0) {
                return { type: 'pano', id: root.panoramenDaten[0].id };
            }
        }
        if (activeTab === 'rec') {
            return { type: 'vinyl' };
        }
        if (root.currentOpenPano && root.currentOpenPano.id) {
            return { type: 'pano', id: root.currentOpenPano.id };
        }
        const recView = document.getElementById('view-rec');
        if (recView && !recView.hasAttribute('hidden') && root.vinylArray && root.vinylArray.length > 0) {
            return { type: 'vinyl' };
        }
        if (root.selectedProfilePanoId) {
            return { type: 'pano', id: root.selectedProfilePanoId };
        }
        if (Array.isArray(root.panoramenDaten) && root.panoramenDaten.length > 0) {
            return { type: 'pano', id: root.panoramenDaten[0].id };
        }
        if (root.vinylArray && root.vinylArray.length > 0) {
            return { type: 'vinyl' };
        }
        return null;
    }

    root.exportActiveSelectionWav = async function() {
        const target = resolveActiveExportTarget();
        if (!target) {
            alert((root.solT ? root.solT('err_no_active_wav', 'Kein aktives Panorama oder Vinyl für WAV-Export ausgewählt.') : 'Kein aktives Panorama oder Vinyl für WAV-Export ausgewählt.'));
            return;
        }
        if (target.type === 'vinyl') return root.exportVinylWav();
        return root.exportPanoWav(target.id);
    };

    root.exportActiveSelectionMidi = async function() {
        const target = resolveActiveExportTarget();
        if (!target) {
            alert((root.solT ? root.solT('err_no_active_midi', 'Kein aktives Panorama oder Vinyl für MIDI-Export ausgewählt.') : 'Kein aktives Panorama oder Vinyl für MIDI-Export ausgewählt.'));
            return;
        }
        if (target.type === 'vinyl') return root.exportVinylMidi();
        return root.exportPanoMidi(target.id);
    };

})(typeof window !== 'undefined' ? window : this);
