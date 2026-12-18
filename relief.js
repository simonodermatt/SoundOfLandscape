
// Convert WGS84 to LV95
function WGStoLV95(lat, lng) {
    // Convert to seconds
    const phi = (lat * 3600 - 169028.66) / 10000;
    const lambda = (lng * 3600 - 26782.5) / 10000;

    const E = 2600072.37
            + 211455.93 * lambda
            - 10938.51 * lambda * phi
            - 0.36 * lambda * Math.pow(phi, 2)
            - 44.54 * Math.pow(lambda, 3);

    const N = 1200147.07
            + 308807.95 * phi
            + 3745.25 * Math.pow(lambda, 2)
            + 76.63 * Math.pow(phi, 2)
            - 194.56 * Math.pow(lambda, 2) * phi
            + 119.79 * Math.pow(phi, 3);

    return [E, N];
}

// relief.js - Relief Scanner Logic

window.reliefState = 0; // 0: IDLE, 1: SELECT_START, 2: SELECT_END, 3: CONFIRM_LINE, 4: LOADING_API
let reliefStart = null;
let reliefEnd = null;
let reliefStartMarker = null;
let reliefEndMarker = null;
let reliefLine = null;
let reliefMapClickListener = null;

window.startReliefScan = function() {
    console.log("Starting Relief Scan...");

    // Ensure GPS map view is visible before placing A->B markers
    if (typeof window.switchAppTab === 'function') {
        window.switchAppTab('gps');
    }

    setTimeout(() => {
        const mc = document.getElementById('map-container');
        if (mc && typeof mc.scrollIntoView === 'function') {
            mc.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, 80);

    // Clear previous state
    window.cancelReliefScan(true);

    window.reliefState = 1;

    // Update UI
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : (text && text['de'] ? text['de'] : {});
    const banner = document.getElementById('relief-guidance-banner');
    const bannerText = document.getElementById('relief-guidance-text');
    const mapContainer = document.getElementById('map');
    const overlayMenu = document.getElementById('relief-overlay-menu');

    if (overlayMenu) overlayMenu.style.display = 'none';
    if (banner) banner.style.display = 'block';
    if (bannerText) {
        bannerText.innerText = (t && t.guidance_start) ? t.guidance_start : "Startpunkt platzieren";
    } else if (banner) {
        banner.innerText = (t && t.guidance_start) ? t.guidance_start : "Startpunkt platzieren";
    }
    if (mapContainer) mapContainer.classList.add('cursor-crosshair');

    // Disable other map interactions slightly (e.g. pointer events on other markers)
    const otherMarkers = document.querySelectorAll('.leaflet-marker-icon:not(.relief-marker-start):not(.relief-marker-end)');
    otherMarkers.forEach(m => m.style.pointerEvents = 'none');

    // Add map click listener
    if (!reliefMapClickListener) {
        reliefMapClickListener = function(e) {
            window.handleReliefMapClick(e);
        };
        if(window.map && window.map.on) { window.map.on('click', reliefMapClickListener); }
    }
};

window.handleReliefMapClick = function(e) {
    if (window.reliefState === 1) {
        // SELECT_START
        reliefStart = e.latlng;

        // Add start marker
        const startIcon = L.divIcon({
            className: 'relief-marker-start',
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });
        reliefStartMarker = L.marker(reliefStart, { icon: startIcon });
        try { reliefStartMarker.addTo(window.map); } catch(e) {}

        // Transition to state 2
        window.reliefState = 2;

        // Update UI
        const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : (text && text['de'] ? text['de'] : {});
        const bannerText = document.getElementById('relief-guidance-text');
        if (bannerText) {
            bannerText.innerText = (t && t.guidance_end) ? t.guidance_end : "Zielpunkt setzen";
        } else {
            const banner = document.getElementById('relief-guidance-banner');
            if (banner) banner.innerText = (t && t.guidance_end) ? t.guidance_end : "Zielpunkt setzen";
        }

    } else if (window.reliefState === 2) {
        // SELECT_END
        reliefEnd = e.latlng;

        // Add end marker
        const endIcon = L.divIcon({
            className: 'relief-marker-end',
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });
        reliefEndMarker = L.marker(reliefEnd, { icon: endIcon });
        try { reliefEndMarker.addTo(window.map); } catch(e) {}

        // Draw polyline
        reliefLine = L.polyline([reliefStart, reliefEnd], {
            color: '#FF6600',
            weight: 4,
            className: 'relief-polyline'
        });
        try { reliefLine.addTo(window.map); } catch(e) {}

        // Remove map click listener
        if (reliefMapClickListener) {
            if(window.map && window.map.off) { window.map.off('click', reliefMapClickListener); }
            reliefMapClickListener = null;
        }

        // Transition to state 3
        window.reliefState = 3;

        // Update UI
        const banner = document.getElementById('relief-guidance-banner');
        const overlayMenu = document.getElementById('relief-overlay-menu');
        const mapContainer = document.getElementById('map');

        if (banner) banner.style.display = 'none';
        if (mapContainer) mapContainer.classList.remove('cursor-crosshair');

        // Restore marker pointer events
        const otherMarkers = document.querySelectorAll('.leaflet-marker-icon');
        otherMarkers.forEach(m => m.style.pointerEvents = 'auto');

        // Setup overlay menu texts
        const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : (text && text['de'] ? text['de'] : {});
        const btnQuery = document.getElementById('btn-relief-query');
        const btnReselect = document.getElementById('btn-relief-reselect');
        const btnCancel = document.getElementById('btn-relief-cancel');
        if (btnQuery) btnQuery.innerText = (t && t.btn_relief_query) ? t.btn_relief_query : "Relief abfragen";
        if (btnReselect) btnReselect.innerText = (t && t.btn_relief_reselect) ? t.btn_relief_reselect : "Neu selektieren";
        if (btnCancel) btnCancel.innerText = (t && t.btn_relief_cancel) ? t.btn_relief_cancel : "Abbrechen";

        // Show overlay menu
        if (overlayMenu) overlayMenu.style.display = 'flex';
    }
}

window.cancelReliefScan = function(internal = false) {
    window.reliefState = 0;

    // Hide UI safely
    const banner = document.getElementById('relief-guidance-banner');
    const overlayMenu = document.getElementById('relief-overlay-menu');
    const mapContainer = document.getElementById('map');
    const queryBtn = document.getElementById('btn-relief-query');

    if (banner) banner.style.display = 'none';
    if (overlayMenu) overlayMenu.style.display = 'none';
    if (mapContainer) mapContainer.classList.remove('cursor-crosshair');

    // Reset button text just in case
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : (text && text['de'] ? text['de'] : {});
    if (queryBtn) queryBtn.innerText = (t && t.btn_relief_query) ? t.btn_relief_query : "Relief abfragen";

    // Remove markers and line
    if (reliefStartMarker && window.map) window.map.removeLayer(reliefStartMarker);
    if (reliefEndMarker && window.map) window.map.removeLayer(reliefEndMarker);
    if (reliefLine && window.map) window.map.removeLayer(reliefLine);

    reliefStart = null;
    reliefEnd = null;
    reliefStartMarker = null;
    reliefEndMarker = null;
    reliefLine = null;

    // Remove map click listener
    if (reliefMapClickListener && window.map) {
        if(window.map && window.map.off) { window.map.off('click', reliefMapClickListener); }
        reliefMapClickListener = null;
    }

    // Restore marker pointer events
    const otherMarkers = document.querySelectorAll('.leaflet-marker-icon');
    otherMarkers.forEach(m => m.style.pointerEvents = 'auto');

    if (!internal) {
        console.log("Relief Scan cancelled.");
    }
};

window.confirmReliefLine = function() {
    if (window.reliefState !== 3 || !reliefStart || !reliefEnd) return;

    window.reliefState = 4;

    // Update UI (Loading)
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : (text && text['de'] ? text['de'] : {});
    const queryBtn = document.getElementById('btn-relief-query');
    if (queryBtn) queryBtn.innerText = (t && t.relief_loading) ? t.relief_loading : "[ * ANALYSIERE... ]";

    // API Call
    // https://api3.geo.admin.ch/rest/services/profile.json?geom={"type":"LineString","coordinates":[[lon1,lat1],[lon2,lat2]]}&sr=4326&nb_points=300


    const startLV95 = WGStoLV95(reliefStart.lat, reliefStart.lng);
    const endLV95 = WGStoLV95(reliefEnd.lat, reliefEnd.lng);

    const geom = JSON.stringify({
        type: "LineString",
        coordinates: [startLV95, endLV95]
    });

    const url = `https://api3.geo.admin.ch/rest/services/profile.json?geom=${encodeURIComponent(geom)}&sr=2056&nb_points=300`;


    fetch(url)
        .then(response => {
            if (!response.ok) throw new Error("API Network response was not ok");
            return response.json();
        })
        .then(data => {
            console.log("Relief API Success:", data);

            // Transform Swisstopo data to the format expected by the app (array of {x, y})
            // Swisstopo profile.json returns an array of objects: { alts: { COMB: ... }, dist: ... }
            let profileArray = [];

            if (data && Array.isArray(data)) {
                // Swisstopo array format
                data.forEach(pt => {
                   if (pt.alts && typeof pt.alts.COMB !== 'undefined') {
                       profileArray.push({ y: pt.alts.COMB });
                   }
                });
            }

            if (profileArray.length === 0) {
                 throw new Error("No elevation data found in API response.");
            }

            // Normalize data to fit typical canvas height expectations or standard audio bounds
            // For now just pass the raw Y values, the UI/Audio logic usually normalizes it
            let yVals = profileArray.map(p => p.y);
            let minY = Math.min(...yVals);
            let maxY = Math.max(...yVals);

            let normalizedArray = profileArray.map(p => {
               // Normalizing typical height between 0 and a fixed height e.g., 400
               // (maxY - p.y) handles the inversion (0 is top in canvas)
               let h = maxY - minY;
               let norm = h === 0 ? 0 : (maxY - p.y) / h * 400;
               return { y: norm, rawY: p.y };
            });

            // Clean up state
            const overlayMenuEl = document.getElementById('relief-overlay-menu');
            if (overlayMenuEl) overlayMenuEl.style.display = 'none';
            window.reliefState = 0;

            // Create a fake panorama preset object
            const fakePano = {
                id: 'relief_' + Date.now(),
                titel: 'Relief Scan',
                datum: new Date().toLocaleDateString(),
                lat: (reliefStart.lat + reliefEnd.lat) / 2,
                lng: (reliefStart.lng + reliefEnd.lng) / 2,
                geoLine: {
                    start: { lat: reliefStart.lat, lng: reliefStart.lng },
                    end: { lat: reliefEnd.lat, lng: reliefEnd.lng }
                },
                is_relief: true,
                // We'll store the data somewhere accessible, e.g., in a global cache
                kurve_y_array: JSON.stringify(normalizedArray)
            };


            // Add to cache
            if (!window.panoDataCache) {
                 window.panoDataCache = {};
            }
            window.panoDataCache[fakePano.id] = fakePano;

            // Initialize activeSynth for the fake pano with all 13 fader defaults
            if (!window.activeSynth) window.activeSynth = {};
            window.activeSynth[fakePano.id] = {
                mode: 'chord',
                scale: 'lydian',
                wave: 'sine',
                peaks: 4,
                valleys: 2,
                spacing: 25,
                gridLines: 5,
                range: 100,
                duration: 5.0,
                attack: 0.2,
                release: 0.8,
                volume: 0.4,
                echo: 0.2,
                sensibilitaet: 1,
                mutation: 1.0,
                oktaven: 4,
                bpm: 60
            };


            // We set it as the active pano and open in #view-synth
            window.activePanoId = fakePano.id;

            // Clean up A/B markers and polyline now that the profile is captured
            if (reliefStartMarker && window.map) { try { window.map.removeLayer(reliefStartMarker); } catch (_) {} }
            if (reliefEndMarker && window.map) { try { window.map.removeLayer(reliefEndMarker); } catch (_) {} }
            if (reliefLine && window.map) { try { window.map.removeLayer(reliefLine); } catch (_) {} }
            reliefStart = null;
            reliefEnd = null;
            reliefStartMarker = null;
            reliefEndMarker = null;
            reliefLine = null;

            if (window.openPanoModal) {
                 window.openPanoModal(fakePano);
            }

        })
        .catch(error => {
            console.error("Relief API Error:", error);
            const errPrefix = (typeof window.solT === 'function') ? window.solT('err_relief_query', 'Fehler bei der Relief-Abfrage: ') : 'Fehler bei der Relief-Abfrage: ';
            alert(errPrefix + error.message);
            // Reset button text
            if (queryBtn) queryBtn.innerText = (t && t.btn_relief_query) ? t.btn_relief_query : "Relief abfragen";
            window.reliefState = 3;
        });
};

// Expose texts to lang script loading dynamically
document.addEventListener("DOMContentLoaded", function() {
    const t = (typeof text !== 'undefined' && text[window.currentLang]) ? text[window.currentLang] : {};
    const scanBtn = document.getElementById('btn-relief-scan');
    if (scanBtn && t.btn_relief_scan) {
        const labelEl = scanBtn.querySelector('.btn-label');
        if (labelEl) {
            labelEl.innerText = t.btn_relief_scan;
        }
    }
});
