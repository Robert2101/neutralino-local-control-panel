/**
 * main.js — Neutralino initialization entry point
 *
 * This file:
 *  1. Initializes the Neutralino JS client
 *  2. Sets up global event listeners (tray, window close, etc.)
 *  3. Navigates to the default panel
 */

// Initialize Neutralino
Neutralino.init();

// ── Event Listeners ─────────────────────────────────────────

// Handle window close button
Neutralino.events.on('windowClose', () => {
    Neutralino.app.exit(0);
});

// Ready: navigate to dashboard as the default panel
Neutralino.events.on('ready', async () => {
    console.log('[main] Neutralino ready');

    try {
        // Set the window title (confirms window.* API works)
        await Neutralino.window.setTitle('Local System Control Panel');
    } catch (err) {
        console.warn('[main] Could not set window title:', err);
    }

    // Load the dashboard panel on startup
    App.navigate('dashboard');
});