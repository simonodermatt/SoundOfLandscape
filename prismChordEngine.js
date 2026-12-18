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

        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const span = (maxY - minY) || 1;
        const scale = SCALE_PATTERNS[scaleName];

        const chordEntries = [];
        const segSize = ys.length / segments;

        for (let s = 0; s < segments; s++) {
            const start = Math.floor(s * segSize);
            const end = Math.max(start + 1, Math.floor((s + 1) * segSize));
            const slice = ys.slice(start, end);

            // Gipfelhöhe invertieren (kleines Y = hohe Erhebung)
            const avgY = slice.reduce((a, b) => a + b, 0) / slice.length;
            const peakY = Math.min(...slice);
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
     * Smoothstep-Interpolation für eine einzelne Stimme zu Zeitpunkt `timeSec`.
     */
    function sampleVoiceMidi(voices, voiceIdx, timeSec, secondsPerChord) {
        const count = voices.length;
        if (!count || secondsPerChord <= 0) return 60;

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
        getPreset,
        sampleVoiceMidi
    };
})(window);
