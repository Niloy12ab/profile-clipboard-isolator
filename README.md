# Profile Clipboard Isolator

A Manifest V3 Chromium browser extension that isolates clipboard state per browser profile. Each browser profile maintains its own private clipboard and history so synchronized or multi-profile browser sessions do not overwrite each other's copied values.

## Features

- **Per-Profile Isolated Clipboard**: Stores copied text and HTML inside `chrome.storage.local`, scoped to the current browser profile.
- **Web Clipboard API Interception**: Overrides `Clipboard.prototype.writeText`, `readText`, `write`, and `read` in the page `MAIN` world (`injected.js`) while preserving user activation for native `writeText`/`write` calls.
- **CSP-Resilient Copy & Cut Capture**: Captures DOM `copy` and `cut` events in both the `MAIN` world and the `ISOLATED` content script (`content.js`) so copies inside `<input>`, `<textarea>`, `contenteditable`, and pages with strict `script-src` CSPs are still recorded.
- **Isolated Paste Shortcut**: Press `Ctrl + Alt + Shift` (Windows/Linux) or `Cmd + Alt + Shift` (macOS) to paste directly from the profile's isolated clipboard into `<input>`, `<textarea>`, `contenteditable`, React/Vue controlled inputs, and Shadow DOM targets.
- **Clipboard History Popup**: View the active isolated clipboard value and up to 20 recent history entries in the extension popup (`popup.html`), restore any history item, copy an item to the OS clipboard, or clear history.

## Project Structure

- [`manifest.json`](manifest.json) — Extension manifest (Manifest V3) defining permissions (`storage`, `scripting`, `tabs`, `clipboardRead`, `clipboardWrite`), content scripts, service worker, and icons.
- [`background.js`](background.js) — Background service worker managing isolated clipboard state, history (up to 20 entries), message handling, and `MAIN`-world script re-injection on tab navigation.
- [`content.js`](content.js) — Content script (`ISOLATED` world) that injects `injected.js`, bridges page events to the background worker, and provides fallback `copy`/`cut` capture.
- [`injected.js`](injected.js) — Page-world script (`MAIN` world) overriding `Clipboard.prototype`, listening for `copy`/`cut`, handling the `Ctrl+Alt+Shift` / `Cmd+Alt+Shift` isolated paste chord, and showing a one-time session hint.
- [`popup.html`](popup.html) & [`popup.js`](popup.js) — Popup UI to inspect the active isolated clipboard, restore from history, copy to the OS clipboard, or clear saved data.
- `icons/` — Extension icons (`icon16.png`, `icon48.png`, `icon128.png`).

## Installation (Load Unpacked)

1. Clone or download this repository.
2. Open `chrome://extensions/` in Chrome (or your Chromium-based browser).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the project folder.

## Usage

- Copy or cut text normally (`Ctrl+C` / `Cmd+C`, `Ctrl+X` / `Cmd+X`, or page copy buttons) — the extension mirrors it into the current profile's isolated clipboard store.
- Focus any editable field and press `Ctrl + Alt + Shift` (Windows/Linux) or `Cmd + Alt + Shift` (macOS) to paste from the current profile's isolated clipboard.
- Click the **Profile Clipboard Isolator** toolbar icon to view the current isolated value, browse the last 20 copied items, restore an earlier entry, or copy an entry to the OS clipboard.
