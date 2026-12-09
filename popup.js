/**
 * Profile Clipboard Isolator - Popup Script
 */

const currentTextEl   = document.getElementById("currentText");
const historyContainer = document.getElementById("historyContainer");
const copyCurrentBtn  = document.getElementById("copyCurrentBtn");
const clearCurrentBtn = document.getElementById("clearCurrentBtn");
const clearHistoryBtn = document.getElementById("clearHistoryBtn");
const toastEl         = document.getElementById("toast");

let toastTimer = null;

// ── Toast helper ──────────────────────────────────────────────────────────────
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2000);
}

// ── Time formatting ───────────────────────────────────────────────────────────
function timeAgo(ts) {
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 5)  return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// ── Load & render clipboard state ─────────────────────────────────────────────
function loadState() {
  chrome.runtime.sendMessage({ type: "CLIPBOARD_READ" }, (res) => {
    const text = res?.text ?? "";
    if (text) {
      currentTextEl.textContent = text;
      currentTextEl.classList.remove("empty");
    } else {
      currentTextEl.textContent = "Nothing copied yet in this profile";
      currentTextEl.classList.add("empty");
    }
  });

  chrome.runtime.sendMessage({ type: "GET_HISTORY" }, (res) => {
    const history = res?.history ?? [];
    renderHistory(history);
  });
}

function renderHistory(history) {
  if (!history || history.length === 0) {
    historyContainer.innerHTML = `
      <div class="history-empty">
        <span class="history-empty-icon">🗂️</span>
        Start copying to build history
      </div>`;
    return;
  }

  const list = document.createElement("div");
  list.className = "history-list";

  history.forEach((entry, index) => {
    const item = document.createElement("div");
    item.className = "history-item" + (index === 0 ? " active" : "");
    item.title = entry.text;

    item.innerHTML = `
      <div class="history-item-content">
        <div class="history-item-text">${escapeHtml(entry.text)}</div>
        <div class="history-item-time">${timeAgo(entry.timestamp)}</div>
      </div>
      <div class="history-item-actions">
        <button class="btn-icon restore-btn" data-index="${index}" title="Restore as active clipboard">↩️</button>
        <button class="btn-icon copy-os-btn" data-text="${escapeAttr(entry.text)}" title="Copy to OS clipboard">📋</button>
      </div>`;

    list.appendChild(item);
  });

  historyContainer.innerHTML = "";
  historyContainer.appendChild(list);

  // Restore button
  historyContainer.querySelectorAll(".restore-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const index = parseInt(btn.dataset.index);
      chrome.runtime.sendMessage({ type: "RESTORE_FROM_HISTORY", index }, () => {
        showToast("✅ Clipboard restored!");
        loadState();
      });
    });
  });

  // Copy to OS clipboard button
  historyContainer.querySelectorAll(".copy-os-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      navigator.clipboard.writeText(btn.dataset.text)
        .then(() => showToast("📋 Copied to OS clipboard!"))
        .catch(() => showToast("❌ Could not access OS clipboard"));
    });
  });
}

// ── Actions ───────────────────────────────────────────────────────────────────
copyCurrentBtn.addEventListener("click", () => {
  const text = currentTextEl.textContent;
  if (!text || currentTextEl.classList.contains("empty")) return;
  navigator.clipboard.writeText(text)
    .then(() => showToast("📋 Copied to OS clipboard!"))
    .catch(() => showToast("❌ Could not access OS clipboard"));
});

clearCurrentBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "CLIPBOARD_WRITE", text: "", html: "" }, () => {
    showToast("🗑️ Clipboard cleared");
    loadState();
  });
});

clearHistoryBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "CLEAR_HISTORY" }, () => {
    showToast("🗑️ History cleared");
    loadState();
  });
});

// ── Utilities ─────────────────────────────────────────────────────────────────
function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return str.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ── Init ──────────────────────────────────────────────────────────────────────
loadState();

// Refresh timestamps every 30 seconds while popup is open
setInterval(loadState, 30_000);
