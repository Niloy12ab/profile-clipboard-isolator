/**
 * Profile Clipboard Isolator - Background Service Worker
 *
 * This service worker manages isolated clipboard state per browser profile.
 * It acts as the single source of truth for this profile's private clipboard,
 * communicating with content scripts via message passing.
 *
 * KEY INSIGHT:
 * In multi-profile browsers with a Synchronizer, the OS clipboard is shared
 * across all profiles. This extension intercepts clipboard read/write at the
 * Web API level (inside the page JS context) to redirect through a
 * profile-local store — effectively giving each profile its own clipboard.
 */

// ── Storage key for the isolated clipboard ────────────────────────────────────
const CLIPBOARD_KEY = "isolatedClipboard";
const CLIPBOARD_HTML_KEY = "isolatedClipboardHtml";
const CLIPBOARD_HISTORY_KEY = "clipboardHistory";
const MAX_HISTORY = 20;

// ── In-memory clipboard for fast synchronous-style reads ─────────────────────
let clipboardText = "";
let clipboardHtml = "";

// Load persisted clipboard on startup so it survives service-worker restarts
chrome.storage.local.get([CLIPBOARD_KEY, CLIPBOARD_HTML_KEY], (result) => {
  if (result[CLIPBOARD_KEY]) clipboardText = result[CLIPBOARD_KEY];
  if (result[CLIPBOARD_HTML_KEY]) clipboardHtml = result[CLIPBOARD_HTML_KEY];
});

// ── Message Router ─────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case "CLIPBOARD_WRITE":
      handleWrite(message.text, message.html, sendResponse);
      return true; // async

    case "CLIPBOARD_READ":
      handleRead(sendResponse);
      return true; // async

    case "GET_HISTORY":
      handleGetHistory(sendResponse);
      return true;

    case "CLEAR_HISTORY":
      handleClearHistory(sendResponse);
      return true;

    case "RESTORE_FROM_HISTORY":
      handleRestoreFromHistory(message.index, sendResponse);
      return true;

    case "GET_STATUS":
      sendResponse({ enabled: true, text: clipboardText });
      return false;

    default:
      return false;
  }
});

// ── Handlers ──────────────────────────────────────────────────────────────────

/**
 * Stores text (and optional HTML) into the profile-local clipboard.
 * Also pushes to clipboard history so the user can recall previous copies.
 */
function handleWrite(text, html, sendResponse) {
  clipboardText = text ?? "";
  clipboardHtml = html ?? "";

  const updates = {
    [CLIPBOARD_KEY]: clipboardText,
    [CLIPBOARD_HTML_KEY]: clipboardHtml,
  };

  // Append to history
  chrome.storage.local.get([CLIPBOARD_HISTORY_KEY], (result) => {
    let history = result[CLIPBOARD_HISTORY_KEY] ?? [];

    // Avoid duplicates at the top
    if (history[0]?.text !== clipboardText) {
      history.unshift({
        text: clipboardText,
        html: clipboardHtml,
        timestamp: Date.now(),
      });
      if (history.length > MAX_HISTORY) history = history.slice(0, MAX_HISTORY);
    }

    updates[CLIPBOARD_HISTORY_KEY] = history;
    chrome.storage.local.set(updates, () => {
      sendResponse({ ok: true });
    });
  });
}

/**
 * Returns the current profile-local clipboard value.
 */
function handleRead(sendResponse) {
  chrome.storage.local.get([CLIPBOARD_KEY, CLIPBOARD_HTML_KEY], (result) => {
    sendResponse({
      text: result[CLIPBOARD_KEY] ?? clipboardText,
      html: result[CLIPBOARD_HTML_KEY] ?? clipboardHtml,
    });
  });
}

/**
 * Returns the clipboard history for the popup to display.
 */
function handleGetHistory(sendResponse) {
  chrome.storage.local.get([CLIPBOARD_HISTORY_KEY], (result) => {
    sendResponse({ history: result[CLIPBOARD_HISTORY_KEY] ?? [] });
  });
}

/**
 * Clears history.
 */
function handleClearHistory(sendResponse) {
  chrome.storage.local.remove(CLIPBOARD_HISTORY_KEY, () => {
    sendResponse({ ok: true });
  });
}

/**
 * Restores a history entry as the active clipboard value.
 */
function handleRestoreFromHistory(index, sendResponse) {
  chrome.storage.local.get([CLIPBOARD_HISTORY_KEY], (result) => {
    const history = result[CLIPBOARD_HISTORY_KEY] ?? [];
    const entry = history[index];
    if (!entry) {
      sendResponse({ ok: false, error: "Index out of range" });
      return;
    }
    clipboardText = entry.text;
    clipboardHtml = entry.html;
    chrome.storage.local.set(
      { [CLIPBOARD_KEY]: clipboardText, [CLIPBOARD_HTML_KEY]: clipboardHtml },
      () => sendResponse({ ok: true, text: clipboardText })
    );
  });
}

// ── Tab injection on update ────────────────────────────────────────────────────
// Re-inject the page-world script when a tab navigates (in case CSP or
// navigation cleared the previous injection).
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        files: ["injected.js"],
        world: "MAIN", // run in page's JS world to override clipboard APIs
      })
      .catch(() => {
        // Silently ignore tabs we can't inject into (e.g. chrome:// pages)
      });
  }
});
