/**
 * chimera-jodel-bridge.js
 * ---------------------------------------------------------------------------
 * Isolierte Bridge zwischen SoundOfLandscape (Skyline Peak/Valley-Kontur)
 * und der kompilierten Rust/WASM-Engine von `jamesondh/chimera-vocal-synth`.
 *
 * Läuft als reines Vanilla JS (keine Build-Tools nötig für admin.html).
 * Benötigt einen sicheren Browser-Kontext (HTTPS oder http://localhost / 127.0.0.1)
 * für `AudioWorklet`.
 * ---------------------------------------------------------------------------
 */

(function(root) {
    'use strict';

    const BASE_PATH = 'experimental/chimera-jodel/dist';
    const WASM_URL = `${BASE_PATH}/chimera.wasm`;
    const WORKLET_URL = `${BASE_PATH}/chimera-worklet.js`;
    const SAMPLES_URL = `${BASE_PATH}/chimera-samples.bin`;

    const FULL_RATE = 48000;
    const LIGHT_RATE = 32000;
    const SPEED_PROBE_THRESHOLD = 0.85;
    const OVERLOAD_THRESHOLD = 0.90;
    const WARM_UP_MS = 2000;

    const SCALES = {
        major: [0, 2, 4, 5, 7, 9, 11],
        minor: [0, 2, 3, 5, 7, 8, 10],
        lydian: [0, 2, 4, 6, 7, 9, 11],
        dorian: [0, 2, 3, 5, 7, 9, 10],
        pentatonic: [0, 2, 4, 7, 9],
        hirajoshi: [0, 2, 3, 7, 8]
    };

    const enc = new TextEncoder();
    const dec = new TextDecoder();

    let wasmBytesCache = null;
    let wasmModule = null;
    let mainExports = null;
    let initWasmPromise = null;

    let audioCtx = null;
    let usesSharedAudioCtx = false;
    let workletNode = null;
    let masterGain = null;
    let workletReady = false;
    let workletInitPromise = null;
    let usingFallbackEngine = false;
    let usingSampleEngine = false;
    let usingCachedHqEngine = false;
    let workletProbeDone = false;
    let workletProbePassed = false;
    let wasmSpeedRatio = null;
    let wasmFailed = false;
    let lastErrorMessage = null;
    let currentSampleRate = FULL_RATE;
    let triedLighterRate = false;
    let builtAtMs = 0;
    let loadAtMs = 0;
    let slowLoad = 0;
    let rebuilding = false;
    let peakRmsSincePlay = 0;

    let sampleAtlasData = null;
    let sampleAtlasPromise = null;
    let sampleAtlasFailed = false;
    const ctxBufferCache = typeof WeakMap === 'function' ? new WeakMap() : null;
    let cachedNoiseBuffer = null;
    let activeSampleTiltFilters = [];

    const hqAudioCache = new Map();
    let activeHqJob = null;
    const vinylHqCache = new Map();
    const vinylHqInFlight = new Map();
    const vinylHqJobs = new Set();
    let vinylSeqCounter = 0;
    let cachedJodelReverb = null;
    let isPlayingVinylChords = false;

    let currentStepMeta = { vowel: 'o', kind: 'valley', f0Hz: 0, playing: false };

    const FALLBACK_VOWEL_FORMANTS = {
        o: [450, 800, 2500],
        u: [320, 680, 2400],
        i: [290, 2200, 3050],
        e: [420, 1950, 2750],
        ə: [500, 1500, 2550],
        a: [730, 1180, 2550]
    };
    let activeFallbackNodes = [];
    let activeChoirVoices = [];
    let activeChoirFaces = [];

    let currentVoiceMorph = 0.25; // 0 = männlich (tief), 1 = weiblich (hell)
    let isPlayingState = false;
    let speakIdCounter = 0;
    let activeUiTimers = [];
    let vinylChoirTimer = null;
    let telemetryListeners = new Set();
    let lastTelemetry = null;
    let lastRawTelemetry = null;
    let telemetryCount = 0;
    let currentSyllableLabel = '';

    /**
     * Prüft, ob AudioWorklet im aktuellen Browser-Kontext verfügbar ist.
     */
    function checkEnvironment() {
        if (!root.isSecureContext) {
            throw new Error(
                "AudioWorklet erfordert einen sicheren Kontext (HTTPS oder http://localhost / 127.0.0.1). " +
                "Aktueller Ursprung ist unsicher (z.B. file:// oder unverschlüsseltes HTTP)."
            );
        }
        const AudioCtx = root.AudioContext || root.webkitAudioContext;
        if (!AudioCtx || !AudioCtx.prototype || !('audioWorklet' in AudioCtx.prototype)) {
            throw new Error("Dieser Browser unterstützt die Web Audio AudioWorklet-API nicht.");
        }
        return AudioCtx;
    }

    /**
     * Lädt und kompiliert `chimera.wasm` einmalig für Main-Thread-Planer & Worklet.
     */
    async function ensureWasmCompiled() {
        if (wasmModule && mainExports) return true;
        if (wasmFailed) return false;
        if (initWasmPromise) return initWasmPromise;

        initWasmPromise = (async () => {
            if (typeof WebAssembly === 'undefined') {
                throw new Error("WebAssembly ist in diesem Browser deaktiviert.");
            }
            const res = await fetch(WASM_URL);
            if (!res.ok) {
                throw new Error(`Konnte Chimera WASM nicht laden (${WASM_URL}: HTTP ${res.status})`);
            }
            const bytes = await res.arrayBuffer();
            const mod = await WebAssembly.compile(bytes);
            if (WebAssembly.Module.imports(mod).length > 0) {
                throw new Error("Chimera WASM darf keine externen Imports verlangen.");
            }
            const inst = await WebAssembly.instantiate(mod, {});
            wasmBytesCache = bytes;
            wasmModule = mod;
            mainExports = inst.exports;
            return true;
        })();

        initWasmPromise.catch((err) => {
            initWasmPromise = null;
            wasmFailed = true;
            lastErrorMessage = err && err.message ? err.message : String(err);
            console.warn('[Chimera] WASM Main-Thread Init fehlgeschlagen, aktiviere JS-Fallback:', lastErrorMessage);
        });
        try {
            return await initWasmPromise;
        } catch (_) {
            return false;
        }
    }

    /**
     * Synchroner JSON-Aufruf an den Rust-Planer (`chimera_call`).
     */
    function callWasm(fn, args = {}) {
        if (!mainExports) {
            throw new Error("Chimera WASM noch nicht initialisiert.");
        }
        const e = mainExports;
        const payload = enc.encode(JSON.stringify({ fn, ...args }));
        const ptr = e.chimera_alloc(payload.length);
        new Uint8Array(e.memory.buffer, ptr, payload.length).set(payload);
        const status = e.chimera_call(ptr, payload.length);
        e.chimera_free(ptr, payload.length);

        const outBytes = new Uint8Array(e.memory.buffer, e.chimera_result_ptr(), e.chimera_result_len());
        const result = JSON.parse(dec.decode(outBytes));
        if (status !== 0) {
            throw new Error(`Chimera ${fn}: ${result.error || 'Unbekannter Fehler'}`);
        }
        return result;
    }

    function getOrCreateAudioContext(requestedRate) {
        if (typeof root.getAudioCtx === 'function') {
            const shared = root.getAudioCtx();
            if (shared && shared.state !== 'closed') {
                usesSharedAudioCtx = true;
                return shared;
            }
        }
        const AudioCtx = checkEnvironment();
        usesSharedAudioCtx = false;
        if (!audioCtx || audioCtx.state === 'closed') {
            if (requestedRate) {
                try {
                    audioCtx = new AudioCtx({ latencyHint: 'interactive', sampleRate: requestedRate });
                } catch (_) {
                    audioCtx = new AudioCtx({ latencyHint: 'interactive' });
                }
            } else {
                audioCtx = new AudioCtx({ latencyHint: 'interactive' });
            }
        }
        return audioCtx;
    }

    /**
     * Erstellt/resumt den AudioContext synchron aus einer User-Interaktion heraus,
     * damit strikte Browser (z.B. Edge auf Geschäfts-Notebooks) das Gesture-Token behalten.
     */
    function unlockAudio() {
        try {
            const ctx = getOrCreateAudioContext(null);
            audioCtx = ctx;
            currentSampleRate = ctx.sampleRate || FULL_RATE;
            if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
            }
        } catch (err) {
            lastErrorMessage = err && err.message ? err.message : String(err);
            console.warn('[Chimera] Audio-Unlock Warnung:', err);
        }
    }

    /**
     * Testet das AudioWorklet isoliert in einem eigenen Wegwerf-AudioContext,
     * damit ein defektes/stummes Firmen-Edge-Worklet niemals den geteilten App-AudioContext blockiert.
     */
    async function probeWorkletOnIsolatedContext(AudioCtx) {
        if (workletProbeDone) return workletProbePassed;
        workletProbeDone = true;

        let pCtx = null;
        let pNode = null;
        try {
            pCtx = new AudioCtx({ latencyHint: 'interactive' });
            if (pCtx.state === 'suspended') {
                await Promise.race([pCtx.resume().catch(() => {}), new Promise(r => setTimeout(r, 600))]);
            }
            if (pCtx.state !== 'running') {
                return false;
            }

            await pCtx.audioWorklet.addModule(WORKLET_URL);
            pNode = new AudioWorkletNode(pCtx, 'chimera', {
                numberOfInputs: 0,
                numberOfOutputs: 1,
                outputChannelCount: [2],
                processorOptions: { module: wasmModule }
            });

            const analyser = pCtx.createAnalyser();
            analyser.fftSize = 1024;
            const muteZero = pCtx.createGain();
            muteZero.gain.value = 0;
            pNode.connect(analyser);
            analyser.connect(muteZero);
            muteZero.connect(pCtx.destination);

            await new Promise((resolve, reject) => {
                const to = setTimeout(() => reject(new Error('Probe ready timeout')), 1500);
                pNode.port.onmessage = (ev) => {
                    if (ev.data && ev.data.type === 'ready') {
                        clearTimeout(to);
                        resolve();
                    } else if (ev.data && ev.data.type === 'error') {
                        clearTimeout(to);
                        reject(new Error(ev.data.message || 'Probe worklet error'));
                    }
                };
                pNode.onprocessorerror = () => {
                    clearTimeout(to);
                    reject(new Error('Probe processorerror'));
                };
                if (typeof pNode.port.start === 'function') pNode.port.start();
            });

            if (mainExports) {
                const probePlan = callWasm('planSong', {
                    notes: [{ midi: 60, beats: 0.7, syl: makeSyllable('jo', ['j'], 'o', 1, true, true) }],
                    options: { body: { female: 0.25, child: 0 }, bpm: 120, t0: 0, vibrato: 30 }
                });
                pNode.port.postMessage({
                    type: 'schedule',
                    gestures: probePlan.gestures,
                    segments: probePlan.segments,
                    end: probePlan.end,
                    id: 1,
                    replace: true,
                    lead: 0.01
                });
            } else {
                pNode.port.postMessage({ type: 'gate', level: 1 });
            }

            const buf = new Float32Array(analyser.fftSize);
            let maxAbs = 0;
            let hasNonFinite = false;
            for (let step = 0; step < 9; step++) {
                await new Promise(r => setTimeout(r, 45));
                analyser.getFloatTimeDomainData(buf);
                for (let i = 0; i < buf.length; i++) {
                    const v = buf[i];
                    if (!Number.isFinite(v)) {
                        hasNonFinite = true;
                        break;
                    }
                    const av = Math.abs(v);
                    if (av > maxAbs) maxAbs = av;
                }
                if (hasNonFinite) break;
                if (maxAbs >= 0.0005) {
                    workletProbePassed = true;
                    return true;
                }
            }
            console.warn('[Chimera] Isolierter Worklet-Probe-Check ohne nutzbaren Pegel (maxAbs=' + maxAbs + ', nonFinite=' + hasNonFinite + ') -> aktiviere WebAudio-Vokal-Fallback.');
            workletProbePassed = false;
            return false;
        } catch (err) {
            console.warn('[Chimera] Isolierter Worklet-Probe fehlgeschlagen -> aktiviere WebAudio-Vokal-Fallback:', err && err.message ? err.message : err);
            workletProbePassed = false;
            return false;
        } finally {
            try { if (pNode) { pNode.port.onmessage = null; pNode.disconnect(); } } catch (_) {}
            try { if (pCtx && pCtx.state !== 'closed') await pCtx.close(); } catch (_) {}
        }
    }

    /**
     * Lädt den kompakten Chimera-Vokal-Sample-Atlas (`chimera-samples.bin`) einmalig.
     */
    async function ensureSampleAtlasLoaded() {
        if (sampleAtlasData) return sampleAtlasData;
        if (sampleAtlasFailed) return null;
        if (sampleAtlasPromise) return sampleAtlasPromise;

        sampleAtlasPromise = (async () => {
            const res = await fetch(SAMPLES_URL);
            if (!res.ok) {
                throw new Error(`Konnte Chimera Vokal-Atlas nicht laden (${SAMPLES_URL}: HTTP ${res.status})`);
            }
            const buf = await res.arrayBuffer();
            if (buf.byteLength < 12) throw new Error('Ungültige Vokal-Atlas-Datei');
            const u8 = new Uint8Array(buf);
            const magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
            if (magic !== 'CHM1') throw new Error(`Unbekanntes Vokal-Atlas-Format: ${magic}`);
            const dv = new DataView(buf);
            const hLen = dv.getUint32(4, true);
            const header = JSON.parse(dec.decode(u8.subarray(8, 8 + hLen)));
            const padLen = (4 - ((8 + hLen) % 4)) % 4;
            const totalSamples = Math.floor((buf.byteLength - (8 + hLen + padLen)) / 2);
            const int16 = new Int16Array(buf, 8 + hLen + padLen, totalSamples);
            const entries = (header.samples || []).map((meta) => {
                const f32 = new Float32Array(meta.lengthSamples);
                const off = meta.offsetSamples;
                for (let i = 0; i < meta.lengthSamples; i++) {
                    f32[i] = int16[off + i] / 32767.0;
                }
                return { meta, pcmFloat: f32 };
            });
            sampleAtlasData = { sampleRate: header.sampleRate || 24000, entries };
            return sampleAtlasData;
        })().catch((err) => {
            sampleAtlasPromise = null;
            sampleAtlasFailed = true;
            console.warn('[Chimera] Vokal-Sample-Atlas nicht verfügbar:', err && err.message ? err.message : err);
            return null;
        });
        return sampleAtlasPromise;
    }

    function getSampleAudioBuffer(ctx, entry) {
        if (!ctx || !entry || !sampleAtlasData) return null;
        let map = ctxBufferCache ? ctxBufferCache.get(ctx) : null;
        if (!map) {
            map = new Map();
            if (ctxBufferCache) ctxBufferCache.set(ctx, map);
        }
        if (map.has(entry.meta.id)) return map.get(entry.meta.id);
        const buf = ctx.createBuffer(1, entry.pcmFloat.length, sampleAtlasData.sampleRate);
        if (typeof buf.copyToChannel === 'function') {
            buf.copyToChannel(entry.pcmFloat, 0);
        } else {
            buf.getChannelData(0).set(entry.pcmFloat);
        }
        map.set(entry.meta.id, buf);
        return buf;
    }

    function getSoftBreathNoiseBuffer(ctx) {
        if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
            return cachedNoiseBuffer;
        }
        const len = Math.max(256, Math.floor(ctx.sampleRate * 0.05));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
            d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * (i / len));
        }
        cachedNoiseBuffer = buf;
        return buf;
    }

    function pickSampleForNote(vowel, isFalsetto, targetMidi, femaleVal) {
        if (!sampleAtlasData || !sampleAtlasData.entries.length) return null;
        const bank = femaleVal >= 0.48 ? 'female' : 'male';
        const vNorm = (vowel || (isFalsetto ? 'i' : 'o')).toLowerCase();
        const bankEntries = sampleAtlasData.entries.filter(e => e.meta.bank === bank);
        const poolBase = bankEntries.length > 0 ? bankEntries : sampleAtlasData.entries;

        let candidates = poolBase.filter(e => e.meta.vowel === vNorm && e.meta.isFalsetto === Boolean(isFalsetto));
        if (candidates.length === 0) candidates = poolBase.filter(e => e.meta.vowel === vNorm);
        if (candidates.length === 0) candidates = poolBase.filter(e => e.meta.isFalsetto === Boolean(isFalsetto));
        if (candidates.length === 0) candidates = poolBase;

        let best = candidates[0];
        let bestDist = Math.abs(best.meta.midi - targetMidi);
        for (let i = 1; i < candidates.length; i++) {
            const d = Math.abs(candidates[i].meta.midi - targetMidi);
            if (d < bestDist) {
                best = candidates[i];
                bestDist = d;
            }
        }
        return best;
    }

    /**
     * Misst einmalig nach kurzem JIT-Warmup die echte WASM-Rechengeschwindigkeit bei Ziel-Abtastrate.
     * Erkennt zuverlässig JIT-gedrosselte Umgebungen (z. B. Firmen-Edge ~4,5–7,7x),
     * ohne ein instabiles AudioWorklet überhaupt zu berühren.
     */
    function measureWasmRealtimeFactor(targetSampleRate) {
        if (wasmSpeedRatio !== null) return wasmSpeedRatio;
        if (!wasmModule) return 99.0;
        const rate = targetSampleRate || FULL_RATE;
        try {
            const inst = new WebAssembly.Instance(wasmModule, {});
            const x = inst.exports;
            const h = x.engine_new(rate);
            x.engine_set_gate(h, 1.0);
            for (let i = 0; i < 8; i++) {
                x.engine_render(h, 128);
            }
            const t0 = performance.now();
            for (let i = 0; i < 16; i++) {
                x.engine_render(h, 128);
            }
            const dt = performance.now() - t0;
            const audioMs = (2048 / rate) * 1000;
            wasmSpeedRatio = Math.max(0.01, dt / audioMs);
            return wasmSpeedRatio;
        } catch (err) {
            console.warn('[Chimera] WASM Speed-Probe fehlgeschlagen:', err);
            wasmSpeedRatio = 99.0;
            return wasmSpeedRatio;
        }
    }

    function getEnginePreferenceOverride() {
        try {
            const sp = root.location && root.location.search ? new URLSearchParams(root.location.search) : null;
            const q = sp ? (sp.get('chimeraEngine') || (sp.get('chimeraWorklet') === '1' ? 'worklet' : null)) : null;
            if (q === 'worklet' || q === 'wasm') return 'worklet';
            if (q === 'sample' || q === 'samples') return 'sample';
            const ls = root.localStorage ? root.localStorage.getItem('chimera_engine') : null;
            if (ls === 'wasm' || ls === 'worklet') return 'worklet';
            if (ls === 'sample' || ls === 'samples') return 'sample';
        } catch (_) {}
        return 'auto';
    }

    function getSequenceCacheKey(chimeraSeq, femaleVal, jumpInt) {
        if (!chimeraSeq) return '';
        const mode = chimeraSeq.mode || 'lr';
        const bpm = Math.round((chimeraSeq.bpm || 138) * 10);
        const fKey = Math.round((femaleVal ?? 0.25) * 100);
        const jKey = Math.round((jumpInt ?? 0.7) * 100);
        const notesSig = (chimeraSeq.notes || []).map(n => `${n.midi}:${Math.round((n.beats || 0.5) * 100)}:${n.vowel || ''}`).join(',');
        return `${mode}|${bpm}|${fKey}|${jKey}|${notesSig}`;
    }

    function cancelHqRender() {
        if (activeHqJob && typeof activeHqJob.cancel === 'function') {
            activeHqJob.cancel();
        }
        activeHqJob = null;
    }

    function cancelVinylHqPrefetch() {
        Array.from(vinylHqJobs).forEach(job => {
            try { if (job && typeof job.cancel === 'function') job.cancel(); } catch (_) {}
        });
        vinylHqJobs.clear();
        vinylHqInFlight.clear();
    }

    function createWorkerRenderPromise(sampleRate, totalSec, gestures, cues, bodyOverride, onProgress, onRegisterJob) {
        return new Promise((resolve, reject) => {
            if (typeof Worker !== 'function' || typeof Blob !== 'function' || !wasmModule) {
                reject(new Error('Web Worker oder WASM nicht verfügbar.'));
                return;
            }
            const lines = [
                '"use strict";',
                'var CONTROL_KEYS = ["jaw","tbX","tbY","ttX","ttY","ttCurl","root","lipAp","lipProt","lipWidth","labiodental","velum","larynx","epilarynx","ventricular","lateral","dorsum","abduction","closure","breath","f0","vibrato"];',
                'var KEY_INDEX = {}; for (var ki = 0; ki < CONTROL_KEYS.length; ki++) KEY_INDEX[CONTROL_KEYS[ki]] = ki;',
                'var SOURCE_KEYS = ["f0","glide","pressure","breathiness","tension","fry","roughness","vibratoDepth","vibratoRate","drift","voiced","brightness"];',
                'var GESTURE_RECORD = 272, LABEL_CAP = 24, MAX_GESTURES = 4000, CHUNK_SAMPLES = 4096;',
                'var enc = new TextEncoder(), cancelled = false;',
                'function writeGestures(buf, at, gestures) {',
                '  var n = Math.min(gestures.length, MAX_GESTURES);',
                '  var dv = new DataView(buf, at, n * GESTURE_RECORD);',
                '  var bytes = new Uint8Array(buf, at, n * GESTURE_RECORD);',
                '  for (var i = 0; i < n; i++) {',
                '    var g = gestures[i], o = i * GESTURE_RECORD;',
                '    var head = [g.t0, g.t1, g.rampIn, g.rampOut, g.strength, g.speed == null ? NaN : g.speed, g.releaseHold == null ? NaN : g.releaseHold, g.tag == null ? NaN : g.tag];',
                '    for (var j = 0; j < 8; j++) dv.setFloat64(o + j * 8, head[j], true);',
                '    for (var k = 0; k < CONTROL_KEYS.length; k++) dv.setFloat64(o + 64 + k * 8, NaN, true);',
                '    if (g.targets) {',
                '      var ks = Object.keys(g.targets);',
                '      for (var t = 0; t < ks.length; t++) {',
                '        var key = ks[t], val = g.targets[key], idx = KEY_INDEX[key];',
                '        if (idx !== undefined && val !== undefined) dv.setFloat64(o + 64 + idx * 8, val, true);',
                '      }',
                '    }',
                '    if (g.label === undefined) { bytes[o + 240] = 255; }',
                '    else { var b = enc.encode(String(g.label)).slice(0, LABEL_CAP); bytes[o + 240] = b.length; bytes.set(b, o + 241); }',
                '  }',
                '  return n;',
                '}',
                'function applySource(x, h, values) {',
                '  var v = new Float64Array(x.memory.buffer, x.engine_values(h), 32).fill(NaN);',
                '  var ks = Object.keys(values || {});',
                '  for (var i = 0; i < ks.length; i++) {',
                '    var k = ks[i], idx = SOURCE_KEYS.indexOf(k), val = values[k];',
                '    if (idx >= 0) v[idx] = typeof val === "boolean" ? (val ? 1 : 0) : val;',
                '  }',
                '  x.engine_set_source(h);',
                '}',
                'self.onmessage = function(ev) {',
                '  var d = ev.data; if (!d) return;',
                '  if (d.type === "cancel") { cancelled = true; return; }',
                '  try {',
                '    var x = new WebAssembly.Instance(d.module, {}).exports;',
                '    var sr = d.sampleRate || 32000;',
                '    var h = x.engine_new(sr);',
                '    if (d.body) x.engine_set_body(h, typeof d.body.female === "number" ? d.body.female : 0.25, d.body.child || 0);',
                '    var gn = writeGestures(x.memory.buffer, x.engine_records(h), d.gestures || []);',
                '    x.engine_schedule(h, gn, 0.03, 1);',
                '    var total = Math.max(1024, Math.ceil((d.seconds || 2.0) * sr));',
                '    var pcm = new Float32Array(total);',
                '    var cues = Array.isArray(d.cues) ? d.cues : [], cueIdx = 0;',
                '    var rendered = 0, CHUNK = 128;',
                '    function step() {',
                '      if (cancelled) { self.postMessage({ type: "cancelled" }); return; }',
                '      var batchEnd = Math.min(total, rendered + CHUNK_SAMPLES);',
                '      for (var off = rendered; off < batchEnd; off += CHUNK) {',
                '        var curSec = off / sr;',
                '        while (cueIdx < cues.length && cues[cueIdx].atSec <= curSec) { applySource(x, h, cues[cueIdx].values); cueIdx++; }',
                '        var len = Math.min(CHUNK, batchEnd - off);',
                '        var p = x.engine_render(h, len);',
                '        var raw = new Float32Array(x.memory.buffer, p, len);',
                '        for (var i = 0; i < len; i++) { var s = raw[i]; pcm[off + i] = (Number.isFinite(s) && s >= -4 && s <= 4) ? s : 0; }',
                '      }',
                '      rendered = batchEnd;',
                '      self.postMessage({ type: "progress", progress: rendered / total });',
                '      if (rendered < total) { setTimeout(step, 0); }',
                '      else { self.postMessage({ type: "done", pcm: pcm, sampleRate: sr }, [pcm.buffer]); }',
                '    }',
                '    step();',
                '  } catch (err) {',
                '    self.postMessage({ type: "error", message: err && err.message ? err.message : String(err) });',
                '  }',
                '};'
            ];
            const blobUrl = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'application/javascript' }));
            const worker = new Worker(blobUrl);
            let done = false;
            const cleanup = () => {
                try { worker.terminate(); } catch (_) {}
                try { URL.revokeObjectURL(blobUrl); } catch (_) {}
            };
            const job = {
                cancel() {
                    if (done) return;
                    done = true;
                    try { worker.postMessage({ type: 'cancel' }); } catch (_) {}
                    cleanup();
                    reject(new Error('HQ-Render abgebrochen.'));
                }
            };
            if (typeof onRegisterJob === 'function') onRegisterJob(job);

            worker.onmessage = (ev) => {
                const m = ev.data;
                if (!m || done) return;
                if (m.type === 'progress') {
                    if (typeof onProgress === 'function') onProgress(m.progress);
                } else if (m.type === 'done') {
                    done = true;
                    if (activeHqJob === job) activeHqJob = null;
                    vinylHqJobs.delete(job);
                    cleanup();
                    resolve({ pcm: m.pcm, sampleRate: m.sampleRate });
                } else if (m.type === 'error') {
                    done = true;
                    if (activeHqJob === job) activeHqJob = null;
                    vinylHqJobs.delete(job);
                    cleanup();
                    reject(new Error(m.message || 'Worker HQ Fehler'));
                } else if (m.type === 'cancelled') {
                    done = true;
                    if (activeHqJob === job) activeHqJob = null;
                    vinylHqJobs.delete(job);
                    cleanup();
                    reject(new Error('HQ-Render abgebrochen.'));
                }
            };
            worker.onerror = (err) => {
                if (done) return;
                done = true;
                if (activeHqJob === job) activeHqJob = null;
                vinylHqJobs.delete(job);
                cleanup();
                reject(new Error(err && err.message ? err.message : 'Worker Fehler'));
            };
            worker.postMessage({
                module: wasmModule,
                sampleRate,
                seconds: totalSec,
                gestures,
                cues,
                body: bodyOverride || null
            });
        });
    }

    function runWorkerRenderPass(sampleRate, totalSec, gestures, cues, onProgress, bodyOverride) {
        return createWorkerRenderPromise(sampleRate, totalSec, gestures, cues, bodyOverride, onProgress, job => {
            activeHqJob = job;
        });
    }

    function mixStereoVoicesToBuffer(ctx, voiceTracks, maxSamples, sampleRate) {
        const audioBuf = ctx.createBuffer(2, Math.max(1, maxSamples), sampleRate);
        const chL = audioBuf.getChannelData(0);
        const chR = audioBuf.getChannelData(1);
        const voiceScale = Math.min(0.65, 1.1 / Math.sqrt(Math.max(1, voiceTracks.length)));
        for (const vt of voiceTracks) {
            const angle = ((Math.max(-1, Math.min(1, vt.pan || 0)) + 1) * 0.25) * Math.PI;
            const lGain = Math.cos(angle) * voiceScale;
            const rGain = Math.sin(angle) * voiceScale;
            for (let i = 0; i < vt.pcm.length; i++) {
                chL[i] += vt.pcm[i] * lGain;
                chR[i] += vt.pcm[i] * rGain;
            }
        }
        return audioBuf;
    }

    function getVinylSegCacheKey(seg, femaleVal, jumpInt, isSolo = false) {
        if (!seg) return '';
        const sid = seg.seqId !== undefined ? seg.seqId : 0;
        const pid = seg.panoId || '';
        const root = seg.rootMidi || 0;
        const durCs = Math.round((seg.durationSec || 0) * 100);
        const modeTag = isSolo ? 'solo' : 'chor';
        return `${sid}|${seg.index}|${pid}|${root}|${durCs}|${Math.round((femaleVal ?? 0.25) * 100)}|${Math.round((jumpInt ?? 0.7) * 100)}|${modeTag}`;
    }

    function evictVinylHqCache(centerIdx) {
        for (const [k, entry] of vinylHqCache.entries()) {
            if (entry && (entry.segIndex < centerIdx - 1 || entry.segIndex > centerIdx + 3)) {
                vinylHqCache.delete(k);
            }
        }
    }

    function getVinylSegmentVoices(seg, isSolo) {
        if (!seg) return [];
        if (isSolo && seg.soloVoice) return [seg.soloVoice];
        const chor = seg.chordVoices || [];
        return isSolo && chor.length ? [chor[0]] : chor;
    }

    function renderVinylSegmentToBuffer(seg, bodyFemale, jumpInt, chimeraSeq, isSolo = false) {
        if (!seg) return Promise.resolve(null);
        const key = getVinylSegCacheKey(seg, bodyFemale, jumpInt, isSolo);
        if (vinylHqCache.has(key)) return Promise.resolve(vinylHqCache.get(key));
        if (vinylHqInFlight.has(key)) return vinylHqInFlight.get(key);

        const task = (async () => {
            const ok = await ensureWasmCompiled();
            if (!ok || !wasmModule || !mainExports) return null;
            const voices = getVinylSegmentVoices(seg, isSolo);
            if (!voices.length) return null;

            const baseBpm = (chimeraSeq && chimeraSeq.bpm) || 120;
            const seqFemale = (chimeraSeq && chimeraSeq.body && Number.isFinite(chimeraSeq.body.female))
                ? chimeraSeq.body.female
                : currentVoiceMorph;
            const femaleDelta = (Number.isFinite(bodyFemale) ? bodyFemale : seqFemale) - seqFemale;
            const renderSr = LIGHT_RATE;
            const ctx = getOrCreateAudioContext(null);

            let maxSamples = 0;
            const voiceTracks = [];
            for (let vi = 0; vi < voices.length; vi++) {
                const v = voices[vi];
                const vBody = {
                    female: Math.max(0.05, Math.min(0.95, ((v.body && v.body.female) ?? seqFemale) + femaleDelta)),
                    child: 0
                };
                const vPlan = callWasm('planSong', {
                    notes: (v.notes || []).map(n => ({ midi: n.midi, beats: n.beats, syl: n.syl })),
                    options: { body: vBody, bpm: baseBpm, t0: 0, vibrato: isSolo ? 52 : 36 }
                });
                const cues = computeVibratoCues(v.notes || [], baseBpm, jumpInt);
                const pass = await createWorkerRenderPromise(
                    renderSr,
                    (vPlan.end || seg.durationSec || 2.0) + 0.25,
                    vPlan.gestures || [],
                    cues,
                    vBody,
                    null,
                    job => { vinylHqJobs.add(job); }
                );
                maxSamples = Math.max(maxSamples, pass.pcm.length);
                voiceTracks.push({ pcm: pass.pcm, pan: isSolo ? 0 : (v.pan || 0) });
            }

            const audioBuf = mixStereoVoicesToBuffer(ctx, voiceTracks, maxSamples, renderSr);
            const entry = {
                audioBuffer: audioBuf,
                sampleRate: renderSr,
                durationSec: audioBuf.duration,
                segIndex: seg.index
            };
            vinylHqCache.set(key, entry);
            evictVinylHqCache(seg.index);
            return entry;
        })().finally(() => {
            vinylHqInFlight.delete(key);
        });

        vinylHqInFlight.set(key, task);
        return task;
    }

    async function prefetchVinylHq(chimeraSeq, startIdx = 0, count = 2, bodyFemaleOverride, isSolo = false) {
        if (!chimeraSeq || !Array.isArray(chimeraSeq.chordSegments) || chimeraSeq.chordSegments.length === 0) return;
        if (typeof Worker !== 'function' || typeof Blob !== 'function') return;
        const bodyFemale = Number.isFinite(bodyFemaleOverride)
            ? bodyFemaleOverride
            : ((chimeraSeq.body && Number.isFinite(chimeraSeq.body.female)) ? chimeraSeq.body.female : currentVoiceMorph);
        const jumpInt = chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;
        const begin = Math.max(0, startIdx);
        const end = Math.min(chimeraSeq.chordSegments.length, begin + Math.max(1, count));
        for (let i = begin; i < end; i++) {
            try {
                await renderVinylSegmentToBuffer(chimeraSeq.chordSegments[i], bodyFemale, jumpInt, chimeraSeq, Boolean(isSolo));
            } catch (_) {
                break;
            }
        }
    }

    function hasCachedHq(chimeraSeq, options = {}) {
        const body = options.body || (chimeraSeq && chimeraSeq.body) || { female: currentVoiceMorph, child: 0 };
        const jumpInt = chimeraSeq && chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;
        const key = getSequenceCacheKey(chimeraSeq, body.female, jumpInt);
        return Boolean(key && hqAudioCache.has(key));
    }

    async function renderHqToCache(chimeraSeq, options = {}, onProgress) {
        if (!chimeraSeq || chimeraSeq.engine !== 'chimera') {
            throw new Error('Keine gültige Chimera-Sequenz für HQ-Render.');
        }
        const ok = await ensureWasmCompiled();
        if (!ok || !wasmModule || !mainExports) {
            throw new Error('Chimera WASM nicht geladen.');
        }
        cancelHqRender();

        const body = options.body || chimeraSeq.body || { female: currentVoiceMorph, child: 0 };
        const jumpInt = chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;
        const key = getSequenceCacheKey(chimeraSeq, body.female, jumpInt);
        if (hqAudioCache.has(key)) {
            if (typeof onProgress === 'function') onProgress(1.0);
            return { cached: true, key, durationSec: hqAudioCache.get(key).durationSec };
        }

        const baseBpm = chimeraSeq.bpm || 138;
        const renderSr = LIGHT_RATE; // 32000 Hz war im Edge-Benchmark am schnellsten
        const ctx = getOrCreateAudioContext(null);

        if (chimeraSeq.mode === 'chord' && Array.isArray(chimeraSeq.chordVoices) && chimeraSeq.chordVoices.length > 1) {
            const voices = chimeraSeq.chordVoices;
            let maxSamples = 0;
            const voiceTracks = [];
            for (let vi = 0; vi < voices.length; vi++) {
                const v = voices[vi];
                const vBody = v.body || body;
                const vPlan = callWasm('planSong', {
                    notes: (v.notes || []).map(n => ({ midi: n.midi, beats: n.beats, syl: n.syl })),
                    options: { body: vBody, bpm: baseBpm, t0: 0, vibrato: 36 }
                });
                const cues = computeVibratoCues(v.notes || [], baseBpm, jumpInt);
                const pass = await runWorkerRenderPass(
                    renderSr,
                    (vPlan.end || 2.5) + 0.3,
                    vPlan.gestures || [],
                    cues,
                    (p) => { if (typeof onProgress === 'function') onProgress((vi + p) / voices.length); },
                    vBody
                );
                maxSamples = Math.max(maxSamples, pass.pcm.length);
                voiceTracks.push({ pcm: pass.pcm, pan: v.pan || 0 });
            }
            const audioBuf = mixStereoVoicesToBuffer(ctx, voiceTracks, maxSamples, renderSr);
            const durSec = audioBuf.duration;
            hqAudioCache.set(key, { audioBuffer: audioBuf, sampleRate: renderSr, durationSec: durSec });
            if (typeof onProgress === 'function') onProgress(1.0);
            return { cached: false, key, durationSec: durSec };
        }

        const plan = callWasm('planSong', {
            notes: (chimeraSeq.notes || []).map(n => ({ midi: n.midi, beats: n.beats, syl: n.syl })),
            options: { body, bpm: baseBpm, t0: 0, vibrato: 58 }
        });
        applyPortamentoAndYodelDynamics(plan, (chimeraSeq.notes || []).map(n => n.rampIn ?? 0.04));
        const cues = computeVibratoCues(chimeraSeq.notes || [], baseBpm, jumpInt);
        const totalSec = (plan.end || chimeraSeq.totalTime || 2.5) + 0.3;
        const pass = await runWorkerRenderPass(renderSr, totalSec, plan.gestures || [], cues, onProgress, body);

        const audioBuf = ctx.createBuffer(1, pass.pcm.length, renderSr);
        if (typeof audioBuf.copyToChannel === 'function') audioBuf.copyToChannel(pass.pcm, 0);
        else audioBuf.getChannelData(0).set(pass.pcm);

        hqAudioCache.set(key, { audioBuffer: audioBuf, sampleRate: renderSr, durationSec: plan.end || audioBuf.duration });
        if (typeof onProgress === 'function') onProgress(1.0);
        return { cached: false, key, durationSec: plan.end || audioBuf.duration };
    }

    /**
     * Startet die passende Audio-Engine automatisch anhand echter WASM-Geschwindigkeit:
     * - Schnelles Gerät (< 0,70x Echtzeit, z. B. Handy / Chrome): Echtzeit-AudioWorklet (48 kHz)
     * - Langsames/JIT-gedrosseltes Gerät (>= 0,70x, z. B. Firmen-Edge): Chimera Vokal-Atlas (< 50 ms)
     */
    async function buildAudioWorklet(requestedRate) {
        const AudioCtx = root.AudioContext || root.webkitAudioContext;
        if (!AudioCtx) {
            throw new Error("Web Audio API wird von diesem Browser nicht unterstützt.");
        }
        const ctx = (!usesSharedAudioCtx && requestedRate && (!audioCtx || audioCtx.sampleRate !== requestedRate))
            ? (() => {
                try { return new AudioCtx({ latencyHint: 'interactive', sampleRate: requestedRate }); }
                catch (_) { return getOrCreateAudioContext(null); }
            })()
            : getOrCreateAudioContext(null);

        const resumePromise = ctx.state === 'suspended'
            ? ctx.resume().catch(() => {})
            : Promise.resolve();

        const [wasmOk, atlas] = await Promise.all([
            ensureWasmCompiled(),
            ensureSampleAtlasLoaded()
        ]);

        const pref = getEnginePreferenceOverride();
        const speedRatio = wasmOk ? measureWasmRealtimeFactor(ctx.sampleRate || FULL_RATE) : 99.0;
        const fastEnoughForWorklet = pref === 'worklet' || (pref !== 'sample' && speedRatio < SPEED_PROBE_THRESHOLD);

        let node = null;
        if (wasmOk && wasmModule && fastEnoughForWorklet && root.isSecureContext && ctx.audioWorklet) {
            const probeOk = await probeWorkletOnIsolatedContext(AudioCtx);
            if (probeOk) {
                try {
                    await ctx.audioWorklet.addModule(WORKLET_URL);
                    node = new AudioWorkletNode(ctx, 'chimera', {
                        numberOfInputs: 0,
                        numberOfOutputs: 1,
                        outputChannelCount: [2],
                        processorOptions: { module: wasmModule }
                    });
                } catch (err) {
                    console.warn('[Chimera] AudioWorklet init fehlgeschlagen, aktiviere Vokal-Atlas:', err && err.message ? err.message : err);
                    node = null;
                }
            }
        }

        if (!node) {
            audioCtx = ctx;
            workletNode = null;
            usingCachedHqEngine = false;
            if (atlas) {
                usingSampleEngine = true;
                usingFallbackEngine = false;
                workletReady = true;
                currentSampleRate = atlas.sampleRate;
                lastErrorMessage = null;
                console.info(
                    `[Chimera] Vokal-Sample-Atlas aktiv (${atlas.entries.length} echte Chimera-Stimmzonen, 0 ms Start, WASM-Faktor=${speedRatio.toFixed(2)}x).`
                );
            } else {
                usingSampleEngine = false;
                usingFallbackEngine = true;
                workletReady = true;
                currentSampleRate = ctx.sampleRate || FULL_RATE;
                lastErrorMessage = 'AudioWorklet & Sample-Atlas nicht verfügbar – WebAudio-Formant-Fallback aktiv.';
                console.warn('[Chimera]', lastErrorMessage);
            }
            await Promise.race([
                resumePromise.then(() => ctx.state === 'suspended' ? ctx.resume().catch(() => {}) : undefined),
                new Promise(r => setTimeout(r, 1200))
            ]);
            setVoiceCharacter(currentVoiceMorph);
            return;
        }

        lastErrorMessage = null;
        const oldCtx = (!usesSharedAudioCtx && ctx !== audioCtx) ? audioCtx : null;
        if (workletNode) {
            if (workletNode.port) workletNode.port.onmessage = null;
            try { workletNode.disconnect(); } catch (_) {}
        }
        if (masterGain) {
            try { masterGain.disconnect(); } catch (_) {}
        }

        const gain = ctx.createGain();
        gain.gain.value = 1.65;
        node.connect(gain);
        gain.connect((usesSharedAudioCtx && root.masterCompressor) ? root.masterCompressor : ctx.destination);

        audioCtx = ctx;
        workletNode = node;
        masterGain = gain;
        currentSampleRate = ctx.sampleRate || FULL_RATE;
        builtAtMs = loadAtMs = performance.now();
        slowLoad = 0;
        workletReady = false;
        usingFallbackEngine = false;
        usingSampleEngine = false;
        usingCachedHqEngine = false;

        if (oldCtx) {
            try { void oldCtx.close(); } catch (_) {}
        }

        node.onprocessorerror = (err) => {
            lastErrorMessage = 'AudioWorklet processorerror';
            console.error('[Chimera Processor Error -> Vokal-Atlas aktiviert]', err);
            if (sampleAtlasData) {
                usingSampleEngine = true;
                usingFallbackEngine = false;
            } else {
                usingFallbackEngine = true;
            }
            workletReady = true;
        };

        try {
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    reject(new Error("Chimera AudioWorklet hat nicht rechtzeitig 'ready' gemeldet."));
                }, 4000);

                node.port.onmessage = (ev) => {
                    const msg = ev.data;
                    if (!msg) return;

                    if (msg.type === 'ready') {
                        clearTimeout(timeout);
                        workletReady = true;
                        resolve();
                    } else if (msg.type === 'telemetry') {
                        handleWorkletTelemetry(msg);
                    } else if (msg.type === 'error') {
                        console.error('[Chimera Worklet Error]', msg.message);
                        lastErrorMessage = msg.message;
                        notifyTelemetry({ error: msg.message });
                        if (!workletReady) {
                            clearTimeout(timeout);
                            reject(new Error(msg.message));
                        }
                    }
                };
                if (typeof node.port.start === 'function') {
                    node.port.start();
                }
            });
        } catch (err) {
            lastErrorMessage = err && err.message ? err.message : String(err);
            console.warn('[Chimera] Worklet ready fehlgeschlagen, aktiviere Vokal-Atlas/Fallback:', lastErrorMessage);
            try { node.disconnect(); } catch (_) {}
            workletNode = null;
            if (sampleAtlasData) {
                usingSampleEngine = true;
                usingFallbackEngine = false;
                currentSampleRate = sampleAtlasData.sampleRate;
            } else {
                usingSampleEngine = false;
                usingFallbackEngine = true;
            }
            workletReady = true;
        }

        await Promise.race([
            resumePromise.then(() => ctx.state === 'suspended' ? ctx.resume().catch(() => {}) : undefined),
            new Promise(r => setTimeout(r, 1200))
        ]);

        if (ctx.state !== 'running') {
            console.warn('[Chimera Audio] AudioContext nach resume noch nicht running:', ctx.state, 'sampleRate=', ctx.sampleRate);
        }

        // Aktuellen Stimmcharakter sofort setzen
        setVoiceCharacter(currentVoiceMorph);
    }

    function handleWorkletTelemetry(msg) {
        telemetryCount++;
        lastRawTelemetry = msg;
        const now = performance.now();
        const dt = Math.min(0.1, (now - loadAtMs) / 1000);
        loadAtMs = now;

        if (now - builtAtMs >= WARM_UP_MS && !rebuilding) {
            const clampedLoad = Math.min(1.5, msg.load || 0);
            slowLoad += ((clampedLoad - slowLoad) * dt) / 2.0;
            if (slowLoad > OVERLOAD_THRESHOLD && currentSampleRate > LIGHT_RATE && !triedLighterRate && !usingSampleEngine && !usesSharedAudioCtx) {
                void rebuildLighter();
            }
        }

        const baseLat = (audioCtx && audioCtx.baseLatency) ? audioCtx.baseLatency : 0;
        const outLat = (audioCtx && audioCtx.outputLatency) ? audioCtx.outputLatency : 0;
        const quantumMs = (128 / currentSampleRate) * 1000;
        const totalLatencyMs = Math.round((baseLat + outLat) * 1000 + quantumMs);

        lastTelemetry = {
            loadPct: Math.round((msg.load || 0) * 100),
            slowLoadPct: Math.round(slowLoad * 100),
            f0Hz: msg.t ? Math.round((msg.t.f0 || 0) * 10) / 10 : 0,
            outRms: msg.t ? msg.t.outRms : 0,
            activeLabels: (msg.t && msg.t.active) ? msg.t.active : [],
            sampleRate: currentSampleRate,
            latencyMs: totalLatencyMs
        };
        if (lastTelemetry.outRms > peakRmsSincePlay) {
            peakRmsSincePlay = lastTelemetry.outRms;
        }

        notifyTelemetry(lastTelemetry);
    }

    async function rebuildLighter() {
        rebuilding = triedLighterRate = true;
        try {
            await buildAudioWorklet(LIGHT_RATE);
        } catch (err) {
            console.warn('[Chimera] Fallback auf 32 kHz fehlgeschlagen:', err);
        } finally {
            rebuilding = false;
        }
    }

    function notifyTelemetry(data) {
        telemetryListeners.forEach(cb => {
            try { cb(data); } catch (_) {}
        });
    }

    /**
     * Initialisiert WASM + AudioWorklet bzw. Vokal-Sample-Atlas (muss aus User-Interaktion aufgerufen werden).
     */
    async function init() {
        unlockAudio();
        if (audioCtx && workletReady && (workletNode || (usingSampleEngine && sampleAtlasData) || usingFallbackEngine)) {
            if (audioCtx.state === 'suspended') {
                await audioCtx.resume();
            }
            return getStatus();
        }
        if (!workletInitPromise) {
            workletInitPromise = buildAudioWorklet(null).finally(() => {
                workletInitPromise = null;
            });
        }
        await workletInitPromise;
        return getStatus();
    }

    /**
     * Setzt den Stimmcharakter kontinuierlich (0.0 = tief männlich, 1.0 = hell weiblich).
     */
    function setVoiceCharacter(morph01) {
        const clamped = Math.max(0, Math.min(1, Number(morph01) || 0));
        currentVoiceMorph = clamped;
        if (workletNode && workletReady) {
            workletNode.port.postMessage({
                type: 'body',
                body: { female: clamped, child: 0 }
            });
        }
        if (activeSampleTiltFilters.length > 0 && audioCtx) {
            const t = audioCtx.currentTime;
            for (const f of activeSampleTiltFilters) {
                try {
                    const bankCenter = clamped >= 0.48 ? 0.85 : 0.12;
                    f.eqTilt.frequency.setTargetAtTime(600 + clamped * 320, t, 0.03);
                    f.eqTilt.gain.setTargetAtTime((clamped - bankCenter) * 4.5, t, 0.03);
                    f.warmthLp.frequency.setTargetAtTime((f.isChord ? 3800 : 4800) + clamped * 1500, t, 0.03);
                } catch (_) {}
            }
        }
    }

    function clearUiTimers() {
        activeUiTimers.forEach(id => clearTimeout(id));
        activeUiTimers = [];
    }

    function stopFallbackNodes() {
        activeFallbackNodes.forEach(n => {
            try { if (typeof n.stop === 'function') n.stop(); } catch (_) {}
            try { if (typeof n.disconnect === 'function') n.disconnect(); } catch (_) {}
        });
        activeFallbackNodes = [];
        activeSampleTiltFilters = [];
    }

    function stopChoirVoices() {
        activeChoirVoices.forEach(v => {
            try {
                if (v.node) {
                    v.node.port.onmessage = null;
                    v.node.onprocessorerror = null;
                    v.node.port.postMessage({ type: 'stopSpeech' });
                    v.node.port.postMessage({ type: 'gate', level: 0 });
                    v.node.disconnect();
                }
            } catch (_) {}
            try { if (v.panner) v.panner.disconnect(); } catch (_) {}
            try { if (v.gain) v.gain.disconnect(); } catch (_) {}
        });
        activeChoirVoices = [];
        activeChoirFaces = [];
    }

    /**
     * Stoppt sofort jede laufende AudioWorklet- oder Fallback-Sprach-/Gesangsausgabe.
     */
    function stop() {
        clearUiTimers();
        if (vinylChoirTimer) {
            clearInterval(vinylChoirTimer);
            vinylChoirTimer = null;
        }
        if (isPlayingVinylChords) {
            isPlayingVinylChords = false;
            cancelVinylHqPrefetch();
        }
        isPlayingState = false;
        usingCachedHqEngine = false;
        currentSyllableLabel = '';
        currentStepMeta = {
            vowel: currentStepMeta ? currentStepMeta.vowel : 'o',
            kind: currentStepMeta ? currentStepMeta.kind : 'valley',
            f0Hz: 0,
            playing: false
        };
        stopFallbackNodes();
        stopChoirVoices();
        if (workletNode) {
            try {
                workletNode.port.postMessage({ type: 'stopSpeech' });
                workletNode.port.postMessage({ type: 'gate', level: 0 });
            } catch (_) {}
        }
    }

    /**
     * Vollständiger Abbau (z.B. beim Deaktivieren des Alpha-Toggles).
     */
    async function dispose() {
        stop();
        cancelHqRender();
        cancelVinylHqPrefetch();
        vinylHqCache.clear();
        if (cachedJodelReverb) {
            try { cachedJodelReverb.chordSend.disconnect(); } catch (_) {}
            try { cachedJodelReverb.soloSend.disconnect(); } catch (_) {}
            try { cachedJodelReverb.convolver.disconnect(); } catch (_) {}
            cachedJodelReverb = null;
        }
        if (workletNode) {
            if (workletNode.port) workletNode.port.onmessage = null;
            workletNode.onprocessorerror = null;
            try { workletNode.disconnect(); } catch (_) {}
            workletNode = null;
        }
        usingSampleEngine = false;
        usingFallbackEngine = false;
        usingCachedHqEngine = false;
        if (masterGain) {
            try { masterGain.disconnect(); } catch (_) {}
            masterGain = null;
        }
        if (audioCtx && !usesSharedAudioCtx) {
            try { await audioCtx.close(); } catch (_) {}
        }
        if (!usesSharedAudioCtx) {
            audioCtx = null;
        }
        workletReady = false;
    }

    function computeVibratoCues(notesList, bpm, jumpInt = 0.7) {
        if (!Array.isArray(notesList)) return [];
        const beatSec = 60 / bpm;
        let tCursor = 0.03;
        const peakVibDepth = Math.round(72 + Math.max(0, Math.min(1, jumpInt)) * 38); // 72..110 cents
        const peakVibRate = 6.2;
        const cues = [];

        notesList.forEach((step) => {
            const noteDur = (step.beats || 0.5) * beatSec;
            const tStart = tCursor;
            tCursor += noteDur;
            if (noteDur >= 0.45) {
                cues.push({ atSec: tStart, values: { vibratoDepth: 26, vibratoRate: 5.2 } });
                cues.push({ atSec: tStart + 0.14, values: { vibratoDepth: peakVibDepth, vibratoRate: peakVibRate } });
            } else {
                cues.push({ atSec: tStart, values: { vibratoDepth: 22, vibratoRate: 5.0 } });
            }
        });
        return cues;
    }

    /**
     * Plant ausdrucksstarkes Vibrato-Jodel auf längeren Haltetönen (>= 0.45s) über das AudioWorklet.
     */
    function scheduleVibratoYodelTimers(port, notesList, bpm, jumpInt = 0.7) {
        if (!port || !Array.isArray(notesList)) return;
        const cues = computeVibratoCues(notesList, bpm, jumpInt);
        cues.forEach((cue) => {
            const timer = setTimeout(() => {
                if (!isPlayingState) return;
                try {
                    port.postMessage({ type: 'source', values: cue.values });
                } catch (_) {}
            }, cue.atSec * 1000);
            activeUiTimers.push(timer);
        });
    }

    function getJodelReverbNode(ctx, dest) {
        if (!ctx || !dest) return null;
        if (cachedJodelReverb && cachedJodelReverb.ctx === ctx && cachedJodelReverb.dest === dest) {
            return cachedJodelReverb;
        }
        try {
            const rate = ctx.sampleRate;
            const length = Math.floor(rate * 1.8);
            const impulse = ctx.createBuffer(2, length, rate);
            for (let ch = 0; ch < 2; ch++) {
                const data = impulse.getChannelData(ch);
                let lp = 0;
                for (let i = 0; i < length; i++) {
                    const env = Math.pow(1 - i / length, 2.6);
                    const white = (Math.random() * 2 - 1) * env;
                    lp = lp * 0.72 + white * 0.28;
                    data[i] = lp;
                }
            }
            const convolver = ctx.createConvolver();
            convolver.buffer = impulse;
            const chordSend = ctx.createGain();
            chordSend.gain.value = 0.18;
            const soloSend = ctx.createGain();
            soloSend.gain.value = 0.14;
            chordSend.connect(convolver);
            soloSend.connect(convolver);
            convolver.connect(dest);
            cachedJodelReverb = { ctx, dest, convolver, chordSend, soloSend };
            return cachedJodelReverb;
        } catch (_) {
            return null;
        }
    }

    /**
     * Echte Chimera-Vokal-Sample-Engine: spielt vorgerenderte Chimera-WASM-Stimmzonen
     * mit nahtlosen Loop-Punkten, Registerbruch-Portamento, Hauch-Akzenten & Vibrato ab (0 ms Startzeit).
     */
    function playSampleJodelNotes(notesList, bpm, body, startOffsetSec = 0, opts = {}) {
        if (!sampleAtlasData || !Array.isArray(notesList) || notesList.length === 0) {
            return playFallbackFormantNotes(notesList, bpm, body, startOffsetSec, opts);
        }
        const ctx = getOrCreateAudioContext(null);
        const dest = (usesSharedAudioCtx && root.masterCompressor) ? root.masterCompressor : ctx.destination;
        const beatSec = 60 / bpm;
        const femaleVal = (body && body.female !== undefined) ? body.female : currentVoiceMorph;
        const bankCenter = femaleVal >= 0.48 ? 0.85 : 0.12;
        const panValue = Number.isFinite(opts.panValue) ? Math.max(-1, Math.min(1, opts.panValue)) : 0;
        const gainScale = Number.isFinite(opts.gainScale) ? opts.gainScale : 1.0;
        const jumpInt = Number.isFinite(opts.jumpIntensity) ? opts.jumpIntensity : 0.7;
        const extraDelaySec = Math.max(0, Number(opts.delaySec) || 0);
        const isChordVoice = Boolean(opts.isChord);
        const voiceIdx = Number.isFinite(opts.voiceIdx) ? opts.voiceIdx : 0;

        const busGain = ctx.createGain();
        busGain.gain.value = isChordVoice ? Math.min(0.85, gainScale * 1.1) : Math.min(1.05, 0.92 * gainScale);

        const warmthLp = ctx.createBiquadFilter();
        warmthLp.type = 'lowpass';
        warmthLp.Q.value = 0.65;
        warmthLp.frequency.value = (isChordVoice ? 3800 : 4800) + femaleVal * 1500;

        const eqTilt = ctx.createBiquadFilter();
        eqTilt.type = 'peaking';
        eqTilt.Q.value = 1.0;
        eqTilt.frequency.value = 600 + femaleVal * 320;
        eqTilt.gain.value = (femaleVal - bankCenter) * 4.5;

        const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        if (panner && panner.pan) {
            panner.pan.setValueAtTime(panValue, ctx.currentTime);
        }

        busGain.connect(warmthLp);
        warmthLp.connect(eqTilt);
        if (panner) {
            eqTilt.connect(panner);
            panner.connect(dest);
            activeFallbackNodes.push(panner);
        } else {
            eqTilt.connect(dest);
        }
        const reverb = getJodelReverbNode(ctx, dest);
        if (reverb) {
            eqTilt.connect(isChordVoice ? reverb.chordSend : reverb.soloSend);
        }
        activeFallbackNodes.push(busGain, warmthLp, eqTilt);
        activeSampleTiltFilters.push({ eqTilt, warmthLp, isChord: isChordVoice });

        const now = Number.isFinite(opts.startAtTime) ? opts.startAtTime : (ctx.currentTime + 0.03 + extraDelaySec);
        const noiseBuf = !isChordVoice ? getSoftBreathNoiseBuffer(ctx) : null;

        let cur = 0;
        let totalDur = 0;
        let prevFreq = null;
        let prevFalsetto = null;

        const visibleNotes = [];
        for (const step of notesList) {
            const noteDur = (step.beats || 0.5) * beatSec;
            const noteStart = cur;
            const noteEnd = cur + noteDur;
            cur = noteEnd;
            if (noteEnd > startOffsetSec) {
                visibleNotes.push({ step, noteStart, noteEnd });
            }
        }

        visibleNotes.forEach((item, vIdx) => {
            const { step, noteStart, noteEnd } = item;
            const adjStart = now + Math.max(0, noteStart - startOffsetSec);
            const adjEnd = now + (noteEnd - startOffsetSec);
            const adjDur = Math.max(0.06, adjEnd - adjStart);
            totalDur = Math.max(totalDur, adjEnd - now);

            const isLast = (vIdx === visibleNotes.length - 1);
            const isFalsetto = Boolean(step.isFalsetto);
            const vowelKey = step.vowel || (step.syl && step.syl.nucleus && step.syl.nucleus.ipa) || (isFalsetto ? 'i' : 'o');
            const entry = pickSampleForNote(vowelKey, isFalsetto, step.midi, femaleVal);
            if (!entry) return;

            const audioBuf = getSampleAudioBuffer(ctx, entry);
            if (!audioBuf) return;

            const freq = 440 * Math.pow(2, (step.midi - 69) / 12);
            const targetRate = Math.max(0.45, Math.min(2.15, freq / entry.meta.actualHz));
            const isRegisterBreak = (prevFalsetto !== null && prevFalsetto !== isFalsetto);
            const onsetArr = step.syl && Array.isArray(step.syl.onset) ? step.syl.onset : [];
            const hasConsonantOnset = vIdx === 0 || isRegisterBreak || onsetArr.length > 0;

            const src = ctx.createBufferSource();
            src.buffer = audioBuf;
            src.loop = true;
            src.loopStart = entry.meta.loopStartSec;
            src.loopEnd = entry.meta.loopEndSec;

            // Registerbruch & Portamento-Glide auf playbackRate
            const glideDur = Math.max(0.014, Math.min(0.075, step.rampIn ?? (isRegisterBreak ? 0.024 : 0.045)));
            if (prevFreq !== null) {
                const startFreq = isRegisterBreak
                    ? (isFalsetto ? Math.max(prevFreq, freq * 0.76) : Math.min(prevFreq, freq * 1.24))
                    : prevFreq;
                const rawStartRate = Math.max(targetRate * 0.65, Math.min(targetRate * 1.45, startFreq / entry.meta.actualHz));
                src.playbackRate.setValueAtTime(rawStartRate, adjStart);
                src.playbackRate.linearRampToValueAtTime(targetRate, adjStart + glideDur);
            } else {
                src.playbackRate.setValueAtTime(targetRate, adjStart);
            }

            // Ausbalancierte Vibrato-LFO pro Note auf detune
            const lfo = ctx.createOscillator();
            lfo.frequency.value = isChordVoice ? (4.7 + (voiceIdx % 5) * 0.27) : (5.5 + (vIdx % 3) * 0.25);
            const lfoGain = ctx.createGain();
            const baseVib = isChordVoice ? 4 : 9;
            lfoGain.gain.setValueAtTime(baseVib, adjStart);
            if (adjDur >= 0.38) {
                const peakVib = isChordVoice
                    ? Math.round(10 + jumpInt * 5)
                    : Math.round(28 + jumpInt * 32);
                lfoGain.gain.linearRampToValueAtTime(peakVib, Math.min(adjEnd - 0.04, adjStart + 0.16));
                lfoGain.gain.setValueAtTime(peakVib, Math.max(adjStart + 0.16, adjEnd - 0.06));
                lfoGain.gain.linearRampToValueAtTime(baseVib, adjEnd);
            }
            lfo.connect(lfoGain);
            lfoGain.connect(src.detune);

            // Dynamische Lautstärkebalance + sauberes Crossfade-Window
            const rmsBalance = Math.max(0.76, Math.min(1.26, 0.34 / (entry.meta.rms || 0.34)));
            const peakGain = Math.min(0.95, 0.72 * rmsBalance * (isFalsetto ? 1.0 : 0.95));
            const fadeIn = isChordVoice ? 0.048 : (hasConsonantOnset ? 0.018 : 0.032);
            const overlapOut = isLast ? (isChordVoice ? 0.16 : 0.11) : (isRegisterBreak ? 0.022 : 0.042);

            const noteEnv = ctx.createGain();
            noteEnv.gain.setValueAtTime(0.0001, adjStart);
            noteEnv.gain.linearRampToValueAtTime(peakGain, Math.min(adjEnd, adjStart + fadeIn));
            if (adjEnd - 0.006 > adjStart + fadeIn) {
                noteEnv.gain.setValueAtTime(peakGain, adjEnd - 0.006);
            }
            noteEnv.gain.exponentialRampToValueAtTime(0.0001, adjEnd + overlapOut);

            src.connect(noteEnv);
            noteEnv.connect(busGain);

            const sampleOffset = hasConsonantOnset
                ? 0.0
                : Math.min(0.09, Math.max(0, entry.meta.loopStartSec * 0.35));
            src.start(adjStart, sampleOffset);
            src.stop(adjEnd + overlapOut + 0.02);
            lfo.start(adjStart);
            lfo.stop(adjEnd + overlapOut + 0.02);

            // Dezenter Konsonant-/Atemakzent bei 'j', 'h', 'd' im Solo-Modus
            if (!isChordVoice && noiseBuf && onsetArr.length > 0 && (vIdx === 0 || isRegisterBreak)) {
                const onsetIpa = onsetArr[0] && onsetArr[0].ipa ? onsetArr[0].ipa : 'h';
                const nSrc = ctx.createBufferSource();
                nSrc.buffer = noiseBuf;
                const bp = ctx.createBiquadFilter();
                bp.type = 'bandpass';
                bp.Q.value = 1.6;
                bp.frequency.value = onsetIpa === 'j' ? 1900 : (onsetIpa === 'd' ? 1100 : 1350);
                const nGain = ctx.createGain();
                nGain.gain.setValueAtTime(0.0001, adjStart);
                nGain.gain.linearRampToValueAtTime(0.045, adjStart + 0.01);
                nGain.gain.exponentialRampToValueAtTime(0.0001, adjStart + 0.045);
                nSrc.connect(bp);
                bp.connect(nGain);
                nGain.connect(busGain);
                nSrc.start(adjStart);
                nSrc.stop(adjStart + 0.05);
                activeFallbackNodes.push(nSrc, bp, nGain);
            }

            activeFallbackNodes.push(src, lfo, lfoGain, noteEnv);
            prevFreq = freq;
            prevFalsetto = isFalsetto;
        });

        return extraDelaySec + totalDur;
    }

    /**
     * Spielt ein vorab gerendertes HQ-WASM-AudioBuffer-Asset aus dem Session-Cache ab (0 ms Latenz).
     */
    function playCachedHqBuffer(hqEntry, speedMultiplier = 1.0, startOffsetSec = 0) {
        const ctx = getOrCreateAudioContext(null);
        const dest = (usesSharedAudioCtx && root.masterCompressor) ? root.masterCompressor : ctx.destination;
        const src = ctx.createBufferSource();
        src.buffer = hqEntry.audioBuffer;
        src.playbackRate.setValueAtTime(speedMultiplier, ctx.currentTime);
        const g = ctx.createGain();
        g.gain.setValueAtTime(1.55, ctx.currentTime);
        src.connect(g);
        g.connect(dest);
        const safeOffset = Math.max(0, Math.min(hqEntry.audioBuffer.duration - 0.05, startOffsetSec));
        src.start(ctx.currentTime + 0.02, safeOffset);
        activeFallbackNodes.push(src, g);
        return Math.max(0.2, (hqEntry.durationSec - safeOffset) / speedMultiplier);
    }

    /**
     * Reiner Web-Audio-Vokal-Synthesizer (warmer Dreieck-Kern + gefilterte Obertöne + sanfter Vokal-EQ)
     * für harmonische Chor-Akkorde und als sauberer Edge-/GPO-Fallback inkl. Stereo-Panning & Vibrato.
     */
    function playFallbackFormantNotes(notesList, bpm, body, startOffsetSec = 0, opts = {}) {
        const ctx = getOrCreateAudioContext(null);
        const dest = (usesSharedAudioCtx && root.masterCompressor) ? root.masterCompressor : ctx.destination;
        const beatSec = 60 / bpm;
        const femaleVal = (body && body.female !== undefined) ? body.female : currentVoiceMorph;
        const femaleShift = 1.0 + femaleVal * 0.18;
        const panValue = Number.isFinite(opts.panValue) ? Math.max(-1, Math.min(1, opts.panValue)) : 0;
        const gainScale = Number.isFinite(opts.gainScale) ? opts.gainScale : 1.0;
        const jumpInt = Number.isFinite(opts.jumpIntensity) ? opts.jumpIntensity : 0.7;
        const extraDelaySec = Math.max(0, Number(opts.delaySec) || 0);
        const isChordVoice = Boolean(opts.isChord);
        const voiceIdx = Number.isFinite(opts.voiceIdx) ? opts.voiceIdx : 0;

        // Zweifache warme Quelle: Dreieck (sauberer Grundton) + weiche Sägezahn-Obertöne
        const triOsc = ctx.createOscillator();
        triOsc.type = 'triangle';
        const triGain = ctx.createGain();
        triGain.gain.value = 0.68;

        const sawOsc = ctx.createOscillator();
        sawOsc.type = 'sawtooth';
        const sawGain = ctx.createGain();
        sawGain.gain.value = 0.24;

        const lfo = ctx.createOscillator();
        lfo.frequency.value = isChordVoice ? (4.8 + (voiceIdx % 5) * 0.31) : 5.8;
        const lfoGain = ctx.createGain();
        const baseVibCents = isChordVoice ? 5 : 8;
        lfoGain.gain.value = baseVibCents;
        lfo.connect(lfoGain);
        lfoGain.connect(triOsc.detune);
        lfoGain.connect(sawOsc.detune);

        // Sanfter Tiefpass (folgt der Tonhöhe nach oben, schneidet keine Sopran-Grundtöne ab!)
        const warmthLp = ctx.createBiquadFilter();
        warmthLp.type = 'lowpass';
        warmthLp.Q.value = 0.7;
        warmthLp.frequency.value = 2200;

        // Dezenter Vokal-Formant-EQ (Peaking statt destruktiver schmaler Bandpass-Filter)
        const vowelEq = ctx.createBiquadFilter();
        vowelEq.type = 'peaking';
        vowelEq.Q.value = 1.4;
        vowelEq.gain.value = 4.0;
        vowelEq.frequency.value = 950;

        const env = ctx.createGain();
        const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        if (panner && panner.pan) {
            panner.pan.setValueAtTime(panValue, ctx.currentTime);
        }

        triOsc.connect(triGain);
        sawOsc.connect(sawGain);
        triGain.connect(warmthLp);
        sawGain.connect(warmthLp);
        warmthLp.connect(vowelEq);
        vowelEq.connect(env);
        if (panner) {
            env.connect(panner);
            panner.connect(dest);
        } else {
            env.connect(dest);
        }

        const now = Number.isFinite(opts.startAtTime) ? opts.startAtTime : (ctx.currentTime + 0.03 + extraDelaySec);
        env.gain.setValueAtTime(0.0001, now);

        let cur = 0;
        let firstSet = false;
        let totalDur = 0;
        const basePeakAmp = Math.min(0.75, 0.58 * gainScale);

        notesList.forEach((step) => {
            const noteDur = step.beats * beatSec;
            const noteStart = cur;
            const noteEnd = cur + noteDur;
            cur = noteEnd;
            if (noteEnd <= startOffsetSec) return;

            const adjStart = now + Math.max(0, noteStart - startOffsetSec);
            const adjEnd = now + (noteEnd - startOffsetSec);
            totalDur = Math.max(totalDur, adjEnd - now);

            const freq = 440 * Math.pow(2, (step.midi - 69) / 12);
            const glide = Math.max(0.015, Math.min(0.14, step.rampIn ?? 0.04));
            const vowelKey = step.vowel || (step.syl && step.syl.nucleus && step.syl.nucleus.ipa) || 'o';
            const formants = FALLBACK_VOWEL_FORMANTS[vowelKey] || FALLBACK_VOWEL_FORMANTS.o;
            // Warmes Vokal-Zentrum: dunkel ('o'/'u') um F1/F2, hell ('i'/'e') präsenter, aber sauber gedeckelt
            const eqFreq = Math.max(550, Math.min(2500, ((vowelKey === 'i' || vowelKey === 'e') ? formants[1] : (formants[0] + formants[1]) * 0.7) * femaleShift));
            const lpCutoff = Math.max(1500, Math.min(3800, freq * (step.isFalsetto ? 4.2 : 3.4)));
            const targetAmp = basePeakAmp * (step.isFalsetto ? 1.05 : 0.92);

            const adjDur = Math.max(0.02, adjEnd - adjStart);
            if (!firstSet) {
                triOsc.frequency.setValueAtTime(freq, adjStart);
                sawOsc.frequency.setValueAtTime(freq, adjStart);
                warmthLp.frequency.setValueAtTime(lpCutoff, adjStart);
                vowelEq.frequency.setValueAtTime(eqFreq, adjStart);
                const attackEnd = adjStart + Math.min(adjDur * 0.45, isChordVoice ? 0.055 : 0.025);
                env.gain.linearRampToValueAtTime(targetAmp, attackEnd);
                firstSet = true;
            } else {
                const safeGlide = Math.min(adjDur * 0.5, glide);
                triOsc.frequency.linearRampToValueAtTime(freq, adjStart + safeGlide);
                sawOsc.frequency.linearRampToValueAtTime(freq, adjStart + safeGlide);
                warmthLp.frequency.linearRampToValueAtTime(lpCutoff, adjStart + safeGlide);
                vowelEq.frequency.linearRampToValueAtTime(eqFreq, adjStart + safeGlide);
                env.gain.linearRampToValueAtTime(targetAmp, adjStart + Math.min(adjDur * 0.45, 0.035));
            }

            // Sanftes Chor-Vibrato (±12..16¢) vs Solo-Jodel-Vibrato (±30..42¢) auf längeren Tönen
            if (adjDur >= 0.45) {
                const vibPeak = isChordVoice
                    ? Math.round(12 + jumpInt * 5)
                    : Math.round(28 + jumpInt * 14);
                lfoGain.gain.setValueAtTime(baseVibCents, adjStart);
                lfoGain.gain.linearRampToValueAtTime(vibPeak, Math.min(adjEnd - 0.05, adjStart + 0.25));
                lfoGain.gain.setValueAtTime(vibPeak, Math.max(adjStart + 0.25, adjEnd - 0.08));
                lfoGain.gain.linearRampToValueAtTime(baseVibCents, adjEnd);
            } else {
                lfoGain.gain.setValueAtTime(baseVibCents, adjStart);
            }
        });

        const endAt = now + totalDur + (isChordVoice ? 0.16 : 0.08);
        env.gain.exponentialRampToValueAtTime(0.0001, Math.max(now + 0.08, endAt));
        triOsc.start(now);
        sawOsc.start(now);
        lfo.start(now);
        triOsc.stop(endAt + 0.03);
        sawOsc.stop(endAt + 0.03);
        lfo.stop(endAt + 0.03);

        activeFallbackNodes.push(triOsc, sawOsc, triGain, sawGain, lfo, lfoGain, warmthLp, vowelEq, env);
        if (panner) activeFallbackNodes.push(panner);
        return extraDelaySec + totalDur;
    }

    /**
     * Hilfsfunktion: Erzeugt eine Chimera Syllable-Struktur aus IPA-Onset/Nucleus.
     */
    function makeSyllable(text, onsetIpas, nucleusIpa, stress = 1, wordEnd = false, phraseEnd = false) {
        return {
            text,
            onset: onsetIpas.map(ipa => ({ ipa })),
            nucleus: { ipa: nucleusIpa, stress },
            coda: [],
            wordEnd,
            phraseEnd
        };
    }

    /**
     * Post-Processing der von Chimera generierten Gesten für Jodel-Portamento & Sprung-Dynamik.
     */
    function applyPortamentoAndYodelDynamics(plan, rampTimesPerNote) {
        if (!plan || !Array.isArray(plan.gestures)) return plan;
        let f0Idx = 0;
        for (const g of plan.gestures) {
            if (g.targets && typeof g.targets.f0 === 'number') {
                const customRamp = rampTimesPerNote[Math.min(f0Idx, rampTimesPerNote.length - 1)];
                if (typeof customRamp === 'number') {
                    g.rampIn = Math.max(0.008, Math.min(0.22, customRamp));
                }
                f0Idx++;
            }
        }
        return plan;
    }

    /**
     * 1. SMOKE TEST: Klassische alpine Jodel-Phrasierung ("Jo – dl – i – o – hi – du")
     * mit Registerbrüchen (Sext-/Oktavsprung) und Vokalwechseln (dunkel O/U <-> hell I/E).
     */
    async function playTestJodel(options = {}, callbacks = {}) {
        await init();
        stop();

        const voiceChar = options.voiceCharacter !== undefined ? options.voiceCharacter : currentVoiceMorph;
        const jumpIntensity = options.jumpIntensity !== undefined ? options.jumpIntensity : 0.7;

        // Basis-MIDI gleitet organisch mit dem Stimmcharakter (ca. G3=55 männlich bis F4=65 weiblich)
        const baseMidi = Math.round(54 + voiceChar * 10);
        // Registerbruch-Sprungweite: Sexte (+9) bis Oktave (+12) je nach Intensität
        const registerJump = jumpIntensity >= 0.5 ? 12 : 9;

        const yodelPhrase = [
            {
                midi: baseMidi,
                beats: 0.65,
                ramp: 0.04,
                syl: makeSyllable('Jo', ['j'], 'o', 1, false, false),
                label: 'Jo [Brust · o]'
            },
            {
                midi: baseMidi + 4,
                beats: 0.35,
                ramp: 0.025,
                syl: makeSyllable('dl', ['d', 'l'], 'ə', 0, false, false),
                label: 'dl [Übergang]'
            },
            {
                midi: baseMidi + registerJump,
                beats: 0.70,
                ramp: 0.014, // Harter Kehlkopfschlag ins Falsett
                syl: makeSyllable('i', [], 'i', 1, false, false),
                label: `i [Falsett +${registerJump} · i]`
            },
            {
                midi: baseMidi + 2,
                beats: 0.50,
                ramp: 0.055,
                syl: makeSyllable('o', [], 'o', 0, false, false),
                label: 'o [Brust · o]'
            },
            {
                midi: baseMidi + registerJump,
                beats: 0.75,
                ramp: 0.015,
                syl: makeSyllable('hi', ['h'], 'i', 1, false, false),
                label: `hi [Falsett +${registerJump} · i]`
            },
            {
                midi: baseMidi,
                beats: 1.35,
                ramp: 0.065,
                syl: makeSyllable('du', ['d'], 'u', 1, true, true),
                label: 'du [Brust · u]'
            }
        ];

        const body = { female: voiceChar, child: 0 };
        const bpm = 128;
        let plan = null;
        let durationSec = 0;

        if (!usingSampleEngine && !usingFallbackEngine && mainExports && workletNode && workletReady) {
            plan = callWasm('planSong', {
                notes: yodelPhrase.map(n => ({ midi: n.midi, beats: n.beats, syl: n.syl })),
                options: { body, bpm, t0: 0, vibrato: 34 }
            });
            applyPortamentoAndYodelDynamics(plan, yodelPhrase.map(n => n.ramp));

            isPlayingState = true;
            const id = ++speakIdCounter;
            workletNode.port.postMessage({
                type: 'schedule',
                gestures: plan.gestures,
                segments: plan.segments,
                end: plan.end,
                id,
                replace: true,
                lead: 0.03
            });
            durationSec = plan.end;
        } else if (usingSampleEngine && sampleAtlasData) {
            isPlayingState = true;
            durationSec = playSampleJodelNotes(yodelPhrase, bpm, body, 0, {
                jumpIntensity
            });
            plan = { end: durationSec };
        } else {
            isPlayingState = true;
            durationSec = playFallbackFormantNotes(yodelPhrase, bpm, body, 0, {
                jumpIntensity
            });
            plan = { end: durationSec };
        }

        // Synchronisierte Step-Callbacks für UI-Anzeige
        const beatSec = 60 / bpm;
        let tAcc = 0.03;
        yodelPhrase.forEach((step, idx) => {
            const stepDelayMs = tAcc * 1000;
            const timer = setTimeout(() => {
                if (!isPlayingState) return;
                currentSyllableLabel = step.label || step.syl.text;
                if (typeof callbacks.onStep === 'function') {
                    callbacks.onStep({
                        stepIndex: idx,
                        totalSteps: yodelPhrase.length,
                        label: step.label,
                        midi: step.midi,
                        isFalsetto: step.midi > baseMidi + 6
                    });
                }
            }, stepDelayMs);
            activeUiTimers.push(timer);
            tAcc += step.beats * beatSec;
        });

        const totalMs = (plan.end + 0.25) * 1000;
        const endTimer = setTimeout(() => {
            isPlayingState = false;
            currentSyllableLabel = '';
            clearUiTimers();
            if (typeof callbacks.onComplete === 'function') {
                callbacks.onComplete();
            }
        }, totalMs);
        activeUiTimers.push(endTimer);

        return { plan, phraseLength: yodelPhrase.length, durationSec: plan.end };
    }

    /**
     * Fallback-Peak/Valley-Extraktion falls window.findePunkte nicht verfügbar ist.
     */
    function extractContourPoints(kurve, maxCount, spacing, sensibility, typ) {
        if (typeof root.findePunkte === 'function') {
            return root.findePunkte(kurve, maxCount, spacing, sensibility, typ);
        }
        if (!kurve || kurve.length === 0 || maxCount <= 0) return [];
        const win = Math.max(1, (sensibility || 0) + 2);
        const { min: minY, max: maxY } = getArrayMinMax(kurve);
        const span = (maxY - minY) || 1;
        const candidates = [];

        for (let i = win; i < kurve.length - win; i++) {
            let isPeak = true;
            let isValley = true;
            for (let j = 1; j <= win; j++) {
                if (kurve[i] > kurve[i - j] || kurve[i] > kurve[i + j]) isPeak = false;
                if (kurve[i] < kurve[i - j] || kurve[i] < kurve[i + j]) isValley = false;
            }
            if ((typ === 'gipfel' && isPeak) || (typ === 'tal' && isValley)) {
                const hoehe = ((maxY - kurve[i]) / span) * 100;
                candidates.push({ x: i, y: kurve[i], hoehe });
            }
        }
        candidates.sort((a, b) => typ === 'gipfel' ? b.hoehe - a.hoehe : a.hoehe - b.hoehe);
        const out = [];
        for (const p of candidates) {
            if (!out.some(f => Math.abs(p.x - f.x) < spacing)) {
                out.push(p);
                if (out.length >= maxCount) break;
            }
        }
        return out;
    }

    /**
     * 2. SKYLINE CONTOUR BRIDGE:
     * Wandelt die Panorama-Kontur (Peaks & Valleys) in eine Chimera-Jodel-Sequenz um.
     * - Valleys -> Brustregister, dunkle Vokale ('o' / 'u')
     * - Peaks -> Registerbruch nach oben auf der Skala, helle Vokale ('i' / 'e') + Vibrato
     * - Steilheit (|Δh| / Δx) -> Glissando-Geschwindigkeit (Portamento)
     */
    function buildSequenceFromSkyline(daten, synthSettings = {}, options = {}) {
        const kurve = daten && daten.kurve_y;
        if (!Array.isArray(kurve) || kurve.length === 0) {
            throw new Error("Keine gültigen Skyline-Konturdaten (kurve_y) geladen.");
        }

        const isVinyl = Boolean(options.isVinyl || daten.is_vinyl);
        const bildBreite = daten.bild_breite || kurve.length || 2500;
        const peaksCount = isNaN(parseInt(synthSettings.peaks, 10)) ? 4 : parseInt(synthSettings.peaks, 10);
        const valleysCount = isNaN(parseInt(synthSettings.valleys, 10)) ? 3 : parseInt(synthSettings.valleys, 10);
        const spacing = parseInt(synthSettings.spacing, 10) || 35;
        const sens = parseInt(synthSettings.sensibilitaet ?? synthSettings.sensibility, 10) || 0;
        const scaleName = (synthSettings.scale || 'pentatonic').toLowerCase();
        const octaves = Math.max(1, Math.min(6, parseInt(synthSettings.oktaven ?? synthSettings.octaves, 10) || 3));
        const mode = (synthSettings.mode || 'lr').toLowerCase();
        const defaultVinylDur = ((root.vinylTotalRotations || 20) / 33) * 60;
        const totalDurationSec = isVinyl
            ? Math.max(8.0, Number(options.targetDurationSec) || defaultVinylDur)
            : Math.max(2.0, Math.min(18.0, parseFloat(synthSettings.duration) || 5.0));

        const voiceChar = options.voiceCharacter !== undefined ? options.voiceCharacter : currentVoiceMorph;
        const jumpIntensity = options.jumpIntensity !== undefined ? options.jumpIntensity : 0.7;

        const { min: minY, max: maxY } = getArrayMinMax(kurve);
        const ySpan = (maxY - minY) || 1;

        let points = [];
        if (isVinyl) {
            // Für Vinyl: komplette Rillen-Kontur über alle ~20 Umdrehungen musikalisch in ~56 markante Phrasenpunkte zerlegen
            const targetSteps = Math.max(24, Math.min(64, Math.round(totalDurationSec * 1.6)));
            const segSize = kurve.length / targetSteps;
            for (let sIdx = 0; sIdx < targetSteps; sIdx++) {
                const start = Math.floor(sIdx * segSize);
                const end = Math.min(kurve.length - 1, Math.floor((sIdx + 1) * segSize));
                let pickIdx = start;
                let pickVal = kurve[start];
                // Alternierend bzw. kontrastmaximiert innerhalb des Rillenabschnitts das markanteste Hoch oder Tief wählen
                const lookForPeak = (sIdx % 2 === 0);
                for (let k = start; k <= end; k++) {
                    if ((lookForPeak && kurve[k] < pickVal) || (!lookForPeak && kurve[k] > pickVal)) {
                        pickVal = kurve[k];
                        pickIdx = k;
                    }
                }
                const hoehe = ((maxY - pickVal) / ySpan) * 100;
                points.push({
                    x: pickIdx,
                    y: pickVal,
                    hoehe,
                    kind: lookForPeak ? 'peak' : 'valley'
                });
            }
        } else {
            if (typeof root.findeLandschaftsPunkte === 'function') {
                points = root.findeLandschaftsPunkte(kurve, {
                    peaks: peaksCount,
                    valleys: valleysCount,
                    spacing,
                    sensibilitaet: sens
                }).all.slice();
            } else {
                const gipfel = extractContourPoints(kurve, peaksCount, spacing, sens, 'gipfel').map(p => ({ ...p, kind: 'peak' }));
                const taeler = extractContourPoints(kurve, valleysCount, spacing, sens, 'tal').map(p => ({ ...p, kind: 'valley' }));
                points = gipfel.concat(taeler);
            }

            if (points.length === 0) {
                throw new Error("Keine Gipfel- oder Talpunkte mit den aktuellen Einstellungen gefunden.");
            }

            if (mode === 'rl') {
                points.sort((a, b) => b.x - a.x);
            } else {
                points.sort((a, b) => a.x - b.x);
            }
        }

        // Musikalische Skala über die gewählte Oktavspanne (1..6 Oktaven auf singbaren Bereich gemappt)
        const intervals = SCALES[scaleName] || SCALES.pentatonic;
        const vocalSpanSemis = Math.min(28, 8 + octaves * 3);
        const scaleNotes = [0];
        let accSemi = 0;
        while (accSemi < vocalSpanSemis) {
            for (let ii = 0; ii < intervals.length && accSemi < vocalSpanSemis; ii++) {
                accSemi += intervals[ii];
                if (accSemi <= vocalSpanSemis) scaleNotes.push(accSemi);
            }
        }

        const baseMidi = Math.round(51 + voiceChar * 10); // Männlich ab Eb3 (51), Weiblich ab Db4 (61)
        // Jodel-Sprung-Schwelle: hohe Intensität => schon kleine Höhendifferenz triggert Falsett
        const deltaThreshold = 52 - jumpIntensity * 42; // ~10% bei max, ~52% bei min
        const breakInterval = jumpIntensity >= 0.72 ? 12 : (jumpIntensity >= 0.4 ? 9 : (jumpIntensity >= 0.15 ? 7 : 0));

        const bpm = 138; // Agiles alpines Jodel-Tempo (1 beat ≈ 0.435s)
        const beatSec = 60 / bpm;
        const minNoteSec = isVinyl ? 0.28 : 0.19;

        const chestVowels = ['o', 'u'];
        const falsettoVowels = ['i', 'e'];
        const chestOnsets = [['j'], ['d'], []];
        const falsettoOnsets = [['h'], [], ['l']];

        const sequence = [];

        for (let i = 0; i < points.length; i++) {
            const p = points[i];
            const prev = i > 0 ? points[i - 1] : p;
            const next = i < points.length - 1 ? points[i + 1] : null;

            const normH = Math.max(0, Math.min(1, p.hoehe / 100));
            const scaleIdx = Math.min(scaleNotes.length - 1, Math.floor(normH * (scaleNotes.length - 1)));
            let midi = baseMidi + scaleNotes[scaleIdx];

            let localDipH = prev.hoehe;
            let localDipX = prev.x;
            if (i > 0) {
                const startX = Math.max(0, Math.min(kurve.length - 1, Math.round(Math.min(prev.x, p.x))));
                const endX = Math.max(0, Math.min(kurve.length - 1, Math.round(Math.max(prev.x, p.x))));
                for (let kx = startX; kx <= endX; kx++) {
                    const kh = ((maxY - kurve[kx]) / ySpan) * 100;
                    if (kh < localDipH) {
                        localDipH = kh;
                        localDipX = kx;
                    }
                }
            }

            const ascentH = p.hoehe - localDipH;
            const dxNorm = Math.max(0.015, Math.abs(p.x - localDipX) / bildBreite);
            const steepness = Math.abs(ascentH) / (dxNorm * 100);

            let isFalsetto = false;
            if (breakInterval > 0 && p.kind === 'peak' && (ascentH >= deltaThreshold || (i === 0 && normH > 0.72))) {
                isFalsetto = true;
                midi += breakInterval;
            }

            // Gesunde Stimm-Clamping-Grenze (vermeidet unnatürliches Überschlagen jenseits von E6)
            const maxMidi = Math.round(78 + voiceChar * 8);
            midi = Math.min(maxMidi, Math.max(baseMidi - 2, midi));

            const isLast = (i === points.length - 1);
            const segShare = next
                ? Math.max(1 / (points.length * 1.8), Math.abs(next.x - p.x) / bildBreite)
                : Math.max(0.14, 1 / Math.max(2, points.length));
            const paceCap = isVinyl ? 1.4 : ((isFalsetto || isLast) ? 0.78 : 0.36);
            const paceScale = isVinyl ? totalDurationSec : Math.min(totalDurationSec, 3.2);
            const rawSec = Math.max(minNoteSec, Math.min(paceCap, segShare * paceScale));
            const beats = rawSec / beatSec;

            const rampIn = Math.max(0.010, Math.min(0.075, 0.08 / (1 + steepness * 2.2)));

            const vowel = isFalsetto
                ? falsettoVowels[i % falsettoVowels.length]
                : chestVowels[i % chestVowels.length];

            const onset = (i === 0)
                ? ['j']
                : (isFalsetto
                    ? falsettoOnsets[i % falsettoOnsets.length]
                    : chestOnsets[i % chestOnsets.length]);

            const sylText = (onset.join('') || '') + vowel;
            const syl = makeSyllable(sylText, onset, vowel, p.kind === 'peak' ? 1 : 0, isLast, isLast);

            sequence.push({
                point: p,
                midi,
                beats,
                rampIn,
                isFalsetto,
                vowel,
                steepness: Math.round(steepness * 100) / 100,
                syl,
                durationSec: rawSec
            });
        }

        // Für Vinyl auf die exakte Gesamtdauer (z. B. 36.36s bei 33 RPM & 20 Umdrehungen) skalieren
        if (isVinyl && sequence.length > 0) {
            const currentTotal = sequence.reduce((sum, s) => sum + s.beats * beatSec, 0) || 1;
            const timeScale = totalDurationSec / currentTotal;
            sequence.forEach(s => {
                s.beats = Math.max(0.25, s.beats * timeScale);
                s.durationSec = s.beats * beatSec;
            });
        }

        // Im Modus 'chord' (Akkord): Sauberer offener Alpen-Jodel-Akkord (ohne Sekunden-Reibung oder Zeitversatz)
        let chordVoices = null;
        if (!isVinyl && mode === 'chord') {
            const rawSlice = sequence.slice(0, 6);
            // Nach Berghöhe sortieren: tiefe Täler -> Bass/Bariton (Brust), hohe Gipfel -> Sopran/Falsett
            const sortedByHeight = rawSlice
                .slice()
                .sort((a, b) => (a.point.hoehe || 0) - (b.point.hoehe || 0));

            const phraseTargetSec = Math.max(2.6, Math.min(4.8, totalDurationSec * 0.72));
            const pickUpSec = 0.24;
            const tailSec = 0.42;
            const holdSec = Math.max(1.20, phraseTargetSec - (pickUpSec + tailSec));

            const isMinorChord = (scaleName === 'minor' || scaleName === 'dorian');
            // Konsonante offene Akkord-Intervalle (mindestens 3–5 Halbtöne Abstand pro Stimme => keine Reibung!)
            const openChordIntervals = isMinorChord
                ? [0, 7, 12, 15, 19, 24]
                : [0, 7, 12, 16, 19, 24];

            // Akkord-Grundton aus mittlerer Panorama-Höhe & voiceChar ableiten
            const avgNormH = sortedByHeight.reduce((sum, s) => sum + Math.max(0, Math.min(1, s.point.hoehe / 100)), 0) / Math.max(1, sortedByHeight.length);
            const chordRootMidi = Math.max(46, Math.min(60, Math.round(baseMidi - 2 + avgNormH * 6)));

            chordVoices = sortedByHeight.map((step, idx) => {
                const p = step.point;
                const interval = openChordIntervals[idx % openChordIntervals.length];
                const rawMainMidi = chordRootMidi + interval;
                const maxChoirMidi = Math.round(79 + voiceChar * 6);
                const mainMidi = Math.min(maxChoirMidi, Math.max(45, rawMainMidi));

                const isPeak = (interval >= 12 || p.kind === 'peak' || step.isFalsetto);
                const spreadOffset = (idx % 2 === 0 ? -0.05 : 0.05);
                const rawFemale = isPeak
                    ? Math.min(0.95, Math.max(0.48, voiceChar + 0.22 + spreadOffset))
                    : Math.max(0.05, Math.min(0.52, voiceChar - 0.18 + spreadOffset));
                const pan = Math.max(-0.85, Math.min(0.85, ((p.x / bildBreite) * 2 - 1) * 0.85));

                // Synchroner Auftakt auf reiner Quinte/Oktave (kein Cluster), gemeinsamer Akkord-Hold, ruhiger Schluss
                const introMidi = Math.max(45, chordRootMidi + (idx >= 3 ? 12 : 0));
                const endMidi = Math.max(45, chordRootMidi + (idx >= 4 ? 12 : (idx >= 2 ? 7 : 0)));
                const introVowel = isPeak ? 'o' : 'u';
                const holdVowel = isPeak ? (idx % 2 === 0 ? 'i' : 'e') : (idx % 2 === 0 ? 'o' : 'u');
                const endVowel = 'u';

                const voiceNotes = [
                    {
                        point: p,
                        midi: introMidi,
                        beats: pickUpSec / beatSec,
                        rampIn: 0.025,
                        isFalsetto: false,
                        vowel: introVowel,
                        syl: makeSyllable('jo', ['j'], introVowel, 0, false, false),
                        durationSec: pickUpSec
                    },
                    {
                        point: p,
                        midi: mainMidi,
                        beats: holdSec / beatSec,
                        rampIn: isPeak ? 0.022 : 0.035,
                        isFalsetto: isPeak,
                        vowel: holdVowel,
                        syl: makeSyllable((isPeak ? 'hi' : 'jo'), [isPeak ? 'h' : 'j'], holdVowel, 1, false, false),
                        durationSec: holdSec
                    },
                    {
                        point: p,
                        midi: endMidi,
                        beats: tailSec / beatSec,
                        rampIn: 0.05,
                        isFalsetto: false,
                        vowel: endVowel,
                        syl: makeSyllable('du', ['d'], endVowel, 0, true, true),
                        durationSec: tailSec
                    }
                ];

                return {
                    voiceIndex: idx,
                    point: p,
                    kind: p.kind,
                    midi: mainMidi,
                    f0Hz: Math.round(440 * Math.pow(2, (mainMidi - 69) / 12) * 10) / 10,
                    vowel: holdVowel,
                    isFalsetto: isPeak,
                    pan,
                    body: { female: Math.round(rawFemale * 100) / 100, child: 0 },
                    syllableLabel: `/${holdVowel}/ ${isPeak ? 'FALSETT' : 'BRUST'}`,
                    notes: voiceNotes
                };
            }).sort((a, b) => a.point.x - b.point.x);
        }

        return { sequence, bpm, mode, jumpIntensity, chordVoices, body: { female: voiceChar, child: 0 } };
    }

    function getArrayMinMax(arr) {
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < arr.length; i++) {
            const v = Number(arr[i]);
            if (!Number.isFinite(v)) continue;
            if (v < min) min = v;
            if (v > max) max = v;
        }
        if (min === Infinity) return { min: 0, max: 0 };
        return { min, max };
    }

    /**
     * Erzeugt pro Panorama-Segment in `vinylSegments` exakt 1 offenen 4-stimmigen Alpen-Jodel-Akkord
     * mit proportionaler Segment-Dauer (oder gleichmäßige Chunks falls `vinylSegments` leer ist).
     */
    async function planVinylChords(vinylSegments, vinylArray, synthSettings = {}, options = {}) {
        cancelVinylHqPrefetch();
        vinylHqCache.clear();
        const rawArr = Array.isArray(vinylArray) ? vinylArray : [];
        const kurve = [];
        for (let i = 0; i < rawArr.length; i++) {
            const pt = rawArr[i];
            if (typeof pt === 'number') {
                if (Number.isFinite(pt)) kurve.push(pt);
            } else if (pt && typeof pt === 'object') {
                const v = (pt.y !== undefined && Number.isFinite(Number(pt.y))) ? Number(pt.y) : Number(pt.rawY);
                if (Number.isFinite(v)) kurve.push(v);
            }
        }
        if (kurve.length < 4) {
            throw new Error("Zu wenige Vinyl-Konturpunkte für Chimera Jodel-Akkorde.");
        }

        const totalLen = kurve.length;
        const defaultVinylDur = ((root.vinylTotalRotations || 20) / 33) * 60;
        const totalDurationSec = Math.max(4.0, Number(options.targetDurationSec) || defaultVinylDur);

        const scaleName = (synthSettings.scale || 'pentatonic').toLowerCase();
        const scale = SCALES[scaleName] || SCALES.pentatonic;
        const octaves = Math.max(1, Math.min(6, parseInt(synthSettings.oktaven ?? synthSettings.octaves, 10) || 4));
        const mutation = Math.max(0.5, Math.min(1.5, Number(synthSettings.mutation) || 1.0));
        const voiceChar = options.voiceCharacter !== undefined ? options.voiceCharacter : currentVoiceMorph;
        const jumpIntensity = options.jumpIntensity !== undefined ? options.jumpIntensity : 0.7;
        const baseMidi = Math.round(47 + voiceChar * 9 + Math.max(0, octaves - 3) * 2);

        const { min: globalMinY, max: globalMaxY } = getArrayMinMax(kurve);
        const globalSpan = (globalMaxY - globalMinY) || 1;
        const seqId = ++vinylSeqCounter;

        let segList;
        if (Array.isArray(vinylSegments) && vinylSegments.length > 0) {
            segList = vinylSegments;
        } else {
            const chunkCount = Math.max(4, Math.min(48, Math.round(totalLen / 2400)));
            segList = [];
            for (let i = 0; i < chunkCount; i++) {
                const sIdx = Math.floor((i * totalLen) / chunkCount);
                const eIdx = Math.max(sIdx + 1, Math.floor(((i + 1) * totalLen) / chunkCount));
                segList.push({
                    panoId: null,
                    titel: `Rille ${i + 1}`,
                    startIdx: sIdx,
                    endIdx: eIdx
                });
            }
        }

        const prepared = [];
        let totalCoveredLen = 0;
        for (let i = 0; i < segList.length; i++) {
            const seg = segList[i] || {};
            const startIdx = Math.max(0, Math.min(totalLen - 1, Math.floor(Number(seg.startIdx) || 0)));
            const endIdx = Math.max(startIdx + 1, Math.min(totalLen, Math.ceil(Number(seg.endIdx) || totalLen)));
            const segLen = endIdx - startIdx;
            if (segLen <= 0) continue;
            totalCoveredLen += segLen;
            prepared.push({
                panoId: seg.panoId || null,
                titel: String(seg.titel || seg.panoId || `Panorama ${i + 1}`).trim(),
                startIdx,
                endIdx,
                segLen
            });
        }

        if (prepared.length === 0) {
            throw new Error("Keine gültigen Vinyl-Segmente für Jodel-Akkorde vorhanden.");
        }

        const bpm = 120;
        const beatSec = 60 / bpm;
        const isMinor = (scaleName === 'minor' || scaleName === 'dorian' || scaleName === 'hirajoshi');
        const PAN_4 = [-0.55, -0.18, 0.18, 0.55];

        const chordSegments = [];
        const notes = [];
        let accTimeSec = 0;

        for (let sIdx = 0; sIdx < prepared.length; sIdx++) {
            const seg = prepared[sIdx];
            const segDurSec = Math.max(0.4, (seg.segLen / Math.max(1, totalCoveredLen)) * totalDurationSec);

            let minLocal = Infinity;
            let maxLocal = -Infinity;
            let minLocalIdx = seg.startIdx;
            let maxLocalIdx = seg.startIdx;
            let sumLocal = 0;
            for (let k = seg.startIdx; k < seg.endIdx; k++) {
                const v = kurve[k];
                sumLocal += v;
                if (v < minLocal) { minLocal = v; minLocalIdx = k; }
                if (v > maxLocal) { maxLocal = v; maxLocalIdx = k; }
            }

            const relPeak = ((globalMaxY - minLocal) / globalSpan) * 100;
            const relValley = ((globalMaxY - maxLocal) / globalSpan) * 100;
            const avgY = sumLocal / seg.segLen;
            const relAvg = ((globalMaxY - avgY) / globalSpan) * 100;
            const isPeak = relPeak >= (100 - relValley);

            const scaledAvg = Math.max(0, Math.min(100, 50 + (relAvg - 50) * mutation));
            const degIdx = Math.min(scale.length - 1, Math.max(0, Math.floor((scaledAvg / 100) * scale.length)));
            const rootMidi = Math.max(45, Math.min(64, Math.round(baseMidi + scale[degIdx])));
            const intervals = relPeak >= 78
                ? [0, 7, 12, 19]
                : [0, 7, 12, isMinor ? 15 : 16];

            const pickUpSec = Math.min(0.22, segDurSec * 0.14);
            const tailSec = Math.min(0.35, segDurSec * 0.18);
            const holdSec = Math.max(0.18, segDurSec - pickUpSec - tailSec);

            const chordVoices = intervals.map((interval, vIdx) => {
                const mainMidi = Math.min(85, Math.max(45, rootMidi + interval));
                const isFalsetto = (vIdx >= 2) || (isPeak && vIdx === 1);
                const spreadOffset = (vIdx % 2 === 0 ? -0.05 : 0.05);
                const rawFemale = isFalsetto
                    ? Math.min(0.95, Math.max(0.48, voiceChar + 0.22 + spreadOffset))
                    : Math.max(0.05, Math.min(0.52, voiceChar - 0.18 + spreadOffset));
                const introMidi = Math.max(45, rootMidi + (vIdx >= 2 ? 12 : 0));
                const endMidi = Math.max(45, rootMidi + (vIdx >= 3 ? 12 : (vIdx >= 1 ? 7 : 0)));
                const introVowel = isFalsetto ? 'o' : 'u';
                const holdVowel = isFalsetto ? (vIdx % 2 === 0 ? 'i' : 'e') : (vIdx % 2 === 0 ? 'o' : 'u');
                const endVowel = 'u';

                const voiceNotes = [
                    {
                        midi: introMidi,
                        beats: pickUpSec / beatSec,
                        rampIn: 0.025,
                        isFalsetto: false,
                        vowel: introVowel,
                        syl: makeSyllable('jo', ['j'], introVowel, 0, false, false),
                        durationSec: pickUpSec
                    },
                    {
                        midi: mainMidi,
                        beats: holdSec / beatSec,
                        rampIn: isFalsetto ? 0.022 : 0.035,
                        isFalsetto,
                        vowel: holdVowel,
                        syl: makeSyllable(isFalsetto ? 'hi' : 'jo', [isFalsetto ? 'h' : 'j'], holdVowel, 1, false, false),
                        durationSec: holdSec
                    },
                    {
                        midi: endMidi,
                        beats: tailSec / beatSec,
                        rampIn: 0.05,
                        isFalsetto: false,
                        vowel: endVowel,
                        syl: makeSyllable('du', ['d'], endVowel, 0, true, true),
                        durationSec: tailSec
                    }
                ];

                return {
                    voiceIndex: vIdx,
                    kind: isFalsetto ? 'peak' : 'valley',
                    midi: mainMidi,
                    f0Hz: Math.round(440 * Math.pow(2, (mainMidi - 69) / 12) * 10) / 10,
                    vowel: holdVowel,
                    isFalsetto,
                    pan: PAN_4[vIdx] || 0,
                    body: { female: Math.round(rawFemale * 100) / 100, child: 0 },
                    syllableLabel: `/${holdVowel}/ ${isFalsetto ? 'FALSETT' : 'BRUST'}`,
                    notes: voiceNotes
                };
            });

            // Dedizierte 1-stimmige Solo-Jodelstimme pro Rille (Brust -> optional Falsett-Sprung -> Ausklang)
            const octSpread = Math.round((octaves - 1) * 1.4);
            const soloJumpSemis = jumpIntensity < 0.15
                ? (isMinor ? 3 : 4)
                : (isPeak
                    ? Math.min(19, Math.round(4 + jumpIntensity * 8 + octSpread))
                    : (jumpIntensity >= 0.65 ? (isMinor ? 5 : 7) : (isMinor ? 3 : 4)));
            const maxSoloMidi = Math.round(77 + voiceChar * 7);
            const soloPeakMidi = Math.min(maxSoloMidi, Math.max(45, rootMidi + soloJumpSemis));
            const soloFalsetto = Boolean(jumpIntensity >= 0.25 && (isPeak || soloJumpSemis >= 9));
            const soloHoldVowel = soloFalsetto ? (sIdx % 2 === 0 ? 'i' : 'e') : (sIdx % 2 === 0 ? 'o' : 'u');
            const soloFemale = soloFalsetto
                ? Math.min(0.95, Math.max(0.45, voiceChar + 0.18))
                : Math.max(0.05, Math.min(0.90, voiceChar));
            const soloVoice = {
                voiceIndex: 0,
                kind: isPeak ? 'peak' : 'valley',
                midi: soloPeakMidi,
                f0Hz: Math.round(440 * Math.pow(2, (soloPeakMidi - 69) / 12) * 10) / 10,
                vowel: soloHoldVowel,
                isFalsetto: soloFalsetto,
                pan: 0,
                body: { female: Math.round(soloFemale * 100) / 100, child: 0 },
                syllableLabel: `/${soloHoldVowel}/ ${soloFalsetto ? 'FALSETT' : 'BRUST'}`,
                notes: [
                    {
                        midi: rootMidi,
                        beats: pickUpSec / beatSec,
                        rampIn: 0.025,
                        isFalsetto: false,
                        vowel: 'o',
                        syl: makeSyllable('jo', ['j'], 'o', 0, false, false),
                        durationSec: pickUpSec
                    },
                    {
                        midi: soloPeakMidi,
                        beats: holdSec / beatSec,
                        rampIn: soloFalsetto ? 0.02 : 0.035,
                        isFalsetto: soloFalsetto,
                        vowel: soloHoldVowel,
                        syl: makeSyllable(soloFalsetto ? 'hi' : 'jo', [soloFalsetto ? 'h' : 'j'], soloHoldVowel, 1, false, false),
                        durationSec: holdSec
                    },
                    {
                        midi: rootMidi,
                        beats: tailSec / beatSec,
                        rampIn: 0.045,
                        isFalsetto: false,
                        vowel: 'u',
                        syl: makeSyllable('du', ['d'], 'u', 0, true, true),
                        durationSec: tailSec
                    }
                ]
            };

            chordSegments.push({
                seqId,
                index: sIdx,
                panoId: seg.panoId,
                titel: seg.titel,
                startTimeSec: accTimeSec,
                durationSec: segDurSec,
                kind: isPeak ? 'peak' : 'valley',
                rootMidi,
                soloVoice,
                chordVoices
            });

            const chosenX = isPeak ? minLocalIdx : maxLocalIdx;
            const chosenY = isPeak ? minLocal : maxLocal;
            notes.push({
                midi: rootMidi,
                beats: segDurSec / beatSec,
                vowel: isPeak ? 'i' : 'o',
                isFalsetto: isPeak,
                point: {
                    x: chosenX,
                    y: chosenY,
                    hoehe: isPeak ? relPeak : relValley,
                    kind: isPeak ? 'peak' : 'valley'
                }
            });

            accTimeSec += segDurSec;
        }

        const seqResult = {
            engine: 'chimera',
            version: 3,
            seqId,
            mode: 'vinyl_chords',
            isVinyl: true,
            isVinylChords: true,
            bpm,
            totalTime: accTimeSec,
            body: { female: voiceChar, child: 0 },
            jumpIntensity,
            chordSegments,
            notes
        };
        void prefetchVinylHq(seqResult, 0, 2, voiceChar);
        return seqResult;
    }

    /**
     * Spielt die Skyline-Kontur direkt über die Chimera WASM-Engine ab.
     */
    async function playSkylineJodel(daten, synthSettings = {}, options = {}, callbacks = {}) {
        await init();
        stop();

        const { sequence, bpm, body, jumpIntensity: seqJump } = buildSequenceFromSkyline(daten, synthSettings, options);
        const jumpInt = seqJump !== undefined ? seqJump : 0.7;
        let plan = null;
        let durationSec = 0;

        if (!usingSampleEngine && !usingFallbackEngine && mainExports && workletNode && workletReady) {
            plan = callWasm('planSong', {
                notes: sequence.map(s => ({ midi: s.midi, beats: s.beats, syl: s.syl })),
                options: {
                    body,
                    bpm,
                    t0: 0,
                    vibrato: 36 // Haltetöne erhalten ab >0.3s automatisch Vibrato
                }
            });

            applyPortamentoAndYodelDynamics(plan, sequence.map(s => s.rampIn));

            isPlayingState = true;
            const id = ++speakIdCounter;
            workletNode.port.postMessage({
                type: 'schedule',
                gestures: plan.gestures,
                segments: plan.segments,
                end: plan.end,
                id,
                replace: true,
                lead: 0.03
            });
            durationSec = plan.end;
        } else if (usingSampleEngine && sampleAtlasData) {
            isPlayingState = true;
            durationSec = playSampleJodelNotes(sequence, bpm, body, 0, {
                jumpIntensity: jumpInt
            });
            plan = { end: durationSec };
        } else {
            isPlayingState = true;
            durationSec = playFallbackFormantNotes(sequence, bpm, body, 0, {
                jumpIntensity: jumpInt
            });
            plan = { end: durationSec };
        }

        const beatSec = 60 / bpm;
        let tAcc = 0.03;
        sequence.forEach((step, idx) => {
            const timer = setTimeout(() => {
                if (!isPlayingState) return;
                currentSyllableLabel = `/${step.vowel}/ ${step.isFalsetto ? 'FALSETT' : 'BRUST'}`;
                if (typeof callbacks.onStep === 'function') {
                    callbacks.onStep({
                        stepIndex: idx,
                        totalSteps: sequence.length,
                        point: step.point,
                        midi: step.midi,
                        vowel: step.vowel,
                        isFalsetto: step.isFalsetto,
                        steepness: step.steepness,
                        rampInMs: Math.round(step.rampIn * 1000)
                    });
                }
            }, tAcc * 1000);
            activeUiTimers.push(timer);
            tAcc += step.beats * beatSec;
        });

        const totalMs = (plan.end + 0.25) * 1000;
        const endTimer = setTimeout(() => {
            isPlayingState = false;
            currentSyllableLabel = '';
            clearUiTimers();
            if (typeof callbacks.onComplete === 'function') {
                callbacks.onComplete(sequence.length);
            }
        }, totalMs);
        activeUiTimers.push(endTimer);

        return { sequence, plan, durationSec: plan.end };
    }

    /**
     * Einheitlicher Kontur-Adapter für:
     * 1. Detailmaske ({ bild_breite, kurve_y: number[] })
     * 2. Relief-Modus ({ is_relief: true, kurve_y_array: [{ y, rawY }] | JSON })
     * 3. Vinyl-Super-Array (number[] über alle Panoramen)
     */
    function normalizeContour(source) {
        if (!source) {
            throw new Error("Keine Konturdaten zum Normalisieren übergeben.");
        }

        // Fall A: Direktes Zahlen-Array (z.B. window.vinylArray)
        if (Array.isArray(source)) {
            if (source.length === 0) {
                throw new Error("Das übergebene Kontur-Array ist leer.");
            }
            // Sehr lange Vinyl-Arrays für musikalische Phrasierung sinnvoll komprimieren (~600-1000 Punkte)
            const maxLen = 900;
            let kurve;
            if (source.length > maxLen) {
                kurve = new Array(maxLen);
                for (let i = 0; i < maxLen; i++) {
                    const idx = Math.round(i * (source.length - 1) / (maxLen - 1));
                    kurve[i] = Number(source[idx]) || 0;
                }
            } else {
                kurve = source.map(v => Number(v) || 0);
            }
            return {
                bild_breite: kurve.length,
                bild_hoehe: 400,
                kurve_y: kurve,
                is_vinyl: true
            };
        }

        // Fall B: Relief-Scan Objekt (is_relief: true mit kurve_y_array)
        if (source.is_relief && source.kurve_y_array) {
            const rawList = (typeof source.kurve_y_array === 'string')
                ? JSON.parse(source.kurve_y_array)
                : source.kurve_y_array;
            const kurve = Array.isArray(rawList)
                ? rawList.map(pt => (typeof pt === 'object' && pt !== null) ? Number(pt.y) : Number(pt))
                : [];
            if (kurve.length === 0) {
                throw new Error("Relief-Profil enthält keine gültigen Höhendaten.");
            }
            return {
                bild_breite: kurve.length,
                bild_hoehe: 400,
                kurve_y: kurve
            };
        }

        // Fall C: Standard Panorama-Objekt ({ bild_breite, bild_hoehe, kurve_y })
        if (Array.isArray(source.kurve_y) && source.kurve_y.length > 0) {
            return {
                bild_breite: source.bild_breite || source.kurve_y.length,
                bild_hoehe: source.bild_hoehe || 1200,
                kurve_y: source.kurve_y
            };
        }

        throw new Error("Unbekanntes Konturdaten-Format.");
    }

    /**
     * Erzeugt einen speicherbaren Chimera-AI-Plan (Detailmaske, Relief oder Vinyl)
     * ohne bereits Audio abzuspielen. Lädt chimera.wasm bei Bedarf nach.
     */
    async function planFromContour(source, synthSettings = {}, options = {}) {
        const wasmOk = await ensureWasmCompiled();
        const daten = normalizeContour(source);

        // Falls Mutation (0.5..1.5) aus dem UI kommt, auf Jodel-Sprung-Intensität (0.25..0.95) mappen
        let jumpInt = options.jumpIntensity;
        if (jumpInt === undefined && synthSettings.jumpIntensity !== undefined) {
            jumpInt = Math.max(0.0, Math.min(1.0, Number(synthSettings.jumpIntensity)));
        }
        if (jumpInt === undefined && synthSettings.mutation !== undefined) {
            const m = Math.max(0.5, Math.min(1.5, Number(synthSettings.mutation) || 1.0));
            jumpInt = Math.max(0.25, Math.min(0.95, (m - 0.5) * 0.7 + 0.25));
        }
        const voiceChar = options.voiceCharacter !== undefined
            ? options.voiceCharacter
            : (synthSettings.voiceCharacter !== undefined ? synthSettings.voiceCharacter : currentVoiceMorph);

        const { sequence, bpm, mode, chordVoices, body } = buildSequenceFromSkyline(daten, synthSettings, {
            voiceCharacter: voiceChar,
            jumpIntensity: jumpInt !== undefined ? jumpInt : 0.7,
            isVinyl: Boolean(options.isVinyl || daten.is_vinyl),
            targetDurationSec: options.targetDurationSec
        });

        let totalTime = chordVoices && chordVoices.length > 0
            ? chordVoices.reduce((mx, v) => Math.max(mx, v.notes.reduce((s, n) => s + n.beats * (60 / bpm), 0)), 0)
            : sequence.reduce((sum, s) => sum + s.beats * (60 / bpm), 0);

        if (wasmOk && mainExports && (!chordVoices || chordVoices.length === 0)) {
            try {
                const plan = callWasm('planSong', {
                    notes: sequence.map(s => ({ midi: s.midi, beats: s.beats, syl: s.syl })),
                    options: {
                        body,
                        bpm,
                        t0: 0,
                        vibrato: 58
                    }
                });
                if (plan && Number.isFinite(plan.end)) {
                    totalTime = plan.end;
                }
            } catch (err) {
                console.warn('[Chimera] WASM planSong Fehler, nutze JS-Timing:', err);
            }
        }

        return {
            engine: 'chimera',
            version: 2,
            mode: mode || 'lr',
            jumpIntensity: jumpInt !== undefined ? jumpInt : 0.7,
            isVinyl: Boolean(options.isVinyl || daten.is_vinyl),
            bpm,
            body,
            totalTime,
            chordVoices,
            notes: sequence.map(s => ({
                midi: s.midi,
                beats: s.beats,
                syl: s.syl,
                rampIn: s.rampIn,
                point: s.point,
                vowel: s.vowel,
                isFalsetto: s.isFalsetto
            }))
        };
    }

    /**
     * Spielt einen mehrstimmigen Jodel-Chor im Akkord-Modus ab (samplegenau synchron ohne Engine-Latenzversatz).
     */
    async function playChordPlan(chimeraSeq, options = {}, callbacks = {}) {
        stop();

        const voicesSpec = chimeraSeq.chordVoices;
        const speedMultiplier = Math.max(0.25, Math.min(3.0, Number(options.speedMultiplier) || 1.0));
        const effectiveBpm = (chimeraSeq.bpm || 138) * speedMultiplier;
        const jumpInt = chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;
        const baseBody = options.body || chimeraSeq.body || { female: currentVoiceMorph, child: 0 };
        const ctx = getOrCreateAudioContext(null);
        audioCtx = ctx;
        if (ctx && ctx.state === 'suspended') {
            try { await ctx.resume(); } catch (_) {}
        }

        const atlas = await ensureSampleAtlasLoaded();
        if (atlas) {
            usingSampleEngine = true;
            usingFallbackEngine = false;
            currentSampleRate = atlas.sampleRate;
        }

        const gainPerVoice = Math.min(0.45, 0.78 / Math.sqrt(voicesSpec.length));

        activeChoirFaces = voicesSpec.map((v, idx) => ({
            voiceIndex: idx,
            telemetry: null,
            body: v.body || { female: currentVoiceMorph, child: 0 },
            sampleRate: currentSampleRate,
            syllableLabel: v.syllableLabel || `/${v.vowel || 'o'}/`,
            vowel: v.vowel || 'o',
            kind: v.kind || (v.isFalsetto ? 'peak' : 'valley'),
            f0Hz: v.f0Hz || 220,
            playing: true
        }));

        isPlayingState = true;
        currentSyllableLabel = `CHOR (${voicesSpec.length} STIMMEN)`;
        let maxEndSec = 0;

        const cacheKey = getSequenceCacheKey(chimeraSeq, baseBody.female, jumpInt);
        const hqEntry = cacheKey ? hqAudioCache.get(cacheKey) : null;
        if (hqEntry && hqEntry.audioBuffer) {
            usingCachedHqEngine = true;
            maxEndSec = playCachedHqBuffer(hqEntry, speedMultiplier, 0);
        } else {
            usingCachedHqEngine = false;
            // Ein gemeinsamer Startzeitpunkt für alle Stimmen => 0 ms Überlagerungs-/Echo-Versatz
            const chordStartAt = ctx.currentTime + 0.045;
            const playFn = atlas ? playSampleJodelNotes : playFallbackFormantNotes;

            for (let idx = 0; idx < voicesSpec.length; idx++) {
                const v = voicesSpec[idx];
                const voiceNotes = v.notes || [];
                const voiceBody = v.body || { female: currentVoiceMorph, child: 0 };
                const fDur = playFn(voiceNotes, effectiveBpm, voiceBody, 0, {
                    panValue: v.pan || 0,
                    gainScale: gainPerVoice,
                    jumpIntensity: jumpInt,
                    startAtTime: chordStartAt,
                    isChord: true,
                    voiceIdx: idx
                });
                maxEndSec = Math.max(maxEndSec, fDur);
            }
        }

        // Synchronisierte Silben-/Gesichts-Updates für den Chor
        if (voicesSpec[0] && Array.isArray(voicesSpec[0].notes)) {
            const beatSec = 60 / effectiveBpm;
            let tAcc = 0.045;
            voicesSpec[0].notes.forEach((n, stepIdx) => {
                const stTimer = setTimeout(() => {
                    if (!isPlayingState) return;
                    activeChoirFaces.forEach((f, vIdx) => {
                        const vn = voicesSpec[vIdx] && voicesSpec[vIdx].notes ? voicesSpec[vIdx].notes[stepIdx] : null;
                        if (vn) {
                            f.vowel = vn.vowel || f.vowel;
                            f.f0Hz = Math.round(440 * Math.pow(2, (vn.midi - 69) / 12) * 10) / 10;
                            f.syllableLabel = `/${f.vowel}/ ${vn.isFalsetto ? 'FALSETT' : 'BRUST'}`;
                        }
                    });
                }, tAcc * 1000);
                activeUiTimers.push(stTimer);
                tAcc += (n.beats || 0.5) * beatSec;
            });
        }

        const totalMs = (Math.max(1.0, maxEndSec) + 0.35) * 1000;
        const endTimer = setTimeout(() => {
            activeChoirFaces.forEach(f => { f.playing = false; });
            isPlayingState = false;
            currentSyllableLabel = '';
            clearUiTimers();
            stopChoirVoices();
            if (typeof callbacks.onComplete === 'function') {
                callbacks.onComplete(voicesSpec.length);
            }
        }, totalMs);
        activeUiTimers.push(endTimer);

        return { plan: { end: maxEndSec }, durationSec: maxEndSec };
    }

    /**
     * Spielt eine Vinyl-Jodel-Akkordfolge mit Lookahead-Scheduler (50 ms) und
     * automatischer Segment-Knoten-Bereinigung ab (speichersicher für 15+ Min.).
     */
    async function playVinylChordsPlan(chimeraSeq, options = {}, callbacks = {}) {
        stop();

        const segments = chimeraSeq.chordSegments;
        const speedMultiplier = Math.max(1 / 33, Math.min(3.5, Number(options.speedMultiplier) || 1.0));
        const startOffsetOrigSec = Math.max(0, Number(options.startOffsetSec) || 0);
        const startOffsetSec = startOffsetOrigSec / speedMultiplier;
        const effectiveBpm = (chimeraSeq.bpm || 120) * speedMultiplier;
        const jumpInt = chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;
        const seqFemale = (chimeraSeq.body && Number.isFinite(chimeraSeq.body.female)) ? chimeraSeq.body.female : currentVoiceMorph;
        const optBody = options.body || chimeraSeq.body || { female: currentVoiceMorph, child: 0 };
        const optFemale = Number.isFinite(optBody.female) ? optBody.female : seqFemale;
        const femaleDelta = optFemale - seqFemale;

        const ctx = getOrCreateAudioContext(null);
        audioCtx = ctx;
        if (ctx && ctx.state === 'suspended') {
            try { await ctx.resume(); } catch (_) {}
        }

        const atlas = await ensureSampleAtlasLoaded();
        if (atlas) {
            usingSampleEngine = true;
            usingFallbackEngine = false;
            currentSampleRate = atlas.sampleRate;
        } else {
            usingFallbackEngine = true;
            usingSampleEngine = false;
        }

        const playFn = atlas ? playSampleJodelNotes : playFallbackFormantNotes;
        const totalOrigSec = chimeraSeq.totalTime || segments.reduce((sum, s) => sum + (s.durationSec || 0), 0);
        const totalScaledSec = totalOrigSec / speedMultiplier;

        const isSolo = Boolean(options.solo);
        let firstIdx = segments.findIndex(seg => ((seg.startTimeSec + seg.durationSec) / speedMultiplier) > startOffsetSec);
        if (firstIdx < 0) firstIdx = Math.max(0, segments.length - 1);

        const firstSeg = segments[firstIdx];
        const firstKey = firstSeg ? getVinylSegCacheKey(firstSeg, optFemale, jumpInt, isSolo) : '';
        if (firstKey && !vinylHqCache.has(firstKey) && vinylHqInFlight.has(firstKey)) {
            await Promise.race([
                vinylHqInFlight.get(firstKey).catch(() => null),
                new Promise(resolve => setTimeout(resolve, 1200))
            ]);
        }

        const startCtxTime = ctx.currentTime + 0.045;
        const totalEndCtxTime = startCtxTime + Math.max(0.2, totalScaledSec - startOffsetSec) + 0.18;
        let nextIdx = firstIdx;

        isPlayingState = true;
        isPlayingVinylChords = true;
        usingCachedHqEngine = false;

        function activateSegmentTelemetry(seg) {
            if (!isPlayingState) return;
            const isPeak = seg.kind === 'peak';
            const voices = getVinylSegmentVoices(seg, isSolo);
            activeChoirFaces = voices.map((v, idx) => ({
                voiceIndex: idx,
                telemetry: null,
                body: {
                    female: Math.max(0.05, Math.min(0.95, ((v.body && v.body.female) || 0.4) + femaleDelta)),
                    child: 0
                },
                sampleRate: currentSampleRate,
                syllableLabel: v.syllableLabel || `/${v.vowel || 'o'}/`,
                vowel: v.vowel || 'o',
                kind: v.kind || (v.isFalsetto ? 'peak' : 'valley'),
                f0Hz: v.f0Hz || 220,
                playing: true
            }));
            currentSyllableLabel = `${seg.titel || 'Vinyl'} · ${isSolo ? 'SOLO ' : ''}${isPeak ? 'FALSETT' : 'BRUST'}`;
            const leadVoice = voices[voices.length - 1] || voices[0];
            currentStepMeta = {
                vowel: (leadVoice && leadVoice.vowel) || (isPeak ? 'i' : 'o'),
                kind: isPeak ? 'peak' : 'valley',
                f0Hz: (leadVoice && leadVoice.f0Hz) || 220,
                playing: true
            };
            if (voices[0] && Array.isArray(voices[0].notes) && voices[0].notes.length > 1) {
                const beatSec = 60 / effectiveBpm;
                let tAcc = 0;
                voices[0].notes.forEach((n, stepIdx) => {
                    if (stepIdx > 0) {
                        const stTimer = setTimeout(() => {
                            if (!isPlayingState) return;
                            activeChoirFaces.forEach((f, vIdx) => {
                                const vn = voices[vIdx] && voices[vIdx].notes ? voices[vIdx].notes[stepIdx] : null;
                                if (vn) {
                                    f.vowel = vn.vowel || f.vowel;
                                    f.f0Hz = Math.round(440 * Math.pow(2, (vn.midi - 69) / 12) * 10) / 10;
                                    f.syllableLabel = `/${f.vowel}/ ${vn.isFalsetto ? 'FALSETT' : 'BRUST'}`;
                                }
                            });
                            const leadNote = (voices[voices.length - 1] && voices[voices.length - 1].notes && voices[voices.length - 1].notes[stepIdx]) || n;
                            if (leadNote) {
                                currentStepMeta = {
                                    vowel: leadNote.vowel || currentStepMeta.vowel,
                                    kind: leadNote.isFalsetto ? 'peak' : 'valley',
                                    f0Hz: Math.round(440 * Math.pow(2, (leadNote.midi - 69) / 12) * 10) / 10,
                                    playing: true
                                };
                            }
                        }, tAcc * 1000);
                        activeUiTimers.push(stTimer);
                    }
                    tAcc += (n.beats || 0.5) * beatSec;
                });
            }
            if (typeof callbacks.onStep === 'function') {
                try { callbacks.onStep(seg.index, seg); } catch (_) {}
            }
        }

        function scheduleSegment(seg, segCtxStart, segOffsetSec) {
            const voices = getVinylSegmentVoices(seg, isSolo);
            if (!voices.length) return;
            const gainPerVoice = isSolo ? 0.82 : Math.min(0.45, 0.78 / Math.sqrt(voices.length));
            const nodesBefore = activeFallbackNodes.length;
            const segRemDurSec = Math.max(0.1, (seg.durationSec / speedMultiplier) - segOffsetSec);

            evictVinylHqCache(seg.index);
            void prefetchVinylHq(chimeraSeq, seg.index + 1, 2, optFemale, isSolo);

            const hqKey = getVinylSegCacheKey(seg, optFemale, jumpInt, isSolo);
            const hqEntry = hqKey ? vinylHqCache.get(hqKey) : null;

            if (hqEntry && hqEntry.audioBuffer) {
                usingCachedHqEngine = true;
                const dest = (usesSharedAudioCtx && root.masterCompressor) ? root.masterCompressor : ctx.destination;
                const src = ctx.createBufferSource();
                src.buffer = hqEntry.audioBuffer;
                src.playbackRate.setValueAtTime(speedMultiplier, segCtxStart);

                const env = ctx.createGain();
                const fadeOutStart = Math.max(segCtxStart + 0.03, segCtxStart + segRemDurSec - 0.04);
                env.gain.setValueAtTime(0.0001, segCtxStart);
                env.gain.linearRampToValueAtTime(0.95, segCtxStart + 0.025);
                env.gain.setValueAtTime(0.95, fadeOutStart);
                env.gain.exponentialRampToValueAtTime(0.0001, fadeOutStart + 0.08);

                src.connect(env);
                env.connect(dest);

                const bufOffset = Math.max(0, Math.min(Math.max(0, hqEntry.audioBuffer.duration - 0.05), segOffsetSec * speedMultiplier));
                src.start(segCtxStart, bufOffset);
                src.stop(fadeOutStart + 0.1);
                activeFallbackNodes.push(src, env);
            } else {
                usingCachedHqEngine = false;
                for (let vIdx = 0; vIdx < voices.length; vIdx++) {
                    const v = voices[vIdx];
                    const voiceBody = {
                        female: Math.max(0.05, Math.min(0.95, ((v.body && v.body.female) || currentVoiceMorph) + femaleDelta)),
                        child: 0
                    };
                    playFn(v.notes || [], effectiveBpm, voiceBody, segOffsetSec, {
                        panValue: isSolo ? 0 : (v.pan || 0),
                        gainScale: gainPerVoice,
                        jumpIntensity: jumpInt,
                        startAtTime: segCtxStart,
                        isChord: !isSolo,
                        voiceIdx: vIdx
                    });
                }
            }

            const segNodes = activeFallbackNodes.slice(nodesBefore);
            const delayUntilStartMs = Math.max(0, (segCtxStart - ctx.currentTime) * 1000);

            if (delayUntilStartMs <= 45) {
                activateSegmentTelemetry(seg);
            } else {
                const telTimer = setTimeout(() => activateSegmentTelemetry(seg), delayUntilStartMs);
                activeUiTimers.push(telTimer);
            }

            if (segNodes.length > 0) {
                const cleanupMs = Math.max(300, delayUntilStartMs + (segRemDurSec + 0.8) * 1000);
                const cleanupTimer = setTimeout(() => {
                    const segSet = new Set(segNodes);
                    segNodes.forEach(n => {
                        try { if (typeof n.disconnect === 'function') n.disconnect(); } catch (_) {}
                    });
                    activeFallbackNodes = activeFallbackNodes.filter(n => !segSet.has(n));
                    if (activeSampleTiltFilters.length > 24) {
                        activeSampleTiltFilters = activeSampleTiltFilters.slice(-24);
                    }
                }, cleanupMs);
                activeUiTimers.push(cleanupTimer);
            }
        }

        function tickScheduler() {
            if (!isPlayingState) return;
            const lookaheadCtxTime = ctx.currentTime + 0.25;
            while (nextIdx < segments.length) {
                const seg = segments[nextIdx];
                const segScaledStart = seg.startTimeSec / speedMultiplier;
                const segCtxStart = startCtxTime + Math.max(0, segScaledStart - startOffsetSec);
                if (segCtxStart > lookaheadCtxTime) break;

                const segOffsetSec = (nextIdx === firstIdx) ? Math.max(0, startOffsetSec - segScaledStart) : 0;
                scheduleSegment(seg, segCtxStart, segOffsetSec);
                nextIdx++;
            }

            if (nextIdx >= segments.length && ctx.currentTime >= totalEndCtxTime) {
                stop();
                if (typeof callbacks.onComplete === 'function') {
                    try { callbacks.onComplete(segments.length); } catch (_) {}
                }
            }
        }

        tickScheduler();
        if (isPlayingState) {
            vinylChoirTimer = setInterval(tickScheduler, 50);
        }

        return { plan: { end: totalScaledSec }, durationSec: totalScaledSec };
    }

    /**
     * Spielt ein erzeugtes oder aus Supabase geladenes Chimera-AI-Preset ab.
     * Unterstützt Vinyl-Chords, Chor ('chord'), L->R, R->L, Tempo-Scaling & Start-Offset.
     */
    async function playPlan(chimeraSeq, options = {}, callbacks = {}) {
        if (!chimeraSeq || chimeraSeq.engine !== 'chimera' || !Array.isArray(chimeraSeq.notes) || chimeraSeq.notes.length === 0) {
            throw new Error("Ungültige oder veraltete AI-Sequenz (kein Chimera-Format).");
        }

        if (chimeraSeq.isVinylChords && Array.isArray(chimeraSeq.chordSegments) && chimeraSeq.chordSegments.length > 0) {
            return await playVinylChordsPlan(chimeraSeq, options, callbacks);
        }

        if (!options.solo && chimeraSeq.mode === 'chord' && Array.isArray(chimeraSeq.chordVoices) && chimeraSeq.chordVoices.length > 1) {
            return await playChordPlan(chimeraSeq, options, callbacks);
        }

        await init();
        stop();

        if (audioCtx && audioCtx.state === 'suspended') {
            try { await audioCtx.resume(); } catch (_) {}
        }

        const speedMultiplier = Math.max(0.05, Math.min(3.5, Number(options.speedMultiplier) || 1.0));
        const baseBpm = chimeraSeq.bpm || 120;
        const effectiveBpm = baseBpm * speedMultiplier;
        const body = options.body || chimeraSeq.body || { female: currentVoiceMorph, child: 0 };
        const startOffsetOriginalSec = Math.max(0, Number(options.startOffsetSec) || 0);
        const jumpInt = chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;

        setVoiceCharacter(body.female);

        // Falls wir ab einem Fortschritt (z.B. RPM-Wechsel auf Vinyl) fortsetzen, übrige Noten zuschneiden
        const baseBeatSec = 60 / baseBpm;
        let origCursor = 0;
        const activeNotes = [];
        for (const n of chimeraSeq.notes) {
            const nDurOrig = n.beats * baseBeatSec;
            const nEndOrig = origCursor + nDurOrig;
            if (nEndOrig > startOffsetOriginalSec + 0.02) {
                const remainFrac = origCursor < startOffsetOriginalSec
                    ? Math.max(0.1, (nEndOrig - startOffsetOriginalSec) / nDurOrig)
                    : 1.0;
                activeNotes.push({
                    ...n,
                    beats: n.beats * remainFrac
                });
            }
            origCursor = nEndOrig;
        }

        if (activeNotes.length === 0) {
            if (typeof callbacks.onComplete === 'function') callbacks.onComplete(0);
            return { plan: { end: 0 }, durationSec: 0 };
        }

        let plan = null;
        let durationSec = 0;
        let played = false;

        const cacheKey = getSequenceCacheKey(chimeraSeq, body.female, jumpInt);
        const hqEntry = cacheKey ? hqAudioCache.get(cacheKey) : null;
        if (hqEntry && hqEntry.audioBuffer) {
            isPlayingState = true;
            usingCachedHqEngine = true;
            durationSec = playCachedHqBuffer(hqEntry, speedMultiplier, startOffsetOriginalSec);
            plan = { end: durationSec };
            played = true;
        }

        if (!played && !usingSampleEngine && !usingFallbackEngine && mainExports && workletNode && workletReady) {
            try {
                plan = callWasm('planSong', {
                    notes: activeNotes.map(n => ({ midi: n.midi, beats: n.beats, syl: n.syl })),
                    options: {
                        body,
                        bpm: effectiveBpm,
                        t0: 0,
                        vibrato: 58
                    }
                });

                applyPortamentoAndYodelDynamics(plan, activeNotes.map(n => n.rampIn ?? 0.04));

                isPlayingState = true;
                peakRmsSincePlay = 0;
                const startTeleCount = telemetryCount;
                const id = ++speakIdCounter;
                workletNode.port.postMessage({
                    type: 'schedule',
                    gestures: plan.gestures,
                    segments: plan.segments,
                    end: plan.end,
                    id,
                    replace: true,
                    lead: 0.03
                });
                scheduleVibratoYodelTimers(workletNode.port, activeNotes, effectiveBpm, jumpInt);
                durationSec = plan.end;
                played = true;

                // Silent-Worklet-Schutz (falls Worklet keinen Pegel liefert -> Vokal-Atlas aktivieren)
                const silentGuardTimer = setTimeout(() => {
                    if (!isPlayingState || usingSampleEngine || usingFallbackEngine || usingCachedHqEngine) return;
                    const hasAudio = telemetryCount > startTeleCount && (
                        peakRmsSincePlay >= 0.0001 || (lastTelemetry && (lastTelemetry.outRms || 0) >= 0.0001)
                    );
                    if (hasAudio) return;
                    console.warn('[Chimera] AudioWorklet ohne hörbaren Pegel -> wechsle auf Vokal-Sample-Atlas.');
                    if (sampleAtlasData) {
                        usingSampleEngine = true;
                        playSampleJodelNotes(activeNotes, effectiveBpm, body, 0, { jumpIntensity: jumpInt });
                    } else {
                        usingFallbackEngine = true;
                        playFallbackFormantNotes(activeNotes, effectiveBpm, body, 0, { jumpIntensity: jumpInt });
                    }
                }, 450);
                activeUiTimers.push(silentGuardTimer);
            } catch (err) {
                console.warn('[Chimera] Worklet schedule fehlgeschlagen, wechsle auf Vokal-Atlas:', err);
                try { if (workletNode && workletNode.port) workletNode.port.postMessage({ type: 'stopSpeech' }); } catch (_) {}
                lastErrorMessage = err && err.message ? err.message : String(err);
                if (sampleAtlasData) {
                    usingSampleEngine = true;
                } else {
                    usingFallbackEngine = true;
                }
            }
        }

        if (!played) {
            isPlayingState = true;
            usingCachedHqEngine = false;
            const atlasReady = sampleAtlasData || await ensureSampleAtlasLoaded();
            if (atlasReady) {
                usingSampleEngine = true;
                usingFallbackEngine = false;
                durationSec = playSampleJodelNotes(activeNotes, effectiveBpm, body, 0, {
                    jumpIntensity: jumpInt
                });
            } else {
                usingFallbackEngine = true;
                durationSec = playFallbackFormantNotes(activeNotes, effectiveBpm, body, 0, {
                    jumpIntensity: jumpInt
                });
            }
            plan = { end: durationSec };
        }

        const beatSec = 60 / effectiveBpm;
        let tAcc = 0.03;
        activeNotes.forEach((step, idx) => {
            const timer = setTimeout(() => {
                if (!isPlayingState) return;
                const vKey = step.vowel || (step.syl && step.syl.nucleus && step.syl.nucleus.ipa) || 'o';
                currentSyllableLabel = `/${vKey}/ ${step.isFalsetto ? 'FALSETT' : 'BRUST'}`;
                currentStepMeta = {
                    vowel: vKey,
                    kind: step.isFalsetto ? 'peak' : 'valley',
                    f0Hz: Math.round(440 * Math.pow(2, (step.midi - 69) / 12) * 10) / 10,
                    playing: true
                };
                if (typeof callbacks.onStep === 'function') {
                    callbacks.onStep({
                        stepIndex: idx,
                        totalSteps: activeNotes.length,
                        point: step.point,
                        midi: step.midi,
                        vowel: step.vowel,
                        isFalsetto: step.isFalsetto
                    });
                }
            }, tAcc * 1000);
            activeUiTimers.push(timer);
            tAcc += step.beats * beatSec;
        });

        const totalMs = (durationSec + 0.25) * 1000;
        const endTimer = setTimeout(() => {
            isPlayingState = false;
            usingCachedHqEngine = false;
            currentSyllableLabel = '';
            currentStepMeta = { vowel: 'o', kind: 'valley', f0Hz: 0, playing: false };
            clearUiTimers();
            if (typeof callbacks.onComplete === 'function') {
                callbacks.onComplete(activeNotes.length);
            }
        }, totalMs);
        activeUiTimers.push(endTimer);

        return { plan: plan || { end: durationSec }, durationSec };
    }

    function onTelemetry(listener) {
        telemetryListeners.add(listener);
        return () => telemetryListeners.delete(listener);
    }

    function getStatus() {
        return {
            ready: Boolean((audioCtx && workletNode && workletReady) || (usingSampleEngine && sampleAtlasData) || usingFallbackEngine),
            playing: isPlayingState,
            sampleRate: currentSampleRate,
            voiceCharacter: currentVoiceMorph,
            wasmSpeedRatio,
            engineMode: usingFallbackEngine
                ? 'web-audio-fallback'
                : (usingSampleEngine && !usingCachedHqEngine ? 'chimera-samples' : 'chimera-wasm'),
            engineDriver: usingCachedHqEngine
                ? 'hq-cache'
                : (usingFallbackEngine ? 'fallback' : (usingSampleEngine ? 'sample-atlas' : 'worklet')),
            lastError: lastErrorMessage,
            lastTelemetry
        };
    }

    const synthTractGeomCache = new Map();
    let cachedWasmCatalog = null;

    function getTractGeometryCached(femaleMorph, vowel, sampleRate) {
        if (!mainExports) return null;
        const sr = sampleRate || currentSampleRate || 48000;
        const fQuant = Math.max(0, Math.min(20, Math.round((Number.isFinite(femaleMorph) ? femaleMorph : 0.25) * 20)));
        const vKey = (vowel === 'i' || vowel === 'e' || vowel === 'u' || vowel === 'o' || vowel === 'a') ? vowel : 'o';
        const cacheKey = `${fQuant}_${vKey}_${sr}`;
        if (synthTractGeomCache.has(cacheKey)) {
            return synthTractGeomCache.get(cacheKey);
        }
        try {
            if (!cachedWasmCatalog) {
                cachedWasmCatalog = callWasm('catalog');
            }
            const female = fQuant / 20;
            const mod = callWasm('model', { body: { female, child: 0 }, sampleRate: sr });
            let applied = null;
            try {
                const baseArtic = (cachedWasmCatalog && cachedWasmCatalog.neutral) ? { ...cachedWasmCatalog.neutral } : {};
                const vTarget = cachedWasmCatalog && cachedWasmCatalog.vowelTargets && cachedWasmCatalog.vowelTargets.male && cachedWasmCatalog.vowelTargets.male[vKey];
                const artic = (vTarget && vTarget.artic) ? { ...baseArtic, ...vTarget.artic } : baseArtic;
                applied = callWasm('apply', { model: mod.model, artic });
            } finally {
                try { callWasm('dropModel', { model: mod.model }); } catch (_) {}
            }
            if (!mod || !applied) return null;
            const nPh = mod.nPh || (Array.isArray(applied.phAreas) ? applied.phAreas.length : 18);
            const nOr = mod.nOr || (Array.isArray(applied.orAreas) ? applied.orAreas.length : 16);
            const geom = {
                nPh,
                nOr,
                phLen: applied.phLen || 8.5,
                orLen: applied.orLen || 8.5,
                phAreas: new Float32Array(applied.phAreas || new Array(nPh).fill(2.2)),
                orAreas: new Float32Array(applied.orAreas || new Array(nOr).fill(2.4))
            };
            synthTractGeomCache.set(cacheKey, geom);
            return geom;
        } catch (_) {
            return null;
        }
    }

    /**
     * Erzeugt physikalisch skalierte Druck-/Strömungs-Telemetrie für die Chimera-Anatomie,
     * wenn kein Echtzeit-AudioWorklet aktiv ist (z.B. HQ-WASM Buffer, Sample-Atlas oder Chor).
     */
    function getSynthTelemetryForVoice(femaleMorph = 0.25, vowel = 'o', f0Hz = 0, playing = false, timeSec = 0) {
        const geom = getTractGeometryCached(femaleMorph, vowel, currentSampleRate);
        if (!geom) return null;
        const total = geom.nPh + geom.nOr;
        const pressureRms = new Float32Array(total);
        const flow = new Float32Array(total);
        const phase = (timeSec || 0) * (playing ? 7.5 : 1.8);
        const pitchFactor = f0Hz > 40 ? Math.min(2.2, Math.max(0.6, f0Hz / 220)) : 1.0;

        for (let i = 0; i < total; i++) {
            const u = i / Math.max(1, total - 1);
            if (playing) {
                const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * (2.2 * pitchFactor) - phase);
                pressureRms[i] = 280 + wave * 1250;
                flow[i] = 160 + 180 * (0.5 + 0.5 * Math.cos(u * Math.PI * 1.5 - phase * 1.3));
            } else {
                const idleBreath = 0.5 + 0.5 * Math.sin(phase + u * 2.5);
                pressureRms[i] = 55 + idleBreath * 55;
                flow[i] = 45 + idleBreath * 35;
            }
        }

        return {
            t: {
                phAreas: geom.phAreas,
                orAreas: geom.orAreas,
                phLen: geom.phLen,
                orLen: geom.orLen,
                pressureRms,
                flow,
                f0: playing ? (f0Hz > 30 ? f0Hz : 220) : 0,
                voicing: playing ? 0.94 : 0,
                gate: playing ? 1 : 0,
                outRms: playing ? 0.16 : 0
            },
            nPh: geom.nPh,
            nOr: geom.nOr
        };
    }

    root.ChimeraJodelBridge = {
        init,
        unlockAudio,
        stop,
        dispose,
        setVoiceCharacter,
        playTestJodel,
        playSkylineJodel,
        buildSequenceFromSkyline,
        normalizeContour,
        planFromContour,
        planVinylChords,
        playPlan,
        renderHqToCache,
        hasCachedHq,
        cancelHqRender,
        prefetchVinylHq,
        onTelemetry,
        getStatus,
        getChoirFaces: () => (activeChoirFaces.length > 0 ? activeChoirFaces : null),
        getSampleRate: () => currentSampleRate,
        getRawTelemetry: () => lastRawTelemetry,
        getSynthTelemetryForVoice,
        getCurrentBody: () => ({ female: currentVoiceMorph, child: 0 }),
        getCurrentSyllableLabel: () => currentSyllableLabel,
        getCurrentStepMeta: () => currentStepMeta,
        getWasmBuffer: () => wasmBytesCache,
        getWasmUrl: () => WASM_URL,
        checkEnvironment
    };

})(typeof window !== 'undefined' ? window : this);
