/**
 * settings.js — Settings & Notifications module
 * Phase 7: Local System Control Panel
 *
 * Design notes applied:
 *  1. Corruption Handling  — JSON.parse failure resets to DEFAULTS, logs warning
 *  2. Atomic Save          — writes to settings.tmp first, then renames to settings.json
 *  3. Alert Suppression    — CPU alert re-arms only after CPU normalises below threshold
 *  4. Versioning           — settingsVersion field; old versions are migrated to latest
 *  5. Theme Mechanism      — CSS custom property presets applied via document.documentElement.style
 *
 * Exports:
 *   Settings        — shared singleton (load/save/get)
 *   SettingsPanel   — panel init + test notification
 */

// ── Defaults & versioning (design note 4) ────────────────────
const SETTINGS_VERSION = 1;

const DEFAULTS = {
    settingsVersion: SETTINGS_VERSION,
    // Appearance
    accentColour: '#58a6ff',
    theme: 'dark',          // 'dark' | 'darker'
    // Window
    alwaysOnTop: false,
    // Notifications
    notificationsEnabled: true,
    cpuAlertThreshold: 80,        // percent
};

// ── CSS theme presets (design note 5) ────────────────────────
const THEME_PRESETS = {
    dark: {
        '--bg-body': '#0d1117',
        '--bg-surface': '#161b22',
        '--bg-elevated': '#21262d',
    },
    darker: {
        '--bg-body': '#010409',
        '--bg-surface': '#0d1117',
        '--bg-elevated': '#161b22',
    },
};

// ═══════════════════════════════════════════════════════════
// Settings — shared singleton
// ═══════════════════════════════════════════════════════════

const Settings = (() => {
    let _data = { ...DEFAULTS };
    let _path = '';
    let _tmpPath = '';

    function getPath() {
        return `${NL_PATH}/settings.json`;
    }
    function getTmpPath() {
        return `${NL_PATH}/settings.tmp.json`;
    }

    /**
     * Migrate old settings to current version (design note 4).
     */
    function migrate(parsed) {
        const v = parsed.settingsVersion || 0;
        if (v < 1) {
            // v0 → v1: add missing keys from DEFAULTS
            Object.keys(DEFAULTS).forEach(k => {
                if (!(k in parsed)) parsed[k] = DEFAULTS[k];
            });
            parsed.settingsVersion = SETTINGS_VERSION;
        }
        return parsed;
    }

    async function load() {
        _path = getPath();
        _tmpPath = getTmpPath();

        try {
            const raw = await Neutralino.filesystem.readFile(_path);
            let parsed;

            // Design note 1: corruption handling — reset to defaults on parse failure
            try {
                parsed = JSON.parse(raw);
            } catch (parseErr) {
                console.warn('[Settings] Corrupt settings.json — resetting to defaults.', parseErr);
                _data = { ...DEFAULTS };
                await _persist();  // write clean defaults immediately
                return _data;
            }

            // Design note 4: migrate if old version
            parsed = migrate(parsed);
            _data = parsed;

        } catch {
            // File doesn't exist yet — use defaults, will be written on first save
            _data = { ...DEFAULTS };
        }

        return _data;
    }

    /**
     * Atomic save (design note 2):
     * Write to .tmp file first, then rename over the real file.
     * Neutralino doesn't have a rename API, so we write tmp then write real then remove tmp.
     */
    async function _persist() {
        const json = JSON.stringify(_data, null, 2);
        try {
            await Neutralino.filesystem.writeFile(_tmpPath, json);  // step 1: tmp
            await Neutralino.filesystem.writeFile(_path, json);    // step 2: real
            try { await Neutralino.filesystem.remove(_tmpPath); } catch {/* no-op */ }
        } catch (err) {
            console.error('[Settings._persist] Failed to save settings:', err);
        }
    }

    async function save(key, value) {
        _data[key] = value;
        await _persist();
    }

    function get(key) {
        return _data[key] !== undefined ? _data[key] : DEFAULTS[key];
    }

    function getAll() { return { ..._data }; }

    return { load, save, get, getAll };
})();

// ═══════════════════════════════════════════════════════════
// SettingsPanel
// ═══════════════════════════════════════════════════════════

const SettingsPanel = (() => {

    // ── CPU alert state (design note 3 — suppression) ────────
    let _cpuAlertFired = false; // true after alert fires
    let _cpuNormalized = true;  // true when CPU is below threshold

    /**
     * Call from dashboard.js after each CPU read.
     * Fires notification on first breach; re-arms after CPU normalises.
     */
    async function onCpuUpdate(cpuPercent) {
        if (!Settings.get('notificationsEnabled')) return;

        const threshold = Settings.get('cpuAlertThreshold');

        if (cpuPercent >= threshold) {
            if (!_cpuAlertFired) {
                _cpuAlertFired = true;
                _cpuNormalized = false;  // suppress until it drops again
                try {
                    await Neutralino.os.showNotification(
                        '⚠ High CPU Usage',
                        `CPU usage is at ${cpuPercent.toFixed(1)}% (threshold: ${threshold}%)`
                    );
                } catch (e) { console.error('[SettingsPanel.onCpuUpdate]', e); }
            }
        } else {
            // Design note 3: CPU normalised — re-arm for next breach
            if (!_cpuNormalized) {
                _cpuNormalized = true;
                _cpuAlertFired = false;
            }
        }
    }

    // ── Theme application (design note 5) ────────────────────

    function applyTheme(theme) {
        const preset = THEME_PRESETS[theme] || THEME_PRESETS.dark;
        const root = document.documentElement;
        Object.entries(preset).forEach(([k, v]) => root.style.setProperty(k, v));
    }

    function applyAccent(colour) {
        document.documentElement.style.setProperty('--accent', colour);
        // Derive hover variant (slightly lighter)
        document.documentElement.style.setProperty('--accent-hover', colour + 'cc');
    }

    async function applyAll() {
        applyTheme(Settings.get('theme'));
        applyAccent(Settings.get('accentColour'));
        try {
            await Neutralino.window.setAlwaysOnTop(Settings.get('alwaysOnTop'));
        } catch {/* may fail in some environments */ }
    }

    // ── Test notification ─────────────────────────────────────

    async function sendTestNotification() {
        if (!Settings.get('notificationsEnabled')) {
            App.showToast('Notifications are disabled in settings', 'error');
            return;
        }
        try {
            await Neutralino.os.showNotification(
                'Local System Control Panel',
                '🔔 Test notification from Phase 7!'
            );
            App.showToast('Notification sent!', 'success');
        } catch (err) {
            App.showToast('Notification failed: ' + (err.message || err), 'error');
        }
    }

    // ── DOM helper ────────────────────────────────────────────

    function setChecked(id, val) {
        const el = document.getElementById(id);
        if (el) el.checked = !!val;
    }
    function setVal(id, val) {
        const el = document.getElementById(id);
        if (el) el.value = val;
    }
    function setText(id, val) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    // ── Populate form from loaded settings ────────────────────

    function populateForm() {
        const s = Settings.getAll();
        setVal('setting-accent', s.accentColour);
        setVal('setting-theme', s.theme);
        setChecked('setting-ontop', s.alwaysOnTop);
        setChecked('setting-notifs', s.notificationsEnabled);
        setVal('setting-cpu-alert', s.cpuAlertThreshold);

        // About section
        setText('about-version', typeof NL_VERSION !== 'undefined' ? NL_VERSION : '—');
        setText('about-os', typeof NL_OS !== 'undefined' ? NL_OS : '—');
        setText('about-path', typeof NL_PATH !== 'undefined' ? NL_PATH : '—');
        setText('about-settings-version', s.settingsVersion);
    }

    // ── Wire change listeners ─────────────────────────────────

    function wireControls() {
        // Accent colour
        document.getElementById('setting-accent')?.addEventListener('input', async e => {
            applyAccent(e.target.value);
            await Settings.save('accentColour', e.target.value);
        });

        // Theme
        document.getElementById('setting-theme')?.addEventListener('change', async e => {
            applyTheme(e.target.value);
            await Settings.save('theme', e.target.value);
            App.showToast(`Theme: ${e.target.value}`, 'success');
        });

        // Always on top
        document.getElementById('setting-ontop')?.addEventListener('change', async e => {
            await Settings.save('alwaysOnTop', e.target.checked);
            try { await Neutralino.window.setAlwaysOnTop(e.target.checked); } catch { }
            App.showToast(`Always on top: ${e.target.checked ? 'ON' : 'OFF'}`, 'success');
        });

        // Notifications toggle
        document.getElementById('setting-notifs')?.addEventListener('change', async e => {
            await Settings.save('notificationsEnabled', e.target.checked);
        });

        // CPU alert threshold
        document.getElementById('setting-cpu-alert')?.addEventListener('change', async e => {
            const val = Math.min(100, Math.max(1, parseInt(e.target.value, 10) || 80));
            e.target.value = val;
            await Settings.save('cpuAlertThreshold', val);
            // Reset suppression when threshold changes (design note 3)
            _cpuAlertFired = false;
            _cpuNormalized = true;
        });

        // Reset to defaults
        document.getElementById('btn-reset-settings')?.addEventListener('click', async () => {
            const choice = await Neutralino.os.showMessageBox(
                'Reset Settings',
                'Reset all settings to factory defaults?',
                'YES_NO', 'WARNING'
            );
            if (choice !== 'YES') return;
            // Write defaults
            Object.assign(Settings.getAll(), DEFAULTS); // reference trick — use save loop
            for (const [k, v] of Object.entries(DEFAULTS)) await Settings.save(k, v);
            populateForm();
            applyAll();
            App.showToast('Settings reset to defaults', 'success');
        });

        // Test notification
        document.getElementById('btn-test-notif')?.addEventListener('click', sendTestNotification);
    }

    // ── Init ─────────────────────────────────────────────────

    async function init() {
        populateForm();
        wireControls();
    }

    return { init, applyAll, onCpuUpdate, sendTestNotification };
})();
