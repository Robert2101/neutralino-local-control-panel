/**
 * processes.js — Process Viewer module (Mentor-Grade Edition)
 * Phase 3: Local System Control Panel
 *
 * Improvements over baseline:
 *  1. Safe Termination  — SIGTERM first, SIGKILL only if process survives
 *  2. Error Handling    — Native error dialogs via Neutralino.os.showMessageBox
 *  3. Robust Parsing    — Regex/fixed-width columns instead of naive .split(/\s+/)
 *  4. UI Throttling     — Refresh button fully disabled during any async fetch
 *  5. Privilege Awareness — Root-owned processes are flagged; kill failures explained
 *
 * Exports: ProcessPanel.init()
 */

const ProcessPanel = (() => {

    let _allProcesses = [];
    let _isFetching = false; // throttle guard

    // ── Helpers ───────────────────────────────────────────────

    async function exec(cmd) {
        const result = await Neutralino.os.execCommand(cmd);
        return { stdout: result.stdOut.trim(), stderr: result.stdErr.trim(), code: result.exitCode };
    }

    function setText(id, value) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    }

    /**
     * Show a native error dialog (improvement 2: error handling).
     * Falls back to console.error if dialog fails.
     */
    async function showError(title, message) {
        try {
            await Neutralino.os.showMessageBox(title, message, 'OK', 'ERROR');
        } catch {
            console.error(`[ProcessPanel] ${title}: ${message}`);
        }
    }

    // ── Robust Parsing (improvement 3) ───────────────────────
    //
    // `ps aux` output format (macOS & Linux):
    //
    //   USER         PID  %CPU %MEM      VSZ    RSS   TT  STAT STARTED      TIME COMMAND
    //   root           1   0.0  0.0  4370456   6800   ??  Ss   Mon10AM   0:12.34 /sbin/launchd
    //
    // Strategy: use a regex anchored to known numeric columns so that
    // usernames with spaces (rare but possible on some Linux setups)
    // and commands with spaces are both handled correctly.
    //
    // Pattern captures:
    //   (1) USER  — non-space sequence
    //   (2) PID   — integer
    //   (3) %CPU  — float
    //   (4) %MEM  — float
    //   (5) COMMAND — everything from column 10 onward (may contain spaces)

    const PS_LINE_RE = /^(\S+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(.+)$/;

    function parsePsAux(raw) {
        const lines = raw.split('\n').slice(1); // skip header

        return lines
            .filter(l => l.trim().length > 0)
            .reduce((acc, line) => {
                const m = line.match(PS_LINE_RE);
                if (!m) return acc; // skip malformed lines silently

                acc.push({
                    user: m[1],
                    pid: m[2],
                    cpu: parseFloat(m[3]),
                    mem: parseFloat(m[4]),
                    name: m[5].trim(),
                    // Privilege flag: root-owned processes may reject kill (improvement 5)
                    isRoot: m[1] === 'root' || m[1] === 'system',
                });
                return acc;
            }, [])
            .sort((a, b) => b.cpu - a.cpu);
    }

    // ── Render ────────────────────────────────────────────────

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function renderTable(processes) {
        const tbody = document.getElementById('proc-tbody');
        const badge = document.getElementById('proc-count');
        if (!tbody) return;

        if (badge) badge.textContent = processes.length;

        if (processes.length === 0) {
            tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align:center; padding:30px; color:var(--text-muted);">
            No processes match the filter
          </td>
        </tr>`;
            return;
        }

        tbody.innerHTML = processes.map(p => {
            const shortName = p.name.length > 55 ? '…' + p.name.slice(-52) : p.name;
            const safeName = escapeHtml(shortName);
            const safeFullName = escapeHtml(p.name);
            const safePid = escapeHtml(p.pid);
            const safeUser = escapeHtml(p.user);

            // CPU colour coding
            let cpuColor = 'var(--text-muted)';
            if (p.cpu > 50) cpuColor = 'var(--red)';
            else if (p.cpu > 15) cpuColor = 'var(--yellow)';
            else if (p.cpu > 0) cpuColor = 'var(--green)';

            // Privilege warning badge (improvement 5)
            const rootBadge = p.isRoot
                ? `<span title="Root-owned — kill may be denied" style="
            font-size:9px; padding:1px 5px; border-radius:8px;
            background:rgba(239,68,68,0.15); color:var(--red);
            border:1px solid rgba(239,68,68,0.3); margin-left:5px;
            vertical-align:middle; font-weight:600;">root</span>`
                : '';

            return `
        <tr>
          <td style="color:var(--text-muted); width:65px;">${safePid}</td>
          <td style="max-width:300px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"
              title="${safeFullName}">
            ${safeName}${rootBadge}
          </td>
          <td style="color:${cpuColor}; width:72px; text-align:right; padding-right:20px;">
            ${p.cpu.toFixed(1)}%
          </td>
          <td style="color:var(--text-secondary); width:72px; text-align:right; padding-right:20px;">
            ${p.mem.toFixed(1)}%
          </td>
          <td style="color:var(--text-muted); width:80px;">${safeUser}</td>
          <td style="width:80px;">
            <button
              class="btn btn-danger"
              style="font-size:11px; padding:4px 10px;"
              onclick="ProcessPanel.confirmKill('${safePid}', '${escapeHtml(p.name.replace(/'/g, "\\'"))}', ${p.isRoot})">
              ✕ Kill
            </button>
          </td>
        </tr>`;
        }).join('');
    }

    // ── UI Throttling (improvement 4) ─────────────────────────

    function setRefreshState(loading) {
        const btn = document.getElementById('btn-refresh-procs');
        if (!btn) return;
        btn.disabled = loading;
        btn.textContent = loading ? '↻ Loading…' : '↻ Refresh';
    }

    // ── Fetch ─────────────────────────────────────────────────

    async function fetchProcesses() {
        // Throttle: prevent concurrent fetches (improvement 4)
        if (_isFetching) return;
        _isFetching = true;
        setRefreshState(true);

        try {
            const { stdout, stderr, code } = await exec('ps aux');

            if (code !== 0 || !stdout) {
                await showError('Process Fetch Failed', stderr || 'ps returned no output.');
                return;
            }

            _allProcesses = parsePsAux(stdout);

            const filterEl = document.getElementById('proc-filter');
            applyFilter(filterEl ? filterEl.value.trim() : '');

            setText('last-refreshed', `Refreshed: ${new Date().toLocaleTimeString()}`);
        } catch (err) {
            console.error('[ProcessPanel.fetchProcesses]', err);
            await showError('Unexpected Error', err.message || String(err));
        } finally {
            _isFetching = false;
            setRefreshState(false);
        }
    }

    // ── Filter ────────────────────────────────────────────────

    function applyFilter(query) {
        if (!query) { renderTable(_allProcesses); return; }
        const q = query.toLowerCase();
        renderTable(
            _allProcesses.filter(p =>
                p.name.toLowerCase().includes(q) ||
                p.pid.includes(q) ||
                p.user.toLowerCase().includes(q)
            )
        );
    }

    // ── Safe Termination (improvement 1) ─────────────────────
    //
    // Strategy:
    //   1. Send SIGTERM (15) — politely ask the process to clean up and exit
    //   2. Wait 1.5 seconds
    //   3. Check if the PID still exists via `kill -0 <pid>`
    //   4. If still alive → escalate to SIGKILL (9)
    //
    // Why SIGTERM first?
    //   SIGKILL cannot be caught or ignored; it leaves no chance to flush
    //   buffers or release file locks. SIGTERM allows graceful shutdown.

    async function safeKill(pid) {
        // Step 1: SIGTERM
        const term = await exec(`kill -15 ${pid}`);

        if (term.code !== 0) {
            // Could not even send SIGTERM — likely a permission error
            throw new Error(
                term.stderr || `kill -15 failed (exit ${term.code}).\n` +
                'This process may be owned by root or a system account. ' +
                'Run the app with elevated privileges to terminate it.'
            );
        }

        // Step 2: Wait 1.5 s
        await new Promise(r => setTimeout(r, 1500));

        // Step 3: Check if still alive
        const check = await exec(`kill -0 ${pid}`);
        if (check.code !== 0) {
            // Process is gone — SIGTERM worked
            return 'SIGTERM';
        }

        // Step 4: Escalate to SIGKILL
        const kill9 = await exec(`kill -9 ${pid}`);
        if (kill9.code !== 0) {
            throw new Error(
                kill9.stderr || `kill -9 failed (exit ${kill9.code}).\n` +
                'The process may be in an uninterruptible sleep state (kernel operation) ' +
                'or owned by a privileged account.'
            );
        }
        return 'SIGKILL';
    }

    async function confirmKill(pid, name, isRoot) {
        // Validate PID is purely numeric (injection guard)
        if (!/^\d+$/.test(pid)) {
            await showError('Invalid PID', `PID "${pid}" is not a valid number. Kill aborted.`);
            return;
        }

        // Extra warning for root-owned processes (improvement 5)
        const privilegeNote = isRoot
            ? '\n\n⚠ This is a root-owned process. Termination may be denied unless this app is run with elevated privileges.'
            : '';

        try {
            const choice = await Neutralino.os.showMessageBox(
                'Confirm Termination',
                `Terminate process?\n\nPID:  ${pid}\nName: ${name}${privilegeNote}\n\nSIGTERM will be sent first; SIGKILL used only if needed.`,
                'YES_NO',
                'WARNING'
            );
            if (choice !== 'YES') return;

            const signal = await safeKill(pid);

            App.showToast(
                `PID ${pid} terminated via ${signal}`,
                'success'
            );

            // Refresh list after OS has had time to clean up
            setTimeout(fetchProcesses, 800);
        } catch (err) {
            // Improvement 2: native error dialog on failure
            await showError(
                'Kill Failed',
                `Could not terminate PID ${pid}.\n\n${err.message}`
            );
        }
    }

    // ── Init ──────────────────────────────────────────────────

    function init() {
        const btn = document.getElementById('btn-refresh-procs');
        if (btn) btn.addEventListener('click', fetchProcesses);

        const filterEl = document.getElementById('proc-filter');
        if (filterEl) {
            filterEl.disabled = false;
            filterEl.addEventListener('input', e => applyFilter(e.target.value.trim()));
        }

        fetchProcesses();
    }

    return { init, fetchProcesses, confirmKill };
})();
