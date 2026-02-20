# Local System Control Panel

A lightweight desktop app built with [Neutralinojs](https://neutralino.js.org) for monitoring and managing your local machine. No Electron, no Node.js — just a small native binary with a web UI.

---

<p align="center">
  <img src="./screenshots/Pic1.png" width="800" title="Control Panel Dashboard">
</p>

<p align="center">
  <img src="./screenshots/Pic2.png" width="800" title="Control Panel Dashboard">
</p>

## What it does

- **Dashboard** — live CPU, RAM, disk, uptime and OS info, refreshed every 5 seconds
- **Process Viewer** — lists running processes sorted by CPU; kill with SIGTERM (SIGKILL fallback after 1.5s); flags root-owned processes
- **File Explorer** — browse directories, create folders, delete entries, open in Finder
- **Command Runner** — runs a small set of whitelisted commands (`pwd`, `ls`, `df`, `uname`, etc.) with shell operator and injection guards
- **Log Viewer** — reads `neutralinojs.log`, colour-codes by level, filters, highlights search matches, and exports filtered lines
- **Settings** — accent colour, dark/darker theme, always-on-top, CPU alert threshold; all persisted to `settings.json`

## Stack

- [Neutralinojs](https://neutralino.js.org) — lightweight desktop runtime
- Vanilla HTML / CSS / JS — no frontend framework, no bundler

## Run locally

```bash
# Install the CLI once
npm i -g @neutralinojs/neu

# Clone and run
git clone <your-repo>
cd neutralino-local-control-panel
neu run
```

Requires the Neutralino binaries for your platform (already in the repo for macOS arm64).

## Project layout

```
resources/
  panels/       # one HTML file per panel
  js/           # one JS module per panel + app.js router
  styles.css    # design system (CSS custom properties)
neutralino.config.json
```

## License

MIT
