// Shared generic Three.js 3D Story Runtime for nmcGen.
// Used identically by: (1) Browser Live Preview & Recorder in AnimateStep.tsx,
// (2) Local Chrome Headless CDP + FFmpeg renderer (render_story3d_cdp.py),
// (3) Self-contained portable ZIP export.
// Enforces strict narration (lipSync=false) vs character dialogue (lipSync=true) mouth animation.

export function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeOutCubic(t) {
  const u = clamp(t, 0, 1);
  return 1 - Math.pow(1 - u, 3);
}

export function easeInOutCubic(t) {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function findShotAt(shots, t) {
  if (!Array.isArray(shots) || shots.length === 0) return null;
  for (let i = shots.length - 1; i >= 0; i--) {
    if (t >= shots[i].start) return shots[i];
  }
  return shots[0];
}

export function blinkAt(t, offset = 0) {
  const period = 3.15;
  const local = (((t + offset) % period) + period) % period;
  if (local < 0.07) return smoothstep(0.0, 0.07, local);
  if (local < 0.16) return 1 - smoothstep(0.07, 0.16, local);
  return 0;
}

export function breathAt(t, panic = 0) {
  const p = clamp(panic, 0, 1);
  const wave = 0.5 + 0.5 * Math.sin(t * lerp(1.9, 5.2, p));
  return {
    chestScale: 1.0 + wave * lerp(0.018, 0.042, p),
    shoulderLift: wave * lerp(0.008, 0.022, p),
  };
}

export function walkPoseAt(t, activeStart, activeEnd, freq = 5.4) {
  const blendIn = smoothstep(activeStart, activeStart + 0.25, t);
  const blendOut = 1 - smoothstep(activeEnd - 0.25, activeEnd, t);
  const weight = clamp(blendIn * blendOut, 0, 1);
  const phase = (t - activeStart) * freq;
  const stride = Math.sin(phase) * 0.48 * weight;
  const bob = Math.abs(Math.cos(phase)) * 0.055 * weight;
  return {
    leftLeg: stride,
    rightLeg: -stride,
    leftKnee: (Math.max(0, -Math.cos(phase)) * 0.68 + 0.08) * weight,
    rightKnee: (Math.max(0, Math.cos(phase)) * 0.68 + 0.08) * weight,
    leftArm: -stride * 0.65,
    rightArm: stride * 0.65,
    hipRoll: Math.sin(phase) * 0.055 * weight,
    torsoYaw: -Math.sin(phase) * 0.105 * weight,
    bob,
    weight,
  };
}

export function scissorOpenAngleAt(t, snipTimes) {
  let open = 0.24 + 0.05 * Math.sin(t * 2.1);
  for (const ts of snipTimes) {
    const dt = t - ts;
    if (dt >= -0.34 && dt <= 0.24) {
      if (dt < -0.05) return Math.max(open, lerp(0.24, 0.62, smoothstep(-0.34, -0.08, dt)));
      if (dt <= 0.04) return lerp(0.62, 0.02, smoothstep(-0.05, 0.015, dt));
      return lerp(0.02, 0.24, smoothstep(0.04, 0.24, dt));
    }
  }
  return open;
}

export function lightingStateAt(t, lighting) {
  if (lighting === "dark_abandoned") {
    return { intensity: 0.0, redMix: 0.0, warmMix: 0.0, alive: false };
  }
  if (lighting === "red_alert") {
    const s1 = Math.sin(t * 37.0) * Math.sin(t * 17.3);
    const s2 = Math.sin(t * 61.5 + 1.1);
    const burst = s1 > 0.28 || s2 > 0.72;
    return {
      intensity: burst ? 0.25 + 0.35 * Math.abs(s2) : 0.88,
      redMix: clamp(0.38 + 0.44 * Math.max(0, Math.sin(t * 5.2)), 0, 0.85),
      warmMix: 0.0,
      alive: true,
    };
  }
  if (lighting === "neon_flicker") {
    const gate = Math.sin(t * 1.9 + 0.4) * Math.sin(t * 0.85);
    const buzz = Math.sin(t * 43.0) * Math.sin(t * 21.7);
    const dip = gate > 0.56 && buzz > 0.25;
    return { intensity: dip ? 0.44 + 0.25 * Math.abs(buzz) : 0.96, redMix: 0.0, warmMix: 0.0, alive: true };
  }
  if (lighting === "warm_lamp") {
    return { intensity: 0.96 + 0.03 * Math.sin(t * 2.4), redMix: 0.0, warmMix: 1.0, alive: true };
  }
  if (lighting === "daylight") {
    return { intensity: 1.18, redMix: 0.0, warmMix: 0.55, alive: true };
  }
  return { intensity: 0.95, redMix: 0.0, warmMix: 0.0, alive: true };
}

// Compute expressive facial controller from emotion, role, and STRICT dialogue-only voiceAmp (0 during narration!)
export function emotionExpressionAt(t, emotion, isAntagonist, voiceAmp = 0, seedOffset = 0) {
  const speech = clamp(voiceAmp, 0, 1);
  if (isAntagonist) {
    const smile = emotion === "angry" ? -0.3 : 0.65;
    return {
      blink: blinkAt(t * 0.45, 1.8 + seedOffset) * 0.7,
      eyeWide: emotion === "angry" ? 0.4 : 0.15,
      gazeX: Math.sin(t * 0.75 + seedOffset) * 0.18,
      gazeY: -0.04,
      browLift: -0.004,
      browTilt: -0.22,
      mouthOpen: clamp(0.04 + speech * 0.78, 0, 0.92),
      mouthSmile: smile,
      mouthWidth: 1.06 + Math.max(0, smile) * 0.10,
    };
  }

  let eyeWide = 0.08;
  let browLift = 0.0;
  let browTilt = 0.04;
  let gazeX = Math.sin(t * 1.15 + seedOffset) * 0.26;
  let gazeY = Math.sin(t * 0.72) * 0.10;
  let baseMouth = 0.02;
  let mouthSmile = 0.0;
  let blinkMul = 1.0;

  if (emotion === "curious" || emotion === "suspense") {
    eyeWide = 0.22;
    browLift = 0.003;
    browTilt = 0.14;
    gazeX = Math.sin(t * 1.55 + seedOffset) * 0.36;
    mouthSmile = -0.10;
  } else if (emotion === "shock") {
    eyeWide = 0.96;
    browLift = 0.012;
    browTilt = 0.34;
    gazeX = Math.sin(t * 3.2) * 0.22;
    baseMouth = 0.28;
    mouthSmile = -0.35;
    blinkMul = 0.12;
  } else if (emotion === "fear") {
    eyeWide = 0.92;
    browLift = 0.011;
    browTilt = 0.38;
    gazeX = -0.42 + Math.sin(t * 7.5) * 0.06;
    baseMouth = 0.22 + Math.sin(t * 14.0) * 0.04;
    mouthSmile = -0.40;
    blinkMul = 0.10;
  } else if (emotion === "angry") {
    eyeWide = 0.35;
    browLift = -0.006;
    browTilt = -0.32;
    baseMouth = 0.08;
    mouthSmile = -0.38;
    blinkMul = 0.5;
  } else if (emotion === "sad") {
    eyeWide = 0.05;
    browLift = 0.007;
    browTilt = 0.28;
    gazeY = -0.28;
    mouthSmile = -0.34;
  } else if (emotion === "happy") {
    eyeWide = 0.12;
    browLift = 0.004;
    browTilt = 0.05;
    mouthSmile = 0.62;
  }

  const blink = blinkAt(t, 0.7 + seedOffset) * blinkMul;
  // Lip-sync ONLY moves mouth further open when voiceAmp > 0 (guaranteed 0 during narration!)
  const mouthOpen = clamp(Math.max(baseMouth, speech * 0.85), 0, 0.96);
  const mouthWidth = 1.0 - mouthOpen * 0.14 + Math.max(0, mouthSmile) * 0.12;
  return { blink, eyeWide, gazeX, gazeY, browLift, browTilt, mouthOpen, mouthSmile, mouthWidth };
}

export function sampleVoiceAmp(voiceEnv, speakerId, t) {
  if (!voiceEnv || !voiceEnv.envelopes || !speakerId) return 0;
  const arr = voiceEnv.envelopes[speakerId];
  if (!Array.isArray(arr) || arr.length === 0) return 0;
  const f = clamp(t * (voiceEnv.fps || 30), 0, arr.length - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(arr.length - 1, i0 + 1);
  return lerp(arr[i0], arr[i1], f - i0);
}

// ---------- Procedural PBR Canvas Textures ----------

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { canvas: c, ctx: c.getContext("2d") };
}

function finalizeTex(THREE, canvas, repX = 1, repY = 1, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWoodPlankTextures(THREE, seed = 42, dark = false) {
  const { canvas, ctx } = makeCanvas(512, 512);
  const { canvas: bumpC, ctx: bctx } = makeCanvas(512, 512);
  const rng = seededRng(seed);
  const planks = 8;
  const pw = 512 / planks;
  for (let i = 0; i < planks; i++) {
    const x0 = i * pw;
    const base = dark ? 28 + rng() * 14 : 44 + rng() * 18;
    ctx.fillStyle = `rgb(${Math.round(base * 1.15)}, ${Math.round(base * 0.96)}, ${Math.round(base * 0.78)})`;
    ctx.fillRect(x0, 0, pw, 512);
    bctx.fillStyle = `rgb(${Math.round(125 + rng() * 25)},${Math.round(125 + rng() * 25)},${Math.round(125 + rng() * 25)})`;
    bctx.fillRect(x0, 0, pw, 512);
    for (let g = 0; g < 14; g++) {
      const gx = x0 + rng() * pw;
      ctx.strokeStyle = rng() > 0.5 ? "rgba(10,8,6,0.22)" : "rgba(110,92,72,0.12)";
      ctx.lineWidth = 1 + rng() * 2;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx + (rng() - 0.5) * 6, 512);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(5,5,5,0.75)";
    ctx.fillRect(x0, 0, 3, 512);
    bctx.fillStyle = "rgb(20,20,20)";
    bctx.fillRect(x0, 0, 4, 512);
  }
  return {
    map: finalizeTex(THREE, canvas, 2, 1, true),
    bumpMap: finalizeTex(THREE, bumpC, 2, 1, false),
  };
}

function createWetAsphaltTextures(THREE) {
  const { canvas, ctx } = makeCanvas(512, 512);
  const { canvas: roughC, ctx: rctx } = makeCanvas(512, 512);
  const rng = seededRng(909);
  ctx.fillStyle = "#14191e";
  ctx.fillRect(0, 0, 512, 512);
  rctx.fillStyle = "rgb(215,215,215)";
  rctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2400; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const v = Math.round(14 + rng() * 24);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    ctx.fillRect(x, y, 2, 2);
  }
  for (let p = 0; p < 12; p++) {
    const cx = rng() * 512;
    const cy = rng() * 512;
    const rx = 42 + rng() * 88;
    const ry = 28 + rng() * 72;
    const grad = rctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rx, ry));
    grad.addColorStop(0, "rgb(28,28,28)");
    grad.addColorStop(0.7, "rgb(56,56,56)");
    grad.addColorStop(1, "rgba(215,215,215,0)");
    rctx.fillStyle = grad;
    rctx.beginPath();
    rctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    rctx.fill();
  }
  return {
    map: finalizeTex(THREE, canvas, 3, 6, true),
    roughnessMap: finalizeTex(THREE, roughC, 3, 6, false),
  };
}

function createSkinTexture(THREE, skinTone) {
  const { canvas, ctx } = makeCanvas(512, 512);
  const rng = seededRng(skinTone === "elder" ? 6601 : skinTone === "pale" ? 6603 : 6602);
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  if (skinTone === "elder") {
    g.addColorStop(0.0, "#8d8476");
    g.addColorStop(0.45, "#a79d8c");
    g.addColorStop(1.0, "#766d60");
  } else if (skinTone === "pale") {
    g.addColorStop(0.0, "#b8a395");
    g.addColorStop(0.45, "#d2bfb2");
    g.addColorStop(1.0, "#9c877a");
  } else if (skinTone === "tan") {
    g.addColorStop(0.0, "#8f6448");
    g.addColorStop(0.45, "#ab7b5c");
    g.addColorStop(1.0, "#7a5239");
  } else {
    g.addColorStop(0.0, "#a8795d");
    g.addColorStop(0.45, "#c59474");
    g.addColorStop(1.0, "#91654c");
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  const warm = ctx.createRadialGradient(256, 260, 24, 256, 260, 220);
  warm.addColorStop(0, skinTone === "elder" ? "rgba(130,110,100,0.14)" : "rgba(210,118,92,0.15)");
  warm.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 1400; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    ctx.fillStyle = rng() > 0.5 ? "rgba(38,24,16,0.06)" : "rgba(255,235,220,0.05)";
    ctx.fillRect(x, y, 2, 2);
  }
  if (skinTone === "elder") {
    ctx.strokeStyle = "rgba(42,36,30,0.22)";
    ctx.lineWidth = 2;
    for (const y of [138, 156, 308, 326]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 512; x += 32) ctx.lineTo(x, y + Math.sin(x * 0.04) * 3);
      ctx.stroke();
    }
  }
  return finalizeTex(THREE, canvas, 1, 1, true);
}

function createFabricTexture(THREE, baseHex, seed = 8100, pleats = false) {
  const { canvas, ctx } = makeCanvas(512, 512);
  const rng = seededRng(seed);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = "rgba(10,14,18,0.16)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 512; i += 6) {
    ctx.globalAlpha = 0.14 + rng() * 0.1;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }
  ctx.globalAlpha = 1.0;
  if (pleats) {
    for (let x = 0; x < 512; x += 4) {
      const wave = Math.sin((x / 512) * Math.PI * 14) * 0.5 + 0.5;
      ctx.fillStyle = wave > 0.5 ? `rgba(255,252,245,${(wave - 0.5) * 0.18})` : `rgba(22,26,24,${(0.5 - wave) * 0.24})`;
      ctx.fillRect(x, 0, 4, 512);
    }
  }
  return finalizeTex(THREE, canvas, 2, 2, true);
}

function createCrackedGlassTexture(THREE) {
  const { canvas, ctx } = makeCanvas(1024, 1536);
  ctx.clearRect(0, 0, 1024, 1536);
  const vig = ctx.createRadialGradient(512, 768, 280, 512, 768, 880);
  vig.addColorStop(0, "rgba(180,210,200,0.02)");
  vig.addColorStop(0.75, "rgba(22,30,26,0.22)");
  vig.addColorStop(1, "rgba(10,14,12,0.58)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, 1024, 1536);

  const ox = 370;
  const oy = 470;
  const cracks = [
    [[ox, oy], [220, 260], [80, 0]],
    [[ox, oy], [475, 290], [560, 0]],
    [[ox, oy], [185, 560], [0, 680]],
    [[ox, oy], [545, 575], [780, 665], [1024, 780]],
    [[ox, oy], [310, 770], [215, 1120], [110, 1536]],
    [[545, 575], [660, 440], [880, 315], [1024, 240]],
  ];
  for (const line of cracks) {
    ctx.strokeStyle = "rgba(6,10,10,0.72)";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    line.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
    ctx.strokeStyle = "rgba(225,250,242,0.88)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    line.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + 1.8, y - 1.2) : ctx.lineTo(x + 1.8, y - 1.2)));
    ctx.stroke();
  }
  return finalizeTex(THREE, canvas, 1, 1, true);
}

function createDynamicSignTexture(THREE, label) {
  const { canvas, ctx } = makeCanvas(1024, 256);
  const rng = seededRng(1998);
  ctx.fillStyle = "#5b4a3a";
  ctx.fillRect(0, 0, 1024, 256);
  for (let i = 0; i < 70; i++) {
    const y = rng() * 256;
    ctx.strokeStyle = rng() > 0.5 ? "rgba(22,16,11,0.34)" : "rgba(145,128,104,0.22)";
    ctx.lineWidth = 1.5 + rng() * 3;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y + (rng() - 0.5) * 14);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(205,198,184,0.38)";
  ctx.fillRect(24, 22, 976, 212);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text = String(label || "TUTUP").toUpperCase().slice(0, 22);
  const fontSize = text.length > 14 ? 78 : 96;
  ctx.font = `900 ${fontSize}px "Bahnschrift", "Impact", "Segoe UI", sans-serif`;
  ctx.fillStyle = "#191512";
  ctx.fillText(text, 512, 134);
  for (const [nx, ny] of [[52, 62], [52, 194], [972, 62], [972, 194]]) {
    ctx.fillStyle = "#2b160d";
    ctx.beginPath();
    ctx.arc(nx, ny, 10, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTex(THREE, canvas, 1, 1, true);
}

function createPhoneScreenTexture(THREE) {
  const { canvas, ctx } = makeCanvas(256, 480);
  const bg = ctx.createLinearGradient(0, 0, 0, 480);
  bg.addColorStop(0, "#243a40");
  bg.addColorStop(1, "#0b1216");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 480);
  ctx.fillStyle = "#b89072";
  ctx.beginPath();
  ctx.ellipse(128, 206, 52, 66, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#14161a";
  ctx.beginPath();
  ctx.arc(128, 186, 51, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(128, 434, 20, 0, Math.PI * 2);
  ctx.stroke();
  return finalizeTex(THREE, canvas, 1, 1, true);
}

// ---------- Sculpted Expressive 3D Character & Prop Builders ----------

const SKIN_BASE_HEX = {
  warm: "#c59474",
  tan: "#ab7b5c",
  pale: "#d2bfb2",
  elder: "#a79d8c",
  shadow: "#14161a",
};

function createToonGradientMap(THREE) {
  const data = new Uint8Array([
    86, 86, 86, 255,
    174, 174, 174, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function toNoirHex(hexInput) {
  const s = String(hexInput || "#808080").replace(/^#/, "");
  const n = parseInt(s.length === 3 ? s.split("").map((c) => c + c).join("") : s, 16);
  if (!Number.isFinite(n)) return 0x808080;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = clamp(Math.round((0.299 * r + 0.587 * g + 0.114 * b - 128) * 1.25 + 128), 18, 236);
  return (lum << 16) | (lum << 8) | lum;
}

function ensureStyleSharedMats(THREE, mats) {
  if (!mats.toonGrad) mats.toonGrad = createToonGradientMap(THREE);
  if (!mats.inkOutline) {
    mats.inkOutline = new THREE.MeshBasicMaterial({ color: 0x090b0f, side: THREE.BackSide });
  }
}

function createStyledMaterial(THREE, mats, style, { color, map = null, roughness = 0.72, metalness = 0.03 }) {
  ensureStyleSharedMats(THREE, mats);
  if (style === "lowpoly") {
    return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.74, metalness: 0.04 });
  }
  if (style === "voxel") {
    return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.68, metalness: 0.05 });
  }
  if (style === "toon") {
    return new THREE.MeshToonMaterial({ color, gradientMap: mats.toonGrad });
  }
  if (style === "noir") {
    return new THREE.MeshToonMaterial({ color: toNoirHex(color), gradientMap: mats.toonGrad });
  }
  if (style === "clay") {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0.0 });
  }
  return new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : color,
    map,
    roughness,
    metalness,
  });
}

function attachInkOutline(THREE, mesh, outlineMat, factor = 1.055) {
  const outline = new THREE.Mesh(mesh.geometry, outlineMat);
  outline.scale.setScalar(factor);
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.userData.isOutline = true;
  mesh.add(outline);
}

function makeFaceted(geo) {
  const out = geo.index ? geo.toNonIndexed() : geo;
  out.computeVertexNormals();
  return out;
}

function createHeadGeometry(THREE, gaunt = false, style = "stylized") {
  if (style === "voxel") {
    return new THREE.BoxGeometry(gaunt ? 0.21 : 0.228, 0.244, 0.214);
  }
  const pts = [
    new THREE.Vector2(0.001, -0.14),
    new THREE.Vector2(gaunt ? 0.048 : 0.056, -0.125),
    new THREE.Vector2(gaunt ? 0.082 : 0.094, -0.072),
    new THREE.Vector2(gaunt ? 0.096 : 0.106, -0.005),
    new THREE.Vector2(gaunt ? 0.108 : 0.114, 0.055),
    new THREE.Vector2(gaunt ? 0.102 : 0.108, 0.108),
    new THREE.Vector2(0.064, 0.142),
    new THREE.Vector2(0.001, 0.152),
  ];
  const segs = style === "lowpoly" ? 7 : 24;
  const geo = new THREE.LatheGeometry(pts, segs);
  const clayBoost = style === "clay" ? 1.06 : 1.0;
  geo.scale(0.92 * clayBoost, 1.02 * clayBoost, 1.04 * clayBoost);
  return style === "lowpoly" ? makeFaceted(geo) : geo;
}

function createTorsoGeometry(THREE, slim = false, style = "stylized") {
  const w = slim ? 0.90 : 1.0;
  if (style === "voxel") {
    const geo = new THREE.BoxGeometry(0.38 * w, 0.54, 0.22);
    geo.translate(0, 0.28, 0);
    return geo;
  }
  const pts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.165 * w, 0.01),
    new THREE.Vector2(0.175 * w, 0.14),
    new THREE.Vector2(0.188 * w, 0.34),
    new THREE.Vector2(0.212 * w, 0.49),
    new THREE.Vector2(0.125 * w, 0.56),
    new THREE.Vector2(0.001, 0.57),
  ];
  const segs = style === "lowpoly" ? 6 : 22;
  const geo = new THREE.LatheGeometry(pts, segs);
  const clayBoost = style === "clay" ? 1.05 : 1.0;
  geo.scale(1.16 * clayBoost, 1.0, 0.72 * clayBoost);
  return style === "lowpoly" ? makeFaceted(geo) : geo;
}

function createPleatedCapeGeometry(THREE) {
  const geo = new THREE.CylinderGeometry(0.175, 0.43, 0.78, 36, 8, true);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const downT = clamp((0.39 - y) / 0.78, 0, 1);
    const ang = Math.atan2(x, z);
    const pleat = 1.0 + 0.048 * Math.sin(ang * 10.0) * downT;
    pos.setX(i, x * pleat);
    pos.setZ(i, z * pleat);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildArticulatedHand(THREE, skinMat, side, style = "stylized") {
  const hand = new THREE.Group();
  if (style === "voxel") {
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.092, 0.068), skinMat);
    block.position.set(0, -0.044, 0.004);
    hand.add(block);
    return hand;
  }
  if (style === "lowpoly") {
    const palm = new THREE.Mesh(makeFaceted(new THREE.IcosahedronGeometry(0.042, 0)), skinMat);
    palm.scale.set(0.9, 1.25, 0.55);
    palm.position.set(0, -0.042, 0.004);
    hand.add(palm);
    return hand;
  }
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), skinMat);
  palm.scale.set(0.92, 1.18, 0.52);
  palm.position.set(0, -0.032, 0);
  hand.add(palm);
  for (let i = 0; i < 4; i++) {
    const fx = (i - 1.5) * 0.0165;
    const len = i === 1 || i === 2 ? 0.046 : 0.038;
    const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0068, len, 4, 8), skinMat);
    finger.position.set(fx, -0.072 - (len - 0.038) * 0.35, 0.006);
    finger.rotation.x = 0.24;
    hand.add(finger);
  }
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0076, 0.034, 4, 8), skinMat);
  thumb.position.set(-side * 0.034, -0.034, 0.014);
  thumb.rotation.set(0.28, 0, side * 0.52);
  hand.add(thumb);
  return hand;
}

function buildCharacterAccessory(THREE, mats, accessory, style, shirtColor, head, neck) {
  if (!accessory || accessory === "none") return;
  const isVoxel = style === "voxel";
  const isLowPoly = style === "lowpoly";
  const frameMat = createStyledMaterial(THREE, mats, style, { color: "#191c22", roughness: 0.4, metalness: 0.35 });
  const clothMat = createStyledMaterial(THREE, mats, style, { color: shirtColor || "#2c3a4c", roughness: 0.85 });

  if (accessory === "glasses") {
    const g = new THREE.Group();
    const zPos = isVoxel ? 0.114 : 0.118;
    for (const sx of [-1, 1]) {
      const rim = isVoxel
        ? new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.044, 0.012), frameMat)
        : new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0045, 6, isLowPoly ? 6 : 16), frameMat);
      rim.position.set(sx * 0.041, 0.018, zPos);
      const lens = new THREE.Mesh(
        isVoxel ? new THREE.PlaneGeometry(0.050, 0.032) : new THREE.CircleGeometry(0.025, isLowPoly ? 6 : 14),
        new THREE.MeshBasicMaterial({ color: 0x99c2dc, transparent: true, opacity: 0.28, side: THREE.DoubleSide }),
      );
      lens.position.set(sx * 0.041, 0.018, zPos + (isVoxel ? 0.007 : 0.001));
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.11), frameMat);
      temple.position.set(sx * 0.088, 0.018, zPos - 0.058);
      g.add(rim, lens, temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.006, 0.008), frameMat);
    bridge.position.set(0, 0.020, zPos);
    g.add(bridge);
    head.add(g);
  } else if (accessory === "cap") {
    const g = new THREE.Group();
    const crown = isVoxel
      ? new THREE.Mesh(new THREE.BoxGeometry(0.244, 0.095, 0.236), frameMat)
      : new THREE.Mesh(
          isLowPoly
            ? makeFaceted(new THREE.SphereGeometry(0.132, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.52))
            : new THREE.SphereGeometry(0.132, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          frameMat,
        );
    crown.position.set(0, isVoxel ? 0.125 : 0.084, -0.004);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(isVoxel ? 0.238 : 0.21, 0.016, 0.125), frameMat);
    brim.position.set(0, 0.088, 0.126);
    brim.rotation.x = 0.08;
    g.add(crown, brim);
    head.add(g);
  } else if (accessory === "beanie") {
    const g = new THREE.Group();
    const cuff = isVoxel
      ? new THREE.Mesh(new THREE.BoxGeometry(0.248, 0.055, 0.238), clothMat)
      : new THREE.Mesh(new THREE.TorusGeometry(0.116, 0.024, 6, isLowPoly ? 7 : 18), clothMat);
    if (!isVoxel) cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.096, -0.004);
    const top = isVoxel
      ? new THREE.Mesh(new THREE.BoxGeometry(0.228, 0.105, 0.218), clothMat)
      : new THREE.Mesh(
          isLowPoly
            ? makeFaceted(new THREE.SphereGeometry(0.124, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.55))
            : new THREE.SphereGeometry(0.124, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
          clothMat,
        );
    top.position.set(0, isVoxel ? 0.145 : 0.102, -0.008);
    g.add(cuff, top);
    head.add(g);
  } else if (accessory === "mask") {
    const mask = new THREE.Mesh(
      isVoxel ? new THREE.BoxGeometry(0.195, 0.095, 0.024) : new THREE.CylinderGeometry(0.106, 0.086, 0.092, isLowPoly ? 6 : 16, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
      frameMat,
    );
    mask.position.set(0, -0.056, isVoxel ? 0.108 : 0.018);
    head.add(mask);
  } else if (accessory === "scarf") {
    const wrap = isVoxel
      ? new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.068, 0.20), clothMat)
      : new THREE.Mesh(new THREE.TorusGeometry(0.096, 0.032, 7, isLowPoly ? 7 : 18), clothMat);
    if (!isVoxel) wrap.rotation.x = Math.PI / 2;
    wrap.position.set(0, 0.032, 0.006);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.24, 0.026), clothMat);
    tail.position.set(0.058, -0.085, 0.132);
    tail.rotation.z = -0.10;
    neck.add(wrap, tail);
  }
}

function buildScissors(THREE, mats, scale = 1.32) {
  const root = new THREE.Group();
  root.scale.setScalar(scale);
  function makeHalf(side) {
    const g = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.005, 0.165), mats.steel);
    blade.position.set(side * 0.003, 0, 0.08);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0075, 0.042, 4), mats.steel);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(side * 0.003, 0, 0.18);
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.075, 8), mats.steel);
    shank.rotation.x = Math.PI / 2;
    shank.position.set(side * 0.008, 0, -0.04);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0048, 8, 18), mats.steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(side * 0.023, 0, -0.09);
    g.add(blade, tip, shank, ring);
    return g;
  }
  const a = makeHalf(1);
  const b = makeHalf(-1);
  const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.014, 12), mats.chrome);
  root.add(a, b, screw);
  return {
    root,
    setOpen(rad) {
      a.rotation.y = rad * 0.5;
      b.rotation.y = -rad * 0.5;
    },
  };
}

function buildHandPropPack(THREE, mats) {
  const holder = new THREE.Group();
  const scissors = buildScissors(THREE, mats, 1.32);
  scissors.root.position.set(0, -0.06, 0.065);
  scissors.root.rotation.set(0.22, 0, 0);
  scissors.root.visible = false;

  const phone = new THREE.Group();
  const pBody = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.18, 0.012), mats.charcoal);
  const pFace = new THREE.Mesh(new THREE.PlaneGeometry(0.084, 0.162), mats.phoneScreen);
  pFace.position.z = 0.007;
  const pLight = new THREE.PointLight(0x9ce8ee, 2.0, 1.6);
  pLight.position.set(0, 0, 0.12);
  phone.add(pBody, pFace, pLight);
  phone.position.set(0, -0.05, 0.055);
  phone.visible = false;

  const flashlight = new THREE.Group();
  const fTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.22, 12), mats.charcoal);
  fTube.rotation.x = Math.PI / 2;
  const fLens = new THREE.Mesh(new THREE.CircleGeometry(0.021, 12), mats.ghostEye);
  fLens.position.z = 0.112;
  const fBeam = new THREE.PointLight(0xfff4d4, 3.2, 4.5);
  fBeam.position.z = 0.35;
  flashlight.add(fTube, fLens, fBeam);
  flashlight.position.set(0, -0.06, 0.06);
  flashlight.visible = false;

  const lantern = new THREE.Group();
  const lGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 12), new THREE.MeshBasicMaterial({ color: 0xffc66e }));
  const lTop = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.05, 12), mats.charcoal);
  lTop.position.y = 0.09;
  const lLight = new THREE.PointLight(0xffb454, 4.0, 5.2);
  lantern.add(lGlass, lTop, lLight);
  lantern.position.set(0, -0.14, 0.05);
  lantern.visible = false;

  const knife = new THREE.Group();
  const kHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.10, 8), mats.charcoal);
  kHandle.rotation.x = Math.PI / 2;
  const kBlade = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.028, 0.18), mats.steel);
  kBlade.position.z = 0.14;
  knife.add(kHandle, kBlade);
  knife.position.set(0, -0.06, 0.05);
  knife.visible = false;

  const book = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.03), new THREE.MeshStandardMaterial({ color: 0x5c2e24, roughness: 0.82 }));
  book.position.set(0, -0.06, 0.06);
  book.visible = false;

  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.095, 14), mats.tarnoShirt);
  cup.position.set(0, -0.06, 0.05);
  cup.visible = false;

  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.28, 0.22), mats.leather);
  bag.position.set(0, -0.20, 0.02);
  bag.visible = false;

  holder.add(scissors.root, phone, flashlight, lantern, knife, book, cup, bag);
  return {
    holder,
    scissors,
    map: { scissors: scissors.root, phone, flashlight, lantern, knife, book, cup, bag },
    setProp(kind) {
      for (const [k, obj] of Object.entries(this.map)) {
        obj.visible = k === kind;
      }
    },
  };
}

function buildGenericCharacter(THREE, mats, cfg, idx) {
  ensureStyleSharedMats(THREE, mats);
  const root = new THREE.Group();
  root.scale.setScalar(cfg.scale || 1.0);
  const isShadow = cfg.role === "shadow" || cfg.skinTone === "shadow";
  const isAntag = isShadow || cfg.role === "antagonist";
  const isElder = cfg.ageGroup === "elder" || cfg.skinTone === "elder";
  const modelStyle = cfg.modelStyle || "stylized";
  const bodyBuild = cfg.bodyBuild || "standard";
  const isLowPoly = modelStyle === "lowpoly";
  const isVoxel = modelStyle === "voxel";
  const isOutlined = modelStyle === "toon" || modelStyle === "noir";
  const isChibi = bodyBuild === "chibi";
  const isAthletic = bodyBuild === "athletic";
  const isSlim = bodyBuild === "slim";

  const skinHex = SKIN_BASE_HEX[cfg.skinTone || "warm"] || SKIN_BASE_HEX.warm;
  const skinMat = isShadow
    ? mats.shadowPitch
    : createStyledMaterial(THREE, mats, modelStyle, {
        color: skinHex,
        map: modelStyle === "stylized" ? createSkinTexture(THREE, cfg.skinTone || "warm") : null,
        roughness: isElder ? 0.72 : 0.62,
        metalness: 0.02,
      });
  const lipMat = isShadow
    ? mats.shadowPitch
    : modelStyle === "noir"
      ? createStyledMaterial(THREE, mats, "noir", { color: "#4d4d4d" })
      : isElder
        ? mats.lipTarno
        : mats.lipRaka;
  const torsoMat = isShadow
    ? mats.shadowPitch
    : createStyledMaterial(THREE, mats, modelStyle, {
        color: cfg.shirtColor || "#1a2e46",
        map: modelStyle === "stylized" ? createFabricTexture(THREE, cfg.shirtColor || "#1a2e46", 8110 + idx * 17, false) : null,
        roughness: 0.84,
      });
  const pantsMat = isShadow
    ? mats.shadowPitch
    : createStyledMaterial(THREE, mats, modelStyle, {
        color: cfg.pantsColor || "#11151b",
        roughness: 0.88,
      });
  const hairMat = isShadow
    ? mats.shadowPitch
    : createStyledMaterial(THREE, mats, modelStyle, {
        color: cfg.hairColor || "#101318",
        roughness: 0.68,
      });
  const shoeMat = isShadow
    ? mats.shadowPitch
    : createStyledMaterial(THREE, mats, modelStyle, {
        color: "#161312",
        roughness: 0.45,
        metalness: 0.12,
      });

  const baseHipsY = isChibi ? 0.68 : 0.92;
  const baseTorsoScale = new THREE.Vector3(
    isAthletic ? 1.14 : isSlim ? 0.88 : isChibi ? 0.96 : 1.0,
    isChibi ? 0.82 : 1.0,
    isAthletic ? 1.08 : isSlim ? 0.90 : 1.0,
  );
  const legLenScale = isChibi ? 0.73 : 1.0;

  const hips = new THREE.Group();
  hips.position.y = baseHipsY;
  root.add(hips);

  const pelvisGeo = isVoxel
    ? new THREE.BoxGeometry(0.34, 0.14, 0.21)
    : isLowPoly
      ? makeFaceted(new THREE.IcosahedronGeometry(0.16, 0))
      : new THREE.SphereGeometry(0.16, 14, 12);
  const pelvis = new THREE.Mesh(pelvisGeo, pantsMat);
  if (!isVoxel) pelvis.scale.set(1.06, 0.65, 0.78);
  pelvis.position.y = 0.02;
  hips.add(pelvis);

  function makeLeg(side) {
    const hipJoint = new THREE.Group();
    hipJoint.position.set(side * (isVoxel ? 0.095 : 0.102), -0.02, 0);
    hipJoint.scale.set(1, legLenScale, 1);
    const thighGeo = isVoxel
      ? new THREE.BoxGeometry(0.118, 0.42, 0.118)
      : isLowPoly
        ? makeFaceted(new THREE.CylinderGeometry(0.068, 0.056, 0.42, 5))
        : new THREE.CapsuleGeometry(0.065, 0.36, 8, 12);
    const thigh = new THREE.Mesh(thighGeo, pantsMat);
    thigh.position.y = -0.22;
    const knee = new THREE.Group();
    knee.position.y = -0.44;
    const shinGeo = isVoxel
      ? new THREE.BoxGeometry(0.106, 0.40, 0.106)
      : isLowPoly
        ? makeFaceted(new THREE.CylinderGeometry(0.055, 0.044, 0.40, 5))
        : new THREE.CapsuleGeometry(0.053, 0.36, 8, 12);
    const shin = new THREE.Mesh(shinGeo, pantsMat);
    shin.position.y = -0.21;
    const shoeGeo = isVoxel
      ? new THREE.BoxGeometry(0.12, 0.088, 0.21)
      : isLowPoly
        ? makeFaceted(new THREE.BoxGeometry(0.105, 0.082, 0.19))
        : new THREE.CapsuleGeometry(0.044, 0.13, 6, 10);
    const shoe = new THREE.Mesh(shoeGeo, shoeMat);
    if (!isVoxel && !isLowPoly) {
      shoe.rotation.x = Math.PI / 2;
      shoe.scale.set(1.08, 1.0, 0.78);
    }
    shoe.position.set(0, -0.43, 0.045);
    if (isOutlined) {
      attachInkOutline(THREE, thigh, mats.inkOutline, 1.06);
      attachInkOutline(THREE, shin, mats.inkOutline, 1.06);
    }
    knee.add(shin, shoe);
    hipJoint.add(thigh, knee);
    return { hipJoint, knee };
  }
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  hips.add(leftLeg.hipJoint, rightLeg.hipJoint);

  const torso = new THREE.Group();
  torso.scale.copy(baseTorsoScale);
  hips.add(torso);
  const chest = new THREE.Mesh(createTorsoGeometry(THREE, isElder || cfg.gender === "female" || isSlim, modelStyle), torsoMat);
  if (isOutlined) attachInkOutline(THREE, chest, mats.inkOutline, 1.045);
  torso.add(chest);

  if (!isShadow) {
    const collarGeo = isVoxel
      ? new THREE.BoxGeometry(0.20, 0.045, 0.18)
      : new THREE.TorusGeometry(0.09, 0.022, isLowPoly ? 5 : 8, isLowPoly ? 7 : 18);
    const collar = new THREE.Mesh(collarGeo, torsoMat);
    if (!isVoxel) collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.545, 0.005);
    torso.add(collar);
    if (cfg.jacketStyle === "denim") {
      const teeGeo = isVoxel
        ? new THREE.BoxGeometry(0.14, 0.44, 0.06)
        : new THREE.CylinderGeometry(0.088, 0.092, 0.45, isLowPoly ? 6 : 14);
      const tee = new THREE.Mesh(teeGeo, mats.charcoal);
      if (!isVoxel) tee.scale.set(0.88, 1.0, 0.64);
      tee.position.set(0, 0.31, isVoxel ? 0.096 : 0.086);
      torso.add(tee);
      for (const sx of [-1, 1]) {
        const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.40, 0.024), torsoMat);
        lapel.position.set(sx * 0.088, 0.31, 0.126);
        lapel.rotation.y = sx * 0.24;
        lapel.rotation.z = sx * -0.06;
        torso.add(lapel);
      }
    } else if (cfg.jacketStyle === "shirt") {
      for (let b = 0; b < 4; b++) {
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 6), mats.charcoal);
        btn.rotation.x = Math.PI / 2;
        btn.position.set(0, 0.46 - b * 0.095, 0.132);
        torso.add(btn);
      }
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.082, 0.014), torsoMat);
      pocket.position.set(-0.085, 0.36, 0.126);
      const comb = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.048, 0.006), mats.charcoal);
      comb.position.set(-0.085, 0.415, 0.128);
      comb.rotation.z = 0.14;
      torso.add(pocket, comb);
    } else if (cfg.jacketStyle === "hoodie") {
      const hoodBack = isVoxel
        ? new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.14), torsoMat)
        : new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.034, isLowPoly ? 5 : 8, isLowPoly ? 7 : 18), torsoMat);
      if (!isVoxel) hoodBack.rotation.x = Math.PI * 0.44;
      hoodBack.position.set(0, 0.55, -0.04);
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.11, 0.025), torsoMat);
      pocket.position.set(0, 0.14, 0.124);
      torso.add(hoodBack, pocket);
    }
  } else {
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.26, 1.38, isLowPoly ? 7 : 18, 1, true), mats.shadowPitch);
    cloak.position.set(0, -0.22, 0);
    torso.add(cloak);
  }

  const neck = new THREE.Group();
  neck.position.set(0, 0.55, 0);
  torso.add(neck);
  const neckCyl = new THREE.Mesh(
    isVoxel ? new THREE.BoxGeometry(0.092, 0.115, 0.092) : new THREE.CylinderGeometry(0.048, 0.058, 0.115, isLowPoly ? 6 : 12),
    skinMat,
  );
  neckCyl.position.y = 0.048;
  neck.add(neckCyl);

  const head = new THREE.Group();
  const headScaleFactor = isChibi ? 1.44 : modelStyle === "clay" ? 1.07 : 1.0;
  head.position.set(0, isChibi ? 0.24 : 0.185, 0.01);
  head.scale.setScalar(headScaleFactor);
  neck.add(head);
  const headMesh = new THREE.Mesh(createHeadGeometry(THREE, isElder || isShadow, modelStyle), skinMat);
  if (isOutlined) attachInkOutline(THREE, headMesh, mats.inkOutline, 1.055);
  head.add(headMesh);

  const faceRig = { eyes: [], brows: [], mouth: null };
  if (!isShadow) {
    const noseBridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.025, 6, 8), skinMat);
    noseBridge.rotation.x = -0.24;
    noseBridge.position.set(0, -0.003, 0.108);
    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), skinMat);
    noseTip.scale.set(1.16, 0.82, 0.94);
    noseTip.position.set(0, -0.021, 0.117);
    const browRidge = new THREE.Mesh(new THREE.CapsuleGeometry(0.010, 0.112, 6, 10), skinMat);
    browRidge.rotation.z = Math.PI / 2;
    browRidge.scale.set(1.0, 1.0, 0.68);
    browRidge.position.set(0, 0.045, 0.098);
    head.add(noseBridge, noseTip, browRidge);
    for (const sx of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 8), skinMat);
      wing.position.set(sx * 0.0112, -0.024, 0.111);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), skinMat);
      ear.scale.set(0.42, 1.16, 0.72);
      ear.position.set(sx * 0.102, 0.002, -0.01);
      const earInner = new THREE.Mesh(new THREE.SphereGeometry(0.0125, 8, 6), mats.socketShadow);
      earInner.scale.set(0.32, 0.90, 0.52);
      earInner.position.set(sx * 0.105, 0.002, -0.007);
      head.add(wing, ear, earInner);
    }
  }

  for (const sx of [-1, 1]) {
    const eyeCenter = new THREE.Group();
    eyeCenter.position.set(sx * 0.041, 0.018, isVoxel ? 0.106 : 0.101);
    head.add(eyeCenter);
    const pupilGroup = new THREE.Group();

    if (isShadow || (isAntag && isElder)) {
      const darkSclera = new THREE.Mesh(new THREE.SphereGeometry(0.0155, 10, 8), mats.socketShadow);
      darkSclera.scale.set(1.1, 0.76, 0.65);
      eyeCenter.add(darkSclera);
      const glint = new THREE.Mesh(
        new THREE.SphereGeometry(0.0068, 8, 8),
        isShadow ? new THREE.MeshBasicMaterial({ color: 0xff9a8c }) : mats.ghostEye,
      );
      glint.position.set(0, 0, 0.012);
      pupilGroup.add(glint);
    } else {
      const hollow = new THREE.Mesh(new THREE.SphereGeometry(0.023, 10, 8), mats.socketShadow);
      hollow.scale.set(1.14, 0.74, 0.40);
      hollow.position.set(0, 0, -0.004);
      const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.017, 12, 10), mats.eyeWhite);
      sclera.scale.set(1.12, 0.80, 0.70);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0095, 10, 8), mats.irisBrown);
      iris.scale.set(1, 1, 0.35);
      iris.position.set(0, 0, 0.0124);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0052, 8, 6), mats.eyeDark);
      pupil.scale.set(1, 1, 0.35);
      pupil.position.set(0, 0, 0.0138);
      const spec = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), mats.eyeSpec);
      spec.position.set(0.0032, 0.003, 0.015);
      pupilGroup.add(iris, pupil, spec);
      eyeCenter.add(hollow, sclera);
    }
    eyeCenter.add(pupilGroup);

    const upperLid = new THREE.Mesh(new THREE.SphereGeometry(0.0182, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), skinMat);
    upperLid.scale.set(1.13, 0.2, 0.72);
    upperLid.visible = false;
    const lowerLid = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), skinMat);
    lowerLid.scale.set(1.13, 0.2, 0.72);
    lowerLid.visible = false;
    eyeCenter.add(upperLid, lowerLid);
    faceRig.eyes.push({ pupilGroup, upperLid, lowerLid, sx });

    if (!isShadow) {
      const browPivot = new THREE.Group();
      browPivot.position.set(sx * 0.041, 0.046, 0.112);
      const eb = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.030, 5, 8), hairMat);
      eb.rotation.z = Math.PI / 2;
      browPivot.add(eb);
      head.add(browPivot);
      faceRig.brows.push({ pivot: browPivot, sx, baseY: 0.046 });
    }
  }

  // Symmetrical pre-rotated curved Torus lips + oral cavity (zero shear!)
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, -0.064, isVoxel ? 0.105 : 0.094);
  const cavity = new THREE.Mesh(new THREE.SphereGeometry(0.020, 10, 8), mats.mouthDark);
  cavity.scale.set(1.0, 0.10, 0.28);
  cavity.position.set(0, -0.001, 0.002);
  const uGeo = new THREE.TorusGeometry(0.023, 0.003, 8, 14, Math.PI * 0.76);
  uGeo.rotateZ(Math.PI * 0.12);
  const upperLip = new THREE.Mesh(uGeo, lipMat);
  upperLip.scale.set(1.0, 0.28, 0.48);
  upperLip.position.set(0, -0.002, 0.006);
  const lGeo = new THREE.TorusGeometry(0.021, 0.0032, 8, 14, Math.PI * 0.74);
  lGeo.rotateZ(Math.PI * 1.13);
  const lowerLip = new THREE.Mesh(lGeo, lipMat);
  lowerLip.scale.set(1.0, 0.30, 0.48);
  lowerLip.position.set(0, 0.002, 0.0055);
  mouthGroup.add(cavity, upperLip, lowerLip);
  mouthGroup.visible = !isShadow;
  head.add(mouthGroup);
  faceRig.mouth = { group: mouthGroup, cavity, upperLip, lowerLip };

  // Sculpted hairstyle adapted cleanly across Stylized, Low-Poly, Voxel, Toon, Clay, and Noir styles
  const hairGroup = new THREE.Group();
  if (!isShadow) {
    if (isVoxel) {
      const topBlock = new THREE.Mesh(new THREE.BoxGeometry(0.242, 0.088, 0.232), hairMat);
      topBlock.position.set(0, 0.118, -0.004);
      const backBlock = new THREE.Mesh(new THREE.BoxGeometry(0.240, 0.19, 0.072), hairMat);
      backBlock.position.set(0, 0.036, -0.094);
      hairGroup.add(topBlock, backBlock);
      for (const sx of [-1, 1]) {
        const side = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.12), hairMat);
        side.position.set(sx * 0.118, 0.068, -0.024);
        hairGroup.add(side);
      }
      if (cfg.hairStyle === "swept") {
        const fringe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.052, 0.12), hairMat);
        fringe.position.set(-0.018, 0.145, 0.056);
        fringe.rotation.z = 0.14;
        hairGroup.add(fringe);
      } else if (cfg.hairStyle === "long") {
        const drape = new THREE.Mesh(new THREE.BoxGeometry(0.242, 0.28, 0.078), hairMat);
        drape.position.set(0, -0.075, -0.098);
        hairGroup.add(drape);
      }
    } else {
      const hairShellGeo = isLowPoly
        ? makeFaceted(new THREE.SphereGeometry(0.128, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.50))
        : new THREE.SphereGeometry(0.125, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.50);
      const hairShell = new THREE.Mesh(hairShellGeo, hairMat);
      hairShell.scale.set(0.97, 1.0, 1.09);
      hairShell.position.set(0, 0.064, -0.002);
      const backHairGeo = isLowPoly
        ? makeFaceted(new THREE.IcosahedronGeometry(0.116, 1))
        : new THREE.SphereGeometry(0.114, 16, 12);
      const backHair = new THREE.Mesh(backHairGeo, hairMat);
      backHair.scale.set(0.96, 1.06, 0.88);
      backHair.position.set(0, 0.032, -0.044);
      if (isOutlined) {
        attachInkOutline(THREE, hairShell, mats.inkOutline, 1.055);
      }
      hairGroup.add(hairShell, backHair);
      for (const sx of [-1, 1]) {
        const sideburn = new THREE.Mesh(
          isLowPoly ? makeFaceted(new THREE.CylinderGeometry(0.012, 0.010, 0.052, 5)) : new THREE.CapsuleGeometry(0.011, 0.040, 5, 8),
          hairMat,
        );
        sideburn.position.set(sx * 0.104, 0.038, 0.008);
        hairGroup.add(sideburn);
      }
      if (cfg.hairStyle === "swept") {
        const sweep = new THREE.Mesh(
          isLowPoly ? makeFaceted(new THREE.IcosahedronGeometry(0.092, 0)) : new THREE.SphereGeometry(0.088, 16, 12),
          hairMat,
        );
        sweep.scale.set(1.20, 0.42, 0.88);
        sweep.position.set(-0.02, 0.146, 0.032);
        sweep.rotation.set(0.18, 0.14, 0.20);
        hairGroup.add(sweep);
      } else if (cfg.hairStyle === "long") {
        const backDrape = new THREE.Mesh(
          isLowPoly ? makeFaceted(new THREE.CylinderGeometry(0.102, 0.118, 0.34, 6)) : new THREE.CapsuleGeometry(0.105, 0.24, 8, 14),
          hairMat,
        );
        backDrape.scale.set(1.06, 1.0, 0.62);
        backDrape.position.set(0, -0.07, -0.068);
        if (isOutlined) attachInkOutline(THREE, backDrape, mats.inkOutline, 1.055);
        hairGroup.add(backDrape);
      } else if (cfg.hairStyle === "elder") {
        const combed = new THREE.Mesh(
          isLowPoly ? makeFaceted(new THREE.IcosahedronGeometry(0.095, 0)) : new THREE.SphereGeometry(0.094, 16, 12),
          hairMat,
        );
        combed.scale.set(1.04, 0.42, 1.05);
        combed.position.set(0, 0.146, -0.008);
        hairGroup.add(combed);
      }
    }
  }
  head.add(hairGroup);

  // Optional 3D accessory mounted cleanly on head/neck rig
  buildCharacterAccessory(THREE, mats, cfg.accessory || "none", modelStyle, cfg.shirtColor || "#2c3a4c", head, neck);

  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (isElder || cfg.gender === "female" || isSlim ? 0.204 : isVoxel ? 0.232 : 0.220), 0.472, 0);
    const deltoidGeo = isVoxel
      ? new THREE.BoxGeometry(0.102, 0.102, 0.102)
      : isLowPoly
        ? makeFaceted(new THREE.IcosahedronGeometry(0.060, 0))
        : new THREE.SphereGeometry(0.058, 12, 10);
    const deltoid = new THREE.Mesh(deltoidGeo, torsoMat);
    if (!isVoxel) deltoid.scale.set(0.88, 1.05, 0.92);
    const upperGeo = isVoxel
      ? new THREE.BoxGeometry(0.094, 0.26, 0.094)
      : isLowPoly
        ? makeFaceted(new THREE.CylinderGeometry(0.048, 0.042, 0.26, 5))
        : new THREE.CapsuleGeometry(0.046, 0.21, 8, 10);
    const upper = new THREE.Mesh(upperGeo, torsoMat);
    upper.position.y = -0.145;
    const elbow = new THREE.Group();
    elbow.position.y = -0.275;
    const foreGeo = isVoxel
      ? new THREE.BoxGeometry(0.084, 0.24, 0.084)
      : isLowPoly
        ? makeFaceted(new THREE.CylinderGeometry(0.040, 0.034, 0.24, 5))
        : new THREE.CapsuleGeometry(0.038, 0.20, 8, 10);
    const fore = new THREE.Mesh(foreGeo, cfg.jacketStyle === "shirt" ? skinMat : torsoMat);
    fore.position.y = -0.135;
    if (isOutlined) {
      attachInkOutline(THREE, upper, mats.inkOutline, 1.06);
      attachInkOutline(THREE, fore, mats.inkOutline, 1.06);
    }
    const hand = buildArticulatedHand(THREE, skinMat, side, modelStyle);
    hand.position.y = -0.265;
    elbow.add(fore, hand);
    shoulder.add(deltoid, upper, elbow);
    return { shoulder, elbow, hand };
  }
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  torso.add(leftArm.shoulder, rightArm.shoulder);

  const props = buildHandPropPack(THREE, mats);
  rightArm.hand.add(props.holder);

  const cape = new THREE.Group();
  const capeBody = new THREE.Mesh(createPleatedCapeGeometry(THREE), mats.capeWhite);
  capeBody.position.set(0, 0.14, 0.04);
  capeBody.scale.set(1.06, 1.0, 0.96);
  const capeCollar = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.017, 8, 20), mats.capeWhite);
  capeCollar.rotation.x = Math.PI / 2;
  capeCollar.position.set(0, 0.535, 0.015);
  cape.add(capeBody, capeCollar);
  cape.visible = false;
  torso.add(cape);

  root.traverse((o) => {
    if (o.isMesh && !o.userData.isOutline) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  mouthGroup.traverse((o) => {
    if (o.isMesh) o.castShadow = false;
  });

  return {
    id: cfg.id,
    cfg,
    isAntag,
    baseHipsY,
    baseTorsoScale,
    root,
    hips,
    torso,
    neck,
    head,
    faceRig,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    props,
    cape,
  };
}

function applyFaceRig(ch, expr, mirrorGaze = false) {
  const { faceRig } = ch;
  if (!faceRig) return;
  const gx = mirrorGaze ? -expr.gazeX : expr.gazeX;
  for (const e of faceRig.eyes) {
    e.pupilGroup.rotation.y = gx * 0.36;
    e.pupilGroup.rotation.x = -expr.gazeY * 0.26;
    const blinking = expr.blink > 0.04;
    e.upperLid.visible = blinking;
    e.lowerLid.visible = blinking;
    e.upperLid.scale.y = lerp(0.18, 0.90, expr.blink);
    e.upperLid.position.y = lerp(0.010, 0.0, expr.blink);
    e.lowerLid.scale.y = lerp(0.18, 0.56, expr.blink);
    e.lowerLid.position.y = lerp(-0.010, -0.003, expr.blink);
  }
  for (const b of faceRig.brows) {
    b.pivot.position.y = b.baseY + expr.browLift;
    b.pivot.rotation.z = b.sx * expr.browTilt;
  }
  if (faceRig.mouth && faceRig.mouth.group.visible) {
    const m = faceRig.mouth;
    m.group.scale.x = expr.mouthWidth;
    m.cavity.scale.y = 0.08 + expr.mouthOpen * 0.82;
    m.cavity.position.y = -0.001 - expr.mouthOpen * 0.0045;
    const smileCurve = clamp(expr.mouthSmile, -0.6, 0.9);
    m.upperLip.scale.y = 0.24 - smileCurve * 0.36;
    m.upperLip.position.y = -0.001 + smileCurve * 0.005 + expr.mouthOpen * 0.0025;
    m.lowerLip.scale.y = 0.28 + smileCurve * 0.32;
    m.lowerLip.position.y = 0.001 + smileCurve * 0.004 - expr.mouthOpen * 0.015;
  }
}

function resetPose(ch) {
  ch.root.position.set(0, 0, 0);
  ch.root.rotation.set(0, 0, 0);
  ch.hips.position.set(0, ch.baseHipsY ?? 0.92, 0);
  ch.hips.rotation.set(0, 0, 0);
  ch.torso.rotation.set(0, 0, 0);
  if (ch.baseTorsoScale) ch.torso.scale.copy(ch.baseTorsoScale);
  else ch.torso.scale.set(1, 1, 1);
  ch.neck.rotation.set(0, 0, 0);
  ch.head.rotation.set(0, 0, 0);
  ch.leftLeg.hipJoint.rotation.set(0, 0, 0);
  ch.rightLeg.hipJoint.rotation.set(0, 0, 0);
  ch.leftLeg.knee.rotation.set(0, 0, 0);
  ch.rightLeg.knee.rotation.set(0, 0, 0);
  ch.leftArm.shoulder.rotation.set(0, 0, 0);
  ch.rightArm.shoulder.rotation.set(0, 0, 0);
  ch.leftArm.shoulder.position.y = 0.472;
  ch.rightArm.shoulder.position.y = 0.472;
  ch.leftArm.elbow.rotation.set(0, 0, 0);
  ch.rightArm.elbow.rotation.set(0, 0, 0);
  ch.cape.visible = false;
  ch.props.setProp("none");
}

function buildChair(THREE, mats) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.06, 22), mats.chrome);
  base.position.y = 0.03;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.46, 16), mats.chrome);
  stem.position.y = 0.27;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.12, 0.54), mats.leather);
  seat.position.y = 0.50;
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.56, 0.11), mats.leather);
  back.position.set(0, 0.82, 0.23);
  back.rotation.x = 0.12;
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.09), mats.leather);
  headrest.position.set(0, 1.18, 0.28);
  const headRod = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.15, 10), mats.chrome);
  headRod.position.set(0, 1.10, 0.26);
  const footRest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.036, 0.20), mats.chrome);
  footRest.position.set(0, 0.28, -0.38);
  g.add(base, stem, seat, back, headrest, headRod, footRest);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.46), mats.leather);
    arm.position.set(sx * 0.29, 0.72, 0.02);
    g.add(arm);
  }
  return g;
}

// ---------- Editorial Live 3D-Tracked HUD ----------

function wrapLines(ctx, text, maxW) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(cand).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cand;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawStoryHud(ctx, spec, shot, t, anchors, lamp) {
  const W = spec.width;
  const H = spec.height;
  const scale = Math.min(W, H) / 1080;
  const accent = spec.accent || "#E86A35";
  ctx.clearRect(0, 0, W, H);

  // 1. Mood vignette + optional red-alert tension flash
  const vig = ctx.createRadialGradient(W * 0.5, H * 0.46, Math.min(W, H) * 0.24, W * 0.5, H * 0.5, Math.max(W, H) * 0.66);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(0.7, "rgba(4,8,10,0.18)");
  vig.addColorStop(1, spec.mood === "horror" ? "rgba(2,4,6,0.72)" : "rgba(4,6,10,0.48)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  if (lamp && lamp.redMix > 0.15) {
    ctx.fillStyle = `rgba(175, 16, 16, ${(lamp.redMix * 0.16).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  }

  // 2. Top & bottom contrast scrims (WCAG AA readability over any 3D lighting)
  const topGrad = ctx.createLinearGradient(0, 0, 0, H * 0.19);
  topGrad.addColorStop(0, "rgba(4,6,8,0.88)");
  topGrad.addColorStop(0.65, "rgba(4,6,8,0.42)");
  topGrad.addColorStop(1, "rgba(4,6,8,0)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, H * 0.19);

  const botGrad = ctx.createLinearGradient(0, H * 0.78, 0, H);
  botGrad.addColorStop(0, "rgba(4,6,8,0)");
  botGrad.addColorStop(0.45, "rgba(4,6,8,0.68)");
  botGrad.addColorStop(1, "rgba(3,5,7,0.95)");
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, H * 0.78, W, H * 0.22);

  // 3. Editorial Header & Progress Bar
  if (spec.showHeader) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `700 ${Math.round(18 * scale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = accent;
    ctx.fillText(spec.eyebrow || "NMCGEN STUDIO · 3D STORY", W * 0.5, Math.round(52 * scale));

    ctx.font = `800 ${Math.round(44 * scale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = "#F5F7FA";
    ctx.fillText(spec.title || spec.projectName, W * 0.5, Math.round(80 * scale));

    if (shot && shot.tag) {
      ctx.font = `600 ${Math.round(16 * scale)}px "Consolas", "Segoe UI", monospace`;
      ctx.fillStyle = "#B8C4CC";
      ctx.fillText(shot.tag, W * 0.5, Math.round(136 * scale));
    }

    if (spec.showProgress) {
      const barW = Math.round(420 * scale);
      const barH = Math.max(3, Math.round(4 * scale));
      const barX = (W - barW) * 0.5;
      const barY = Math.round(170 * scale);
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.fillRect(barX, barY, barW, barH);
      ctx.fillStyle = accent;
      ctx.fillRect(barX, barY, barW * clamp(t / Math.max(0.1, spec.duration), 0, 1), barH);
    }
    ctx.restore();
  }

  // 4. Live 3D-Projected Callout Pin
  if (spec.showPins && shot && shot.callout) {
    const p = anchors[shot.callout.anchor];
    const localU = clamp((t - shot.start) / Math.max(0.1, shot.duration), 0, 1);
    const pinAlpha = smoothstep(0.08, 0.20, localU) * (1 - smoothstep(0.84, 0.96, localU));
    if (p && p.visible && pinAlpha > 0.02) {
      const ax = clamp(p.x, W * 0.08, W * 0.92);
      const ay = clamp(p.y, H * 0.22, H * 0.74);
      const boxW = Math.round(350 * scale);
      const boxH = Math.round(78 * scale);
      const margin = Math.round(44 * scale);
      const alignRight = shot.callout.side === "right";
      const rx = alignRight ? W - margin - boxW : margin;
      const ry = clamp(ay - boxH * 0.5, H * 0.22, H * 0.72 - boxH);
      const cy = ry + boxH * 0.5;
      const targetX = ax < rx ? rx : ax > rx + boxW ? rx + boxW : clamp(ax, rx + 20 * scale, rx + boxW - 20 * scale);
      const targetY = ax >= rx && ax <= rx + boxW ? (ay < ry ? ry : ry + boxH) : cy;

      ctx.save();
      ctx.globalAlpha = pinAlpha;
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(1.5, 2 * scale);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo((ax + targetX) * 0.5, targetY);
      ctx.lineTo(targetX, targetY);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(ax, ay, 5.5 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(ax, ay, 10 * scale, 0, Math.PI * 2);
      ctx.stroke();

      drawRoundedRect(ctx, rx, ry, boxW, boxH, 10 * scale);
      ctx.fillStyle = "rgba(8, 12, 16, 0.84)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 1.2 * scale;
      ctx.stroke();

      const badgeW = Math.round(36 * scale);
      const badgeH = Math.round(24 * scale);
      drawRoundedRect(ctx, rx + 12 * scale, ry + 12 * scale, badgeW, badgeH, 5 * scale);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.font = `800 ${Math.round(13 * scale)}px "Consolas", monospace`;
      ctx.fillStyle = "#080B0E";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(shot.callout.num, rx + 12 * scale + badgeW * 0.5, ry + 12 * scale + badgeH * 0.5);

      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `800 ${Math.round(17 * scale)}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = "#F5F7FA";
      ctx.fillText(shot.callout.title, rx + 58 * scale, ry + 14 * scale);
      ctx.font = `500 ${Math.round(14 * scale)}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = "#B8C4CC";
      ctx.fillText(shot.callout.detail, rx + 12 * scale, ry + 46 * scale);
      ctx.restore();
    }
  }

  // 5. Subtitle with clear distinction between Narration vs Spoken Character Dialogue
  if (spec.showSubtitles && shot && shot.speech && shot.speech.text && shot.speech.kind !== "none") {
    const sp = shot.speech;
    const subA = smoothstep(sp.start - 0.15, sp.start + 0.12, t) * (1 - smoothstep(sp.end - 0.12, sp.end + 0.16, t));
    if (subA > 0.02) {
      ctx.save();
      ctx.globalAlpha = subA;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const subFont = Math.round(30 * scale);
      ctx.font = `700 ${subFont}px "Segoe UI", system-ui, sans-serif`;
      const lines = wrapLines(ctx, sp.text, W * 0.84);
      const lineH = Math.round(42 * scale);
      let y0 = H - Math.round(132 * scale) - (lines.length - 1) * lineH;

      // Small speaker pill strictly for spoken character dialogue (never on narrator voiceover)
      if (sp.kind === "dialogue" && sp.speakerName) {
        const tagFont = Math.round(15 * scale);
        ctx.font = `800 ${tagFont}px "Segoe UI", system-ui, sans-serif`;
        const lbl = sp.speakerName.toUpperCase();
        const pw = ctx.measureText(lbl).width + 22 * scale;
        const ph = 26 * scale;
        drawRoundedRect(ctx, W * 0.5 - pw * 0.5, y0 - ph - 10 * scale, pw, ph, 6 * scale);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.fillStyle = "#080B0E";
        ctx.textBaseline = "middle";
        ctx.fillText(lbl, W * 0.5, y0 - ph * 0.5 - 10 * scale);
        ctx.textBaseline = "top";
      }

      ctx.font = `700 ${subFont}px "Segoe UI", system-ui, sans-serif`;
      ctx.shadowColor = "rgba(0,0,0,0.92)";
      ctx.shadowBlur = 12 * scale;
      ctx.fillStyle = sp.kind === "narration" ? "#E4EBF0" : "#FFFFFF";
      for (const ln of lines) {
        ctx.fillText(ln, W * 0.5, y0);
        y0 += lineH;
      }
      ctx.restore();
    }
  }

  // 6. Opening fade-in + optional horror smash-cut blackout
  if (t < 0.4) {
    ctx.fillStyle = `rgba(3,5,7,${(1 - t / 0.4).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (spec.finalCutSec < spec.duration && t >= spec.finalCutSec) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------- Main Exported Generic Story3D Stage Factory ----------

export function createStory3DStage(THREE, { glCanvas, hudCanvas, spec, voiceEnv = null }) {
  const hudCtx = hudCanvas.getContext("2d");
  const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(spec.width, spec.height, false);
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(spec.mood === "horror" ? 0x04070a : spec.mood === "studio" ? 0x0c1118 : 0x090d14);
  scene.fog = new THREE.FogExp2(spec.mood === "horror" ? 0x05090d : 0x0c121b, spec.weather === "mist" ? 0.095 : 0.062);

  const camera = new THREE.PerspectiveCamera(48, spec.width / spec.height, 0.08, 45);

  const darkWood = createWoodPlankTextures(THREE, 101, true);
  const warmWood = createWoodPlankTextures(THREE, 202, false);
  const asphalt = createWetAsphaltTextures(THREE);
  const mats = {
    darkWood: new THREE.MeshStandardMaterial({ map: darkWood.map, bumpMap: darkWood.bumpMap, bumpScale: 0.04, roughness: 0.86 }),
    interiorWood: new THREE.MeshStandardMaterial({ map: warmWood.map, bumpMap: warmWood.bumpMap, bumpScale: 0.03, roughness: 0.82 }),
    studioWall: new THREE.MeshStandardMaterial({ color: 0x18202c, roughness: 0.72, metalness: 0.12 }),
    asphalt: new THREE.MeshStandardMaterial({ map: asphalt.map, roughnessMap: asphalt.roughnessMap, roughness: 0.85, metalness: 0.16 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x1c2327, roughness: 0.92 }),
    forestGround: new THREE.MeshStandardMaterial({ color: 0x131d16, roughness: 0.95 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x2a1f18, roughness: 0.94 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0x16291e, roughness: 0.88 }),
    crackedGlass: new THREE.MeshBasicMaterial({ map: createCrackedGlassTexture(THREE), transparent: true, opacity: 0.95, depthWrite: false }),
    fogWindow: new THREE.MeshPhysicalMaterial({ color: 0x9ec4b8, transparent: true, opacity: 0.22, roughness: 0.35 }),
    phoneScreen: new THREE.MeshBasicMaterial({ map: createPhoneScreenTexture(THREE) }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xd8e4ea, metalness: 0.92, roughness: 0.18 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xeaf4f8, metalness: 0.96, roughness: 0.12, emissive: 0x263c44, emissiveIntensity: 0.35 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x161312, roughness: 0.42, metalness: 0.14 }),
    socketShadow: new THREE.MeshStandardMaterial({ color: 0x241a16, roughness: 0.92 }),
    lipRaka: new THREE.MeshStandardMaterial({ color: 0x8f5648, roughness: 0.55 }),
    lipTarno: new THREE.MeshStandardMaterial({ color: 0x6a534c, roughness: 0.68 }),
    mouthDark: new THREE.MeshStandardMaterial({ color: 0x180b0c, roughness: 0.96 }),
    charcoal: new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.86 }),
    tarnoShirt: new THREE.MeshStandardMaterial({ color: 0xcbc3b0, roughness: 0.84 }),
    capeWhite: new THREE.MeshStandardMaterial({
      map: createFabricTexture(THREE, "#ded9cb", 8103, true),
      roughness: 0.82,
      emissive: 0x2e2d28,
      emissiveIntensity: 0.42,
      side: THREE.DoubleSide,
    }),
    eyeWhite: new THREE.MeshStandardMaterial({ color: 0xe6eeec, roughness: 0.18 }),
    irisBrown: new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.16 }),
    eyeDark: new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.08 }),
    eyeSpec: new THREE.MeshBasicMaterial({ color: 0xf6fffd }),
    ghostEye: new THREE.MeshBasicMaterial({ color: 0xdcfcf4 }),
    skinGhost: new THREE.MeshStandardMaterial({ color: 0xbac4be, roughness: 0.66, emissive: 0x1b2d28, emissiveIntensity: 0.32 }),
    shadowPitch: new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.90, emissive: 0x1b0608, emissiveIntensity: 0.42 }),
  };

  // Harmonize environment shading with the primary Character Anchor's 3D style (Low-Poly / Voxel / Clay / Noir)
  const worldRenderStyle = spec.renderStyle || spec.cast?.[0]?.modelStyle || "stylized";
  if (worldRenderStyle === "lowpoly" || worldRenderStyle === "voxel") {
    for (const key of ["asphalt", "concrete", "interiorWood", "darkWood", "studioWall", "foliage", "bark"]) {
      if (mats[key]) {
        mats[key].flatShading = true;
        mats[key].needsUpdate = true;
      }
    }
  } else if (worldRenderStyle === "clay") {
    for (const key of ["asphalt", "concrete", "interiorWood", "darkWood", "studioWall", "foliage", "bark"]) {
      if (mats[key]) {
        mats[key].roughness = 0.96;
        mats[key].metalness = 0.0;
      }
    }
  } else if (worldRenderStyle === "noir") {
    for (const key of ["asphalt", "concrete", "interiorWood", "darkWood", "studioWall", "foliage", "bark"]) {
      if (mats[key] && mats[key].color) {
        mats[key].color.setHex(toNoirHex(`#${mats[key].color.getHexString()}`));
        mats[key].map = null;
        mats[key].needsUpdate = true;
      }
    }
  }

  // Global lights
  const hemi = new THREE.HemisphereLight(0x5a8690, 0x0d1216, 0.62);
  const rimDir = new THREE.DirectionalLight(0x88d4ce, 0.72);
  rimDir.position.set(-2.5, 4.2, 5.5);
  scene.add(hemi, rimDir);

  const streetSpot = new THREE.SpotLight(0xaef2e6, 22.0, 16, Math.PI * 0.46, 0.65, 1.25);
  streetSpot.position.set(-1.38, 4.25, 4.4);
  streetSpot.target.position.set(0.05, 0.5, 2.2);
  streetSpot.castShadow = true;
  streetSpot.shadow.mapSize.set(1024, 1024);
  streetSpot.shadow.bias = -0.0006;
  scene.add(streetSpot, streetSpot.target);

  const interiorLight = new THREE.PointLight(0xa4ffe8, 16.0, 11.0, 1.3);
  interiorLight.position.set(0, 2.48, -1.55);
  interiorLight.castShadow = true;
  interiorLight.shadow.mapSize.set(1024, 1024);
  interiorLight.shadow.bias = -0.0008;
  const redLight = new THREE.PointLight(0xff2222, 0.0, 8.5, 1.35);
  redLight.position.set(-0.35, 2.25, -1.85);
  const mirrorLight = new THREE.PointLight(0xa8fce8, 14.0, 8.5, 1.35);
  mirrorLight.position.set(0, 2.25, -4.1);
  scene.add(interiorLight, redLight, mirrorLight);

  // Environment Group A: Alley + Building Facade + Interior Room + Real 3D Mirror Portal
  const urbanSet = new THREE.Group();
  const road = new THREE.Mesh(new THREE.PlaneGeometry(9.0, 24), mats.asphalt);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, 3.0);
  road.receiveShadow = true;
  const alleyL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.4, 18), mats.concrete);
  alleyL.position.set(-3.05, 2.7, 5.2);
  const alleyR = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.4, 18), mats.concrete);
  alleyR.position.set(3.05, 2.7, 5.2);
  const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 4.5, 10), mats.concrete);
  lampPole.position.set(-2.45, 2.25, 4.4);
  const lampArm = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.06), mats.concrete);
  lampArm.position.set(-1.90, 4.42, 4.4);
  const lampBulb = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.07, 0.16), new THREE.MeshBasicMaterial({ color: 0xcafbf0 }));
  lampBulb.position.set(-1.38, 4.36, 4.4);
  urbanSet.add(road, alleyL, alleyR, lampPole, lampArm, lampBulb);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.06, 3.6), mats.interiorWood);
  floor.position.set(0, 0.01, -1.7);
  floor.receiveShadow = true;
  const ceiling = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.12, 3.6), mats.darkWood);
  ceiling.position.set(0, 2.86, -1.7);
  const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.9, 3.6), mats.interiorWood);
  wallL.position.set(-2.15, 1.45, -1.7);
  wallL.receiveShadow = true;
  const wallR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.9, 3.6), mats.interiorWood);
  wallR.position.set(2.15, 1.45, -1.7);
  wallR.receiveShadow = true;
  const fLeft = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.9, 0.14), mats.darkWood);
  fLeft.position.set(-1.82, 1.45, 0);
  const fMid = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.9, 0.14), mats.darkWood);
  fMid.position.set(-0.325, 1.45, 0);
  const fRight = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.9, 0.14), mats.darkWood);
  fRight.position.set(2.01, 1.45, 0);
  const fHead = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.65, 0.16), mats.darkWood);
  fHead.position.set(0, 2.57, 0);
  const fUnder = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.96, 0.14), mats.darkWood);
  fUnder.position.set(0.8, 0.48, 0);
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.32), mats.fogWindow);
  winPane.position.set(0.8, 1.61, 0.02);
  urbanSet.add(floor, ceiling, wallL, wallR, fLeft, fMid, fRight, fHead, fUnder, winPane);

  const doorPivot = new THREE.Group();
  doorPivot.position.set(-1.44, 0.02, 0.02);
  const doorSlab = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.22, 0.08), mats.darkWood);
  doorSlab.position.set(0.49, 1.11, 0);
  const doorHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.16, 10), mats.chrome);
  doorHandle.position.set(0.86, 1.05, 0.06);
  doorPivot.add(doorSlab, doorHandle);
  urbanSet.add(doorPivot);

  const neonTubeMat = new THREE.MeshBasicMaterial({ color: 0xc8fff0 });
  const neonTube = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 1.65, 10), neonTubeMat);
  neonTube.rotation.z = Math.PI / 2;
  neonTube.position.set(0, 2.66, -1.65);
  urbanSet.add(neonTube);

  const backL = new THREE.Mesh(new THREE.BoxGeometry(1.48, 2.9, 0.14), mats.interiorWood);
  backL.position.set(-1.46, 1.45, -3.32);
  const backR = new THREE.Mesh(new THREE.BoxGeometry(1.48, 2.9, 0.14), mats.interiorWood);
  backR.position.set(1.46, 1.45, -3.32);
  const backBot = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.98, 0.14), mats.interiorWood);
  backBot.position.set(0, 0.49, -3.32);
  const backTop = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.32, 0.14), mats.interiorWood);
  backTop.position.set(0, 2.78, -3.32);
  const crackPane = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 1.62), mats.crackedGlass);
  crackPane.position.set(0, 1.82, -3.25);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.42), mats.darkWood);
  counter.position.set(0, 0.92, -3.05);
  urbanSet.add(backL, backR, backBot, backTop, crackPane, counter);

  // Real 3D Portal Mirror Chamber behind z = -3.32
  const mirrorRoom = new THREE.Group();
  const mBack = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.9, 0.14), mats.darkWood);
  mBack.position.set(0, 1.45, -6.35);
  const mFloor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.06, 3.2), mats.interiorWood);
  mFloor.position.set(0, 0.01, -4.95);
  const mChair = buildChair(THREE, mats);
  mChair.position.set(0, 0.02, -4.65);
  mChair.rotation.y = Math.PI;
  mirrorRoom.add(mBack, mFloor, mChair);

  const mirrorHands = new THREE.Group();
  mirrorHands.position.set(0, 1.36, -4.54);
  for (const sx of [-1, 1]) {
    const mh = buildArticulatedHand(THREE, mats.skinGhost, sx);
    mh.position.set(sx * 0.33, 0.02, 0.15);
    mh.rotation.set(0.35, -sx * 0.45, sx * 0.2);
    mirrorHands.add(mh);
  }
  const mirrorScissors = buildScissors(THREE, mats, 1.42);
  mirrorScissors.root.position.set(0.18, 0.02, 0.24);
  mirrorScissors.root.rotation.set(0.08, -0.92, 0.15);
  mirrorHands.add(mirrorScissors.root);
  mirrorRoom.add(mirrorHands);
  urbanSet.add(mirrorRoom);

  const chair = buildChair(THREE, mats);
  chair.position.set(0, 0.02, -1.65);
  urbanSet.add(chair);

  // Dynamic wooden sign overlay (updates texture dynamically for any shot.signText!)
  const signGroup = new THREE.Group();
  const diag1 = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.18, 0.06), mats.darkWood);
  diag1.position.set(0.05, 1.55, 0.11);
  diag1.rotation.z = -0.34;
  const signMat = new THREE.MeshStandardMaterial({ roughness: 0.84 });
  const signPlank = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.52, 0.07), signMat);
  signPlank.position.set(0.05, 1.50, 0.20);
  signPlank.rotation.z = 0.04;
  const signAnchor = new THREE.Object3D();
  signAnchor.position.set(0.05, 2.02, 0.24);
  signGroup.add(diag1, signPlank, signAnchor);
  signGroup.visible = false;
  urbanSet.add(signGroup);

  const flyingCape = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.78, 8, 8), mats.capeWhite);
  flyingCape.visible = false;
  urbanSet.add(flyingCape);
  scene.add(urbanSet);

  // Environment Group B: Misty Forest Clearing
  const forestSet = new THREE.Group();
  const fGround = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), mats.forestGround);
  fGround.rotation.x = -Math.PI / 2;
  fGround.receiveShadow = true;
  forestSet.add(fGround);
  const fRng = seededRng(4040);
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2 + fRng() * 0.25;
    const rad = 2.8 + fRng() * 5.2;
    const tx = Math.cos(ang) * rad;
    const tz = Math.sin(ang) * rad;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.20, 4.2, 8), mats.bark);
    trunk.position.set(tx, 2.1, tz);
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.1 + fRng() * 0.5, 2.8, 10), mats.foliage);
    canopy.position.set(tx, 4.4, tz);
    forestSet.add(trunk, canopy);
  }
  forestSet.visible = false;
  scene.add(forestSet);

  // Build Cast + Mirror Twin of Lead Character
  const castMap = new Map();
  const castList = (spec.cast || []).map((c, i) => {
    const built = buildGenericCharacter(THREE, mats, c, i);
    built.root.visible = false;
    scene.add(built.root);
    castMap.set(c.id, built);
    return built;
  });

  const leadCfg = (spec.cast && spec.cast[0]) || { id: "char_lead", name: "Tokoh Utama", role: "protagonist", scale: 1.0 };
  const mirrorLead = buildGenericCharacter(THREE, mats, leadCfg, 99);
  mirrorLead.root.position.set(0, -0.18, -4.52);
  mirrorLead.root.visible = false;
  mirrorRoom.add(mirrorLead.root);

  // 3D Weather Particles (InstancedMesh: rain / snow / embers)
  let weatherMesh = null;
  const weatherData = [];
  const wKind = spec.weather || "none";
  if (wKind === "rain" || wKind === "snow" || wKind === "embers") {
    const count = wKind === "rain" ? 580 : 280;
    const geo =
      wKind === "rain"
        ? new THREE.CylinderGeometry(0.0022, 0.0022, 0.34, 4)
        : new THREE.SphereGeometry(wKind === "snow" ? 0.015 : 0.018, 6, 6);
    const mat = new THREE.MeshBasicMaterial({
      color: wKind === "rain" ? 0xbce6e0 : wKind === "snow" ? 0xeef6ff : 0xffbe6b,
      transparent: true,
      opacity: wKind === "rain" ? 0.25 : 0.55,
    });
    weatherMesh = new THREE.InstancedMesh(geo, mat, count);
    const wrng = seededRng(918273);
    for (let i = 0; i < count; i++) {
      weatherData.push({
        x: (wrng() - 0.5) * 7.2,
        y0: wrng() * 5.6,
        z: -2.2 + wrng() * 10.5,
        speed: wKind === "rain" ? 6.4 + wrng() * 3.4 : wKind === "snow" ? 0.7 + wrng() * 0.6 : -(0.5 + wrng() * 0.6),
        phase: wrng() * Math.PI * 2,
      });
    }
    scene.add(weatherMesh);
  }

  const _tmpMat = new THREE.Matrix4();
  const _tmpPos = new THREE.Vector3();
  const _tmpQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, wKind === "rain" ? -0.09 : 0));
  const _tmpScale = new THREE.Vector3(1, 1, 1);

  function updateWeather(t) {
    if (!weatherMesh) return;
    for (let i = 0; i < weatherData.length; i++) {
      const r = weatherData[i];
      const y = ((r.y0 - t * r.speed) % 5.6 + 5.6) % 5.6;
      const sway = wKind === "rain" ? -(5.6 - y) * 0.08 : Math.sin(t * 1.4 + r.phase) * 0.16;
      _tmpPos.set(r.x + sway, y, r.z);
      _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
      weatherMesh.setMatrixAt(i, _tmpMat);
    }
    weatherMesh.instanceMatrix.needsUpdate = true;
  }

  const signTexCache = new Map();
  let activeSignLabel = null;
  function ensureSignTexture(label) {
    if (!label || label === activeSignLabel) return;
    let tex = signTexCache.get(label);
    if (!tex) {
      tex = createDynamicSignTexture(THREE, label);
      signTexCache.set(label, tex);
    }
    signMat.map = tex;
    signMat.needsUpdate = true;
    activeSignLabel = label;
  }

  // Collect all snip timestamps across all shots for crisp synchronized blade animation
  const allSnips = [];
  for (const sh of spec.shots || []) {
    for (const fx of sh.sfx || []) {
      if (fx.kind === "snip") allSnips.push(fx.at);
    }
  }

  function projectAnchor(obj) {
    if (!obj) return { visible: false, x: 0, y: 0 };
    const p = new THREE.Vector3();
    obj.getWorldPosition(p);
    p.project(camera);
    return {
      visible: p.z < 1.0 && p.z > -1.0,
      x: (p.x * 0.5 + 0.5) * spec.width,
      y: (-p.y * 0.5 + 0.5) * spec.height,
    };
  }

  function setTime(tRaw) {
    const t = clamp(tRaw, 0, spec.duration);
    const shot = findShotAt(spec.shots, t);
    if (!shot) return false;
    const u = clamp((t - shot.start) / Math.max(0.001, shot.duration), 0, 1);
    const lamp = lightingStateAt(t, shot.lighting);
    const snipAng = scissorOpenAngleAt(t, allSnips);

    // 1. Environment & Lighting Switch
    const isForest = shot.environment === "forest_mist";
    const isStudio = shot.environment === "modern_studio";
    urbanSet.visible = !isForest;
    forestSet.visible = isForest;
    if (!isForest) {
      wallL.material = isStudio ? mats.studioWall : mats.interiorWood;
      wallR.material = isStudio ? mats.studioWall : mats.interiorWood;
      floor.material = isStudio ? mats.studioWall : mats.interiorWood;
    }

    interiorLight.intensity = lamp.intensity * 16.0;
    interiorLight.color.setHex(lamp.warmMix > 0.4 ? 0xffdfb0 : 0xa4ffe8);
    redLight.intensity = lamp.redMix * 16.5;
    mirrorLight.intensity = shot.hasMirror ? lamp.intensity * 14.0 : 0;
    neonTubeMat.color.setHex(!lamp.alive ? 0x161b1c : lamp.redMix > 0.4 ? 0xff7066 : lamp.warmMix > 0.4 ? 0xffe8c2 : 0xc8fff0);
    streetSpot.intensity = shot.lighting === "daylight" ? 32.0 : 22.0;
    hemi.intensity = shot.lighting === "daylight" ? 1.35 : 0.62;

    if (shot.signText) {
      ensureSignTexture(shot.signText);
      signGroup.visible = true;
    } else {
      signGroup.visible = false;
    }
    winPane.visible = !signGroup.visible;

    updateWeather(t);

    // 2. Reset all cast members
    for (const ch of castList) {
      ch.root.visible = false;
      resetPose(ch);
    }
    mirrorLead.root.visible = false;
    mirrorHands.visible = false;
    flyingCape.visible = false;
    chair.position.set(0, 0.02, -1.65);
    chair.rotation.set(0, 0, 0);
    doorPivot.rotation.y = 0;

    const lead = castMap.get(shot.leadId) || castList[0];
    const other = shot.otherId ? castMap.get(shot.otherId) || null : null;

    // 3. STRICT Narration vs Character Dialogue Lip-Sync Sampling!
    const getDialogueVoice = (ch) => {
      if (!ch || !shot.speech) return 0;
      if (shot.speech.kind !== "dialogue" || !shot.speech.lipSync) return 0;
      if (shot.speech.speakerId !== ch.id) return 0;
      return sampleVoiceAmp(voiceEnv, ch.id, t);
    };

    const panic = shot.emotion === "fear" || shot.emotion === "shock" ? 0.92 : shot.emotion === "suspense" ? 0.48 : 0.16;
    const leadVoice = getDialogueVoice(lead);
    const otherVoice = getDialogueVoice(other);

    if (lead) {
      lead.root.visible = true;
      const b = breathAt(t, panic);
      const bs = lead.baseTorsoScale || { x: 1, y: 1, z: 1 };
      lead.torso.scale.set(bs.x * (1 + (b.chestScale - 1) * 0.65), bs.y, bs.z * b.chestScale);
      lead.leftArm.shoulder.position.y = 0.472 + b.shoulderLift;
      lead.rightArm.shoulder.position.y = 0.472 + b.shoulderLift;
      applyFaceRig(lead, emotionExpressionAt(t, shot.emotion, false, leadVoice, 0), false);
    }
    if (other && other !== lead) {
      other.root.visible = true;
      const b2 = breathAt(t * 0.78, 0.1);
      const bs2 = other.baseTorsoScale || { x: 1, y: 1, z: 1 };
      other.torso.scale.set(bs2.x * (1 + (b2.chestScale - 1) * 0.6), bs2.y, bs2.z * b2.chestScale);
      applyFaceRig(other, emotionExpressionAt(t, shot.emotion, other.isAntag, otherVoice, 1.3), false);
    }

    // 4. Per-Action 3D Choreography
    const act = shot.action;
    if (act === "walk_in" && lead) {
      const walk = walkPoseAt(t, shot.start, shot.end, 5.4);
      lead.root.position.set(0.35, walk.bob, lerp(4.6, 2.2, easeOutCubic(u)));
      lead.root.rotation.y = Math.PI + 0.12;
      lead.hips.rotation.z = walk.hipRoll;
      lead.torso.rotation.y = walk.torsoYaw;
      lead.torso.rotation.x = 0.06 * walk.weight;
      lead.leftLeg.hipJoint.rotation.x = walk.leftLeg;
      lead.rightLeg.hipJoint.rotation.x = walk.rightLeg;
      lead.leftLeg.knee.rotation.x = walk.leftKnee;
      lead.rightLeg.knee.rotation.x = walk.rightKnee;
      lead.leftArm.shoulder.rotation.x = walk.leftArm;
      lead.rightArm.shoulder.rotation.x = walk.rightArm;
      lead.leftArm.elbow.rotation.x = -0.24;
      lead.rightArm.elbow.rotation.x = -0.24;
      lead.head.rotation.y = Math.sin(t * 1.4) * 0.22;
      lead.head.rotation.x = -0.10 + leadVoice * 0.04;
      if (shot.prop !== "none") lead.props.setProp(shot.prop);
    } else if (act === "gesture_invite") {
      doorPivot.rotation.y = smoothstep(0.0, 0.35, u) * 1.65;
      const host = other || lead;
      if (host) {
        host.root.visible = true;
        host.root.position.set(-0.92, 0.02, -0.92);
        host.root.rotation.y = 0.12;
        host.rightArm.shoulder.rotation.set(-0.98 + Math.sin(t * 2.2) * 0.04, 0.12, 0.18);
        host.rightArm.elbow.rotation.x = -0.68;
        const inv = smoothstep(0.15, 0.55, u);
        host.leftArm.shoulder.rotation.set(-0.46 * inv, 0.14 * inv, -0.48 * inv);
        host.leftArm.elbow.rotation.x = -0.42 * inv;
        host.head.rotation.y = lerp(-0.14, 0.08, inv);
        host.head.rotation.x = 0.04 + (host === other ? otherVoice : leadVoice) * 0.05;
        if (shot.prop !== "none") {
          host.props.setProp(shot.prop);
          host.props.scissors.setOpen(snipAng);
        }
      }
      if (other && lead && other !== lead) {
        lead.root.position.set(-0.45, 0.02, 2.35);
        lead.root.rotation.y = Math.PI;
      }
    } else if (act === "sit_chair" && lead) {
      lead.root.position.set(0.0, -0.18, -1.72);
      lead.root.rotation.y = Math.PI;
      lead.cape.visible = shot.hasCape;
      lead.leftLeg.hipJoint.rotation.x = -1.45;
      lead.rightLeg.hipJoint.rotation.x = -1.45;
      lead.leftLeg.knee.rotation.x = 1.45;
      lead.rightLeg.knee.rotation.x = 1.45;
      lead.head.rotation.x = 0.18 + leadVoice * 0.03;
      lead.head.rotation.y = -0.22 * Math.sin(u * Math.PI);
      if (other && other !== lead) {
        other.root.position.set(0.32, 0.02, -1.08);
        other.root.rotation.y = Math.PI + 0.34;
        other.torso.rotation.x = 0.14;
        other.rightArm.shoulder.rotation.set(-1.18 + Math.sin(t * 2.4) * 0.05, 0.18, 0.12);
        other.rightArm.elbow.rotation.x = -0.56 + Math.sin(t * 4.5) * 0.12;
        other.leftArm.shoulder.rotation.set(-0.74, -0.18, -0.15);
        if (shot.prop !== "none") {
          other.props.setProp(shot.prop);
          other.props.scissors.setOpen(snipAng);
        }
      }
    } else if (act === "mirror_reveal" && lead) {
      lead.root.position.set(0.0, -0.18, -1.72);
      lead.root.rotation.y = Math.PI;
      lead.cape.visible = shot.hasCape;
      lead.leftLeg.hipJoint.rotation.x = -1.45;
      lead.rightLeg.hipJoint.rotation.x = -1.45;
      lead.leftLeg.knee.rotation.x = 1.45;
      lead.rightLeg.knee.rotation.x = 1.45;
      if (other && other !== lead) other.root.visible = false;

      mirrorLead.root.visible = true;
      resetPose(mirrorLead);
      mirrorLead.root.position.set(0.0, -0.18, -4.52);
      mirrorLead.cape.visible = shot.hasCape;
      mirrorLead.leftLeg.hipJoint.rotation.x = -1.45;
      mirrorLead.rightLeg.hipJoint.rotation.x = -1.45;
      mirrorLead.leftLeg.knee.rotation.x = 1.45;
      mirrorLead.rightLeg.knee.rotation.x = 1.45;
      mirrorLead.head.rotation.y = Math.sin(t * 14.0) * 0.022;
      applyFaceRig(mirrorLead, emotionExpressionAt(t, shot.emotion, false, leadVoice, 0), true);

      mirrorHands.visible = spec.mood === "horror";
      mirrorHands.position.y = 1.36 + Math.sin(t * 2.2) * 0.032;
      mirrorHands.position.x = Math.sin(t * 1.4) * 0.035;
      mirrorScissors.setOpen(snipAng);
    } else if (act === "run_escape" && lead) {
      if (other && other !== lead) other.root.visible = false;
      const walk = walkPoseAt(t, shot.start, shot.end, 10.2);
      doorPivot.rotation.y = -smoothstep(0.18, 0.52, u) * 1.62;
      lead.root.position.set(lerp(-0.10, -0.96, easeOutCubic(u)), 0.02 + walk.bob * 1.4, lerp(-1.55, 1.55, u));
      lead.root.rotation.y = lerp(Math.PI, -0.28, smoothstep(0.0, 0.25, u));
      lead.hips.rotation.z = walk.hipRoll * 1.3;
      lead.torso.rotation.y = walk.torsoYaw * 1.35;
      lead.torso.rotation.x = 0.25;
      lead.leftLeg.hipJoint.rotation.x = walk.leftLeg * 1.35;
      lead.rightLeg.hipJoint.rotation.x = walk.rightLeg * 1.35;
      lead.leftLeg.knee.rotation.x = walk.leftKnee * 1.35;
      lead.rightLeg.knee.rotation.x = walk.rightKnee * 1.35;
      lead.leftArm.shoulder.rotation.x = walk.leftArm * 1.4 - 0.35;
      lead.rightArm.shoulder.rotation.x = walk.rightArm * 1.4 - 0.35;
      lead.leftArm.elbow.rotation.x = -0.9;
      lead.rightArm.elbow.rotation.x = -0.9;
      lead.head.rotation.y = Math.sin(u * Math.PI) * 0.32;

      flyingCape.visible = shot.hasCape;
      flyingCape.position.set(lerp(-0.12, -0.82, u), lerp(0.92, 0.16, u) + Math.sin(u * Math.PI) * 0.24, lerp(-1.55, -1.95, u));
      flyingCape.rotation.set(u * 1.5, u * 1.1, u * 1.8);
      const tipU = easeOutCubic(clamp(u * 1.6, 0, 1));
      chair.rotation.set(-tipU * 0.25, tipU * 0.35, -tipU * 1.18);
      chair.position.set(tipU * 0.18, 0.02 + tipU * 0.18, -1.82);
    } else if (act === "stalk_behind" || act === "inspect_phone") {
      if (shot.isIndoor && act === "stalk_behind") {
        // Indoor horror whisper behind seated lead (mirrors cukur-tengah-malem-3d Act 3a!)
        if (lead) {
          lead.root.position.set(-0.15, -0.18, -1.72);
          lead.root.rotation.y = Math.PI;
          lead.cape.visible = shot.hasCape;
          lead.leftLeg.hipJoint.rotation.x = -1.45;
          lead.rightLeg.hipJoint.rotation.x = -1.45;
          lead.leftLeg.knee.rotation.x = 1.45;
          lead.rightLeg.knee.rotation.x = 1.45;
          lead.head.rotation.y = Math.sin(t * 24.0) * 0.025 + u * 0.05;
          lead.head.rotation.z = Math.cos(t * 18.0) * 0.02;
        }
        if (other && other !== lead) {
          const leanU = smoothstep(0.05, 0.82, u);
          other.root.position.set(lerp(0.36, 0.20, leanU), 0.02 + Math.sin(t * 2.4) * 0.015, lerp(-1.42, -1.58, leanU));
          other.root.rotation.y = Math.PI - 0.14;
          other.root.rotation.z = lerp(0.0, -0.14, leanU);
          other.rightArm.shoulder.rotation.set(-1.15, 0.22, 0.12);
          other.rightArm.elbow.rotation.x = -0.62;
          if (shot.prop !== "none") {
            other.props.setProp(shot.prop);
            other.props.scissors.setOpen(snipAng);
          }
        }
      } else {
        // Outdoor stalk behind shoulder / phone reveal (mirrors cukur-tengah-malem-3d Act 4b!)
        if (lead) {
          lead.root.position.set(0.02, 0.02, 3.25);
          lead.root.rotation.y = Math.PI;
          const lift = smoothstep(0.08, 0.42, u);
          if (act === "inspect_phone" || shot.prop === "phone") {
            lead.rightArm.shoulder.rotation.set(-1.12 * lift, 0.34 * lift, -0.14 * lift);
            lead.rightArm.elbow.rotation.x = -1.12 * lift;
            lead.props.setProp("phone");
          }
          lead.leftArm.shoulder.rotation.set(-0.55 * lift, -0.18 * lift, 0.45 * lift);
          lead.leftArm.elbow.rotation.x = -1.55 * lift;
          lead.head.rotation.x = lerp(0.08, -0.06, u) + leadVoice * 0.03;
          lead.head.rotation.z = shot.emotion === "fear" ? Math.sin(t * 20.0) * 0.025 : 0;
        }
        if (other && other !== lead) {
          const stalkU = smoothstep(0.05, 0.85, u);
          const sw = walkPoseAt(t, shot.start, shot.end, 3.8);
          other.root.position.set(lerp(0.84, 0.52, stalkU), 0.02 + sw.bob * 0.4, lerp(4.85, 3.84, stalkU));
          other.root.rotation.y = Math.PI - 0.16;
          other.leftLeg.hipJoint.rotation.x = sw.leftLeg * 0.45;
          other.rightLeg.hipJoint.rotation.x = sw.rightLeg * 0.45;
          other.rightArm.shoulder.rotation.set(lerp(-0.4, -1.24, stalkU), 0.18, 0.10);
          other.rightArm.elbow.rotation.x = lerp(-0.3, -0.58, stalkU);
          other.head.rotation.z = lerp(0.0, 0.09, stalkU);
          if (shot.prop !== "none" && shot.prop !== "phone") {
            other.props.setProp(shot.prop);
            other.props.scissors.setOpen(snipAng);
          }
        }
      }
    } else {
      // stand_talk / confront positioned safely AWAY from the z=0 facade wall (indoors at z=-1.35, outdoors at z=2.65)!
      const stageZ = isForest ? 0.0 : shot.isIndoor ? -1.35 : 2.65;
      const facing = shot.isIndoor && !isForest ? Math.PI : 0;
      if (lead) {
        lead.root.position.set(other && other !== lead ? -0.44 : 0.0, 0.02, stageZ);
        lead.root.rotation.y = facing + (other && other !== lead ? 0.48 : 0.06);
        lead.rightArm.shoulder.rotation.set(-0.32 - leadVoice * 0.25, 0.1, 0.08);
        lead.rightArm.elbow.rotation.x = -0.62 - leadVoice * 0.22;
        lead.head.rotation.y = Math.sin(t * 1.2) * 0.12;
        lead.head.rotation.x = leadVoice * 0.05;
        if (shot.prop !== "none") {
          lead.props.setProp(shot.prop);
          lead.props.scissors.setOpen(snipAng);
        }
      }
      if (other && other !== lead) {
        other.root.position.set(0.48, 0.02, stageZ - (shot.isIndoor ? -0.15 : 0.15));
        other.root.rotation.y = facing - 0.52;
        other.rightArm.shoulder.rotation.set(-0.36 - otherVoice * 0.25, -0.1, -0.08);
        other.rightArm.elbow.rotation.x = -0.58;
        other.head.rotation.x = otherVoice * 0.05;
      }
    }

    // 5. Camera spline + subtle handheld breathing
    const cu = easeInOutCubic(u);
    const cam = shot.camera;
    const breathAmp = act === "run_escape" ? 0.030 : spec.mood === "horror" ? 0.014 : 0.009;
    camera.fov = lerp(cam.startFov, cam.endFov, cu);
    camera.updateProjectionMatrix();
    camera.position.set(
      lerp(cam.startPos[0], cam.endPos[0], cu) + Math.sin(t * 1.7) * breathAmp,
      lerp(cam.startPos[1], cam.endPos[1], cu) + Math.cos(t * 1.3) * breathAmp * 0.8,
      lerp(cam.startPos[2], cam.endPos[2], cu),
    );
    camera.lookAt(
      lerp(cam.startLook[0], cam.endLook[0], cu),
      lerp(cam.startLook[1], cam.endLook[1], cu),
      lerp(cam.startLook[2], cam.endLook[2], cu),
    );

    // 6. Render WebGL frame + live 3D-projected HUD
    renderer.render(scene, camera);

    const propAnchorObj =
      act === "mirror_reveal"
        ? mirrorScissors.root
        : other && other.root.visible && shot.prop !== "none"
          ? other.props.holder
          : lead
            ? lead.props.holder
            : null;
    const anchors = {
      lead: projectAnchor(lead ? lead.head : null),
      other: projectAnchor(other && other.root.visible ? other.head : lead ? lead.head : null),
      prop: projectAnchor(propAnchorObj),
      sign: projectAnchor(signGroup.visible ? signAnchor : neonTube),
      env: projectAnchor(neonTube),
    };
    drawStoryHud(hudCtx, spec, shot, t, anchors, lamp);
    return true;
  }

  function dispose() {
    renderer.dispose();
    for (const tex of signTexCache.values()) tex.dispose();
    signTexCache.clear();
  }

  return { setTime, dispose };
}

// Live 3D Turntable Studio Preview for the Character Anchor Builder modal (100% WYSIWYG with Story3D!)
export function createCharacterPreviewStage(THREE, { canvas, charCfg, emotion = "neutral", prop = "none", talking = false }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c1016);

  const camera = new THREE.PerspectiveCamera(36, canvas.width / Math.max(1, canvas.height), 0.1, 20);
  camera.position.set(0, 1.38, 2.55);
  camera.lookAt(0, 1.24, 0);

  const hemi = new THREE.HemisphereLight(0xaad8e6, 0x161a20, 0.9);
  const key = new THREE.DirectionalLight(0xfff1de, 1.6);
  key.position.set(2.2, 3.2, 2.8);
  key.castShadow = true;
  const rim = new THREE.DirectionalLight(0x76d6cc, 0.9);
  rim.position.set(-2.4, 2.4, -2.0);
  scene.add(hemi, key, rim);

  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.68, 0.08, 32),
    new THREE.MeshStandardMaterial({ color: 0x171d26, roughness: 0.55, metalness: 0.25 }),
  );
  pedestal.position.y = -0.04;
  pedestal.receiveShadow = true;
  scene.add(pedestal);

  const mats = {
    phoneScreen: new THREE.MeshBasicMaterial({ map: createPhoneScreenTexture(THREE) }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xd8e4ea, metalness: 0.92, roughness: 0.18 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xeaf4f8, metalness: 0.96, roughness: 0.12, emissive: 0x263c44, emissiveIntensity: 0.35 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x161312, roughness: 0.42, metalness: 0.14 }),
    socketShadow: new THREE.MeshStandardMaterial({ color: 0x241a16, roughness: 0.92 }),
    lipRaka: new THREE.MeshStandardMaterial({ color: 0x8f5648, roughness: 0.55 }),
    lipTarno: new THREE.MeshStandardMaterial({ color: 0x6a534c, roughness: 0.68 }),
    mouthDark: new THREE.MeshStandardMaterial({ color: 0x180b0c, roughness: 0.96 }),
    charcoal: new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.86 }),
    tarnoShirt: new THREE.MeshStandardMaterial({ color: 0xcbc3b0, roughness: 0.84 }),
    capeWhite: new THREE.MeshStandardMaterial({ color: 0xded9cb, roughness: 0.82, side: THREE.DoubleSide }),
    eyeWhite: new THREE.MeshStandardMaterial({ color: 0xe6eeec, roughness: 0.18 }),
    irisBrown: new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.16 }),
    eyeDark: new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.08 }),
    eyeSpec: new THREE.MeshBasicMaterial({ color: 0xf6fffd }),
    ghostEye: new THREE.MeshBasicMaterial({ color: 0xdcfcf4 }),
    shadowPitch: new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.90, emissive: 0x1b0608, emissiveIntensity: 0.42 }),
  };

  let curChar = null;
  let curEmotion = emotion;
  let curProp = prop;
  let curTalking = talking;
  let yaw = 0.18;

  function rebuild(nextCfg, nextProp = curProp) {
    if (curChar) {
      scene.remove(curChar.root);
    }
    curChar = buildGenericCharacter(THREE, mats, nextCfg, 0);
    curProp = nextProp;
    scene.add(curChar.root);
  }

  rebuild(charCfg, prop);

  function renderFrame(t, opts = {}) {
    if (opts.emotion !== undefined) curEmotion = opts.emotion;
    if (opts.prop !== undefined) curProp = opts.prop;
    if (opts.talking !== undefined) curTalking = opts.talking;
    if (opts.yaw !== undefined) yaw = opts.yaw;
    if (!curChar) return;

    resetPose(curChar);
    curChar.root.rotation.y = yaw;
    const b = breathAt(t, curEmotion === "fear" || curEmotion === "shock" ? 0.8 : 0.15);
    const bs = curChar.baseTorsoScale || { x: 1, y: 1, z: 1 };
    curChar.torso.scale.set(bs.x * (1 + (b.chestScale - 1) * 0.65), bs.y, bs.z * b.chestScale);
    curChar.leftArm.shoulder.position.y = 0.472 + b.shoulderLift;
    curChar.rightArm.shoulder.position.y = 0.472 + b.shoulderLift;
    curChar.leftArm.shoulder.rotation.set(-0.08, 0, 0.08);
    curChar.leftArm.elbow.rotation.x = -0.18;
    if (curProp && curProp !== "none") {
      curChar.rightArm.shoulder.rotation.set(-0.78, 0.14, -0.08);
      curChar.rightArm.elbow.rotation.x = -0.74;
      curChar.props.setProp(curProp);
      curChar.props.scissors.setOpen(0.28 + 0.22 * Math.abs(Math.sin(t * 2.5)));
    } else {
      curChar.rightArm.shoulder.rotation.set(-0.08, 0, -0.08);
      curChar.rightArm.elbow.rotation.x = -0.18;
    }

    const voiceAmp = curTalking ? 0.2 + 0.72 * Math.abs(Math.sin(t * 7.5)) * (0.5 + 0.5 * Math.cos(t * 3.1)) : 0;
    applyFaceRig(curChar, emotionExpressionAt(t, curEmotion, curChar.isAntag, voiceAmp, 0), false);
    renderer.render(scene, camera);
  }

  function capturePortraitDataUrl() {
    const prevYaw = yaw;
    const focusY = curChar?.cfg?.bodyBuild === "chibi" ? 1.18 : 1.42;
    yaw = 0.14;
    camera.position.set(0, focusY + 0.06, 1.52);
    camera.lookAt(0, focusY, 0);
    renderFrame(0.6);
    const url = canvas.toDataURL("image/jpeg", 0.9);
    camera.position.set(0, 1.38, 2.55);
    camera.lookAt(0, 1.24, 0);
    yaw = prevYaw;
    renderFrame(0.6);
    return url;
  }

  function dispose() {
    renderer.dispose();
  }

  return { rebuild, renderFrame, capturePortraitDataUrl, dispose };
}
