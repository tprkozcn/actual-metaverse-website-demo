// Sifir bagimlilikli Retina (DPR) vektor dunya haritasi (Natural Earth 1:10m, WGS84)

const MAGIC = 0x414D4D50; // "AMMP"
const MIN_SCALE = 1;
const MAX_SCALE = 160;
const HI_LOD_THRESHOLD = 3.2;

export function initWorldMap(viewport, canvas, metaEl) {
  if (!viewport || !canvas) return;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  let data = null;
  let viewW = 0;
  let viewH = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 3);

  let scale = 1;
  // Map origin offset in CSS pixels relative to viewport top-left
  let ox = 0;
  let oy = 0;
  let baseW = 0;
  let baseH = 0;
  let initializedView = false;

  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let rafId = 0;
  let activeMarkers = [];
  const markerAnimStates = new Map();
  let lastDrawTimeMs = performance.now();
  let hoverX = -9999;
  let hoverY = -9999;

  function computeBaseMetrics() {
    if (viewW <= 0 || viewH <= 0) return;
    // Exact 2:1 WGS84 aspect ratio fitted cleanly inside viewport
    if (viewW / viewH >= 2) {
      baseH = viewH;
      baseW = viewH * 2;
    } else {
      baseW = viewW;
      baseH = viewW / 2;
    }
  }

  function centerMap() {
    const mapW = baseW * scale;
    const mapH = baseH * scale;
    ox = (viewW - mapW) / 2;
    oy = (viewH - mapH) / 2;
  }

  function clampOffsets() {
    const mapW = baseW * scale;
    const mapH = baseH * scale;

    if (mapW <= viewW) {
      ox = (viewW - mapW) / 2;
    } else {
      ox = Math.min(0, Math.max(viewW - mapW, ox));
    }

    if (mapH <= viewH) {
      oy = (viewH - mapH) / 2;
    } else {
      oy = Math.min(0, Math.max(viewH - mapH, oy));
    }
  }

  function resize() {
    const rect = viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const prevW = viewW;
    const prevH = viewH;
    const prevBaseW = baseW;
    const prevBaseH = baseH;

    viewW = rect.width;
    viewH = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 3);

    canvas.width = Math.max(1, Math.round(viewW * dpr));
    canvas.height = Math.max(1, Math.round(viewH * dpr));

    computeBaseMetrics();

    if (!initializedView || prevW === 0 || prevH === 0 || scale <= 1.001) {
      centerMap();
      initializedView = true;
    } else {
      // Preserve viewport center point on resize
      const centerNx = (prevW / 2 - ox) / (prevBaseW * scale);
      const centerNy = (prevH / 2 - oy) / (prevBaseH * scale);
      ox = viewW / 2 - centerNx * (baseW * scale);
      oy = viewH / 2 - centerNy * (baseH * scale);
      clampOffsets();
    }
    scheduleDraw();
  }

  function drawLayer(layer, mapW, mapH, visMinX, visMaxX, visMinY, visMaxY, closed) {
    const { start, count } = layer;
    const { meta, bbox, verts } = data;
    const minPxSpan = scale < HI_LOD_THRESHOLD ? 0.65 : 0.45;
    const end = start + count;

    ctx.beginPath();
    for (let i = start; i < end; i++) {
      const b = i * 4;
      const bMinX = bbox[b];
      const bMinY = bbox[b + 1];
      const bMaxX = bbox[b + 2];
      const bMaxY = bbox[b + 3];

      if (bMaxX < visMinX || bMinX > visMaxX || bMaxY < visMinY || bMinY > visMaxY) {
        continue;
      }
      if ((bMaxX - bMinX) * mapW < minPxSpan && (bMaxY - bMinY) * mapH < minPxSpan) {
        continue;
      }

      const m = i * 2;
      const ptOffset = meta[m];
      const ptCount = meta[m + 1];
      if (ptCount < 2) continue;

      let v = ptOffset * 2;
      let prevX = ox + verts[v] * mapW;
      let prevY = oy + verts[v + 1] * mapH;
      ctx.moveTo(prevX, prevY);

      for (let j = 1; j < ptCount; j++) {
        v += 2;
        const sx = ox + verts[v] * mapW;
        const sy = oy + verts[v + 1] * mapH;
        const dx = sx - prevX;
        const dy = sy - prevY;
        if (dx * dx + dy * dy >= 0.16 || j === ptCount - 1) {
          ctx.lineTo(sx, sy);
          prevX = sx;
          prevY = sy;
        }
      }
      if (closed) ctx.closePath();
    }
  }

  function drawGraticule(mapW, mapH, visMinX, visMaxX, visMinY, visMaxY) {
    const stepDeg = scale >= 60 ? 0.25 : scale >= 18 ? 1 : scale >= 5 ? 5 : 15;
    const minLon = Math.max(-180, Math.floor((visMinX * 360 - 180) / stepDeg) * stepDeg);
    const maxLon = Math.min(180, Math.ceil((visMaxX * 360 - 180) / stepDeg) * stepDeg);
    const minLat = Math.max(-90, Math.floor((90 - visMaxY * 180) / stepDeg) * stepDeg);
    const maxLat = Math.min(90, Math.ceil((90 - visMinY * 180) / stepDeg) * stepDeg);

    const topY = Math.max(0, oy);
    const botY = Math.min(viewH, oy + mapH);
    const leftX = Math.max(0, ox);
    const rightX = Math.min(viewW, ox + mapW);

    ctx.lineWidth = 0.75;
    ctx.strokeStyle = '#141414';
    ctx.beginPath();
    for (let lon = minLon; lon <= maxLon; lon += stepDeg) {
      if (lon === 0) continue;
      const x = ox + ((lon + 180) / 360) * mapW;
      ctx.moveTo(x, topY);
      ctx.lineTo(x, botY);
    }
    for (let lat = minLat; lat <= maxLat; lat += stepDeg) {
      if (lat === 0) continue;
      const y = oy + ((90 - lat) / 180) * mapH;
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
    }
    ctx.stroke();

    // Equator & Prime Meridian
    ctx.strokeStyle = '#1f1f1f';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    const eqY = oy + 0.5 * mapH;
    if (eqY >= 0 && eqY <= viewH) {
      ctx.moveTo(leftX, eqY);
      ctx.lineTo(rightX, eqY);
    }
    const pmX = ox + 0.5 * mapW;
    if (pmX >= 0 && pmX <= viewW) {
      ctx.moveTo(pmX, topY);
      ctx.lineTo(pmX, botY);
    }
    ctx.stroke();
  }

  function draw() {
    rafId = 0;
    if (viewW <= 0 || viewH <= 0) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, viewW, viewH);

    if (!data) return;

    const mapW = baseW * scale;
    const mapH = baseH * scale;
    const visMinX = Math.max(0, -ox / mapW);
    const visMaxX = Math.min(1, (viewW - ox) / mapW);
    const visMinY = Math.max(0, -oy / mapH);
    const visMaxY = Math.min(1, (viewH - oy) / mapH);

    drawGraticule(mapW, mapH, visMinX, visMaxX, visMinY, visMaxY);

    const hi = scale >= HI_LOD_THRESHOLD;
    const countries = hi ? data.layers.cHi : data.layers.cLo;
    const lakes = hi ? data.layers.lHi : data.layers.lLo;
    const borders = hi ? data.layers.bHi : data.layers.bLo;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 1. Countries + crisp coastlines
    drawLayer(countries, mapW, mapH, visMinX, visMaxX, visMinY, visMaxY, true);
    ctx.fillStyle = '#1e1e1e';
    ctx.fill('evenodd');
    ctx.strokeStyle = '#3f3f3f';
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // 2. Lakes cutout
    drawLayer(lakes, mapW, mapH, visMinX, visMaxX, visMinY, visMaxY, true);
    ctx.fillStyle = '#000000';
    ctx.fill('evenodd');
    ctx.strokeStyle = '#2f2f2f';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // 3. International borders (constant hairline thickness at all zoom levels)
    drawLayer(borders, mapW, mapH, visMinX, visMaxX, visMinY, visMaxY, false);
    ctx.strokeStyle = '#737373';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    // 4. Active Unity players (canli koordinat akisi + yumusak interpolasyon)
    const nowPerf = performance.now();
    const dtSec = Math.min(0.1, Math.max(0.001, (nowPerf - lastDrawTimeMs) / 1000));
    lastDrawTimeMs = nowPerf;

    if (activeMarkers.length > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(nowPerf * 0.0042);
      const lerpT = 1 - Math.exp(-dtSec * 4.5);
      let hovered = null;

      for (const m of activeMarkers) {
        const targetYaw = typeof m.yawDeg === 'number' ? m.yawDeg : 0;
        let st = markerAnimStates.get(m.playerId);
        if (!st) {
          st = { curLat: m.lat, curLon: m.lon, curYaw: targetYaw };
          markerAnimStates.set(m.playerId, st);
        } else {
          // Antimeridyen veya buyuk sicramada dogrudan oturt, normal harekette akici kaydir
          if (Math.abs(m.lon - st.curLon) > 45 || Math.abs(m.lat - st.curLat) > 45) {
            st.curLat = m.lat;
            st.curLon = m.lon;
          } else {
            st.curLat += (m.lat - st.curLat) * lerpT;
            st.curLon += (m.lon - st.curLon) * lerpT;
          }

          if ((m.inJet || m.inCar) && typeof m.yawDeg === 'number') {
            // 360->0 gecisinde en kisa yaydan yumusak donus
            const diff = ((targetYaw - st.curYaw + 540) % 360) - 180;
            st.curYaw = (st.curYaw + diff * Math.min(1, dtSec * 6.5) + 360) % 360;
          }
        }

        const nx = (st.curLon + 180) / 360;
        const ny = (90 - st.curLat) / 180;
        const sx = ox + nx * mapW;
        const sy = oy + ny * mapH;
        if (sx < -24 || sx > viewW + 24 || sy < -24 || sy > viewH + 24) continue;

        const isOnline = m.online !== false;
        const fillCol = m.isMe ? '#4A9EFF' : isOnline ? '#44B577' : '#E0483E';
        const innerCol = m.isMe ? '#A8D2FF' : isOnline ? '#96E6B8' : '#F5A39B';
        const haloRgb = m.isMe ? '74, 158, 255' : isOnline ? '68, 181, 119' : '224, 72, 62';
        const effPulse = isOnline ? pulse : 0;

        if (m.inJet) {
          const haloR = 11 + effPulse * 3.5;
          const grad = ctx.createRadialGradient(sx, sy, 1.0, sx, sy, haloR);
          grad.addColorStop(0, `rgba(${haloRgb}, ${(isOnline ? (0.28 + effPulse * 0.16) : 0.22).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${haloRgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
          ctx.fill();

          // Kuzeyi (0 deg) yukari (-Y), Doguyu (90 deg) saga (+X) bakan keskin vektor ucak simgesi
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate((st.curYaw * Math.PI) / 180);

          ctx.fillStyle = fillCol;
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(0, -8.2);     // Burun
          ctx.lineTo(1.5, -3.0);
          ctx.lineTo(7.4, 1.2);    // Sag kanat ucu
          ctx.lineTo(7.4, 2.7);
          ctx.lineTo(1.5, 1.1);
          ctx.lineTo(1.1, 4.9);
          ctx.lineTo(3.4, 6.7);    // Sag kuyruk
          ctx.lineTo(3.4, 7.8);
          ctx.lineTo(0, 6.5);
          ctx.lineTo(-3.4, 7.8);   // Sol kuyruk
          ctx.lineTo(-3.4, 6.7);
          ctx.lineTo(-1.1, 4.9);
          ctx.lineTo(-1.5, 1.1);
          ctx.lineTo(-7.4, 2.7);
          ctx.lineTo(-7.4, 1.2);   // Sol kanat ucu
          ctx.lineTo(-1.5, -3.0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.restore();
        } else if (m.inCar) {
          const haloR = 9.5 + effPulse * 3.0;
          const grad = ctx.createRadialGradient(sx, sy, 1.0, sx, sy, haloR);
          grad.addColorStop(0, `rgba(${haloRgb}, ${(isOnline ? (0.30 + effPulse * 0.16) : 0.22).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${haloRgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
          ctx.fill();

          // Kuzeyi (0 deg) yukari (-Y), Doguyu (90 deg) saga (+X) bakan keskin ustten vektor araba simgesi
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate((st.curYaw * Math.PI) / 180);

          ctx.fillStyle = fillCol;
          ctx.strokeStyle = '#121316';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(-3.4, -5.8);
          ctx.quadraticCurveTo(0, -6.9, 3.4, -5.8);
          ctx.lineTo(3.8, -2.5);
          ctx.lineTo(3.8, 4.6);
          ctx.quadraticCurveTo(3.6, 6.2, 2.2, 6.4);
          ctx.lineTo(-2.2, 6.4);
          ctx.quadraticCurveTo(-3.6, 6.2, -3.8, 4.6);
          ctx.lineTo(-3.8, -2.5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#121316';
          ctx.beginPath();
          ctx.moveTo(-2.4, -2.5);
          ctx.lineTo(2.4, -2.5);
          ctx.lineTo(2.0, -0.3);
          ctx.lineTo(-2.0, -0.3);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(-2.1, 2.1);
          ctx.lineTo(2.1, 2.1);
          ctx.lineTo(2.4, 3.8);
          ctx.lineTo(-2.4, 3.8);
          ctx.closePath();
          ctx.fill();

          ctx.restore();
        } else {
          const haloR = 7.5 + effPulse * 3.5;
          const grad = ctx.createRadialGradient(sx, sy, 0.8, sx, sy, haloR);
          grad.addColorStop(0, `rgba(${haloRgb}, ${(isOnline ? (0.34 + effPulse * 0.16) : 0.24).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${haloRgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = fillCol;
          ctx.beginPath();
          ctx.arc(sx, sy, 3.0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = innerCol;
          ctx.beginPath();
          ctx.arc(sx, sy, 1.05, 0, Math.PI * 2);
          ctx.fill();
        }

        const dx = hoverX - sx;
        const dy = hoverY - sy;
        if (dx * dx + dy * dy <= 196) {
          hovered = { sx, sy, m, dispLat: st.curLat, dispLon: st.curLon, dispYaw: st.curYaw };
        }
      }

      if (hovered) {
        const altPart = typeof hovered.m.altM === 'number' ? ` · ${hovered.m.altM.toFixed(1)} m` : '';
        const yawPart = (hovered.m.inJet || hovered.m.inCar) && typeof hovered.m.yawDeg === 'number'
          ? ` · ${Math.round(hovered.dispYaw)}°`
          : '';
        const coordPart = `${hovered.dispLat.toFixed(5)}, ${hovered.dispLon.toFixed(5)}${altPart}${yawPart}`;
        const statePart = hovered.m.online === false ? 'OFFLINE' : 'ONLINE';
        const label = `${hovered.m.playerId} · ${statePart} · ${coordPart}`;
        ctx.font = '11px "SF Mono", "JetBrains Mono", ui-monospace, monospace';
        const tw = ctx.measureText(label).width;
        const padX = 8;
        const boxW = tw + padX * 2;
        const boxH = 22;
        let bx = hovered.sx + 10;
        let by = hovered.sy - boxH - 6;
        if (bx + boxW > viewW - 8) bx = hovered.sx - boxW - 10;
        if (by < 8) by = hovered.sy + 10;

        ctx.fillStyle = 'rgba(18, 19, 22, 0.92)';
        ctx.strokeStyle = 'rgba(230, 228, 221, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f2f2f2';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + padX, by + boxH / 2 + 0.5);
      }

      if (!document.hidden && viewW > 0 && viewH > 0) {
        scheduleDraw();
      }
    }

    if (metaEl) {
      metaEl.textContent = `${scale.toFixed(1)}×`;
    }
  }

  function scheduleDraw() {
    if (!rafId) rafId = requestAnimationFrame(draw);
  }

  // Hassas ve yumusak zoom (trackpad pinch + fare tekerlegi)
  viewport.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (!data || viewW <= 0) return;

      const rect = viewport.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;

      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 18;
      else if (e.deltaMode === 2) delta *= 320;

      // Hassas ustel egri: kucuk hareketlerde ince ayar, hizli kaydirmada akici gecis
      const clamped = Math.max(-140, Math.min(140, delta));
      const sensitivity = e.ctrlKey ? 0.0085 : 0.0018;
      const factor = Math.exp(-clamped * sensitivity);

      const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
      if (Math.abs(nextScale - scale) < 0.0001) return;

      const ratio = nextScale / scale;
      ox = cx - (cx - ox) * ratio;
      oy = cy - (cy - oy) * ratio;
      scale = nextScale;

      clampOffsets();
      scheduleDraw();
    },
    { passive: false }
  );

  // Surukleme (el imleci)
  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    dragStartX = e.clientX - ox;
    dragStartY = e.clientY - oy;
    viewport.classList.add('is-dragging');
    viewport.setPointerCapture(e.pointerId);
  });

  viewport.addEventListener('pointermove', (e) => {
    const rect = viewport.getBoundingClientRect();
    hoverX = e.clientX - rect.left;
    hoverY = e.clientY - rect.top;
    if (!dragging) return;
    ox = e.clientX - dragStartX;
    oy = e.clientY - dragStartY;
    clampOffsets();
    scheduleDraw();
  });

  viewport.addEventListener('pointerleave', () => {
    hoverX = -9999;
    hoverY = -9999;
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    viewport.classList.remove('is-dragging');
  };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);

  viewport.addEventListener('dblclick', () => {
    scale = 1;
    centerMap();
    scheduleDraw();
  });

  const ro = new ResizeObserver(resize);
  ro.observe(viewport);
  resize();

  // Binary 1:10m vektor harita verisini yukle
  fetch('./world-map-10m.bin')
    .then((res) => {
      if (!res.ok) throw new Error('Harita verisi yuklenemedi');
      return res.arrayBuffer();
    })
    .then((buf) => {
      const header = new Uint32Array(buf, 0, 8);
      if (header[0] !== MAGIC) throw new Error('Gecersiz harita ikili bicimi');

      const counts = [header[1], header[2], header[3], header[4], header[5], header[6]];
      const totalShapes = counts.reduce((a, b) => a + b, 0);
      const totalPoints = header[7];

      let byteOffset = 8 * 4;
      const meta = new Uint32Array(buf, byteOffset, totalShapes * 2);
      byteOffset += totalShapes * 2 * 4;

      const bbox = new Float32Array(buf, byteOffset, totalShapes * 4);
      byteOffset += totalShapes * 4 * 4;

      const verts = new Float32Array(buf, byteOffset, totalPoints * 2);

      let cursor = 0;
      const makeLayer = (count) => {
        const layer = { start: cursor, count };
        cursor += count;
        return layer;
      };

      data = {
        meta,
        bbox,
        verts,
        layers: {
          cLo: makeLayer(counts[0]),
          lLo: makeLayer(counts[1]),
          bLo: makeLayer(counts[2]),
          cHi: makeLayer(counts[3]),
          lHi: makeLayer(counts[4]),
          bHi: makeLayer(counts[5]),
        },
      };
      resize();
    })
    .catch((err) => {
      if (metaEl) metaEl.textContent = err instanceof Error ? err.message : 'Harita yuklenemedi';
    });

  return {
    refreshSize: resize,
    setActiveMarkers(markers) {
      activeMarkers = Array.isArray(markers) ? markers : [];
      const activeIds = new Set(activeMarkers.map((m) => m.playerId));
      for (const id of markerAnimStates.keys()) {
        if (!activeIds.has(id)) markerAnimStates.delete(id);
      }
      scheduleDraw();
    },
  };
}
