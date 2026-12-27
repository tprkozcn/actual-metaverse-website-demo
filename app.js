(function () {
  "use strict";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function reveal() {
    document.body.classList.add("is-ready");
  }

  if (reducedMotion) {
    reveal();
  } else {
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  }

  // Hero başlığını kaydırmaya birebir kilitli (ivmesiz) olarak üst ortada küçült
  const heroTitle = document.getElementById("hero-title");
  const heroSubtitle = document.getElementById("hero-subtitle");
  const topbar = document.getElementById("topbar");

  let titleMetrics = null;
  let scrollRaf = null;

  function measureTitle() {
    if (!heroTitle || !topbar) return;

    const prevTransform = heroTitle.style.transform;
    heroTitle.style.transform = "translate3d(0px, 0px, 0px) scale(1)";
    const rect = heroTitle.getBoundingClientRect();
    const cs = getComputedStyle(heroTitle);
    const fontSize = parseFloat(cs.fontSize) || 64;
    const tbRect = topbar.getBoundingClientRect();

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Başlangıç: gezegen ufkunun üstünde tam ortada
    const startX = (vw - rect.width) * 0.5;
    const startY = Math.max(tbRect.height + 24, vh * 0.28 - rect.height * 0.5);

    // Alt bilgi satırı konumu (başlığa daha yakın)
    let subX = vw * 0.5;
    let subY = startY + rect.height + 6;
    if (heroSubtitle) {
      heroSubtitle.style.transform = "translate3d(0px, 0px, 0px)";
      const subRect = heroSubtitle.getBoundingClientRect();
      subX = (vw - subRect.width) * 0.5;
      subY = startY + rect.height + Math.max(4, Math.min(9, rect.height * 0.08));
    }

    // Bitiş: yatayda tam ortada, dikeyde Portala Gir butonuyla birebir aynı eksende
    const targetFontSize = Math.max(17, Math.min(22, vw * 0.017));
    const endScale = targetFontSize / fontSize;
    const endX = (vw - rect.width * endScale) * 0.5;
    const cta = topbar.querySelector(".cta-portal");
    const ctaRect = cta ? cta.getBoundingClientRect() : null;
    const endY = ctaRect
      ? ctaRect.top + (ctaRect.height - rect.height * endScale) * 0.5
      : Math.max(18, Math.min(26, vw * 0.018));

    titleMetrics = { startX, startY, endX, endY, endScale, subX, subY };
    heroTitle.style.transform = prevTransform;
    applyTitleFromScroll();
  }

  function applyTitleFromScroll() {
    scrollRaf = null;
    if (!heroTitle || !titleMetrics) return;
    const scrollY = window.scrollY;
    document.body.classList.toggle("is-scrolled", scrollY > 48);

    const scrollRange = Math.max(240, window.innerHeight * 0.44);
    const p = Math.max(0, Math.min(1, scrollY / scrollRange));

    // Doğrudan scroll pozisyonuna bağlı (ivmesiz), daha bombeli ve estetik dairesel/expo geçiş eğrisi
    const easeArc = Math.sqrt(1 - Math.pow(1 - p, 2));
    const easeY = 1 - Math.pow(1 - p, 2.6);
    const easeScale = 0.35 * easeArc + 0.65 * easeY;

    const x = titleMetrics.startX + (titleMetrics.endX - titleMetrics.startX) * easeScale;
    const y = titleMetrics.startY + (titleMetrics.endY - titleMetrics.startY) * easeY;
    const s = 1 + (titleMetrics.endScale - 1) * easeScale;
    heroTitle.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
    heroTitle.style.textShadow = `0 18px 60px rgba(6, 7, 10, ${(0.78 * (1 - easeY * 0.7)).toFixed(3)})`;

    if (heroSubtitle) {
      if (p > 0) {
        const subFade = Math.max(0, 1 - p * 2.8);
        heroSubtitle.style.opacity = subFade.toFixed(3);
      } else {
        heroSubtitle.style.opacity = "";
      }
      heroSubtitle.style.transform = `translate3d(${titleMetrics.subX.toFixed(2)}px, ${(titleMetrics.subY - p * 24).toFixed(2)}px, 0)`;
    }
  }

  function syncScrollState() {
    if (!scrollRaf) {
      scrollRaf = requestAnimationFrame(applyTitleFromScroll);
    }
  }

  window.addEventListener("scroll", syncScrollState, { passive: true });
  measureTitle();
  applyTitleFromScroll();

  // Kartlar arası bağlantı çizgileri — kaydırdıkça kademeli açılır
  const flow = document.getElementById("story-flow");
  const svg = document.getElementById("connectors-svg");
  const cards = Array.from(document.querySelectorAll(".soft-card"));
  const SVG_NS = "http://www.w3.org/2000/svg";

  let segments = [];

  function buildConnectors() {
    if (!flow || !svg || cards.length < 2) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    segments = [];

    const flowRect = flow.getBoundingClientRect();
    const w = Math.max(1, flow.offsetWidth);
    const h = Math.max(1, flow.offsetHeight);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));

    const flowTopDoc = flowRect.top + window.scrollY;
    const centerX = w * 0.5;

    for (let i = 0; i < cards.length - 1; i++) {
      const aBottom = cards[i].offsetTop + cards[i].offsetHeight;
      const bTop = cards[i + 1].offsetTop;

      // Dümdüz, dikey ve kutuların içine hiç girmeyen bağlantı çizgisi (transform'dan bağımsız kesin kenarlar)
      const d = `M ${centerX} ${aBottom} L ${centerX} ${bTop}`;

      const track = document.createElementNS(SVG_NS, "path");
      track.setAttribute("d", d);
      track.setAttribute("class", "connector-track");
      svg.appendChild(track);

      const line = document.createElementNS(SVG_NS, "path");
      line.setAttribute("d", d);
      line.setAttribute("class", "connector-line");
      svg.appendChild(line);

      const length = line.getTotalLength();
      line.style.strokeDasharray = `${length}`;
      line.style.strokeDashoffset = reducedMotion ? "0" : `${length}`;

      segments.push({
        line,
        length,
        startDocY: flowTopDoc + aBottom,
        endDocY: flowTopDoc + bTop,
      });
    }

    updateConnectors();
  }

  let rafPending = false;

  function updateConnectors() {
    rafPending = false;
    if (reducedMotion || segments.length === 0) return;

    const triggerLine = window.scrollY + window.innerHeight * 0.72;

    for (const seg of segments) {
      const span = Math.max(1, seg.endDocY - seg.startDocY);
      const progress = Math.max(0, Math.min(1, (triggerLine - seg.startDocY) / span));
      seg.line.style.strokeDashoffset = `${seg.length * (1 - progress)}`;
    }
  }

  function onScrollConnectors() {
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(updateConnectors);
    }
  }

  if (!reducedMotion && cards.length > 0) {
    cards.forEach((card) => card.classList.add("is-hidden"));

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove("is-hidden");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.16, rootMargin: "0px 0px -6% 0px" }
    );

    cards.forEach((card) => observer.observe(card));
  }

  function handleResize() {
    measureTitle();
    buildConnectors();
  }

  window.addEventListener("scroll", onScrollConnectors, { passive: true });
  window.addEventListener("resize", handleResize);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      measureTitle();
      buildConnectors();
    });
  }
  window.addEventListener("load", handleResize);
  requestAnimationFrame(handleResize);

  // Canlı kayıtlı ve çevrimiçi oyuncu sayılarını Cloudflare D1 üzerinden çek
  const statRegistered = document.getElementById("stat-registered");
  const statOnline = document.getElementById("stat-online");
  const STATS_ENDPOINT = "https://actual-metaverse.toprakozcanmusic.workers.dev/api/public/stats";

  async function refreshWorldStats() {
    if (!statRegistered || !statOnline) return;
    try {
      const res = await fetch(STATS_ENDPOINT, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (typeof data.registered === "number") {
        statRegistered.textContent = String(data.registered);
      }
      if (typeof data.online === "number") {
        statOnline.textContent = String(data.online);
      }
      measureTitle();
    } catch {
      // Ağ erişimi yoksa mevcut değer korunur
    }
  }

  refreshWorldStats();
  setInterval(refreshWorldStats, 30000);
  window.addEventListener("am:stats-refresh", refreshWorldStats);

  // Contact mail kutusu doğrulama ve geri bildirim
  const contactForm = document.getElementById("contact-form");
  const contactEmail = document.getElementById("contact-email");
  const contactStatus = document.getElementById("contact-status");
  if (contactForm && contactEmail && contactStatus) {
    contactForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = contactEmail.value.trim();
      if (!val || !contactEmail.checkValidity()) {
        contactStatus.textContent = "Enter a valid email address.";
        contactEmail.focus();
        return;
      }
      contactStatus.textContent = "Address recorded.";
      contactEmail.value = "";
    });
  }
})();
