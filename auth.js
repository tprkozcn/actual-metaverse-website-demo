import {
  deriveKeypairFromCode,
  generateIdentityCode,
  signNonce,
  validateIdentityCode,
} from "./identity-crypto.js";
import { generateIdCardPngBlob } from "./id-card-generator.js";

const API_BASE = "https://actual-metaverse-app.toprakozcanmusic.workers.dev";
const HUB_TOKEN_KEY = "am_hub_token";
const HUB_KEY_KEY = "am_hub_key";

const openBtn = document.getElementById("open-auth-btn");
const openLoginBtn = document.getElementById("open-login-btn");
const dialog = document.getElementById("auth-dialog");
const choiceLoginBtn = document.getElementById("auth-choice-login");
const choiceRegisterBtn = document.getElementById("auth-choice-register");
const choiceBackBtn = document.getElementById("auth-choice-back");
const confirmCancelBtn = document.getElementById("auth-confirm-cancel");
const confirmOkBtn = document.getElementById("auth-confirm-ok");

const generatedCodeEl = document.getElementById("auth-generated-code");
const downloadTxtBtn = document.getElementById("auth-download-txt");
const createNoteEl = document.getElementById("auth-create-note");

const cardPreviewImg = document.getElementById("auth-card-preview");
const downloadCardBtn = document.getElementById("auth-download-card");
const readyCloseBtn = document.getElementById("auth-ready-close");
const readyHubLink = document.getElementById("auth-ready-hub");

const codeInput = document.getElementById("auth-code-input");
const restoreNoteEl = document.getElementById("auth-restore-note");
const restoreBackBtn = document.getElementById("auth-restore-back");
const restoreEnterBtn = document.getElementById("auth-restore-enter");
const hubPlayerIdEl = document.getElementById("auth-hub-player-id");

const errorEl = document.getElementById("auth-error");

let pendingNewCode = "";
let pendingPlayerId = "";
let pendingCardBlob = null;
let pendingCardUrl = "";
let registeredInDb = false;
let lastAuthResult = null;
let downloaded = false;
let cardDownloaded = false;
let openedDirectlyForLogin = false;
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
    if (pendingCardUrl) {
      URL.revokeObjectURL(pendingCardUrl);
      pendingCardUrl = "";
    }
    pendingCardBlob = null;
    if (cardPreviewImg) cardPreviewImg.removeAttribute("src");
    pendingNewCode = "";
    pendingPlayerId = "";
    registeredInDb = false;
    lastAuthResult = null;
    downloaded = false;
    cardDownloaded = false;
    generatedCodeEl.textContent = "---- · ---- · ---- · ----";
    createNoteEl.textContent = "This key is never saved on the server. Download the key file to continue.";
    downloadTxtBtn.disabled = false;
    downloadTxtBtn.textContent = "Download .txt";
    downloadCardBtn.disabled = false;
    downloadCardBtn.textContent = "Download PNG";
  }

  async function refreshActionStates() {
    downloadTxtBtn.disabled = busy || !pendingNewCode;
    downloadCardBtn.disabled = busy || !pendingNewCode || !pendingPlayerId;
    const raw = codeInput.value.trim();
    if (!raw) {
      restoreEnterBtn.disabled = true;
      restoreNoteEl.textContent = "Enter the key from your saved .txt file.";
      return;
    }
    const valid = await validateIdentityCode(raw);
    restoreEnterBtn.disabled = busy || !valid;
    restoreNoteEl.textContent = valid ? "Key format verified." : "Invalid key format.";
  }

  async function startCreateFlow() {
    clearCreateFlow();
    const formatted = await generateIdentityCode();
    const { publicKeyHex, privateKey, playerId } = await deriveKeypairFromCode(formatted);
    pendingNewCode = formatted;
    pendingPlayerId = playerId;
    generatedCodeEl.textContent = formatted;
    showPanel("create");
    await refreshActionStates();

    // Register player in DB immediately when the identity key becomes visible
    try {
      const challenge = await apiPost("/api/auth/challenge", { publicKeyHex });
      const signatureHex = await signNonce(privateKey, challenge.nonceHex);
      const result = await apiPost("/api/auth/verify", {
        publicKeyHex,
        nonceHex: challenge.nonceHex,
        signatureHex,
        mode: "create",
      });
      if (result.player?.playerId) {
        pendingPlayerId = result.player.playerId;
      }
      if (result.token || result.sessionToken) {
        sessionStorage.setItem(HUB_TOKEN_KEY, result.token || result.sessionToken);
      }
      sessionStorage.setItem(HUB_KEY_KEY, formatted);
      lastAuthResult = result;
      registeredInDb = true;
      window.dispatchEvent(new Event("am:stats-refresh"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not register identity.");
    }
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

      window.dispatchEvent(new Event("am:stats-refresh"));
      if (mode === "login") {
        const token = result.token || result.sessionToken || "";
        if (token) {
          sessionStorage.setItem(HUB_TOKEN_KEY, token);
        }
        if (rawCode) {
          sessionStorage.setItem(HUB_KEY_KEY, rawCode);
        }
        sessionStorage.setItem("am_hub_logo_intro", "1");
        if (hubPlayerIdEl) {
          hubPlayerIdEl.textContent = result.player?.playerId || challenge.playerId || "-";
        }
        showPanel("hub-ready");
        return;
      }
      openBtn.innerHTML =
        '<span>Registered</span><svg class="check-icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 8.5L6.3 11.8L13 4.5"></path></svg>';
      openBtn.classList.add("is-registered");
      openBtn.disabled = true;
      closeModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      busy = false;
      btn.textContent = idleLabel;
      await refreshActionStates();
    }
  }

  openBtn.addEventListener("click", () => {
    openedDirectlyForLogin = false;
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

  if (openLoginBtn) {
    openLoginBtn.addEventListener("click", async () => {
      openedDirectlyForLogin = true;
      clearCreateFlow();
      codeInput.value = "";
      showPanel("restore");
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
      document.body.style.overflow = "hidden";
      await refreshActionStates();
      codeInput.focus();
    });
  }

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

  if (choiceBackBtn) {
    choiceBackBtn.addEventListener("click", closeModal);
  }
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

  restoreBackBtn.addEventListener("click", () => {
    codeInput.value = "";
    if (openedDirectlyForLogin) {
      closeModal();
      return;
    }
    showPanel("choice");
    choiceLoginBtn?.focus();
  });

  codeInput.addEventListener("input", () => {
    setError("");
    refreshActionStates();
  });

  function triggerTxtDownload() {
    const playerIdValue = pendingPlayerId || "-";
    const content = [
      "actual-metaverse",
      "",
      "player id:",
      playerIdValue,
      "",
      "identity key:",
      pendingNewCode,
      "",
      "This key is never stored on the server. If lost, it cannot be recovered.",
      "",
    ].join("\n");

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `actual-metaverse-${playerIdValue}.txt`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    downloaded = true;
  }

  async function ensureCardPreview() {
    if (!pendingNewCode || !pendingPlayerId) return null;
    if (pendingCardBlob && pendingCardUrl) {
      if (cardPreviewImg) cardPreviewImg.src = pendingCardUrl;
      return pendingCardBlob;
    }
    const blob = await generateIdCardPngBlob({
      playerId: pendingPlayerId,
      secretCode: pendingNewCode,
      createdDate: new Date(),
    });
    pendingCardBlob = blob;
    pendingCardUrl = URL.createObjectURL(blob);
    if (cardPreviewImg) cardPreviewImg.src = pendingCardUrl;
    return blob;
  }

  downloadTxtBtn.addEventListener("click", async () => {
    if (!pendingNewCode) return;
    triggerTxtDownload();
    showPanel("id-card");
    try {
      await ensureCardPreview();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate ID card PNG.");
    }
    downloadCardBtn.focus();
  });

  downloadCardBtn.addEventListener("click", async () => {
    if (!pendingNewCode || !pendingPlayerId) return;
    setError("");
    downloadCardBtn.disabled = true;
    downloadCardBtn.textContent = "Downloading...";
    try {
      const blob = await ensureCardPreview();
      if (!blob) throw new Error("Failed to export ID card PNG.");

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `actual-metaverse-id-${pendingPlayerId}.png`;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      cardDownloaded = true;
      showPanel("ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate ID card PNG.");
      downloadCardBtn.textContent = "Download PNG";
      downloadCardBtn.disabled = false;
    } finally {
      await refreshActionStates();
    }
  });

  function markHomepageRegistered() {
    openBtn.innerHTML =
      '<span>Registered</span><svg class="check-icon" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 8.5L6.3 11.8L13 4.5"></path></svg>';
    openBtn.classList.add("is-registered");
    openBtn.disabled = true;
  }

  if (readyCloseBtn) {
    readyCloseBtn.addEventListener("click", () => {
      sessionStorage.removeItem(HUB_TOKEN_KEY);
      sessionStorage.removeItem(HUB_KEY_KEY);
      window.dispatchEvent(new Event("am:stats-refresh"));
      markHomepageRegistered();
      closeModal();
    });
  }

  if (readyHubLink) {
    readyHubLink.addEventListener("click", () => {
      if (lastAuthResult?.token || lastAuthResult?.sessionToken) {
        sessionStorage.setItem(HUB_TOKEN_KEY, lastAuthResult.token || lastAuthResult.sessionToken);
      }
      if (pendingNewCode) {
        sessionStorage.setItem(HUB_KEY_KEY, pendingNewCode);
      }
      sessionStorage.setItem("am_hub_logo_intro", "1");
    });
  }
  restoreEnterBtn.addEventListener("click", () => submitAuth("login", restoreEnterBtn, "Enter Hub"));
}
