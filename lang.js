// lang.js - Mehrsprachigkeit für den Panorama Synthesizer (Supabase REST + Offline-Cache)

// Globales text-Objekt für synchrone Kompatibilität in der gesamten App
window.text = {
    de: {},
    fr: {},
    it: {},
    en: {},
    uk: {},
    ru: {},
    es: {}
};
var text = window.text;

const OFFLINE_TRANSLATIONS_KEY = 'sol_offline_translations_v1';

function applyTranslationRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return false;
    const supportedLangs = ['de', 'fr', 'it', 'en', 'uk', 'ru', 'es'];

    supportedLangs.forEach(lang => {
        if (!window.text[lang]) {
            window.text[lang] = {};
        }
    });

    rows.forEach(row => {
        const key = row && row.key_name;
        if (!key) return;

        supportedLangs.forEach(lang => {
            if (row[lang] !== undefined && row[lang] !== null) {
                window.text[lang][key] = row[lang];
            }
        });
    });

    if (typeof window.changeLanguage === 'function') {
        window.changeLanguage(window.currentLang || 'de');
    }
    return true;
}

/**
 * Lädt alle Übersetzungen asynchron aus der Supabase REST API
 * und fällt im Offline-Fall auf localStorage zurück.
 */
window.loadTranslations = async function() {
    const sbUrl = (typeof SUPABASE_URL !== 'undefined') ? SUPABASE_URL : (window.SUPABASE_URL || "https://hdwbfkukcmrddrkrghiy.supabase.co");
    const sbKey = (typeof SUPABASE_ANON_KEY !== 'undefined') ? SUPABASE_ANON_KEY : (window.SUPABASE_ANON_KEY || "sb_publishable_rUM-8j5OTgPsKH3XtbD0VQ_cCFM39SO");

    try {
        const url = `${sbUrl}/rest/v1/translations?select=*`;
        const res = await fetch(url, {
            method: 'GET',
            headers: {
                "apikey": sbKey,
                "Authorization": `Bearer ${sbKey}`
            }
        });

        if (!res.ok) {
            throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }

        const rows = await res.json();
        try {
            localStorage.setItem(OFFLINE_TRANSLATIONS_KEY, JSON.stringify(rows));
        } catch (_) {}

        applyTranslationRows(rows);
        return window.text;
    } catch (err) {
        try {
            const cachedRaw = localStorage.getItem(OFFLINE_TRANSLATIONS_KEY);
            if (cachedRaw) {
                const cachedRows = JSON.parse(cachedRaw);
                if (applyTranslationRows(cachedRows)) {
                    console.info("[Offline] Übersetzungen aus lokalem Cache geladen.");
                    return window.text;
                }
            }
        } catch (_) {}
        console.error("Fehler beim Laden der Übersetzungen aus Supabase:", err);
        return window.text;
    }
};

// Asynchrones Laden direkt beim Skript-Parsing anstoßen
window.translationsPromise = window.loadTranslations();
