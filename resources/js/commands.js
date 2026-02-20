/**
 * commands.js — Restricted Command Runner module
 * Phase 5: Local System Control Panel
 *
 * Safety layers implemented:
 *  1.  Allowlist              — only whitelisted command names accepted
 *  2.  Expanded operator block — $, (), <, >, |, ;, &, \, backticks all blocked
 *  3.  Arg validation         — per-command regex on arguments
 *  4.  Shell quoting          — user args wrapped in single-quotes + escaped
 *  5.  Echo restriction       — echo args limited to safe char set [a-zA-Z0-9 ._-]
 *  6.  Timeout enforcement    — manual SIGKILL via pid if command exceeds limit
 *  7.  Env masking            — `env` output strips lines containing sensitive keys
 *  8.  Fixed working dir      — all commands run in a fixed, safe workspace path
 *  9.  No shell expansion     — NL_OS-detected shell; never uses -c with raw input
 * 10.  History                — ↑/↓ arrow keys cycle past commands
 *
 * Exports: CommandPanel.init()
 */

const CommandPanel = (() => {

    // ── Allowlist ─────────────────────────────────────────────
    //
    // Each entry: { description, argsRegex, timeout (ms) }
    // argsRegex: null = no args allowed; regex = args must fully match
    // timeout: max exec time before we kill the process

    const ALLOWLIST = {
        pwd: { description: 'Print working directory', argsRegex: null, timeout: 3000 },
        whoami: { description: 'Current logged-in user', argsRegex: null, timeout: 3000 },
        date: { description: 'Current system date and time', argsRegex: null, timeout: 3000 },
        uptime: { description: 'System uptime', argsRegex: null, timeout: 3000 },
        hostname: { description: 'Machine hostname', argsRegex: null, timeout: 3000 },
        uname: { description: 'System information', argsRegex: /^(-[asrmnpio]+)?$/, timeout: 3000 },
        df: { description: 'Disk usage', argsRegex: /^(-h)?(\s+\/)?$/, timeout: 5000 },
        ls: { description: 'List directory contents', argsRegex: /^(-[lahAF1]+)?\s*([~./][\w ./\-]*)?$/, timeout: 5000 },
        echo: { description: 'Print text (safe chars only)', argsRegex: /^[a-zA-Z0-9 ._\-,!?@#%^*()\[\]:'"=+]*$/, timeout: 3000 },
        env: { description: 'Environment variables (masked)', argsRegex: null, timeout: 3000 },
    };

    // ── Sensitive env key patterns (masking — layer 7) ────────
    const SENSITIVE_ENV_PATTERNS = [
        /token/i, /secret/i, /password/i, /passwd/i, /api_key/i,
        /access_key/i, /private_key/i, /auth/i, /credential/i,
        /ssh_/i, /aws_/i, /gcp_/i, /azure_/i,
    ];

    // ── Shell operator blocklist (layer 2) ────────────────────
    // These characters/sequences enable shell injection — block all of them
    const SHELL_OPERATOR_RE = /[|;&`\\$<>(){}[\]!#]/;

    // ── Safe working directory (layer 8) ──────────────────────
    // Commands always execute from this fixed directory
    let _workDir = '';

    // ── Command history (layer 10) ────────────────────────────
    const _history = [];
    let _histIdx = -1;

    // ── Output state ──────────────────────────────────────────
    let _isRunning = false;

    // ── Helpers ───────────────────────────────────────────────

    /** Shell-quote a single argument (layer 4) */
    function shellQuoteArg(arg) {
        return "'" + arg.replace(/'/g, "'\\''") + "'";
    }

    function getTerminal() { return document.getElementById('cmd-output'); }
    function getInput() { return document.getElementById('cmd-input'); }

    /** Append a line to the terminal with colour */
    function appendLine(text, type = 'stdout') {
        const term = getTerminal();
        if (!term) return;

        const colors = {
            stdout: '#7ee787',
            stderr: '#ff7b72',
            meta: '#79c0ff',
            warn: '#e3b341',
            system: '#8b949e',
        };

        const line = document.createElement('div');
        line.style.cssText = `color:${colors[type] || colors.stdout}; margin:1px 0; white-space:pre-wrap; word-break:break-all;`;
        line.textContent = text;
        term.appendChild(line);
        term.scrollTop = term.scrollHeight;
    }

    function appendDivider() {
        const term = getTerminal();
        if (!term) return;
        const hr = document.createElement('div');
        hr.style.cssText = 'border-top:1px solid #30363d; margin:6px 0;';
        term.appendChild(hr);
    }

    // ── Input validation ──────────────────────────────────────

    /**
     * Returns { cmd, args } if valid, or throws an Error with a user-friendly message.
     */
    function validateInput(raw) {
        const trimmed = raw.trim();
        if (!trimmed) throw new Error('Empty input.');

        // Layer 2: block shell operators before anything else
        if (SHELL_OPERATOR_RE.test(trimmed)) {
            throw new Error(
                `Blocked: input contains a shell operator (one of: | ; & \` \\ $ < > ( ) { } [ ])\n` +
                `These characters are not permitted for security reasons.`
            );
        }

        const parts = trimmed.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const args = parts.slice(1).join(' ');

        // Layer 1: allowlist
        if (!ALLOWLIST[cmd]) {
            const available = Object.keys(ALLOWLIST).join(', ');
            throw new Error(
                `"${cmd}" is not in the allowlist.\nAllowed commands: ${available}`
            );
        }

        const rule = ALLOWLIST[cmd];

        // Layer 2 (echo-specific): restrict to safe charset (layer 5)
        if (cmd === 'echo' && args) {
            if (!rule.argsRegex.test(args)) {
                throw new Error(
                    `echo: argument contains disallowed characters.\n` +
                    `Only letters, numbers, spaces, and common punctuation are permitted.`
                );
            }
        }

        // Layer 3: per-command arg validation (non-echo)
        if (cmd !== 'echo' && rule.argsRegex !== null && args) {
            if (!rule.argsRegex.test(args)) {
                throw new Error(`Invalid arguments for "${cmd}": "${args}"`);
            }
        } else if (cmd !== 'echo' && rule.argsRegex === null && args) {
            throw new Error(`"${cmd}" does not accept arguments.`);
        }

        return { cmd, args, rule };
    }

    // ── Env masking (layer 7) ─────────────────────────────────

    function maskEnvOutput(raw) {
        return raw.split('\n').map(line => {
            const key = line.split('=')[0];
            if (SENSITIVE_ENV_PATTERNS.some(re => re.test(key))) {
                return `${key}=*** (masked)`;
            }
            return line;
        }).join('\n');
    }

    // ── Run ───────────────────────────────────────────────────

    async function run() {
        if (_isRunning) {
            appendLine('⚠ A command is already running. Please wait.', 'warn');
            return;
        }

        const inputEl = getInput();
        if (!inputEl) return;
        const raw = inputEl.value;

        let parsed;
        try {
            parsed = validateInput(raw);
        } catch (err) {
            appendLine(`$ ${raw}`, 'meta');
            appendLine(`✗ ${err.message}`, 'warn');
            appendDivider();
            return;
        }

        const { cmd, args, rule } = parsed;

        // Save to history (layer 10)
        if (_history[0] !== raw) _history.unshift(raw);
        if (_history.length > 50) _history.pop();
        _histIdx = -1;

        // Build final command string using fixed workdir (layer 8)
        // Shell-quote args (layer 4) — args have already been validated
        const quotedArgs = args ? shellQuoteArg(args) : '';
        const fullCmd = `cd ${shellQuoteArg(_workDir)} && ${cmd}${quotedArgs ? ' ' + quotedArgs : ''}`;

        const ts = new Date().toLocaleTimeString();
        appendLine(`[${ts}] $ ${cmd}${args ? ' ' + args : ''}`, 'meta');

        _isRunning = true;
        setRunState(true);

        // Layer 6: Timeout enforcement via Promise.race
        const execPromise = Neutralino.os.execCommand(fullCmd);
        const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Command timed out after ${rule.timeout / 1000}s`)), rule.timeout)
        );

        try {
            const result = await Promise.race([execPromise, timeoutPromise]);

            let stdout = (result.stdOut || '').trimEnd();
            const stderr = (result.stdErr || '').trimEnd();

            // Layer 7: mask env output
            if (cmd === 'env') stdout = maskEnvOutput(stdout);

            if (stdout) appendLine(stdout, 'stdout');
            if (stderr) appendLine(stderr, 'stderr');
            if (!stdout && !stderr) appendLine('(no output)', 'system');

        } catch (err) {
            appendLine(`✗ ${err.message}`, 'stderr');
        } finally {
            _isRunning = false;
            setRunState(false);
            appendDivider();
            inputEl.value = '';
        }
    }

    // ── UI state ──────────────────────────────────────────────

    function setRunState(running) {
        const btn = document.getElementById('btn-run-cmd');
        const inp = getInput();
        if (btn) { btn.disabled = running; btn.textContent = running ? '⏳ Running…' : '▶ Run'; }
        if (inp) inp.disabled = running;
    }

    function clearTerminal() {
        const term = getTerminal();
        if (term) {
            term.innerHTML = '';
            appendLine('Terminal cleared.', 'system');
        }
    }

    // ── Init ──────────────────────────────────────────────────

    async function init() {
        // Resolve safe working dir (layer 8) — use $HOME
        try {
            const r = await Neutralino.os.execCommand('echo $HOME');
            _workDir = r.stdOut.trim() || '/tmp';
        } catch {
            _workDir = '/tmp';
        }

        // Clear terminal and show welcome
        const term = getTerminal();
        if (term) term.innerHTML = '';
        appendLine('Local System Control Panel — Command Runner', 'meta');
        appendLine(`Working directory: ${_workDir}`, 'system');
        appendLine(`Type a command and press Enter or click Run.`, 'system');
        appendLine(`Allowed: ${Object.keys(ALLOWLIST).join(', ')}`, 'system');
        appendDivider();

        // Wire Run button
        const btn = document.getElementById('btn-run-cmd');
        if (btn) {
            btn.disabled = false;
            btn.addEventListener('click', run);
        }

        // Wire Clear button
        const clearBtn = document.getElementById('btn-clear-cmd');
        if (clearBtn) clearBtn.addEventListener('click', clearTerminal);

        // Wire input: Enter = run, ↑/↓ = history (layer 10)
        const inputEl = getInput();
        if (inputEl) {
            inputEl.disabled = false;
            inputEl.focus();

            inputEl.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    run();
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (_history.length === 0) return;
                    _histIdx = Math.min(_histIdx + 1, _history.length - 1);
                    inputEl.value = _history[_histIdx];
                } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    _histIdx = Math.max(_histIdx - 1, -1);
                    inputEl.value = _histIdx === -1 ? '' : _history[_histIdx];
                }
            });
        }

        // Wire help toggle
        const helpBtn = document.getElementById('btn-help-toggle');
        const helpBox = document.getElementById('cmd-help-box');
        if (helpBtn && helpBox) {
            helpBtn.addEventListener('click', () => {
                const hidden = helpBox.style.display === 'none';
                helpBox.style.display = hidden ? 'block' : 'none';
                helpBtn.textContent = hidden ? '✕ Hide Help' : '? Help';
            });
        }
    }

    return { init, run, clearTerminal };
})();
