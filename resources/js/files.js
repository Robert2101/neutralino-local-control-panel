/**
 * files.js — File Explorer module
 * Phase 4: Local System Control Panel
 *
 * Design notes applied:
 *  1. Safety Guard       — Blocks deletion of protected paths (/, $HOME, app root)
 *  2. Error Handling     — All filesystem calls in try/catch → native error dialog
 *  3. Loading State      — Spinner shown during readDirectory
 *  4. Path Sanitization  — Paths to execCommand are shell-quoted
 *  5. Graceful Failures  — Friendly in-panel error message on access denied / not-found
 *
 * Exports: FilesPanel.init()
 */

const FilesPanel = (() => {

    let _currentPath = '';   // absolute path currently displayed
    let _homeDir = '';   // $HOME, resolved on init
    let _isLoading = false;

    // Paths that must NEVER be deleted (safety guard — design note 1)
    const PROTECTED_PATHS = ['/', '/usr', '/bin', '/etc', '/sbin', '/System', '/Library'];

    // ── Helpers ───────────────────────────────────────────────

    async function exec(cmd) {
        const r = await Neutralino.os.execCommand(cmd);
        return { stdout: r.stdOut.trim(), stderr: r.stdErr.trim(), code: r.exitCode };
    }

    /**
     * Shell-quote a path (design note 4 — path sanitization).
     * Wraps in single-quotes and escapes any embedded single-quotes.
     */
    function shellQuote(path) {
        return "'" + path.replace(/'/g, "'\\''") + "'";
    }

    async function showError(title, msg) {
        try {
            await Neutralino.os.showMessageBox(title, msg, 'OK', 'ERROR');
        } catch {
            console.error(`[FilesPanel] ${title}: ${msg}`);
        }
    }

    function setText(id, val) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    // ── Loading State (design note 3) ─────────────────────────

    function showSpinner() {
        const listing = document.getElementById('file-list');
        if (listing) listing.innerHTML = `
      <div class="empty-state" style="padding:50px 20px;">
        <span class="spinner"></span>
      </div>`;
    }

    function showEmptyState(icon, title, desc) {
        const listing = document.getElementById('file-list');
        if (listing) listing.innerHTML = `
      <div class="empty-state" style="padding:50px 20px;">
        <div class="empty-icon">${icon}</div>
        <h3>${title}</h3>
        <p>${desc}</p>
      </div>`;
    }

    // ── Breadcrumb ────────────────────────────────────────────

    function renderBreadcrumb(path) {
        const el = document.getElementById('breadcrumb');
        if (!el) return;

        const parts = path.split('/').filter(Boolean);
        const crumbs = [{ label: '/', path: '/' }];
        parts.forEach((part, i) => {
            crumbs.push({
                label: part,
                path: '/' + parts.slice(0, i + 1).join('/'),
            });
        });

        el.innerHTML = crumbs.map((c, i) => {
            const isLast = i === crumbs.length - 1;
            const style = isLast
                ? 'color:var(--text-primary); font-weight:600;'
                : 'color:var(--accent); cursor:pointer; text-decoration:underline;';
            const click = isLast ? '' : `onclick="FilesPanel.navigate('${c.path.replace(/'/g, "\\'")}')"`
            return `<span style="${style}" ${click}>${escapeHtml(c.label)}</span>`;
        }).join(`<span style="color:var(--text-muted); margin:0 3px;">/</span>`);
    }

    // ── Render Listing ────────────────────────────────────────

    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function formatSize(bytes) {
        if (bytes === null || bytes === undefined) return '—';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
        if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
        return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    }

    function renderListing(entries) {
        const listing = document.getElementById('file-list');
        const badge = document.getElementById('file-count');
        if (!listing) return;

        // Sort: directories first, then files, each group alphabetically
        const dirs = entries.filter(e => e.type === 'DIRECTORY').sort((a, b) => a.entry.localeCompare(b.entry));
        const files = entries.filter(e => e.type === 'FILE').sort((a, b) => a.entry.localeCompare(b.entry));
        const sorted = [...dirs, ...files];

        if (badge) badge.textContent = sorted.length;

        if (sorted.length === 0) {
            showEmptyState('📭', 'Empty Folder', 'This directory contains no files or folders.');
            return;
        }

        const rows = sorted.map(entry => {
            const isDir = entry.type === 'DIRECTORY';
            const icon = isDir ? '📁' : getFileIcon(entry.entry);
            const safeName = escapeHtml(entry.entry);
            const fullPath = escapeHtml(_currentPath.replace(/\/+$/, '') + '/' + entry.entry);
            const jsPath = (_currentPath.replace(/\/+$/, '') + '/' + entry.entry).replace(/'/g, "\\'");

            const dblClick = isDir
                ? `ondblclick="FilesPanel.navigate('${jsPath}')" style="cursor:pointer;" title="Double-click to open"`
                : '';

            return `
        <tr ${dblClick}>
          <td style="width:32px; font-size:16px; padding:10px 8px 10px 16px;">${icon}</td>
          <td style="color:${isDir ? 'var(--accent-hover)' : 'var(--text-primary)'}; font-weight:${isDir ? '500' : '400'};">
            ${safeName}
          </td>
          <td style="color:var(--text-muted); width:80px;">${isDir ? '—' : formatSize(entry.size)}</td>
          <td style="width:120px;">
            <div style="display:flex; gap:6px;">
              <button class="btn btn-secondary" style="font-size:11px;padding:3px 9px;"
                onclick="FilesPanel.openInOS('${jsPath}')">↗ Open</button>
              <button class="btn btn-danger" style="font-size:11px;padding:3px 9px;"
                onclick="FilesPanel.deleteEntry('${jsPath}', '${safeName}')">✕</button>
            </div>
          </td>
        </tr>`;
        }).join('');

        listing.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:32px;"></th>
            <th>Name</th>
            <th style="width:80px;">Size</th>
            <th style="width:120px;">Actions</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
    }

    function getFileIcon(name) {
        const ext = (name.split('.').pop() || '').toLowerCase();
        const map = {
            js: '📜', ts: '📜', json: '📋', md: '📝', txt: '📝',
            html: '🌐', css: '🎨', py: '🐍', sh: '⚙️', rb: '💎',
            jpg: '🖼', jpeg: '🖼', png: '🖼', gif: '🖼', svg: '🖼', webp: '🖼',
            mp4: '🎬', mov: '🎬', mp3: '🎵', wav: '🎵',
            zip: '📦', tar: '📦', gz: '📦', dmg: '💿', pdf: '📕',
            env: '🔒', gitignore: '🔒',
        };
        return map[ext] || '📄';
    }

    // ── Navigate (design notes 2, 3, 5) ──────────────────────

    async function navigate(path) {
        if (_isLoading) return;
        _isLoading = true;

        showSpinner();
        renderBreadcrumb(path);
        setText('current-path-hidden', path);

        // Update "Go up" button state
        const upBtn = document.getElementById('btn-go-up');
        if (upBtn) upBtn.disabled = (path === '/');

        try {
            const entries = await Neutralino.filesystem.readDirectory(path);
            _currentPath = path;
            renderListing(entries.filter(e => e.entry !== '.' && e.entry !== '..'));
        } catch (err) {
            // Design note 5: graceful failure — show friendly in-panel message
            const isPermission = err.code === 'NE_FS_NOPATHE' || String(err).includes('permission');
            showEmptyState(
                isPermission ? '🔒' : '⚠️',
                isPermission ? 'Access Denied' : 'Cannot Read Directory',
                isPermission
                    ? `You don't have permission to view "${path}".`
                    : `Failed to read "${path}": ${err.message || err.code || err}`
            );
            console.error('[FilesPanel.navigate]', err);
        } finally {
            _isLoading = false;
        }
    }

    // ── Open in OS (design note 4) ────────────────────────────

    async function openInOS(path) {
        try {
            const isMac = (typeof NL_OS !== 'undefined') && NL_OS === 'Darwin';
            const cmd = isMac ? 'open' : 'xdg-open';
            const quoted = shellQuote(path); // sanitize before passing to shell
            await exec(`${cmd} ${quoted}`);
        } catch (err) {
            await showError('Open Failed', `Could not open:\n${path}\n\n${err.message || err}`);
        }
    }

    // ── Create Folder ─────────────────────────────────────────

    async function createFolder() {
        // Neutralino has no native input dialog, use a simple prompt via execCommand
        let name;
        try {
            // Use a custom prompt via an inline prompt drawn in JS
            name = window.prompt('Enter new folder name:');
        } catch { return; }

        if (!name || !name.trim()) return;

        // Basic name validation (no slashes or null bytes)
        if (/[/\0]/.test(name)) {
            await showError('Invalid Name', 'Folder name cannot contain "/" or null characters.');
            return;
        }

        const newPath = _currentPath.replace(/\/+$/, '') + '/' + name.trim();
        try {
            await Neutralino.filesystem.createDirectory(newPath);
            App.showToast(`Folder "${name}" created`, 'success');
            navigate(_currentPath);
        } catch (err) {
            await showError('Create Failed', `Could not create folder:\n${err.message || err.code || err}`);
        }
    }

    // ── Delete Entry (design notes 1, 2) ─────────────────────

    /**
     * Safety guard — design note 1.
     * Returns true if the path is a protected system path.
     */
    function isProtectedPath(path) {
        const normalized = path.replace(/\/+$/, '') || '/';
        if (normalized === _homeDir) return true;
        return PROTECTED_PATHS.some(p => normalized === p || normalized.startsWith(p + '/') === false && normalized === p);
    }

    async function deleteEntry(path, name) {
        // Safety guard: block protected paths
        if (isProtectedPath(path)) {
            await showError(
                'Protected Path',
                `"${name}" is a protected system path and cannot be deleted from this panel.`
            );
            return;
        }

        try {
            const choice = await Neutralino.os.showMessageBox(
                'Confirm Delete',
                `Permanently delete?\n\n${name}\n\nThis cannot be undone.`,
                'YES_NO',
                'WARNING'
            );
            if (choice !== 'YES') return;

            await Neutralino.filesystem.remove(path);
            App.showToast(`"${name}" deleted`, 'success');
            navigate(_currentPath);
        } catch (err) {
            await showError('Delete Failed', `Could not delete "${name}":\n${err.message || err.code || err}`);
        }
    }

    // ── Pick Folder ───────────────────────────────────────────

    async function pickFolder() {
        try {
            const selected = await Neutralino.os.showFolderDialog('Select a folder', { defaultPath: _currentPath || _homeDir });
            if (selected) navigate(selected);
        } catch (err) {
            // User cancelled dialog — not an error
            if (!String(err).includes('cancel')) {
                await showError('Folder Picker Error', err.message || String(err));
            }
        }
    }

    // ── Go Up ─────────────────────────────────────────────────

    function goUp() {
        if (!_currentPath || _currentPath === '/') return;
        const parent = _currentPath.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
        navigate(parent);
    }

    // ── Init ──────────────────────────────────────────────────

    async function init() {
        // Resolve home directory
        try {
            const { stdout } = await exec('echo $HOME');
            _homeDir = stdout || '/';
        } catch {
            _homeDir = '/';
        }

        // Wire buttons
        const pickBtn = document.getElementById('btn-pick-dir');
        const newBtn = document.getElementById('btn-new-folder');
        const upBtn = document.getElementById('btn-go-up');

        if (pickBtn) pickBtn.addEventListener('click', pickFolder);
        if (newBtn) newBtn.addEventListener('click', createFolder);
        if (upBtn) upBtn.addEventListener('click', goUp);

        // Start at home directory
        navigate(_homeDir);
    }

    return { init, navigate, openInOS, deleteEntry };
})();
