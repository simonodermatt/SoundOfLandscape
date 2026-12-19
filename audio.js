// audio.js - Web Audio API und Synthese

window.activeOscillators = [];
window.activeJodelOscillators = [];
window.audioTimeouts = [];
window.audioIntervals = [];

const scales = {
    major: [2, 2, 1, 2, 2, 2, 1], minor: [2, 1, 2, 2, 1, 2, 2],
    lydian: [2, 2, 2, 1, 2, 2, 1], dorian: [2, 1, 2, 2, 2, 1, 2],
    pentatonic: [2, 2, 3, 2, 3], hirajoshi: [2, 1, 4, 1, 4]
};
window.scales = scales;

function generateScale(scaleName, octaves) {
    const intervals = scales[scaleName] || scales.major;
    let freqs = [];
    let currentFreq = 130.81; 
    
    freqs.push(currentFreq);
    
    for (let o = 0; o < octaves; o++) {
        for (let i = 0; i < intervals.length; i++) {
            currentFreq = currentFreq * Math.pow(2, intervals[i] / 12);
            freqs.push(currentFreq);
        }
    }
    return freqs;
}
window.generateScale = generateScale;

window.setTelemetryState = function(statusText, engineText) {
    const statusEl = document.getElementById('telemetry-status');
    if (statusEl && statusText) {
        statusEl.innerText = statusText;
    }
    const engineEl = document.getElementById('telemetry-engine');
    if (engineEl && engineText) {
        engineEl.innerText = engineText;
    }
};


window.findeSchnittpunkte = function(kurve, numLines, maxHoehe) {
    if (!kurve || kurve.length === 0 || numLines <= 0) return [];
    
    let punkte = [];
    let lineYs = [];
    for (let i = 1; i <= numLines; i++) {
        lineYs.push((i / (numLines + 1)) * maxHoehe);
    }
    
    let maxY = Math.max(...kurve); 
    let minY = Math.min(...kurve);
    let span = maxY - minY || 1;

    for (let i = 1; i < kurve.length; i++) {
        let y1 = kurve[i-1];
        let y2 = kurve[i];
        
        for (let j = 0; j < lineYs.length; j++) {
            let lineY = lineYs[j];
            if ((y1 <= lineY && y2 >= lineY) || (y1 >= lineY && y2 <= lineY)) {
                // Intersect found
                // Exact X interpolation
                let fraction = (lineY - y1) / (y2 - y1) || 0;
                let exactX = (i - 1) + fraction;
                let hoehe = ((maxY - lineY) / span) * 100; // Map height like findePunkte
                punkte.push({ x: exactX, y: lineY, hoehe: hoehe });
            }
        }
    }
    return punkte;
};

window.findePunkte = function(kurve, maxAnzahl, minAbstand, sensibilitaet, typ) {
    if (!kurve || kurve.length === 0) return [];
    
    let punkte = [];
    let windowRange = Math.max(1, sensibilitaet + 2); // Etwas Puffer fürs Rauschen
    let maxY = Math.max(...kurve); 
    let minY = Math.min(...kurve);
    let span = maxY - minY || 1;

    for (let i = windowRange; i < kurve.length - windowRange; i++) {
        let isPeak = true;   // In Pixeln: Kleinster Wert ist oben (Gipfel)
        let isValley = true; // In Pixeln: Größter Wert ist unten (Tal)
        
        for (let j = 1; j <= windowRange; j++) {
            // Umgekehrt: Gipfel = kleinerer Y-Wert als Nachbarn
            if (kurve[i] > kurve[i-j] || kurve[i] > kurve[i+j]) isPeak = false;  
            // Tal = größerer Y-Wert als Nachbarn
            if (kurve[i] < kurve[i-j] || kurve[i] < kurve[i+j]) isValley = false;
        }
        
        if ((typ === 'gipfel' && isPeak) || (typ === 'tal' && isValley)) {
            // Relativhöhe umkehren, damit ein Gipfel (kleines Y) die höchste relative "Höhe" (100%) bekommt
            let hoehe = ((maxY - kurve[i]) / span) * 100;
            punkte.push({ x: i, y: kurve[i], hoehe: hoehe });
        }
    }

    // Sortierung: Höchste Gipfel zuerst, tiefste Täler zuerst
    if (typ === 'gipfel') punkte.sort((a, b) => b.hoehe - a.hoehe); 
    else punkte.sort((a, b) => a.hoehe - b.hoehe); 

    let filtered = [];
    for (let p of punkte) {
        let tooClose = false;
        for (let f of filtered) {
            if (Math.abs(p.x - f.x) < minAbstand) { tooClose = true; break; }
        }
        if (!tooClose) filtered.push(p);
        if (filtered.length >= maxAnzahl) break;
    }
    return filtered;
};

window.getSafeMasterVolume = function(candidate) {
    const tryValid = (v) => {
        if (v === null || v === undefined || v === '') return NaN;
        const n = Number(v);
        return (Number.isFinite(n) && n > 0) ? n : NaN;
    };
    let vol = tryValid(candidate);
    if (Number.isNaN(vol) && typeof document !== 'undefined' && window.currentOpenPano && window.currentOpenPano.id) {
        const slider = document.getElementById(`range_volume_${window.currentOpenPano.id}`);
        if (slider) vol = tryValid(slider.value);
    }
    if (Number.isNaN(vol) && window.activeSynth && window.currentOpenPano && window.activeSynth[window.currentOpenPano.id]) {
        vol = tryValid(window.activeSynth[window.currentOpenPano.id].volume);
    }
    if (Number.isNaN(vol)) {
        vol = tryValid(window._lastMasterVolume);
    }
    return Number.isNaN(vol) ? 0.7 : Math.min(1.0, Math.max(0.05, vol));
};

window.syncMasterGain = function(explicitVolume) {
    const vol = window.getSafeMasterVolume(explicitVolume);
    window._lastMasterVolume = vol;
    if (window.audioCtx && window.masterGain) {
        try {
            window.masterGain.gain.cancelScheduledValues(window.audioCtx.currentTime);
            window.masterGain.gain.setValueAtTime(vol, window.audioCtx.currentTime);
            window.masterGain.gain.value = vol;
        } catch (e) {}
    }
    return vol;
};

window.getAudioCtx = function() {
    if (!window.audioCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        window.audioCtx = new AudioCtx();

        window.masterCompressor = window.audioCtx.createDynamicsCompressor();
        window.masterCompressor.threshold.setValueAtTime(-24, window.audioCtx.currentTime);
        window.masterCompressor.knee.setValueAtTime(30, window.audioCtx.currentTime);
        window.masterCompressor.ratio.setValueAtTime(12, window.audioCtx.currentTime);
        window.masterCompressor.attack.setValueAtTime(0.003, window.audioCtx.currentTime);
        window.masterCompressor.release.setValueAtTime(0.25, window.audioCtx.currentTime);

        window.masterGain = window.audioCtx.createGain();
        const initVol = window.getSafeMasterVolume();
        window.masterGain.gain.setValueAtTime(initVol, window.audioCtx.currentTime);
        window.masterGain.gain.value = initVol;

        window.masterCompressor.connect(window.masterGain);
        window.masterGain.connect(window.audioCtx.destination);
        if (typeof window.onMasterGainReady === 'function') {
            try { window.onMasterGainReady(window.masterGain, window.audioCtx); } catch (_) {}
        }
    }
    return window.audioCtx;
};

window.getMasterTapNode = function() {
    window.getAudioCtx();
    return window.masterGain || null;
};

window.unlockAudioSynchronously = function(explicitVolume) {
    const actx = window.getAudioCtx();
    if (actx && actx.state === 'suspended') {
        void actx.resume();
    }
    window.syncMasterGain(explicitVolume);
    return actx;
};

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    const onFirstPointerDown = () => {
        const actx = window.unlockAudioSynchronously();
        if (actx && actx.state === 'suspended') {
            void actx.resume();
        }
    };
    document.addEventListener('pointerdown', onFirstPointerDown, { once: true, capture: true });
}

window.stopAllAudio = function() {
    window._audioPlaybackToken = (window._audioPlaybackToken || 0) + 1;
    if (window.activeOscillators) {
        window.activeOscillators.forEach(osc => {
            try {
                osc.stop();
                osc.disconnect();
            } catch (e) {
            }
        });
        window.activeOscillators = [];
    }

    if (window.activeJodelOscillators) {
        window.activeJodelOscillators.forEach(osc => {
            try {
                osc.stop();
                osc.disconnect();
            } catch (e) {}
        });
        window.activeJodelOscillators = [];
    }

    if (window.vinylAudioState) {
        try {
            if (window.vinylAudioState.osc) { window.vinylAudioState.osc.stop(); window.vinylAudioState.osc.disconnect(); }
            if (window.vinylAudioState.osc2) { window.vinylAudioState.osc2.stop(); window.vinylAudioState.osc2.disconnect(); }
            if (window.vinylAudioState.osc3) { window.vinylAudioState.osc3.stop(); window.vinylAudioState.osc3.disconnect(); }
            if (window.vinylAudioState.noise) { window.vinylAudioState.noise.stop(); window.vinylAudioState.noise.disconnect(); }
            if (window.vinylAudioState.stopTimeoutId) { clearTimeout(window.vinylAudioState.stopTimeoutId); window.vinylAudioState.stopTimeoutId = null; }
        } catch(e) {}
    }

    if (window.audioTimeouts) {
        window.audioTimeouts.forEach(t => clearTimeout(t));
        window.audioTimeouts = [];
    }

    if (window.audioIntervals) {
        window.audioIntervals.forEach(i => clearInterval(i));
        window.audioIntervals = [];
    }

    if (window._vinylJodelSpeedTimer) {
        clearTimeout(window._vinylJodelSpeedTimer);
        window._vinylJodelSpeedTimer = null;
    }

    if (window.WarmSynthEngine && typeof window.WarmSynthEngine.stop === 'function') {
        try { window.WarmSynthEngine.stop(); } catch (e) {}
    }

    if (window.ChimeraJodelBridge && typeof window.ChimeraJodelBridge.stop === 'function') {
        try { window.ChimeraJodelBridge.stop(); } catch (e) {}
    }

    if (window.PrismAppBridge && typeof window.PrismAppBridge.onStopAll === 'function') {
        if (!window.PrismAppBridge._prismStarting) {
            try { window.PrismAppBridge.onStopAll(); } catch (e) {}
        }
    } else if (window.PrismSynthEngine && typeof window.PrismSynthEngine.stop === 'function') {
        try { window.PrismSynthEngine.stop(); } catch (e) {}
    }

    document.querySelectorAll('[id^="btn-jodel-play-"], #btn-jodel-play').forEach(btn => {
        btn.style.background = '';
        btn.style.color = '';
    });

    window.vinylAudioState = null;

    if (typeof window.stopVinylRotation === 'function') {
        window.stopVinylRotation();
    }

    if (window.midiOutput && typeof window.midiOutput.clear === 'function') {
        try { window.midiOutput.clear(); } catch (e) {}
    }

    if (typeof window.setTelemetryState === 'function') {
        window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
    }

    if (typeof window.onAudioPlaybackReset === 'function') {
        try { window.onAudioPlaybackReset(); } catch (e) {}
    }
};

window.playMultiPanorama = async function(panoId, dateiPfad, playSelectedPresets) {
    const actx = window.unlockAudioSynchronously();
    console.log('[Audio] State:', actx.state, 'MasterGain:', window.masterGain ? window.masterGain.gain.value : null);
    window.stopAllAudio();
    if (actx.state === 'suspended') await actx.resume();
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};

    try {
        if (!window.panoDataCache[panoId]) {
            if (!dateiPfad && window.panoramenDaten) {
                const panoObj = window.panoramenDaten.find(p => String(p.id) === String(panoId));
                if (panoObj) dateiPfad = panoObj.array_url || panoObj.arrayUrl;
            }
            if (typeof dateiPfad === 'string' && (dateiPfad.trim().startsWith('{') || dateiPfad.trim().startsWith('['))) {
                window.panoDataCache[panoId] = JSON.parse(dateiPfad);
            } else if (typeof dateiPfad === 'object' && dateiPfad !== null) {
                window.panoDataCache[panoId] = dateiPfad;
            } else if (dateiPfad) {
                const res = await fetch(dateiPfad);
                window.panoDataCache[panoId] = await res.json();
            }
        }
        const daten = window.panoDataCache[panoId];
        if (!daten) {
            alert(t.alert_data_not_found || "Daten nicht gefunden.");
            return;
        }

        const playDaten = (!daten.kurve_y && daten.kurve_y_array)
            ? (() => {
                const parsed = typeof daten.kurve_y_array === 'string'
                    ? JSON.parse(daten.kurve_y_array)
                    : daten.kurve_y_array;
                const ys = parsed.map(pt => (typeof pt === 'number'
                    ? pt
                    : ((pt && pt.y !== undefined && Number.isFinite(Number(pt.y))) ? Number(pt.y) : Number((pt && pt.rawY) || 0))));
                return { bild_breite: ys.length, bild_hoehe: Math.max(...ys, 1), kurve_y: ys };
            })()
            : daten;

        let synthsToPlay = [];

        if (playSelectedPresets) {
            let checkedBoxes = document.querySelectorAll(`#preset-list-${panoId} .preset-cb:checked`);
            if (checkedBoxes.length === 0) { alert(t.alert_load_empty || "Bitte markiere mindestens ein Preset!"); return; }
            
            const intOr = (v, fb) => (v !== undefined && v !== null && v !== '' && !Number.isNaN(parseInt(v, 10))) ? parseInt(v, 10) : fb;
            const floatOr = (v, fb) => (v !== undefined && v !== null && v !== '' && Number.isFinite(parseFloat(v))) ? parseFloat(v) : fb;
            checkedBoxes.forEach(cb => {
                let p = window.currentPresets.find(pr => String(pr.preset_id) === String(cb.value));
                if(p) {
                    synthsToPlay.push({
                        peaks: intOr(p.peaks, 4), valleys: intOr(p.valleys, 2), spacing: intOr(p.spacing, 35),
                        sensibilitaet: intOr(p.sensibilitaet, 0), mode: p.mode ? String(p.mode).trim().toLowerCase() : 'chord', 
                        scale: p.scale ? String(p.scale).trim().toLowerCase() : 'lydian', oktaven: intOr(p.oktaven, 3), 
                        range: intOr(p.range, 100), wave: p.wave ? String(p.wave).trim().toLowerCase() : 'darkpad',
                        volume: floatOr(p.volume, 0.2), duration: floatOr(p.duration, 5.0), attack: floatOr(p.attack, 1.0), 
                        release: floatOr(p.release, 2.0), echo: floatOr(p.echo, 0.3)
                    });
                }
            });
        } else {
            synthsToPlay.push(window.activeSynth[panoId]);
        }

        const delayNode = actx.createDelay();
        delayNode.delayTime.value = 0.4;
        let maxEcho = Math.max(...synthsToPlay.map(s => s.echo || 0));
        const feedbackGain = actx.createGain();
        feedbackGain.gain.value = Math.min(maxEcho, 0.85); 
        
        if (maxEcho > 0) {
            delayNode.connect(feedbackGain);
            feedbackGain.connect(delayNode);
            delayNode.connect(window.masterCompressor);
        }

        const now = actx.currentTime;
        let playedCount = 0;
        let maxNoteEndTime = now;
        let usesWarmPaper = false;
        let usesClassicSynth = false;

        const activeMasterVol = window.syncMasterGain(
            synthsToPlay[0] ? synthsToPlay[0].volume : undefined
        );
        const widthRef = playDaten.bild_breite || (playDaten.kurve_y ? playDaten.kurve_y.length : 1000) || 1000;

        for (const s of synthsToPlay) {
            if (!s) continue;
            if (s.wave === 'warm_paper' && window.WarmSynthEngine && typeof window.WarmSynthEngine.play === 'function') {
                usesWarmPaper = true;
                await window.WarmSynthEngine.play(playDaten, s, {
                    skipStop: true,
                    onComplete: () => {
                        if (typeof window.setTelemetryState === 'function') {
                            window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
                        }
                        if (typeof window.onAudioPlaybackComplete === 'function') {
                            try { window.onAudioPlaybackComplete(); } catch (_) {}
                        }
                    }
                });
                playedCount++;
                continue;
            }
            usesClassicSynth = true;

            const tonleiter = generateScale(s.scale, s.oktaven);
            const topGipfel = window.findePunkte(playDaten.kurve_y, s.peaks, s.spacing, s.sensibilitaet, 'gipfel');
            const tiefeTaeler = window.findePunkte(playDaten.kurve_y, s.valleys, s.spacing, s.sensibilitaet, 'tal');
            let allePunkte = topGipfel.concat(tiefeTaeler);

            if (allePunkte.length === 0) continue; 
            playedCount++;

            if (s.mode === 'lr') allePunkte.sort((a, b) => a.x - b.x);
            else if (s.mode === 'rl') allePunkte.sort((a, b) => b.x - a.x);

            const parsedVoiceVol = parseFloat(s.volume);
            const rawVoiceVol = (Number.isFinite(parsedVoiceVol) && parsedVoiceVol > 0) ? parsedVoiceVol : activeMasterVol;
            const voiceGainPeak = synthsToPlay.length > 1
                ? Math.min(0.65, Math.max(0.1, rawVoiceVol / activeMasterVol * 0.5))
                : 0.45;

            allePunkte.forEach((punkt, indexPos) => {
                let yProzent = (punkt.hoehe / 100) * (s.range / 100);
                const freqIndex = Math.floor(yProzent * (tonleiter.length - 1));
                const freq = tonleiter[freqIndex] || 440;
                
                const masterGain = actx.createGain();
                let panner = actx.createStereoPanner ? actx.createStereoPanner() : actx.createGain();
                if(panner.pan) panner.pan.value = Math.max(-1, Math.min(1, (punkt.x / widthRef) * 2 - 1));

                let startDelay = 0;
                if (s.mode === 'lr') startDelay = (punkt.x / widthRef) * s.duration;
                else if (s.mode === 'rl') startDelay = (1 - (punkt.x / widthRef)) * s.duration;
                const t0 = now + startDelay + 0.1; 
                const t1 = t0 + Math.max(0.01, s.attack);
                const t2 = t1 + Math.max(0.01, s.duration); 
                const t3 = t2 + Math.max(0.01, s.release);

                masterGain.gain.value = 0; 
                masterGain.gain.setValueAtTime(0, t0); 
                masterGain.gain.linearRampToValueAtTime(voiceGainPeak, t1); 
                masterGain.gain.setValueAtTime(voiceGainPeak, t2); 
                masterGain.gain.linearRampToValueAtTime(0.0001, t3); 

                masterGain.connect(panner);
                panner.connect(window.masterCompressor);
                if (maxEcho > 0) {
                    panner.connect(delayNode);
                }

                let oscs = [];
                if (s.wave === 'organ') {
                    let o1 = actx.createOscillator(); o1.type = 'sine'; o1.frequency.value = freq / 2;
                    let g1 = actx.createGain(); g1.gain.value = 0.6; o1.connect(g1); g1.connect(masterGain); oscs.push(o1);
                    let o2 = actx.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq;
                    let g2 = actx.createGain(); g2.gain.value = 1.0; o2.connect(g2); g2.connect(masterGain); oscs.push(o2);
                    let o3 = actx.createOscillator(); o3.type = 'triangle'; o3.frequency.value = freq * 2;
                    let g3 = actx.createGain(); g3.gain.value = 0.4; o3.connect(g3); g3.connect(masterGain); oscs.push(o3);
                } else if (s.wave === 'darkpad') {
                    let osc = actx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = freq;
                    let filter = actx.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 2; 
                    filter.frequency.setValueAtTime(300, t0); filter.frequency.linearRampToValueAtTime(1000, t1); filter.frequency.linearRampToValueAtTime(300, t3);
                    osc.connect(filter); filter.connect(masterGain); oscs.push(osc);
                } else if (s.wave === 'chime') {
                    let o1 = actx.createOscillator(); o1.type = 'sine'; o1.frequency.value = freq;
                    let g1 = actx.createGain(); g1.gain.value = 0.8; o1.connect(g1); g1.connect(masterGain); oscs.push(o1);
                    let o2 = actx.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2.76;
                    let g2 = actx.createGain(); g2.gain.value = 0.4; o2.connect(g2); g2.connect(masterGain); oscs.push(o2);
                } else if (s.wave === 'detuned_saw') {
                    let o1 = actx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = freq;
                    let g1 = actx.createGain(); g1.gain.value = 0.6; o1.connect(g1); g1.connect(masterGain); oscs.push(o1);
                    let o2 = actx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = freq * 1.015; // leichte Verstimmung
                    let g2 = actx.createGain(); g2.gain.value = 0.6; o2.connect(g2); g2.connect(masterGain); oscs.push(o2);
                } else if (s.wave === 'noise') {
                    // Generiere Rauschen
                    let bufferSize = actx.sampleRate * Math.max(0.1, (t3 - t0 + 0.2));
                    let buffer = actx.createBuffer(1, bufferSize, actx.sampleRate);
                    let data = buffer.getChannelData(0);
                    for (let i = 0; i < bufferSize; i++) {
                        data[i] = Math.random() * 2 - 1;
                    }
                    let noiseNode = actx.createBufferSource();
                    noiseNode.buffer = buffer;

                    let filter = actx.createBiquadFilter();
                    filter.type = 'bandpass';
                    filter.frequency.value = freq; // Filter das Rauschen um die Grundfrequenz
                    filter.Q.value = 1.5;

                    noiseNode.connect(filter);
                    filter.connect(masterGain);

                    // BufferSourceNodes haben eine ähnliche API wie Oszillatoren
                    oscs.push(noiseNode);
                } else {
                    const safeWave = ['sine', 'triangle', 'sawtooth', 'square'].includes(s.wave) ? s.wave : 'sine';
                    let osc = actx.createOscillator(); osc.type = safeWave; osc.frequency.value = freq;
                    osc.connect(masterGain); oscs.push(osc);
                }

                oscs.forEach(o => {
                    o.start(t0);
                    o.stop(t3 + 0.2);
                    window.activeOscillators.push(o);
                });
                if (t3 + 0.2 > maxNoteEndTime) maxNoteEndTime = t3 + 0.2;
            });
        }

        if (playedCount === 0) {
            alert(t.alert_no_points || "Mit diesen Einstellungen wurden keine Punkte gefunden!");
        } else if (typeof window.setTelemetryState === 'function') {
            if (usesWarmPaper && !usesClassicSynth) {
                window.setTelemetryState('STATUS: PLAYING // WARM PAPER', 'ENGINE: WARM PAPER');
            } else {
                window.setTelemetryState('STATUS: PLAYING // CLASSIC SYNTH', 'ENGINE: CLASSIC SYNTH');
                const finishMs = Math.max(250, (maxNoteEndTime - now + (maxEcho > 0 ? 1.0 : 0.2)) * 1000);
                const endTimer = setTimeout(() => {
                    if (typeof window.setTelemetryState === 'function') {
                        window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
                    }
                    if (typeof window.onAudioPlaybackComplete === 'function') {
                        try { window.onAudioPlaybackComplete(); } catch (_) {}
                    }
                }, finishMs);
                window.audioTimeouts.push(endTimer);
            }
        }

    } catch (e) { alert((t.alert_audio_error || "Audio-Fehler: ") + e.message); }
};


window.playJodelPanoAudio = async function(panoId) {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    if (!window.ChimeraJodelBridge) {
        alert(typeof window.solT === 'function' ? window.solT('err_chimera_not_loaded', "Chimera Vocal-Engine ist nicht geladen.") : "Chimera Vocal-Engine ist nicht geladen.");
        return;
    }

    const actx = window.unlockAudioSynchronously(
        window.activeSynth && window.activeSynth[panoId]
            ? Math.max(0.45, parseFloat(window.activeSynth[panoId].volume) || 0.45)
            : 0.7
    );
    console.log('[Audio] Chimera Pano State:', actx.state, 'MasterGain:', window.masterGain ? window.masterGain.gain.value : null);

    let sequence = window.panoJodelSequences ? window.panoJodelSequences[panoId] : null;
    const isDirtyPano = Boolean(window._panoJodelDirty && window._panoJodelDirty[panoId]);
    if (!sequence || sequence.engine !== 'chimera' || isDirtyPano) {
        if (window._panoJodelRecomposeTimers && window._panoJodelRecomposeTimers[panoId]) {
            clearTimeout(window._panoJodelRecomposeTimers[panoId]);
            delete window._panoJodelRecomposeTimers[panoId];
        }
        if (!window.panoDataCache[panoId] && window.panoramenDaten) {
            const panoObj = window.panoramenDaten.find(p => String(p.id) === String(panoId));
            const rawUrl = panoObj && (panoObj.arrayUrl || panoObj.array_url);
            if (rawUrl) {
                try {
                    if (typeof rawUrl === 'string' && (rawUrl.trim().startsWith('{') || rawUrl.trim().startsWith('['))) {
                        window.panoDataCache[panoId] = JSON.parse(rawUrl);
                    } else if (typeof rawUrl === 'object') {
                        window.panoDataCache[panoId] = rawUrl;
                    } else {
                        const r = await fetch(rawUrl);
                        if (r.ok) window.panoDataCache[panoId] = await r.json();
                    }
                } catch (e) { console.warn('[Chimera] Contour fetch fallback error:', e); }
            }
        }
        if (window.panoDataCache && window.panoDataCache[panoId] && typeof window.jodelComposePano === 'function') {
            await window.jodelComposePano(panoId, { silent: Boolean(sequence && isDirtyPano) });
            sequence = window.panoJodelSequences ? window.panoJodelSequences[panoId] : null;
        }
        if (!sequence || sequence.engine !== 'chimera') {
            if (window.panoJodelSequences) window.panoJodelSequences[panoId] = null;
            alert(t.alert_gen_ai_comp_first || "Bitte klicke zuerst auf das Berg-Symbol (Jodel generieren), um die Jodel-Stimme zu berechnen.");
            return;
        }
    }

    const activeVoice = (window.activeSynth && window.activeSynth[panoId] && window.activeSynth[panoId].voiceCharacter !== undefined)
        ? window.activeSynth[panoId].voiceCharacter
        : (sequence.body ? sequence.body.female : 0.25);

    const btnPlay = document.getElementById(`btn-jodel-play-${panoId}`);
    if (btnPlay && btnPlay.dataset.waitingHq === '1') return;
    const myWaitToken = window._audioPlaybackToken || 0;
    if (
        typeof window.ChimeraJodelBridge.hasCachedHq === 'function' &&
        !window.ChimeraJodelBridge.hasCachedHq(sequence, { body: { female: activeVoice, child: 0 } }) &&
        window._panoHqRenderPromises &&
        window._panoHqRenderPromises[panoId]
    ) {
        const prevPlayHtml = btnPlay ? btnPlay.innerHTML : null;
        if (btnPlay) {
            btnPlay.dataset.waitingHq = '1';
            btnPlay.innerHTML = '⏳';
            btnPlay.disabled = true;
        }
        try {
            await Promise.race([
                window._panoHqRenderPromises[panoId].catch(() => {}),
                new Promise(resolve => setTimeout(resolve, 2000))
            ]);
        } finally {
            if (btnPlay) {
                btnPlay.dataset.waitingHq = '0';
                if (prevPlayHtml !== null) btnPlay.innerHTML = prevPlayHtml;
                btnPlay.disabled = false;
            }
        }
        if ((window._audioPlaybackToken || 0) !== myWaitToken) return;
        if (btnPlay && !btnPlay.isConnected) return;
        if (window.currentOpenPano && String(window.currentOpenPano.id) !== String(panoId)) return;
    }

    window.stopAllAudio();
    if (window.ChimeraJodelBridge && typeof window.ChimeraJodelBridge.unlockAudio === 'function') {
        window.ChimeraJodelBridge.unlockAudio();
    }

    if (btnPlay) {
        btnPlay.style.background = '#FF6600';
        btnPlay.style.color = '#1a1a1a';
    }
    if (typeof window.setTelemetryState === 'function') {
        window.setTelemetryState('STATUS: PLAYING // CHIMERA JODEL', 'ENGINE: CHIMERA JODEL');
    }

    if (typeof window.startPanoAnatomyView === 'function') {
        void window.startPanoAnatomyView(panoId);
    }

    try {
        const soloFlag = (typeof window._getVoxModeForTarget === 'function')
            ? (window._getVoxModeForTarget(panoId) === 'solo')
            : Boolean(window.activeSynth && window.activeSynth[panoId] && window.activeSynth[panoId].mode !== 'chord');
        await window.ChimeraJodelBridge.playPlan(sequence, {
            body: { female: activeVoice, child: 0 },
            solo: soloFlag
        }, {
            onComplete: () => {
                if (btnPlay) {
                    btnPlay.style.background = '';
                    btnPlay.style.color = '';
                }
                if (typeof window.setTelemetryState === 'function') {
                    window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
                }
            }
        });
    } catch (e) {
        console.error("Chimera Jodel Pano Playback Fehler:", e);
        if (btnPlay) {
            btnPlay.style.background = '';
            btnPlay.style.color = '';
        }
        if (typeof window.setTelemetryState === 'function') {
            window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
        }
        alert((t.alert_audio_error || "Audio-Fehler: ") + e.message);
    }
};

window.playVinylAudio = async function(vinylArray) {
    const actx = window.unlockAudioSynchronously();
    console.log('[Audio] State:', actx.state, 'MasterGain:', window.masterGain ? window.masterGain.gain.value : null);
    if (typeof window.stopAllAudio === 'function') {
        window.stopAllAudio();
    }

    let synthSettings = {
        mode: 'lr',
        scale: document.getElementById('sel_vinyl_scale')?.value || 'pentatonic',
        oktaven: parseInt(document.getElementById('sel_vinyl_octaves')?.value) || 4,
        range: 100,
        wave: document.getElementById('sel_vinyl_wave')?.value || 'chime',
        volume: 0.2,
        duration: parseFloat(document.getElementById('range_vinyl_speed')?.value || 15),
        attack: 0.1,
        release: 0.5,
        echo: 0.4
    };

    if(actx.state === 'suspended') await actx.resume();

    let rpm = Math.max(1, parseFloat(document.getElementById('range_vinyl_speed')?.value || 33));
    let getVinylDuration = (currentRpm) => {
        let totalRotations = (typeof window.getVinylTotalRotations === 'function')
            ? window.getVinylTotalRotations()
            : ((typeof window.vinylTotalRotations !== 'undefined') ? window.vinylTotalRotations : 20);
        return (totalRotations / Math.max(1, currentRpm)) * 60;
    };

    const prismActive = (synthSettings.wave && synthSettings.wave.startsWith('prism_')) ||
        (window.PrismAppBridge && typeof window.PrismAppBridge.isVinylOpen === 'function' && window.PrismAppBridge.isVinylOpen());
    if (prismActive && window.PrismAppBridge && typeof window.PrismAppBridge.playVinylPrism === 'function') {
        await window.PrismAppBridge.playVinylPrism(vinylArray, synthSettings);
        return;
    }

    if (synthSettings.wave === 'warm_paper' && window.WarmSynthEngine && typeof window.WarmSynthEngine.playVinyl === 'function') {
        window.vinylAudioState = {
            isWarmPaper: true,
            actx: actx,
            synthSettings: synthSettings,
            getVinylDuration: getVinylDuration
        };
        if (typeof window.setTelemetryState === 'function') {
            window.setTelemetryState('STATUS: PLAYING // WARM PAPER', 'ENGINE: WARM PAPER');
        }
        await window.WarmSynthEngine.playVinyl(vinylArray, synthSettings, {
            rpm: rpm,
            getVinylDuration: getVinylDuration,
            onComplete: () => {
                if (typeof window.stopAllAudio === 'function') {
                    window.stopAllAudio();
                }
                window.vinylIsPlaying = false;
                let btnPlay = document.getElementById('btn-vinyl-play');
                if (btnPlay) { btnPlay.style.background = ''; btnPlay.style.color = ''; }
            }
        });
        return;
    }

    let baseFreqs = generateScale(synthSettings.scale, synthSettings.oktaven);

    // Smooth the array heavily so it's not crazy noisy for every pixel
    let stepSize = 30; // Read a value every N pixels
    let smoothArray = [];
    for (let i = 0; i < vinylArray.length; i += stepSize) {
        smoothArray.push(vinylArray[i]);
    }

    if (smoothArray.length === 0) return;

    let maxY = -Infinity;
    let minY = Infinity;
    for (let i = 0; i < smoothArray.length; i++) {
        if (smoothArray[i] > maxY) maxY = smoothArray[i];
        if (smoothArray[i] < minY) minY = smoothArray[i];
    }
    let span = maxY - minY || 1;

    let points = smoothArray.map((y, idx) => {
        let h = 1.0 - ((y - minY) / span); // Invert Y
        return { relativeHoehe: h, x: idx };
    });

    // Total playback time based on current RPM and 20 rotations
    let totalTime = getVinylDuration(rpm);

    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};

    if(actx.state === 'suspended') await actx.resume();
    let startTime = actx.currentTime;

    const osc = actx.createOscillator();
    const gain = actx.createGain();
    const panner = actx.createStereoPanner();
    let filter = null;
    let osc2 = null;
    let osc3 = null;
    let noise = null;

    if (synthSettings.wave === 'organ') {
        osc.type = 'sine';
        const gFund = actx.createGain(); gFund.gain.value = 1.0;
        osc.connect(gFund); gFund.connect(gain);

        osc3 = actx.createOscillator();
        osc3.type = 'sine';
        const gSub = actx.createGain(); gSub.gain.value = 0.6;
        osc3.connect(gSub); gSub.connect(gain);
        window.activeOscillators.push(osc3);

        osc2 = actx.createOscillator();
        osc2.type = 'triangle';
        const gOct = actx.createGain(); gOct.gain.value = 0.4;
        osc2.connect(gOct); gOct.connect(gain);
        window.activeOscillators.push(osc2);
    } else if (synthSettings.wave === 'darkpad') {
        osc.type = 'sawtooth';
        filter = actx.createBiquadFilter();
        filter.type = 'lowpass'; filter.frequency.value = 800;
        osc.connect(filter); filter.connect(gain);
    } else if (synthSettings.wave === 'chime') {
        osc.type = 'sine';
        osc2 = actx.createOscillator();
        osc2.type = 'triangle';
        osc2.connect(gain);
        window.activeOscillators.push(osc2);
        osc.connect(gain);
    } else if (synthSettings.wave === 'noise') {
        const bufferSize = actx.sampleRate * 2.0;
        const buffer = actx.createBuffer(1, bufferSize, actx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let j = 0; j < bufferSize; j++) { data[j] = Math.random() * 2 - 1; }
        noise = actx.createBufferSource();
        noise.buffer = buffer;
        noise.loop = true;
        filter = actx.createBiquadFilter();
        filter.type = 'bandpass'; filter.Q.value = 10;
        noise.connect(filter); filter.connect(gain);
        window.activeOscillators.push(noise);
    } else if (synthSettings.wave === 'detuned_saw') {
        osc.type = 'sawtooth';
        osc2 = actx.createOscillator();
        osc2.type = 'sawtooth';
        osc2.connect(gain);
        window.activeOscillators.push(osc2);
        osc.connect(gain);
    } else {
        const safeWave = ['sine', 'triangle', 'sawtooth', 'square'].includes(synthSettings.wave)
            ? synthSettings.wave
            : 'sine';
        osc.type = safeWave;
        osc.connect(gain);
    }

    if (synthSettings.echo > 0) {
        const delayNode = actx.createDelay();
        delayNode.delayTime.value = synthSettings.echo;
        const feedback = actx.createGain();
        feedback.gain.value = 0.4;
        gain.connect(delayNode);
        delayNode.connect(feedback);
        feedback.connect(delayNode);
        delayNode.connect(panner);
    } else {
        gain.connect(panner);
    }

    panner.connect(window.masterCompressor);

    // Store state for dynamic speed updates
    window.vinylAudioState = {
        actx,
        gain,
        osc,
        osc2,
        osc3,
        noise,
        filter,
        panner,
        synthSettings,
        baseFreqs,
        points,
        startTime,
        getVinylDuration,
        stopTimeoutId: null
    };

    window.scheduleVinylAudioEvents(rpm, startTime);

    // Initial values
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(synthSettings.volume, startTime + 0.1);

    osc.start(startTime);
    window.activeOscillators.push(osc);

    if (osc2) {
        osc2.start(startTime);
    }
    if (osc3) {
        osc3.start(startTime);
    }
    if (noise) {
        noise.start(startTime);
    }
    if (typeof window.setTelemetryState === 'function') {
        window.setTelemetryState('STATUS: PLAYING // CLASSIC SYNTH', 'ENGINE: CLASSIC SYNTH');
    }
};

window.scheduleVinylAudioEvents = function(rpm, scheduleFromTime) {
    let state = window.vinylAudioState;
    if (!state || state.isJodel) return;

    let actx = state.actx;
    let totalTime = state.getVinylDuration(rpm);
    let timePerPoint = totalTime / state.points.length;
    let now = actx.currentTime;

    // We only schedule points that occur after the current time
    // If scheduleFromTime is specified, we use that as the base time for calculating delays.
    let baseTime = state.startTime;

    // Cancel all previously scheduled values from 'now' onwards
    state.panner.pan.cancelScheduledValues(now);
    if (state.filter) state.filter.frequency.cancelScheduledValues(now);
    state.osc.frequency.cancelScheduledValues(now);
    if (state.osc2) state.osc2.frequency.cancelScheduledValues(now);
    if (state.osc3) state.osc3.frequency.cancelScheduledValues(now);
    state.gain.gain.cancelScheduledValues(now);

    // We only want to update the timeout if it exists
    if (state.stopTimeoutId) {
        clearTimeout(state.stopTimeoutId);
    }

    // How much time has passed since start relative to the NEW total time?
    // Actually, it's easier to just calculate the current progress from UI and start from there,
    // but we can also just compute absolute times for all points and only apply the ones in the future.
    let progress = (typeof window.vinylProgress !== 'undefined') ? window.vinylProgress : 0;
    let startIndex = Math.floor(progress * state.points.length);

    // Base time for the remainder of the track
    let remainderTime = totalTime * (1.0 - progress);

    for (let i = startIndex; i < state.points.length; i++) {
        let p = state.points[i];
        // Calculate delay relative to the start of the remainder
        let remainingPoints = state.points.length - startIndex;
        let delayFromNow = ((i - startIndex) / remainingPoints) * remainderTime;

        let index = Math.floor(p.relativeHoehe * (state.synthSettings.range / 100) * (state.baseFreqs.length - 1));
        index = Math.max(0, Math.min(index, state.baseFreqs.length - 1));
        let freq = state.baseFreqs[index];

        let panValue = -0.5 + (i / state.points.length);
        let noteStartTime = now + delayFromNow;

        state.panner.pan.setValueAtTime(panValue, noteStartTime);

        if (state.synthSettings.wave === 'noise' && state.filter) {
            state.filter.frequency.setValueAtTime(freq, noteStartTime);
        } else {
            state.osc.frequency.setValueAtTime(freq, noteStartTime);
            if (state.osc2 && state.synthSettings.wave === 'organ') {
                state.osc2.frequency.setValueAtTime(freq * 2, noteStartTime);
            } else if (state.osc2 && state.synthSettings.wave === 'chime') {
                state.osc2.frequency.setValueAtTime(freq * 2.01, noteStartTime);
            } else if (state.osc2 && state.synthSettings.wave === 'detuned_saw') {
                state.osc2.frequency.setValueAtTime(freq * 1.02, noteStartTime);
            }
            if (state.osc3 && state.synthSettings.wave === 'organ') {
                state.osc3.frequency.setValueAtTime(freq / 2, noteStartTime);
            }
        }

        // MIDI Send Logic
        if (window.midiOutput && typeof window.sendMidiNote === 'function') {
            let midiPitch = window.freqToMidiPitch(freq);
            let midiVelocity = 100; // default for non-AI

            // Calculate note duration (time until next note, or small gap)
            let noteDurationMs = (timePerPoint * 1000) * 0.9;
            let delayMs = delayFromNow * 1000;

            let chInput = document.getElementById('num_midi_channel');
            let channel = chInput ? parseInt(chInput.value) : 1;

            window.sendMidiNote(midiPitch, midiVelocity, noteDurationMs, delayMs, channel);
        }
    }

    // Fade out at the end
    let endTime = now + remainderTime;
    state.gain.gain.setValueAtTime(state.synthSettings.volume, Math.max(now, endTime - 0.5));
    state.gain.gain.linearRampToValueAtTime(0.01, endTime);

    try {
        state.osc.stop(endTime);
        if (state.osc2) state.osc2.stop(endTime);
        if (state.osc3) state.osc3.stop(endTime);
        if (state.noise) state.noise.stop(endTime);
    } catch(e) {
        // May throw if already stopped
    }

    // Automatically stop rotation when audio finishes
    console.log(`scheduleVinylAudioEvents: totalTime=${totalTime}, progress=${progress}, remainderTime=${remainderTime}, rpm=${rpm}`);
    state.stopTimeoutId = setTimeout(() => {
        console.log("TIMEOUT FIRED! time elapsed: ", performance.now() - now);
        if (typeof window.stopAllAudio === 'function') {
            window.stopAllAudio();
        }
        if (typeof window.stopVinylRotation === 'function') {
            window.stopVinylRotation();
        }
        window.vinylIsPlaying = false;
        let btnPlay = document.getElementById('btn-vinyl-play');
        if (btnPlay) { btnPlay.style.background = ''; btnPlay.style.color = ''; }
    }, remainderTime * 1000);
    window.audioTimeouts.push(state.stopTimeoutId);
};

window.updateVinylAudioSpeed = function(newRPM) {
    if (!window.vinylAudioState) return;
    if (window.vinylAudioState.isPrism && window.PrismAppBridge && typeof window.PrismAppBridge.updateVinylSpeed === 'function') {
        window.PrismAppBridge.updateVinylSpeed(newRPM);
    } else if (window.vinylAudioState.isWarmPaper && window.WarmSynthEngine && typeof window.WarmSynthEngine.updateVinylSpeed === 'function') {
        window.WarmSynthEngine.updateVinylSpeed(newRPM);
    } else if (window.vinylAudioState.isJodel && window.vinylJodelSequence && window.ChimeraJodelBridge) {
        clearTimeout(window._vinylJodelSpeedTimer);
        window._vinylJodelSpeedTimer = setTimeout(() => {
            if (!window.vinylIsPlaying || !window.vinylAudioState || !window.vinylAudioState.isJodel || !window.vinylJodelSequence) return;
            const rpm = Math.max(1, parseFloat(newRPM) || 33);
            const progress = (typeof window.vinylProgress !== 'undefined') ? window.vinylProgress : 0;
            const startOffsetSec = progress * (window.vinylJodelSequence.totalTime || 36);
            const voiceVal = parseFloat(document.getElementById('range_vinyl_voice')?.value ?? 0.25);
            window.ChimeraJodelBridge.playPlan(window.vinylJodelSequence, {
                speedMultiplier: rpm / 33.0,
                startOffsetSec,
                body: { female: voiceVal, child: 0 },
                solo: (typeof window._getVoxModeForTarget === 'function') ? (window._getVoxModeForTarget(null) === 'solo') : (window._vinylJodelMode !== 'chor')
            }, {
                onComplete: () => {
                    if (typeof window.stopVinylRotation === 'function') window.stopVinylRotation();
                    window.vinylIsPlaying = false;
                    window.isPlayingJodelVinyl = false;
                    const btnJodelPlay = document.getElementById('btn-jodel-play');
                    if (btnJodelPlay) {
                        btnJodelPlay.style.background = '';
                        btnJodelPlay.style.color = '';
                    }
                    if (typeof window.setTelemetryState === 'function') {
                        window.setTelemetryState('STATUS: READY // CHIMERA JODEL', 'ENGINE: READY');
                    }
                }
            }).catch(e => console.warn('Vinyl Jodel RPM update error:', e));
        }, 90);
    } else if (!window.vinylAudioState.isJodel) {
        window.scheduleVinylAudioEvents(newRPM, window.vinylAudioState.actx.currentTime);
    }
};

// Stoppt laufendes Audio sauber, sobald App/Tab in den Hintergrund wechselt oder gesperrt wird
if (!window._solBackgroundAudioBound) {
    window._solBackgroundAudioBound = true;
    const stopOnHide = () => {
        if (typeof window.stopAllAudio === 'function') {
            window.stopAllAudio();
        }
    };
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopOnHide();
    });
    window.addEventListener('pagehide', stopOnHide);
}
