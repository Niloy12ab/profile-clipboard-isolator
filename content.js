/**
 * Profile Clipboard Isolator - Content Script
 *
 * Runs in the ISOLATED world (extension context) inside every page.
 * Jobs:
 *  1. Inject injected.js into the MAIN world (Clipboard API overrides + paste shortcut).
 *  2. Bridge MAIN-world CustomEvents to the background service worker.
 *  3. Directly capture copy/cut events as a CSP-bypass fallback:
 *     - Content scripts are exempt from page CSP, so this always runs.
 *     - Reads e.clipboardData, input/textarea selection, and window.getSelection().
 *     - Sends to background directly (no CustomEvent bridge needed).
 *     - Deduplication in background.js prevents double-storage when injected.js
 *       also captures the same event.
 */

(function () {
  "use strict";

  // ── 1. Inject the page-world script ─────────────────────────────────────────
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("injected.js");
  script.onload = () => script.remove();
  (document.head || document.documentElement).appendChild(script);

  // ── 2. Message bridge ────────────────────────────────────────────────────────
  window.addEventListener("__pci_to_bg__", (event) => {
    const { requestId, message } = event.detail;
    chrome.runtime.sendMessage(message, (response) => {
      void chrome.runtime.lastError; // suppress unchecked error warning
      window.dispatchEvent(
        new CustomEvent("__pci_from_bg__", {
          detail: { requestId, response },
        })
      );
    });
  });

  // ── 3. Direct copy/cut capture (CSP-bypass, ISOLATED world) ─────────────────
  //
  // WHY THIS EXISTS:
  //   injected.js (MAIN world) captures copy events too, but it can fail to load
  //   when a page has a strict script-src CSP that blocks the extension script URL.
  //   Content scripts are NOT subject to page CSP, so this listener ALWAYS fires.
  //
  // DATA SOURCES (in priority order):
  //   a) e.clipboardData.getData()  — works for execCommand-based programmatic copies
  //   b) el.selectionStart/End      — works for <input> / <textarea> Ctrl+C
  //      (window.getSelection() does NOT include input/textarea selections in Chrome)
  //   c) window.getSelection()      — works for contenteditable and regular DOM text

  function captureClipboardEvent(e) {
    let text = "", html = "";

    // a) clipboardData — populated by Chrome for execCommand copies and some browsers
    try {
      text = e.clipboardData?.getData("text/plain") || "";
      html = e.clipboardData?.getData("text/html")  || "";
    } catch (_) {}

    // b) input / textarea selection via composedPath
    if (!text) {
      try {
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        for (const node of path) {
          if (node instanceof HTMLElement &&
              (node.tagName === "INPUT" || node.tagName === "TEXTAREA") &&
              typeof node.selectionStart === "number") {
            const s   = node.selectionStart;
            const end = node.selectionEnd;
            if (typeof node.value === "string" && end > s) {
              text = node.value.slice(s, end);
              break;
            }
          }
        }
      } catch (_) {}
    }

    // b2) Fallback: check document.activeElement directly
    //     (composedPath can be empty if the event already finished propagating)
    if (!text) {
      try {
        const active = document.activeElement;
        if (active &&
            (active.tagName === "INPUT" || active.tagName === "TEXTAREA") &&
            typeof active.selectionStart === "number") {
          const s   = active.selectionStart;
          const end = active.selectionEnd;
          if (typeof active.value === "string" && end > s) {
            text = active.value.slice(s, end);
          }
        }
      } catch (_) {}
    }

    // c) window.getSelection() — contenteditable, regular DOM text
    if (!text) {
      try {
        text = window.getSelection()?.toString() || "";
      } catch (_) {}
    }

    if (!text) return;

    // Send directly to background — no CustomEvent bridge needed from content script
    chrome.runtime.sendMessage({ type: "CLIPBOARD_WRITE", text, html }, () => {
      void chrome.runtime.lastError;
    });
  }

  // Use capture phase on document so we fire before any page handler can
  // call stopImmediatePropagation and before the selection is potentially cleared.
  document.addEventListener("copy", captureClipboardEvent, true);
  document.addEventListener("cut",  captureClipboardEvent, true);

})();
