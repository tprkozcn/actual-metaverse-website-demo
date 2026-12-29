import { initWorldMap } from "./world-map.js?v=4";
import { generateIdCardPngBlob } from "./id-card-generator.js";

const HUB_API_BASE = "https://actual-metaverse-app.toprakozcanmusic.workers.dev";
const HUB_TOKEN_KEY = "am_hub_token";
const HUB_KEY_KEY = "am_hub_key";
const HUB_VIEW_KEY = "am_hub_view";

const sidebarNav = document.getElementById("sidebar-nav");
const mapView = document.getElementById("map-view");
const identityView = document.getElementById("identity-view");
const gateView = document.getElementById("gate-view");
const sessionPill = document.getElementById("session-pill");
const pillPlayerId = document.getElementById("pill-player-id");
const logoutBtn = document.getElementById("logout-btn");

const hubDownloadPngBtn = document.getElementById("hub-download-png");
const hubDownloadTxtBtn = document.getElementById("hub-download-txt");

const savedView = sessionStorage.getItem(HUB_VIEW_KEY);
let activeView = savedView === "identity" ? "identity" : "map";
let pollInFlight = false;
let sessionToken = sessionStorage.getItem(HUB_TOKEN_KEY) || "";
let sessionKey = sessionStorage.getItem(HUB_KEY_KEY) || "";
let currentPlayer = null;
let cardBlob = null;
let cardUrl = "";
let worldMap = null;

// Slide logo from center to left ONLY when arriving from the homepage Enter Hub flow
const shouldAnimateLogo = sessionStorage.getItem("am_hub_logo_intro") === "1";
if (shouldAnimateLogo) {
  sessionStorage.removeItem("am_hub_logo_intro");
  setTimeout(() => {
    document.body.classList.add("logo-settled");
  }, 520);
} else {
  document.body.classList.add("logo-no-anim", "logo-settled");
}

// Disable page-level browser zoom (keep custom canvas zoom inside world map)
document.addEventListener(
  "keydown",
  (e) => {
    if ((e.ctrlKey || e.metaKey) && ["+", "-", "=", "_", "0"].includes(e.key)) {
      e.preventDefault();
    }
  },
  { passive: false }
);
document.addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey && !e.target.closest?.("#map-viewport")) {
      e.preventDefault();
    }
  },
  { passive: false }
);
document.addEventListener(
  "gesturestart",
  (e) => {
    if (!e.target.closest?.("#map-viewport")) e.preventDefault();
  },
  { passive: false }
);
document.addEventListener(
  "gesturechange",
  (e) => {
    if (!e.target.closest?.("#map-viewport")) e.preventDefault();
  },
  { passive: false }
);

function setActiveView(viewName) {
  activeView = viewName === "identity" ? "identity" : "map";
  sessionStorage.setItem(HUB_VIEW_KEY, activeView);
  for (const btn of document.querySelectorAll(".nav-item[data-view]")) {
    btn.classList.toggle("is-active", btn.dataset.view === activeView);
  }
  mapView.hidden = activeView !== "map";
  identityView.hidden = activeView !== "identity";
  if (activeView === "map" && worldMap?.refreshSize) {
    requestAnimationFrame(() => worldMap.refreshSize());
  }
}

function showGate() {
  sessionToken = "";
  sessionKey = "";
  currentPlayer = null;
  sessionStorage.removeItem(HUB_TOKEN_KEY);
  sessionStorage.removeItem(HUB_KEY_KEY);
  sessionStorage.removeItem(HUB_VIEW_KEY);
  if (cardUrl) {
    URL.revokeObjectURL(cardUrl);
    cardUrl = "";
  }
  cardBlob = null;
  sidebarNav.hidden = true;
  sessionPill.hidden = true;
  logoutBtn.hidden = true;
  mapView.hidden = true;
  identityView.hidden = true;
  gateView.hidden = false;
  if (worldMap) worldMap.setActiveMarkers([]);
}

async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["content-type"] = "application/json";
  if (sessionToken) headers.authorization = `Bearer ${sessionToken}`;

  const res = await fetch(`${HUB_API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Server error (${res.status})`);
  }
  return data;
}

function renderMapMarkers(playersData) {
  if (!worldMap) return;
  const list = playersData.players || [];
  const activeMarkers = list
    .filter((p) => typeof p.lat === "number" && typeof p.lon === "number")
    .map((p) => ({
      playerId: p.playerId,
      lat: p.lat,
      lon: p.lon,
      altM: p.altM,
      inJet: Boolean(p.inJet),
      inCar: Boolean(p.inCar),
      yawDeg: typeof p.yawDeg === "number" ? p.yawDeg : null,
      geoLabel: p.geoLabel,
      isMe: p.isMe,
      online: Boolean(p.unityActive),
    }));
  worldMap.setActiveMarkers(activeMarkers);
}

async function ensureCardAsset() {
  if (!currentPlayer || !sessionKey) return null;
  if (cardBlob) return cardBlob;
  const createdDate = currentPlayer.createdAt ? new Date(currentPlayer.createdAt) : new Date();
  cardBlob = await generateIdCardPngBlob({
    playerId: currentPlayer.playerId,
    secretCode: sessionKey,
    createdDate: Number.isNaN(createdDate.getTime()) ? new Date() : createdDate,
  });
  return cardBlob;
}

hubDownloadPngBtn.addEventListener("click", async () => {
  if (!currentPlayer || !sessionKey) return;
  try {
    const blob = await ensureCardAsset();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `actual-metaverse-id-${currentPlayer.playerId}.png`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch {
    // Keep preview usable
  }
});

hubDownloadTxtBtn.addEventListener("click", () => {
  if (!currentPlayer || !sessionKey) return;
  const content = [
    "actual-metaverse",
    "",
    "player id:",
    currentPlayer.playerId,
    "",
    "identity key:",
    sessionKey,
    "",
    "This key is never stored on the server. If lost, it cannot be recovered.",
    "",
  ].join("\n");
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `actual-metaverse-${currentPlayer.playerId}.txt`;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
});

for (const navBtn of document.querySelectorAll(".nav-item[data-view]")) {
  navBtn.addEventListener("click", () => {
    setActiveView(navBtn.dataset.view);
  });
}

async function loadHub() {
  if (!sessionToken) {
    showGate();
    return;
  }
  try {
    const [meData, playersData] = await Promise.all([
      apiRequest("/api/me"),
      apiRequest("/api/players"),
    ]);
    const { player } = meData;
    currentPlayer = player;
    pillPlayerId.textContent = player.playerId;
    gateView.hidden = true;
    sidebarNav.hidden = false;
    sessionPill.hidden = false;
    logoutBtn.hidden = false;
    setActiveView(activeView);
    renderMapMarkers(playersData);

    if (sessionKey) {
      ensureCardAsset().catch(() => {});
    }
  } catch {
    showGate();
  }
}

logoutBtn.addEventListener("click", async () => {
  try {
    if (sessionToken) {
      await apiRequest("/api/auth/logout", { method: "POST" });
    }
  } catch {
    // Ignore expired session errors
  } finally {
    sessionStorage.removeItem(HUB_TOKEN_KEY);
    sessionStorage.removeItem(HUB_KEY_KEY);
    sessionStorage.removeItem(HUB_VIEW_KEY);
    window.location.href = "../";
  }
});

worldMap = initWorldMap(
  document.getElementById("map-viewport"),
  document.getElementById("world-map-canvas"),
  document.getElementById("map-meta")
);

setInterval(async () => {
  if (!sessionToken || document.hidden || pollInFlight) return;
  pollInFlight = true;
  try {
    const playersData = await apiRequest("/api/players");
    renderMapMarkers(playersData);
  } catch {
    // Keep current view on transient network failures
  } finally {
    pollInFlight = false;
  }
}, 1500);

loadHub();
