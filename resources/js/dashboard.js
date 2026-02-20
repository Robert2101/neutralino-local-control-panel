/**
 * dashboard.js — System Info Dashboard module
 * Phase 2: Local System Control Panel
 *
 * Fetches CPU, RAM, Disk, OS, and Uptime data via Neutralino.os.execCommand.
 * Supports macOS (Darwin) and Linux. Detected via NL_OS global.
 *
 * Exports: DashboardPanel.init()
 */

const DashboardPanel = (() => {
    let _refreshTimer = null;
    const REFRESH_INTERVAL = 5000; // ms

    // ── Helpers ───────────────────────────────────────────────

    /** Run a shell command and return stdout string (throws on error) */
    async function exec(cmd) {
        const result = await Neutralino.os.execCommand(cmd);
        if (result.exitCode !== 0) throw new Error(result.stdErr || `Command failed: ${cmd}`);
        return result.stdOut.trim();
    }

    /** Safely update a DOM element's text content */
    function setText(id, value) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    }

    /** Set a progress bar width + color */
    function setBar(id, percent) {
        const el = document.getElementById(id);
        if (!el) return;
        el.style.width = `${Math.min(percent, 100)}%`;
        // Color shifts: green → yellow → red
        if (percent > 85) el.style.background = 'var(--red)';
        else if (percent > 60) el.style.background = 'var(--yellow)';
        else el.style.background = 'var(--accent)';
    }

    // ── macOS parsers ────────────────────────────────────────

    /** macOS: parse `top -l 2 -n 0` CPU usage line */
    async function getCpuMac() {
        // -l 2 gives two samples; we take the second (more accurate)
        const out = await exec("top -l 2 -n 0 | grep 'CPU usage' | tail -1");
        // e.g. "CPU usage: 12.5% user, 8.3% sys, 79.2% idle"
        const idleMatch = out.match(/([\d.]+)%\s+idle/);
        if (!idleMatch) return { display: '—', percent: 0, sub: out };
        const idle = parseFloat(idleMatch[1]);
        const used = (100 - idle).toFixed(1);
        return { display: `${used}%`, percent: parseFloat(used), sub: out };
    }

    /** macOS: parse vm_stat + hw.memsize for RAM */
    async function getRamMac() {
        const [vmStat, memSize] = await Promise.all([
            exec('vm_stat'),
            exec('sysctl -n hw.memsize'),
        ]);

        // Total physical RAM in bytes
        const totalBytes = parseInt(memSize, 10);
        const totalGb = (totalBytes / 1024 ** 3).toFixed(1);

        // Page size is 4096 bytes on ARM/Intel macOS
        const pageSize = 4096;
        const getPages = (label) => {
            const m = vmStat.match(new RegExp(`${label}[^:]*:\\s+(\\d+)`));
            return m ? parseInt(m[1], 10) : 0;
        };

        const free = getPages('Pages free');
        const inactive = getPages('Pages inactive');
        const specul = getPages('Pages speculative');
        // "free" from a user perspective = free + inactive + speculative
        const availBytes = (free + inactive + specul) * pageSize;
        const usedBytes = totalBytes - availBytes;
        const usedGb = (usedBytes / 1024 ** 3).toFixed(1);
        const percent = ((usedBytes / totalBytes) * 100).toFixed(0);

        return {
            display: `${usedGb} GB`,
            percent: parseFloat(percent),
            sub: `of ${totalGb} GB total (${percent}% used)`,
        };
    }

    /** macOS: parse sw_vers for OS name */
    async function getOsMac() {
        const out = await exec('sw_vers');
        const name = (out.match(/ProductName:\s+(.+)/) || [])[1] || 'macOS';
        const version = (out.match(/ProductVersion:\s+(.+)/) || [])[1] || '';
        const build = (out.match(/BuildVersion:\s+(.+)/) || [])[1] || '';
        return { display: name, sub: `${version} (${build})` };
    }

    // ── Linux parsers ────────────────────────────────────────

    /** Linux: compute CPU usage from /proc/stat delta (two reads, 500ms apart) */
    async function getCpuLinux() {
        const read = async () => {
            const out = await exec("grep '^cpu ' /proc/stat");
            const nums = out.split(/\s+/).slice(1).map(Number);
            const idle = nums[3] + (nums[4] || 0); // idle + iowait
            const total = nums.reduce((a, b) => a + b, 0);
            return { idle, total };
        };

        const s1 = await read();
        await new Promise(r => setTimeout(r, 500));
        const s2 = await read();

        const dIdle = s2.idle - s1.idle;
        const dTotal = s2.total - s1.total;
        const used = dTotal === 0 ? 0 : (((dTotal - dIdle) / dTotal) * 100).toFixed(1);
        return { display: `${used}%`, percent: parseFloat(used), sub: 'CPU load (user + sys)' };
    }

    /** Linux: parse `free -m` for RAM */
    async function getRamLinux() {
        const out = await exec('free -m');
        const line = out.split('\n').find(l => l.startsWith('Mem:'));
        if (!line) return { display: '—', percent: 0, sub: 'Could not read /proc/meminfo' };
        const parts = line.trim().split(/\s+/);
        const total = parseInt(parts[1], 10);
        const used = parseInt(parts[2], 10);
        const percent = ((used / total) * 100).toFixed(0);
        return {
            display: `${(used / 1024).toFixed(1)} GB`,
            percent: parseFloat(percent),
            sub: `of ${(total / 1024).toFixed(1)} GB total (${percent}% used)`,
        };
    }

    /** Linux: uname for OS info */
    async function getOsLinux() {
        const out = await exec('uname -srm');
        // Try to get distro name
        let distro = '';
        try { distro = await exec("grep '^PRETTY_NAME' /etc/os-release | cut -d'\"' -f2"); } catch { }
        return { display: distro || 'Linux', sub: out };
    }

    // ── Shared ────────────────────────────────────────────────

    async function getDisk() {
        const out = await exec('df -h /');
        const line = out.split('\n')[1];
        const p = line.trim().split(/\s+/);
        // df columns: Filesystem Size Used Avail Use% Mountpoint
        const used = p[2];
        const total = p[1];
        const pctStr = p[4]; // e.g. "72%"
        const percent = parseInt(pctStr, 10);
        return {
            display: pctStr,
            percent,
            sub: `${used} used of ${total}`,
        };
    }

    async function getUptime() {
        const isLinux = (typeof NL_OS !== 'undefined') && NL_OS === 'Linux';
        const cmd = isLinux ? 'uptime -p' : 'uptime';
        const out = await exec(cmd);
        if (isLinux) return out; // "up 2 hours, 3 minutes"
        // macOS uptime: " 1:45  up 3 days, 2:12, 2 users, load averages: 1.23 1.45 1.67"
        const m = out.match(/up\s+(.+?),\s+\d+\s+user/);
        return m ? `up ${m[1]}` : out;
    }

    // ── Core fetch ────────────────────────────────────────────

    async function fetchAll() {
        const isMac = (typeof NL_OS !== 'undefined') && NL_OS === 'Darwin';
        const isLinux = (typeof NL_OS !== 'undefined') && NL_OS === 'Linux';

        // Show loading state
        setText('refresh-btn-text', '↻ Refreshing…');
        document.getElementById('btn-refresh') &&
            (document.getElementById('btn-refresh').disabled = true);

        try {
            // CPU & RAM are OS-specific; Disk & Uptime are shared
            const [cpu, ram, disk, uptime, os] = await Promise.all([
                isMac ? getCpuMac() : isLinux ? getCpuLinux() : Promise.resolve({ display: 'N/A', percent: 0, sub: 'OS not supported' }),
                isMac ? getRamMac() : isLinux ? getRamLinux() : Promise.resolve({ display: 'N/A', percent: 0, sub: 'OS not supported' }),
                getDisk(),
                getUptime(),
                isMac ? getOsMac() : isLinux ? getOsLinux() : Promise.resolve({ display: NL_OS || 'Unknown', sub: '' }),
            ]);

            // Update CPU card
            setText('cpu-val', cpu.display);
            setText('cpu-sub', cpu.sub.substring(0, 60));
            setBar('cpu-bar', cpu.percent);

            // Phase 7: CPU alert integration (suppression-aware — re-arms after normalise)
            if (typeof SettingsPanel !== 'undefined') {
                SettingsPanel.onCpuUpdate(cpu.percent);
            }

            // Update RAM card
            setText('ram-val', ram.display);
            setText('ram-sub', ram.sub);
            setBar('ram-bar', ram.percent);

            // Update Disk card
            setText('disk-val', disk.display);
            setText('disk-sub', disk.sub);
            setBar('disk-bar', disk.percent);

            // Update OS card
            setText('os-val', os.display);
            setText('os-sub', os.sub);

            // Update Uptime
            setText('uptime-val', uptime);

            // Last updated timestamp
            const now = new Date().toLocaleTimeString();
            setText('last-updated', `Last updated: ${now}`);

        } catch (err) {
            console.error('[DashboardPanel.fetchAll]', err);
            App.showToast(`Dashboard error: ${err.message}`, 'error');
        } finally {
            setText('refresh-btn-text', '↻ Refresh');
            const btn = document.getElementById('btn-refresh');
            if (btn) btn.disabled = false;
        }
    }

    // ── Auto-refresh ──────────────────────────────────────────

    function startAutoRefresh() {
        stopAutoRefresh();
        _refreshTimer = setInterval(fetchAll, REFRESH_INTERVAL);
    }

    function stopAutoRefresh() {
        if (_refreshTimer !== null) {
            clearInterval(_refreshTimer);
            _refreshTimer = null;
        }
    }

    // ── Init (called by router when panel is loaded) ──────────

    function init() {
        // Wire up the refresh button
        const btn = document.getElementById('btn-refresh');
        if (btn) btn.addEventListener('click', fetchAll);

        // Initial data load
        fetchAll();

        // Start polling
        startAutoRefresh();
    }

    // Public API
    return { init, fetchAll, stopAutoRefresh };
})();
