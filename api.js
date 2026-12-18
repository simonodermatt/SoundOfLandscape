// api.js - Datenverwaltung, Netzwerk und Nutzer (Supabase REST)
if (!window.currentLang) window.currentLang = 'de';
window.panoramenDaten = [];
window.activeSynth = {}; 
window.panoDataCache = {}; 
window.currentPresets = []; 

function apiT(key, fallback, vars) {
    if (typeof window.solT === 'function') return window.solT(key, fallback, vars);
    return fallback || key;
}

// Supabase Hilfsfunktionen für URL und Key
function getSupabaseUrl() {
    return (typeof SUPABASE_URL !== 'undefined') ? SUPABASE_URL : (window.SUPABASE_URL || "https://hdwbfkukcmrddrkrghiy.supabase.co");
}

function getSupabaseKey() {
    return (typeof SUPABASE_ANON_KEY !== 'undefined') ? SUPABASE_ANON_KEY : (window.SUPABASE_ANON_KEY || "sb_publishable_rUM-8j5OTgPsKH3XtbD0VQ_cCFM39SO");
}

function escapeHTML(str) {
    if (typeof str !== 'string') return '';
    return str.replace(/[&<>'"]/g, tag => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[tag]));
}

const OFFLINE_PANORAMAS_KEY = 'sol_offline_panoramas_v1';

function isBrowserOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function saveOfflineJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
}

function readOfflineJson(key) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

function guardOfflineWrite(actionKey, fallbackLabel) {
    if (!isBrowserOffline()) return false;
    const actionLabel = apiT(actionKey, fallbackLabel);
    alert(apiT('err_offline_write', `Offline-Modus: ${actionLabel} erfordert eine aktive Internetverbindung.`, { action: actionLabel }));
    return true;
}

function getUserId() {
    let id = localStorage.getItem('pano_user_id');
    if (!id) {
        id = 'usr_' + Math.random().toString(36).substr(2, 9) + Date.now();
        localStorage.setItem('pano_user_id', id);
    }
    return id;
}

function getUserName() { return localStorage.getItem('pano_user_name'); }

function setUserName(name) { 
    localStorage.setItem('pano_user_name', name); 
    window.updateUserNameDisplay();
}

window.updateUserNameDisplay = function() {
    let name = getUserName();
    let display = document.getElementById('user-display');
    if (display) {
        display.innerText = name ? `👤 ${name}` : `👤 ${apiT('lbl_guest', 'Gast')}`;
    }
};
window.updateUserDisplay = window.updateUserNameDisplay;

window.changeUserName = function() {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    let current = getUserName() || "";
    let newName = prompt(t.prompt_name_change || "Wie lautet dein (Spitz-)Name?", current);
    if (newName && newName.trim() !== "") {
        setUserName(newName.trim());
    }
};

window.loadPresets = async function(panoId) {
    let container = document.getElementById(`preset-list-${panoId}`);
    if(!container) return;
    container.innerHTML = `<div style='font-size:11px; color:#888;'>${escapeHTML(apiT('lbl_loading_presets', 'Lade Community Presets...'))}</div>`;
    
    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/presets?select=*&pano_id=eq.${encodeURIComponent(panoId)}&order=created_at.desc`, {
            method: 'GET',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        let presets = await res.json();
        
        // Mappe Supabase Attribute auf das bisherige Presets-Format
        window.currentPresets = presets
            .map(p => ({
                ...p,
                preset_id: p.preset_id || p.id,
                timestamp: p.timestamp || p.created_at,
                sensibilitaet: (p.sensibility !== undefined && p.sensibility !== null) ? p.sensibility : (p.sensibilitaet || 0),
                oktaven: (p.octaves !== undefined && p.octaves !== null) ? p.octaves : (p.oktaven || 3),
                gridLines: (p.grid_lines !== undefined && p.grid_lines !== null) ? p.grid_lines : (p.gridLines || 5),
                is_vinyl: (p.is_vinyl === true || p.is_vinyl === 'true' || p.is_vinyl === 'TRUE'),
                vinyl_array: p.vinyl_array || null,
                is_ai: (p.is_ai === true || p.is_ai === 'true' || p.is_ai === 'TRUE'),
                ai_sound: p.ai_sound || null
            }))
            .filter(p => String(p.pano_id) === String(panoId)); 
        
        if (window.currentPresets.length === 0) {
            if (typeof window.syncMasterGain === 'function') window.syncMasterGain();
            container.innerHTML = `<div style='font-size:11px; color:#888;'>${escapeHTML(apiT('lbl_no_presets', 'Noch keine Presets vorhanden.'))}</div>`;
            return;
        }
        if (typeof window.syncMasterGain === 'function') {
            window.syncMasterGain(window.activeSynth[panoId] ? window.activeSynth[panoId].volume : window.currentPresets[0].volume);
        }

        let html = "";
        let myId = getUserId();
        
        window.currentPresets.forEach(p => {
            let isOwner = (myId === p.user_id);
            let timeStr = "";
            
            if (p.timestamp) {
                let d = new Date(p.timestamp);
                if (!isNaN(d.getTime())) {
                    let day = d.getDate().toString().padStart(2, '0');
                    let month = (d.getMonth() + 1).toString().padStart(2, '0');
                    let hours = d.getHours().toString().padStart(2, '0');
                    let mins = d.getMinutes().toString().padStart(2, '0');
                    timeStr = ` - ${day}.${month}.${d.getFullYear()} ${hours}:${mins}`;
                }
            }

            const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
            const jodelBadgeText = t.jodel_badge_label || '⛰ Jodel';
            let jodelBadge = (p.is_ai === true || p.is_ai === 'true' || p.is_ai === 'TRUE')
                ? `<span class="inline-block ml-1.5 px-1.5 py-0.5 text-[9px] font-bold uppercase border border-primary-container/70 text-primary-container bg-cavity-black" title="${escapeHTML(jodelBadgeText)}">${escapeHTML(jodelBadgeText)}</span>`
                : '';

            html += `
            <div class="preset-item">
                <input type="checkbox" class="preset-cb" value="${escapeHTML(p.preset_id)}" aria-label="${escapeHTML(p.preset_name || 'Preset')}">
                <div class="preset-info">
                    <strong>${escapeHTML(p.preset_name || apiT('lbl_unnamed', 'Ohne Namen'))}${jodelBadge}</strong>
                    <span>${escapeHTML(apiT('lbl_by_user', `von ${p.user_name || apiT('lbl_unknown', 'Unbekannt')}`, { user: p.user_name || apiT('lbl_unknown', 'Unbekannt') }))}${timeStr}</span>
                </div>
                ${isOwner ? `<button type="button" onclick="deletePreset('${escapeHTML(p.preset_id)}', '${escapeHTML(panoId)}')" class="del-btn" title="${escapeHTML(apiT('btn_delete_title', 'Löschen'))}">🗑️</button>` : ''}
            </div>`;
        });
        container.innerHTML = html;
    } catch(e) { 
        console.error("loadPresets error:", e);
        if (isBrowserOffline()) {
            container.innerHTML = `<div style='font-size:11px; color:#888;'>${escapeHTML(apiT('lbl_offline_presets', 'Offline — Presets für diesen Standort nicht gecached.'))}</div>`;
        } else {
            container.innerHTML = `<div style='font-size:11px; color:#FF4D4D;'>${escapeHTML(apiT('lbl_err_presets', 'Fehler beim Laden.'))}</div>`;
        }
    }
};

window.loadSelectedPreset = function(panoId) {
    let checkedBoxes = document.querySelectorAll(`#preset-list-${panoId} .preset-cb:checked`);
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    
    if (checkedBoxes.length === 0) {
        alert(t.alert_load_empty || "Bitte markiere ein Preset zum Laden.");
        return;
    }
    if (checkedBoxes.length > 1) {
        alert(t.alert_load_multi || "Zum Laden auf die Regler darf nur EIN Preset markiert sein.");
        return;
    }
    
    let presetId = checkedBoxes[0].value;
    let p = window.currentPresets.find(pr => String(pr.preset_id) === String(presetId) || String(pr.id) === String(presetId));
    
    if (p) {
        const intOr = (val, fb) => (val !== undefined && val !== null && val !== '' && !Number.isNaN(parseInt(val, 10))) ? parseInt(val, 10) : fb;
        const floatOr = (val, fb) => (val !== undefined && val !== null && val !== '' && Number.isFinite(parseFloat(val))) ? parseFloat(val) : fb;

        const rawSens = (p.sensibilitaet !== undefined && p.sensibilitaet !== null) ? p.sensibilitaet : p.sensibility;
        const rawGrid = (p.gridLines !== undefined && p.gridLines !== null) ? p.gridLines : p.grid_lines;
        const rawOct = (p.oktaven !== undefined && p.oktaven !== null) ? p.oktaven : p.octaves;

        // Parse Chimera Jodel JSON early so voiceCharacter & jumpIntensity can be restored cleanly
        let loadedChimeraSeq = null;
        if ((p.is_ai === true || p.is_ai === 'true' || p.is_ai === 'TRUE') && p.ai_sound) {
            try {
                const parsedJodel = typeof p.ai_sound === 'string' ? JSON.parse(p.ai_sound) : p.ai_sound;
                if (parsedJodel && parsedJodel.engine === 'chimera') {
                    loadedChimeraSeq = parsedJodel;
                }
            } catch(e) {
                console.error("Error parsing ai_sound", e);
            }
        }

        const restoredVoice = (loadedChimeraSeq && loadedChimeraSeq.body && Number.isFinite(Number(loadedChimeraSeq.body.female)))
            ? Number(loadedChimeraSeq.body.female)
            : floatOr(p.voiceCharacter, 0.25);
        const restoredJump = (loadedChimeraSeq && Number.isFinite(Number(loadedChimeraSeq.jumpIntensity)))
            ? Number(loadedChimeraSeq.jumpIntensity)
            : floatOr(p.jumpIntensity, 0.7);

        window.activeSynth[panoId] = {
            peaks: intOr(p.peaks, 4),
            valleys: intOr(p.valleys, 2),
            spacing: intOr(p.spacing, 35),
            sensibilitaet: intOr(rawSens, 0),
            gridLines: intOr(rawGrid, 5),
            mode: p.mode ? String(p.mode).trim().toLowerCase() : 'chord',
            scale: p.scale ? String(p.scale).trim().toLowerCase() : 'lydian',
            oktaven: intOr(rawOct, 3),
            range: intOr(p.range, 100),
            wave: p.wave ? String(p.wave).trim().toLowerCase() : 'darkpad',
            volume: (floatOr(p.volume, 0) > 0) ? floatOr(p.volume, 0.7) : 0.7,
            duration: floatOr(p.duration, 5.0),
            attack: floatOr(p.attack, 1.0),
            release: floatOr(p.release, 2.0),
            echo: floatOr(p.echo, 0.3),
            mutation: floatOr(p.mutation, 1.0),
            voiceCharacter: restoredVoice,
            jumpIntensity: restoredJump
        };
        if (typeof window.syncMasterGain === 'function') {
            window.syncMasterGain(window.activeSynth[panoId].volume);
        }
        
        let modeSel = document.getElementById(`sel_mode_${panoId}`);
        if (modeSel) { 
            modeSel.value = window.activeSynth[panoId].mode; 
            modeSel.dispatchEvent(new Event('change'));
        }
        
        let scaleSel = document.getElementById(`sel_scale_${panoId}`);
        if (scaleSel) { 
            scaleSel.value = window.activeSynth[panoId].scale; 
            scaleSel.dispatchEvent(new Event('change'));
        }
        
        let waveSel = document.getElementById(`sel_wave_${panoId}`);
        if (waveSel) { 
            waveSel.value = window.activeSynth[panoId].wave; 
            waveSel.dispatchEvent(new Event('change'));
        }

        const sliderKeys = ['mutation', 'peaks', 'valleys', 'spacing', 'sensibilitaet', 'gridLines', 'oktaven', 'range', 'duration', 'echo', 'attack', 'release', 'volume'];
        sliderKeys.forEach(key => {
            let rangeInput = document.getElementById(`range_${key}_${panoId}`);
            if (rangeInput) {
                rangeInput.value = window.activeSynth[panoId][key];
                rangeInput.dispatchEvent(new Event('input'));
            }
        });

        const voiceInput = document.getElementById(`range_voice_${panoId}`);
        if (voiceInput) {
            voiceInput.value = restoredVoice;
            voiceInput.dispatchEvent(new Event('input'));
        }
        const jumpInput = document.getElementById(`range_jump_${panoId}`);
        if (jumpInput) {
            jumpInput.value = restoredJump;
            jumpInput.dispatchEvent(new Event('input'));
        }

        // Load Chimera Jodel state (DB columns is_ai / ai_sound preserved for schema compatibility)
        let btnJodel = document.getElementById(`btn-jodel-compose-${panoId}`);
        window.panoJodelSequences = window.panoJodelSequences || {};
        window.panoJodelSequences[panoId] = loadedChimeraSeq;
        if (btnJodel) {
            if (loadedChimeraSeq) {
                btnJodel.style.background = "#FF6600";
                btnJodel.style.color = "#1a1a1a";
                if (window.JODEL_ICONS && window.JODEL_ICONS.gen) btnJodel.innerHTML = window.JODEL_ICONS.gen;
            } else {
                btnJodel.style.background = "";
                btnJodel.style.color = "";
            }
        }
    }
};

window.savePreset = async function(panoId) {
    if (guardOfflineWrite('action_save_presets', "Speichern von Presets")) return;
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    let name = getUserName();
    
    if (!name) {
        name = prompt(t.prompt_welcome || "Willkommen! Unter welchem (Spitz-)Namen sollen deine Presets gespeichert werden?");
        if (!name) return;
        setUserName(name);
    }
    
    let msg = (t.prompt_preset_name || "Hallo {name}, wie soll diese Klangeinstellung heissen?").replace('{name}', name);
    let presetName = prompt(msg);
    if (!presetName) return;

    let s = window.activeSynth[panoId] || {};
    let jodelSeq = (window.panoJodelSequences && window.panoJodelSequences[panoId]) ? window.panoJodelSequences[panoId] : null;
    const intOr = (v, fb) => (v !== undefined && v !== null && v !== '' && !Number.isNaN(parseInt(v, 10))) ? parseInt(v, 10) : fb;
    const floatOr = (v, fb) => (v !== undefined && v !== null && v !== '' && Number.isFinite(parseFloat(v))) ? parseFloat(v) : fb;

    let payload = {
        pano_id: String(panoId),
        preset_name: presetName,
        user_name: name,
        user_id: getUserId(),
        peaks: intOr(s.peaks, 4),
        valleys: intOr(s.valleys, 2),
        spacing: intOr(s.spacing, 35),
        sensibility: intOr(s.sensibilitaet !== undefined ? s.sensibilitaet : s.sensibility, 0),
        grid_lines: intOr(s.gridLines !== undefined ? s.gridLines : s.grid_lines, 5),
        mode: s.mode ? String(s.mode).trim().toLowerCase() : 'chord',
        scale: s.scale ? String(s.scale).trim().toLowerCase() : 'lydian',
        octaves: intOr(s.oktaven !== undefined ? s.oktaven : s.octaves, 3),
        range: intOr(s.range, 100),
        wave: s.wave ? String(s.wave).trim().toLowerCase() : 'darkpad',
        volume: floatOr(s.volume, 0.2),
        duration: floatOr(s.duration, 5.0),
        attack: floatOr(s.attack, 1.0),
        release: floatOr(s.release, 2.0),
        echo: floatOr(s.echo, 0.3),
        is_vinyl: false,
        vinyl_array: null,
        is_ai: Boolean(jodelSeq),
        ai_sound: jodelSeq ? JSON.stringify(jodelSeq) : null
    };

    let btn = document.getElementById(`save-btn-${panoId}`);
    if (btn) { btn.innerText = "⧗"; }
    
    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/presets`, { 
            method: 'POST',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`,
                "Content-Type": "application/json",
                "Prefer": "return=representation"
            },
            body: JSON.stringify(payload) 
        });
        
        if (!res.ok) {
            let errText = await res.text();
            throw new Error(`HTTP ${res.status}: ${errText}`);
        }
        
        let successMsg = (t.alert_saved || "Erfolg! '{preset}' wurde gespeichert.").replace('{preset}', presetName);
        alert(successMsg);
        await window.loadPresets(panoId);
    } catch(e) { 
        console.error("savePreset error:", e);
        alert(t.alert_net_error || "Netzwerkfehler beim Speichern."); 
    } finally {
        if (btn) { btn.innerText = "⚑"; }
    }
};

window.deletePreset = async function(presetId, panoId) {
    if (guardOfflineWrite('action_delete_presets', "Löschen von Presets")) return;
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    if(!confirm(t.alert_delete || "Möchtest du dieses Preset wirklich löschen?")) return;
    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/presets?id=eq.${encodeURIComponent(presetId)}&user_id=eq.${encodeURIComponent(getUserId())}`, { 
            method: 'DELETE',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });
        if (!res.ok) {
            let errText = await res.text();
            throw new Error(`HTTP ${res.status}: ${errText}`);
        }
        await window.loadPresets(panoId);
    } catch(e) { 
        console.error("deletePreset error:", e);
        alert(t.alert_delete_error || "Fehler beim Löschen."); 
    }
};

function processPanoramaData(data) {
    if (!Array.isArray(data)) {
        console.error("processPanoramaData erwartet ein Array:", data);
        return;
    }

    // Numerisch sortieren nach Panorama-ID für konsistente Reihenfolge
    data.sort((a, b) => {
        const numA = parseInt(a.id, 10);
        const numB = parseInt(b.id, 10);
        if (!isNaN(numA) && !isNaN(numB)) {
            return numA - numB;
        }
        return String(a.id).localeCompare(String(b.id));
    });

    window.panoramenDaten = data.map(p => {
        let pano = { ...p };
        // Feld-Aliase synchronisieren für lückenlose UI- und Audio-Kompatibilität
        pano.titel = pano.titel || pano.title || "";
        pano.title = pano.title || pano.titel || "";
        pano.datum = pano.datum || pano.date_added || "";
        pano.date_added = pano.date_added || pano.datum || "";
        pano.bildUrl = pano.bildUrl || pano.image_url || "";
        pano.image_url = pano.image_url || pano.bildUrl || "";
        pano.arrayUrl = pano.arrayUrl || pano.array_url || "";
        pano.array_url = pano.array_url || pano.arrayUrl || "";
        if (!pano.position && pano.lat && pano.lng) {
            pano.position = `${pano.lat}, ${pano.lng}`;
        }
        return pano;
    });

    // Cache-Synchronisierung: Veraltete gecachte Relief-Daten invalidieren bzw. aktualisieren
    if (window.panoDataCache) {
        window.panoramenDaten.forEach(pano => {
            if (!pano.id) return;
            const raw = pano.array_url || pano.arrayUrl;
            if (typeof raw === 'object' && raw !== null) {
                window.panoDataCache[pano.id] = raw;
            } else if (typeof raw === 'string') {
                const trimmed = raw.trim();
                if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                    try {
                        window.panoDataCache[pano.id] = JSON.parse(trimmed);
                    } catch(e) {
                        delete window.panoDataCache[pano.id];
                    }
                } else {
                    delete window.panoDataCache[pano.id];
                }
            } else {
                delete window.panoDataCache[pano.id];
            }
        });
    }

    if(window.markerClusterGroup) window.markerClusterGroup.clearLayers();

    window.panoramenDaten.forEach(pano => {
        // Leere Zeilen abfangen
        if (!pano.id) return;

        let coords = [46.8182, 8.2275];
        if (pano.lat && pano.lng && !isNaN(parseFloat(pano.lat)) && !isNaN(parseFloat(pano.lng))) {
            coords = [parseFloat(pano.lat), parseFloat(pano.lng)];
        } else if (pano.position) {
            coords = pano.position.split(',').map(c => parseFloat(c.trim()));
            if (coords.length < 2 || isNaN(coords[0]) || isNaN(coords[1])) {
                coords = [46.8182, 8.2275];
            }
        }

        const marker = L.marker(coords);
        marker.panoId = pano.id;

        marker.on('click', function() {
            window.openPanoModal(pano);
        });

        if(window.markerClusterGroup) window.markerClusterGroup.addLayer(marker);

        const intOr = (v, fb) => (v !== undefined && v !== null && v !== '' && !Number.isNaN(parseInt(v, 10))) ? parseInt(v, 10) : fb;
        const floatOr = (v, fb) => (v !== undefined && v !== null && v !== '' && Number.isFinite(parseFloat(v))) ? parseFloat(v) : fb;
        window.activeSynth[pano.id] = {
            peaks: intOr(pano.peaks, 4),
            valleys: intOr(pano.valleys, 2),
            spacing: intOr(pano.spacing, 35),
            sensibilitaet: intOr(pano.sensibilitaet !== undefined ? pano.sensibilitaet : pano.sensibility, 0),
            gridLines: intOr(pano.gridLines !== undefined ? pano.gridLines : pano.grid_lines, 5),
            mode: pano.mode || 'chord',
            scale: pano.scale || 'lydian',
            oktaven: intOr(pano.oktaven !== undefined ? pano.oktaven : pano.octaves, 3),
            range: intOr(pano.range, 100),
            wave: pano.wave || 'darkpad',
            volume: floatOr(pano.volume, 0.2),
            duration: floatOr(pano.duration, 5.0),
            attack: floatOr(pano.attack, 1.0),
            release: floatOr(pano.release, 2.0),
            echo: floatOr(pano.echo, 0.3),
            mutation: floatOr(pano.mutation, 1.0)
        };
    });

    const countStr = String(window.panoramenDaten.length).padStart(2, '0');
    const teleDataset = document.getElementById('telemetry-dataset');
    if (teleDataset) teleDataset.innerText = apiT('lbl_standorte_count', `${countStr} STANDORTE`, { n: countStr });
    const gpsDatasetCount = document.getElementById('gps-dataset-count');
    if (gpsDatasetCount) gpsDatasetCount.innerText = apiT('lbl_standorte_count', `${countStr} STANDORTE`, { n: countStr });

    if (typeof window.refreshGlobalPresetsCount === 'function') {
        void window.refreshGlobalPresetsCount();
    }

    if (typeof window.onPanoramasUpdated === 'function') {
        window.onPanoramasUpdated(window.panoramenDaten);
    }
}

window.refreshGlobalPresetsCount = async function() {
    const gpsPresetsEl = document.getElementById('gps-presets-count');
    if (!gpsPresetsEl) return;
    if (typeof window._cachedGlobalPresetsTotal === 'number') {
        const cStr = String(window._cachedGlobalPresetsTotal).padStart(2, '0');
        gpsPresetsEl.innerText = apiT('lbl_presets_count', `${cStr} PRESETS`, { n: cStr });
    }
    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        const res = await fetch(`${sbUrl}/rest/v1/presets?select=id`, {
            method: 'GET',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });
        if (!res.ok) return;
        const rows = await res.json();
        if (Array.isArray(rows)) {
            window._cachedGlobalPresetsTotal = rows.length;
            const cStr = String(rows.length).padStart(2, '0');
            gpsPresetsEl.innerText = apiT('lbl_presets_count', `${cStr} PRESETS`, { n: cStr });
        }
    } catch (_) {}
};

window.loadPanoramas = async function() {
    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/panoramas?select=*&order=id.asc`, {
            method: 'GET',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }
        let data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
            saveOfflineJson(OFFLINE_PANORAMAS_KEY, data);
        }
        processPanoramaData(data);
    } catch (err) {
        const cachedData = readOfflineJson(OFFLINE_PANORAMAS_KEY);
        if (Array.isArray(cachedData) && cachedData.length > 0) {
            console.info("[Offline] Lade Panoramen aus lokalem Offline-Speicher.");
            window._solLoadedOffline = true;
            processPanoramaData(cachedData);
            return;
        }
        console.error("Fehler beim Abrufen der Panoramen aus Supabase:", err);
    }
};
// Alias für bestehende Aufrufer
window.ladePanoramenAusSheet = window.loadPanoramas;

window.saveVinyl = async function() {
    if (guardOfflineWrite('action_save_vinyl', "Speichern von Vinyls")) return;
    if (!window.vinylArray || window.vinylArray.length === 0) {
        const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
        alert(t.alert_gen_vinyl_array_first || "Bitte generiere zuerst das Vinyl-Array!");
        return;
    }

    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    let name = getUserName();

    if (!name) {
        name = prompt(t.prompt_welcome || "Willkommen! Unter welchem (Spitz-)Namen sollen deine Presets gespeichert werden?");
        if (!name) return;
        setUserName(name);
    }

    let msg = (t.prompt_preset_name || "Hallo {name}, wie soll diese Klangeinstellung heissen?").replace('{name}', name);
    let presetName = prompt(msg, "My Vinyl Record");
    if (!presetName) return;

    let compressedArray = [];
    let stepSize = 10;
    for(let i=0; i<window.vinylArray.length; i+=stepSize) {
        compressedArray.push(Math.round(window.vinylArray[i]));
    }
    let arrayString = JSON.stringify(compressedArray);

    let payload = {
        pano_id: 'vinyl_mode_id',
        preset_name: presetName,
        user_name: name,
        user_id: getUserId(),
        scale: document.getElementById('sel_vinyl_scale')?.value || 'pentatonic',
        wave: document.getElementById('sel_vinyl_wave')?.value || 'chime',
        duration: parseFloat(document.getElementById('range_vinyl_speed')?.value || 15),
        octaves: parseInt(document.getElementById('sel_vinyl_octaves')?.value) || 4,
        peaks: 0,
        valleys: 0,
        spacing: 0,
        sensibility: 0,
        grid_lines: 5,
        mode: 'chord',
        range: 0,
        volume: 0,
        attack: 0,
        release: 0,
        echo: 0,
        is_vinyl: true,
        vinyl_array: arrayString,
        is_ai: Boolean(window.vinylJodelSequence),
        ai_sound: window.vinylJodelSequence ? JSON.stringify(window.vinylJodelSequence) : null
    };

    let btn = document.getElementById(`btn-vinyl-save`);
    const origBtnHtml = btn ? btn.innerHTML : '';
    if (btn) { btn.innerText = "⧗"; }

    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/presets`, {
            method: 'POST',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`,
                "Content-Type": "application/json",
                "Prefer": "return=representation"
            },
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        let successMsg = (t.alert_saved || "Erfolg! '{preset}' wurde gespeichert.").replace('{preset}', presetName);
        alert(successMsg);
        window.loadVinylPresets();
    } catch(e) {
        console.error("saveVinyl failed:", e);
        alert(t.alert_net_error || "Netzwerkfehler beim Speichern.");
    } finally {
        if (btn) { btn.innerHTML = origBtnHtml; }
    }
};

window.loadVinylPresets = async function() {
    let container = document.getElementById(`vinyl-presets-list`);
    if(!container) return;
    container.innerHTML = `<div style='font-size:11px; color:#888;'>${escapeHTML(apiT('lbl_loading_vinyls', 'Lade Vinyl Records...'))}</div>`;

    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/presets?select=*&pano_id=eq.vinyl_mode_id&order=created_at.desc`, {
            method: 'GET',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        let rawPresets = await res.json();

        let vinylPresets = rawPresets.map(p => ({
            ...p,
            preset_id: p.preset_id || p.id,
            timestamp: p.timestamp || p.created_at,
            oktaven: p.octaves !== undefined ? p.octaves : p.oktaven,
            is_vinyl: (p.is_vinyl === true || p.is_vinyl === 'true' || p.is_vinyl === 'TRUE'),
            vinyl_array: p.vinyl_array || null,
            is_ai: (p.is_ai === true || p.is_ai === 'true' || p.is_ai === 'TRUE'),
            ai_sound: p.ai_sound || null
        }));
        window.currentVinylPresets = vinylPresets;

        if (vinylPresets.length === 0) {
            container.innerHTML = `<div style='font-size:11px; color:#888;'>${escapeHTML(apiT('lbl_no_vinyls', 'Noch keine Vinyls vorhanden.'))}</div>`;
            return;
        }

        let html = "";
        let myId = getUserId();

        vinylPresets.forEach(p => {
            let isOwner = (myId === p.user_id);
            let timeStr = "";

            if (p.timestamp) {
                let d = new Date(p.timestamp);
                if (!isNaN(d.getTime())) {
                    let day = d.getDate().toString().padStart(2, '0');
                    let month = (d.getMonth() + 1).toString().padStart(2, '0');
                    timeStr = ` - ${day}.${month}.`;
                }
            }

            const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
            const jodelBadgeText = t.jodel_badge_label || '⛰ Jodel';
            let jodelBadge = (p.is_ai === true || p.is_ai === 'true' || p.is_ai === 'TRUE')
                ? `<span class="inline-block ml-1.5 px-1.5 py-0.5 text-[9px] font-bold uppercase border border-primary-container/70 text-primary-container bg-cavity-black" title="${escapeHTML(jodelBadgeText)}">${escapeHTML(jodelBadgeText)}</span>`
                : '';

            html += `
            <div class="preset-item">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                    <input type="radio" name="vinyl_preset_rb" class="preset-cb shrink-0" value="${escapeHTML(p.preset_id)}" aria-label="${escapeHTML(p.preset_name || 'Vinyl Preset')}">
                    <div class="preset-info min-w-0">
                        <strong class="truncate">${escapeHTML(p.preset_name || apiT('lbl_unnamed', 'Ohne Namen'))}${jodelBadge}</strong>
                        <span class="truncate block">${escapeHTML(apiT('lbl_by_user', `von ${p.user_name || apiT('lbl_unknown', 'Unbekannt')}`, { user: p.user_name || apiT('lbl_unknown', 'Unbekannt') }))}${timeStr}</span>
                    </div>
                </div>
                ${isOwner ? `<button type="button" onclick="deleteVinylPreset('${escapeHTML(p.preset_id)}')" class="del-btn shrink-0" title="${escapeHTML(apiT('btn_delete_title', 'Löschen'))}">🗑️</button>` : ''}
            </div>`;
        });
        container.innerHTML = html;
    } catch(e) {
        console.error("loadVinylPresets error:", e);
        if (isBrowserOffline()) {
            container.innerHTML = `<div style='font-size:11px; color:#888;'>${escapeHTML(apiT('lbl_offline_vinyls', 'Offline — Vinyls nicht gecached.'))}</div>`;
        } else {
            container.innerHTML = `<div style='font-size:11px; color:#FF4D4D;'>${escapeHTML(apiT('lbl_err_vinyls', 'Fehler beim Laden.'))}</div>`;
        }
    }
};

window.loadVinyl = function() {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    let checkedBox = document.querySelector(`input[name="vinyl_preset_rb"]:checked`);
    if (!checkedBox) {
        alert(t.alert_load_vinyl_preset_empty || "Bitte markiere ein Vinyl Preset zum Laden.");
        return;
    }

    let presetId = checkedBox.value;
    let p = window.currentVinylPresets.find(pr => String(pr.preset_id) === String(presetId) || String(pr.id) === String(presetId));

    if (p && p.vinyl_array) {
        try {
            let arr;
            let aiSeq = null;
            try {
                arr = typeof p.vinyl_array === 'string' ? JSON.parse(p.vinyl_array) : p.vinyl_array;
            } catch (err) {
                // Try parsing if it's somehow double stringified or malformed
                arr = JSON.parse(p.vinyl_array.replace(/'/g, '"'));
            }

            // Handle if arr is a string after parsing (double JSON encoded)
            if (typeof arr === 'string') {
                arr = JSON.parse(arr);
            }

            if (arr && !Array.isArray(arr) && arr.array) {
                // It's our packed object { array: [...], aiSequence: {...} }
                aiSeq = arr.aiSequence;
                arr = arr.array;
            }

            if (!Array.isArray(arr)) {
                throw new Error("Parsed vinyl_array is not an array");
            }

            // Re-interpolate if we compressed it
            let expandedArray = [];
            for (let i = 0; i < arr.length - 1; i++) {
                let current = arr[i];
                let next = arr[i+1];
                let steps = 10;
                for (let j = 0; j < steps; j++) {
                    expandedArray.push(current + (next - current) * (j / steps));
                }
            }
            // Add the last element to the expanded array
            if (arr.length > 0) {
                 expandedArray.push(arr[arr.length - 1]);
            }

            window.vinylArray = expandedArray;
            window.vinylSegments = [];
            window.vinylTotalRotations = typeof window.getVinylTotalRotations === 'function'
                ? window.getVinylTotalRotations()
                : 20;

            // Check if is_ai and ai_sound are present at the top level (Chimera only; legacy presets ignored)
            let loadedVinylJodel = null;
            if ((p.is_ai === true || p.is_ai === 'true' || p.is_ai === 'TRUE') && p.ai_sound) {
                try {
                    const parsedVinylJodel = typeof p.ai_sound === 'string' ? JSON.parse(p.ai_sound) : p.ai_sound;
                    if (parsedVinylJodel && parsedVinylJodel.engine === 'chimera') {
                        loadedVinylJodel = parsedVinylJodel;
                    }
                } catch(e) {
                    console.error("Error parsing ai_sound", e);
                }
            } else if (aiSeq && aiSeq.engine === 'chimera') {
                loadedVinylJodel = aiSeq;
            }
            window.vinylJodelSequence = loadedVinylJodel;
            let btnVinylJodel = document.getElementById('btn-jodel-compose');
            if (btnVinylJodel) {
                if (loadedVinylJodel) {
                    btnVinylJodel.style.background = "#FF6600";
                    btnVinylJodel.style.color = "#1a1a1a";
                    if (window.JODEL_ICONS && window.JODEL_ICONS.gen) btnVinylJodel.innerHTML = window.JODEL_ICONS.gen;
                } else {
                    btnVinylJodel.style.background = "";
                    btnVinylJodel.style.color = "";
                }
            }

            if (window.drawVinylCanvas) { window.drawVinylCanvas(); }

            if (p.oktaven !== undefined && p.oktaven !== null) {
                let selOctaves = document.getElementById('sel_vinyl_octaves');
                if (selOctaves) selOctaves.value = String(p.oktaven);
            }
            if (p.scale) {
                let selScale = document.getElementById('sel_vinyl_scale');
                if (selScale) selScale.value = p.scale;
            }
            if (p.wave) {
                let selWave = document.getElementById('sel_vinyl_wave');
                if (selWave) selWave.value = p.wave;
            }
            if (p.duration) {
                let rngSpeed = document.getElementById('range_vinyl_speed');
                if (rngSpeed) {
                    rngSpeed.value = p.duration;
                    let tt = document.getElementById('tt_val_vinyl_speed');
                    if (tt) tt.innerText = p.duration;
                }
                if (typeof window.syncRpmToggleLabel === 'function') {
                    window.syncRpmToggleLabel(p.duration);
                }
            }

            if (typeof window.updateVinylDurationBadge === 'function') {
                window.updateVinylDurationBadge();
            }
            if (window.PrismAppBridge && typeof window.PrismAppBridge.onVinylGenerated === 'function') {
                window.PrismAppBridge.onVinylGenerated();
            }
            window.drawVinylCanvas();
            alert(t.alert_vinyl_loaded || "Vinyl geladen!");
        } catch(e) {
            console.error("Vinyl Parse Error:", e, "Raw data:", p.vinyl_array);
            alert(t.alert_vinyl_parse_error || "Fehler beim Parsen der Vinyl-Daten.");
        }
    }
};

window.deleteVinylPreset = async function(presetId) {
    if (guardOfflineWrite('action_delete_vinyl', "Löschen von Vinyls")) return;
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};

    if(!confirm(apiT('confirm_delete_vinyl', "Möchtest du dieses Vinyl wirklich löschen?"))) return;
    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        let res = await fetch(`${sbUrl}/rest/v1/presets?id=eq.${encodeURIComponent(presetId)}&user_id=eq.${encodeURIComponent(getUserId())}`, {
            method: 'DELETE',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        window.loadVinylPresets();
    } catch(e) { 
        console.error("deleteVinylPreset error:", e);
        alert(t.alert_delete_error || "Fehler beim Löschen."); 
    }
};

// -----------------------------------------------------------------------------
// Supabase Realtime (WebSocket Live-Subscriptions für Presets & Panoramen)
// -----------------------------------------------------------------------------
window.initAppRealtime = function() {
    if (isBrowserOffline()) {
        if (!window._appRealtimeOnlineHooked && typeof window.addEventListener === 'function') {
            window._appRealtimeOnlineHooked = true;
            window.addEventListener('online', () => {
                window._appRealtimeOnlineHooked = false;
                window.initAppRealtime();
            }, { once: true });
        }
        return;
    }
    if (!window.supabase) {
        console.warn("[App Realtime] Supabase CDN Client nicht geladen.");
        return;
    }
    if (window._appRealtimeChannel) {
        return; // Verhindere doppelte Subscriptions
    }

    try {
        const sbUrl = getSupabaseUrl();
        const sbKey = getSupabaseKey();
        const client = window.supabase.createClient(sbUrl, sbKey);

        let debouncePanoTimers = {};
        let debounceVinylTimer = null;
        let debouncePanoramasTimer = null;

        window._appRealtimeChannel = client
            .channel('app-realtime-changes')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'presets' },
                payload => {
                    console.log('[App Realtime] Preset-Event:', payload.eventType);
                    const panoId = (payload.new && payload.new.pano_id) || (payload.old && payload.old.pano_id);

                    if (panoId === 'vinyl_mode_id') {
                        if (debounceVinylTimer) clearTimeout(debounceVinylTimer);
                        debounceVinylTimer = setTimeout(() => {
                            if (typeof window.loadVinylPresets === 'function') {
                                window.loadVinylPresets();
                            }
                        }, 250);
                    } else if (panoId) {
                        const container = document.getElementById(`preset-list-${panoId}`);
                        if (container) {
                            if (debouncePanoTimers[panoId]) clearTimeout(debouncePanoTimers[panoId]);
                            debouncePanoTimers[panoId] = setTimeout(() => {
                                if (typeof window.loadPresets === 'function') {
                                    window.loadPresets(panoId);
                                }
                            }, 250);
                        }
                    }
                }
            )
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'panoramas' },
                payload => {
                    console.log('[App Realtime] Panorama-Event:', payload.eventType);
                    if (window.panoDataCache) {
                        if (payload.new && payload.new.id) delete window.panoDataCache[payload.new.id];
                        if (payload.old && payload.old.id) delete window.panoDataCache[payload.old.id];
                    }
                    if (debouncePanoramasTimer) clearTimeout(debouncePanoramasTimer);
                    debouncePanoramasTimer = setTimeout(() => {
                        if (typeof window.loadPanoramas === 'function') {
                            window.loadPanoramas();
                        }
                    }, 300);
                }
            )
            .subscribe((status) => {
                console.log('[App Realtime] Subscription-Status:', status);
            });
    } catch(err) {
        console.error("[App Realtime] Fehler bei Initialisierung:", err);
    }
};
