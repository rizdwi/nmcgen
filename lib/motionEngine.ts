// Deterministic image-to-video motion, transition, Canvas2D rendering, and local CDP export pack for nmcGen.
import type { AspectRatio, NmcProject, StoryFrame, StorySegment } from "./types.ts";
import type { AnimaticAtmosphere, AnimaticScorePreset } from "./animaticAudio.ts";
import {
  ensureStoryboard,
  getSelectedFrameImage,
  getStoryboardSegments,
  reindexStoryboardFrames,
} from "./storyboard.ts";
import { parseDataUrlBase64 } from "./omniAnimation.ts";
import { buildZip, type ZipEntryInput } from "./zip.ts";

export type MotionPreset =
  | "auto"
  | "zoom-in"
  | "zoom-out"
  | "pan-left"
  | "pan-right"
  | "pan-up"
  | "pan-down"
  | "tilt-drift"
  | "static";

export type ResolvedMotion = Exclude<MotionPreset, "auto">;

export type TransitionPreset =
  | "auto"
  | "dip-black"
  | "whip-pan"
  | "match-dissolve"
  | "crossfade"
  | "zoom-cut"
  | "cut"
  | "slide-left"
  | "slide-up"
  | "wipe-right";

export type ResolvedTransition = Exclude<TransitionPreset, "auto">;
export type MotionFitMode = "auto" | "cover" | "contain-blur";
export type ResolvedFitMode = Exclude<MotionFitMode, "auto">;
export type MotionAudioMode = "synth" | "bgm" | "none";
export type CinemaLook = "showcase" | "horror" | "cinema" | "clean";

export interface MotionCalloutPin {
  x: number;
  y: number;
  num: string;
  title: string;
  detail: string;
  side?: "left" | "right";
}

export const CINEMA_LOOK_OPTIONS: Array<{ value: CinemaLook; label: string }> = [
  { value: "showcase", label: "Showcase Motion (Gaya demo_generated)" },
  { value: "cinema", label: "Film Sinematik 2.5D (Handheld + Parallax)" },
  { value: "horror", label: "Horor / Thriller 2.5D (Flicker + Grain)" },
  { value: "clean", label: "Bersih (Natural Tanpa Overlay)" },
];

export function detectCinemaLook(text: string): CinemaLook {
  const lower = (text || "").toLowerCase();
  if (/\b(horor|horror|hantu|setan|kubur|pocong|kuntilanak|cukur|tengah\s+malam|tengah\s+malem|mistis|seram|teror|arwah|gaib|berdarah)\b/.test(lower)) {
    return "horror";
  }
  return "cinema";
}

export interface MotionRenderOptions {
  segmentId?: string | null;
  secPerPanel: number;
  transitionSec: number;
  motionPreset: MotionPreset;
  motionAmount: number;
  transitionPreset: TransitionPreset;
  fitMode: MotionFitMode;
  showBadge: boolean;
  showSubtitles: boolean;
  showProgress: boolean;
  showHeader?: boolean;
  showPins?: boolean;
  showTitleCard?: boolean;
  headerEyebrow?: string;
  headerTitle?: string;
  cinemaLook?: CinemaLook;
  depthParallax?: boolean;
  atmosphere?: AnimaticAtmosphere;
  scorePreset?: AnimaticScorePreset;
  fps?: number;
  audioMode?: MotionAudioMode;
  audioVolume?: number;
}

export interface MotionSlide {
  index: number;
  frameId: string;
  segmentId: string;
  segmentIndex: number;
  panelNumber: number;
  imageUrl: string;
  fileName: string;
  title: string;
  tag: string;
  caption: string;
  subCaption: string;
  pins: MotionCalloutPin[];
  duration: number;
  start: number;
  end: number;
  fit: ResolvedFitMode;
  motion: ResolvedMotion;
  motionAmount: number;
  transition: ResolvedTransition;
  transitionSec: number;
}

export interface MotionTimeline {
  width: number;
  height: number;
  fps: number;
  aspectRatio: AspectRatio;
  slides: MotionSlide[];
  totalDuration: number;
}

export interface MotionSample {
  inTransition: boolean;
  transType: ResolvedTransition | "none";
  transT: number;
  from: { slide: MotionSlide; progress: number } | null;
  to: { slide: MotionSlide; progress: number };
  primary: MotionSlide;
  primaryProgress: number;
}

export interface MotionTransform {
  scale: number;
  tx: number;
  ty: number;
  rotRad: number;
}

export interface FitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MOTION_PRESET_OPTIONS: Array<{ value: MotionPreset; label: string }> = [
  { value: "auto", label: "Otomatis (Ikuti Shot)" },
  { value: "zoom-in", label: "Zoom In (Push-In)" },
  { value: "zoom-out", label: "Zoom Out (Pull-Out)" },
  { value: "pan-right", label: "Pan Kanan" },
  { value: "pan-left", label: "Pan Kiri" },
  { value: "pan-up", label: "Pan Naik" },
  { value: "pan-down", label: "Pan Turun" },
  { value: "tilt-drift", label: "Tilt Drift Sinematik" },
  { value: "static", label: "Statis" },
];

export const TRANSITION_PRESET_OPTIONS: Array<{ value: TransitionPreset; label: string }> = [
  { value: "auto", label: "Otomatis (Ikuti Gaya Video)" },
  { value: "slide-left", label: "Slide Kiri (Showcase)" },
  { value: "wipe-right", label: "Wipe Garis Aksen (Showcase)" },
  { value: "zoom-cut", label: "Zoom Cut (Showcase)" },
  { value: "slide-up", label: "Slide Naik (Showcase)" },
  { value: "crossfade", label: "Crossfade Halus" },
  { value: "dip-black", label: "Dip ke Hitam (Film)" },
  { value: "whip-pan", label: "Whip-Pan Blur (Film)" },
  { value: "match-dissolve", label: "Match Dissolve (Film)" },
  { value: "cut", label: "Potong Langsung (Hard Cut)" },
];

export function clamp(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeInOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function fullHdDimsForAspect(aspect: AspectRatio): { width: number; height: number } {
  return aspect === "9:16" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

export function pickAutoMotion(frame: StoryFrame, index: number): ResolvedMotion {
  if (frame.shotSize === "WS") {
    return index % 2 === 0 ? "pan-right" : "zoom-in";
  }
  if (frame.shotSize === "CU" || frame.shotSize === "ECU") {
    return index % 2 === 0 ? "zoom-out" : "tilt-drift";
  }
  const cycle: ResolvedMotion[] = ["zoom-in", "pan-left", "zoom-out", "pan-right", "tilt-drift"];
  return cycle[index % cycle.length];
}

export function pickAutoTransition(
  prevFrame: StoryFrame | null,
  curFrame: StoryFrame,
  index: number,
  cinemaLook: CinemaLook = "showcase",
): ResolvedTransition {
  if (!prevFrame || index === 0) return "cut";
  if (cinemaLook === "showcase") {
    // Exact img2vid-engine demo_generated.mp4 dynamic transition cycle
    const showcaseCycle: ResolvedTransition[] = ["slide-left", "wipe-right", "zoom-cut", "slide-up"];
    return showcaseCycle[(index - 1) % showcaseCycle.length];
  }
  const sameSegment = Boolean(prevFrame.segmentId && prevFrame.segmentId === curFrame.segmentId);
  if (sameSegment && curFrame.shotSize === "ECU") {
    return "cut";
  }
  if (sameSegment && curFrame.sameLocationAsPrev) {
    return "match-dissolve";
  }
  if (sameSegment) {
    return index % 2 === 0 ? "match-dissolve" : "whip-pan";
  }
  return index % 3 === 0 ? "whip-pan" : "dip-black";
}

function buildAutoPinsForFrame(
  frame: StoryFrame,
  index: number,
  assetNamesById: Map<string, string>,
): MotionCalloutPin[] {
  const num = String(index + 1).padStart(2, "0");
  const cleanTitle = (frame.title || `Panel ${index + 1}`).trim().toUpperCase().slice(0, 22);
  const linkedNames = (frame.assetIds || [])
    .map((id) => assetNamesById.get(id))
    .filter((n): n is string => Boolean(n));
  const detailBase = linkedNames.length > 0 ? linkedNames.slice(0, 2).join(" · ") : `${frame.shotSize} · ${frame.cameraAngle}`;
  const detail = `${detailBase} (${frame.shotSize})`.slice(0, 32);

  // Alternate clean anchor coordinates across the focal zone so callout cards never collide with header or subtitles
  const anchors: Array<{ x: number; y: number; side: "left" | "right" }> = [
    { x: 0.54, y: 0.48, side: "right" },
    { x: 0.44, y: 0.54, side: "left" },
    { x: 0.58, y: 0.52, side: "right" },
    { x: 0.42, y: 0.46, side: "left" },
  ];
  const anchor = anchors[index % anchors.length];
  return [
    {
      x: anchor.x,
      y: anchor.y,
      num,
      title: cleanTitle,
      detail,
      side: anchor.side,
    },
  ];
}

export function buildMotionTimeline(project: NmcProject, opts: MotionRenderOptions): MotionTimeline {
  const sb = ensureStoryboard(project);
  const segments: StorySegment[] = getStoryboardSegments(sb);
  const ordered = reindexStoryboardFrames(sb.frames, segments);
  const filtered = ordered.filter((f) => {
    if (!getSelectedFrameImage(f)) return false;
    if (opts.segmentId && f.segmentId !== opts.segmentId) return false;
    return true;
  });

  const assetNamesById = new Map<string, string>();
  for (const a of sb.assets || []) {
    if (a.id && a.name) assetNamesById.set(a.id, a.name.trim());
  }

  const { width, height } = fullHdDimsForAspect(sb.aspectRatio);
  const fps = opts.fps ?? 30;
  const dur = clamp(Number(opts.secPerPanel) || 3.5, 1.2, 12.0);
  const rawTrans = clamp(Number(opts.transitionSec) || 0.55, 0, dur * 0.45);
  const motionAmt = clamp(Number(opts.motionAmount) || 0.11, 0, 0.3);
  const look: CinemaLook = opts.cinemaLook ?? "showcase";

  const slides: MotionSlide[] = [];
  let cursor = 0;

  for (let i = 0; i < filtered.length; i++) {
    const frame = filtered[i];
    const prev = i > 0 ? filtered[i - 1] : null;
    const imgUrl = getSelectedFrameImage(frame) || "";
    const dec = parseDataUrlBase64(imgUrl);
    const segIdx = Math.max(1, segments.findIndex((s) => s.id === frame.segmentId) + 1);
    const pNum = frame.panelNumber ?? i + 1;

    const motion: ResolvedMotion =
      opts.motionPreset === "auto" ? pickAutoMotion(frame, i) : opts.motionPreset;
    const transition: ResolvedTransition =
      i === 0
        ? "cut"
        : opts.transitionPreset === "auto"
          ? pickAutoTransition(prev, frame, i, look)
          : opts.transitionPreset;

    const resolvedFit: ResolvedFitMode =
      opts.fitMode === "auto"
        ? look === "showcase" && i % 3 === 2
          ? "contain-blur"
          : "cover"
        : opts.fitMode;

    const slideDur =
      frame.durationSec && Number.isFinite(frame.durationSec)
        ? clamp(frame.durationSec, 1.5, 10.0)
        : dur;
    const transSec = i === 0 || transition === "cut" ? 0 : Math.min(rawTrans, slideDur * 0.45);
    const start = i === 0 ? 0 : cursor - transSec;
    const end = start + slideDur;
    cursor = end;

    const rawDialogue = (frame.dialogue || "").trim();
    const rawNarration = (frame.narration || "").trim();
    const rawSummary = (frame.sceneSummary || "").trim();
    const speakerName = frame.speakerAssetId ? assetNamesById.get(frame.speakerAssetId) : "";
    const formattedDialogue = rawDialogue && speakerName && !rawDialogue.includes(":") ? `${speakerName}: ${rawDialogue}` : rawDialogue;
    const caption = formattedDialogue || rawNarration || rawSummary;
    const subCaption = (formattedDialogue || rawNarration) && rawSummary ? rawSummary : "";

    slides.push({
      index: i,
      frameId: frame.id,
      segmentId: frame.segmentId || `seg-${segIdx}`,
      segmentIndex: segIdx,
      panelNumber: pNum,
      imageUrl: imgUrl,
      fileName: `images/panel_${String(i + 1).padStart(3, "0")}.${dec?.ext || "jpg"}`,
      title: frame.title || `Panel ${pNum}`,
      tag: `SLIDE ${String(i + 1).padStart(2, "0")} · ${(frame.title || `PANEL ${pNum}`).toUpperCase()}`,
      caption,
      subCaption,
      pins: opts.showPins === false ? [] : buildAutoPinsForFrame(frame, i, assetNamesById),
      duration: slideDur,
      start,
      end,
      fit: resolvedFit,
      motion,
      motionAmount: motionAmt,
      transition,
      transitionSec: transSec,
    });
  }

  return {
    width,
    height,
    fps,
    aspectRatio: sb.aspectRatio,
    slides,
    totalDuration: cursor,
  };
}

export function sampleMotionTimeline(timeline: MotionTimeline, tRaw: number): MotionSample | null {
  if (timeline.slides.length === 0) return null;
  const t = clamp(tRaw, 0, timeline.totalDuration);
  const slides = timeline.slides;

  for (let i = slides.length - 1; i >= 0; i--) {
    const cur = slides[i];
    if (t >= cur.start) {
      const localProgress = clamp((t - cur.start) / cur.duration, 0, 1);
      if (i > 0 && cur.transitionSec > 0 && t < cur.start + cur.transitionSec) {
        const prev = slides[i - 1];
        const prevProgress = clamp((t - prev.start) / prev.duration, 0, 1);
        const transT = easeInOutCubic((t - cur.start) / cur.transitionSec);
        return {
          inTransition: true,
          transType: cur.transition,
          transT,
          from: { slide: prev, progress: prevProgress },
          to: { slide: cur, progress: localProgress },
          primary: transT < 0.5 ? prev : cur,
          primaryProgress: transT < 0.5 ? prevProgress : localProgress,
        };
      }
      return {
        inTransition: false,
        transType: "none",
        transT: 1,
        from: null,
        to: { slide: cur, progress: localProgress },
        primary: cur,
        primaryProgress: localProgress,
      };
    }
  }

  return {
    inTransition: false,
    transType: "none",
    transT: 1,
    from: null,
    to: { slide: slides[0], progress: 0 },
    primary: slides[0],
    primaryProgress: 0,
  };
}

export function computeMotionTransform(
  motion: ResolvedMotion,
  amount: number,
  progress: number,
): MotionTransform {
  const u = clamp(progress, 0, 1);
  const a = clamp(amount, 0, 0.35);

  switch (motion) {
    case "zoom-in":
      return { scale: lerp(1.0, 1.0 + a, u), tx: 0, ty: 0, rotRad: 0 };
    case "zoom-out":
      return { scale: lerp(1.0 + a, 1.0, u), tx: 0, ty: 0, rotRad: 0 };
    case "pan-left":
      return { scale: 1.0 + a, tx: lerp(a * 0.42, -a * 0.42, u), ty: 0, rotRad: 0 };
    case "pan-right":
      return { scale: 1.0 + a, tx: lerp(-a * 0.42, a * 0.42, u), ty: 0, rotRad: 0 };
    case "pan-up":
      return { scale: 1.0 + a, tx: 0, ty: lerp(a * 0.42, -a * 0.42, u), rotRad: 0 };
    case "pan-down":
      return { scale: 1.0 + a, tx: 0, ty: lerp(-a * 0.42, a * 0.42, u), rotRad: 0 };
    case "tilt-drift":
      return {
        scale: lerp(1.03, 1.03 + a, u),
        tx: lerp(-a * 0.18, a * 0.18, u),
        ty: lerp(a * 0.12, -a * 0.12, u),
        rotRad: lerp(-0.016, 0.016, u),
      };
    case "static":
    default:
      return { scale: 1.0, tx: 0, ty: 0, rotRad: 0 };
  }
}

export function computeFitRect(
  imgW: number,
  imgH: number,
  canvasW: number,
  canvasH: number,
  mode: ResolvedFitMode = "cover",
): FitRect {
  const imgAspect = imgW / Math.max(1, imgH);
  const canvasAspect = canvasW / Math.max(1, canvasH);

  let w: number;
  let h: number;
  if (mode === "contain-blur") {
    if (imgAspect > canvasAspect) {
      w = canvasW * 0.92;
      h = w / imgAspect;
    } else {
      h = canvasH * 0.68;
      w = h * imgAspect;
    }
  } else if (imgAspect > canvasAspect) {
    h = canvasH;
    w = h * imgAspect;
  } else {
    w = canvasW;
    h = w / imgAspect;
  }

  return {
    x: (canvasW - w) * 0.5,
    y: (canvasH - h) * 0.5,
    w,
    h,
  };
}

export interface CinemaCameraState extends MotionTransform {
  parallaxX: number;
  parallaxY: number;
  focusBlur: number;
  flicker: number;
  chroma: number;
}

export function computeCinemaCameraMotion(params: {
  motion: ResolvedMotion;
  amount: number;
  progress: number;
  elapsedSec: number;
  slideIndex: number;
  cinemaLook: CinemaLook;
  depthParallax: boolean;
}): CinemaCameraState {
  const { motion, amount, progress, elapsedSec, slideIndex, cinemaLook, depthParallax } = params;
  const u = clamp(progress, 0, 1);
  const uSmooth = lerp(u, easeInOutCubic(u), 0.35);
  const base = computeMotionTransform(motion, amount, uSmooth);

  const seed = slideIndex * 2.17 + 0.65;
  const handheld = cinemaLook === "horror" ? 1.15 : cinemaLook === "cinema" ? 0.78 : 0.25;
  const breathX =
    (Math.sin(elapsedSec * 1.18 + seed) * 0.007 + Math.sin(elapsedSec * 2.63 + seed * 1.7) * 0.0028) * handheld;
  const breathY =
    (Math.cos(elapsedSec * 0.92 + seed * 1.3) * 0.006 + Math.sin(elapsedSec * 2.15 + seed) * 0.0024) * handheld;
  const breathRot =
    (Math.sin(elapsedSec * 0.84 + seed * 0.7) * 0.005 + Math.cos(elapsedSec * 1.88 + seed) * 0.0018) * handheld;

  // Heartbeat subtle scale pulse on horror shots
  let pulseScale = 0;
  let flicker = 1.0;
  let chroma = cinemaLook === "horror" ? 0.0022 : cinemaLook === "cinema" ? 0.0009 : 0.0;

  if (cinemaLook === "horror") {
    const beatCycle = (elapsedSec * 0.88) % 1.0;
    const lub = Math.exp(-Math.pow((beatCycle - 0.14) / 0.045, 2));
    const dub = 0.65 * Math.exp(-Math.pow((beatCycle - 0.31) / 0.055, 2));
    pulseScale = (lub + dub) * 0.011;
    chroma += (lub + dub) * 0.0018;

    // Realistic irregular fluorescent ballast flicker (steady ~1.0 with crisp occasional dips)
    const f1 = Math.sin(elapsedSec * 23.7 + seed * 3.1);
    const f2 = Math.sin(elapsedSec * 57.3 + seed * 1.9);
    const gate = Math.sin(elapsedSec * 1.65 + seed) * Math.sin(elapsedSec * 0.73 + 0.8);
    if (gate > 0.52 && f1 * f2 > 0.35) {
      flicker = 0.76 + 0.14 * Math.abs(f1);
      chroma += 0.0022;
    } else {
      flicker = 0.97 + 0.03 * Math.sin(elapsedSec * 11.4 + seed);
    }
  }

  // Lens rack-focus pull on shot entry (soft -> razor sharp over first 18% of shot)
  const focusBlur = (1 - smoothstep(0.0, 0.18, u)) * (cinemaLook === "clean" ? 0.0025 : 0.006);

  // 2.5D depth parallax camera displacement driven by dolly + gentle orbital sweep + handheld sway
  const dirSign = slideIndex % 2 === 0 ? 1 : -1;
  const orbitX = Math.sin((u - 0.5) * Math.PI * 1.15) * 0.022 * dirSign;
  const orbitY = Math.cos((u - 0.5) * Math.PI * 0.9) * 0.012 * -dirSign;
  const parallaxScale = depthParallax ? 1.0 : 0.0;
  const parallaxX = (orbitX + base.tx * 0.42 + breathX * 1.7) * parallaxScale;
  const parallaxY = (orbitY + base.ty * 0.36 + breathY * 1.5) * parallaxScale;

  // Extra overscan prevents parallax UV displacement or micro-roll from exposing edge borders
  const overscan = depthParallax ? 1.055 : 1.02;

  return {
    scale: base.scale * overscan + pulseScale,
    tx: base.tx + breathX,
    ty: base.ty + breathY,
    rotRad: base.rotRad + breathRot,
    parallaxX,
    parallaxY,
    focusBlur,
    flicker,
    chroma,
  };
}

const PARALLAX_VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const PARALLAX_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uScaleAspect;
uniform vec2 uPan;
uniform vec2 uParallax;
uniform float uZoom;
uniform float uRot;
uniform float uCanvasAspect;
uniform float uFocusBlur;
uniform float uWhipBlur;
uniform float uChroma;
uniform float uFlicker;
uniform float uTime;
uniform int uLook;
in vec2 vUv;
out vec4 outColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Smooth procedural depth field: ground-plane perspective + foreground subject dome + blurred luminance salience
float estimateDepth(vec2 uv) {
  float c0 = luma(texture(uTex, uv).rgb);
  float c1 = luma(texture(uTex, clamp(uv + vec2( 0.028,  0.000), 0.002, 0.998)).rgb);
  float c2 = luma(texture(uTex, clamp(uv + vec2(-0.028,  0.000), 0.002, 0.998)).rgb);
  float c3 = luma(texture(uTex, clamp(uv + vec2( 0.000,  0.028), 0.002, 0.998)).rgb);
  float c4 = luma(texture(uTex, clamp(uv + vec2( 0.000, -0.028), 0.002, 0.998)).rgb);
  float smoothLum = (c0 * 2.0 + c1 + c2 + c3 + c4) / 6.0;
  float edge = (abs(c1 - c2) + abs(c3 - c4)) * 0.5;
  float ground = smoothstep(0.08, 0.96, uv.y);
  vec2 sub = (uv - vec2(0.5, 0.56)) * vec2(1.42, 1.12);
  float subject = exp(-dot(sub, sub) * 1.85);
  float relief = smoothstep(0.10, 0.85, smoothLum) * 0.30 + clamp(edge * 2.0, 0.0, 0.24);
  return clamp(ground * 0.40 + subject * 0.40 + relief * 0.28, 0.0, 1.0);
}

vec3 sampleSoft(vec2 uv, float blurR, float whipR, float chromaAmt) {
  if (whipR > 0.001) {
    vec3 acc = vec3(0.0);
    for (int i = -3; i <= 3; i++) {
      float fi = float(i) / 3.0;
      vec2 suv = clamp(uv + vec2(fi * whipR, 0.0), 0.002, 0.998);
      acc.r += texture(uTex, clamp(suv + vec2(chromaAmt * 2.2, 0.0), 0.002, 0.998)).r;
      acc.g += texture(uTex, suv).g;
      acc.b += texture(uTex, clamp(suv - vec2(chromaAmt * 2.2, 0.0), 0.002, 0.998)).b;
    }
    return acc / 7.0;
  }

  vec2 rad = uv - 0.5;
  vec2 cOff = rad * chromaAmt * 2.2;
  vec3 base;
  base.r = texture(uTex, clamp(uv + cOff, 0.002, 0.998)).r;
  base.g = texture(uTex, uv).g;
  base.b = texture(uTex, clamp(uv - cOff, 0.002, 0.998)).b;

  if (blurR <= 0.0006) return base;
  vec3 acc = base * 2.0;
  const vec2 DIRS[6] = vec2[6](
    vec2( 1.0,  0.0),
    vec2(-1.0,  0.0),
    vec2( 0.5,  0.866),
    vec2(-0.5,  0.866),
    vec2( 0.5, -0.866),
    vec2(-0.5, -0.866)
  );
  for (int i = 0; i < 6; i++) {
    acc += texture(uTex, clamp(uv + DIRS[i] * blurR, 0.002, 0.998)).rgb;
  }
  return acc / 8.0;
}

void main() {
  vec2 p = vUv - 0.5;
  p.x *= uCanvasAspect;
  float cs = cos(-uRot);
  float sn = sin(-uRot);
  p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  p.x /= uCanvasAspect;
  p = p / max(0.25, uZoom) - uPan;
  vec2 baseUv = clamp(p * uScaleAspect + 0.5, 0.002, 0.998);

  float depth = estimateDepth(baseUv);
  vec2 pUv = clamp(baseUv - uParallax * (depth - 0.38), 0.002, 0.998);

  vec3 col = sampleSoft(pUv, uFocusBlur, uWhipBlur, uChroma);

  if (uLook == 2) {
    // Horror grade: overhead fluorescent flicker + creeping shadow sweep + deep vignette + 35mm grain
    float lampZone = smoothstep(0.95, 0.05, vUv.y);
    col *= mix(1.0, uFlicker, 0.38 + 0.62 * lampZone);

    float sweep = 0.92 + 0.08 * sin(vUv.x * 2.5 + uTime * 0.62 + vUv.y * 0.9);
    col *= sweep;

    // Cold Indonesian horror teal-green shadow mood while keeping highlights natural
    float l = luma(col);
    vec3 coldTint = vec3(-0.014, 0.010, 0.009) * (1.0 - smoothstep(0.15, 0.72, l));
    col = clamp(pow(max(col, 0.0), vec3(1.04)) + coldTint, 0.0, 1.0);

    vec2 dv = (vUv - 0.5) * vec2(1.18, 1.06);
    float vig = 1.0 - smoothstep(0.32, 0.88, length(dv));
    col *= mix(0.46, 1.04, vig);

    float g = (hash12(gl_FragCoord.xy + fract(uTime * 29.7) * 513.0) - 0.5) * 0.052;
    col = clamp(col + g, 0.0, 1.0);
  } else if (uLook == 1) {
    // Cinema 35mm grade: gentle film contrast, subtle vignette & organic grain
    col = clamp(pow(max(col, 0.0), vec3(1.02)) * 1.02, 0.0, 1.0);
    vec2 dv = (vUv - 0.5) * vec2(1.12, 1.02);
    float vig = 1.0 - smoothstep(0.38, 0.92, length(dv));
    col *= mix(0.68, 1.03, vig);
    float g = (hash12(gl_FragCoord.xy + fract(uTime * 24.0) * 409.0) - 0.5) * 0.026;
    col = clamp(col + g, 0.0, 1.0);
  }

  outColor = vec4(col, 1.0);
}
`;

export interface ParallaxRenderParams {
  cam: CinemaCameraState;
  cinemaLook: CinemaLook;
  elapsedSec: number;
  whipBlur?: number;
}

export class WebGL2ParallaxRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private texCache = new WeakMap<HTMLImageElement, WebGLTexture>();
  private textures: WebGLTexture[] = [];

  constructor() {
    this.canvas = document.createElement("canvas");
    try {
      const gl = this.canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      if (!gl) return;
      const vs = this.compile(gl, gl.VERTEX_SHADER, PARALLAX_VERT_SRC);
      const fs = this.compile(gl, gl.FRAGMENT_SHADER, PARALLAX_FRAG_SRC);
      if (!vs || !fs) return;
      const prog = gl.createProgram();
      if (!prog) return;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return;
      }
      this.gl = gl;
      this.prog = prog;
      for (const name of [
        "uTex",
        "uScaleAspect",
        "uPan",
        "uParallax",
        "uZoom",
        "uRot",
        "uCanvasAspect",
        "uFocusBlur",
        "uWhipBlur",
        "uChroma",
        "uFlicker",
        "uTime",
        "uLook",
      ]) {
        this.uniforms[name] = gl.getUniformLocation(prog, name);
      }
    } catch {
      this.gl = null;
    }
  }

  private compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  }

  get available(): boolean {
    return Boolean(this.gl && this.prog);
  }

  private getTexture(img: HTMLImageElement): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;
    const cached = this.texCache.get(img);
    if (cached) return cached;
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.texCache.set(img, tex);
    this.textures.push(tex);
    return tex;
  }

  renderSlide(img: HTMLImageElement, W: number, H: number, p: ParallaxRenderParams): HTMLCanvasElement | null {
    const gl = this.gl;
    if (!gl || !this.prog) return null;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    const tex = this.getTexture(img);
    if (!tex) return null;

    const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
    const canvasAspect = W / Math.max(1, H);
    const sx = imgAspect > canvasAspect ? canvasAspect / imgAspect : 1.0;
    const sy = imgAspect > canvasAspect ? 1.0 : imgAspect / canvasAspect;
    const lookInt = p.cinemaLook === "horror" ? 2 : p.cinemaLook === "cinema" ? 1 : 0;

    gl.viewport(0, 0, W, H);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.uniforms.uTex, 0);
    gl.uniform2f(this.uniforms.uScaleAspect, sx, sy);
    gl.uniform2f(this.uniforms.uPan, p.cam.tx, p.cam.ty);
    gl.uniform2f(this.uniforms.uParallax, p.cam.parallaxX, p.cam.parallaxY);
    gl.uniform1f(this.uniforms.uZoom, p.cam.scale);
    gl.uniform1f(this.uniforms.uRot, p.cam.rotRad);
    gl.uniform1f(this.uniforms.uCanvasAspect, canvasAspect);
    gl.uniform1f(this.uniforms.uFocusBlur, p.cam.focusBlur);
    gl.uniform1f(this.uniforms.uWhipBlur, p.whipBlur ?? 0);
    gl.uniform1f(this.uniforms.uChroma, p.cam.chroma);
    gl.uniform1f(this.uniforms.uFlicker, p.cam.flicker);
    gl.uniform1f(this.uniforms.uTime, p.elapsedSec);
    gl.uniform1i(this.uniforms.uLook, lookInt);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }

  dispose(): void {
    const gl = this.gl;
    if (gl) {
      for (const tex of this.textures) gl.deleteTexture(tex);
      if (this.prog) gl.deleteProgram(this.prog);
    }
    this.textures = [];
    this.gl = null;
    this.prog = null;
  }
}

function drawCalloutPin(
  ctx: CanvasRenderingContext2D,
  pin: MotionCalloutPin,
  W: number,
  H: number,
  accent: string,
  textPrimary: string,
  textSecondary: string,
  alpha: number,
): void {
  if (alpha <= 0.02) return;
  const scale = Math.min(W, H) / 1080;
  const ax = clamp(Number(pin.x ?? 0.5), 0.05, 0.95) * W;
  const ay = clamp(Number(pin.y ?? 0.5), 0.14, 0.84) * H;
  const alignRight = pin.side === "right" || (pin.side !== "left" && ax > W * 0.5);
  const boxW = Math.round(350 * scale);
  const boxH = Math.round(80 * scale);
  const margin = Math.round(44 * scale);
  const rx = alignRight ? W - margin - boxW : margin;
  const ry = clamp(ay - boxH * 0.5, H * 0.2, H * 0.74 - boxH);
  const cy = ry + boxH * 0.5;

  let targetX: number;
  let targetY: number;
  if (ax < rx) {
    targetX = rx;
    targetY = cy;
  } else if (ax > rx + boxW) {
    targetX = rx + boxW;
    targetY = cy;
  } else {
    targetX = clamp(ax, rx + 20 * scale, rx + boxW - 20 * scale);
    targetY = ay < ry ? ry : ry + boxH;
  }

  ctx.save();
  ctx.globalAlpha = alpha;

  const midX = (ax + targetX) * 0.5;
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(midX, targetY);
  ctx.lineTo(targetX, targetY);
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(ax, ay, 5 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.82)";
  ctx.lineWidth = 1.5 * scale;
  ctx.beginPath();
  ctx.arc(ax, ay, 10 * scale, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "rgba(12, 16, 23, 0.88)";
  ctx.beginPath();
  ctx.roundRect(rx, ry, boxW, boxH, 10 * scale);
  ctx.fill();
  ctx.strokeStyle = "rgba(200, 210, 225, 0.24)";
  ctx.lineWidth = 1.4 * scale;
  ctx.stroke();

  const num = String(pin.num ?? "01");
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(rx + 12 * scale, ry + 13 * scale, 34 * scale, 24 * scale, 5 * scale);
  ctx.fill();

  ctx.font = `700 ${Math.round(15 * scale)}px "Consolas", monospace`;
  ctx.fillStyle = "#090B10";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(num, rx + 29 * scale, ry + 25 * scale);

  ctx.textAlign = "left";
  ctx.font = `700 ${Math.round(19 * scale)}px "Bahnschrift", "Segoe UI", sans-serif`;
  ctx.fillStyle = textPrimary;
  ctx.fillText(pin.title || "", rx + 56 * scale, ry + 25 * scale, boxW - 68 * scale);

  ctx.font = `500 ${Math.round(15 * scale)}px "Consolas", monospace`;
  ctx.fillStyle = textSecondary;
  ctx.fillText(pin.detail || "", rx + 14 * scale, ry + 57 * scale, boxW - 28 * scale);

  ctx.restore();
}

function drawSingleSlideCanvas(
  ctx: CanvasRenderingContext2D,
  slide: MotionSlide,
  progress: number,
  img: HTMLImageElement | null,
  W: number,
  H: number,
  elapsedSec: number,
  cinemaLook: CinemaLook,
  depthParallax: boolean,
  parallaxRenderer?: WebGL2ParallaxRenderer | null,
  whipBlur = 0,
): void {
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#0A0C10";
  ctx.fillRect(0, 0, W, H);
  if (!img || !img.naturalWidth || !img.naturalHeight) {
    ctx.restore();
    return;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Showcase mode matches img2vid-engine demo_generated.mp4 pixel-for-pixel: crisp distortion-free Ken Burns
  if (cinemaLook === "showcase") {
    const m = computeMotionTransform(slide.motion, slide.motionAmount, progress);
    if (slide.fit === "contain-blur") {
      const bgRect = computeFitRect(img.naturalWidth, img.naturalHeight, W, H, "cover");
      ctx.save();
      ctx.filter = "blur(36px) brightness(0.38)";
      ctx.translate(W * 0.5, H * 0.5);
      ctx.scale(1.14, 1.14);
      ctx.drawImage(img, bgRect.x - W * 0.5, bgRect.y - H * 0.5, bgRect.w, bgRect.h);
      ctx.restore();

      const fgRect = computeFitRect(img.naturalWidth, img.naturalHeight, W, H, "contain-blur");
      ctx.save();
      ctx.translate(W * 0.5 + m.tx * W, H * 0.5 + m.ty * H);
      ctx.rotate(m.rotRad);
      ctx.scale(m.scale, m.scale);
      ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
      ctx.shadowBlur = Math.round(Math.min(W, H) * 0.03);
      ctx.shadowOffsetY = Math.round(Math.min(W, H) * 0.013);
      ctx.beginPath();
      ctx.roundRect(fgRect.x - W * 0.5, fgRect.y - H * 0.5, fgRect.w, fgRect.h, Math.round(Math.min(W, H) * 0.015));
      ctx.fillStyle = "#11151d";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.clip();
      ctx.drawImage(img, fgRect.x - W * 0.5, fgRect.y - H * 0.5, fgRect.w, fgRect.h);
      ctx.restore();
    } else {
      const rect = computeFitRect(img.naturalWidth, img.naturalHeight, W, H, "cover");
      ctx.save();
      ctx.translate(W * 0.5 + m.tx * W, H * 0.5 + m.ty * H);
      ctx.rotate(m.rotRad);
      ctx.scale(m.scale, m.scale);
      ctx.drawImage(img, rect.x - W * 0.5, rect.y - H * 0.5, rect.w, rect.h);
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  const cam = computeCinemaCameraMotion({
    motion: slide.motion,
    amount: slide.motionAmount,
    progress,
    elapsedSec,
    slideIndex: slide.index,
    cinemaLook,
    depthParallax,
  });

  if (slide.fit === "cover" && parallaxRenderer?.available) {
    const glCanvas = parallaxRenderer.renderSlide(img, W, H, {
      cam,
      cinemaLook,
      elapsedSec,
      whipBlur,
    });
    if (glCanvas) {
      ctx.drawImage(glCanvas, 0, 0, W, H);
      ctx.restore();
      return;
    }
  }

  if (slide.fit === "contain-blur") {
    const bgRect = computeFitRect(img.naturalWidth, img.naturalHeight, W, H, "cover");
    ctx.save();
    ctx.filter = "blur(32px) brightness(0.38)";
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(1.14, 1.14);
    ctx.drawImage(img, bgRect.x - W * 0.5, bgRect.y - H * 0.5, bgRect.w, bgRect.h);
    ctx.restore();

    const fgRect = computeFitRect(img.naturalWidth, img.naturalHeight, W, H, "contain-blur");
    ctx.save();
    ctx.translate(W * 0.5 + cam.tx * W, H * 0.5 + cam.ty * H);
    ctx.rotate(cam.rotRad);
    ctx.scale(cam.scale, cam.scale);
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = Math.round(Math.min(W, H) * 0.03);
    ctx.shadowOffsetY = Math.round(Math.min(W, H) * 0.012);
    ctx.beginPath();
    ctx.roundRect(fgRect.x - W * 0.5, fgRect.y - H * 0.5, fgRect.w, fgRect.h, Math.round(Math.min(W, H) * 0.014));
    ctx.fillStyle = "#11151d";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.clip();
    ctx.drawImage(img, fgRect.x - W * 0.5, fgRect.y - H * 0.5, fgRect.w, fgRect.h);
    ctx.restore();
  } else {
    const rect = computeFitRect(img.naturalWidth, img.naturalHeight, W, H, "cover");
    ctx.save();
    if (cam.focusBlur > 0.001) {
      ctx.filter = `blur(${(cam.focusBlur * Math.min(W, H) * 0.55).toFixed(1)}px)`;
    }
    ctx.translate(W * 0.5 + cam.tx * W, H * 0.5 + cam.ty * H);
    ctx.rotate(cam.rotRad);
    ctx.scale(cam.scale, cam.scale);
    ctx.drawImage(img, rect.x - W * 0.5, rect.y - H * 0.5, rect.w, rect.h);
    ctx.restore();
  }

  // Fallback software vignette & horror fluorescent flicker when WebGL2 is unavailable
  if (cinemaLook !== "clean") {
    const vig = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.28, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, cinemaLook === "horror" ? "rgba(2, 6, 8, 0.58)" : "rgba(4, 6, 10, 0.34)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
    if (cinemaLook === "horror" && cam.flicker < 0.96) {
      ctx.fillStyle = `rgba(3, 6, 7, ${((1 - cam.flicker) * 0.85).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  ctx.restore();
}

export function drawMotionFrame(params: {
  ctx: CanvasRenderingContext2D;
  offFrom: HTMLCanvasElement;
  offTo: HTMLCanvasElement;
  imageMap: Map<string, HTMLImageElement | null>;
  timeline: MotionTimeline;
  elapsedSec: number;
  showBadge: boolean;
  showSubtitles: boolean;
  showProgress: boolean;
  showHeader?: boolean;
  showPins?: boolean;
  header?: { eyebrow: string; title: string } | null;
  cinemaLook?: CinemaLook;
  depthParallax?: boolean;
  parallaxRenderer?: WebGL2ParallaxRenderer | null;
  accentColor?: string;
}): void {
  const {
    ctx,
    offFrom,
    offTo,
    imageMap,
    timeline,
    elapsedSec,
    showBadge,
    showSubtitles,
    showProgress,
    parallaxRenderer,
  } = params;
  const cinemaLook: CinemaLook = params.cinemaLook ?? "showcase";
  const depthParallax = cinemaLook !== "showcase" && params.depthParallax !== false;
  const accent = params.accentColor || "#E87D35";
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;

  ctx.fillStyle = "#0A0C10";
  ctx.fillRect(0, 0, W, H);

  const sample = sampleMotionTimeline(timeline, elapsedSec);
  if (!sample) return;

  if (!sample.inTransition || !sample.from) {
    const img = imageMap.get(sample.to.slide.frameId) ?? null;
    drawSingleSlideCanvas(
      ctx,
      sample.to.slide,
      sample.to.progress,
      img,
      W,
      H,
      elapsedSec,
      cinemaLook,
      depthParallax,
      parallaxRenderer,
    );
  } else {
    if (offFrom.width !== W || offFrom.height !== H) {
      offFrom.width = W;
      offFrom.height = H;
    }
    if (offTo.width !== W || offTo.height !== H) {
      offTo.width = W;
      offTo.height = H;
    }
    const fromCtx = offFrom.getContext("2d");
    const toCtx = offTo.getContext("2d");
    if (fromCtx && toCtx) {
      const u = sample.transT;
      const whipAmt = sample.transType === "whip-pan" ? Math.sin(u * Math.PI) * 0.042 : 0;
      drawSingleSlideCanvas(
        fromCtx,
        sample.from.slide,
        sample.from.progress,
        imageMap.get(sample.from.slide.frameId) ?? null,
        W,
        H,
        elapsedSec,
        cinemaLook,
        depthParallax,
        parallaxRenderer,
        whipAmt,
      );
      drawSingleSlideCanvas(
        toCtx,
        sample.to.slide,
        sample.to.progress,
        imageMap.get(sample.to.slide.frameId) ?? null,
        W,
        H,
        elapsedSec,
        cinemaLook,
        depthParallax,
        parallaxRenderer,
        whipAmt,
      );
      ctx.save();
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#0A0C10";
      ctx.fillRect(0, 0, W, H);
      switch (sample.transType) {
        case "dip-black": {
          if (u < 0.46) {
            ctx.globalAlpha = 1 - smoothstep(0.0, 0.46, u);
            ctx.drawImage(offFrom, 0, 0);
          } else if (u > 0.54) {
            ctx.globalAlpha = smoothstep(0.54, 1.0, u);
            ctx.drawImage(offTo, 0, 0);
          }
          break;
        }
        case "whip-pan": {
          const shift = easeInOutCubic(u);
          const stretch = 1 + Math.sin(u * Math.PI) * 0.07;
          ctx.save();
          ctx.translate(W * 0.5 - shift * W, H * 0.5);
          ctx.scale(stretch, 1);
          ctx.drawImage(offFrom, -W * 0.5, -H * 0.5);
          ctx.restore();

          ctx.save();
          ctx.translate(W * 0.5 + (1 - shift) * W, H * 0.5);
          ctx.scale(stretch, 1);
          ctx.drawImage(offTo, -W * 0.5, -H * 0.5);
          ctx.restore();
          break;
        }
        case "match-dissolve": {
          const sFrom = 1 + u * 0.045;
          ctx.save();
          ctx.globalAlpha = 1 - u;
          ctx.translate(W * 0.5, H * 0.5);
          ctx.scale(sFrom, sFrom);
          ctx.drawImage(offFrom, -W * 0.5, -H * 0.5);
          ctx.restore();

          const sTo = 1.045 - u * 0.045;
          ctx.save();
          ctx.globalAlpha = u;
          ctx.translate(W * 0.5, H * 0.5);
          ctx.scale(sTo, sTo);
          ctx.drawImage(offTo, -W * 0.5, -H * 0.5);
          ctx.restore();
          break;
        }
        case "slide-left":
          ctx.drawImage(offFrom, -u * W, 0);
          ctx.drawImage(offTo, (1 - u) * W, 0);
          break;
        case "slide-up":
          ctx.drawImage(offFrom, 0, -u * H);
          ctx.drawImage(offTo, 0, (1 - u) * H);
          break;
        case "zoom-cut": {
          const sFrom = 1 + u * 0.12;
          ctx.save();
          ctx.globalAlpha = 1 - u;
          ctx.translate(W * 0.5, H * 0.5);
          ctx.scale(sFrom, sFrom);
          ctx.drawImage(offFrom, -W * 0.5, -H * 0.5);
          ctx.restore();

          const sTo = 1.08 - u * 0.08;
          ctx.save();
          ctx.globalAlpha = u;
          ctx.translate(W * 0.5, H * 0.5);
          ctx.scale(sTo, sTo);
          ctx.drawImage(offTo, -W * 0.5, -H * 0.5);
          ctx.restore();
          break;
        }
        case "wipe-right": {
          const splitX = u * W;
          ctx.drawImage(offFrom, 0, 0);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, splitX, H);
          ctx.clip();
          ctx.drawImage(offTo, 0, 0);
          ctx.restore();
          ctx.fillStyle = accent;
          ctx.fillRect(splitX - Math.max(1.5, W * 0.002), 0, Math.max(3, W * 0.004), H);
          break;
        }
        case "crossfade":
        default:
          ctx.drawImage(offFrom, 0, 0);
          ctx.globalAlpha = u;
          ctx.drawImage(offTo, 0, 0);
          break;
      }
      ctx.restore();
    }
  }

  const scale = Math.min(W, H) / 1080;
  const slide = sample.primary;
  const useEditorial = params.showHeader ?? cinemaLook === "showcase";
  const showPins = params.showPins ?? cinemaLook === "showcase";
  const header = params.header;

  // Editorial top header & centered progress line (exact img2vid-engine demo_generated.mp4 overlay)
  if (useEditorial && (header?.title || header?.eyebrow || slide.tag || showProgress)) {
    const topH = Math.round(280 * scale);
    const topGrad = ctx.createLinearGradient(0, 0, 0, topH);
    topGrad.addColorStop(0, "rgba(7, 9, 13, 0.92)");
    topGrad.addColorStop(0.7, "rgba(7, 9, 13, 0.48)");
    topGrad.addColorStop(1, "rgba(7, 9, 13, 0)");
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, W, topH);

    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let headerY = Math.round(74 * scale);

    if (header?.eyebrow) {
      ctx.font = `600 ${Math.round(19 * scale)}px "Bahnschrift", "Segoe UI", sans-serif`;
      ctx.fillStyle = accent;
      ctx.fillText(header.eyebrow, W * 0.5, headerY, W * 0.88);
      headerY += Math.round(44 * scale);
    }
    if (header?.title) {
      ctx.font = `700 ${Math.round(44 * scale)}px "Bahnschrift", "Segoe UI", sans-serif`;
      ctx.fillStyle = "#F4F6F9";
      ctx.fillText(header.title, W * 0.5, headerY, W * 0.88);
      headerY += Math.round(46 * scale);
    }
    if (slide.tag) {
      ctx.font = `600 ${Math.round(18 * scale)}px "Consolas", monospace`;
      ctx.fillStyle = "#B8C2D0";
      ctx.fillText(slide.tag, W * 0.5, headerY, W * 0.88);
      headerY += Math.round(24 * scale);
    }
    if (showProgress && timeline.totalDuration > 0) {
      const barW = Math.round(Math.min(W * 0.42, 440 * scale));
      const barX = (W - barW) * 0.5;
      const barH = Math.max(3, Math.round(3 * scale));
      ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
      ctx.beginPath();
      ctx.roundRect(barX, headerY, barW, barH, 2);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(barX, headerY, barW * clamp(elapsedSec / timeline.totalDuration, 0, 1), barH, 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    if (showBadge || showProgress) {
      const topH = Math.round(150 * scale);
      const topGrad = ctx.createLinearGradient(0, 0, 0, topH);
      topGrad.addColorStop(0, "rgba(7, 9, 13, 0.84)");
      topGrad.addColorStop(1, "rgba(7, 9, 13, 0)");
      ctx.fillStyle = topGrad;
      ctx.fillRect(0, 0, W, topH);
    }
    if (showProgress && timeline.totalDuration > 0) {
      const padX = Math.round(36 * scale);
      const barY = Math.round(22 * scale);
      const barW = W - padX * 2;
      const barH = Math.max(3, Math.round(4 * scale));
      ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
      ctx.beginPath();
      ctx.roundRect(padX, barY, barW, barH, barH / 2);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(padX, barY, barW * clamp(elapsedSec / timeline.totalDuration, 0, 1), barH, barH / 2);
      ctx.fill();
    }
    if (showBadge) {
      ctx.save();
      const fontSize = Math.max(13, Math.round(20 * scale));
      ctx.font = `700 ${fontSize}px "Bahnschrift", "Segoe UI", system-ui, sans-serif`;
      const text = slide.tag;
      const padX = Math.round(16 * scale);
      const bw = Math.min(W - Math.round(72 * scale), ctx.measureText(text).width + padX * 2);
      const bh = Math.round(40 * scale);
      const bx = Math.round(36 * scale);
      const by = Math.round(40 * scale);
      ctx.fillStyle = "rgba(11, 14, 20, 0.78)";
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, Math.round(8 * scale));
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = Math.max(1, 1.2 * scale);
      ctx.stroke();
      ctx.fillStyle = "#F4F6F9";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, bx + padX, by + bh * 0.52, bw - padX * 2);
      ctx.restore();
    }
  }

  // Anchored callout pins (exact img2vid-engine demo_generated.mp4 style)
  if (showPins && slide.pins.length > 0) {
    const pinIn = smoothstep(0.14, 0.28, sample.primaryProgress);
    const pinOut = 1 - smoothstep(0.82, 0.94, sample.primaryProgress);
    const pinAlpha = clamp(pinIn * pinOut, 0, 1);
    for (const pin of slide.pins) {
      drawCalloutPin(ctx, pin, W, H, accent, "#F4F6F9", "#B8C2D0", pinAlpha);
    }
  }

  if (showSubtitles && (slide.caption || slide.subCaption)) {
    const capAlpha = clamp(
      smoothstep(0.05, 0.16, sample.primaryProgress) * (1 - smoothstep(0.88, 0.98, sample.primaryProgress)),
      0,
      1,
    );
    if (capAlpha > 0.02) {
      const botH = Math.round(360 * scale);
      const botGrad = ctx.createLinearGradient(0, H - botH, 0, H);
      botGrad.addColorStop(0, "rgba(7, 9, 13, 0)");
      botGrad.addColorStop(0.32, "rgba(7, 9, 13, 0.72)");
      botGrad.addColorStop(1, "rgba(7, 9, 13, 0.94)");
      ctx.fillStyle = botGrad;
      ctx.fillRect(0, H - botH, W, botH);

      ctx.save();
      ctx.globalAlpha = capAlpha;
      const fontSize = Math.max(16, Math.round(31 * scale));
      ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      const maxWidth = W * 0.84;

      const wrapText = (txt: string): string[] => {
        if (!txt) return [];
        const out: string[] = [];
        for (const para of txt.split("\n")) {
          const words = para.trim().split(/\s+/).filter(Boolean);
          let cur = "";
          for (const wd of words) {
            const cand = cur ? `${cur} ${wd}` : wd;
            if (ctx.measureText(cand).width > maxWidth && cur) {
              out.push(cur);
              cur = wd;
            } else {
              cur = cand;
            }
          }
          if (cur) out.push(cur);
        }
        return out;
      };

      const capLines = wrapText(slide.caption);
      const subFontSize = Math.max(13, Math.round(21 * scale));
      ctx.font = `500 ${subFontSize}px "Segoe UI", system-ui, sans-serif`;
      const subLines = useEditorial && slide.subCaption ? wrapText(slide.subCaption) : [];

      const lineH = Math.round(fontSize * 1.32);
      const subLineH = Math.round(subFontSize * 1.32);
      const totalH = capLines.length * lineH + (subLines.length > 0 ? Math.round(10 * scale) + subLines.length * subLineH : 0);
      let y = H - Math.round(82 * scale) - totalH + lineH * 0.5;

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0, 0, 0, 0.82)";
      ctx.shadowBlur = Math.round(10 * scale);
      ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = "#F4F6F9";
      for (const ln of capLines) {
        ctx.fillText(ln, W * 0.5, y);
        y += lineH;
      }

      if (subLines.length > 0) {
        y += Math.round(6 * scale);
        ctx.font = `500 ${subFontSize}px "Segoe UI", system-ui, sans-serif`;
        ctx.fillStyle = "#B8C2D0";
        for (const ln of subLines) {
          ctx.fillText(ln, W * 0.5, y);
          y += subLineH;
        }
      }
      ctx.restore();
    }
  }
}

export interface LocalCdpSpecPayload {
  projectName: string;
  width: number;
  height: number;
  fps: number;
  theme: {
    background: string;
    accent: string;
    textPrimary: string;
    textSecondary: string;
    showBadge: boolean;
    showSubtitles: boolean;
    showProgress: boolean;
    showHeader: boolean;
    showPins: boolean;
    showTitleCard: boolean;
    header: { eyebrow: string; title: string } | null;
    cinemaLook: CinemaLook;
    depthParallax: boolean;
    atmosphere: AnimaticAtmosphere;
  };
  audio: {
    mode: "synth" | "file" | "none";
    scorePreset: AnimaticScorePreset;
    file: string | null;
    volume: number;
    fadeInSec: number;
    fadeOutSec: number;
  };
  slides: Array<{
    image: string;
    duration: number;
    fit: ResolvedFitMode;
    motion: ResolvedMotion;
    motionAmount: number;
    transition: ResolvedTransition;
    transitionSec: number;
    tag: string;
    caption: string;
    subCaption: string;
    pins: MotionCalloutPin[];
  }>;
}

export function buildLocalCdpStoryboardSpec(
  project: NmcProject,
  timeline: MotionTimeline,
  opts: MotionRenderOptions,
  audioFileRel: string | null = null,
): LocalCdpSpecPayload {
  const audioMode =
    opts.audioMode === "none"
      ? "none"
      : audioFileRel
        ? "file"
        : opts.audioMode === "bgm"
          ? "synth"
          : "synth";
  const cinemaLook: CinemaLook = opts.cinemaLook ?? "showcase";
  const scorePreset: AnimaticScorePreset =
    opts.scorePreset ?? (cinemaLook === "showcase" ? "studio_showcase" : cinemaLook === "horror" ? "horror_drone" : "cinematic_pad");
  const showHeader = opts.showHeader ?? cinemaLook === "showcase";
  const showPins = opts.showPins ?? cinemaLook === "showcase";
  const eyebrow = (opts.headerEyebrow || "NMCGEN STUDIO · MOTION STORYBOARD").trim();
  const title = (opts.headerTitle || project.name || "nmcGen").trim();

  return {
    projectName: project.name || "nmcgen",
    width: timeline.width,
    height: timeline.height,
    fps: timeline.fps,
    theme: {
      background: "#0A0C10",
      accent: "#E87D35",
      textPrimary: "#F4F6F9",
      textSecondary: "#B8C2D0",
      showBadge: opts.showBadge,
      showSubtitles: opts.showSubtitles,
      showProgress: opts.showProgress,
      showHeader,
      showPins,
      showTitleCard: opts.showTitleCard ?? cinemaLook !== "showcase",
      header: showHeader ? { eyebrow, title } : null,
      cinemaLook,
      depthParallax: cinemaLook !== "showcase" && opts.depthParallax !== false,
      atmosphere: opts.atmosphere ?? "none",
    },
    audio: {
      mode: audioMode,
      scorePreset,
      file: audioFileRel,
      volume: clamp(opts.audioVolume ?? 0.85, 0.05, 1.2),
      fadeInSec: 0.35,
      fadeOutSec: 0.7,
    },
    slides: timeline.slides.map((s) => ({
      image: s.fileName,
      duration: s.duration,
      fit: s.fit,
      motion: s.motion,
      motionAmount: s.motionAmount,
      transition: s.transition,
      transitionSec: s.transitionSec,
      tag: s.tag,
      caption: s.caption,
      subCaption: s.subCaption,
      pins: showPins ? s.pins : [],
    })),
  };
}

function decodeBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function buildLocalMotionRenderPackZip(params: {
  project: NmcProject;
  timeline: MotionTimeline;
  options: MotionRenderOptions;
  renderScriptText: string;
}): Uint8Array {
  const { project, timeline, options, renderScriptText } = params;
  const spec = buildLocalCdpStoryboardSpec(project, timeline, options, null);
  const slug =
    project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "nmcgen";

  const batScript = [
    "@echo off",
    "chcp 65001 >nul",
    'cd /d "%~dp0"',
    `python render_motion_cdp.py --spec storyboard.json --out "${slug}-1080p.mp4" %*`,
    "echo.",
    "pause",
    "",
  ].join("\r\n");

  const cmdScript = [
    "#!/bin/bash",
    'cd "$(dirname "$0")"',
    `python3 ./render_motion_cdp.py --spec storyboard.json --out "${slug}-1080p.mp4" "$@"`,
    'echo ""',
    'read -p "Tekan Enter untuk menutup..." _',
    "",
  ].join("\n");

  const readme = [
    `nmcGen Local MP4 Motion Render Pack (${project.name})`,
    "",
    "Cara render MP4 1080p lokal tanpa Veo/Flow:",
    "1. Ekstrak seluruh isi ZIP ini ke satu folder.",
    "2. Pastikan Python 3 (paket: websockets, numpy), Google Chrome/Edge, dan FFmpeg terpasang.",
    "3. Windows: klik dua kali render_mp4.bat",
    "   macOS/Linux: jalankan ./render_mp4.command",
    `4. Hasil video tersimpan di "${slug}-1080p.mp4" (${timeline.width}x${timeline.height}, ${timeline.fps}fps).`,
    "",
    "Opsional: tambahkan musik sendiri lewat:",
    `python render_motion_cdp.py --spec storyboard.json --audio musik.mp3 --out "${slug}-1080p.mp4"`,
    "",
  ].join("\n");

  const entries: ZipEntryInput[] = [
    { name: "storyboard.json", data: JSON.stringify(spec, null, 2) + "\n" },
    { name: "render_motion_cdp.py", data: renderScriptText },
    { name: "render_mp4.bat", data: batScript },
    { name: "render_mp4.command", data: cmdScript },
    { name: "README_RENDER.txt", data: readme },
  ];

  for (const slide of timeline.slides) {
    const dec = parseDataUrlBase64(slide.imageUrl);
    if (!dec) continue;
    const bytes = decodeBase64(dec.data);
    if (!bytes) continue;
    entries.push({ name: slide.fileName, data: bytes });
  }

  return buildZip(entries);
}

// Pick best browser MediaRecorder MIME type (prefers native H.264 MP4 on modern Chrome/Edge, else VP9 WebM).
export function pickBrowserVideoMime(): { mimeType: string; ext: "mp4" | "webm" } {
  if (typeof MediaRecorder === "undefined") {
    return { mimeType: "video/webm", ext: "webm" };
  }
  const candidates: Array<{ mimeType: string; ext: "mp4" | "webm" }> = [
    { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" },
    { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", ext: "mp4" },
    { mimeType: "video/mp4", ext: "mp4" },
    { mimeType: "video/webm;codecs=vp9,opus", ext: "webm" },
    { mimeType: "video/webm;codecs=vp8,opus", ext: "webm" },
    { mimeType: "video/webm", ext: "webm" },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: "video/webm", ext: "webm" };
}

// Synthesize subtle studio ambient pad + transition ticks in Web Audio API for browser playback & recording.
export function scheduleBrowserAmbientAudio(
  audioCtx: AudioContext,
  destination: AudioNode,
  timeline: MotionTimeline,
  volume = 0.5,
): () => void {
  const now = audioCtx.currentTime;
  const dur = Math.max(0.5, timeline.totalDuration);
  const master = audioCtx.createGain();
  const vol = clamp(volume, 0.05, 1.0) * 0.24;
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(vol, now + Math.min(0.4, dur * 0.2));
  master.gain.setValueAtTime(vol, Math.max(now + 0.4, now + dur - 0.75));
  master.gain.linearRampToValueAtTime(0.0001, now + dur);
  master.connect(destination);

  const oscs: OscillatorNode[] = [];
  const notes: Array<[number, number]> = [
    [110.0, 0.45],
    [164.81, 0.3],
    [220.0, 0.22],
    [277.18, 0.1],
  ];
  for (const [freq, gainVal] of notes) {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(gainVal, now);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + dur + 0.05);
    oscs.push(osc);
  }

  for (let i = 1; i < timeline.slides.length; i++) {
    const tAt = now + timeline.slides[i].start;
    const tickOsc = audioCtx.createOscillator();
    const tickGain = audioCtx.createGain();
    tickOsc.type = "sine";
    tickOsc.frequency.setValueAtTime(1320, tAt);
    tickGain.gain.setValueAtTime(0.0001, tAt);
    tickGain.gain.linearRampToValueAtTime(vol * 0.45, tAt + 0.008);
    tickGain.gain.exponentialRampToValueAtTime(0.0001, tAt + 0.08);
    tickOsc.connect(tickGain);
    tickGain.connect(destination);
    tickOsc.start(tAt);
    tickOsc.stop(tAt + 0.1);
    oscs.push(tickOsc);
  }

  return () => {
    for (const o of oscs) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // already stopped
      }
    }
    try {
      master.disconnect();
    } catch {
      // ignore
    }
  };
}

