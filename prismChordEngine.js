/**
 * prismChordEngine.js
 * ---------------------------------------------------------------------------
 * Chord-Parser, Voice-Leading-Solver & Panorama-to-Harmony Adapter
 * für das SoundOfLandscape Prism Studio (isoliert & wiederverwendbar).
 *
 * Vanilla JS IIFE Modul -> window.PrismChordEngine
 * ---------------------------------------------------------------------------
 */
(function(root) {
    'use strict';

    const NOTE_BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const NOTE_NAMES_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    const NOTE_NAMES_FLAT  = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

    const CHORD_FORMULAS = [
        ['maj9#11',  [0, 4, 11, 14, 18]],
        ['maj7#11',  [0, 4, 7, 11, 18]],
        ['maj7sus4', [0, 5, 7, 11]],
        ['maj7b5',   [0, 4, 6, 11]],
        ['maj7#5',   [0, 4, 8, 11]],
        ['m7#11',    [0, 3, 7, 10, 18]],
        ['m7b9',     [0, 3, 7, 10, 13]],
        ['m9b5',     [0, 3, 6, 10, 14]],
        ['m7b5',     [0, 3, 6, 10]],
        ['mmaj9',    [0, 3, 7, 11, 14]],
        ['maj13',    [0, 4, 11, 14, 21]],
        ['maj11',    [0, 4, 7, 11, 17]],
        ['m13',      [0, 3, 10, 14, 21]],
        ['m11',      [0, 3, 7, 10, 17]],
        ['7b9',      [0, 4, 7, 10, 13]],
        ['7#9',      [0, 4, 7, 10, 15]],
        ['7b5',      [0, 4, 6, 10]],
        ['7#5',      [0, 4, 8, 10]],
        ['7#11',     [0, 4, 10, 18]],
        ['7b13',     [0, 4, 10, 20]],
        ['7alt',     [0, 4, 10, 13, 15]],
        ['9sus4',    [0, 5, 7, 10, 14]],
        ['13',       [0, 4, 10, 14, 21]],
        ['11',       [0, 5, 7, 10, 14]],
        ['69',       [0, 4, 7, 9, 14]],
        ['m69',      [0, 3, 7, 9, 14]],
        ['maj9',     [0, 4, 7, 11, 14]],
        ['maj7',     [0, 4, 7, 11]],
        ['madd9',    [0, 3, 7, 14]],
        ['add9',     [0, 4, 7, 14]],
        ['dim7',     [0, 3, 6, 9]],
        ['sus2',     [0, 2, 7]],
        ['sus4',     [0, 5, 7]],
        ['7sus4',    [0, 5, 7, 10]],
        ['mmaj7',    [0, 3, 7, 11]],
        ['m9',       [0, 3, 7, 10, 14]],
        ['m7',       [0, 3, 7, 10]],
        ['m6',       [0, 3, 7, 9]],
        ['dim',      [0, 3, 6]],
        ['aug',      [0, 4, 8]],
        ['ø',        [0, 3, 6, 10]],
        ['9',        [0, 4, 7, 10, 14]],
        ['7',        [0, 4, 7, 10]],
        ['6',        [0, 4, 7, 9]],
        ['5',        [0, 7]],
        ['min',      [0, 3, 7]],
        ['m',        [0, 3, 7]],
        ['maj',      [0, 4, 7]],
        ['',         [0, 4, 7]]
    ];

    const SCALE_PATTERNS = {
        major:      [0, 2, 4, 5, 7, 9, 11],
        minor:      [0, 2, 3, 5, 7, 8, 10],
        lydian:     [0, 2, 4, 6, 7, 9, 11],
        dorian:     [0, 2, 3, 5, 7, 9, 10],
        pentatonic: [0, 2, 4, 7, 9],
        hirajoshi:  [0, 2, 3, 7, 8]
    };

    const PRESET_PROGRESSIONS = [
        {
            id: 'cinematic',
            name: 'Cinematic',
            chordsText: 'G B C Cm',
            chords: ['G', 'B', 'C', 'Cm'],
            voices: [
                [71, 67, 62, 59, 43],
                [71, 66, 63, 59, 47],
                [72, 67, 64, 60, 48],
                [72, 67, 63, 60, 48]
            ]
        },
        {
            id: 'pop',
            name: 'Pop',
            chordsText: 'Dm G C Am',
            chords: ['Dm', 'G', 'C', 'Am'],
            voices: [
                [74, 69, 65, 62, 50],
                [74, 71, 67, 62, 43],
                [76, 72, 67, 60, 48],
                [76, 72, 69, 60, 45]
            ]
        },
        {
            id: 'anthem',
            name: 'Anthem',
            chordsText: 'Em C G D',
            chords: ['Em', 'C', 'G', 'D'],
            voices: [
                [71, 67, 64, 59, 52],
                [72, 67, 64, 60, 48],
                [71, 67, 62, 59, 43],
                [74, 69, 66, 62, 38]
            ]
        },
        {
            id: 'alpine',
            name: 'Alpine Lydian',
            chordsText: 'Cmaj9 D/C Bm7 Em9',
            chords: ['Cmaj9', 'D/C', 'Bm7', 'Em9'],
            voices: null // berechnet via Voice-Leading
        }
    ];

    function midiToFreq(midi) {
        return 440 * Math.pow(2, (midi - 69) / 12);
    }

    function midiToNoteName(midi, preferFlat) {
        const rounded = Math.round(midi);
        const pc = ((rounded % 12) + 12) % 12;
        const oct = Math.floor(rounded / 12) - 1;
        const table = preferFlat ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
        return `${table[pc]}${oct}`;
    }

    function parseNotePrefix(str) {
        const match = /^([A-Ga-g])([#b♭♯]?)/.exec(str);
        if (!match) return null;
        let pc = NOTE_BASE[match[1].toUpperCase()];
        if (match[2] === '#' || match[2] === '♯') pc += 1;
        if (match[2] === 'b' || match[2] === '♭') pc -= 1;
        return [((pc % 12) + 12) % 12, str.slice(match[0].length)];
    }

    function parseChordSymbol(rawSymbol) {
        const symbol = String(rawSymbol || '').trim();
        if (!symbol) return null;

        const rootParsed = parseNotePrefix(symbol);
        if (!rootParsed) return null;

        const rootPc = rootParsed[0];
        let quality = rootParsed[1];
        let bassPc = rootPc;

        const slashIdx = quality.lastIndexOf('/');
        if (slashIdx >= 0) {
            const bassParsed = parseNotePrefix(quality.slice(slashIdx + 1));
            if (!bassParsed || bassParsed[1] !== '') return null;
            bassPc = bassParsed[0];
            quality = quality.slice(0, slashIdx);
        }

        const normQuality = quality
            .replace(/[(),]/g, '')
            .replace(/♭/g, 'b')
            .replace(/♯/g, '#')
            .replace(/^min(?=maj)/, 'm')
            .replace(/^-/, 'm')
            .replace(/^M7/, 'maj7')
            .replace(/^Δ/, 'maj')
            .replace(/^6\/9$/, '69');

        const found = CHORD_FORMULAS.find(([q]) => q === normQuality);
        if (!found) return null;

        const pcs = found[1].map(interval => (rootPc + interval) % 12);
        return { symbol, root: rootPc, bass: bassPc, pcs };
    }

    function parseProgression(inputText) {
        const tokens = String(inputText || '')
            .split(/[\s,|–—−]+/)
            .filter(t => t && !/^-+$/.test(t));
        const chords = [];
        const invalid = [];

        for (const token of tokens) {
            const parsed = parseChordSymbol(token);
            if (parsed) chords.push(parsed);
            else invalid.push(token);
        }
        return { chords, invalid };
    }

    function combinations(arr, k, start, current, out) {
        if (current.length === k) {
            out.push(current.slice());
            return out;
        }
        for (let i = start; i < arr.length; i++) {
            current.push(arr[i]);
            combinations(arr, k, i + 1, current, out);
            current.pop();
        }
        return out;
    }

    /**
     * Berechnet glattes 5-stimmiges Voice-Leading:
     * Rückgabe pro Akkord: [top, upperMid, lowerMid, innerLow, bass] (absteigend sortiert)
     */
    function voiceProgression(parsedChords) {
        if (!Array.isArray(parsedChords) || parsedChords.length === 0) return [];

        let prevUpper = [60, 63, 67, 72];
        let prevBass = 48;

        return parsedChords.map(chord => {
            let requiredPcs = [...new Set(chord.pcs)];
            if (requiredPcs.length > 4) {
                const fifthPc = (chord.root + 7) % 12;
                requiredPcs = requiredPcs.filter(pc => pc !== fifthPc).slice(0, 4);
            }

            const candidates = [];
            for (let m = 58; m <= 76; m++) {
                if (chord.pcs.includes(m % 12)) candidates.push(m);
            }

            let bestUpper = prevUpper;
            let bestCost = Infinity;
            const combos = combinations(candidates, 4, 0, [], []);

            for (const combo of combos) {
                if (!requiredPcs.every(pc => combo.some(note => note % 12 === pc))) continue;
                let cost = combo.reduce((sum, note, idx) => sum + Math.abs(note - prevUpper[idx]), 0);
                if (combo[3] - combo[0] > 16) cost += 6;
                if (cost < bestCost) {
                    bestCost = cost;
                    bestUpper = combo;
                }
            }

            // Fallback, falls ein Power-Chord o.ä. weniger als 4 Kandidaten in 58..76 hat
            if (bestCost === Infinity && candidates.length > 0) {
                bestUpper = [
                    candidates[0],
                    candidates[Math.min(1, candidates.length - 1)],
                    candidates[Math.min(2, candidates.length - 1)],
                    candidates[candidates.length - 1]
                ].sort((a, b) => a - b);
            }

            let bass = 41 + ((chord.bass - 5 + 12) % 12);
            if (Math.abs(bass - 12 - prevBass) < Math.abs(bass - prevBass) && bass - 12 >= 36) {
                bass -= 12;
            }

            prevUpper = bestUpper;
            prevBass = bass;

            // Konvention wie im Prism Visualiser: Index 0 = höchste Stimme, Index 4 = Bass
            return [bestUpper[3], bestUpper[2], bestUpper[1], bestUpper[0], bass];
        });
    }

    function getArrayMinMax(arr) {
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < arr.length; i++) {
            const v = arr[i];
            if (v < min) min = v;
            if (v > max) max = v;
        }
        return { min, max };
    }

    /**
     * Wandelt eine Landschafts-Horizontkurve (kurve_y) in eine mehrstimmige Prism-Progression um.
     * In Bildkoordinaten ist kleineres Y = höherer Berg (Gipfel), größeres Y = tieferes Tal.
     */
    function fromPanoramaCurve(kurveY, options) {
        const opts = options || {};
        const scaleName = opts.scale && SCALE_PATTERNS[opts.scale] ? opts.scale : 'lydian';
        const segments = Math.max(2, Math.min(16, parseInt(opts.segments, 10) || 4));
        const rootOffset = Number.isFinite(opts.rootMidiOffset) ? opts.rootMidiOffset : 0; // 0 = C

        const raw = Array.isArray(kurveY) ? kurveY : [];
        const ys = raw
            .map(pt => (typeof pt === 'number' ? pt : (pt && Number.isFinite(pt.y) ? pt.y : NaN)))
            .filter(Number.isFinite);

        if (ys.length < 4) {
            return buildFromText('Cmaj9 D/C Bm7 Em9');
        }

        const { min: minY, max: maxY } = getArrayMinMax(ys);
        const span = (maxY - minY) || 1;
        const scale = SCALE_PATTERNS[scaleName];

        const chordEntries = [];
        const segSize = ys.length / segments;

        for (let s = 0; s < segments; s++) {
            const start = Math.floor(s * segSize);
            const end = Math.max(start + 1, Math.floor((s + 1) * segSize));
            const slice = ys.slice(start, end);

            // Gipfelhöhe invertieren (kleines Y = hohe Erhebung)
            let sumY = 0;
            let peakY = Infinity;
            for (let j = 0; j < slice.length; j++) {
                sumY += slice[j];
                if (slice[j] < peakY) peakY = slice[j];
            }
            const avgY = sumY / slice.length;
            const relAvg = Math.max(0, Math.min(1, (maxY - avgY) / span));
            const relPeak = Math.max(0, Math.min(1, (maxY - peakY) / span));

            // Skalenstufe aus der mittleren Erhebung ableiten
            const degreeIdx = Math.min(scale.length - 1, Math.floor(relAvg * scale.length));
            const rootPc = (rootOffset + scale[degreeIdx]) % 12;

            // Diatonischen Vierklang (1, 3, 5, 7/9) in der gewählten Skala bilden
            const deg = offset => scale[(degreeIdx + offset) % scale.length];
            const pcs = [
                rootPc,
                (rootOffset + deg(1)) % 12,
                (rootOffset + deg(2)) % 12,
                (rootOffset + deg(relPeak > 0.65 ? 4 : 3)) % 12
            ];

            // Akkord-Label für HUD lesbar formatieren
            const rootLabel = NOTE_NAMES_SHARP[rootPc].replace('♯', '#');
            let suffix = '';
            if (scaleName === 'pentatonic' || scaleName === 'hirajoshi') {
                suffix = relPeak > 0.65 ? 'add9' : 'sus';
            } else {
                const dia3 = (scale[(degreeIdx + 2) % scale.length] - scale[degreeIdx] + 12) % 12;
                const dia5 = (scale[(degreeIdx + 4) % scale.length] - scale[degreeIdx] + 12) % 12;
                const dia7 = (scale[(degreeIdx + 6) % scale.length] - scale[degreeIdx] + 12) % 12;
                const dPcs = [
                    rootPc,
                    (rootOffset + scale[(degreeIdx + 2) % scale.length]) % 12,
                    (rootOffset + scale[(degreeIdx + 4) % scale.length]) % 12,
                    (rootOffset + scale[(degreeIdx + 6) % scale.length]) % 12
                ];
                pcs.splice(0, pcs.length, ...dPcs);

                if (dia3 === 3 && dia5 === 6) suffix = 'm7b5';
                else if (dia3 === 3) suffix = (dia7 === 10) ? 'm7' : 'm';
                else if (dia3 === 4 && dia7 === 11) suffix = (relPeak > 0.7) ? 'maj9' : 'maj7';
                else if (dia3 === 4 && dia7 === 10) suffix = '7';
                else suffix = '';
            }

            chordEntries.push({
                symbol: `${rootLabel}${suffix}`,
                root: rootPc,
                bass: rootPc,
                pcs: [...new Set(pcs)]
            });
        }

        const voices = voiceProgression(chordEntries);
        return {
            chords: chordEntries.map(c => c.symbol),
            voices,
            invalid: [],
            source: 'panorama'
        };
    }

    function clamp(val, min, max) {
        return Math.max(min, Math.min(max, val));
    }

    /**
     * Extrahiert ein reines Zahlen-Array aus verschiedenen Panorama-/Relief-Datenformaten:
     * - number[]
     * - Array<{ y, rawY }>
     * - Objekt mit .kurve_y oder .kurve_y_array (Array oder JSON-String)
     */
    function extractCurveArray(datenOrCurve) {
        if (datenOrCurve === null || datenOrCurve === undefined) return [];

        let target = datenOrCurve;
        if (typeof target === 'string') {
            try {
                target = JSON.parse(target);
            } catch (_) {
                return [];
            }
        }

        if (!Array.isArray(target) && typeof target === 'object') {
            if (target.is_relief && target.kurve_y_array !== undefined && target.kurve_y_array !== null) {
                return extractCurveArray(target.kurve_y_array);
            }
            if (target.kurve_y !== undefined && target.kurve_y !== null) {
                return extractCurveArray(target.kurve_y);
            }
            if (target.kurve_y_array !== undefined && target.kurve_y_array !== null) {
                return extractCurveArray(target.kurve_y_array);
            }
            return [];
        }

        if (!Array.isArray(target)) return [];

        const out = [];
        for (let i = 0; i < target.length; i++) {
            const pt = target[i];
            if (typeof pt === 'number') {
                if (Number.isFinite(pt)) out.push(pt);
            } else if (pt && typeof pt === 'object') {
                if (pt.y !== undefined && Number.isFinite(Number(pt.y))) {
                    out.push(Number(pt.y));
                } else if (pt.rawY !== undefined && Number.isFinite(Number(pt.rawY))) {
                    out.push(Number(pt.rawY));
                }
            }
        }
        return out;
    }

    /**
     * Lokaler Peak/Valley-Detektor als Fallback, falls window.findePunkte nicht geladen ist.
     * Konvention wie audio.js: kleines Y = Gipfel (hoehe 100), großes Y = Tal (hoehe 0).
     */
    function detectLocalPoints(kurve, maxAnzahl, minAbstand, sensibilitaet, typ) {
        if (!Array.isArray(kurve) || kurve.length < 3 || maxAnzahl <= 0) return [];
        const sens = Math.max(0, parseInt(sensibilitaet, 10) || 0);
        const radius = Math.min(8, Math.floor(sens / 2));
        const smoothed = (radius > 0 && kurve.length >= radius * 2 + 3)
            ? kurve.map((_, i) => {
                const lo = Math.max(0, i - radius);
                const hi = Math.min(kurve.length - 1, i + radius);
                let sum = 0;
                for (let k = lo; k <= hi; k++) sum += kurve[k];
                return sum / (hi - lo + 1);
            })
            : kurve;
        const windowRange = Math.max(1, Math.min(Math.floor((smoothed.length - 1) / 2), sens + 2));
        const { min: minY, max: maxY } = getArrayMinMax(kurve);
        const span = (maxY - minY) || 1;
        const rawSp = Math.max(0, Number(minAbstand) || 0);
        const spacing = rawSp > 0 ? Math.max(1, Math.round((rawSp / 2500) * kurve.length)) : 1;

        const candidates = [];
        for (let i = windowRange; i < smoothed.length - windowRange; i++) {
            let isPeak = true;
            let isValley = true;
            const v = smoothed[i];
            for (let j = 1; j <= windowRange; j++) {
                if (v > smoothed[i - j] || v > smoothed[i + j]) isPeak = false;
                if (v < smoothed[i - j] || v < smoothed[i + j]) isValley = false;
            }
            if (isPeak && i > 0 && v === smoothed[i - 1]) isPeak = false;
            if (isValley && i > 0 && v === smoothed[i - 1]) isValley = false;
            if ((typ === 'gipfel' && isPeak) || (typ === 'tal' && isValley)) {
                const isPk = typ === 'gipfel';
                let leftCol = v;
                let rightCol = v;
                for (let k = i - 1; k >= 0; k--) {
                    if (isPk ? (smoothed[k] < v) : (smoothed[k] > v)) break;
                    if (isPk ? (smoothed[k] > leftCol) : (smoothed[k] < leftCol)) leftCol = smoothed[k];
                }
                for (let k = i + 1; k < smoothed.length; k++) {
                    if (isPk ? (smoothed[k] < v) : (smoothed[k] > v)) break;
                    if (isPk ? (smoothed[k] > rightCol) : (smoothed[k] < rightCol)) rightCol = smoothed[k];
                }
                const keyCol = isPk ? Math.min(leftCol, rightCol) : Math.max(leftCol, rightCol);
                const prom = Math.max(0, ((isPk ? (keyCol - v) : (v - keyCol)) / span) * 100);
                const hoehe = ((maxY - kurve[i]) / span) * 100;
                candidates.push({ x: i, y: kurve[i], hoehe, prominence: prom });
            }
        }

        candidates.sort((a, b) => {
            const dp = b.prominence - a.prominence;
            if (Math.abs(dp) > 0.05) return dp;
            return typ === 'gipfel' ? (b.hoehe - a.hoehe) : (a.hoehe - b.hoehe);
        });

        const filtered = [];
        for (const p of candidates) {
            if (filtered.some(f => Math.abs(p.x - f.x) < spacing)) continue;
            filtered.push(p);
            if (filtered.length >= maxAnzahl) break;
        }
        return filtered;
    }

    function capAnchorsSpatially(points, kurveLen, maxAnchors) {
        if (points.length <= maxAnchors) return points.slice();
        const cap = Math.max(2, maxAnchors);
        const spanX = Math.max(1, kurveLen - 1);
        const bins = Array.from({ length: cap }, () => []);

        points.forEach((pt, idx) => {
            const binIdx = Math.min(cap - 1, Math.max(0, Math.floor((pt.x / spanX) * cap)));
            bins[binIdx].push({ pt, idx });
        });

        const prominence = pt => (pt.kind === 'peak' ? pt.hoehe : (100 - pt.hoehe));
        const chosenIndices = new Set();

        for (let b = 0; b < cap; b++) {
            if (bins[b].length > 0) {
                bins[b].sort((a, c) => prominence(c.pt) - prominence(a.pt));
                chosenIndices.add(bins[b][0].idx);
            }
        }

        if (chosenIndices.size < cap) {
            const remaining = points
                .map((pt, idx) => ({ pt, idx }))
                .filter(item => !chosenIndices.has(item.idx))
                .sort((a, c) => prominence(c.pt) - prominence(a.pt));
            for (const item of remaining) {
                if (chosenIndices.size >= cap) break;
                chosenIndices.add(item.idx);
            }
        }

        return Array.from(chosenIndices)
            .sort((a, b) => a - b)
            .map(idx => points[idx]);
    }

    function sampleSegmentAnchors(kurve, numSegments) {
        const len = kurve.length;
        if (len === 0) return [];
        const { min: minY, max: maxY } = getArrayMinMax(kurve);
        const span = (maxY - minY) || 1;
        const count = Math.max(2, numSegments || 4);
        const out = [];

        for (let s = 0; s < count; s++) {
            const start = Math.floor((s * len) / count);
            const end = Math.max(start + 1, Math.floor(((s + 1) * len) / count));
            let bestIdx = Math.min(len - 1, Math.floor((start + end - 1) / 2));
            let segMin = Infinity;
            let segMax = -Infinity;
            let segMinIdx = bestIdx;
            let segMaxIdx = bestIdx;
            for (let i = start; i < end; i++) {
                if (kurve[i] < segMin) { segMin = kurve[i]; segMinIdx = i; }
                if (kurve[i] > segMax) { segMax = kurve[i]; segMaxIdx = i; }
            }
            const peakHoehe = ((maxY - segMin) / span) * 100;
            const valleyHoehe = ((maxY - segMax) / span) * 100;
            const pickPeak = (100 - valleyHoehe) <= peakHoehe;
            bestIdx = pickPeak ? segMinIdx : segMaxIdx;
            const y = kurve[bestIdx];
            const hoehe = ((maxY - y) / span) * 100;
            out.push({
                x: bestIdx,
                y,
                hoehe,
                kind: hoehe >= 50 ? 'peak' : 'valley'
            });
        }
        return out;
    }

    function resolveAnchorChord(hoehe, kind, settings, prevSymbol) {
        const scaleName = settings.scale && SCALE_PATTERNS[settings.scale] ? settings.scale : 'lydian';
        const scale = SCALE_PATTERNS[scaleName];
        const range = clamp(Number.isFinite(Number(settings.range)) ? Number(settings.range) : 100, 0, 100);
        const mutation = clamp(Number.isFinite(Number(settings.mutation)) ? Number(settings.mutation) : 1.0, 0, 3);
        const rootOffset = Number.isFinite(Number(settings.rootMidiOffset)) ? Number(settings.rootMidiOffset) : 0;

        const h01 = clamp((hoehe / 100) * (range / 100), 0, 1);
        let degreeIdx = 0;
        if (mutation > 0.05) {
            if (mutation <= 1.0) {
                degreeIdx = Math.min(scale.length - 1, Math.floor(h01 * scale.length * (0.4 + 0.6 * mutation)));
            } else {
                degreeIdx = Math.floor(h01 * scale.length * mutation) % scale.length;
            }
        }

        const buildSymbolForDegree = degIdx => {
            const dia3 = scale.length >= 7
                ? (scale[(degIdx + 2) % scale.length] - scale[degIdx] + 12) % 12
                : 4;
            const isFlatHorizon = Boolean(settings && settings.isFlatHorizon);
            let suffix;
            if (kind === 'peak') {
                if (!isFlatHorizon && (hoehe >= 78 || (mutation >= 1.25 && hoehe >= 55))) {
                    suffix = 'maj9';
                } else if (hoehe >= 55) {
                    suffix = (scaleName === 'pentatonic' || scaleName === 'hirajoshi') ? 'add9' : 'maj7';
                } else if (hoehe >= 35) {
                    suffix = 'add9';
                } else {
                    suffix = 'sus2';
                }
            } else {
                if (dia3 === 4 && hoehe >= 30 && mutation >= 0.8) {
                    suffix = '7';
                } else if (!isFlatHorizon && hoehe <= 20 && mutation >= 0.9) {
                    suffix = 'm9';
                } else if (hoehe <= 50) {
                    suffix = 'm7';
                } else {
                    suffix = 'm';
                }
            }
            const rootPc = ((rootOffset + scale[degIdx]) % 12 + 12) % 12;
            const rootLabel = NOTE_NAMES_SHARP[rootPc].replace('♯', '#');
            return `${rootLabel}${suffix}`;
        };

        let symbol = buildSymbolForDegree(degreeIdx);
        if (prevSymbol && symbol === prevSymbol && range >= 20 && mutation >= 0.5 && scale.length > 1) {
            const nudged = (degreeIdx + (kind === 'peak' ? 1 : scale.length - 1)) % scale.length;
            symbol = buildSymbolForDegree(nudged);
        }

        const parsed = parseChordSymbol(symbol) || parseChordSymbol('Cmaj7');
        return parsed;
    }

    function applyOctaveShift(voices, oktaven) {
        const oct = Number.isFinite(Number(oktaven)) ? Number(oktaven) : 4;
        const shift = Math.round(clamp(oct - 4, -2, 2)) * 12;
        if (shift === 0) return voices;
        return voices.map(chordVoices =>
            chordVoices.map((midi, idx) => {
                const minM = idx === 4 ? 28 : 44;
                const maxM = idx === 4 ? 64 : 92;
                let shifted = midi + shift;
                while (shifted < minM) shifted += 12;
                while (shifted > maxM) shifted -= 12;
                return shifted;
            })
        );
    }

    function interpolateLatLng(extra, xNorm) {
        if (extra && extra.geoLine && extra.geoLine.start && extra.geoLine.end) {
            const sLat = Number(extra.geoLine.start.lat);
            const sLng = Number(extra.geoLine.start.lng);
            const eLat = Number(extra.geoLine.end.lat);
            const eLng = Number(extra.geoLine.end.lng);
            if (Number.isFinite(sLat) && Number.isFinite(sLng) && Number.isFinite(eLat) && Number.isFinite(eLng)) {
                return {
                    lat: sLat + (eLat - sLat) * xNorm,
                    lng: sLng + (eLng - sLng) * xNorm
                };
            }
        }
        if (extra && Number.isFinite(Number(extra.lat)) && Number.isFinite(Number(extra.lng))) {
            return { lat: Number(extra.lat), lng: Number(extra.lng) };
        }
        return null;
    }

    /**
     * Erzeugt aus Panorama-/Reliefdaten und den Synth-Einstellungen (peaks, valleys, spacing, ...)
     * eine diatonische Akkordprogression inklusive räumlich verorteter Ankerpunkte.
     */
    function fromLandscapeData(datenOrCurve, synthSettings, extra) {
        const s = Object.assign({
            peaks: 4,
            valleys: 2,
            spacing: 35,
            sensibilitaet: 0,
            gridLines: 0,
            scale: 'lydian',
            oktaven: 4,
            range: 100,
            mutation: 1.0
        }, synthSettings || {});
        const ex = extra || {};
        const maxAnchors = Math.max(2, parseInt(ex.maxAnchors, 10) || 24);

        const kurve = extractCurveArray(datenOrCurve);
        if (kurve.length === 0) {
            const fallback = buildFromText('Cmaj9 D/C Bm7 Em9');
            const anchors = fallback.chords.map((chord, idx) => {
                const xNorm = fallback.chords.length > 1 ? idx / (fallback.chords.length - 1) : 0.5;
                return {
                    index: idx,
                    x: idx,
                    xNorm,
                    y: 0,
                    hoehe: 50,
                    kind: idx % 2 === 0 ? 'peak' : 'valley',
                    chord,
                    label: chord,
                    latLng: interpolateLatLng(ex, xNorm)
                };
            });
            return {
                chords: fallback.chords,
                voices: applyOctaveShift(fallback.voices, s.oktaven),
                anchors,
                kurve: [],
                source: 'landscape'
            };
        }

        const nPeaks = Number.isFinite(Number(s.peaks)) ? Math.max(0, parseInt(s.peaks, 10)) : 4;
        const nValleys = Number.isFinite(Number(s.valleys)) ? Math.max(0, parseInt(s.valleys, 10)) : 2;
        const spacing = Number.isFinite(Number(s.spacing)) ? Math.max(1, parseInt(s.spacing, 10)) : 35;
        const sens = Number.isFinite(Number(s.sensibilitaet)) ? Math.max(0, parseInt(s.sensibilitaet, 10)) : 0;
        const gridLines = Number.isFinite(Number(s.gridLines)) ? Math.max(0, parseInt(s.gridLines, 10)) : 0;

        const { min: curveMinY, max: curveMaxY } = getArrayMinMax(kurve);
        const curveSpan = Math.max(0, curveMaxY - curveMinY);
        const isFlatHorizon = Boolean(Math.abs(curveMaxY) > 100 && (curveSpan / Math.max(1, Math.abs(curveMaxY))) < 0.04);
        const chordSettings = Object.assign({}, s, { isFlatHorizon });

        let merged = [];
        if (typeof root.findeLandschaftsPunkte === 'function') {
            merged = root.findeLandschaftsPunkte(kurve, {
                peaks: nPeaks,
                valleys: nValleys,
                spacing,
                sensibilitaet: sens
            }).all.map(p => ({ x: p.x, y: p.y, hoehe: p.hoehe, kind: p.kind }));
        } else {
            const pointFinder = (typeof root.findePunkte === 'function') ? root.findePunkte : detectLocalPoints;
            const rawPeaks = nPeaks > 0 ? pointFinder(kurve, nPeaks, spacing, sens, 'gipfel') : [];
            const rawValleys = nValleys > 0 ? pointFinder(kurve, nValleys, spacing, sens, 'tal') : [];
            const scaledSp = Math.max(1, Math.round((spacing / 2500) * kurve.length));
            const seen = [];
            rawPeaks.map(p => ({ x: p.x, y: p.y, hoehe: p.hoehe, kind: 'peak', prominence: p.prominence || p.hoehe }))
                .concat(rawValleys.map(v => ({ x: v.x, y: v.y, hoehe: v.hoehe, kind: 'valley', prominence: v.prominence || (100 - v.hoehe) })))
                .sort((a, b) => b.prominence - a.prominence)
                .forEach(pt => {
                    if (!seen.some(f => Math.abs(pt.x - f.x) < scaledSp)) {
                        seen.push(pt);
                    }
                });
            merged = seen.sort((a, b) => a.x - b.x);
        }

        if (merged.length < 2 && gridLines > 0 && typeof root.findeSchnittpunkte === 'function') {
            const { max: maxY } = getArrayMinMax(kurve);
            const intersections = root.findeSchnittpunkte(kurve, gridLines, maxY > 0 ? maxY : 100);
            if (Array.isArray(intersections) && intersections.length >= 2) {
                merged = intersections
                    .map(pt => ({
                        x: pt.x,
                        y: pt.y,
                        hoehe: pt.hoehe,
                        kind: pt.hoehe >= 50 ? 'peak' : 'valley'
                    }))
                    .sort((a, b) => a.x - b.x);
            }
        }

        if (merged.length < 2) {
            merged = sampleSegmentAnchors(kurve, 4);
        }

        merged = capAnchorsSpatially(merged, kurve.length, maxAnchors);

        const parsedChords = [];
        const anchors = [];
        const spanX = Math.max(1, kurve.length - 1);
        let prevSymbol = null;

        merged.forEach((pt, idx) => {
            const parsed = resolveAnchorChord(pt.hoehe, pt.kind, chordSettings, prevSymbol);
            prevSymbol = parsed.symbol;
            parsedChords.push(parsed);

            const xNorm = kurve.length > 1 ? clamp(pt.x / spanX, 0, 1) : 0.5;
            anchors.push({
                index: idx,
                x: pt.x,
                xNorm,
                y: pt.y,
                hoehe: pt.hoehe,
                kind: pt.kind,
                chord: parsed.symbol,
                label: parsed.symbol,
                latLng: interpolateLatLng(ex, xNorm)
            });
        });

        const voices = applyOctaveShift(voiceProgression(parsedChords), s.oktaven);
        return {
            chords: parsedChords.map(c => c.symbol),
            voices,
            anchors,
            kurve,
            source: 'landscape'
        };
    }

    /**
     * Erzeugt pro Segment in vinylSegments exakt 1 Akkord & Ankerpunkt (100% Abdeckung)
     * inklusive proportionaler Segment-Gewichte (`weights`).
     * Bei leerem `vinylSegments` werden gleichgewichtete Segmente (~600 Punkte/Rille) erzeugt.
     */
    function fromVinylSegments(vinylSegments, vinylArray, synthSettings) {
        const s = Object.assign({
            scale: 'lydian',
            oktaven: 4,
            range: 100,
            mutation: 1.0
        }, synthSettings || {});

        const kurve = extractCurveArray(vinylArray);
        if (kurve.length === 0) {
            const fb = fromLandscapeData(vinylArray, synthSettings, { maxAnchors: 8 });
            const n = Math.max(1, fb.chords.length);
            fb.weights = fb.chords.map(() => 1 / n);
            return fb;
        }

        const totalLen = kurve.length;
        const spanX = Math.max(1, totalLen - 1);
        const { min: globalMinY, max: globalMaxY } = getArrayMinMax(kurve);
        const globalSpan = (globalMaxY - globalMinY) || 1;

        let segList;
        if (Array.isArray(vinylSegments) && vinylSegments.length > 0) {
            segList = vinylSegments;
        } else {
            const segCount = Math.max(4, Math.min(48, Math.round(totalLen / 600)));
            segList = [];
            for (let i = 0; i < segCount; i++) {
                const startIdx = Math.floor((i * totalLen) / segCount);
                const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * totalLen) / segCount));
                segList.push({
                    panoId: null,
                    titel: `Seg ${i + 1}`,
                    lat: null,
                    lng: null,
                    startIdx,
                    endIdx
                });
            }
        }

        const rawAnchors = [];
        let totalCoveredLen = 0;

        for (let sIdx = 0; sIdx < segList.length; sIdx++) {
            const seg = segList[sIdx] || {};
            const startIdx = clamp(Math.floor(Number(seg.startIdx) || 0), 0, totalLen - 1);
            const endIdx = clamp(Math.ceil(Number(seg.endIdx) || totalLen), startIdx + 1, totalLen);
            const segLen = endIdx - startIdx;
            if (segLen <= 0) continue;

            let minLocal = Infinity;
            let maxLocal = -Infinity;
            let minLocalIdx = startIdx;
            let maxLocalIdx = startIdx;
            for (let i = startIdx; i < endIdx; i++) {
                const val = kurve[i];
                if (val < minLocal) { minLocal = val; minLocalIdx = i; }
                if (val > maxLocal) { maxLocal = val; maxLocalIdx = i; }
            }

            const peakHoehe = ((globalMaxY - minLocal) / globalSpan) * 100;
            const valleyHoehe = ((globalMaxY - maxLocal) / globalSpan) * 100;
            const usePeak = peakHoehe >= (100 - valleyHoehe);

            const chosenX = usePeak ? minLocalIdx : maxLocalIdx;
            const chosenY = usePeak ? minLocal : maxLocal;
            const chosenHoehe = usePeak ? peakHoehe : valleyHoehe;
            const kind = usePeak ? 'peak' : 'valley';

            const lat = Number(seg.lat);
            const lng = Number(seg.lng);
            const latLng = (Number.isFinite(lat) && Number.isFinite(lng)) ? { lat, lng } : null;
            const rawTitle = String(seg.titel || seg.panoId || `Pano ${sIdx + 1}`).trim();
            const shortTitle = rawTitle.length > 14 ? rawTitle.slice(0, 13) + '…' : rawTitle;
            const startNorm = totalLen > 1 ? startIdx / spanX : 0;
            const endNorm = totalLen > 1 ? (endIdx - 1) / spanX : 1;

            totalCoveredLen += segLen;
            rawAnchors.push({
                panoId: seg.panoId || null,
                titel: rawTitle,
                shortTitle,
                latLng,
                startNorm,
                endNorm,
                segLen,
                x: chosenX,
                xNorm: totalLen > 1 ? clamp(chosenX / spanX, 0, 1) : 0.5,
                y: chosenY,
                hoehe: chosenHoehe,
                kind
            });
        }

        if (rawAnchors.length === 0) {
            const fb = fromLandscapeData(kurve, synthSettings, { maxAnchors: 8 });
            const n = Math.max(1, fb.chords.length);
            fb.weights = fb.chords.map(() => 1 / n);
            return fb;
        }

        const parsedChords = [];
        const anchors = [];
        const weights = [];
        let prevSymbol = null;

        rawAnchors.forEach((item, idx) => {
            const weight = totalCoveredLen > 0
                ? (item.segLen / totalCoveredLen)
                : (1 / rawAnchors.length);
            const parsed = resolveAnchorChord(item.hoehe, item.kind, s, prevSymbol);
            prevSymbol = parsed.symbol;
            parsedChords.push(parsed);
            weights.push(weight);
            anchors.push({
                index: idx,
                panoId: item.panoId,
                titel: item.titel,
                latLng: item.latLng,
                startNorm: item.startNorm,
                endNorm: item.endNorm,
                x: item.x,
                xNorm: item.xNorm,
                y: item.y,
                hoehe: item.hoehe,
                kind: item.kind,
                weight,
                chord: parsed.symbol,
                label: `${item.shortTitle} · ${parsed.symbol}`
            });
        });

        const voices = applyOctaveShift(voiceProgression(parsedChords), s.oktaven);
        return {
            chords: parsedChords.map(c => c.symbol),
            voices,
            weights,
            anchors,
            kurve,
            source: 'vinyl'
        };
    }

    function buildFromText(inputText) {
        const { chords, invalid } = parseProgression(inputText);
        if (chords.length === 0) {
            return { chords: [], voices: [], invalid, source: 'chords' };
        }
        return {
            chords: chords.map(c => c.symbol),
            voices: voiceProgression(chords),
            invalid,
            source: 'chords'
        };
    }

    function getPreset(id) {
        const preset = PRESET_PROGRESSIONS.find(p => p.id === id) || PRESET_PROGRESSIONS[0];
        if (preset.voices) {
            return {
                id: preset.id,
                name: preset.name,
                chordsText: preset.chordsText,
                chords: preset.chords.slice(),
                voices: preset.voices.map(v => v.slice()),
                invalid: [],
                source: 'preset'
            };
        }
        const built = buildFromText(preset.chordsText);
        return {
            id: preset.id,
            name: preset.name,
            chordsText: preset.chordsText,
            chords: built.chords,
            voices: built.voices,
            invalid: built.invalid,
            source: 'preset'
        };
    }

    /**
     * Berechnet gewichtete Startzeiten und Dauern für `chordCount` Akkorde über `totalDurationSec`.
     */
    function computeTimeline(chordCount, totalDurationSec, weights) {
        const count = Math.max(1, parseInt(chordCount, 10) || 1);
        const totalDuration = Math.max(0.05, Number(totalDurationSec) || count);
        let normWeights;
        if (Array.isArray(weights) && weights.length === count) {
            const clean = weights.map(w => (Number.isFinite(Number(w)) && Number(w) > 0) ? Number(w) : (1 / count));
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

    /**
     * Smoothstep-Interpolation für eine einzelne Stimme zu Zeitpunkt `timeSec`.
     * Unterstützt optional gewichtete Akkord-Dauern über `timeline` ({ chordStarts, chordDurations, totalDuration }).
     */
    function sampleVoiceMidi(voices, voiceIdx, timeSec, secondsPerChord, timeline) {
        const count = voices.length;
        if (!count || secondsPerChord <= 0) return 60;

        if (timeline && Array.isArray(timeline.chordStarts) && timeline.chordStarts.length === count && timeline.totalDuration > 0) {
            const totalLoop = timeline.totalDuration;
            const wrapped = ((timeSec % totalLoop) + totalLoop) % totalLoop;
            let lo = 0;
            let hi = count - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (timeline.chordStarts[mid] <= wrapped) lo = mid;
                else hi = mid - 1;
            }
            const chordIdx = lo;
            const nextIdx = (chordIdx + 1) % count;
            const currentNote = (voices[chordIdx] && voices[chordIdx][voiceIdx] !== undefined) ? voices[chordIdx][voiceIdx] : 60;
            const nextNote = (voices[nextIdx] && voices[nextIdx][voiceIdx] !== undefined) ? voices[nextIdx][voiceIdx] : currentNote;

            const dur = Math.max(0.01, (timeline.chordDurations && timeline.chordDurations[chordIdx]) || secondsPerChord);
            const localT = Math.max(0, wrapped - timeline.chordStarts[chordIdx]);
            const glideDuration = Math.min(dur * 0.4, 0.9);
            const glideStart = dur - glideDuration;
            if (localT < glideStart || glideDuration <= 0) {
                return currentNote;
            }
            const h = Math.max(0, Math.min(1, (localT - glideStart) / glideDuration));
            const smooth = h * h * (3 - 2 * h);
            return currentNote + (nextNote - currentNote) * smooth;
        }

        const totalLoop = secondsPerChord * count;
        const wrapped = ((timeSec % totalLoop) + totalLoop) % totalLoop;
        const chordIdx = Math.floor(wrapped / secondsPerChord);
        const nextIdx = (chordIdx + 1) % count;

        const currentNote = (voices[chordIdx] && voices[chordIdx][voiceIdx] !== undefined) ? voices[chordIdx][voiceIdx] : 60;
        const nextNote = (voices[nextIdx] && voices[nextIdx][voiceIdx] !== undefined) ? voices[nextIdx][voiceIdx] : currentNote;

        const localT = wrapped % secondsPerChord;
        const glideDuration = Math.min(secondsPerChord * 0.4, 0.9);
        const glideStart = secondsPerChord - glideDuration;

        if (localT < glideStart || glideDuration <= 0) {
            return currentNote;
        }
        const h = Math.max(0, Math.min(1, (localT - glideStart) / glideDuration));
        const smooth = h * h * (3 - 2 * h);
        return currentNote + (nextNote - currentNote) * smooth;
    }

    root.PrismChordEngine = {
        PRESETS: PRESET_PROGRESSIONS.map(p => ({ id: p.id, name: p.name, chordsText: p.chordsText })),
        midiToFreq,
        midiToNoteName,
        parseChordSymbol,
        parseProgression,
        voiceProgression,
        buildFromText,
        fromPanoramaCurve,
        extractCurveArray,
        fromLandscapeData,
        fromVinylSegments,
        computeTimeline,
        getPreset,
        sampleVoiceMidi
    };
})(window);
