/**
 * Profile Clipboard Isolator - Page World Injected Script
 *
 * Runs in the MAIN world (same JS environment as the page).
 *
 * BUG HISTORY & ROOT CAUSES
 * ──────────────────────────
 * Bug 1 — Copy button (navigator.clipboard.writeText) not stored:
 *   The fallback override path did `OriginalClipboard[name] = fn` which
 *   overwrote the original prototype method with our function. Then our
 *   writeText called `OriginalClipboard.writeText.call(...)` which was now
 *   OUR OWN function → infinite recursion → caught silently → nothing stored.
 *   FIX: Save originals into a closure BEFORE any override is applied.
 *        Override Clipboard.prototype directly (not the instance). Call saved
 *        originals by reference, not via OriginalClipboard[name].
 *
 * Bug 2 — copy event handler misses programmatic copies (execCommand):
 *   Many copy buttons do: select hidden element → execCommand('copy').
 *   Our handler read window.getSelection() which was empty → bailed out.
 *   FIX: Always read e.clipboardData.getData() first. It is populated by the
 *        browser with the actual data being written, regardless of selection.
 *        Only fall back to getSelection() if clipboardData is empty.
 *
 * Bug 3 — User gesture lost for original writeText call:
 *   We called sendToBackground (async) BEFORE calling the original writeText.
 *   The user-activation context (required for clipboard write) can expire.
 *   FIX: Call the original writeText FIRST (synchronously preserves gesture),
 *        then store to profile store asynchronously.
 *
 * SHORTCUT:
 *   Windows/Linux: Ctrl + Alt + Shift
 *   Mac:           Cmd  + Alt + Shift
 */

(function () {
  "use strict";

  // Guard against double-injection
  if (window.__pciInjected) return;
  window.__pciInjected = true;

  // ── Promise-based bridge to background ──────────────────────────────────────
  let _requestId = 0;
  const _pending = new Map();

  window.addEventListener("__pci_from_bg__", (event) => {
    const { requestId, response } = event.detail;
    const resolve = _pending.get(requestId);
    if (resolve) {
      _pending.delete(requestId);
      resolve(response);
    }
  });

  function sendToBackground(message) {
    return new Promise((resolve) => {
      const requestId = ++_requestId;
      _pending.set(requestId, resolve);
      window.dispatchEvent(
        new CustomEvent("__pci_to_bg__", { detail: { requestId, message } })
      );
    });
  }

  // ── Helper: extract text/html from ClipboardItem array ──────────────────────
  async function extractTextFromItems(items) {
    for (const item of items) {
      if (item.types.includes("text/plain")) {
        const blob = await item.getType("text/plain");
        return await blob.text();
      }
    }
    return "";
  }

  async function extractHtmlFromItems(items) {
    for (const item of items) {
      if (item.types.includes("text/html")) {
        const blob = await item.getType("text/html");
        return await blob.text();
      }
    }
    return "";
  }

  // ── Override Clipboard.prototype — save originals FIRST ─────────────────────
  //
  // CRITICAL: We save references to the original functions into a plain object
  // BEFORE any override is applied. The overrides then call these saved
  // references directly. This completely avoids the infinite-recursion trap
  // that happens when you try to call "the original" via the prototype after
  // you've already replaced it.
  //
  // We override Clipboard.prototype (not the instance) so the hooks work even
  // if a site cached `const wt = navigator.clipboard.writeText` before our
  // script ran — prototype-level changes are still visible through the chain.

  const _orig = {
    writeText: Clipboard.prototype.writeText,
    readText:  Clipboard.prototype.readText,
    write:     Clipboard.prototype.write,
    read:      Clipboard.prototype.read,
  };

  /**
   * writeText — intercept, let the ORIGINAL run first (preserves user gesture),
   * then asynchronously mirror the value into the profile store.
   */
  Clipboard.prototype.writeText = async function (text) {
    // 1. Call the real writeText first so the site's copy button works normally
    //    and the user-activation window is consumed by the legitimate call.
    let result;
    try {
      result = await _orig.writeText.call(this, text);
    } catch (err) {
      // Original failed (e.g. no permission) — that's the site's problem.
      // We still store it in our profile clipboard.
    }

    // 2. Store in profile clipboard (async, doesn't need the user gesture)
    sendToBackground({ type: "CLIPBOARD_WRITE", text: String(text), html: "" });

    return result;
  };

  /**
   * readText — return value from profile store instead of OS clipboard.
   * This isolates reads so that profiles don't see each other's data.
   */
  Clipboard.prototype.readText = async function () {
    const result = await sendToBackground({ type: "CLIPBOARD_READ" });
    return result?.text ?? "";
  };

  /**
   * write — same dual-store approach as writeText, for rich ClipboardItem writes.
   */
  Clipboard.prototype.write = async function (items) {
    // Run the real write first to preserve user gesture
    let result;
    try {
      result = await _orig.write.call(this, items);
    } catch (_) {}

    // Extract text/html and store in profile clipboard
    const text = await extractTextFromItems(items);
    const html = await extractHtmlFromItems(items);
    sendToBackground({ type: "CLIPBOARD_WRITE", text, html });

    return result;
  };

  /**
   * read — return items from profile store.
   */
  Clipboard.prototype.read = async function () {
    const result = await sendToBackground({ type: "CLIPBOARD_READ" });
    const text = result?.text ?? "";
    const html = result?.html ?? "";
    const blobs = [["text/plain", new Blob([text], { type: "text/plain" })]];
    if (html) blobs.push(["text/html", new Blob([html], { type: "text/html" })]);
    return [new ClipboardItem(Object.fromEntries(blobs))];
  };

  // ── DOM copy / cut events — catch execCommand-based copy buttons ─────────────
  //
  // Many copy buttons work like this:
  //   const el = document.createElement('textarea');
  //   el.value = textToCopy;
  //   document.body.appendChild(el);
  //   el.select();
  //   document.execCommand('copy');   ← fires a "copy" DOM event
  //   document.body.removeChild(el);
  //
  // When this happens, window.getSelection() may be empty or point to the
  // temporary element that was already removed. But e.clipboardData always
  // contains the actual data being written.
  //
  // FIX: Read e.clipboardData FIRST. Only fall back to getSelection() if empty.

  function getPageSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return { text: "", html: "" };
    const range = sel.getRangeAt(0);
    const text = sel.toString();
    const div = document.createElement("div");
    try { div.appendChild(range.cloneContents()); } catch (_) {}
    return { text, html: div.innerHTML };
  }

  document.addEventListener(
    "copy",
    (e) => {
      let text = "";
      let html = "";

      // Priority 1: read directly from the event's clipboardData.
      // This is populated for ALL copy operations (keyboard, execCommand, etc.)
      // and contains exactly what the browser is about to write to the OS clipboard.
      try {
        text = e.clipboardData.getData("text/plain") || "";
        html = e.clipboardData.getData("text/html")  || "";
      } catch (_) {}

      // Priority 2: fall back to window selection (e.g. if clipboardData is
      // restricted or empty due to browser quirks)
      if (!text) {
        const sel = getPageSelection();
        text = sel.text;
        html = sel.html;
      }

      if (!text) return; // genuinely nothing to store

      // Mirror to profile store WITHOUT preventing default —
      // the OS clipboard still gets written normally so regular Ctrl+V works.
      sendToBackground({ type: "CLIPBOARD_WRITE", text, html });
    },
    true // capture phase: run before page handlers
  );

  document.addEventListener(
    "cut",
    (e) => {
      let text = "";
      let html = "";

      try {
        text = e.clipboardData.getData("text/plain") || "";
        html = e.clipboardData.getData("text/html")  || "";
      } catch (_) {}

      if (!text) {
        const sel = getPageSelection();
        text = sel.text;
        html = sel.html;
      }

      if (!text) return;

      sendToBackground({ type: "CLIPBOARD_WRITE", text, html });
      // Don't prevent default — let the browser handle the cut normally
    },
    true
  );

  // ── Ctrl+Alt+Shift — ISOLATED PASTE from profile store ──────────────────────
  //
  // Detected when all three modifiers (ctrl/cmd + alt + shift) are held and
  // the key being pressed is one of the modifiers themselves (meaning the user
  // just completed the chord without needing an extra key).
  //
  // We use keydown (not the paste event) because:
  //  - We must prevent default synchronously
  //  - Then we can safely await the async profile store read
  //  - Then insert text programmatically — no event context expiry issues
  //
  // SHADOW DOM SUPPORT:
  //   document.activeElement stops at the shadow host boundary. We walk
  //   .shadowRoot.activeElement recursively to find the truly focused node.
  //   We also inspect e.composedPath() which crosses shadow boundaries and
  //   gives us the real event target even inside closed/open shadow roots.

  /**
   * Walk shadowRoot.activeElement chains to find the deepest focused element.
   * Falls back to document.activeElement if no shadow nesting is found.
   */
  function deepActiveElement(root) {
    root = root || document;
    let el = root.activeElement;
    if (!el) return null;
    // Recurse into open shadow roots
    while (el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    return el;
  }

  /**
   * Find the first editable element in the event's composedPath.
   * This crosses shadow DOM boundaries and gives us the true target
   * even when document.activeElement only shows the shadow host.
   */
  function editableTargetFromPath(e) {
    let path;
    try { path = e.composedPath(); } catch (_) { path = []; }
    for (const node of path) {
      if (!(node instanceof Element)) continue;
      const tag = node.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return node;
      if (node.isContentEditable) return node;
    }
    return null;
  }

  /**
   * Insert text into an INPUT or TEXTAREA, compatible with React/Vue
   * controlled inputs by using the native value setter so that React's
   * internal fiber is also updated before the synthetic events fire.
   */
  function insertIntoInputEl(el, text) {
    const start = el.selectionStart ?? el.value.length;
    const end   = el.selectionEnd   ?? el.value.length;
    const newVal = el.value.slice(0, start) + text + el.value.slice(end);

    // Use native setter to bypass React's property descriptor override
    const nativeSetter =
      Object.getOwnPropertyDescriptor(el.constructor.prototype, "value")?.set ||
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set ||
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;

    if (nativeSetter) {
      nativeSetter.call(el, newVal);
    } else {
      el.value = newVal;
    }

    // Restore cursor position after the inserted text
    const cursor = start + text.length;
    try { el.selectionStart = el.selectionEnd = cursor; } catch (_) {}

    // Fire events so React/Vue/Angular reconcilers pick up the change
    el.dispatchEvent(new InputEvent("input",  { bubbles: true, composed: true, data: text, inputType: "insertText" }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  }

  /**
   * Insert text into a contenteditable element, respecting the selection
   * that may live inside a shadow DOM (getSelection() on the shadow root's
   * document context when available).
   */
  function insertIntoContentEditable(el, text) {
    // Prefer execCommand — it handles undo stacks and fires proper events
    let inserted = false;
    try { inserted = document.execCommand("insertText", false, text); } catch (_) {}
    if (inserted) return;

    // Fallback: manually manipulate the selection/range
    // Try to get the shadow-root-local selection if available
    const root = el.getRootNode();
    const sel = (root && root !== document && typeof root.getSelection === "function")
      ? root.getSelection()
      : window.getSelection();

    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      // Only operate if the range is inside our target element
      if (el.contains(range.commonAncestorContainer) ||
          range.commonAncestorContainer === el) {
        range.deleteContents();
        range.insertNode(document.createTextNode(text));
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
    }

    // Last resort: append to end of element
    el.appendChild(document.createTextNode(text));
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
  }

  let _pasteTriggered = false;

  document.addEventListener(
    "keydown",
    async (e) => {
      const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
      const mod   = isMac ? e.metaKey : e.ctrlKey;

      // Must have Ctrl/Cmd + Alt + Shift all held simultaneously
      if (!mod || !e.altKey || !e.shiftKey) {
        _pasteTriggered = false;
        return;
      }

      // The key pressed must itself be a modifier (chord completion, no extra key)
      const isModKey = e.key === "Control" || e.key === "Alt" ||
                       e.key === "Shift"   || e.key === "Meta";
      if (!isModKey) return;

      // Debounce: fire only once per chord press
      if (_pasteTriggered) return;
      _pasteTriggered = true;

      // Auto-reset when any modifier is released
      document.addEventListener("keyup", () => { _pasteTriggered = false; },
        { capture: true, once: true });

      e.preventDefault();
      e.stopImmediatePropagation();

      // Async read is safe here — we've already prevented the default action
      const result = await sendToBackground({ type: "CLIPBOARD_READ" });
      const text   = result?.text ?? "";

      if (!text) {
        console.debug("[PCI] Profile clipboard is empty — nothing to paste");
        return;
      }

      // ── Find the real focused element ──────────────────────────────────────
      // Preference order:
      //  1. composedPath() target — crosses shadow boundaries
      //  2. deepActiveElement()   — walks shadowRoot.activeElement chain
      //  3. document.activeElement — plain fallback

      let target = editableTargetFromPath(e) || deepActiveElement() || document.activeElement;

      // INPUT / TEXTAREA (including shadow-DOM-hosted ones)
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        insertIntoInputEl(target, text);
        return;
      }

      // contenteditable (including shadow-DOM-hosted ones)
      if (target && target.isContentEditable) {
        insertIntoContentEditable(target, text);
        return;
      }

      // Generic fallback — try execCommand on whatever is focused
      try { document.execCommand("insertText", false, text); } catch (_) {}
    },
    true
  );

  // ── Visual hint on first load ────────────────────────────────────────────────
  (function showHintOnce() {
    if (sessionStorage.getItem("__pci_hint_shown__")) return;
    sessionStorage.setItem("__pci_hint_shown__", "1");

    const hint = document.createElement("div");
    hint.id = "__pci_hint__";
    hint.textContent = "📋 PCI Active — Use Ctrl+Alt+Shift for isolated paste";
    Object.assign(hint.style, {
      position:      "fixed",
      bottom:        "20px",
      right:         "20px",
      zIndex:        "2147483647",
      background:    "linear-gradient(135deg, #8b5cf6, #6d28d9)",
      color:         "#fff",
      fontFamily:    "system-ui, sans-serif",
      fontSize:      "12px",
      fontWeight:    "600",
      padding:       "9px 16px",
      borderRadius:  "10px",
      boxShadow:     "0 4px 20px rgba(139,92,246,0.5)",
      pointerEvents: "none",
      opacity:       "0",
      transform:     "translateY(10px)",
      transition:    "opacity 0.3s ease, transform 0.3s ease",
    });

    const show = () => {
      document.body?.appendChild(hint);
      requestAnimationFrame(() => {
        hint.style.opacity   = "1";
        hint.style.transform = "translateY(0)";
      });
      setTimeout(() => {
        hint.style.opacity   = "0";
        hint.style.transform = "translateY(10px)";
        setTimeout(() => hint.remove(), 400);
      }, 4000);
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", show, { once: true });
    } else {
      show();
    }
  })();

  console.debug("[PCI] Profile Clipboard Isolator active on", location.hostname,
    "| Isolated paste: Ctrl+Alt+Shift");
})();
