import {
  deriveKeypairFromCode,
  generateIdentityCode,
  signNonce,
  validateIdentityCode,
} from "./identity-crypto.js";

const API_BASE = "https://actual-metaverse.toprakozcanmusic.workers.dev";
const SESSION_KEY = "am_user_session_token";

const openBtn = document.getElementById("open-auth-btn");
const dialog = document.getElementById("auth-dialog");
const closeBtn = document.getElementById("auth-close-btn");

const choiceLoginBtn = document.getElementById("auth-choice-login");
const choiceRegisterBtn = document.getElementById("auth-choice-register");
const confirmCancelBtn = document.getElementById("auth-confirm-cancel");
const confirmOkBtn = document.getElementById("auth-confirm-ok");

const generatedCodeEl = document.getElementById("auth-generated-code");
const downloadTxtBtn = document.getElementById("auth-download-txt");
const createNoteEl = document.getElementById("auth-create-note");
const createBackBtn = document.getElementById("auth-create-back");
const createEnterBtn = document.getElementById("auth-create-enter");

const codeInput = document.getElementById("auth-code-input");
const restoreNoteEl = document.getElementById("auth-restore-note");
const restoreBackBtn = document.getElementById("auth-restore-back");
const restoreEnterBtn = document.getElementById("auth-restore-enter");

const doneHeadingEl = document.getElementById("auth-done-heading");
const donePlayerIdEl = document.getElementById("auth-done-player-id");
const doneNoteEl = document.getElementById("auth-done-note");
const doneCloseBtn = document.getElementById("auth-done-close");

const errorEl = document.getElementById("auth-error");

let pendingNewCode = "";
let downloaded = false;
let busy = false;

if (openBtn && dialog) {
  function setError(message) {
    if (!errorEl) return;
    if (!message) {
      errorEl.hidden = true;
      errorEl.textContent = "";
      return;
    }
    errorEl.hidden = false;
    errorEl.textContent = message;
  }

  let panelSwapTimer = null;

  function swapPanel(name) {
    for (const section of dialog.querySelectorAll("[data-auth-panel]")) {
      section.classList.remove("is-leaving");
      section.hidden = section.dataset.authPanel !== name;
    }
    setError("");
    const next = dialog.querySelector(`[data-auth-panel="${name}"]`);
    const focusTarget = next && next.querySelector("button:not([disabled]), input");
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  // Mevcut adim tum ogeleriyle ayni anda soner, yeni adim sirayla (metin, sonra buton) belirir
  function showPanel(name) {
    if (panelSwapTimer) {
      clearTimeout(panelSwapTimer);
      panelSwapTimer = null;
    }
    const current = Array.from(dialog.querySelectorAll("[data-auth-panel]")).find((s) => !s.hidden);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!dialog.open || !current || current.dataset.authPanel === name || reduce) {
      swapPanel(name);
      return;
    }
    current.classList.add("is-leaving");
    panelSwapTimer = setTimeout(() => {
      panelSwapTimer = null;
      swapPanel(name);
    }, 320);
  }

  function clearCreateFlow() {
    pendingNewCode = "";
    downloaded = false;
    generatedCodeEl.textContent = "---- · ---- · ---- · ----";
    downloadTxtBtn.textContent = "Download .txt";
    createNoteEl.textContent = "Download the key file before continuing. It is never saved on the server.";
    createEnterBtn.disabled = true;
  }

  async function refreshActionStates() {
    createEnterBtn.disabled = busy || !pendingNewCode || !downloaded;
    const raw = codeInput.value.trim();
    if (!raw) {
      restoreEnterBtn.disabled = true;
      restoreNoteEl.textContent = "Enter the key from your saved .txt file.";
      return;
    }
    const check = await validateIdentityCode(raw);
    restoreEnterBtn.disabled = busy || !check.ok;
    restoreNoteEl.textContent = check.ok ? "Key format verified." : check.reason || "Invalid key format.";
  }

  async function startCreateFlow() {
    clearCreateFlow();
    const { formatted } = await generateIdentityCode();
    pendingNewCode = formatted;
    generatedCodeEl.textContent = formatted;
    showPanel("create");
    await refreshActionStates();
  }

  async function apiPost(path, payload) {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Server error (${res.status})`);
    }
    return data;
  }

  async function submitAuth(mode, btn, idleLabel) {
    setError("");
    busy = true;
    btn.textContent = "Verifying...";
    await refreshActionStates();

    try {
      const rawCode = mode === "create" ? pendingNewCode : codeInput.value.trim();
      const { publicKeyHex, privateKey } = await deriveKeypairFromCode(rawCode);
      const challenge = await apiPost("/api/auth/challenge", { publicKeyHex });
      const signatureHex = await signNonce(privateKey, challenge.nonceHex);
      const result = await apiPost("/api/auth/verify", {
        publicKeyHex,
        nonceHex: challenge.nonceHex,
        signatureHex,
        mode,
      });

      if (result.sessionToken) {
        localStorage.setItem(SESSION_KEY, result.sessionToken);
      }

      doneHeadingEl.textContent = result.isNew ? "Identity Created" : "Identity Verified";
      donePlayerIdEl.textContent = result.player?.playerId || challenge.playerId || "-";
      doneNoteEl.textContent = result.isNew
        ? "Your anonymous key is registered. Keep your .txt file safe."
        : "Your Ed25519 signature has been verified.";
      showPanel("done");
      window.dispatchEvent(new Event("am:stats-refresh"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      busy = false;
      btn.textContent = idleLabel;
      await refreshActionStates();
    }
  }

  openBtn.addEventListener("click", () => {
    clearCreateFlow();
    codeInput.value = "";
    showPanel("choice");
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    document.body.style.overflow = "hidden";
    choiceRegisterBtn.focus();
  });

  function closeModal() {
    if (dialog.classList.contains("is-closing")) return;
    dialog.classList.add("is-closing");
    setTimeout(() => {
      dialog.classList.remove("is-closing");
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
      document.body.style.overflow = "";
      clearCreateFlow();
      codeInput.value = "";
    }, 210);
  }

  closeBtn.addEventListener("click", closeModal);
  doneCloseBtn.addEventListener("click", closeModal);
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeModal();
  });

  if (choiceLoginBtn) {
    choiceLoginBtn.addEventListener("click", async () => {
      codeInput.value = "";
      showPanel("restore");
      await refreshActionStates();
      codeInput.focus();
    });
  }

  choiceRegisterBtn.addEventListener("click", () => {
    clearCreateFlow();
    showPanel("confirm-create");
    confirmOkBtn.focus();
  });

  if (confirmCancelBtn) {
    confirmCancelBtn.addEventListener("click", () => {
      clearCreateFlow();
      showPanel("choice");
      choiceRegisterBtn.focus();
    });
  }

  confirmOkBtn.addEventListener("click", async () => {
    await startCreateFlow();
    downloadTxtBtn.focus();
  });

  createBackBtn.addEventListener("click", () => {
    clearCreateFlow();
    showPanel("choice");
    choiceRegisterBtn.focus();
  });

  restoreBackBtn.addEventListener("click", () => {
    codeInput.value = "";
    showPanel("choice");
    choiceLoginBtn.focus();
  });

  codeInput.addEventListener("input", () => {
    setError("");
    refreshActionStates();
  });

  downloadTxtBtn.addEventListener("click", () => {
    if (!pendingNewCode) return;
    const content = [
      "actual-metaverse",
      `Identity key: ${pendingNewCode}`,
      "",
      "This key is never stored on the server. If lost, it cannot be recovered.",
      "",
    ].join("\n");

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "actual-metaverse-key.txt";
    a.click();
    URL.revokeObjectURL(url);

    downloaded = true;
    downloadTxtBtn.textContent = "Downloaded";
    createNoteEl.textContent = "Key file saved. Keep it somewhere safe.";
    refreshActionStates();
  });

  createEnterBtn.addEventListener("click", () => submitAuth("create", createEnterBtn, "Enter"));
  restoreEnterBtn.addEventListener("click", () => submitAuth("login", restoreEnterBtn, "Sign In"));
}
