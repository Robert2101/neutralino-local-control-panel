/**
 * app.js — Client-side router for Local System Control Panel
 *
 * Responsibilities:
 *  - navigateTo(panel): fetch & inject panel HTML, update sidebar state
 *  - showToast(message, type): display temporary notification
 *  - quit(): gracefully exit via Neutralino.app.exit()
 */

const App = (() => {
    // Track the currently loaded panel name
    let currentPanel = null;

    /**
     * Navigate to a named panel.
     * Fetches /panels/<name>.html and injects into #panel.
     *
     * @param {string} name - Panel name (dashboard | processes | files | commands | logs)
     */
    async function navigate(name) {
        if (name === currentPanel) return; // No-op if already on this panel

        // Update sidebar active state
        document
            .querySelectorAll('.nav-item')
            .forEach(el => el.classList.remove('active'));

        const navEl = document.getElementById(`nav-${name}`);
        if (navEl) navEl.classList.add('active');

        // Update status bar text
        const statusEl = document.getElementById('status-text');
        if (statusEl) statusEl.textContent = 'Loading…';

        // Load the panel HTML
        const panelEl = document.getElementById('panel');
        try {
            const res = await fetch(`panels/${name}.html`);
            if (!res.ok) throw new Error(`Panel "${name}" not found (HTTP ${res.status})`);

            const html = await res.text();
            panelEl.innerHTML = html;

            // Trigger fade-in on the inserted wrapper
            const wrapper = panelEl.firstElementChild;
            if (wrapper) wrapper.classList.add('panel-fade-in');

            currentPanel = name;

            // Run panel-specific init function if defined (e.g. DashboardPanel.init())
            const moduleMap = {
                dashboard: () => typeof DashboardPanel !== 'undefined' && DashboardPanel.init(),
                processes: () => typeof ProcessPanel !== 'undefined' && ProcessPanel.init(),
                files: () => typeof FilesPanel !== 'undefined' && FilesPanel.init(),
                commands: () => typeof CommandPanel !== 'undefined' && CommandPanel.init(),
                logs: () => typeof LogsPanel !== 'undefined' && LogsPanel.init(),
            };
            if (moduleMap[name]) moduleMap[name]();

            if (statusEl) statusEl.textContent = 'Ready';
        } catch (err) {
            panelEl.innerHTML = `
        <div class="empty-state panel-fade-in">
          <div class="empty-icon">⚠️</div>
          <h3>Panel failed to load</h3>
          <p>${err.message}</p>
        </div>`;
            if (statusEl) statusEl.textContent = 'Error';
            console.error('[App.navigate]', err);
        }
    }

    /**
     * Show a temporary toast notification.
     *
     * @param {string} message
     * @param {'info'|'success'|'error'} type
     * @param {number} duration - ms before auto-dismiss (default 3000)
     */
    function showToast(message, type = 'info', duration = 3000) {
        const container = document.getElementById('toast-container');
        if (!container) return;

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        container.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transition = 'opacity 300ms';
            setTimeout(() => toast.remove(), 300);
        }, duration);
    }

    /**
     * Gracefully quit the application via Neutralino.
     */
    async function quit() {
        try {
            await Neutralino.app.exit(0);
        } catch (err) {
            console.error('[App.quit]', err);
        }
    }

    // Public API
    return { navigate, showToast, quit };
})();
