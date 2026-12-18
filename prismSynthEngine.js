/**
 * prismSynthEngine.js
 * ---------------------------------------------------------------------------
 * Polyphone Live-Web-Audio-Engine für das SoundOfLandscape Prism Studio.
 * - Arbeitet sowohl isoliert (test-prism.html) als auch mit window.getAudioCtx()
 *   und window.masterCompressor (audio.js).
 * - Unterstützt Studio Pad, Gothic Organ, Full Orchestra, Analog Warm & Glass Chime.
 * - Sample-genauer Lookahead-Scheduler mit Loop, Seek, Pause/Resume, Live-BPM
 *   und optionaler Web-MIDI-Ausgabe über window.sendMidiNote().
 * ---------------------------------------------------------------------------
 */
(function(root) {
    'use strict';

    const SOUNDS = [
        { id: 'orchestra', name: 'Full Orchestra' },
        { id: 'studio',    name: 'Studio Pad' },
        { id: 'gothic',    name: 'Gothic Organ' },
        { id: 'warm',      name: 'Analog Warm' },
        { id: 'glass',     name: 'Glass Chime' }
    ];

    const PAN_SPREAD = [-0.45, -0.2, 0.05, 0.3, 0.0];

    let localCtx = null;
    let busNodes = null;
    let reverbBuffer = null;

    const state = {
        voices: [[71, 67, 62, 59, 43], [71, 66, 63, 59, 47], [72, 67, 64, 60, 48], [72, 67, 63, 60, 48]],
        chords: ['G', 'B', 'C', 'Cm'],
        weights: null,
        bpm: 90,
        beatsPerChord: 4,
        sound: 'orchestra',
        volume: 0.75,
        midiEnabled: false,
        loop: true,
        onComplete: null,
        onChordChange: null,
        lastReportedChordIdx: -1,
        playing: false,
        pausedPosition: 0,
        startCtxTime: 0,
        nextStepIndex: 0,
        nextStepCtxTime: 0,
        schedulerTimer: null,
        activeNotes: new Set()
    };

    function peekAudioContext() {
        return (busNodes && busNodes.ctx) || localCtx || root.audioCtx || null;
    }

    function getAudioContext() {
        if (typeof root.getAudioCtx === 'function') {
            return root.getAudioCtx();
        }
        if (!localCtx) {
            const AudioCtx = root.AudioContext || root.webkitAudioContext;
            if (!AudioCtx) throw new Error('Web Audio API wird nicht unterstützt.');
            localCtx = new AudioCtx();
        }
        return localCtx;
    }

    function createImpulseResponse(ctx, durationSec, decay) {
        const rate = ctx.sampleRate;
        const length = Math.floor(rate * durationSec);
        const impulse = ctx.createBuffer(2, length, rate);
        for (let ch = 0; ch < 2; ch++) {
            const data = impulse.getChannelData(ch);
            let lp = 0;
            for (let i = 0; i < length; i++) {
                const env = Math.pow(1 - i / length, decay);
                const white = (Math.random() * 2 - 1) * env;
                // Sanfter Tiefpass für warmen Studio-Hall ohne Zischen
                lp = lp * 0.68 + white * 0.32;
                data[i] = lp;
            }
        }
        return impulse;
    }

    function ensureBuses(ctx) {
        if (busNodes && busNodes.ctx === ctx) return busNodes;

        const targetDest = root.masterCompressor || ctx.destination;
        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(state.volume, ctx.currentTime);

        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.setValueAtTime(-16, ctx.currentTime);
        limiter.knee.setValueAtTime(24, ctx.currentTime);
        limiter.ratio.setValueAtTime(6, ctx.currentTime);
        limiter.attack.setValueAtTime(0.005, ctx.currentTime);
        limiter.release.setValueAtTime(0.2, ctx.currentTime);

        // Stereo-Hall (Convolver) passend zur Sample-Rate des Contexts
        reverbBuffer = createImpulseResponse(ctx, 2.6, 2.4);
        const convolver = ctx.createConvolver();
        convolver.buffer = reverbBuffer;

        const reverbSend = ctx.createGain();
        reverbSend.gain.setValueAtTime(0.32, ctx.currentTime);

        const reverbReturn = ctx.createGain();
        reverbReturn.gain.setValueAtTime(0.45, ctx.currentTime);

        // Subtiles Stereo-Delay für Tiefe
        const delayNode = ctx.createDelay(1.0);
        delayNode.delayTime.setValueAtTime(0.28, ctx.currentTime);
        const delayFb = ctx.createGain();
        delayFb.gain.setValueAtTime(0.22, ctx.currentTime);
        const delayLp = ctx.createBiquadFilter();
        delayLp.type = 'lowpass';
        delayLp.frequency.setValueAtTime(1700, ctx.currentTime);
        const delayReturn = ctx.createGain();
        delayReturn.gain.setValueAtTime(0.18, ctx.currentTime);

        delayNode.connect(delayLp);
        delayLp.connect(delayFb);
        delayFb.connect(delayNode);
        delayLp.connect(delayReturn);

        reverbSend.connect(convolver);
        convolver.connect(reverbReturn);
        reverbSend.connect(delayNode);

        reverbReturn.connect(limiter);
        delayReturn.connect(limiter);
        limiter.connect(masterGain);
        masterGain.connect(targetDest);

        busNodes = { ctx, masterGain, dryBus: limiter, reverbSend };
        return busNodes;
    }

    function midiToFreq(midi) {
        return 440 * Math.pow(2, (midi - 69) / 12);
    }

    function getSecondsPerChord() {
        return (60 / Math.max(30, state.bpm)) * Math.max(0.1, state.beatsPerChord);
    }

    function getTotalDuration() {
        return getSecondsPerChord() * Math.max(1, state.voices.length);
    }

    function getTimeline() {
        const count = Math.max(1, state.voices.length);
        const totalDuration = getTotalDuration();
        if (root.PrismChordEngine && typeof root.PrismChordEngine.computeTimeline === 'function') {
            return root.PrismChordEngine.computeTimeline(count, totalDuration, state.weights);
        }
        let normWeights;
        if (Array.isArray(state.weights) && state.weights.length === count) {
            const clean = state.weights.map(w => (Number.isFinite(Number(w)) && Number(w) > 0) ? Number(w) : (1 / count));
            const sum = clean.reduce((a, b) => a + b, 0) || 1;
            normWeights = clean.map(w => w / sum);
        } else {
            normWeights = Array(count).fill(1 / count);
        }
        const chordDurations = normWeights.map(w => w * totalDuration);
        const chordStarts = [];
        let acc = 0;
        for (let i = 0; i < count; i++) {
            chordStarts.push(acc);
            acc += chordDurations[i];
        }
        return { chordStarts, chordDurations, totalDuration };
    }

    function findChordIndexAt(timeSec, tl) {
        const count = tl.chordStarts.length;
        if (count <= 1) return 0;
        const clamped = Math.max(0, Math.min(tl.totalDuration, timeSec));
        let lo = 0;
        let hi = count - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (tl.chordStarts[mid] <= clamped) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    }

    function createVoiceNote(ctx, buses, midi, voiceIdx, startTime, durationSec, soundId) {
        const freq = midiToFreq(midi);
        const isBass = voiceIdx === 4;

        const voiceEnv = ctx.createGain();
        const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
        if (panner.pan) {
            panner.pan.setValueAtTime(PAN_SPREAD[voiceIdx] || 0, startTime);
        }

        const oscs = [];
        const nodes = [voiceEnv, panner];
        let attack = 0.25;
        let release = 0.55;
        let peakGain = isBass ? 0.16 : 0.095;
        let reverbAmount = 0.45;

        if (soundId === 'studio') {
            attack = 0.35;
            release = 0.85;
            peakGain = isBass ? 0.15 : 0.085;
            reverbAmount = 0.55;

            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.Q.setValueAtTime(1.1, startTime);
            filter.frequency.setValueAtTime(isBass ? 420 : 950, startTime);
            filter.frequency.linearRampToValueAtTime(isBass ? 620 : 1850, startTime + Math.min(durationSec * 0.45, 0.9));
            filter.frequency.linearRampToValueAtTime(isBass ? 360 : 880, startTime + durationSec);

            const o1 = ctx.createOscillator();
            o1.type = 'sawtooth';
            o1.frequency.setValueAtTime(freq, startTime);
            o1.detune.setValueAtTime(-6, startTime);

            const o2 = ctx.createOscillator();
            o2.type = 'triangle';
            o2.frequency.setValueAtTime(freq, startTime);
            o2.detune.setValueAtTime(6, startTime);

            const g1 = ctx.createGain(); g1.gain.value = 0.55;
            const g2 = ctx.createGain(); g2.gain.value = 0.65;

            o1.connect(g1); o2.connect(g2);
            g1.connect(filter); g2.connect(filter);
            filter.connect(voiceEnv);
            oscs.push(o1, o2);
            nodes.push(o1, o2, g1, g2, filter);

        } else if (soundId === 'gothic') {
            attack = 0.09;
            release = 0.7;
            peakGain = isBass ? 0.18 : 0.085;
            reverbAmount = 0.78;

            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(isBass ? 650 : 2500, startTime);

            const partials = isBass
                ? [[0.5, 'sine', 0.75], [1, 'triangle', 0.6], [2, 'sine', 0.25]]
                : [[0.5, 'sine', 0.35], [1, 'sine', 0.75], [1.5, 'sine', 0.22], [2, 'triangle', 0.38], [3, 'sine', 0.12]];

            partials.forEach(([mult, type, amp], idx) => {
                const osc = ctx.createOscillator();
                osc.type = type;
                osc.frequency.setValueAtTime(freq * mult, startTime);
                osc.detune.setValueAtTime((idx - 1) * 2.5, startTime);
                const g = ctx.createGain();
                g.gain.value = amp;
                osc.connect(g);
                g.connect(filter);
                oscs.push(osc);
                nodes.push(osc, g);
            });
            filter.connect(voiceEnv);
            nodes.push(filter);

        } else if (soundId === 'orchestra') {
            attack = 0.32;
            release = 0.8;
            peakGain = isBass ? 0.17 : 0.085;
            reverbAmount = 0.65;

            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.Q.setValueAtTime(0.8, startTime);
            filter.frequency.setValueAtTime(isBass ? 380 : 1200, startTime);
            filter.frequency.linearRampToValueAtTime(isBass ? 560 : 2400, startTime + Math.min(durationSec * 0.4, 0.8));

            const detunes = isBass ? [0, -4] : [-10, 0, 10];
            detunes.forEach((d, idx) => {
                const osc = ctx.createOscillator();
                osc.type = (isBass && idx === 0) ? 'triangle' : 'sawtooth';
                osc.frequency.setValueAtTime(freq, startTime);
                osc.detune.setValueAtTime(d, startTime);
                const g = ctx.createGain();
                g.gain.value = 1 / detunes.length;
                osc.connect(g);
                g.connect(filter);
                oscs.push(osc);
                nodes.push(osc, g);
            });
            filter.connect(voiceEnv);
            nodes.push(filter);

        } else if (soundId === 'glass') {
            attack = 0.02;
            release = 1.1;
            peakGain = isBass ? 0.14 : 0.09;
            reverbAmount = 0.68;

            const partials = [[1, 'sine', 0.8], [2.002, 'triangle', 0.3], [3.99, 'sine', 0.12]];
            partials.forEach(([mult, type, amp]) => {
                const osc = ctx.createOscillator();
                osc.type = type;
                osc.frequency.setValueAtTime(freq * mult, startTime);
                const g = ctx.createGain();
                g.gain.setValueAtTime(amp, startTime);
                if (mult > 1) {
                    g.gain.exponentialRampToValueAtTime(0.01, startTime + Math.min(durationSec, 1.4));
                }
                osc.connect(g);
                g.connect(voiceEnv);
                oscs.push(osc);
                nodes.push(osc, g);
            });

        } else {
            // Analog Warm
            attack = 0.06;
            release = 0.6;
            peakGain = isBass ? 0.16 : 0.095;
            reverbAmount = 0.35;

            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.Q.setValueAtTime(1.4, startTime);
            filter.frequency.setValueAtTime(isBass ? 750 : 2100, startTime);
            filter.frequency.exponentialRampToValueAtTime(isBass ? 320 : 880, startTime + durationSec);

            const o1 = ctx.createOscillator();
            o1.type = 'sine';
            o1.frequency.setValueAtTime(freq, startTime);

            const o2 = ctx.createOscillator();
            o2.type = 'triangle';
            o2.frequency.setValueAtTime(freq, startTime);
            o2.detune.setValueAtTime(4, startTime);

            const g1 = ctx.createGain(); g1.gain.value = 0.75;
            const g2 = ctx.createGain(); g2.gain.value = 0.45;
            o1.connect(g1); o2.connect(g2);
            g1.connect(filter); g2.connect(filter);
            filter.connect(voiceEnv);
            oscs.push(o1, o2);
            nodes.push(o1, o2, g1, g2, filter);
        }

        const effAttack = Math.max(0.015, Math.min(attack, durationSec * 0.45));
        const attackEnd = startTime + effAttack;
        const noteEnd = startTime + durationSec;
        const holdEnd = Math.max(attackEnd + 0.005, noteEnd - 0.04);
        const releaseEnd = Math.max(holdEnd + 0.05, noteEnd + release);
        const stopAt = releaseEnd + 0.05;

        voiceEnv.gain.setValueAtTime(0.0001, startTime);
        voiceEnv.gain.linearRampToValueAtTime(peakGain, attackEnd);
        voiceEnv.gain.setValueAtTime(peakGain, holdEnd);
        voiceEnv.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

        const reverbTap = ctx.createGain();
        reverbTap.gain.setValueAtTime(reverbAmount, startTime);
        nodes.push(reverbTap);

        voiceEnv.connect(panner);
        panner.connect(buses.dryBus);
        panner.connect(reverbTap);
        reverbTap.connect(buses.reverbSend);

        const record = {
            oscs,
            nodes,
            voiceEnv,
            startTime,
            cleaned: false,
            timer: null
        };

        function cleanup() {
            if (record.cleaned) return;
            record.cleaned = true;
            if (record.timer) {
                clearTimeout(record.timer);
                record.timer = null;
            }
            record.nodes.forEach(n => {
                try { n.disconnect(); } catch (_) {}
            });
            state.activeNotes.delete(record);
        }

        if (oscs[0]) oscs[0].onended = cleanup;
        oscs.forEach(osc => {
            osc.start(startTime);
            osc.stop(stopAt);
        });

        const cleanupMs = Math.max(120, (stopAt - ctx.currentTime) * 1000 + 120);
        record.timer = setTimeout(cleanup, cleanupMs);
        state.activeNotes.add(record);
    }

    function scheduleChordAt(ctx, buses, chordIdx, startTime, durationSec) {
        const chordVoices = state.voices[chordIdx];
        if (!Array.isArray(chordVoices)) return;

        chordVoices.forEach((midi, voiceIdx) => {
            if (Number.isFinite(midi)) {
                createVoiceNote(ctx, buses, midi, voiceIdx, startTime, durationSec, state.sound);
            }
        });

        if (state.midiEnabled && root.midiOutput && typeof root.sendMidiNote === 'function') {
            const delayMs = Math.max(0, (startTime - ctx.currentTime) * 1000);
            const durMs = Math.max(100, durationSec * 920);
            const chInput = root.document ? root.document.getElementById('num_midi_channel') : null;
            const channel = chInput ? parseInt(chInput.value, 10) || 1 : 1;
            chordVoices.forEach((midi, idx) => {
                root.sendMidiNote(midi, idx === 4 ? 88 : 76, durMs, delayMs, channel);
            });
        }
    }

    function fadeOutActiveNotes(ctx) {
        const now = ctx ? ctx.currentTime : 0;
        Array.from(state.activeNotes).forEach(rec => {
            try {
                if (rec.voiceEnv && ctx) {
                    if (typeof rec.voiceEnv.gain.cancelAndHoldAtTime === 'function') {
                        rec.voiceEnv.gain.cancelAndHoldAtTime(now);
                    } else {
                        rec.voiceEnv.gain.cancelScheduledValues(now);
                        rec.voiceEnv.gain.setValueAtTime(Math.max(0.0001, rec.voiceEnv.gain.value), now);
                    }
                    rec.voiceEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
                }
                rec.oscs.forEach(osc => {
                    try { osc.stop(now + 0.1); } catch (_) {}
                });
            } catch (_) {}
        });
    }

    function cancelFutureScheduledNotes(ctx) {
        if (!ctx) return;
        const now = ctx.currentTime;
        Array.from(state.activeNotes).forEach(rec => {
            if (rec.startTime > now + 0.005) {
                try {
                    if (rec.timer) {
                        clearTimeout(rec.timer);
                        rec.timer = null;
                    }
                    rec.oscs.forEach(osc => {
                        try { osc.stop(now + 0.001); } catch (_) {}
                    });
                    rec.nodes.forEach(n => {
                        try { n.disconnect(); } catch (_) {}
                    });
                } catch (_) {}
                rec.cleaned = true;
                state.activeNotes.delete(rec);
            }
        });
    }

    function notifyChordChange(chordIdx) {
        if (chordIdx === state.lastReportedChordIdx) return;
        state.lastReportedChordIdx = chordIdx;
        if (typeof state.onChordChange === 'function') {
            try {
                state.onChordChange(chordIdx, state.chords[chordIdx]);
            } catch (_) {}
        }
    }

    function runScheduler() {
        if (!state.playing || !state.voices.length) return;
        const ctx = getAudioContext();
        const buses = ensureBuses(ctx);
        const tl = getTimeline();
        const lookaheadSec = 0.18;

        while (state.nextStepCtxTime < ctx.currentTime + lookaheadSec) {
            if (!state.loop && state.nextStepIndex >= state.voices.length) {
                break;
            }
            const chordIdx = state.nextStepIndex % state.voices.length;
            const durSec = Math.max(0.05, tl.chordDurations[chordIdx] || getSecondsPerChord());
            scheduleChordAt(ctx, buses, chordIdx, state.nextStepCtxTime, durSec);
            state.nextStepIndex += 1;
            state.nextStepCtxTime += durSec;
        }

        const pos = getPosition();
        notifyChordChange(pos.chordIndex);

        if (!state.loop && state.nextStepIndex >= state.voices.length && ctx.currentTime >= state.nextStepCtxTime) {
            const onDone = state.onComplete;
            stop();
            if (typeof onDone === 'function') {
                try { onDone(); } catch (_) {}
            }
        }
    }

    function stopScheduler() {
        if (state.schedulerTimer) {
            clearInterval(state.schedulerTimer);
            state.schedulerTimer = null;
        }
    }

    async function play(fromSec) {
        if (!state.voices.length) return;
        const ctx = getAudioContext();
        if (ctx.state === 'suspended') {
            await ctx.resume();
        }
        const buses = ensureBuses(ctx);
        buses.masterGain.gain.setValueAtTime(state.volume, ctx.currentTime);

        stopScheduler();
        fadeOutActiveNotes(ctx);

        const tl = getTimeline();
        const totalDur = tl.totalDuration;
        const rawOffset = Number.isFinite(fromSec) ? fromSec : state.pausedPosition;
        const offset = state.loop
            ? ((rawOffset % totalDur) + totalDur) % totalDur
            : Math.max(0, Math.min(Math.max(0, totalDur - 0.05), rawOffset));

        const now = ctx.currentTime + 0.03;
        state.playing = true;
        state.startCtxTime = now - offset;
        state.lastReportedChordIdx = -1;

        const currentChordIdx = findChordIndexAt(offset, tl);
        const chordStart = tl.chordStarts[currentChordIdx] || 0;
        const chordDur = Math.max(0.08, tl.chordDurations[currentChordIdx] || getSecondsPerChord());
        const elapsedInChord = Math.max(0, offset - chordStart);
        const remainingInChord = Math.max(0.08, chordDur - elapsedInChord);

        // Sofort aktuellen Akkord (ab Offset-Restdauer) anspielen
        scheduleChordAt(ctx, buses, currentChordIdx, now, remainingInChord);
        state.nextStepIndex = currentChordIdx + 1;
        state.nextStepCtxTime = now + remainingInChord;
        notifyChordChange(currentChordIdx);

        state.schedulerTimer = setInterval(runScheduler, 25);
    }

    function pause() {
        if (!state.playing) return;
        const pos = getPosition();
        state.pausedPosition = pos.currentTime;
        state.playing = false;
        stopScheduler();
        fadeOutActiveNotes(peekAudioContext());
    }

    function stop() {
        state.playing = false;
        state.pausedPosition = 0;
        state.lastReportedChordIdx = -1;
        stopScheduler();
        fadeOutActiveNotes(peekAudioContext());
    }

    function seek(timeSec) {
        const total = getTotalDuration();
        const raw = Number(timeSec) || 0;
        const clamped = state.loop
            ? (((raw % total) + total) % total)
            : Math.max(0, Math.min(Math.max(0, total - 0.02), raw));
        state.pausedPosition = clamped;
        if (state.playing) {
            void play(clamped);
        }
        return clamped;
    }

    function setProgression(chords, voices, weights) {
        if (Array.isArray(voices) && voices.length > 0) {
            state.chords = Array.isArray(chords) ? chords.slice() : voices.map((_, i) => `Seg ${i + 1}`);
            state.voices = voices.map(v => v.slice());
            state.weights = (Array.isArray(weights) && weights.length === voices.length) ? weights.slice() : null;
            state.lastReportedChordIdx = -1;
            if (state.playing) {
                void play(0);
            } else {
                state.pausedPosition = 0;
            }
        }
    }

    function setTempo(bpm, beatsPerChord) {
        const posBefore = getPosition().currentTime;
        const totalBefore = getTotalDuration();
        const ratio = totalBefore > 0 ? posBefore / totalBefore : 0;

        if (Number.isFinite(bpm)) state.bpm = Math.max(30, Math.min(220, bpm));
        if (Number.isFinite(beatsPerChord)) state.beatsPerChord = Math.max(0.1, Math.min(32, beatsPerChord));

        const tl = getTimeline();
        const newTotal = tl.totalDuration;
        const newTime = ratio * newTotal;

        if (!state.playing) {
            state.pausedPosition = newTime;
            return;
        }

        const ctx = peekAudioContext();
        if (!ctx) {
            state.pausedPosition = newTime;
            return;
        }

        const now = ctx.currentTime;
        cancelFutureScheduledNotes(ctx);
        state.startCtxTime = now - newTime;
        const currentChordIdx = findChordIndexAt(newTime, tl);
        const chordStart = tl.chordStarts[currentChordIdx] || 0;
        const chordDur = Math.max(0.05, tl.chordDurations[currentChordIdx] || getSecondsPerChord());
        const elapsedInChord = Math.max(0, newTime - chordStart);
        const remainingInChord = Math.max(0.05, chordDur - elapsedInChord);
        state.nextStepIndex = currentChordIdx + 1;
        state.nextStepCtxTime = now + remainingInChord;
        state.pausedPosition = newTime;
    }

    function setSound(soundId) {
        if (!SOUNDS.some(s => s.id === soundId)) return;
        state.sound = soundId;
        if (state.playing) {
            const pos = getPosition().currentTime;
            void play(pos);
        }
    }

    function setVolume(vol) {
        const v = Math.max(0, Math.min(1, Number(vol) || 0));
        state.volume = v;
        if (busNodes && busNodes.ctx && busNodes.masterGain) {
            const t = busNodes.ctx.currentTime;
            busNodes.masterGain.gain.cancelScheduledValues(t);
            busNodes.masterGain.gain.setValueAtTime(v, t);
        }
    }

    function setMidiEnabled(enabled) {
        state.midiEnabled = !!enabled;
    }

    function setLoop(bool) {
        state.loop = !!bool;
        return state.loop;
    }

    function setCallbacks(callbacks) {
        if (!callbacks || typeof callbacks !== 'object') return;
        if ('onComplete' in callbacks) {
            state.onComplete = typeof callbacks.onComplete === 'function' ? callbacks.onComplete : null;
        }
        if ('onChordChange' in callbacks) {
            state.onChordChange = typeof callbacks.onChordChange === 'function' ? callbacks.onChordChange : null;
        }
    }

    function setPlaybackProgress(progress01) {
        const p = Math.max(0, Math.min(1, Number(progress01) || 0));
        const total = getTotalDuration();
        const target = p >= 1 ? Math.max(0, total - 0.02) : p * total;
        return seek(target);
    }

    function getPosition() {
        const tl = getTimeline();
        const totalDuration = tl.totalDuration;
        const secPerChord = getSecondsPerChord();
        let currentTime = state.pausedPosition;

        if (state.playing) {
            const ctx = peekAudioContext();
            if (ctx) {
                const raw = Math.max(0, ctx.currentTime - state.startCtxTime);
                if (state.loop) {
                    currentTime = totalDuration > 0 ? (raw % totalDuration) : 0;
                } else {
                    currentTime = totalDuration > 0 ? Math.min(totalDuration, raw) : 0;
                }
            }
        }

        const chordIndex = findChordIndexAt(currentTime, tl);

        return {
            currentTime,
            totalDuration,
            secondsPerChord: secPerChord,
            chordIndex,
            playing: state.playing,
            bpm: state.bpm,
            beatsPerChord: state.beatsPerChord,
            sound: state.sound,
            loop: state.loop,
            timeline: tl
        };
    }

    function getProgress() {
        const pos = getPosition();
        const progress = pos.totalDuration > 0
            ? Math.max(0, Math.min(1, pos.currentTime / pos.totalDuration))
            : 0;
        return {
            progress,
            currentTime: pos.currentTime,
            totalDuration: pos.totalDuration,
            chordIndex: pos.chordIndex,
            playing: pos.playing
        };
    }

    /**
     * Erzeugt eine Standard-MIDI-Datei (SMF Type 0) als Uint8Array für direkten Download.
     */
    function exportMidiBytes() {
        const ppq = 480;
        const ticksPerChord = ppq * Math.max(1, state.beatsPerChord);
        const microPerQuarter = Math.round(60000000 / Math.max(30, state.bpm));

        function writeVarLen(val) {
            let v = Math.max(0, Math.floor(val));
            const bytes = [v & 0x7F];
            while ((v >>= 7) > 0) {
                bytes.unshift((v & 0x7F) | 0x80);
            }
            return bytes;
        }

        const track = [];
        // Tempo Meta Event (FF 51 03 tt tt tt)
        track.push(0x00, 0xFF, 0x51, 0x03,
            (microPerQuarter >> 16) & 0xFF,
            (microPerQuarter >> 8) & 0xFF,
            microPerQuarter & 0xFF
        );

        const tl = getTimeline();
        state.voices.forEach((chordVoices, chordIdx) => {
            const durSec = tl.chordDurations[chordIdx] || getSecondsPerChord();
            const chordTicks = Math.max(1, Math.round(durSec * (Math.max(30, state.bpm) / 60) * ppq));
            chordVoices.forEach((midi, idx) => {
                const note = Math.max(0, Math.min(127, Math.round(midi)));
                track.push(0x00, 0x90, note, idx === 4 ? 90 : 76);
            });
            chordVoices.forEach((midi, idx) => {
                const note = Math.max(0, Math.min(127, Math.round(midi)));
                const delta = idx === 0 ? writeVarLen(chordTicks) : [0x00];
                track.push(...delta, 0x80, note, 0x00);
            });
        });

        // End of Track
        track.push(0x00, 0xFF, 0x2F, 0x00);

        const header = [
            0x4D, 0x54, 0x68, 0x64, // MThd
            0x00, 0x00, 0x00, 0x06, // len 6
            0x00, 0x00,             // format 0
            0x00, 0x01,             // 1 track
            (ppq >> 8) & 0xFF, ppq & 0xFF
        ];

        const tLen = track.length;
        const trackHeader = [
            0x4D, 0x54, 0x72, 0x6B, // MTrk
            (tLen >> 24) & 0xFF,
            (tLen >> 16) & 0xFF,
            (tLen >> 8) & 0xFF,
            tLen & 0xFF
        ];

        return new Uint8Array([...header, ...trackHeader, ...track]);
    }

    root.PrismSynthEngine = {
        SOUNDS,
        play,
        pause,
        stop,
        seek,
        setProgression,
        setTempo,
        setSound,
        setVolume,
        setMidiEnabled,
        setLoop,
        setCallbacks,
        setPlaybackProgress,
        getPosition,
        getProgress,
        exportMidiBytes
    };
})(window);
