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

    const FULL_RATE = 48000;
    const LIGHT_RATE = 32000;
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
    let usingScriptProcessorEngine = false;
    let usingWorkerBufferEngine = false;
    let workletProbeDone = false;
    let workletProbePassed = false;
    let wasmFailed = false;
    let lastErrorMessage = null;
    let currentSampleRate = FULL_RATE;
    let triedLighterRate = false;
    let builtAtMs = 0;
    let loadAtMs = 0;
    let slowLoad = 0;
    let rebuilding = false;
    let peakRmsSincePlay = 0;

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
     * Erzeugt einen Web-Worker + native AudioBufferSourceNode-Streamer-Engine für Chimera-WASM.
     * Läuft komplett ausserhalb des UI-Main-Threads (kein AudioWorklet, kein ScriptProcessor-Knacksen,
     * hardwaregenaue Wiedergabezeit auch bei ausgelastetem Edge-Notebook).
     */
    function createWorkerBufferChimeraNode(ctx, mod) {
        if (!ctx || !mod || typeof Worker !== 'function' || typeof Blob !== 'function' ||
            typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' ||
            typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
            return null;
        }

        const WORKER_RATE = 24000;
        const CHUNK_SAMPLES = 4096; // ~0.171s @ 24kHz für schnelles Chunk-Feedback

        const workerLines = [
            '"use strict";',
            'var CONTROL_KEYS = ["jaw","tbX","tbY","ttX","ttY","ttCurl","root","lipAp","lipProt","lipWidth","labiodental","velum","larynx","epilarynx","ventricular","lateral","dorsum","abduction","closure","breath","f0","vibrato"];',
            'var KEY_INDEX = {}; for (var ki = 0; ki < CONTROL_KEYS.length; ki++) KEY_INDEX[CONTROL_KEYS[ki]] = ki;',
            'var ARTIC_KEYS = CONTROL_KEYS.slice(0, 17);',
            'var SOURCE_KEYS = ["f0","glide","pressure","breathiness","tension","fry","roughness","vibratoDepth","vibratoRate","drift","voiced","brightness"];',
            'var GESTURE_RECORD = 272, LABEL_CAP = 24, STEP_RECORD = 48, MAX_BEAT_STEPS = 256, MAX_GESTURES = 4000, TELE_HEADER = 16, TELE_LABELS = 100, CHUNK_SAMPLES = 4096;',
            'var enc = new TextEncoder(), dec = new TextDecoder();',
            'var x = null, h = 0, sr = 24000, failed = false, telemetryOn = true, load = 0;',
            'var activeJobId = 0, fallbackJobId = 0, jobState = null, stepTimer = null;',
            'function clipUtf8(str) {',
            '  var b = enc.encode(String(str));',
            '  if (b.length > LABEL_CAP) {',
            '    var n = LABEL_CAP;',
            '    while (n > 0 && (b[n] & 192) === 128) n--;',
            '    b = b.slice(0, n);',
            '  }',
            '  return b;',
            '}',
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
            '      var keys = Object.keys(g.targets);',
            '      for (var t = 0; t < keys.length; t++) {',
            '        var key = keys[t], val = g.targets[key], idx = KEY_INDEX[key];',
            '        if (idx !== undefined && val !== undefined) dv.setFloat64(o + 64 + idx * 8, val, true);',
            '      }',
            '    }',
            '    if (g.label === undefined) { bytes[o + 240] = 255; }',
            '    else { var b = clipUtf8(g.label); bytes[o + 240] = b.length; bytes.set(b, o + 241); }',
            '  }',
            '  return n;',
            '}',
            'function writeSteps(buf, at, steps) {',
            '  var n = Math.min(steps.length, MAX_BEAT_STEPS);',
            '  var dv = new DataView(buf, at, n * STEP_RECORD);',
            '  var bytes = new Uint8Array(buf, at, n * STEP_RECORD);',
            '  for (var i = 0; i < n; i++) {',
            '    var s = steps[i], o = i * STEP_RECORD;',
            '    if (!s) { bytes[o] = 255; continue; }',
            '    var b = clipUtf8(s.id); bytes[o] = b.length; bytes.set(b, o + 1);',
            '    dv.setFloat64(o + 32, s.note == null ? NaN : s.note, true);',
            '    dv.setFloat64(o + 40, s.accent == null ? NaN : s.accent, true);',
            '  }',
            '  return n;',
            '}',
            'function valuesArr() { return new Float64Array(x.memory.buffer, x.engine_values(h), 32).fill(NaN); }',
            'function applySource(values) {',
            '  var v = valuesArr(), ks = Object.keys(values || {});',
            '  for (var i = 0; i < ks.length; i++) {',
            '    var k = ks[i], idx = SOURCE_KEYS.indexOf(k), val = values[k];',
            '    if (idx >= 0) v[idx] = typeof val === "boolean" ? (val ? 1 : 0) : val;',
            '  }',
            '  x.engine_set_source(h);',
            '}',
            'function readBody() { return { female: x.engine_body_female(h), child: x.engine_body_child(h) }; }',
            'function readHumanTelemetry() {',
            '  var mem = x.memory.buffer, p = x.engine_telemetry(h);',
            '  var head = new Float64Array(mem, p, TELE_HEADER);',
            '  var len = TELE_HEADER + head[11] + 3 * (head[12] + head[13]) + 2 * head[14];',
            '  var block = new Float64Array(mem, p, len);',
            '  var labels = new Uint8Array(mem, x.engine_tele_labels(h), TELE_LABELS);',
            '  var phLen = block[0], orLen = block[1], velumPort = block[2], f0 = block[3], voicing = block[4], pLung = block[5], outRms = block[6];',
            '  var noiseLevel = block[7], noiseNode = block[8], gate = block[9], clock = block[10];',
            '  var nArtic = block[11], nPh = block[12], nOr = block[13], nScope = block[14], nActive = block[15];',
            '  var o = TELE_HEADER;',
            '  var take = function(cnt) { var s = Float32Array.from(block.subarray(o, o + cnt)); o += cnt; return s; };',
            '  var artic = take(nArtic), phAreas = take(nPh), orAreas = take(nOr), pressureRms = take(nPh + nOr), flow = take(nPh + nOr), glottalArea = take(nScope), glottalFlow = take(nScope);',
            '  var active = [];',
            '  for (var i = 0; i < nActive; i++) {',
            '    var lLen = labels[i * 25];',
            '    active.push(dec.decode(labels.subarray(i * 25 + 1, i * 25 + 1 + lLen)));',
            '  }',
            '  return {',
            '    type: "telemetry",',
            '    t: { artic: artic, phAreas: phAreas, orAreas: orAreas, phLen: phLen, orLen: orLen, pressureRms: pressureRms, flow: flow, velumPort: velumPort, glottalArea: glottalArea, glottalFlow: glottalFlow, f0: f0, voicing: voicing, pLung: pLung, outRms: outRms, noiseLevel: noiseLevel, noiseNode: noiseNode, gate: gate, clock: clock, active: active },',
            '    load: load, body: readBody(), nPh: nPh, nOr: nOr, beatStep: x.engine_beat_step(h)',
            '  };',
            '}',
            'function postReady() {',
            '  self.postMessage({ type: "ready", sampleRate: sr, body: readBody(), nPh: x.engine_n_ph(h), nOr: x.engine_n_or(h), creature: "human" });',
            '}',
            'function pumpChunk() {',
            '  stepTimer = null;',
            '  if (failed || !jobState || jobState.jobId !== activeJobId) return;',
            '  if (jobState.rendered >= jobState.totalSamples) { activeJobId = 0; jobState = null; return; }',
            '  if (jobState.allowance <= 0) return;',
            '  jobState.allowance--;',
            '  var tStart = performance.now();',
            '  var remaining = jobState.totalSamples - jobState.rendered;',
            '  var nSamples = Math.min(CHUNK_SAMPLES, remaining);',
            '  var pcm = new Float32Array(nSamples);',
            '  var telemetrySnapshots = [];',
            '  var CHUNK = 128;',
            '  try {',
            '    for (var off = 0; off < nSamples; off += CHUNK) {',
            '      var curSec = (jobState.rendered + off) / sr;',
            '      while (jobState.cueIdx < jobState.cues.length && jobState.cues[jobState.cueIdx].atSec <= curSec) {',
            '        applySource(jobState.cues[jobState.cueIdx].values);',
            '        jobState.cueIdx++;',
            '      }',
            '      var len = Math.min(CHUNK, nSamples - off);',
            '      var p = x.engine_render(h, len);',
            '      var raw = new Float32Array(x.memory.buffer, p, len);',
            '      for (var i = 0; i < len; i++) {',
            '        var s = raw[i];',
            '        pcm[off + i] = (Number.isFinite(s) && s >= -4 && s <= 4) ? s : 0;',
            '      }',
            '      if (telemetryOn && off === 0) {',
            '        telemetrySnapshots.push({ tSec: off / sr, msg: readHumanTelemetry() });',
            '      }',
            '    }',
            '  } catch (err) {',
            '    failed = true;',
            '    self.postMessage({ type: "error", message: "engine stopped: " + String(err) });',
            '    return;',
            '  }',
            '  var dt = performance.now() - tStart;',
            '  var budget = (nSamples / sr) * 1000;',
            '  load += 0.1 * (dt / budget - load);',
            '  var t0Sec = jobState.rendered / sr;',
            '  jobState.rendered += nSamples;',
            '  var isLast = jobState.rendered >= jobState.totalSamples;',
            '  var idx = jobState.chunkIdx++;',
            '  self.postMessage({ type: "chunk", jobId: jobState.jobId, chunkIndex: idx, t0Sec: t0Sec, totalSamples: jobState.totalSamples, pcm: pcm, telemetrySnapshots: telemetrySnapshots, renderMs: dt, isLast: isLast }, [pcm.buffer]);',
            '  if (!isLast && jobState.allowance > 0) { stepTimer = setTimeout(pumpChunk, 0); }',
            '}',
            'self.onmessage = function(ev) {',
            '  var m = ev.data; if (!m || failed) return;',
            '  try {',
            '    if (m.type === "init") {',
            '      sr = m.sampleRate || 24000;',
            '      x = new WebAssembly.Instance(m.module, {}).exports;',
            '      try { h = x.engine_new(sr); } catch (_) { sr = 32000; h = x.engine_new(sr); }',
            '      postReady();',
            '      return;',
            '    }',
            '    if (!x) return;',
            '    switch (m.type) {',
            '      case "body": x.engine_set_body(h, m.body.female, m.body.child); postReady(); break;',
            '      case "artic": {',
            '        var va = valuesArr(), aks = Object.keys(m.values || {});',
            '        for (var ai = 0; ai < aks.length; ai++) { var ak = aks[ai], aIdx = ARTIC_KEYS.indexOf(ak); if (aIdx >= 0 && typeof m.values[ak] === "number") va[aIdx] = m.values[ak]; }',
            '        x.engine_set_artic(h, m.tipFree === undefined ? 2 : (m.tipFree ? 1 : 0)); break;',
            '      }',
            '      case "source": applySource(m.values); break;',
            '      case "gate": x.engine_set_gate(h, m.level); break;',
            '      case "telemetry": telemetryOn = Boolean(m.enabled); break;',
            '      case "stopSpeech": activeJobId = 0; jobState = null; if (stepTimer) { clearTimeout(stepTimer); stepTimer = null; } x.engine_stop_speech(h); break;',
            '      case "release": x.engine_release(h, m.tag); break;',
            '      case "beat": {',
            '        var bn = m.steps ? writeSteps(x.memory.buffer, x.engine_records(h), m.steps) : 0;',
            '        x.engine_set_beat(h, m.steps ? 1 : 0, bn, m.bpm == null ? NaN : m.bpm, m.swing == null ? NaN : m.swing, m.playing === undefined ? 2 : (m.playing ? 1 : 0)); break;',
            '      }',
            '      case "beatHit": writeSteps(x.memory.buffer, x.engine_records(h), [{ id: m.id, note: m.note, accent: m.accent }]); x.engine_beat_hit(h); break;',
            '      case "ackChunk": if (jobState && jobState.jobId === m.jobId) { jobState.allowance++; if (!stepTimer) stepTimer = setTimeout(pumpChunk, 0); } break;',
            '      case "setAllowance": if (jobState && jobState.jobId === m.jobId) { jobState.allowance = Math.max(jobState.allowance, Number(m.allowance) || 12); if (!stepTimer) stepTimer = setTimeout(pumpChunk, 0); } break;',
            '      case "schedule": {',
            '        if (stepTimer) { clearTimeout(stepTimer); stepTimer = null; }',
            '        var gn = writeGestures(x.memory.buffer, x.engine_records(h), m.gestures || []);',
            '        var off = x.engine_schedule(h, gn, m.lead == null ? 0.03 : m.lead, m.replace ? 1 : 0);',
            '        var jid = m.id || (++fallbackJobId);',
            '        activeJobId = jid;',
            '        var totalSec = Math.max(0.5, (Number(m.end) || 2.0) + 0.35);',
            '        var cues = Array.isArray(m.vibratoCues) ? m.vibratoCues.slice().sort(function(a, b) { return a.atSec - b.atSec; }) : [];',
            '        jobState = { jobId: jid, rendered: 0, totalSamples: Math.ceil(totalSec * sr), chunkIdx: 0, allowance: 12, cues: cues, cueIdx: 0 };',
            '        if (m.segments && m.segments.length) {',
            '          self.postMessage({ type: "planned", id: jid, t0: off, end: (m.end || 0) + off, segments: m.segments.map(function(s) { return Object.assign({}, s, { t0: s.t0 + off, t1: s.t1 + off }); }) });',
            '        }',
            '        pumpChunk();',
            '        break;',
            '      }',
            '    }',
            '  } catch (err) {',
            '    failed = true;',
            '    self.postMessage({ type: "error", message: "engine stopped: " + String(err) });',
            '  }',
            '};'
        ];

        const blob = new Blob([workerLines.join('\n')], { type: 'application/javascript' });
        const blobUrl = URL.createObjectURL(blob);
        const worker = new Worker(blobUrl);

        const outGain = ctx.createGain();
        outGain.gain.value = 1.0;

        let disposed = false;
        let activeSampleRate = WORKER_RATE;
        let activeJobId = 0;
        let playbackStarted = false;
        let minStartChunks = 2;
        let totalJobChunks = 1;
        let bufferedChunks = [];
        let nextPlayTime = 0;
        let activeSources = new Set();
        let teleQueue = [];
        let teleTimer = null;
        let startWaiters = new Map();

        const resolveWaiter = (jobId, res) => {
            if (jobId === null) {
                startWaiters.forEach(entry => {
                    try { if (entry && entry.resolve) entry.resolve(res); } catch (_) {}
                });
                startWaiters.clear();
                return;
            }
            const entry = startWaiters.get(jobId);
            if (entry) {
                startWaiters.delete(jobId);
                try { entry.resolve(res); } catch (_) {}
            }
        };

        const touchWaiter = (jobId) => {
            const entry = startWaiters.get(jobId);
            if (entry && typeof entry.resetTimer === 'function') {
                entry.resetTimer();
            }
        };

        const stopTelemetryPump = () => {
            if (teleTimer) {
                clearInterval(teleTimer);
                teleTimer = null;
            }
        };

        const startTelemetryPump = () => {
            stopTelemetryPump();
            teleTimer = setInterval(() => {
                if (disposed || !playbackStarted) return;
                const now = ctx.currentTime;
                let latest = null;
                while (teleQueue.length > 0 && teleQueue[0].atCtxTime <= now + 0.025) {
                    latest = teleQueue.shift();
                }
                if (latest && latest.msg && port && typeof port.onmessage === 'function') {
                    try { port.onmessage({ data: latest.msg }); } catch (_) {}
                }
                if (teleQueue.length === 0 && activeSources.size === 0) {
                    stopTelemetryPump();
                }
            }, 45);
        };

        const stopActivePlayback = () => {
            activeJobId = 0;
            playbackStarted = false;
            bufferedChunks = [];
            nextPlayTime = 0;
            teleQueue = [];
            stopTelemetryPump();
            activeSources.forEach(src => {
                try { src.onended = null; } catch (_) {}
                try { src.stop(); } catch (_) {}
                try { src.disconnect(); } catch (_) {}
            });
            activeSources.clear();
            resolveWaiter(null, { cancelled: true });
        };

        const scheduleBufferedChunks = () => {
            if (disposed || !playbackStarted) return;
            while (bufferedChunks.length > 0) {
                const chunk = bufferedChunks.shift();
                if (!chunk || chunk.jobId !== activeJobId) continue;
                const buf = ctx.createBuffer(1, chunk.pcm.length, activeSampleRate);
                if (typeof buf.copyToChannel === 'function') {
                    buf.copyToChannel(chunk.pcm, 0);
                } else {
                    buf.getChannelData(0).set(chunk.pcm);
                }
                const src = ctx.createBufferSource();
                src.buffer = buf;
                const startAt = Math.max(nextPlayTime, ctx.currentTime + 0.01);
                src.connect(outGain);
                src.onended = () => {
                    activeSources.delete(src);
                    if (!disposed && activeJobId === chunk.jobId) {
                        try { worker.postMessage({ type: 'ackChunk', jobId: chunk.jobId }); } catch (_) {}
                    }
                    if (chunk.isLast && activeSources.size === 0 && activeJobId === chunk.jobId) {
                        stopTelemetryPump();
                    }
                };
                activeSources.add(src);
                src.start(startAt);
                nextPlayTime = startAt + buf.duration;
                if (Array.isArray(chunk.telemetrySnapshots)) {
                    for (let i = 0; i < chunk.telemetrySnapshots.length; i++) {
                        const s = chunk.telemetrySnapshots[i];
                        teleQueue.push({ atCtxTime: startAt + s.tSec, msg: s.msg });
                    }
                }
            }
        };

        const port = {
            onmessage: null,
            postMessage(m) {
                if (disposed || !m) return;
                if (m.type === 'stopSpeech') {
                    stopActivePlayback();
                } else if (m.type === 'schedule') {
                    stopActivePlayback();
                    activeJobId = m.id || 1;
                    minStartChunks = 2;
                }
                try { worker.postMessage(m); } catch (_) {}
            },
            start() {}
        };

        worker.onmessage = (ev) => {
            const msg = ev.data;
            if (!msg || disposed) return;
            if (msg.type === 'ready' && msg.sampleRate) {
                activeSampleRate = msg.sampleRate;
                currentSampleRate = msg.sampleRate;
            }
            if (msg.type === 'chunk') {
                if (msg.jobId !== activeJobId) return;
                touchWaiter(activeJobId);
                let chunkPeak = 0;
                for (let pi = 0; pi < msg.pcm.length; pi += 16) {
                    const av = Math.abs(msg.pcm[pi]);
                    if (av > chunkPeak) chunkPeak = av;
                }
                if (chunkPeak > peakRmsSincePlay) peakRmsSincePlay = chunkPeak;
                if (chunkPeak >= 0.0005) telemetryCount++;

                if (msg.chunkIndex === 0 || msg.chunkIndex === 1) {
                    const chunkMs = (msg.pcm.length / activeSampleRate) * 1000;
                    const renderRatio = Math.max(0.05, (msg.renderMs || 20) / chunkMs);
                    totalJobChunks = Math.max(1, Math.ceil((msg.totalSamples || msg.pcm.length) / CHUNK_SAMPLES));
                    if (renderRatio < 0.70) {
                        minStartChunks = Math.min(totalJobChunks, 3);
                    } else {
                        const needed = Math.ceil(totalJobChunks * (1 - 0.80 / Math.min(4.0, renderRatio * 1.15))) + 2;
                        minStartChunks = Math.min(totalJobChunks, Math.max(4, needed));
                        if (minStartChunks > 8) {
                            try {
                                worker.postMessage({
                                    type: 'setAllowance',
                                    jobId: activeJobId,
                                    allowance: minStartChunks + 4
                                });
                            } catch (_) {}
                        }
                    }
                    console.info(`[Chimera Worker] Block ${msg.chunkIndex} (${activeSampleRate} Hz): ${Math.round(chunkMs)}ms in ${Math.round(msg.renderMs || 0)}ms (${renderRatio.toFixed(2)}x) -> Puffer ${minStartChunks}/${totalJobChunks}`);
                }
                bufferedChunks.push(msg);
                if (!playbackStarted && typeof root.setTelemetryState === 'function') {
                    const pct = Math.min(99, Math.round((bufferedChunks.length / Math.max(1, minStartChunks)) * 100));
                    root.setTelemetryState(`STATUS: RENDERING // ${pct}%`, 'ENGINE: CHIMERA WASM');
                }
                if (!playbackStarted && (bufferedChunks.length >= minStartChunks || msg.isLast)) {
                    playbackStarted = true;
                    if (ctx.state === 'suspended') {
                        try { void ctx.resume(); } catch (_) {}
                    }
                    if (typeof root.setTelemetryState === 'function') {
                        root.setTelemetryState('STATUS: PLAYING // CHIMERA JODEL', 'ENGINE: CHIMERA JODEL');
                    }
                    console.info(`[Chimera Worker] Wiedergabe startet (${bufferedChunks.length}/${totalJobChunks} Blöcke gepuffert, Peak=${peakRmsSincePlay.toFixed(3)})`);
                    nextPlayTime = Math.max(ctx.currentTime + 0.045, 0.045);
                    resolveWaiter(activeJobId, { cancelled: false });
                    startTelemetryPump();
                }
                if (playbackStarted) {
                    scheduleBufferedChunks();
                }
                return;
            }
            if (msg.type === 'error') {
                resolveWaiter(null, { cancelled: false, error: msg.message || 'Worker error' });
            }
            if (port && typeof port.onmessage === 'function') {
                try { port.onmessage({ data: msg }); } catch (_) {}
            }
        };

        worker.onerror = (err) => {
            if (disposed) return;
            const message = err && err.message ? err.message : 'Worker Fehler';
            resolveWaiter(null, { cancelled: true, error: message });
            if (port && typeof port.onmessage === 'function') {
                try { port.onmessage({ data: { type: 'error', message } }); } catch (_) {}
            }
        };

        // WASM im Worker sofort initialisieren
        worker.postMessage({ type: 'init', module: mod, sampleRate: WORKER_RATE });

        return {
            port,
            onprocessorerror: null,
            connect(dest) { return outGain.connect(dest); },
            disconnect() {
                stopActivePlayback();
                try { outGain.disconnect(); } catch (_) {}
            },
            waitStart(jobId, inactivityMs = 5500) {
                if (playbackStarted && activeJobId === jobId) {
                    return Promise.resolve({ cancelled: false });
                }
                return new Promise((resolve) => {
                    let tmr = null;
                    let settled = false;
                    const done = (res) => {
                        if (settled) return;
                        settled = true;
                        if (tmr) clearTimeout(tmr);
                        startWaiters.delete(jobId);
                        resolve(res);
                    };
                    const resetTimer = () => {
                        if (settled) return;
                        if (tmr) clearTimeout(tmr);
                        tmr = setTimeout(() => done({ cancelled: false, timedOut: true }), inactivityMs);
                    };
                    startWaiters.set(jobId, { resolve: done, resetTimer });
                    resetTimer();
                });
            },
            _dispose() {
                disposed = true;
                stopActivePlayback();
                try { outGain.disconnect(); } catch (_) {}
                try { worker.terminate(); } catch (_) {}
                try { URL.revokeObjectURL(blobUrl); } catch (_) {}
                port.onmessage = null;
            }
        };
    }

    /**
     * Erzeugt einen WebAudio ScriptProcessorNode als direkten Main-Thread-Host für die
     * echte Chimera-WASM-Engine (`engine_new` / `engine_schedule` / `engine_render`).
     * Umgeht defekte/stumme AudioWorklets (z.B. Firmen-Edge) ohne Verlust des echten Jodel-Klangs.
     */
    function createScriptProcessorChimeraNode(ctx, mod) {
        if (!ctx || typeof ctx.createScriptProcessor !== 'function' || !mod) {
            return null;
        }
        const CONTROL_KEYS = [
            'jaw', 'tbX', 'tbY', 'ttX', 'ttY', 'ttCurl', 'root',
            'lipAp', 'lipProt', 'lipWidth', 'labiodental', 'velum', 'larynx',
            'epilarynx', 'ventricular', 'lateral', 'dorsum',
            'abduction', 'closure', 'breath', 'f0', 'vibrato'
        ];
        const KEY_INDEX = Object.fromEntries(CONTROL_KEYS.map((k, i) => [k, i]));
        const ARTIC_KEYS = CONTROL_KEYS.slice(0, 17);
        const SOURCE_KEYS = [
            'f0', 'glide', 'pressure', 'breathiness', 'tension', 'fry',
            'roughness', 'vibratoDepth', 'vibratoRate', 'drift', 'voiced', 'brightness'
        ];
        const GESTURE_RECORD = 272;
        const LABEL_CAP = 24;
        const STEP_RECORD = 48;
        const MAX_BEAT_STEPS = 256;
        const MAX_GESTURES = 4000;
        const TELE_HEADER = 16;
        const TELE_LABELS = 4 * 25;

        const sr = ctx.sampleRate || FULL_RATE;
        const inst = new WebAssembly.Instance(mod, {});
        const x = inst.exports;
        const h = x.engine_new(sr);

        const sp = ctx.createScriptProcessor(2048, 0, 2);
        let failed = false;
        let disposed = false;
        let telemetryOn = true;
        let load = 0;

        const clipUtf8 = (str) => {
            let b = enc.encode(String(str));
            if (b.length > LABEL_CAP) {
                let n = LABEL_CAP;
                while (n > 0 && (b[n] & 192) === 128) n--;
                b = b.slice(0, n);
            }
            return b;
        };

        const writeGestures = (buf, at, gestures) => {
            const n = Math.min(gestures.length, MAX_GESTURES);
            const dv = new DataView(buf, at, n * GESTURE_RECORD);
            const bytes = new Uint8Array(buf, at, n * GESTURE_RECORD);
            for (let i = 0; i < n; i++) {
                const g = gestures[i];
                const o = i * GESTURE_RECORD;
                const head = [
                    g.t0, g.t1, g.rampIn, g.rampOut, g.strength,
                    g.speed ?? NaN, g.releaseHold ?? NaN, g.tag ?? NaN
                ];
                for (let j = 0; j < 8; j++) dv.setFloat64(o + j * 8, head[j], true);
                for (let k = 0; k < CONTROL_KEYS.length; k++) dv.setFloat64(o + 64 + k * 8, NaN, true);
                if (g.targets) {
                    for (const [key, value] of Object.entries(g.targets)) {
                        const k = KEY_INDEX[key];
                        if (k !== undefined && value !== undefined) {
                            dv.setFloat64(o + 64 + k * 8, value, true);
                        }
                    }
                }
                if (g.label === undefined) {
                    bytes[o + 240] = 255;
                } else {
                    const b = clipUtf8(g.label);
                    bytes[o + 240] = b.length;
                    bytes.set(b, o + 241);
                }
            }
            return n;
        };

        const writeSteps = (buf, at, steps) => {
            const n = Math.min(steps.length, MAX_BEAT_STEPS);
            const dv = new DataView(buf, at, n * STEP_RECORD);
            const bytes = new Uint8Array(buf, at, n * STEP_RECORD);
            for (let i = 0; i < n; i++) {
                const s = steps[i];
                const o = i * STEP_RECORD;
                if (!s) {
                    bytes[o] = 255;
                    continue;
                }
                const b = clipUtf8(s.id);
                bytes[o] = b.length;
                bytes.set(b, o + 1);
                dv.setFloat64(o + 32, s.note ?? NaN, true);
                dv.setFloat64(o + 40, s.accent ?? NaN, true);
            }
            return n;
        };

        const readBody = () => ({
            female: x.engine_body_female(h),
            child: x.engine_body_child(h)
        });

        const readHumanTelemetry = () => {
            const mem = x.memory.buffer;
            const p = x.engine_telemetry(h);
            const head = new Float64Array(mem, p, TELE_HEADER);
            const len = TELE_HEADER + head[11] + 3 * (head[12] + head[13]) + 2 * head[14];
            const block = new Float64Array(mem, p, len);
            const labels = new Uint8Array(mem, x.engine_tele_labels(h), TELE_LABELS);
            const [
                phLen, orLen, velumPort, f0, voicing, pLung, outRms,
                noiseLevel, noiseNode, gate, clock, nArtic, nPh, nOr, nScope, nActive
            ] = block;
            let o = TELE_HEADER;
            const take = (cnt) => Float32Array.from(block.subarray(o, o += cnt));
            const artic = take(nArtic);
            const phAreas = take(nPh);
            const orAreas = take(nOr);
            const pressureRms = take(nPh + nOr);
            const flow = take(nPh + nOr);
            const glottalArea = take(nScope);
            const glottalFlow = take(nScope);
            const active = [];
            for (let i = 0; i < nActive; i++) {
                const lLen = labels[i * 25];
                active.push(dec.decode(labels.subarray(i * 25 + 1, i * 25 + 1 + lLen)));
            }
            return {
                type: 'telemetry',
                t: {
                    artic, phAreas, orAreas, phLen, orLen, pressureRms, flow,
                    velumPort, glottalArea, glottalFlow, f0, voicing, pLung,
                    outRms, noiseLevel, noiseNode, gate, clock, active
                },
                load,
                body: readBody(),
                nPh,
                nOr,
                beatStep: x.engine_beat_step(h)
            };
        };

        const postToBridge = (msg) => {
            if (!disposed && port && typeof port.onmessage === 'function') {
                try { port.onmessage({ data: msg }); } catch (_) {}
            }
        };

        const postReady = () => {
            postToBridge({
                type: 'ready',
                sampleRate: sr,
                body: readBody(),
                nPh: x.engine_n_ph(h),
                nOr: x.engine_n_or(h),
                creature: 'human'
            });
        };

        const fail = (err) => {
            if (failed) return;
            failed = true;
            postToBridge({ type: 'error', message: `engine stopped: ${String(err)}` });
        };

        const valuesArr = () => new Float64Array(x.memory.buffer, x.engine_values(h), 32).fill(NaN);

        const handle = (m) => {
            switch (m.type) {
                case 'body':
                    x.engine_set_body(h, m.body.female, m.body.child);
                    postReady();
                    break;
                case 'artic': {
                    const v = valuesArr();
                    for (const [k, val] of Object.entries(m.values || {})) {
                        const i = ARTIC_KEYS.indexOf(k);
                        if (i >= 0 && typeof val === 'number') v[i] = val;
                    }
                    x.engine_set_artic(h, m.tipFree === undefined ? 2 : m.tipFree ? 1 : 0);
                    break;
                }
                case 'source': {
                    const v = valuesArr();
                    for (const [k, val] of Object.entries(m.values || {})) {
                        const i = SOURCE_KEYS.indexOf(k);
                        if (i >= 0) v[i] = typeof val === 'boolean' ? (val ? 1 : 0) : val;
                    }
                    x.engine_set_source(h);
                    break;
                }
                case 'gate':
                    x.engine_set_gate(h, m.level);
                    break;
                case 'telemetry':
                    telemetryOn = Boolean(m.enabled);
                    break;
                case 'schedule': {
                    const n = writeGestures(x.memory.buffer, x.engine_records(h), m.gestures || []);
                    const off = x.engine_schedule(h, n, m.lead ?? 0.03, m.replace ? 1 : 0);
                    if (m.segments && m.segments.length) {
                        postToBridge({
                            type: 'planned',
                            id: m.id,
                            t0: off,
                            end: (m.end || 0) + off,
                            segments: m.segments.map(s => ({ ...s, t0: s.t0 + off, t1: s.t1 + off }))
                        });
                    }
                    break;
                }
                case 'stopSpeech':
                    x.engine_stop_speech(h);
                    break;
                case 'release':
                    x.engine_release(h, m.tag);
                    break;
                case 'beat': {
                    const n = m.steps ? writeSteps(x.memory.buffer, x.engine_records(h), m.steps) : 0;
                    x.engine_set_beat(h, m.steps ? 1 : 0, n, m.bpm ?? NaN, m.swing ?? NaN, m.playing === undefined ? 2 : m.playing ? 1 : 0);
                    break;
                }
                case 'beatHit':
                    writeSteps(x.memory.buffer, x.engine_records(h), [{ id: m.id, note: m.note, accent: m.accent }]);
                    x.engine_beat_hit(h);
                    break;
            }
        };

        let readySent = false;
        const port = {
            onmessage: null,
            postMessage(m) {
                if (failed || disposed || !m) return;
                try { handle(m); } catch (err) { fail(err); }
            },
            start() {
                if (!readySent && !disposed) {
                    readySent = true;
                    queueMicrotask(() => { if (!disposed) postReady(); });
                }
            }
        };

        sp.port = port;
        sp.onprocessorerror = null;
        sp._dispose = () => {
            disposed = true;
            sp.onaudioprocess = null;
            port.onmessage = null;
        };

        sp.onaudioprocess = (ev) => {
            const outBuf = ev.outputBuffer;
            if (!outBuf || outBuf.numberOfChannels === 0) return;
            const outL = outBuf.getChannelData(0);
            const outR = outBuf.numberOfChannels > 1 ? outBuf.getChannelData(1) : null;
            if (failed || disposed) {
                outL.fill(0);
                if (outR) outR.fill(0);
                return;
            }

            const t0 = performance.now();
            try {
                const CHUNK = 128;
                for (let off = 0; off < outL.length; off += CHUNK) {
                    const len = Math.min(CHUNK, outL.length - off);
                    const p = x.engine_render(h, len);
                    const raw = new Float32Array(x.memory.buffer, p, len);
                    for (let i = 0; i < len; i++) {
                        const s = raw[i];
                        const v = (Number.isFinite(s) && s >= -4 && s <= 4) ? s : 0;
                        outL[off + i] = v;
                        if (outR) outR[off + i] = v;
                    }
                }
            } catch (err) {
                outL.fill(0);
                if (outR) outR.fill(0);
                fail(err);
                return;
            }

            const dt = performance.now() - t0;
            const budget = (outL.length / sr) * 1000;
            load += 0.05 * (dt / budget - load);

            if (telemetryOn && !failed && !disposed) {
                try {
                    postToBridge(readHumanTelemetry());
                } catch (err) {
                    fail(err);
                }
            }
        };

        return sp;
    }

    /**
     * Startet oder baut den AudioContext + Chimera WASM Audio-Engine auf.
     * Nutzt AudioWorklet wenn verifiziert; auf Edge/HTTP wird die echte Chimera-WASM-Engine
     * direkt über ScriptProcessorNode gehostet und fällt nur bei Totalausfall auf WebAudio-Formanten zurück.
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

        const wasmOk = await ensureWasmCompiled();
        if (!wasmOk || !wasmModule) {
            audioCtx = ctx;
            currentSampleRate = ctx.sampleRate || FULL_RATE;
            usingFallbackEngine = true;
            usingScriptProcessorEngine = false;
            usingWorkerBufferEngine = false;
            workletReady = true;
            await Promise.race([
                resumePromise.then(() => ctx.state === 'suspended' ? ctx.resume().catch(() => {}) : undefined),
                new Promise(r => setTimeout(r, 1200))
            ]);
            setVoiceCharacter(currentVoiceMorph);
            return;
        }

        const ua = (root.navigator && root.navigator.userAgent) ? String(root.navigator.userAgent) : '';
        const isEdgeBrowser = /\bEdg(?:A|iOS)?\//.test(ua);
        let forceWorkletOnEdge = false;
        try {
            const spParams = root.location && root.location.search ? new URLSearchParams(root.location.search) : null;
            forceWorkletOnEdge = (spParams && spParams.get('chimeraWorklet') === '1')
                || (root.localStorage && root.localStorage.getItem('chimera_engine') === 'wasm');
        } catch (_) {}
        const skipWorkletOnEdge = isEdgeBrowser && !forceWorkletOnEdge;

        let node = null;
        let usedScriptProc = false;
        let usedWorkerBuffer = false;

        if (root.isSecureContext && ctx.audioWorklet && !skipWorkletOnEdge) {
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
                    console.warn('[Chimera] AudioWorklet init fehlgeschlagen, versuche Worker-Buffer:', err && err.message ? err.message : err);
                    node = null;
                }
            } else {
                console.warn('[Chimera] AudioWorklet-Probe blockiert -> hoste echte Chimera-WASM im Web-Worker.');
            }
        } else if (skipWorkletOnEdge) {
            console.info('[Chimera] Microsoft Edge erkannt: hoste echte Chimera-WASM-Stimme im Web-Worker (AudioBuffer).');
        }

        if (!node) {
            try {
                node = createWorkerBufferChimeraNode(ctx, wasmModule);
                if (node) {
                    usedWorkerBuffer = true;
                }
            } catch (err) {
                console.warn('[Chimera] Worker-Buffer init fehlgeschlagen, versuche ScriptProcessor:', err && err.message ? err.message : err);
                node = null;
            }
        }

        if (!node) {
            try {
                node = createScriptProcessorChimeraNode(ctx, wasmModule);
                if (node) {
                    usedScriptProc = true;
                }
            } catch (err) {
                console.warn('[Chimera] ScriptProcessor init fehlgeschlagen, nutze WebAudio-Formant-Fallback:', err && err.message ? err.message : err);
                node = null;
            }
        }

        if (!node) {
            lastErrorMessage = 'Weder AudioWorklet, Worker noch ScriptProcessor verfügbar – nutze WebAudio-Vokal-Fallback.';
            console.warn('[Chimera]', lastErrorMessage);
            if (!usesSharedAudioCtx && ctx !== audioCtx) {
                try { await ctx.close(); } catch (_) {}
            }
            audioCtx = ctx;
            currentSampleRate = ctx.sampleRate || FULL_RATE;
            usingFallbackEngine = true;
            usingScriptProcessorEngine = false;
            usingWorkerBufferEngine = false;
            workletReady = true;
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
            if (typeof workletNode._dispose === 'function') workletNode._dispose();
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
        currentSampleRate = usedWorkerBuffer ? LIGHT_RATE : (ctx.sampleRate || FULL_RATE);
        builtAtMs = loadAtMs = performance.now();
        slowLoad = 0;
        workletReady = false;
        usingFallbackEngine = false;
        usingScriptProcessorEngine = usedScriptProc;
        usingWorkerBufferEngine = usedWorkerBuffer;

        if (oldCtx) {
            try { void oldCtx.close(); } catch (_) {}
        }

        node.onprocessorerror = (err) => {
            lastErrorMessage = 'AudioWorklet processorerror';
            console.error('[Chimera Processor Error -> Fallback aktiviert]', err);
            usingFallbackEngine = true;
            usingScriptProcessorEngine = false;
            usingWorkerBufferEngine = false;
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
            console.warn('[Chimera] Worklet ready fehlgeschlagen, aktiviere Formant-Fallback:', lastErrorMessage);
            if (typeof node._dispose === 'function') node._dispose();
            try { node.disconnect(); } catch (_) {}
            workletNode = null;
            usingScriptProcessorEngine = false;
            usingWorkerBufferEngine = false;
            usingFallbackEngine = true;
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
            if (slowLoad > OVERLOAD_THRESHOLD && currentSampleRate > LIGHT_RATE && !triedLighterRate && !usingScriptProcessorEngine && !usingWorkerBufferEngine && !usesSharedAudioCtx) {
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
     * Initialisiert WASM + AudioWorklet (muss aus User-Interaktion aufgerufen werden).
     */
    async function init() {
        unlockAudio();
        if (audioCtx && workletNode && workletReady) {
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
        isPlayingState = false;
        currentSyllableLabel = '';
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
        if (workletNode) {
            if (typeof workletNode._dispose === 'function') workletNode._dispose();
            if (workletNode.port) workletNode.port.onmessage = null;
            workletNode.onprocessorerror = null;
            try { workletNode.disconnect(); } catch (_) {}
            workletNode = null;
        }
        usingScriptProcessorEngine = false;
        usingWorkerBufferEngine = false;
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

            if (!firstSet) {
                triOsc.frequency.setValueAtTime(freq, adjStart);
                sawOsc.frequency.setValueAtTime(freq, adjStart);
                warmthLp.frequency.setValueAtTime(lpCutoff, adjStart);
                vowelEq.frequency.setValueAtTime(eqFreq, adjStart);
                env.gain.linearRampToValueAtTime(targetAmp, adjStart + (isChordVoice ? 0.055 : 0.025));
                firstSet = true;
            } else {
                triOsc.frequency.linearRampToValueAtTime(freq, adjStart + glide);
                sawOsc.frequency.linearRampToValueAtTime(freq, adjStart + glide);
                warmthLp.frequency.linearRampToValueAtTime(lpCutoff, adjStart + glide);
                vowelEq.frequency.linearRampToValueAtTime(eqFreq, adjStart + glide);
                env.gain.linearRampToValueAtTime(targetAmp, adjStart + 0.035);
            }

            // Sanftes Chor-Vibrato (±12..16¢) vs Solo-Jodel-Vibrato (±30..42¢) auf längeren Tönen
            const adjDur = adjEnd - adjStart;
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

        if (!usingFallbackEngine && mainExports && workletNode && workletReady) {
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
        const maxY = Math.max(...kurve);
        const minY = Math.min(...kurve);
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

        const maxY = Math.max(...kurve);
        const minY = Math.min(...kurve);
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
            const gipfel = extractContourPoints(kurve, peaksCount, spacing, sens, 'gipfel').map(p => ({ ...p, kind: 'peak' }));
            const taeler = extractContourPoints(kurve, valleysCount, spacing, sens, 'tal').map(p => ({ ...p, kind: 'valley' }));
            points = gipfel.concat(taeler);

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

    /**
     * Spielt die Skyline-Kontur direkt über die Chimera WASM-Engine ab.
     */
    async function playSkylineJodel(daten, synthSettings = {}, options = {}, callbacks = {}) {
        await init();
        stop();

        const { sequence, bpm, body } = buildSequenceFromSkyline(daten, synthSettings, options);

        const plan = callWasm('planSong', {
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
        const effectiveBpm = (chimeraSeq.bpm || 138) * Math.max(0.25, Math.min(3.0, Number(options.speedMultiplier) || 1.0));
        const jumpInt = chimeraSeq.jumpIntensity !== undefined ? chimeraSeq.jumpIntensity : 0.7;
        const ctx = getOrCreateAudioContext(null);
        audioCtx = ctx;
        if (ctx && ctx.state === 'suspended') {
            try { await ctx.resume(); } catch (_) {}
        }
        const gainPerVoice = Math.min(0.45, 0.78 / Math.sqrt(voicesSpec.length));

        // Ein gemeinsamer Startzeitpunkt für alle Stimmen => 0 ms Überlagerungs-/Echo-Versatz
        const chordStartAt = ctx.currentTime + 0.045;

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

        for (let idx = 0; idx < voicesSpec.length; idx++) {
            const v = voicesSpec[idx];
            const voiceNotes = v.notes || [];
            const voiceBody = v.body || { female: currentVoiceMorph, child: 0 };
            const fDur = playFallbackFormantNotes(voiceNotes, effectiveBpm, voiceBody, 0, {
                panValue: v.pan || 0,
                gainScale: gainPerVoice,
                jumpIntensity: jumpInt,
                startAtTime: chordStartAt,
                isChord: true,
                voiceIdx: idx
            });
            maxEndSec = Math.max(maxEndSec, fDur);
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
     * Spielt ein erzeugtes oder aus Supabase geladenes Chimera-AI-Preset ab.
     * Unterstützt Chor ('chord'), L->R, R->L, Tempo-Scaling & Start-Offset.
     */
    async function playPlan(chimeraSeq, options = {}, callbacks = {}) {
        if (!chimeraSeq || chimeraSeq.engine !== 'chimera' || !Array.isArray(chimeraSeq.notes) || chimeraSeq.notes.length === 0) {
            throw new Error("Ungültige oder veraltete AI-Sequenz (kein Chimera-Format).");
        }

        if (chimeraSeq.mode === 'chord' && Array.isArray(chimeraSeq.chordVoices) && chimeraSeq.chordVoices.length > 1) {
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

        if (!usingFallbackEngine && mainExports && workletNode && workletReady) {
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
                const vibratoCues = computeVibratoCues(activeNotes, effectiveBpm, jumpInt);
                workletNode.port.postMessage({
                    type: 'schedule',
                    gestures: plan.gestures,
                    segments: plan.segments,
                    end: plan.end,
                    id,
                    replace: true,
                    lead: 0.03,
                    vibratoCues
                });
                if (usingWorkerBufferEngine && typeof workletNode.waitStart === 'function') {
                    const waitRes = await workletNode.waitStart(id, 5500);
                    if (!isPlayingState || (waitRes && waitRes.cancelled)) {
                        return { plan: plan || { end: plan.end }, durationSec: plan.end };
                    }
                    if (waitRes && (waitRes.error || waitRes.timedOut)) {
                        throw new Error(waitRes.error || 'Worker-Buffer Inaktivitäts-Timeout beim Rendern');
                    }
                } else {
                    scheduleVibratoYodelTimers(workletNode.port, activeNotes, effectiveBpm, jumpInt);
                }
                durationSec = plan.end;

                // Silent-Node-Schutz (z.B. blockierter Audio-Thread ohne Console-Error):
                // Nur wenn nach Delay kein Telemetry-Paket mit hörbarem Pegel ankam,
                // auf den WebAudio-Vokal-Fallback wechseln.
                const guardDelayMs = usingWorkerBufferEngine ? 900 : (usingScriptProcessorEngine ? 650 : 450);
                const silentGuardTimer = setTimeout(() => {
                    if (!isPlayingState || usingFallbackEngine) return;
                    const hasAudio = telemetryCount > startTeleCount && (
                        peakRmsSincePlay >= 0.0001 || (lastTelemetry && (lastTelemetry.outRms || 0) >= 0.0001)
                    );
                    if (hasAudio) return;
                    console.warn('[Chimera] WASM-Node liefert keinen hörbaren Pegel -> starte WebAudio-Vokal-Fallback.');
                    usingFallbackEngine = true;
                    playFallbackFormantNotes(activeNotes, effectiveBpm, body, 0, {
                        jumpIntensity: jumpInt
                    });
                }, guardDelayMs);
                activeUiTimers.push(silentGuardTimer);
            } catch (err) {
                console.warn('[Chimera] Worklet schedule fehlgeschlagen, wechsle auf Formant-Fallback:', err);
                try { if (workletNode && workletNode.port) workletNode.port.postMessage({ type: 'stopSpeech' }); } catch (_) {}
                usingFallbackEngine = true;
                lastErrorMessage = err && err.message ? err.message : String(err);
            }
        }

        if (usingFallbackEngine || !plan) {
            isPlayingState = true;
            durationSec = playFallbackFormantNotes(activeNotes, effectiveBpm, body, 0, {
                jumpIntensity: jumpInt
            });
        }

        const beatSec = 60 / effectiveBpm;
        let tAcc = 0.03;
        activeNotes.forEach((step, idx) => {
            const timer = setTimeout(() => {
                if (!isPlayingState) return;
                currentSyllableLabel = `/${step.vowel || step.syl?.nucleus?.ipa || 'o'}/ ${step.isFalsetto ? 'FALSETT' : 'BRUST'}`;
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
            currentSyllableLabel = '';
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
            ready: Boolean((audioCtx && workletNode && workletReady) || usingFallbackEngine),
            playing: isPlayingState,
            sampleRate: currentSampleRate,
            voiceCharacter: currentVoiceMorph,
            engineMode: usingFallbackEngine ? 'web-audio-fallback' : 'chimera-wasm',
            engineDriver: usingFallbackEngine
                ? 'fallback'
                : (usingWorkerBufferEngine ? 'worker-buffer' : (usingScriptProcessorEngine ? 'scriptprocessor' : 'worklet')),
            lastError: lastErrorMessage,
            lastTelemetry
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
        playPlan,
        onTelemetry,
        getStatus,
        getChoirFaces: () => (activeChoirFaces.length > 0 ? activeChoirFaces : null),
        getSampleRate: () => currentSampleRate,
        getRawTelemetry: () => lastRawTelemetry,
        getCurrentBody: () => ({ female: currentVoiceMorph, child: 0 }),
        getCurrentSyllableLabel: () => currentSyllableLabel,
        getWasmBuffer: () => wasmBytesCache,
        getWasmUrl: () => WASM_URL,
        checkEnvironment
    };

})(typeof window !== 'undefined' ? window : this);
