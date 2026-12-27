// Google Earth estetiğinde çok katmanlı 3B WebGL gezegen motoru:
// 1) Derin uzay yıldız alanı  2) Rayleigh atmosfer halesi
// 3) Gerçek batimetri + uydu + 3B topografik normal + okyanus güneş parıltısı + gece şehir ışıkları
// 4) Paralakslı 3B yüzen bulut küresi ve bulut gölgesi
(function () {
  "use strict";

  const canvas = document.getElementById("globe-canvas");
  if (!canvas) return;

  const gl = canvas.getContext("webgl", {
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  if (!gl) return;

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let isPaused = reducedMotionQuery.matches;
  reducedMotionQuery.addEventListener("change", (ev) => {
    isPaused = ev.matches;
  });

  // ---------------------------------------------------------------------------
  // Quaternion Tabanlı Gerçek 3B Küre Yönelimi (Gimbal-lock'suz tam 3B dönüş)
  // ---------------------------------------------------------------------------
  function quatFromAxisAngle(ax, ay, az, angle) {
    const len = Math.hypot(ax, ay, az) || 1;
    const half = angle * 0.5;
    const s = Math.sin(half) / len;
    return [ax * s, ay * s, az * s, Math.cos(half)];
  }

  function quatMul(a, b) {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3];
    const bx = b[0], by = b[1], bz = b[2], bw = b[3];
    return [
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw,
      aw * bw - ax * bx - ay * by - az * bz,
    ];
  }

  function quatNormalize(q) {
    const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
  }

  function quatToMat3(q) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const xx = x * x, yy = y * y, zz = z * z;
    const xy = x * y, xz = x * z, yz = y * z;
    const wx = w * x, wy = w * y, wz = w * z;
    return new Float32Array([
      1 - 2 * (yy + zz), 2 * (xy + wz),     2 * (xz - wy),
      2 * (xy - wz),     1 - 2 * (xx + zz), 2 * (yz + wx),
      2 * (xz + wy),     2 * (yz - wx),     1 - 2 * (xx + yy),
    ]);
  }

  // Başlangıç yönelimi: Japonya (36.2°K, 138.2°D) kürenin görünür yüzünün tam ortasında başlar,
  // harita tam 90 derece dik durur ve yüzey hep dikey olarak yukarıdan aşağıya (bize doğru) döner.
  const qAlignLon = quatFromAxisAngle(0, 1, 0, (-138.2 * Math.PI) / 180);
  const qAlignLat = quatFromAxisAngle(1, 0, 0, (36.2 * Math.PI) / 180);
  const qVertical90 = quatFromAxisAngle(0, 0, 1, -Math.PI / 2);
  const qLiftToVisibleCenter = quatFromAxisAngle(1, 0, 0, (-56 * Math.PI) / 180);
  const qBaseJapan = quatNormalize(
    quatMul(qLiftToVisibleCenter, quatMul(qVertical90, quatMul(qAlignLat, qAlignLon)))
  );
  let earthQuat = qBaseJapan;

  let cloudOffsetRad = 0;

  // Sinematik açılış yaklaşması (sabit yakınlık — kullanıcı zoom out veya küreye müdahale yapamaz)
  let currentDist = reducedMotionQuery.matches ? 5.15 : 5.88;
  const fixedTargetDist = 5.15;

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createProgram(vsSource, fsSource) {
    const vs = compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  // ---------------------------------------------------------------------------
  // 1. Yıldız Alanı Shader
  // ---------------------------------------------------------------------------
  const starVS = `
    attribute vec3 aStarPos;
    attribute vec2 aStarMeta;
    uniform mat4 uStarProj;
    uniform float uDpr;
    varying float vAlpha;
    varying float vTemp;
    void main() {
      gl_Position = uStarProj * vec4(aStarPos, 1.0);
      gl_PointSize = aStarMeta.x * uDpr;
      vAlpha = aStarMeta.y;
      vTemp = fract(aStarMeta.x * 3.7);
    }
  `;

  const starFS = `
    precision mediump float;
    varying float vAlpha;
    varying float vTemp;
    void main() {
      vec2 d = gl_PointCoord - vec2(0.5);
      float r2 = dot(d, d);
      if (r2 > 0.25) discard;
      float falloff = exp(-r2 * 18.0);
      vec3 cool = vec3(0.78, 0.86, 1.0);
      vec3 warm = vec3(1.0, 0.92, 0.82);
      vec3 col = mix(cool, warm, vTemp);
      gl_FragColor = vec4(col, falloff * vAlpha);
    }
  `;

  // ---------------------------------------------------------------------------
  // 2. Dünya Yüzeyi Shader (Google Earth Doğal Uydu + Batimetri + Normal + Gece Işıkları)
  // ---------------------------------------------------------------------------
  const earthVS = `
    attribute vec3 aPos;
    attribute vec3 aTangent;
    attribute vec2 aUv;
    uniform mat4 uMvp;
    uniform mat4 uMv;
    uniform mat3 uNormalMat;
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vTangent;
    varying vec3 vViewPos;
    void main() {
      vUv = aUv;
      vNormal = normalize(uNormalMat * aPos);
      vTangent = normalize(uNormalMat * aTangent);
      vec4 mvPos = uMv * vec4(aPos, 1.0);
      vViewPos = mvPos.xyz;
      gl_Position = uMvp * vec4(aPos, 1.0);
    }
  `;

  const earthFS = `
    precision highp float;
    uniform sampler2D uDayTex;
    uniform sampler2D uSurfTex;
    uniform sampler2D uNightTex;
    uniform sampler2D uCloudTex;
    uniform vec3 uSunDir;
    uniform float uCloudShift;
    uniform float uReadyMask;

    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vTangent;
    varying vec3 vViewPos;

    void main() {
      vec3 Ngeo = normalize(vNormal);
      vec3 T = normalize(vTangent - Ngeo * dot(Ngeo, vTangent));
      vec3 B = cross(Ngeo, T);
      vec3 V = normalize(-vViewPos);
      vec3 L = normalize(uSunDir);

      // Varsayılan taban (doku yüklenene kadar ilk birkaç milisaniye)
      vec3 dayAlbedo = vec3(0.04, 0.12, 0.26);
      vec3 N = Ngeo;
      float waterMask = 1.0;

      if (uReadyMask > 0.5) {
        dayAlbedo = texture2D(uDayTex, vUv).rgb;
      }

      if (uReadyMask > 1.5) {
        vec3 surf = texture2D(uSurfTex, vUv).rgb;
        vec2 nXY = (surf.rg * 2.0 - 1.0) * 0.25;
        N = normalize(Ngeo + T * nXY.x + B * nXY.y);
        waterMask = surf.b;
      }

      // Yüzeye düşen hafif bulut gölgesi (gerçekçi Google Earth derinlik hissi)
      float cloudShadow = 1.0;
      if (uReadyMask > 3.5) {
        vec2 shadowUv = vec2(fract(vUv.x - uCloudShift + 0.0022), clamp(vUv.y + 0.0018, 0.0, 1.0));
        float cVal = texture2D(uCloudTex, shadowUv).r;
        cloudShadow = 1.0 - cVal * 0.34;
      }

      float ndotlGeo = dot(Ngeo, L);
      float ndotl = dot(N, L);

      // Gün ışığı dağılımı (Google Earth yumuşak atmosfer kırınımı)
      float sunTerm = smoothstep(-0.14, 0.62, ndotl);
      float geoDay = smoothstep(-0.16, 0.24, ndotlGeo);

      // Doğal uydu & batimetri renklerini bozmadan fiziksel aydınlatma
      vec3 sunlitSurface = dayAlbedo * (0.14 + 1.08 * sunTerm) * mix(1.0, cloudShadow, geoDay);

      // Okyanus üzerinde gerçekçi çift katmanlı güneş parıltısı (sun glint)
      vec3 H = normalize(L + V);
      float nh = max(dot(Ngeo, H), 0.0);
      float broadSheen = pow(nh, 22.0) * 0.11;
      float tightGlint = pow(nh, 140.0) * 0.38;
      float oceanGlint = (broadSheen + tightGlint) * waterMask * smoothstep(-0.04, 0.32, ndotlGeo) * cloudShadow;
      sunlitSurface += vec3(0.76, 0.86, 0.98) * oceanGlint;

      // Gece tarafı: hafif ay/uzay ambiyansı + gerçek şehir ışıkları (7.342 şehir)
      vec3 nightBase = dayAlbedo * vec3(0.022, 0.032, 0.052);
      if (uReadyMask > 2.5) {
        vec3 cityLights = texture2D(uNightTex, vUv).rgb;
        float nightMask = smoothstep(0.10, -0.22, ndotlGeo);
        // Bulutlar gece şehir ışıklarını hafifçe dağıtır/örtebilir
        nightBase += cityLights * nightMask * 1.15;
      }

      vec3 color = mix(nightBase, sunlitSurface, smoothstep(-0.18, 0.16, ndotlGeo));

      // Alacakaranlık (terminator) atmosfer saçılması
      float twilight = exp(-pow((ndotlGeo + 0.02) * 5.2, 2.0));
      color += vec3(0.14, 0.085, 0.055) * twilight * 0.32;

      // Google Earth Rayleigh yüzey atmosfer perspektifi (ufka doğru doğal gökyüzü mavisi)
      float ndotv = max(dot(Ngeo, V), 0.0);
      float fresnel = pow(1.0 - ndotv, 4.2);
      float edgeFresnel = pow(1.0 - ndotv, 10.5);
      float atmoSun = smoothstep(-0.28, 0.48, ndotlGeo);
      vec3 rayleighDay = vec3(0.26, 0.56, 0.98);
      vec3 rayleighNight = vec3(0.03, 0.07, 0.15);
      vec3 atmoTint = mix(rayleighNight, rayleighDay, atmoSun);

      color = mix(color, atmoTint, fresnel * (0.08 + 0.20 * atmoSun));
      color += atmoTint * edgeFresnel * (0.16 + 0.58 * atmoSun);

      gl_FragColor = vec4(color, 1.0);
    }
  `;

  // ---------------------------------------------------------------------------
  // 3. Yüzen 3B Bulut Küresi Shader (Gerçek irtifa paralaksı)
  // ---------------------------------------------------------------------------
  const cloudVS = `
    attribute vec3 aPos;
    attribute vec2 aUv;
    uniform mat4 uMvp;
    uniform mat4 uMv;
    uniform mat3 uNormalMat;
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewPos;
    void main() {
      vUv = aUv;
      vNormal = normalize(uNormalMat * aPos);
      vec4 mvPos = uMv * vec4(aPos * 1.0085, 1.0);
      vViewPos = mvPos.xyz;
      gl_Position = uMvp * vec4(aPos * 1.0085, 1.0);
    }
  `;

  const cloudFS = `
    precision highp float;
    uniform sampler2D uCloudTex;
    uniform vec3 uSunDir;
    uniform float uCloudShift;
    uniform float uReadyMask;
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vViewPos;
    void main() {
      if (uReadyMask < 3.5) discard;

      vec3 N = normalize(vNormal);
      vec3 V = normalize(-vViewPos);
      vec3 L = normalize(uSunDir);

      vec2 cuv = vec2(fract(vUv.x - uCloudShift), vUv.y);
      float density = texture2D(uCloudTex, cuv).r;
      if (density < 0.015) discard;

      float ndotl = dot(N, L);
      float day = smoothstep(-0.18, 0.38, ndotl);
      float sunset = exp(-pow((ndotl + 0.03) * 5.8, 2.0));

      vec3 cloudDay = vec3(0.95, 0.97, 1.0);
      vec3 cloudNight = vec3(0.035, 0.05, 0.085);
      vec3 cloudSunset = vec3(0.92, 0.68, 0.50);

      vec3 col = mix(cloudNight, cloudDay, day);
      col = mix(col, cloudSunset, sunset * 0.28);

      // Ufuk kenarında atmosferle yumuşak kaynaşma
      float ndotv = max(dot(N, V), 0.0);
      float limbFade = smoothstep(0.02, 0.24, ndotv);
      float alpha = density * mix(0.22, 0.84, day) * limbFade;

      gl_FragColor = vec4(col, alpha);
    }
  `;

  // ---------------------------------------------------------------------------
  // 4. Dış Rayleigh Atmosfer Halesi Shader (Google Earth mavi ufuk tacı)
  // ---------------------------------------------------------------------------
  const haloVS = `
    attribute vec3 aPos;
    uniform mat4 uMvp;
    uniform mat4 uMv;
    uniform mat3 uNormalMat;
    varying vec3 vNormal;
    varying vec3 vViewPos;
    void main() {
      vNormal = normalize(uNormalMat * aPos);
      vec4 mvPos = uMv * vec4(aPos * 1.042, 1.0);
      vViewPos = mvPos.xyz;
      gl_Position = uMvp * vec4(aPos * 1.042, 1.0);
    }
  `;

  const haloFS = `
    precision highp float;
    uniform vec3 uSunDir;
    varying vec3 vNormal;
    varying vec3 vViewPos;
    void main() {
      vec3 N = normalize(vNormal);
      vec3 V = normalize(-vViewPos);
      vec3 L = normalize(uSunDir);

      // Fiziksel küresel atmosfer kabuğu (R=1.042 arka yüzeyinde ufukta -0.281, dış sınırda 0.0)
      float t = clamp(-dot(N, V) / 0.281, 0.0, 1.0);
      float glow = pow(t, 2.35);

      float sunFactor = smoothstep(-0.32, 0.55, dot(N, L));
      vec3 dayBlue = vec3(0.24, 0.58, 1.0);
      vec3 nightBlue = vec3(0.03, 0.08, 0.18);
      vec3 col = mix(nightBlue, dayBlue, sunFactor);

      gl_FragColor = vec4(col, glow * mix(0.14, 0.78, sunFactor));
    }
  `;

  const starProg = createProgram(starVS, starFS);
  const earthProg = createProgram(earthVS, earthFS);
  const cloudProg = createProgram(cloudVS, cloudFS);
  const haloProg = createProgram(haloVS, haloFS);
  if (!starProg || !earthProg || !cloudProg || !haloProg) return;

  // ---------------------------------------------------------------------------
  // Geometri 1: Yüksek detaylı UV Küre + Analitik Teğet Vektörleri
  // ---------------------------------------------------------------------------
  const latBands = 112;
  const lonBands = 168;
  const positions = [];
  const tangents = [];
  const uvs = [];
  const indices = [];

  for (let lat = 0; lat <= latBands; lat++) {
    const theta = (lat * Math.PI) / latBands;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    const v = lat / latBands;

    for (let lon = 0; lon <= lonBands; lon++) {
      const u = lon / lonBands;
      const lambda = (u - 0.5) * 2 * Math.PI;
      const sinLambda = Math.sin(lambda);
      const cosLambda = Math.cos(lambda);

      // Sağ-el dışbükey (convex) 3B küre koordinatı: dıştan bakışta üçgen sarımı gerçek CCW'dir
      positions.push(sinLambda * sinTheta, cosTheta, cosLambda * sinTheta);
      // Doğu yönlü birim teğet (+u yönü)
      tangents.push(cosLambda, 0, -sinLambda);
      uvs.push(u, v);
    }
  }

  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const first = lat * (lonBands + 1) + lon;
      const second = first + lonBands + 1;
      indices.push(first, second, first + 1);
      indices.push(second, second + 1, first + 1);
    }
  }

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);

  const tanBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, tanBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tangents), gl.STATIC_DRAW);

  const uvBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

  // ---------------------------------------------------------------------------
  // Geometri 2: Derin Uzay Yıldız Küresi (340 yıldız)
  // ---------------------------------------------------------------------------
  const starCount = 340;
  const starPosData = new Float32Array(starCount * 3);
  const starMetaData = new Float32Array(starCount * 2);
  let seed = 1337;
  function nextRand() {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  }
  for (let i = 0; i < starCount; i++) {
    const z = nextRand() * 2 - 1;
    const phi = nextRand() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    const dist = 14.0;
    starPosData[i * 3] = r * Math.cos(phi) * dist;
    starPosData[i * 3 + 1] = z * dist;
    starPosData[i * 3 + 2] = r * Math.sin(phi) * dist;

    const mag = Math.pow(nextRand(), 2.4);
    starMetaData[i * 2] = 1.1 + mag * 2.2;
    starMetaData[i * 2 + 1] = 0.18 + mag * 0.68;
  }

  const starPosBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, starPosBuf);
  gl.bufferData(gl.ARRAY_BUFFER, starPosData, gl.STATIC_DRAW);

  const starMetaBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, starMetaBuf);
  gl.bufferData(gl.ARRAY_BUFFER, starMetaData, gl.STATIC_DRAW);

  // ---------------------------------------------------------------------------
  // Doku Yükleyici (Mipmap + Anisotropic Filtering)
  // ---------------------------------------------------------------------------
  const aniso =
    gl.getExtension("EXT_texture_filter_anisotropic") ||
    gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");

  function createPlaceholderTex(rgba, wrapS) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  let loadedStage = 0;
  const dayTex = createPlaceholderTex([12, 34, 72, 255], gl.REPEAT);
  const surfTex = createPlaceholderTex([128, 128, 255, 255], gl.REPEAT);
  const nightTex = createPlaceholderTex([0, 0, 0, 255], gl.REPEAT);
  const cloudTex = createPlaceholderTex([0, 0, 0, 255], gl.REPEAT);

  function loadTex(url, targetTex, stageBit) {
    const image = new Image();
    image.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, targetTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (aniso) {
        const maxAniso = Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
        gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
      }
      loadedStage = Math.max(loadedStage, stageBit);
    };
    image.src = url;
  }

  loadTex("./assets/earth-google-day.jpg?v=ge8", dayTex, 1);
  loadTex("./assets/earth-surface-data.png?v=ge8", surfTex, 2);
  loadTex("./assets/earth-night-lights.jpg?v=ge8", nightTex, 3);
  loadTex("./assets/earth-clouds.jpg?v=ge8", cloudTex, 4);

  // ---------------------------------------------------------------------------
  // Matris Hesaplamaları
  // ---------------------------------------------------------------------------
  function buildMatrices(quat, aspect, scale, offsetX, offsetY, dist, starPitch, starRoll) {
    const nMat = quatToMat3(quat);

    const mv = new Float32Array([
      nMat[0] * scale, nMat[1] * scale, nMat[2] * scale, 0,
      nMat[3] * scale, nMat[4] * scale, nMat[5] * scale, 0,
      nMat[6] * scale, nMat[7] * scale, nMat[8] * scale, 0,
      offsetX, offsetY, -dist, 1,
    ]);

    const fov = (25 * Math.PI) / 180;
    const f = 1 / Math.tan(fov / 2);
    const near = 0.2;
    const far = 40.0;

    const p00 = f / aspect;
    const p11 = f;
    const p22 = (far + near) / (near - far);
    const p23 = -1;
    const p32 = (2 * far * near) / (near - far);

    const mvp = new Float32Array(16);
    for (let col = 0; col < 4; col++) {
      const i = col * 4;
      const x = mv[i];
      const y = mv[i + 1];
      const z = mv[i + 2];
      const w = mv[i + 3];
      mvp[i] = p00 * x;
      mvp[i + 1] = p11 * y;
      mvp[i + 2] = p22 * z + p32 * w;
      mvp[i + 3] = p23 * z;
    }

    const qStar = quatMul(
      quatFromAxisAngle(0, 0, 1, starRoll),
      quatFromAxisAngle(1, 0, 0, starPitch)
    );
    const sMat = quatToMat3(qStar);
    const starProj = new Float32Array([
      p00 * sMat[0], p11 * sMat[1], p22 * sMat[2], p23 * sMat[2],
      p00 * sMat[3], p11 * sMat[4], p22 * sMat[5], p23 * sMat[5],
      p00 * sMat[6], p11 * sMat[7], p22 * sMat[8], p23 * sMat[8],
      0, 0, p32, 0,
    ]);

    return { mvp, mv, nMat, starProj };
  }

  let currentDpr = 1;
  function resize() {
    currentDpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(window.innerWidth * currentDpr);
    const h = Math.floor(window.innerHeight * currentDpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }
  window.addEventListener("resize", resize);
  resize();

  // Güneş açısı: dikey kıta kuşağını, batimetriyi ve üst mavi atmosfer tacını dengeli aydınlatan yörünge ışığı
  const sunX = -0.38;
  const sunY = 0.64;
  const sunZ = 0.67;

  let lastTime = performance.now();
  let autoForwardRad = 0;
  let smoothScrollProgress = window.scrollY / Math.max(1, window.innerHeight);
  let autoStarPitch = 0;
  const starRoll = 0;

  function render(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    // Açılış yaklaşması yumuşatması (zoom out kapalı, sabit mesafe)
    currentDist += (fixedTargetDist - currentDist) * Math.min(1, dt * 3.6);

    // Sayfa kaydırma ilerlemesi: kaydırdıkça dünya pürüzsüzce bize doğru dönmeye devam eder
    const targetScrollProgress = window.scrollY / Math.max(1, window.innerHeight);
    smoothScrollProgress += (targetScrollProgress - smoothScrollProgress) * Math.min(1, dt * 7.5);

    if (!isPaused) {
      autoForwardRad += dt * 0.026;
      cloudOffsetRad += dt * 0.0009;
      autoStarPitch -= dt * 0.0022;
    }

    const totalForwardRad = autoForwardRad + smoothScrollProgress * 0.92;
    const qForward = quatFromAxisAngle(1, 0, 0, totalForwardRad);
    earthQuat = quatNormalize(quatMul(qForward, qBaseJapan));
    const starPitch = autoStarPitch - smoothScrollProgress * 0.07;

    const aspect = canvas.width / Math.max(1, canvas.height);
    const isNarrow = window.innerWidth < 760;

    // Kaydırdıkça küre ufku hafifçe yükselerek içerik kartlarının arkasında dengeli bir fon oluşturur
    const scrollLift = Math.min(1, smoothScrollProgress * 0.85) * 0.24;
    const scale = isNarrow ? 2.12 : 2.75;
    const offsetY = (isNarrow ? -2.14 : -2.62) + scrollLift;
    const offsetX = 0.0;

    const { mvp, mv, nMat, starProj } = buildMatrices(
      earthQuat,
      aspect,
      scale,
      offsetX,
      offsetY,
      currentDist,
      starPitch,
      starRoll
    );

    // Kırık derin uzay arka planı (asla saf #000000 değil: #06080d)
    gl.clearColor(0.024, 0.031, 0.051, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1. Uzay Yıldızları
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(starProg);

    const sPosLoc = gl.getAttribLocation(starProg, "aStarPos");
    gl.bindBuffer(gl.ARRAY_BUFFER, starPosBuf);
    gl.enableVertexAttribArray(sPosLoc);
    gl.vertexAttribPointer(sPosLoc, 3, gl.FLOAT, false, 0, 0);

    const sMetaLoc = gl.getAttribLocation(starProg, "aStarMeta");
    gl.bindBuffer(gl.ARRAY_BUFFER, starMetaBuf);
    gl.enableVertexAttribArray(sMetaLoc);
    gl.vertexAttribPointer(sMetaLoc, 2, gl.FLOAT, false, 0, 0);

    gl.uniformMatrix4fv(gl.getUniformLocation(starProg, "uStarProj"), false, starProj);
    gl.uniform1f(gl.getUniformLocation(starProg, "uDpr"), currentDpr);
    gl.drawArrays(gl.POINTS, 0, starCount);
    gl.disableVertexAttribArray(sPosLoc);
    gl.disableVertexAttribArray(sMetaLoc);

    // 2. Dünya Yüzeyi (Dışbükey gerçek 3B küre: Batimetri + Uydu + Topografik Normal + Gece Işıkları)
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.cullFace(gl.BACK);
    gl.depthMask(true);
    gl.useProgram(earthProg);

    const ePosLoc = gl.getAttribLocation(earthProg, "aPos");
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(ePosLoc);
    gl.vertexAttribPointer(ePosLoc, 3, gl.FLOAT, false, 0, 0);

    const eTanLoc = gl.getAttribLocation(earthProg, "aTangent");
    gl.bindBuffer(gl.ARRAY_BUFFER, tanBuf);
    gl.enableVertexAttribArray(eTanLoc);
    gl.vertexAttribPointer(eTanLoc, 3, gl.FLOAT, false, 0, 0);

    const eUvLoc = gl.getAttribLocation(earthProg, "aUv");
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.enableVertexAttribArray(eUvLoc);
    gl.vertexAttribPointer(eUvLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, dayTex);
    gl.uniform1i(gl.getUniformLocation(earthProg, "uDayTex"), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, surfTex);
    gl.uniform1i(gl.getUniformLocation(earthProg, "uSurfTex"), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, nightTex);
    gl.uniform1i(gl.getUniformLocation(earthProg, "uNightTex"), 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, cloudTex);
    gl.uniform1i(gl.getUniformLocation(earthProg, "uCloudTex"), 3);

    gl.uniform1f(gl.getUniformLocation(earthProg, "uReadyMask"), loadedStage);
    gl.uniform1f(gl.getUniformLocation(earthProg, "uCloudShift"), cloudOffsetRad);
    gl.uniformMatrix4fv(gl.getUniformLocation(earthProg, "uMvp"), false, mvp);
    gl.uniformMatrix4fv(gl.getUniformLocation(earthProg, "uMv"), false, mv);
    gl.uniformMatrix3fv(gl.getUniformLocation(earthProg, "uNormalMat"), false, nMat);
    gl.uniform3f(gl.getUniformLocation(earthProg, "uSunDir"), sunX, sunY, sunZ);
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    gl.disableVertexAttribArray(ePosLoc);
    gl.disableVertexAttribArray(eTanLoc);
    gl.disableVertexAttribArray(eUvLoc);

    // 3. Yüzen 3B Bulut Katmanı (dışbükey küre üzerinde gerçek irtifa paralaksı)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.cullFace(gl.BACK);
    gl.depthMask(false);
    gl.useProgram(cloudProg);

    const cPosLoc = gl.getAttribLocation(cloudProg, "aPos");
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(cPosLoc);
    gl.vertexAttribPointer(cPosLoc, 3, gl.FLOAT, false, 0, 0);

    const cUvLoc = gl.getAttribLocation(cloudProg, "aUv");
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.enableVertexAttribArray(cUvLoc);
    gl.vertexAttribPointer(cUvLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cloudTex);
    gl.uniform1i(gl.getUniformLocation(cloudProg, "uCloudTex"), 0);

    gl.uniform1f(gl.getUniformLocation(cloudProg, "uReadyMask"), loadedStage);
    gl.uniform1f(gl.getUniformLocation(cloudProg, "uCloudShift"), cloudOffsetRad);
    gl.uniformMatrix4fv(gl.getUniformLocation(cloudProg, "uMvp"), false, mvp);
    gl.uniformMatrix4fv(gl.getUniformLocation(cloudProg, "uMv"), false, mv);
    gl.uniformMatrix3fv(gl.getUniformLocation(cloudProg, "uNormalMat"), false, nMat);
    gl.uniform3f(gl.getUniformLocation(cloudProg, "uSunDir"), sunX, sunY, sunZ);
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    gl.disableVertexAttribArray(cPosLoc);
    gl.disableVertexAttribArray(cUvLoc);

    // 4. Dış Rayleigh Atmosfer Halesi (derinlik testiyle yalnızca ufuk dışında görünür)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.cullFace(gl.FRONT);
    gl.useProgram(haloProg);

    const hPosLoc = gl.getAttribLocation(haloProg, "aPos");
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(hPosLoc);
    gl.vertexAttribPointer(hPosLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);

    gl.uniformMatrix4fv(gl.getUniformLocation(haloProg, "uMvp"), false, mvp);
    gl.uniformMatrix4fv(gl.getUniformLocation(haloProg, "uMv"), false, mv);
    gl.uniformMatrix3fv(gl.getUniformLocation(haloProg, "uNormalMat"), false, nMat);
    gl.uniform3f(gl.getUniformLocation(haloProg, "uSunDir"), sunX, sunY, sunZ);
    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    gl.disableVertexAttribArray(hPosLoc);

    gl.depthMask(true);
    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
})();
