// sky-seg-worker.js - Dedizierter Web Worker für SegFormer-b0 ONNX Horizont-Segmentierung
// Läuft komplett abseits des Main-Threads, damit die Admin-UI flüssig bleibt und kein
// "Diese Seite antwortet nicht"-Dialog erscheint.

'use strict';

const ORT_CDN_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const SEGFORMER_INPUT_SIZE = 512;
const SEGFORMER_SKY_ID = 2;
const SEGFORMER_TREE_ID = 4;
const SEGFORMER_MEAN = [0.485, 0.456, 0.406];
const SEGFORMER_STD = [0.229, 0.224, 0.225];

let cachedSession = null;
let cachedModelUrl = null;
let ortReady = false;

function postStatus(requestId, phase, label, sub) {
    self.postMessage({
        type: 'status',
        requestId,
        phase,
        label,
        sub
    });
}

function ensureOrt(requestId) {
    if (ortReady && self.ort && typeof self.ort.InferenceSession !== 'undefined') {
        return self.ort;
    }
    postStatus(requestId, 'loading_runtime', 'Lade ONNX Runtime...', 'Wird im Hintergrund initialisiert');
    self.importScripts(`${ORT_CDN_BASE}ort.min.js`);
    if (!self.ort || typeof self.ort.InferenceSession === 'undefined') {
        throw new Error('onnxruntime-web konnte im Worker nicht initialisiert werden');
    }
    if (self.ort.env && self.ort.env.wasm) {
        self.ort.env.wasm.wasmPaths = ORT_CDN_BASE;
        self.ort.env.wasm.numThreads = 1;
        // Wir sind bereits in einem eigenen Web Worker -> keinen verschachtelten Proxy-Worker starten
        self.ort.env.wasm.proxy = false;
    }
    ortReady = true;
    return self.ort;
}

async function getSession(requestId, modelUrl) {
    const ort = ensureOrt(requestId);
    if (cachedSession && cachedModelUrl === modelUrl) {
        return { ort, session: cachedSession };
    }
    postStatus(requestId, 'loading_model', 'Lade SegFormer-KI (4,2 MB)...', 'Erststart im Hintergrund (UI bleibt bedienbar)');
    const session = await ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all'
    });
    cachedSession = session;
    cachedModelUrl = modelUrl;
    return { ort, session };
}

// Extrahiert die Baum-überbrückte Skyline + Orientierungswarnung aus SegFormer-Logits [1, 150, outH, outW]
function extractSkylineFromLogits(logitsData, numLabels, outH, outW, targetW, targetH) {
    const planeSize = outH * outW;
    const skyMask = new Uint8Array(planeSize);
    const treeMask = new Uint8Array(planeSize);

    for (let idx = 0; idx < planeSize; idx++) {
        let bestClass = 0;
        let bestVal = logitsData[idx];
        for (let c = 1; c < numLabels; c++) {
            const v = logitsData[c * planeSize + idx];
            if (v > bestVal) {
                bestVal = v;
                bestClass = c;
            }
        }
        if (bestClass === SEGFORMER_SKY_ID) skyMask[idx] = 1;
        else if (bestClass === SEGFORMER_TREE_ID) treeMask[idx] = 1;
    }

    // Orientierungs-Check aus der 128×128 Himmel-Maske
    const topBand = Math.max(1, Math.floor(outH / 4));
    const sideBand = Math.max(1, Math.floor(outW / 4));
    let totalSky = 0;
    let topSkyCount = 0;
    let leftSkyCount = 0;
    let rightSkyCount = 0;

    for (let y = 0; y < outH; y++) {
        const rowOffset = y * outW;
        for (let x = 0; x < outW; x++) {
            if (skyMask[rowOffset + x]) {
                totalSky++;
                if (y < topBand) topSkyCount++;
                if (x < sideBand) leftSkyCount++;
                if (x >= outW - sideBand) rightSkyCount++;
            }
        }
    }

    const skyFrac = totalSky / planeSize;
    const topSky = topSkyCount / (topBand * outW);
    const leftSky = leftSkyCount / (outH * sideBand);
    const rightSky = rightSkyCount / (outH * sideBand);

    let warning = null;
    if (skyFrac < 0.03) {
        warning = 'Kein Himmel erkannt (evtl. gedreht oder sehr starker Nebel) – bitte prüfen oder 90° drehen.';
    } else if (Math.max(leftSky, rightSky) > topSky + 0.18) {
        warning = 'Bild evtl. quer/gedreht (mehr Himmel seitlich als oben erkannt) – bitte 90° drehen.';
    }

    // Baum-überbrückte Spalten-Suche von oben nach unten
    const rawCols = new Float32Array(outW);
    const maxTreeBridgeY = 0.65 * outH;
    for (let x = 0; x < outW; x++) {
        let lastSky = -1;
        let firstNonSky = -1;
        let nonStRun = 0;

        for (let y = 0; y < outH; y++) {
            const idx = y * outW + x;
            const isSky = skyMask[idx] === 1;
            const isTree = treeMask[idx] === 1;

            if (isSky) {
                lastSky = y;
                nonStRun = 0;
            } else {
                if (firstNonSky === -1) firstNonSky = y;
                if (!isTree && y < maxTreeBridgeY) {
                    nonStRun++;
                    if (nonStRun >= 3) break;
                }
            }
        }

        if (lastSky >= 0) {
            rawCols[x] = lastSky;
        } else if (firstNonSky >= 0) {
            rawCols[x] = firstNonSky;
        } else {
            rawCols[x] = outH * 0.5;
        }
    }

    // Glättung mit Radius 1 im 128er-Raum
    const smoothCols = new Float32Array(outW);
    for (let x = 0; x < outW; x++) {
        let sum = 0;
        let count = 0;
        for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < outW) {
                sum += rawCols[nx];
                count++;
            }
        }
        smoothCols[x] = sum / count;
    }

    // Lineare Interpolation auf Zielbreite/-höhe
    const scaleY = targetH / outH;
    const curveY = new Int32Array(targetW);
    const maxColSrc = outW - 1;
    const maxColDst = Math.max(1, targetW - 1);

    for (let x = 0; x < targetW; x++) {
        const srcX = (x / maxColDst) * maxColSrc;
        const x0 = Math.floor(srcX);
        const x1 = Math.min(maxColSrc, x0 + 1);
        const t = srcX - x0;
        const interp = smoothCols[x0] * (1 - t) + smoothCols[x1] * t;
        const yVal = Math.round(interp * scaleY);
        curveY[x] = Math.max(0, Math.min(targetH - 1, yVal));
    }

    return {
        curveY,
        warning,
        stats: { skyFrac, topSky, leftSky, rightSky }
    };
}

self.onmessage = async (event) => {
    const msg = event.data;
    if (!msg || msg.type !== 'scan') return;

    const { requestId, modelUrl, rgbaBuffer, inputSize, targetW, targetH } = msg;
    const t0 = performance.now();

    try {
        const size = inputSize || SEGFORMER_INPUT_SIZE;
        const { ort, session } = await getSession(requestId, modelUrl);

        postStatus(requestId, 'inferring', 'KI analysiert Horizont...', 'Berechnung läuft im Hintergrund');

        const rgba = new Uint8ClampedArray(rgbaBuffer);
        const hw = size * size;
        const inputData = new Float32Array(3 * hw);
        for (let i = 0; i < hw; i++) {
            const p = i * 4;
            inputData[i] = (rgba[p] / 255.0 - SEGFORMER_MEAN[0]) / SEGFORMER_STD[0];
            inputData[hw + i] = (rgba[p + 1] / 255.0 - SEGFORMER_MEAN[1]) / SEGFORMER_STD[1];
            inputData[2 * hw + i] = (rgba[p + 2] / 255.0 - SEGFORMER_MEAN[2]) / SEGFORMER_STD[2];
        }

        const tensor = new ort.Tensor('float32', inputData, [1, 3, size, size]);
        const inputName = (session.inputNames && session.inputNames[0]) || 'pixel_values';
        const results = await session.run({ [inputName]: tensor });
        const outputName = (session.outputNames && session.outputNames[0]) || 'logits';
        const output = results[outputName];
        const dims = output.dims;
        const numLabels = dims[1] || 150;
        const outH = dims[2] || 128;
        const outW = dims[3] || 128;

        postStatus(requestId, 'extracting', 'Extrahiere Horizontlinie...', 'Gleich fertig');

        const extracted = extractSkylineFromLogits(output.data, numLabels, outH, outW, targetW, targetH);
        const elapsedMs = performance.now() - t0;

        self.postMessage(
            {
                type: 'result',
                requestId,
                curveYBuffer: extracted.curveY.buffer,
                warning: extracted.warning,
                stats: extracted.stats,
                elapsedMs
            },
            [extracted.curveY.buffer]
        );
    } catch (err) {
        self.postMessage({
            type: 'error',
            requestId,
            message: (err && err.message) ? err.message : String(err),
            elapsedMs: performance.now() - t0
        });
    }
};
