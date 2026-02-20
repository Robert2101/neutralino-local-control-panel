/**
 * logs.js — Log Viewer & Export module
 * Phase 6: Local System Control Panel
 *
 * Design notes applied:
 *  1. Log Path Resolution  — tries NL_PATH, then fallback dirs until file found
 *  2. Regex Parsing        — extracts timestamp, level, message per line
 *  3. Filtered Export      — writes only currently-visible (filtered) lines
 *  4. Large File Strategy  — truncates to last 2000 lines; documents streaming as TODO
 *  5. Search Semantics     — matching lines highlighted; non-matching lines dimmed (not hidden)
 *
 * Exports: LogsPanel.init()
 */

const LogsPanel = (() => {

    // ── Constants ─────────────────────────────────────────────

    const LOG_FILENAME = 'neutralinojs.log';
    const MAX_LINES = 2000;   // truncation threshold (design note 4)
    const FILE_SIZE_WARN = 500 * 1024; // 500 KB

    // Fallback paths tried in order (design note 1)
    const LOG_PATH_CANDIDATES = [
        () => `${NL_PATH}/${LOG_FILENAME}`,
        () => `./${LOG_FILENAME}`,
        () => `/tmp/${LOG_FILENAME}`,
    ];

    // Regex to extract level + message from a Neutralino log line (design note 2)
    // Example: "INFO 2026-02-21 01:42:23,755 Auth info was exported…"
    const LOG_LINE_RE = /^(DEBUG|INFO|WARNING|ERROR)\s+(\d{4}-\d{2}-\d{2}\s[\d:,]+)\s+(.+)$/;

    // ── State ─────────────────────────────────────────────────

    let _parsedLines = [];   // all parsed line objects
    let _resolvedPath = '';   // actual path the log was loaded from
    let _activeLevel = 'all';
    let _activeSearch = '';

    // ── Helpers ───────────────────────────────────────────────

    function setText(id, val) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    async function showError(title, msg) {
        try { await Neutralino.os.showMessageBox(title, msg, 'OK', 'ERROR'); }
        catch { console.error(`[LogsPanel] ${title}: ${msg}`); }
    }

    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // ── Log Path Resolution (design note 1) ──────────────────

    async function resolveLogPath() {
        for (const candidateFn of LOG_PATH_CANDIDATES) {
            try {
                const path = candidateFn();
                await Neutralino.filesystem.readFile(path); // probe — throws if not found
                return path;
            } catch { /* try next candidate */ }
        }
        return null; // not found
    }

    // ── Parsing (design note 2) ───────────────────────────────

    function parseLine(raw, index) {
        const m = raw.match(LOG_LINE_RE);
        if (m) {
            return { index, level: m[1], timestamp: m[2], message: m[3], raw };
        }
        // Continuation line or unrecognised format — keep as plain
        return { index, level: 'PLAIN', timestamp: '', message: raw, raw };
    }

    function parseAll(text) {
        let lines = text.split('\n').filter(l => l.trim().length > 0);

        // Design note 4: truncate to last MAX_LINES, note streaming as future improvement
        let truncated = false;
        if (lines.length > MAX_LINES) {
            lines = lines.slice(-MAX_LINES);
            truncated = true;
        }

        return { parsed: lines.map(parseLine), truncated, total: lines.length };
    }

    // ── Render (design note 5 — highlight, not hide) ──────────

    const LEVEL_STYLES = {
        INFO: { color: '#79c0ff', badge: 'INFO', bg: 'transparent' },
        WARNING: { color: '#e3b341', badge: 'WARN', bg: 'rgba(227,179,65,0.07)' },
        ERROR: { color: '#ff7b72', badge: 'ERROR', bg: 'rgba(255,123,114,0.07)' },
        DEBUG: { color: '#8b949e', badge: 'DEBUG', bg: 'transparent' },
        PLAIN: { color: '#656d76', badge: '···', bg: 'transparent' },
    };

    function renderLines(lines, search, filterLevel) {
        const container = document.getElementById('log-output');
        if (!container) return;

        const query = search.trim().toLowerCase();

        const html = lines.map(line => {
            const style = LEVEL_STYLES[line.level] || LEVEL_STYLES.PLAIN;

            // Design note 5: level filter dims (not hides) non-matching levels
            const levelMatch = filterLevel === 'all' || filterLevel === line.level.toLowerCase();

            // Highlight search query within message text
            let msg = escapeHtml(line.message);
            if (query) {
                const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
                msg = msg.replace(re, '<mark style="background:#f0c84088;color:inherit;border-radius:2px;">$1</mark>');
            }

            // Dim logic: dim if level doesn't match filter, or if search active and no match
            const searchMatch = !query || line.raw.toLowerCase().includes(query);
            const dim = !levelMatch || (!searchMatch && query);

            return `<div style="
        display:flex; align-items:baseline; gap:8px;
        padding:2px 4px; border-radius:3px;
        background:${style.bg};
        opacity:${dim ? '0.25' : '1'};
        transition:opacity 120ms;
      ">
        <span style="font-size:9px;font-weight:700;min-width:36px;color:${style.color};text-transform:uppercase;">${style.badge}</span>
        <span style="color:#656d76;font-size:10.5px;min-width:155px;flex-shrink:0;">${escapeHtml(line.timestamp)}</span>
        <span style="color:${dim ? '#656d76' : '#c9d1d9'};word-break:break-word;">${msg}</span>
      </div>`;
        }).join('');

        container.innerHTML = html || `<div style="color:var(--text-muted);padding:20px;">No lines match the current filter.</div>`;
        container.scrollTop = container.scrollHeight; // design note: auto-scroll to latest
    }

    // ── Apply filter + search ─────────────────────────────────

    function applyFilter() {
        const levelEl = document.getElementById('log-filter');
        const searchEl = document.getElementById('log-search');
        _activeLevel = levelEl ? levelEl.value : 'all';
        _activeSearch = searchEl ? searchEl.value : '';
        renderLines(_parsedLines, _activeSearch, _activeLevel);
        updateStats();
    }

    function updateStats() {
        const q = _activeSearch.trim().toLowerCase();
        const lvl = _activeLevel;

        const visible = _parsedLines.filter(l => {
            const levelOk = lvl === 'all' || lvl === l.level.toLowerCase();
            const searchOk = !q || l.raw.toLowerCase().includes(q);
            return levelOk && searchOk;
        }).length;

        setText('log-stats', `${visible} / ${_parsedLines.length} lines`);
    }

    // ── Load ──────────────────────────────────────────────────

    async function loadLog() {
        const loadBtn = document.getElementById('btn-load-log');
        if (loadBtn) { loadBtn.disabled = true; loadBtn.textContent = '↻ Loading…'; }
        setText('log-path-display', 'Resolving log path…');

        try {
            // Design note 1: resolve path with fallbacks
            const path = await resolveLogPath();
            if (!path) {
                showEmptyState('📭', 'Log file not found',
                    `"${LOG_FILENAME}" was not found in the expected locations.\nRun the app for a while to generate log entries.`);
                setText('log-path-display', 'Not found');
                return;
            }

            _resolvedPath = path;
            setText('log-path-display', path);

            const raw = await Neutralino.filesystem.readFile(path);

            // Design note 4: large file warning
            if (raw.length > FILE_SIZE_WARN) {
                App.showToast(`Log file is large (${(raw.length / 1024).toFixed(0)} KB) — showing last ${MAX_LINES} lines. Streaming support is a future improvement.`, 'info', 5000);
            }

            const { parsed, truncated } = parseAll(raw);
            _parsedLines = parsed;

            if (truncated) {
                setText('log-truncation-note', `⚠ Showing last ${MAX_LINES} lines. Full streaming: TODO`);
            } else {
                setText('log-truncation-note', '');
            }

            // Count levels for badges
            const counts = { INFO: 0, WARNING: 0, ERROR: 0, DEBUG: 0 };
            parsed.forEach(l => { if (counts[l.level] !== undefined) counts[l.level]++; });
            setText('badge-info', counts.INFO);
            setText('badge-warn', counts.WARNING);
            setText('badge-error', counts.ERROR);

            applyFilter();
            App.showToast('Log loaded', 'success');

        } catch (err) {
            showEmptyState('⚠️', 'Failed to read log', err.message || String(err));
            console.error('[LogsPanel.loadLog]', err);
        } finally {
            if (loadBtn) { loadBtn.disabled = false; loadBtn.textContent = '↻ Load Log'; }
        }
    }

    function showEmptyState(icon, title, desc) {
        const c = document.getElementById('log-output');
        if (c) c.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:50px;color:var(--text-muted);text-align:center;">
        <div style="font-size:32px;margin-bottom:12px;">${icon}</div>
        <div style="font-size:14px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">${title}</div>
        <div style="font-size:12px;max-width:300px;white-space:pre-line;">${desc}</div>
      </div>`;
    }

    // ── Export (design note 3 — export filtered lines only) ───

    async function exportLog() {
        if (_parsedLines.length === 0) {
            App.showToast('No log data loaded to export', 'error');
            return;
        }

        // Build export content from currently-visible (filtered) entries
        const q = _activeSearch.trim().toLowerCase();
        const lvl = _activeLevel;

        const filteredLines = _parsedLines.filter(l => {
            const levelOk = lvl === 'all' || lvl === l.level.toLowerCase();
            const searchOk = !q || l.raw.toLowerCase().includes(q);
            return levelOk && searchOk;
        });

        const exportContent = [
            `# Neutralino Log Export`,
            `# Exported: ${new Date().toISOString()}`,
            `# Source:   ${_resolvedPath}`,
            `# Filter:   level=${lvl}  search="${q || '(none)'}"`,
            `# Lines:    ${filteredLines.length} of ${_parsedLines.length}`,
            `# NOTE:     Streaming for large logs is a future improvement.`,
            '',
            ...filteredLines.map(l => l.raw),
        ].join('\n');

        try {
            // Design note 5: showSaveDialog for destination
            const savePath = await Neutralino.os.showSaveDialog(
                'Export Log As…',
                { defaultPath: 'neutralino-export.log', filters: [{ name: 'Log files', extensions: ['log', 'txt'] }] }
            );
            if (!savePath) return; // user cancelled

            await Neutralino.filesystem.writeFile(savePath, exportContent);
            App.showToast(`Exported ${filteredLines.length} lines → ${savePath.split('/').pop()}`, 'success', 4000);
        } catch (err) {
            await showError('Export Failed', err.message || String(err));
        }
    }

    // ── Init ──────────────────────────────────────────────────

    function init() {
        document.getElementById('btn-load-log')?.addEventListener('click', loadLog);
        document.getElementById('btn-export-log')?.addEventListener('click', exportLog);
        document.getElementById('log-filter')?.addEventListener('change', applyFilter);
        document.getElementById('log-search')?.addEventListener('input', applyFilter);

        // Enable controls
        ['btn-load-log', 'btn-export-log', 'log-filter', 'log-search']
            .forEach(id => { const el = document.getElementById(id); if (el) el.disabled = false; });

        // Auto-load on open
        loadLog();
    }

    return { init, loadLog, exportLog };
})();
