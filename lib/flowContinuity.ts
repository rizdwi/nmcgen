// Flow-only continuity engine for Google Flow "Ingredients to Video" (Veo 3.x).
// Goal: every clip looks like the SAME film (same faces, outfits, palette, lighting, lens, voices)
// and each clip continues exactly where the previous one ended (no jumps, no random re-staging).
import type {
  EditStyle,
  EndCardStyle,
  FlowShotSpec,
  SegmentVoLine,
  ShotTransition,
  ShotType,
  StoryAsset,
  StoryboardData,
  StoryGenre,
  StorySegment,
  SubtitleStyle,
  VoAudioMode,
  VoiceCastEntry,
} from "./types.ts";
import { getGenreRulebook, isSecondPersonPovGenre } from "./genreRules.ts";
import {
  defaultEndCardStyleForGenre,
  defaultSubtitleStyleForGenre,
  defaultVoAudioModeForGenre,
} from "./audioUtils.ts";
import { adaptCharacterDescForMedium, detectVisualMedium, uid } from "./presets.ts";
import { FLOW_POLICY_DIRECTOR_RULES_EN, sanitizePromptForFlowPolicy } from "./policyGuard.ts";

export function resolveVoAudioMode(
  sb?: Pick<StoryboardData, "voAudioMode" | "genre"> | null,
): VoAudioMode {
  if (sb?.voAudioMode === "tts-external" || sb?.voAudioMode === "veo-native") {
    return sb.voAudioMode;
  }
  return defaultVoAudioModeForGenre(sb?.genre);
}

export function resolveSubtitleStyle(
  sb?: Pick<StoryboardData, "subtitleStyle" | "genre"> | null,
): SubtitleStyle {
  if (sb?.subtitleStyle === "explainer-bold" || sb?.subtitleStyle === "cinema-serif") {
    return sb.subtitleStyle;
  }
  return defaultSubtitleStyleForGenre(sb?.genre);
}

export function resolveEndCardStyle(
  sb?: Pick<StoryboardData, "endCardStyle" | "genre"> | null,
): EndCardStyle {
  if (sb?.endCardStyle === "smash-cut" || sb?.endCardStyle === "overlay") {
    return sb.endCardStyle;
  }
  return defaultEndCardStyleForGenre(sb?.genre);
}

export interface ShotTypeMeta {
  id: ShotType;
  label: string;
  shortLabel: string;
  defaultDurationSec: number;
  minDurationSec: number;
  maxDurationSec: number;
  faceVisible: boolean;
  cameraDirective: string;
}

export const SHOT_TYPE_CATALOG: Record<ShotType, ShotTypeMeta> = {
  "dialogue-ots": {
    id: "dialogue-ots",
    label: "Dialog OTS (Over-The-Shoulder)",
    shortLabel: "Dialog OTS",
    defaultDurationSec: 3.4,
    minDurationSec: 2.0,
    maxDurationSec: 4.6,
    faceVisible: true,
    cameraDirective: "over-the-shoulder close-up on the speaking character, soft foreground shoulder blur, shallow depth of field",
  },
  "reaction-cu": {
    id: "reaction-cu",
    label: "Reaksi Close-Up (Wajah Pendengar)",
    shortLabel: "Reaksi CU",
    defaultDurationSec: 2.8,
    minDurationSec: 1.8,
    maxDurationSec: 4.5,
    faceVisible: true,
    cameraDirective: "intimate close-up on the listener's face capturing subtle micro-expression, eye flick, and breathing, shallow depth of field",
  },
  "insert-macro": {
    id: "insert-macro",
    label: "Insert Makro (Tangan / Benda · Tanpa Wajah)",
    shortLabel: "Insert Makro",
    defaultDurationSec: 2.1,
    minDurationSec: 1.4,
    maxDurationSec: 3.2,
    faceVisible: false,
    cameraDirective: "tight macro close-up focusing strictly on hands, prop, or physical object in motion (NO face in frame), crisp tactile focus",
  },
  "establishing-aerial": {
    id: "establishing-aerial",
    label: "Establishing / Aerial (Jembatan Lokasi)",
    shortLabel: "Aerial / Wide",
    defaultDurationSec: 1.8,
    minDurationSec: 1.3,
    maxDurationSec: 3.0,
    faceVisible: false,
    cameraDirective: "wide establishing or high top-down location view introducing the space cleanly with small figures (NO close face)",
  },
  "tracking-action": {
    id: "tracking-action",
    label: "Tracking Aksi (Gerak Cepat / Kaki)",
    shortLabel: "Tracking Aksi",
    defaultDurationSec: 2.4,
    minDurationSec: 1.6,
    maxDurationSec: 3.6,
    faceVisible: false,
    cameraDirective: "dynamic side-tracking camera following brisk body movement, footsteps, or action with natural directional motion blur",
  },
  "two-shot": {
    id: "two-shot",
    label: "Two-Shot (Interaksi 2 Tokoh)",
    shortLabel: "Two-Shot",
    defaultDurationSec: 3.2,
    minDurationSec: 2.0,
    maxDurationSec: 4.6,
    faceVisible: true,
    cameraDirective: "balanced medium two-shot framing both characters in the same room so posture, distance, and prop exchange read clearly",
  },
  "end-hook": {
    id: "end-hook",
    label: "End Hook (Reaksi Akhir Cliffhanger)",
    shortLabel: "End Hook",
    defaultDurationSec: 4.5,
    minDurationSec: 3.0,
    maxDurationSec: 5.0,
    faceVisible: true,
    cameraDirective: "lingering close-up reaction shot with ultra-slow push-in holding unspoken emotional tension after the final hook line",
  },
};

export const SHOT_TYPE_LIST: ShotTypeMeta[] = [
  SHOT_TYPE_CATALOG["two-shot"],
  SHOT_TYPE_CATALOG["dialogue-ots"],
  SHOT_TYPE_CATALOG["reaction-cu"],
  SHOT_TYPE_CATALOG["insert-macro"],
  SHOT_TYPE_CATALOG["establishing-aerial"],
  SHOT_TYPE_CATALOG["tracking-action"],
  SHOT_TYPE_CATALOG["end-hook"],
];

const VALID_SHOT_TYPES = new Set<string>(Object.keys(SHOT_TYPE_CATALOG));
const VALID_TRANSITIONS = new Set<string>(["cut", "dip-black", "l-cut"]);

export function isValidShotType(v: unknown): v is ShotType {
  return typeof v === "string" && VALID_SHOT_TYPES.has(v);
}

export function isValidShotTransition(v: unknown): v is ShotTransition {
  return typeof v === "string" && VALID_TRANSITIONS.has(v);
}

export const DEFAULT_EDIT_STYLE: EditStyle = "hybrid";

export function resolveEditStyle(editStyle: EditStyle | undefined | null): EditStyle {
  if (editStyle === "classic" || editStyle === "microdrama" || editStyle === "hybrid") {
    return editStyle;
  }
  return DEFAULT_EDIT_STYLE;
}

export function clampShotDuration(sec: number | undefined, editStyle: EditStyle = "microdrama", fallback = 3.0): number {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const max = editStyle === "microdrama" ? 5.0 : editStyle === "hybrid" ? 8.0 : 10.0;
  return Math.round(Math.max(1.3, Math.min(max, n)) * 10) / 10;
}

export function normalizeFlowClipSec(sec: unknown, fallback: 4 | 6 | 8 = 4): 4 | 6 | 8 {
  const n = Math.round(Number(sec));
  if (n >= 7) return 8;
  if (n >= 5) return 6;
  if (n >= 3) return 4;
  return fallback;
}

const VISUAL_ONLY_HINT_RE = /\[(?:visual\s*only|montase|insert|tanpa\s*dialog|silent)\]|\((?:tanpa\s*dialog|hening|visual\s*only)\)/i;
const LONG_HOLD_HINT_RE = /\[(?:long\s*hold(?:\s*8s)?|tahan\s*8\s*(?:dtk|detik|s)|suspense\s*hold)\]/i;
const AERIAL_HINT_RE = /\b(aerial|top-down|drone|tampak\s+atas|lapangan\s+luas|gedung|halaman\s+luar|establishing)\b/i;
const MACRO_HINT_RE = /\b(tangan|jari|bola|botol|pulpen|jam\s+saku|kunci|surat|cincin|sepatu|langkah\s+kaki|insert|makro|close-up\s+benda)\b/i;
const TRACKING_HINT_RE = /\b(berlari|jogging|dribel|melompat|mengejar|melangkah\s+cepat|tracking|berjalan\s+cepat)\b/i;

/**
 * Infers intelligent shotType, Flow source clip length (4s/6s/8s), multi-shot beat flag,
 * trimmed durationSec, visualOnly, suspenseHold, and transitionOut for microdrama, hybrid,
 * POV: Explainer, and POV: Series modes.
 */
export function inferMicrodramaShotDefaults(
  segments: StorySegment[],
  editStyle: EditStyle = "microdrama",
  genre?: StoryGenre,
): StorySegment[] {
  if (editStyle === "classic" && !isSecondPersonPovGenre(genre)) return segments;
  const isHybrid = editStyle === "hybrid";
  const isPovExplainer = genre === "pov-explainer";
  const isPovSeries = genre === "pov-series";
  const anyExplicitHold = segments.some(
    (s) => Boolean(s.suspenseHold) || LONG_HOLD_HINT_RE.test(`${s.title} ${s.scriptContent}`),
  );
  const autoHoldIndex =
    isPovSeries && !anyExplicitHold && segments.length >= 6
      ? Math.max(2, Math.round(segments.length * 0.35))
      : -1;

  return segments.map((seg, idx) => {
    const prev = idx > 0 ? segments[idx - 1] : undefined;
    const next = idx < segments.length - 1 ? segments[idx + 1] : undefined;
    const isLast = idx === segments.length - 1;
    const locChangedFromPrev = Boolean(prev && !isSameLocation(prev, seg));
    const locChangesToNext = Boolean(next && !isSameLocation(seg, next));
    const rawBlob = `${seg.title} ${seg.scriptContent}`;
    const hasSpoken =
      (seg.voLines && seg.voLines.some((l) => clean(l.text))) ||
      /["“][^"”\n]{3,}["”]/.test(seg.scriptContent);

    if (isPovExplainer) {
      const explicitVisualOnly = seg.visualOnly ?? VISUAL_ONLY_HINT_RE.test(rawBlob);
      const shotType: ShotType =
        seg.shotType && isValidShotType(seg.shotType)
          ? seg.shotType
          : idx === 0
            ? "establishing-aerial"
            : isLast
              ? "end-hook"
              : MACRO_HINT_RE.test(rawBlob)
                ? "insert-macro"
                : idx % 3 === 1
                  ? "insert-macro"
                  : idx % 3 === 2
                    ? "tracking-action"
                    : "establishing-aerial";
      const ttsDur = Number(seg.ttsDurationSec);
      const targetDur =
        Number.isFinite(ttsDur) && ttsDur >= 1.4
          ? clampShotDuration(ttsDur + 0.25, "hybrid", 4.5)
          : clampShotDuration(seg.durationSec, "hybrid", idx === 0 || isLast ? 5.2 : 4.2);
      const flowClipSec: 4 | 6 | 8 = seg.flowClipSec
        ? normalizeFlowClipSec(seg.flowClipSec, targetDur > 4.2 ? 6 : 4)
        : targetDur > 6.2
          ? 8
          : targetDur > 4.1
            ? 6
            : 4;
      return {
        ...seg,
        shotType,
        flowClipSec,
        multiShotBeats: false,
        durationSec: targetDur,
        // Mildly Elsewhere DNA: zero dip-to-black — continuous crisp cuts on the evolving master stage
        transitionOut: seg.transitionOut && isValidShotTransition(seg.transitionOut) ? seg.transitionOut : "cut",
        lCutTailSec: 0,
        visualOnly: explicitVisualOnly,
      };
    }

    if (isPovSeries) {
      const isSuspenseHold = Boolean(
        seg.suspenseHold || LONG_HOLD_HINT_RE.test(rawBlob) || idx === autoHoldIndex,
      );
      const explicitVisualOnly = seg.visualOnly ?? (VISUAL_ONLY_HINT_RE.test(rawBlob) || !hasSpoken);
      const shotType: ShotType =
        seg.shotType && isValidShotType(seg.shotType)
          ? seg.shotType
          : isLast
            ? "end-hook"
            : isSuspenseHold
              ? "reaction-cu"
              : locChangedFromPrev
                ? "establishing-aerial"
                : MACRO_HINT_RE.test(rawBlob) || idx % 3 === 1
                  ? "insert-macro"
                  : TRACKING_HINT_RE.test(rawBlob)
                    ? "tracking-action"
                    : "reaction-cu";
      const ttsDur = Number(seg.ttsDurationSec);
      const defaultDur = isSuspenseHold
        ? 7.6
        : isLast
          ? 3.8
          : Number.isFinite(ttsDur) && ttsDur >= 1.4
            ? Math.min(7.8, ttsDur + 0.35)
            : explicitVisualOnly
              ? 2.1
              : 2.6;
      const durationSec = clampShotDuration(seg.durationSec, "hybrid", defaultDur);
      const flowClipSec: 4 | 6 | 8 = seg.flowClipSec
        ? normalizeFlowClipSec(seg.flowClipSec, isSuspenseHold ? 8 : 4)
        : isSuspenseHold || durationSec > 6.1
          ? 8
          : durationSec > 4.1
            ? 6
            : 4;
      const transitionOut: ShotTransition =
        seg.transitionOut && isValidShotTransition(seg.transitionOut)
          ? seg.transitionOut
          : isLast
            ? "cut"
            : locChangesToNext
              ? "dip-black"
              : "cut";
      return {
        ...seg,
        shotType,
        flowClipSec,
        multiShotBeats: false,
        durationSec,
        transitionOut,
        lCutTailSec: 0,
        visualOnly: explicitVisualOnly,
        suspenseHold: isSuspenseHold,
      };
    }

    const explicitVisualOnly = seg.visualOnly ?? (VISUAL_ONLY_HINT_RE.test(rawBlob) || !hasSpoken);

    let shotType: ShotType = seg.shotType && isValidShotType(seg.shotType)
      ? seg.shotType
      : isLast
        ? "end-hook"
        : locChangedFromPrev && explicitVisualOnly
          ? "establishing-aerial"
          : explicitVisualOnly
            ? AERIAL_HINT_RE.test(rawBlob)
              ? "establishing-aerial"
              : TRACKING_HINT_RE.test(rawBlob)
                ? "tracking-action"
                : MACRO_HINT_RE.test(rawBlob)
                  ? "insert-macro"
                  : "reaction-cu"
            : idx === 0
              ? "two-shot"
              : idx % 3 === 1
                ? "dialogue-ots"
                : idx % 3 === 2
                  ? "reaction-cu"
                  : "two-shot";

    // Avoid consecutive identical face scales unless intentional opening/ending
    if (!seg.shotType && prev?.shotType && prev.shotType === shotType && !isLast) {
      shotType = shotType === "dialogue-ots" ? "reaction-cu" : shotType === "two-shot" ? "dialogue-ots" : "two-shot";
    }

    const meta = SHOT_TYPE_CATALOG[shotType];
    const isHybridDialogueScene =
      isHybrid && !explicitVisualOnly && !isLast && (shotType === "two-shot" || shotType === "dialogue-ots" || hasSpoken);
    const flowClipSec: 4 | 6 | 8 = seg.flowClipSec
      ? normalizeFlowClipSec(seg.flowClipSec, isHybridDialogueScene ? 8 : 4)
      : isHybrid
        ? isHybridDialogueScene
          ? 8
          : shotType === "end-hook"
            ? 6
            : 4
        : 4;
    const multiShotBeats =
      typeof seg.multiShotBeats === "boolean"
        ? seg.multiShotBeats
        : isHybrid && flowClipSec === 8 && !explicitVisualOnly;

    const defaultEditedDur = multiShotBeats ? 7.6 : meta.defaultDurationSec;
    const durationSec = clampShotDuration(seg.durationSec, editStyle, defaultEditedDur);
    const transitionOut: ShotTransition =
      seg.transitionOut && isValidShotTransition(seg.transitionOut)
        ? seg.transitionOut
        : isLast
          ? "cut"
          : locChangesToNext
            ? "dip-black"
            : hasSpoken && !explicitVisualOnly
              ? "l-cut"
              : "cut";

    const lCutTailSec =
      transitionOut === "l-cut"
        ? Math.max(0.3, Math.min(1.2, Number(seg.lCutTailSec) || 0.65))
        : 0;

    return {
      ...seg,
      shotType,
      flowClipSec,
      multiShotBeats,
      durationSec,
      transitionOut,
      lCutTailSec,
      visualOnly: explicitVisualOnly,
    };
  });
}

/** Wraps subtitle text cleanly into at most 2 balanced lines for crisp bottom-third burn-in rendering. */
export function wrapSubtitleLines(text: string, maxCharsPerLine = 38): string[] {
  const normalized = clean(text);
  if (!normalized) return [];
  if (normalized.length <= maxCharsPerLine) return [normalized];
  const words = normalized.split(" ");
  if (words.length <= 1) return [normalized.slice(0, maxCharsPerLine)];

  // Split near the middle word boundary so both lines look visually balanced
  const idealMid = Math.min(maxCharsPerLine, Math.ceil(normalized.length / 2));
  let bestSplit = 1;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(" ");
    const l2 = words.slice(i).join(" ");
    const overflow = Math.max(0, l1.length - maxCharsPerLine) * 10 + Math.max(0, l2.length - maxCharsPerLine) * 10;
    const balance = Math.abs(l1.length - idealMid) + Math.abs(l1.length - l2.length) * 0.4;
    const score = overflow + balance;
    if (score < bestScore) {
      bestScore = score;
      bestSplit = i;
    }
  }
  const line1 = words.slice(0, bestSplit).join(" ");
  const line2 = words.slice(bestSplit).join(" ");
  return [line1, line2.length > maxCharsPerLine + 6 ? `${line2.slice(0, maxCharsPerLine + 3).trim()}...` : line2];
}

/**
 * Splits a narration line into crisp 2-4 word kinetic chunks (Mildly Elsewhere POV: Explainer style)
 * distributed proportionally by character weight across [startSec, endSec].
 */
export function chunkKineticSubtitleCues(
  text: string,
  startSec: number,
  endSec: number,
  maxWordsPerChunk = 3,
): Array<{ startSec: number; endSec: number; text: string; lines: string[] }> {
  const normalized = clean(text);
  if (!normalized) return [];
  const words = normalized.split(" ");
  const cap = Math.max(2, Math.min(4, Math.round(maxWordsPerChunk)));
  if (words.length <= cap) {
    return [
      {
        startSec: Math.round(startSec * 100) / 100,
        endSec: Math.round(Math.max(startSec + 0.25, endSec) * 100) / 100,
        text: normalized,
        lines: wrapSubtitleLines(normalized, 22),
      },
    ];
  }

  const chunks: string[] = [];
  let buf: string[] = [];
  for (let i = 0; i < words.length; i++) {
    buf.push(words[i]);
    const joined = buf.join(" ");
    const endsPunct = /[,.;:!?]$/.test(words[i]);
    const rem = words.length - (i + 1);
    // Avoid stranding a single orphan word at the end if adding it keeps chunk <= 4 words
    if (rem === 1 && buf.length < 4 && joined.length + words[i + 1].length + 1 <= 24) {
      continue;
    }
    if (buf.length >= cap || joined.length >= 20 || (endsPunct && buf.length >= 2)) {
      chunks.push(joined);
      buf = [];
    }
  }
  if (buf.length > 0) chunks.push(buf.join(" "));

  const span = Math.max(0.4, endSec - startSec);
  const weights = chunks.map((c) => Math.max(3, c.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let cursor = startSec;
  return chunks.map((chunkText, idx) => {
    const share = weights[idx] / totalWeight;
    const cStart = Math.round(cursor * 100) / 100;
    const cEnd =
      idx === chunks.length - 1
        ? Math.round(Math.max(cStart + 0.2, endSec) * 100) / 100
        : Math.round(Math.max(cStart + 0.2, cursor + span * share) * 100) / 100;
    cursor = cEnd;
    return {
      startSec: cStart,
      endSec: cEnd,
      text: chunkText,
      lines: wrapSubtitleLines(chunkText, 22),
    };
  });
}

export interface MicrodramaMergeInputClip {
  id: string;
  segment: StorySegment;
  sourceDurationSec: number;
  isLocationChangeAfter?: boolean;
}

export interface MicrodramaTimelineClip {
  id: string;
  index: number;
  timelineStartSec: number;
  timelineEndSec: number;
  trimStartSec: number;
  playDurationSec: number;
  transitionOut: ShotTransition;
  dipBlackOutSec: number;
  lCutAudioOverhangSec: number;
  hasDialogue: boolean;
  shotType?: ShotType;
}

export interface MicrodramaSubtitleCue {
  clipId: string;
  startSec: number;
  endSec: number;
  lines: string[];
  rawText: string;
  speaker?: string;
  carriesOverCut: boolean;
}

export interface MicrodramaDuckPoint {
  timeSec: number;
  gainMultiplier: number; // 1.0 = full bed (montage), 0.38 = ducked under dialogue (-8.4 dB), 0.18 = dip-black (-15 dB)
}

export interface MicrodramaMergeTimeline {
  clips: MicrodramaTimelineClip[];
  subtitles: MicrodramaSubtitleCue[];
  duckPoints: MicrodramaDuckPoint[];
  totalDurationSec: number;
  smashCutStartSec?: number;
  smashCutDurationSec?: number;
}

/**
 * Pure cinema edit planner used by Step 4's Pro Cinema Merger (and unit-tested directly without DOM/WebAudio):
 * - Trims each Flow clip to its exact shot duration (honoring TTS audio duration when synced)
 * - Places 0.25s dip-to-black ONLY on location switches (transitionOut === "dip-black")
 * - Computes real L-cut audio + subtitle carryover (0.4-1.0s) in Veo-native mode, or crisp 2-4 word kinetic cues for explainer-bold
 * - Computes continuous music-bed auto-ducking curve + optional 3.0s Smash-Cut Black Title Card for POV: Series!
 */
export function planMicrodramaMergeTimeline(
  inputs: MicrodramaMergeInputClip[],
  opts?: {
    editStyle?: EditStyle;
    dipDurationSec?: number;
    subtitleStyle?: SubtitleStyle;
    endCardStyle?: EndCardStyle;
    smashCutDurationSec?: number;
    useExternalTts?: boolean;
  },
): MicrodramaMergeTimeline {
  const editStyle: EditStyle = opts?.editStyle ?? "microdrama";
  const subtitleStyle: SubtitleStyle = opts?.subtitleStyle ?? "cinema-serif";
  const endCardStyle: EndCardStyle = opts?.endCardStyle ?? "overlay";
  const useExternalTts = Boolean(opts?.useExternalTts);
  const dipDur = Math.max(0.15, Math.min(0.5, Number(opts?.dipDurationSec) || 0.25));
  const clips: MicrodramaTimelineClip[] = [];
  const subtitles: MicrodramaSubtitleCue[] = [];
  const duckPoints: MicrodramaDuckPoint[] = [];

  let cursor = 0;
  for (let i = 0; i < inputs.length; i++) {
    const item = inputs[i];
    const seg = item.segment;
    const next = i < inputs.length - 1 ? inputs[i + 1] : undefined;
    const srcDur = Math.max(
      1.0,
      Number(item.sourceDurationSec) || (editStyle === "microdrama" ? 4.0 : seg.flowClipSec ?? 8.0),
    );
    const trimStartSec = Math.max(0, Math.min(Math.max(0, srcDur - 1.2), Number(seg.trimStartSec) || 0));
    const maxAvail = Math.max(1.0, srcDur - trimStartSec);

    const requestedDur =
      editStyle === "microdrama" || editStyle === "hybrid"
        ? clampShotDuration(
            seg.durationSec,
            editStyle,
            seg.multiShotBeats
              ? Math.min(maxAvail, 7.6)
              : seg.shotType && isValidShotType(seg.shotType)
                ? SHOT_TYPE_CATALOG[seg.shotType].defaultDurationSec
                : 3.0,
          )
        : Number(seg.durationSec) > 0
          ? Math.min(maxAvail, Number(seg.durationSec))
          : maxAvail;

    const playDurationSec = Math.round(Math.max(1.0, Math.min(maxAvail, requestedDur)) * 100) / 100;
    const isLast = i === inputs.length - 1;
    const spokenLines = seg.visualOnly
      ? []
      : (seg.voLines ?? []).filter((l) => {
          const t = clean(l.text);
          if (!t) return false;
          // Drop legacy polluted prop-initial/label codes (e.g. "K.W.", "X-9") mistakenly extracted as dialogue
          if (l.kind === "dialogue" && /^[A-Z0-9][A-Z0-9.\-_]{0,5}$/.test(t)) return false;
          return true;
        });
    const hasDialogue = spokenLines.length > 0;

    const transitionOut: ShotTransition = isLast
      ? "cut"
      : seg.transitionOut && isValidShotTransition(seg.transitionOut)
        ? seg.transitionOut
        : item.isLocationChangeAfter
          ? "dip-black"
          : hasDialogue && !useExternalTts
            ? "l-cut"
            : "cut";

    const dipBlackOutSec = !isLast && transitionOut === "dip-black" ? dipDur : 0;

    // L-cut overhang carries this clip's dialogue tail smoothly onto the next shot's reaction face
    // Disabled when useExternalTts is active because each segment has its own cleanly synced TTS track
    const nextSrcMax = next ? Math.max(1.0, Number(next.sourceDurationSec) || 4.0) : 0;
    const nextTargetDur = next
      ? editStyle === "microdrama" || editStyle === "hybrid"
        ? clampShotDuration(
            next.segment.durationSec,
            editStyle,
            next.segment.multiShotBeats ? Math.min(nextSrcMax, 7.6) : 2.8,
          )
        : nextSrcMax
      : 0;
    const remainingSrcTail = Math.max(0, srcDur - (trimStartSec + playDurationSec));
    const desiredLCut =
      !useExternalTts && transitionOut === "l-cut" && !isLast
        ? Math.max(0.35, Math.min(1.2, Number(seg.lCutTailSec) || 0.65))
        : 0;
    const lCutAudioOverhangSec =
      desiredLCut > 0 && next
        ? Math.round(Math.min(desiredLCut, Math.max(0.35, remainingSrcTail > 0 ? remainingSrcTail : desiredLCut), nextTargetDur * 0.45) * 100) / 100
        : 0;

    const startSec = Math.round(cursor * 100) / 100;
    const endSec = Math.round((startSec + playDurationSec) * 100) / 100;

    clips.push({
      id: item.id,
      index: i + 1,
      timelineStartSec: startSec,
      timelineEndSec: endSec,
      trimStartSec,
      playDurationSec,
      transitionOut,
      dipBlackOutSec,
      lCutAudioOverhangSec,
      hasDialogue,
      shotType: seg.shotType,
    });

    // Music-bed auto-ducking target for this clip
    duckPoints.push({
      timeSec: startSec,
      gainMultiplier: hasDialogue ? 0.38 : 1.0,
    });
    if (dipBlackOutSec > 0) {
      duckPoints.push({
        timeSec: Math.max(startSec, Math.round((endSec - dipBlackOutSec * 0.5) * 100) / 100),
        gainMultiplier: 0.18,
      });
    }

    // Burn-in subtitle cues (cinema-serif OR kinetic 2-4 word explainer-bold!)
    if (spokenLines.length > 0) {
      const rawOffset = Number(seg.subtitleOffsetSec);
      const defaultOnset = useExternalTts ? 0.08 : playDurationSec >= 5 ? (i === 0 ? 0.65 : 0.45) : 0.3;
      const onsetOffset = Number.isFinite(rawOffset) && rawOffset >= 0
        ? Math.min(Math.max(0, playDurationSec - 0.5), rawOffset)
        : Math.min(Math.max(0, playDurationSec - 0.5), defaultOnset);
      const subStart = Math.round((startSec + onsetOffset) * 100) / 100;
      const subEnd = Math.round((endSec + lCutAudioOverhangSec - (lCutAudioOverhangSec > 0 ? 0.05 : 0.1)) * 100) / 100;
      const totalWords = spokenLines.reduce((acc, l) => acc + Math.max(1, countWords(l.text)), 0);
      const turnGap = spokenLines.length >= 2 ? 0.22 : 0.04;
      const totalGap = turnGap * Math.max(0, spokenLines.length - 1);
      const span = Math.max(0.45, subEnd - subStart - totalGap);
      let sCursor = subStart;
      spokenLines.forEach((ln, li) => {
        const share = Math.max(1, countWords(ln.text)) / Math.max(1, totalWords);
        const cueEnd =
          li === spokenLines.length - 1
            ? subEnd
            : Math.round((sCursor + Math.max(0.55, span * share)) * 100) / 100;
        const cleanText = clean(ln.text);
        const carries = li === spokenLines.length - 1 && lCutAudioOverhangSec > 0.05;
        if (subtitleStyle === "explainer-bold") {
          const kinetic = chunkKineticSubtitleCues(cleanText, sCursor, cueEnd, 3);
          kinetic.forEach((kCue, ki) => {
            subtitles.push({
              clipId: item.id,
              startSec: kCue.startSec,
              endSec: kCue.endSec,
              lines: kCue.lines,
              rawText: kCue.text,
              speaker: ln.kind === "dialogue" ? ln.speaker : undefined,
              carriesOverCut: carries && ki === kinetic.length - 1,
            });
          });
        } else {
          subtitles.push({
            clipId: item.id,
            startSec: Math.round(sCursor * 100) / 100,
            endSec: Math.max(Math.round((sCursor + 0.35) * 100) / 100, cueEnd),
            lines: wrapSubtitleLines(cleanText, 38),
            rawText: cleanText,
            speaker: ln.kind === "dialogue" ? ln.speaker : undefined,
            carriesOverCut: carries,
          });
        }
        sCursor = cueEnd + turnGap;
      });
    }

    cursor = endSec;
  }

  const videoDurationSec = Math.round(cursor * 100) / 100;
  const smashCutDur =
    endCardStyle === "smash-cut" && videoDurationSec > 0
      ? Math.max(1.8, Math.min(5.0, Number(opts?.smashCutDurationSec) || 3.0))
      : 0;
  const totalDurationSec = Math.round((videoDurationSec + smashCutDur) * 100) / 100;

  if (smashCutDur > 0) {
    // Hard silence drop right at Smash-Cut black frame so the resonant title-card bell hits cleanly!
    duckPoints.push({
      timeSec: Math.max(0, Math.round((videoDurationSec - 0.08) * 100) / 100),
      gainMultiplier: 0.9,
    });
    duckPoints.push({
      timeSec: videoDurationSec,
      gainMultiplier: 0.001,
    });
  } else if (totalDurationSec > 0) {
    duckPoints.push({ timeSec: Math.max(0, Math.round((totalDurationSec - 2.2) * 100) / 100), gainMultiplier: 0.65 });
    duckPoints.push({ timeSec: totalDurationSec, gainMultiplier: 0.001 });
  }

  return {
    clips,
    subtitles,
    duckPoints,
    totalDurationSec,
    ...(smashCutDur > 0 ? { smashCutStartSec: videoDurationSec, smashCutDurationSec: smashCutDur } : {}),
  };
}

/** Korean/Indonesian/English microdrama pacing: natural speech pace (~2.4 words/sec). */
export const VO_WORDS_PER_SECOND = 2.4;
/** Seconds reserved for breathing room / action without speech inside one clip. */
const VO_SILENCE_MARGIN_SEC = 1.5;

export const DEFAULT_NARRATOR_VOICE = "warm, calm Indonesian narrator voice, mid-range, cinematic storytelling tone";

function clean(text: string | undefined | null): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  const t = clean(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\s]+$/, "")}…`;
}

export function countWords(text: string): number {
  const t = clean(text);
  return t ? t.split(" ").length : 0;
}

/** Maximum spoken words that comfortably fit in one clip of `durationSec` (accounting for speaker turn switches). */
export function voWordBudget(durationSec: number, extraSpeakerTurns = 0): number {
  const turnOverhead = Math.max(0, extraSpeakerTurns) * 0.85;
  const usable = Math.max(1, (Number(durationSec) || 8) - VO_SILENCE_MARGIN_SEC - turnOverhead);
  return Math.max(4, Math.floor(usable * VO_WORDS_PER_SECOND));
}

export function voBudgetStatus(
  lines: SegmentVoLine[] | undefined,
  durationSec: number,
): { words: number; budget: number; over: boolean; estSeconds: number } {
  const validLines = (lines ?? []).filter((l) => clean(l.text));
  const words = validLines.reduce((sum, l) => sum + countWords(l.text), 0);
  const extraTurns = Math.max(0, validLines.length - 1);
  const budget = voWordBudget(durationSec, extraTurns);
  return {
    words,
    budget,
    over: words > budget,
    estSeconds: Math.round((words / VO_WORDS_PER_SECOND + extraTurns * 0.7) * 10) / 10,
  };
}

const NARRATOR_LABEL_RE = /^(?:narasi|narator|narrator|vo|v\.o\.?|voice[- ]?over|suara latar)\s*(?:\(([^)]*)\))?\s*[:：]\s*(.+)$/i;
const SPEAKER_LINE_RE =
  /([A-ZÀ-Ý][\p{L}'.-]{1,20}(?:\s+[A-ZÀ-Ý][\p{L}'.-]{1,20})?)\s*(?:\(([^)]{1,40})\))?\s*[:：]\s*[“"']([^”"']{1,240})[”"']/gu;
const QUOTED_RE = /[“"]([^”"]{2,240})[”"]/g;
const NON_SPEAKER_WORDS = new Set([
  "SEGMEN",
  "ADEGAN",
  "INT",
  "EXT",
  "BENANG",
  "JUDUL",
  "NARASI",
  "NARATOR",
  "CATATAN",
]);

/**
 * Fast, offline VO extraction from one script segment.
 * Recognizes `Nama: "dialog"`, `Nama (berbisik): "dialog"`, `NARASI: ...` / `VO: ...` and bare quotes.
 */
const NON_SPOKEN_QUOTE_CONTEXT_RE =
  /(?:berukir|bertuliskan|berlabel|berjudul|bernama|berinisial|inisial|tulisan|label|tanda|catatan|aturan(?:\s+baku)?|papan|stempel|pulpen|map|kotak|kertas|layar|tombol|plakat|dinding|prasasti|kata|judul|kartu|ukiran)\s*(?:inisial|aturan|baku|teks|kata)?\s*:?\s*$/i;
const SPEAKING_VERB_BEFORE_QUOTE_RE =
  /(?:ujar(?:nya)?|kata(?:nya)?|bisik(?:nya)?|seru(?:nya)?|tanya(?:nya)?|jawab(?:nya)?|gumam(?:nya)?|teriak(?:nya)?|sahut(?:nya)?|ucap(?:nya)?|desis(?:nya)?|bentak(?:nya)?|balas(?:nya)?|berkata|berbisik|berseru|bertanya|menjawab|berteriak|bergumam)\s*[,:\-]?\s*$/i;

export function extractVoLinesFromSegment(segment: StorySegment, assets: StoryAsset[] = []): SegmentVoLine[] {
  const raw = String(segment.scriptContent ?? "").replace(/\r\n?/g, "\n");
  if (!raw.trim()) return [];
  const isMarkedVisualOnly = Boolean(segment.visualOnly) || VISUAL_ONLY_HINT_RE.test(raw);
  const characterNames = assets
    .filter((a) => a.category === "character")
    .map((a) => a.name.trim())
    .filter(Boolean);

  const lines = raw.split("\n");
  const hasExplicitNarrator = lines.some((ln) => NARRATOR_LABEL_RE.test(ln.trim().replace(/^[-*•]\s*/, "")));
  if (isMarkedVisualOnly && !hasExplicitNarrator) return [];

  const out: SegmentVoLine[] = [];
  for (const line of lines) {
    const trimmed = line.trim().replace(/^[-*•]\s*/, "");
    if (!trimmed) continue;

    const nar = trimmed.match(NARRATOR_LABEL_RE);
    if (nar) {
      const text = clean(nar[2]).replace(/^[“"']|[”"']$/g, "");
      if (text) out.push({ id: uid(), kind: "narration", delivery: clean(nar[1]) || undefined, text });
      continue;
    }
    if (isMarkedVisualOnly) continue;

    const consumed: Array<[number, number]> = [];
    for (const m of trimmed.matchAll(SPEAKER_LINE_RE)) {
      const speaker = clean(m[1]);
      if (NON_SPEAKER_WORDS.has(speaker.toUpperCase())) continue;
      const text = clean(m[3]);
      if (!text) continue;
      consumed.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
      out.push({ id: uid(), kind: "dialogue", speaker, delivery: clean(m[2]) || undefined, text });
    }

    // Bare quotes not attached to "Name:" -> skip engraved/prop labels ("K.W.", diegetic notes)
    for (const q of trimmed.matchAll(QUOTED_RE)) {
      const start = q.index ?? 0;
      if (consumed.some(([a, b]) => start >= a && start < b)) continue;
      const text = clean(q[1]);
      if (!text) continue;
      const before = trimmed.slice(0, start);
      const hasSpeakVerb = SPEAKING_VERB_BEFORE_QUOTE_RE.test(before);
      // Skip short initials/labels ("K.W.", "X", "EPISODE 1") and non-spoken engraved/note text
      if (!hasSpeakVerb && (text.length < 6 || countWords(text) < 2)) continue;
      if (!hasSpeakVerb && NON_SPOKEN_QUOTE_CONTEXT_RE.test(before)) continue;
      if (hasExplicitNarrator && !hasSpeakVerb) continue;
      const speaker =
        characterNames
          .map((n) => ({ n, at: before.toLowerCase().lastIndexOf(n.toLowerCase()) }))
          .filter((x) => x.at >= 0)
          .sort((a, b) => b.at - a.at)[0]?.n ?? undefined;
      out.push({ id: uid(), kind: "dialogue", speaker, text });
    }
  }
  return out;
}

export function extractVoForAllSegments(segments: StorySegment[], assets: StoryAsset[] = []): StorySegment[] {
  return segments.map((seg) => ({ ...seg, voLines: extractVoLinesFromSegment(seg, assets) }));
}

/** Collect unique speaker names (dialogue only) across all segments, in order of first appearance. */
export function collectSpeakers(segments: StorySegment[]): string[] {
  const seen = new Map<string, string>();
  for (const seg of segments) {
    for (const l of seg.voLines ?? []) {
      if (l.kind !== "dialogue" || !l.speaker?.trim()) continue;
      const key = l.speaker.trim().toLowerCase();
      if (!seen.has(key)) seen.set(key, l.speaker.trim());
    }
  }
  return Array.from(seen.values());
}

/** Default voice description guessed from the character asset (gender/age hints) so voices never drift. */
export function inferVoiceForCharacter(name: string, assets: StoryAsset[] = []): string {
  const asset = assets.find((a) => a.category === "character" && a.name.trim().toLowerCase() === name.trim().toLowerCase());
  const blob = `${name} ${asset?.roleInScript ?? ""} ${asset?.visualDesc ?? ""}`.toLowerCase();
  const female = /(wanita|perempuan|gadis|ibu|nenek|woman|girl|female|she\b|her\b|mbak|nona|putri)/.test(blob);
  const elder = /(kakek|nenek|tua|lansia|elder|old man|old woman|aged|uban)/.test(blob);
  const child = /(anak|bocah|child|kid|little)/.test(blob);
  const teen = /(remaja|teen|siswa|siswi|pelajar)/.test(blob);
  const age = child ? "child" : teen ? "teenage" : elder ? "elderly" : "adult";
  const gender = female ? "female" : "male";
  const tone = elder ? "slightly raspy, slow" : child ? "bright, high-pitched" : female ? "clear, expressive" : "natural, grounded";
  return `${age} ${gender} Indonesian voice, ${tone}`;
}

/** Ensures every speaker has a locked voice entry, preserving user edits. */
export function reconcileVoiceCast(
  segments: StorySegment[],
  assets: StoryAsset[],
  current: VoiceCastEntry[] = [],
): VoiceCastEntry[] {
  const byKey = new Map(current.map((v) => [v.name.trim().toLowerCase(), v]));
  const names = collectSpeakers(segments);
  const result: VoiceCastEntry[] = names.map(
    (name) => byKey.get(name.toLowerCase()) ?? { name, voice: inferVoiceForCharacter(name, assets) },
  );
  // keep manually added voices that no longer speak (user may re-add lines later)
  for (const v of current) {
    if (!result.some((r) => r.name.trim().toLowerCase() === v.name.trim().toLowerCase())) result.push(v);
  }
  return result;
}

export function buildVoExtractionPrompt(params: {
  projectName: string;
  segments: StorySegment[];
  assets: StoryAsset[];
  durationSec?: number;
  storySpine?: string;
  genre?: StoryGenre;
  genreLabel?: string;
  editStyle?: EditStyle;
}): { system: string; prompt: string } {
  const isMicrodrama = params.editStyle === "microdrama";
  const isHybrid = params.editStyle === "hybrid";
  const budget = voWordBudget(params.durationSec ?? (isMicrodrama ? 4 : 8));
  const genreRule = getGenreRulebook(params.genre);
  const isPov = isSecondPersonPovGenre(params.genre);
  const isPovExplainer = params.genre === "pov-explainer";
  const isPovSeries = params.genre === "pov-series";
  const isNarratorLed = genreRule.voiceBalance === "narrator-heavy";
  const totalSegs = Math.max(1, params.segments.length);
  const chars = params.assets
    .filter((a) => a.category === "character")
    .map((a) => `- ${a.name}: ${clip(a.visualDesc || a.roleInScript, 120)}`)
    .join("\n");
  const segText = params.segments
    .map(
      (s) =>
        `SEGMEN ${s.index}${s.visualOnly ? " [VISUAL ONLY - TANPA DIALOG]" : s.suspenseHold ? " [LONG HOLD 8s]" : isHybrid && !isPov && (s.flowClipSec ?? 8) === 8 ? " [8s MULTI-SHOT DIALOG]" : ""} — ${s.title}${s.locationHint ? ` | ${s.locationHint}` : ""}\n${s.scriptContent.trim()}`,
    )
    .join("\n\n");
  return {
    system: isPov
      ? `Kamu adalah VO Narrator Script Director untuk serial ${genreRule.label}. Tugasmu menghasilkan 100% narasi orang ke-2 ("Kamu...") yang alami, tajam, ritmis untuk dibacakan oleh 1 suara TTS Narator tunggal (0% dialog karakter, 0% lip-sync). Jawab HANYA JSON valid tanpa penjelasan.`
      : "Kamu adalah Dialogue, Narrative Continuity & Voice-Over Director untuk microdrama AI (Google Flow / Veo). Tugasmu menjaga 1 POV suara yang KONSISTEN di seluruh segmen (jangan gonta-ganti narator acak!), membentuk SATU BENANG MERAH CERITA sebab-akibat yang tajam, singkat, dan pas di tiap klip video. Jawab HANYA JSON valid tanpa penjelasan.",
    prompt: [
      `Proyek: ${params.projectName}${params.genreLabel ? ` (Tema: ${params.genreLabel})` : ""}`,
      params.storySpine?.trim() ? `BENANG MERAH CERITA UTUH (WAJIB TERASA DARI KLIP 1 SAMPAI KLIP ${totalSegs}):\n${params.storySpine.trim()}` : "",
      chars ? `Karakter:\n${chars}` : "",
      `Naskah per segmen (${totalSegs} segmen):\n${segText}`,
      "",
      "ATURAN KETAT RANTAI CERITA & VO:",
      isPovExplainer
        ? "1. MODE POV: EXPLAINER (TANGGA DOMINO ~150 WPM): Setiap segmen = 1 kalimat narasi santai lugas orang ke-2 ('Kamu...') sepanjang 8–15 kata memakai penghubung domino ('Kalau kamu...', 'Tapi...', 'Jadi...', 'Sekarang...', 'Selamat, kamu baru saja...') agar ritme cepat, asyik, dan enak dipecah subtitle 2–4 kata!"
        : isPovSeries
          ? "1. MODE POV: SERIES (NARATOR BATIN ~120 WPM): Setiap segmen ber-narasi = 1 kalimat batin tenang-mencekam orang ke-2 ('Kamu...') sepanjang 6–13 kata dengan jeda natural; segmen `[VISUAL ONLY]` atau momen sunyi hening wajib dikembalikan `lines: []` agar foley & ketegangan bernapas!"
          : isHybrid
            ? "1. MODE HYBRID ADAPTIVE: Untuk segmen `[8s MULTI-SHOT DIALOG]`, boleh berisi 1–2 baris dialog tektokan 2 arah (TOTAL MAKS 11–13 kata — sekitar 5–6 kata per tokoh — agar kedua kalimat selesai 100% utuh sebelum klip berakhir dan TIDAK terpotong di tengah kalimat!). Untuk segmen 4 detik / reaksi singkat, maks 7 kata."
            : `1. Setiap segmen = 1 klip ${params.durationSec ?? (isMicrodrama ? 4 : 8)} detik. TOTAL kata yang diucapkan per segmen berdialog MAKSIMAL ${isMicrodrama ? Math.min(12, Math.max(8, budget)) : budget} kata agar tidak terpotong oleh Veo.`,
      `2. RANTAI SEBAB-AKIBAT (${totalSegs} SEGMEN): Ucapan di Segmen N+1 wajib merespons/melanjutkan langsung Segmen N hingga klimaks dan payoff/hook di Segmen ${totalSegs}!`,
      isPov
        ? "3. 100% NARATOR TUNGGAL (0% DIALOG LIP-SYNC): SEMUA baris wajib memakai `kind: \"narration\"` dalam sudut pandang 'Kamu...'. DILARANG membuat baris `kind: \"dialogue\"` agar visual Veo fokus 100% animasi & tactile foley tanpa lip-sync!"
        : isMicrodrama || isHybrid
          ? "3. HORMATI SHOT VISUAL-ONLY (JANGAN PAKSA DIALOG DI SEMUA SHOT!): Untuk segmen bertanda `[VISUAL ONLY]` atau segmen montase/insert/reaksi diam tanpa dialog di naskah, kembalikan `lines: []` kosong agar cerita punya ruang bernapas (~30% durasi tanpa bicara)!"
          : "3. Pertahankan dialog inti dari naskah (padatkan bila terlalu panjang) dalam bahasa Indonesia lisan yang hidup, konkret, dan alami (buang kalimat puitis abstrak).",
      isPov
        ? `4. TONE SUARA: ${isPovExplainer ? "Brisk, curious, friendly casual Indonesian narrator (~150 WPM) with punchy inflection." : "Calm, intimate, suspenseful Indonesian inner-voice narrator (~120 WPM) with cinematic pauses."}`
        : isNarratorLed
          ? "4. KONSISTENSI SUARA DOKUMENTER: Gunakan 1 suara Narator (`kind: \"narration\"`) yang konsisten sepanjang seluruh klip (pakai `kind: \"dialogue\"` hanya saat tokoh benar-benar berucap di naskah)."
          : "4. SATU POV SUARA MICRODRAMA (DILARANG NARATOR ACAK!): Gunakan HANYA dialog langsung antar tokoh (`kind: \"dialogue\"`). DILARANG KERAS menyelipkan baris `kind: \"narration\"` di tengah adegan kecuali naskah pengguna secara eksplisit menulis label `Narator:` — mencampur narator acak membuat Veo gonta-ganti suara wanita/pria tiap klip!",
      "5. Nama speaker WAJIB persis sama dengan nama karakter di atas. Jangan menambah tokoh baru.",
      "6. delivery = cara bicara singkat & spesifik (mis. \"santai antusias\", \"tenang mencekam\", \"berbisik waspada\", \"tegas menekan\").",
      "7. Kunci warna suara unik tiap karakter / narator dalam bahasa Inggris singkat agar IDENTIK di SEMUA klip.",
      "8. Isi juga `continuityNotes` (1 kalimat bahasa Inggris padat, maks 28 kata) mengunci cuaca, pencahayaan, warna ruang/diorama, kostum ikonik, dan benda benang merah agar semua klip seragam.",
      "",
      "FORMAT JSON:",
      isNarratorLed
        ? '{"narratorVoice":"warm authoritative adult Indonesian narrator voice","continuityNotes":"Steady warm light, consistent diorama stage and key prop across all clips","voices":[],"segments":[{"index":1,"lines":[{"kind":"narration","delivery":"santai penasaran","text":"Kalau kamu mencoba..."}]}]}'
        : '{"narratorVoice":"adult Indonesian voice matching protagonist tone","continuityNotes":"Steady warm daylight, iconic white shirt and maroon tie uniform across all clips","voices":[{"name":"Nama","voice":"young adult male Indonesian voice, tense, clear"}],"segments":[{"index":1,"lines":[{"kind":"dialogue","speaker":"Nama","delivery":"pelan menekan","text":"..."}]},{"index":2,"lines":[]}]}',
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function parseVoExtractionResponse(
  text: string,
  segments: StorySegment[],
): { segments: StorySegment[]; voices: VoiceCastEntry[]; narratorVoice?: string; continuityNotes?: string } | null {
  const rawText = String(text ?? "").replace(/```(?:json)?/gi, "");
  const start = rawText.indexOf("{");
  const end = rawText.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: unknown;
  try {
    data = JSON.parse(rawText.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const obj = data as {
    narratorVoice?: unknown;
    continuityNotes?: unknown;
    voices?: Array<{ name?: unknown; voice?: unknown }>;
    segments?: Array<{ index?: unknown; lines?: Array<Record<string, unknown>> }>;
  };
  const segMap = new Map<number, SegmentVoLine[]>();
  for (const s of Array.isArray(obj.segments) ? obj.segments : []) {
    const idx = Number(s?.index);
    if (!Number.isFinite(idx)) continue;
    const lines: SegmentVoLine[] = (Array.isArray(s.lines) ? s.lines : [])
      .map((l) => {
        const t = clean(String(l?.text ?? ""));
        if (!t) return null;
        const kind = String(l?.kind ?? "").toLowerCase().startsWith("narr") ? "narration" : "dialogue";
        const speaker = clean(String(l?.speaker ?? "")) || undefined;
        const delivery = clean(String(l?.delivery ?? "")) || undefined;
        return { id: uid(), kind, speaker: kind === "dialogue" ? speaker : undefined, delivery, text: t } as SegmentVoLine;
      })
      .filter((x): x is SegmentVoLine => Boolean(x));
    segMap.set(idx, lines);
  }
  if (segMap.size === 0) return null;
  const nextSegments = segments.map((seg) => (segMap.has(seg.index) ? { ...seg, voLines: segMap.get(seg.index) } : seg));
  const voices: VoiceCastEntry[] = (Array.isArray(obj.voices) ? obj.voices : [])
    .map((v) => ({ name: clean(String(v?.name ?? "")), voice: clean(String(v?.voice ?? "")) }))
    .filter((v) => v.name && v.voice);
  const narratorVoice = clean(String(obj.narratorVoice ?? "")) || undefined;
  const continuityNotes = clean(String(obj.continuityNotes ?? "")) || undefined;
  return { segments: nextSegments, voices, narratorVoice, continuityNotes };
}

// ---------------------------------------------------------------------------
// Continuity Bible + optimized Flow Ingredients prompt
// ---------------------------------------------------------------------------

const TIME_OF_DAY_RULES: Array<[RegExp, string]> = [
  [/(subuh|fajar|dawn|sunrise)/i, "dawn, soft cool blue light with warm sunrise rim"],
  [/(pagi|morning)/i, "morning, soft warm daylight"],
  [/(siang|noon|midday|day\b)/i, "daytime, bright natural sunlight"],
  [/(sore|senja|petang|dusk|sunset|golden hour)/i, "dusk, warm golden-orange low sun"],
  [/(malam|tengah malam|night|midnight)/i, "night, low-key moody lighting with practical light sources"],
];

export function detectTimeOfDay(text: string): string | undefined {
  for (const [re, label] of TIME_OF_DAY_RULES) if (re.test(text)) return label;
  return undefined;
}

const LOCATION_SUBAREA_NOISE = new Set([
  "int",
  "ext",
  "di",
  "ke",
  "dari",
  "dalam",
  "luar",
  "sudut",
  "dekat",
  "depan",
  "belakang",
  "sisi",
  "area",
  "bagian",
  "tepi",
  "ujung",
  "sekitar",
  "tengah",
  "pintu",
  "meja",
  "jendela",
  "lantai",
  "kursi",
  "samping",
  "atas",
  "bawah",
  "interior",
  "exterior",
  "inside",
  "outside",
  "corner",
  "near",
  "by",
  "the",
  "of",
  "at",
  "in",
  "hujan",
  "gerimis",
  "kabut",
  "badai",
  "cerah",
  "mendung",
  "gelap",
  "rain",
  "rainy",
  "fog",
  "storm",
  "dark",
  "subuh",
  "fajar",
  "pagi",
  "siang",
  "sore",
  "senja",
  "petang",
  "malam",
  "dawn",
  "morning",
  "day",
  "dusk",
  "night",
  "midnight",
]);

function normalizeLocation(hint: string): string {
  return clean(hint)
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(int|ext)\.?\s*/g, "")
    .replace(/[-–—]\s*(hujan|gerimis|kabut|badai|cerah|subuh|fajar|pagi|siang|sore|senja|petang|malam|tengah malam|dawn|morning|day|dusk|night|midnight|rain).*$/i, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function locationCoreTokens(hint: string): string[] {
  const norm = normalizeLocation(hint);
  if (!norm) return [];
  const raw = norm.split(" ").filter((w) => w.length >= 2);
  const filtered = raw.filter((w) => !LOCATION_SUBAREA_NOISE.has(w));
  return filtered.length > 0 ? filtered : raw;
}

export function isSameLocationHint(hintA?: string, hintB?: string): boolean {
  const la = normalizeLocation(hintA ?? "");
  const lb = normalizeLocation(hintB ?? "");
  if (!la || !lb) return false;
  if (la === lb) return true;
  const ta = locationCoreTokens(hintA ?? "");
  const tb = locationCoreTokens(hintB ?? "");
  if (ta.length === 0 || tb.length === 0) return false;
  const setA = new Set(ta);
  const setB = new Set(tb);
  let overlap = 0;
  for (const tok of setA) if (setB.has(tok)) overlap += 1;
  const minSize = Math.min(setA.size, setB.size);
  // Treat as same location if the shorter location's core tokens substantially match
  // (e.g., "INT. GUDANG TUA - MALAM" vs "INT. SUDUT GUDANG TUA (DEKAT MEJA) - HUJAN MALAM").
  return overlap === minSize || (minSize >= 2 && overlap / minSize >= 0.65);
}

export function isSameLocation(a?: StorySegment, b?: StorySegment): boolean {
  if (!a || !b) return false;
  return isSameLocationHint(a.locationHint, b.locationHint);
}

/** Counts distinct physical locations across segments using smart location matching. */
export function countDistinctLocations(segments: StorySegment[]): {
  count: number;
  missingCount: number;
  relayPairs: number;
  labels: string[];
} {
  const groups: string[] = [];
  let missingCount = 0;
  let relayPairs = 0;
  for (let i = 0; i < segments.length; i++) {
    const hint = clean(segments[i].locationHint);
    if (i > 0 && isSameLocation(segments[i - 1], segments[i])) {
      relayPairs += 1;
    }
    if (!hint) {
      missingCount += 1;
      continue;
    }
    if (!groups.some((g) => isSameLocationHint(g, hint))) {
      groups.push(hint);
    }
  }
  return { count: groups.length, missingCount, relayPairs, labels: groups };
}

/** Resolves time-of-day per segment, inheriting from the previous segment when unspecified. */
export function resolveSegmentTimesOfDay(segments: StorySegment[]): Array<string | undefined> {
  let last: string | undefined;
  return segments.map((s) => {
    last = detectTimeOfDay(`${s.locationHint} ${s.title}`) ?? last;
    return last;
  });
}

function sentences(text: string): string[] {
  return clean(text)
    .split(/(?<=[.!?…])\s+/)
    .map((s) => clean(s))
    .filter(Boolean);
}

const INLINE_NARRATOR_RE =
  /(?:^|\s)(?:narasi|narator|narrator|vo|v\.o\.?|voice[- ]?over|suara latar)\s*(?:\([^)]*\))?\s*[:：][^\n.!?]+[.!?…]?/gi;
const LONG_QUOTED_RE = /[“"]([^”"]{10,240})[”"]/g;

/** Strips spoken dialogue & narrator VO from script prose so visual beats describe pure physical action. */
function stripSpokenText(text: string): string {
  return clean(
    String(text ?? "")
      .split(/\r?\n/)
      .filter((ln) => !NARRATOR_LABEL_RE.test(ln.trim()))
      .join(" ")
      .replace(INLINE_NARRATOR_RE, " ")
      .replace(SPEAKER_LINE_RE, " ")
      .replace(LONG_QUOTED_RE, " "),
  );
}

export function buildVisualBeats(segment: StorySegment, maxBeats = 3): string[] {
  const action = stripSpokenText(segment.scriptContent || segment.title);
  const parts = sentences(action);
  if (parts.length === 0) return [clean(segment.title)];
  if (parts.length <= maxBeats) return parts;
  // merge extra sentences into the last beat buckets to keep chronological order intact
  const per = Math.ceil(parts.length / maxBeats);
  const beats: string[] = [];
  for (let i = 0; i < parts.length; i += per) beats.push(parts.slice(i, i + per).join(" "));
  return beats.slice(0, maxBeats);
}

export interface ContinuityCastMember {
  name: string;
  look: string;
}

function clipClean(text: string, max: number): string {
  const t = clean(text);
  if (t.length <= max) return t.replace(/[;,\s]+$/, "");
  const cut = t.slice(0, max);
  const clauseBreak = Math.max(cut.lastIndexOf(";"), cut.lastIndexOf(","), cut.lastIndexOf("."));
  let out =
    clauseBreak > max * 0.4
      ? cut.slice(0, clauseBreak)
      : (() => {
          const lastSpace = cut.lastIndexOf(" ");
          return lastSpace > max * 0.45 ? cut.slice(0, lastSpace) : cut;
        })();
  out = out
    .replace(/[,;:\s]+$/, "")
    .replace(/\s+\b(?:with|in|on|of|and|or|the|a|an|at|by|for|to|from|his|her|their|wearing|holding)$/i, "")
    .replace(/[,;:\s]+$/, "");
  return out;
}

/** Compacts a character visualDesc while ALWAYS preserving hair & signature outfit (`wearing ...`) cues so Veo never invents random clothes. */
function compactCharacterLook(raw: string, max = 104): string {
  const normalized = clean(raw)
    .replace(/,?\s*(?:clean architectural cutaway|handcrafted claymation|soft natural studio daylight|dramatic warm practical tungsten|subtle depth of field)[^.;]*/gi, "")
    .replace(/[,;:\s]+$/, "");
  if (!normalized) return "";
  if (normalized.length <= max) return normalized;
  const clauses = normalized.split(/\s*,\s*/).filter(Boolean);
  if (clauses.length >= 2) {
    const decadeMap: Record<string, string> = {
      twenties: "20s",
      thirties: "30s",
      forties: "40s",
      fifties: "50s",
      sixties: "60s",
    };
    const compactId = (s: string) =>
      clean(
        s.replace(
          /\s+in\s+(?:her|his|their)\s+(early|mid|late)\s+(twenties|thirties|forties|fifties|sixties)/i,
          (_, p1: string, p2: string) => ` (${p1.toLowerCase()} ${decadeMap[p2.toLowerCase()] || p2})`,
        ),
      );
    const compactOutfit = (s: string) =>
      clean(
        s
          .replace(/\s+(?:over|paired with|with matching)\s+[^,;]+$/i, "")
          .replace(/\bwearing\s+(?:a|an)\s+/i, "wearing "),
      );
    const first = compactId(clauses[0]);
    const outfitIdx = clauses.findIndex((c, idx) => idx > 0 && /\b(?:wearing|shirt|flannel|jacket|blazer|hoodie|vest|coat|sweater|dress|scarf|kebaya|uniform)\b/i.test(c));
    const hairIdx = clauses.findIndex((c, idx) => idx > 0 && idx !== outfitIdx && /\b(?:hair|ponytail|braid|hijab|bun|mustache|beard|glasses)\b/i.test(c));
    const picked = [first];
    if (hairIdx > 0) picked.push(clauses[hairIdx]);
    if (outfitIdx > 0) picked.push(compactOutfit(clauses[outfitIdx]));
    const joined = picked.join(", ");
    if (joined.length <= max) return joined;
    // Allocate balanced budgets across identity + hair + primary outfit so none of the three vanish
    if (hairIdx > 0 && outfitIdx > 0) {
      const idPart = clipClean(first, Math.min(30, Math.round(max * 0.29)));
      const hairPart = clipClean(clauses[hairIdx], Math.min(20, Math.round(max * 0.2)));
      const outfitBudget = Math.max(46, max - idPart.length - hairPart.length - 4);
      const outfitPart = clipClean(compactOutfit(clauses[outfitIdx]), outfitBudget);
      return clipClean(`${idPart}, ${hairPart}, ${outfitPart}`, max);
    }
    if (outfitIdx > 0) {
      const idPart = clipClean(first, 34);
      const outfitPart = clipClean(compactOutfit(clauses[outfitIdx]), Math.max(46, max - idPart.length - 2));
      return clipClean(`${idPart}, ${outfitPart}`, max);
    }
  }
  return clipClean(normalized, max);
}

export function buildContinuityCast(assets: StoryAsset[]): ContinuityCastMember[] {
  const chars = assets.filter((a) => a.category === "character");
  const approved = chars.filter((a) => a.approved);
  const pool = approved.length > 0 ? approved : chars;
  return [...pool]
    .sort((a, b) => Number(Boolean(b.isAnchor)) - Number(Boolean(a.isAnchor)))
    .slice(0, 4)
    .map((a) => ({ name: a.name.trim(), look: compactCharacterLook(a.visualDesc || a.roleInScript || "", 104) }));
}

/** Compact global film bible repeated verbatim across clips without crowding out scene action. */
export function buildContinuityBible(sb: StoryboardData, opts?: { omitCast?: boolean }): string {
  const medium = detectVisualMedium(sb.visualStyle);
  const cast = opts?.omitCast ? [] : buildContinuityCast(sb.assets ?? []);
  const castText = cast.length
    ? cast
        .map((c) => {
          const look = c.look ? adaptCharacterDescForMedium(c.look, sb.visualStyle) : "";
          return `${c.name}${look ? ` (${look})` : ""}`;
        })
        .join("; ")
    : "";
  const styleText = clipClean(sb.visualStyle || "cinematic", medium === "clay-stopmotion" ? 130 : 90);
  const mediumLock =
    medium === "clay-stopmotion"
      ? "handcrafted matte plasticine claymation puppet figures ONLY (NEVER live-action human actors or realistic skin)"
      : medium === "miniature-diorama"
        ? "tactile miniature diorama & stylized figures ONLY (NEVER live-action actors)"
        : medium === "illustrated-2d"
          ? "consistent linework, shading, color palette & lighting"
          : "35mm lens, identical lighting & color grade";
  const parts = [
    `CONTINUITY LOCK: ${styleText}, ${sb.aspectRatio === "9:16" ? "9:16 vertical" : "16:9 widescreen"}, ${mediumLock}.`,
    sb.genre === "history" ? "Strict historical period accuracy, zero modern anachronisms." : "",
    sb.genre === "pov-series" && clean(sb.seriesWorldRule)
      ? `World Rule: ${clipClean(sb.seriesWorldRule ?? "", 100)}.`
      : "",
    castText ? `Cast: ${castText}.` : "",
    clean(sb.continuityNotes) ? `Rules: ${clipClean(sb.continuityNotes ?? "", 140)}.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

function voiceFor(name: string | undefined, cast: VoiceCastEntry[]): string | undefined {
  if (!name) return undefined;
  return cast.find((v) => v.name.trim().toLowerCase() === name.trim().toLowerCase())?.voice;
}

/** Converts VO lines into Veo-native audio directions (Indonesian speech, locked turn-by-turn speaker voices). */
export function buildVoAudioDirections(
  lines: SegmentVoLine[],
  cast: VoiceCastEntry[] = [],
  narratorVoice?: string,
  durationSec?: number,
): string[] {
  const valid = lines.filter((l) => clean(l.text));
  const dialogueCount = valid.filter((l) => l.kind === "dialogue").length;
  const multiTurn = dialogueCount >= 2;
  const totalDur = Math.max(4, Number(durationSec) || 8);
  const turnSpan = Math.round((totalDur / Math.max(1, valid.length)) * 10) / 10;

  return valid.map((l, idx) => {
    const delivery = clean(l.delivery);
    if (l.kind === "narration") {
      return `Narrator VO (${clipClean(clean(narratorVoice) || DEFAULT_NARRATOR_VOICE, 65)}) says in Indonesian${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
    }
    const voice = voiceFor(l.speaker, cast);
    const speakerName = l.speaker?.trim() || "Character";
    const who = `${speakerName}${voice ? ` (${clipClean(voice, 60)})` : ""}`;
    if (multiTurn) {
      const t0 = Math.round(idx * turnSpan * 10) / 10;
      const t1 = idx === valid.length - 1 ? totalDur : Math.round((idx + 1) * turnSpan * 10) / 10;
      return `Turn ${idx + 1} [${t0}-${t1}s, on ${speakerName}]: ONLY ${who} says in Indonesian${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
    }
    return `${who} says in Indonesian with natural lip-sync${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
  });
}

export function arcRoleForSegment(index: number, total: number, genre?: StoryGenre): string {
  const roles = getGenreRulebook(genre).flowArcRoles;
  if (total >= 4 && index === total) {
    return roles[4];
  }
  if (total >= 4 && index === total - 1) {
    return roles[3];
  }
  if (total >= 5 && index === total - 2) {
    return roles[2];
  }
  if (index === 1) {
    return roles[0];
  }
  return roles[1];
}

const CLIP_SHOT_PROGRESSION = [
  "Dynamic Medium-Wide Opening (establish action & space immediately)",
  "Active Tracking / Over-the-Shoulder Medium (escalate motion & prop interaction)",
  "Tight Medium Close-Up (heighten tension, reaction, or proof detail)",
  "Dramatic Low/High Angle or Intense Close-Up Climax (peak energy)",
  "Expressive Close-Up / Revealing Pull-Back Payoff (lock twist & final emotion)",
] as const;

export function shotProgressionHint(index: number, total: number): string {
  if (total <= 1) return CLIP_SHOT_PROGRESSION[0];
  if (index === total) return CLIP_SHOT_PROGRESSION[4];
  const slot = Math.min(3, Math.max(0, index - 1));
  return CLIP_SHOT_PROGRESSION[slot];
}

export interface FlowIngredientRef {
  category: StoryAsset["category"];
  name: string;
  desc: string;
}

const CATEGORY_EN: Record<StoryAsset["category"], string> = {
  character: "Character",
  location: "Location",
  prop: "Prop",
};

/**
 * Compiles a lean, front-loaded Google Flow / Veo 3.1 prompt (~140-220 words) for ONE segment clip.
 * Order optimized for Veo attention:
 *   1. Reference mode anchor (short names only — no repeated portrait bios or doubled startPose!)
 *   2. Single-take concrete physical choreography (startPose -> actionPrompt -> endPose)
 *   3. Spoken Indonesian VO/dialogue (Veo-native mode) OR zero-speech tactile foley SFX ONLY (tts-external mode!)
 *   4. Compact Continuity Bible + anti-drift guardrails
 */
export function buildFlowIngredientsPrompt(params: {
  sb: StoryboardData;
  segment: StorySegment;
  prevSegment?: StorySegment;
  nextSegment?: StorySegment;
  totalSegments: number;
  ingredients: FlowIngredientRef[];
  durationSec: number;
  timeOfDay?: string;
  /** "relay-frame" = Clip 2..N using previous clip's exact last MP4 frame as Start Frame (Frames to Video). */
  deliveryMode?: "ingredients" | "relay-frame";
  /** Optional legacy storyboard beats (from old projects with panels). */
  legacyBeats?: Array<{ shot: string; visual: string; dialogue?: string }>;
}): string {
  const { sb, segment, prevSegment, totalSegments, ingredients, durationSec, timeOfDay } = params;
  const deliveryMode = params.deliveryMode ?? "ingredients";
  const lines: string[] = [];
  const total = Math.max(1, totalSegments);
  const location = clean(segment.locationHint);
  const shot = segment.flowShot;
  const hasDirectedShot = Boolean(shot && clean(shot.actionPrompt));

  // 1. Short visual anchor line + compact Character Appearance/Wardrobe lock (skipped ONLY for pure hands/prop insert-macro shots!)
  const shotMeta = segment.shotType && isValidShotType(segment.shotType) ? SHOT_TYPE_CATALOG[segment.shotType] : undefined;
  const skipCharLock = shotMeta?.id === "insert-macro";
  const charIngredients = ingredients.filter((ing) => ing.category === "character");
  const visualMedium = detectVisualMedium(sb.visualStyle);
  const castLookLocks = skipCharLock
    ? ""
    : (
        charIngredients.length > 0
          ? charIngredients.slice(0, 2).map((c) => ({ name: c.name, look: compactCharacterLook(c.desc, 124) }))
          : buildContinuityCast(sb.assets ?? [])
              .slice(0, 2)
              .map((c) => ({ name: c.name, look: compactCharacterLook(c.look, 124) }))
      )
        .filter((c) => c.name && c.look)
        .map((c) => `${c.name} (${adaptCharacterDescForMedium(c.look, sb.visualStyle)})`)
        .join("; ");

  const isMultiShot = Boolean(segment.multiShotBeats && durationSec >= 6);
  const isPovGenre = isSecondPersonPovGenre(sb.genre);
  const mediumFrontLock =
    visualMedium === "clay-stopmotion"
      ? " STRICT CLAYMATION LOCK: 100% handcrafted matte plasticine clay stop-motion puppet figurines ONLY (sculpted clay faces, clay hands, subtle fingerprint texture, miniature knit/felt clothes — NEVER morph into real live-action humans)."
      : visualMedium === "illustrated-2d"
        ? " Keep stylized animated/illustrated medium (no live-action)."
        : visualMedium === "miniature-diorama"
          ? " Keep tactile miniature diorama scale & stylized figures (no full-size live-action humans)."
          : "";
  const relayCameraCue = (type?: ShotType): string => {
    switch (type) {
      case "insert-macro":
        return "Smooth continuous camera push-in directly from the attached starting frame toward the tactile hand/prop/mechanism detail (ZERO jump cut, ZERO angle reset).";
      case "establishing-aerial":
        return "Smooth continuous camera pull-back or slow crane glide directly from the attached starting frame to reveal the broader evolving stage/room (ZERO jump cut).";
      case "tracking-action":
        return "Smooth continuous tracking camera glide directly from the attached starting frame following the next physical movement (ZERO jump cut).";
      case "reaction-cu":
        return "Smooth continuous camera push-in directly from the attached starting frame onto the subject's silent expression (ZERO jump cut).";
      case "end-hook":
        return "Slow deliberate continuous push-in directly from the attached starting frame holding peak cliffhanger tension (ZERO jump cut).";
      default:
        return "Smooth continuous camera motion evolving directly from the exact attached starting frame (ZERO jump cut, ZERO scene reset).";
    }
  };
  const shotFramingPrefix = shotMeta
    ? isMultiShot
      ? `Multi-shot mini-scene (${durationSec}s, 2 clean speaker-locked shot-reverse-shot cuts, identical faces, outfits & lighting across cuts): `
      : deliveryMode === "relay-frame"
        ? `${relayCameraCue(shotMeta.id)} `
        : `Shot grammar (${shotMeta.id}): ${shotMeta.cameraDirective}. `
    : "";

  const identityNoun =
    visualMedium === "clay-stopmotion"
      ? "identical sculpted matte clay puppet faces, miniature outfits, stop-motion set, lighting & claymation style"
      : "identical faces, outfits, stage/room, lighting & style";

  if (deliveryMode === "relay-frame") {
    const startCueText =
      (hasDirectedShot && clean(shot?.startPose)) ||
      (prevSegment?.flowShot?.endPose ? clean(prevSegment.flowShot.endPose) : "");
    const startCue = startCueText ? ` (${startCueText.replace(/\.$/, "")})` : "";
    const povStageLock = isPovGenre
      ? " Preserve every previously built layer, object position, material texture, lighting & camera continuity from the attached starting frame while smoothly evolving only the next physical change."
      : "";
    lines.push(
      `Continue seamlessly in ${isMultiShot ? `a cohesive ${durationSec}-second multi-shot sequence` : `one unbroken ${durationSec}-second shot`} from the attached final frame of the previous clip${startCue}, ${identityNoun}.${mediumFrontLock}${povStageLock}${shotFramingPrefix ? ` ${shotFramingPrefix.trim()}` : ""}${castLookLocks ? ` Character lock: ${castLookLocks}.` : ""}`,
    );
  } else if (ingredients.length > 0) {
    const refNames = ingredients
      .map((ing) => `${CATEGORY_EN[ing.category] || "Ref"}: ${ing.name}`)
      .join(", ");
    lines.push(
      `Use the ${ingredients.length} attached ingredient reference image${ingredients.length > 1 ? "s" : ""} (${refNames}) in ${isMultiShot ? `a cohesive ${durationSec}-second multi-shot mini-scene` : `one unbroken ${durationSec}-second shot`}.${mediumFrontLock}${shotFramingPrefix ? ` ${shotFramingPrefix.trim()}` : ""}${castLookLocks ? ` Character lock: ${castLookLocks}.` : ""}`,
    );
  } else {
    lines.push(
      `Render ${isMultiShot ? `a cohesive ${durationSec}-second multi-shot mini-scene` : `one unbroken ${durationSec}-second shot`} with ${identityNoun}.${mediumFrontLock}${shotFramingPrefix ? ` ${shotFramingPrefix.trim()}` : ""}${castLookLocks ? ` Character lock: ${castLookLocks}.` : ""}`,
    );
  }

  // 2. Scene bridge + Front-loaded single-take physical choreography (continuous living motion, zero frozen posing!)
  if (hasDirectedShot && shot) {
    if (prevSegment && deliveryMode !== "relay-frame" && !isSameLocation(prevSegment, segment) && sb.genre !== "pov-explainer") {
      lines.push(
        `Continuity from previous clip: identical faces, outfits, and art style entering ${location || segment.title}.`,
      );
    } else if (prevSegment && deliveryMode !== "relay-frame" && isSameLocation(prevSegment, segment)) {
      const prevState = prevSegment.flowShot?.endPose ? clipClean(prevSegment.flowShot.endPose, 95) : "";
      lines.push(
        `Same-room continuous cut from previous shot${prevState ? ` (${prevState})` : ""}: keep exact seated/standing positions, open props, room layout & lighting (ZERO teleporting).`,
      );
    }
    const startPart =
      deliveryMode !== "relay-frame" && clean(shot.startPose)
        ? `Starts mid-motion: ${clean(shot.startPose).replace(/\.$/, "")}.`
        : "";
    const actionPart = clean(shot.actionPrompt).replace(/\.?$/, ".");
    const endPart = clean(shot.endPose)
      ? `Continuous motion ending on: ${clean(shot.endPose).replace(/\.$/, "")}.`
      : params.nextSegment
        ? `Continuous motion through second ${durationSec} for seamless handoff.`
        : "Finish on a crisp emotional payoff beat.";
    lines.push([startPart, actionPart, endPart].filter(Boolean).join(" "));
  } else {
    if (prevSegment) {
      const prevAnchor = prevSegment.flowShot?.endPose
        ? clipClean(prevSegment.flowShot.endPose, 110)
        : clipClean(buildVisualBeats(prevSegment, 2).slice(-1)[0] || prevSegment.title, 100);
      lines.push(
        deliveryMode === "relay-frame" || sb.genre === "pov-explainer" || isSameLocation(prevSegment, segment)
          ? `Direct continuation: this clip starts at the exact moment and visual state where the previous clip ended (${prevAnchor}), preserving all existing layers, room, lighting, positions, and outfits.`
          : `Continuity from previous clip: keep identical faces, outfits, and art style as the story moves into ${location || segment.title}.`,
      );
    }

    if (params.legacyBeats && params.legacyBeats.length > 0) {
      const count = params.legacyBeats.length;
      const beatLine = params.legacyBeats
        .map((b, i) => {
          const t0 = Math.floor((i * durationSec) / count);
          const t1 = i === count - 1 ? durationSec : Math.max(t0 + 1, Math.floor(((i + 1) * durationSec) / count));
          return `[${t0}-${t1}s] ${b.shot}: ${clean(b.visual)}`;
        })
        .join(" -> ");
      lines.push(`Single continuous take: ${beatLine}.`);
    } else {
      const pureAction = clipClean(stripSpokenText(segment.scriptContent || segment.title), 280);
      const settingCue = [location, timeOfDay].filter(Boolean).join(", ");
      lines.push(
        `Single unbroken camera take${settingCue ? ` (${settingCue})` : ""}, continuous active choreography across all ${durationSec} seconds, smooth motivated camera motion, no static posing: ${pureAction}.${params.nextSegment ? " End mid-beat ready to cut straight into the next clip." : " End on a strong conclusive visual beat."}`,
      );
    }
  }

  // 3. Audio: In External TTS mode (POV: Explainer, POV: Series, or user-selected TTS), Veo renders ZERO speech & ZERO lip-sync — pure tactile foley SFX ONLY!
  const useExternalTts = resolveVoAudioMode(sb) === "tts-external";
  const genreRule = getGenreRulebook(sb.genre);
  const sfxCue = clean(shot?.sfx);

  if (useExternalTts) {
    lines.push(
      `Audio: no spoken dialogue; zero lip-sync; realistic tactile foley SFX ONLY (${sfxCue ? sfxCue : clipClean(genreRule.flowSoundStyle, 95)}); NO background music or score.`,
    );
  } else {
    const voLines = segment.visualOnly ? [] : (segment.voLines ?? []);
    let directions: string[] = [];
    if (voLines.length > 0) {
      directions = buildVoAudioDirections(voLines, sb.voiceCast ?? [], sb.narratorVoice, durationSec);
    } else if (!segment.visualOnly && params.legacyBeats?.some((b) => clean(b.dialogue))) {
      directions = params.legacyBeats
        .filter((b) => clean(b.dialogue))
        .map((b) => `Spoken Indonesian dialogue with natural lip-sync: "${clean(b.dialogue)}".`);
    } else if (!segment.visualOnly) {
      const fallback = extractVoLinesFromSegment(segment, sb.assets ?? []);
      directions = buildVoAudioDirections(fallback, sb.voiceCast ?? [], sb.narratorVoice, durationSec);
    }
    lines.push(...directions);

    lines.push(
      directions.length > 0
        ? directions.length >= 2
          ? `Audio: match voice to speaker on screen (NEVER swap speakers)${sfxCue ? `; SFX: ${sfxCue}` : `; ${clipClean(genreRule.flowSoundStyle, 60)}`}; NO background music or score.`
          : `Audio: speak only above Indonesian line with clear lip-sync${sfxCue ? `; SFX: ${sfxCue}` : `; ${clipClean(genreRule.flowSoundStyle, 95)}`}; NO background music or score.`
        : `Audio: no spoken dialogue; ${sfxCue ? `SFX: ${sfxCue}` : clipClean(genreRule.flowSoundStyle, 105)}; NO background music or score.`,
    );
  }

  // 4. Compact Continuity Bible + Genre-aware Arc cue + negative guardrails
  const historyGuard =
    sb.genre === "history"
      ? ", modern clothes, smartphones, LED/electric lights, modern vehicles, anachronisms"
      : "";
  const ttsNoSpeechGuard = useExternalTts
    ? ", spoken dialogue, lip movement, talking mouth"
    : "";
  const mediumAvoidGuard =
    visualMedium === "clay-stopmotion"
      ? ", real live-action human actors, photorealistic human skin, realistic human faces, realistic pores, live-action footage, morphing clay puppets into real people"
      : visualMedium === "illustrated-2d"
        ? ", live-action footage, real human actors, photorealistic photography"
        : visualMedium === "miniature-diorama"
          ? ", full-size live-action human actors, realistic human skin"
          : "";
  lines.push(
    `Clip ${segment.index}/${total} (${arcRoleForSegment(segment.index, total, sb.genre)}). ${buildContinuityBible(sb)} Avoid: unrelated location changes, jump cuts, background music, voice switching, art style shifts, frozen staring, extra characters, outfit/face morphing, on-screen text, subtitles${ttsNoSpeechGuard}${mediumAvoidGuard}${historyGuard}.`,
  );

  return sanitizePromptForFlowPolicy(lines.join(" "), { kind: "video" }).prompt;
}

/**
 * Builds ONE Gemini AI Shot-Director prompt that reads segments together (or a batch of segments
 * with seamless cross-batch endPose continuity for 10-20 segment microdramas) and compiles
 * tightly chained, 100% filmable English single-take Veo 3.1 choreography (startPose -> actionPrompt -> endPose)
 * tailored to the project's exact genre rulebook, visual style, and locked living character traits.
 */
export function buildFlowDirectorPromptsPrompt(params: {
  projectName: string;
  sb: StoryboardData;
  segments: StorySegment[];
  durationSec?: number;
  totalSegmentsOverride?: number;
  previousBatchEndPose?: string;
  previousBatchLocationHint?: string;
}): { system: string; prompt: string } {
  const dur = params.durationSec ?? 8;
  const totalSegs = Math.max(params.segments.length, params.totalSegmentsOverride ?? params.segments.length);
  const genreRule = getGenreRulebook(params.sb.genre);
  const isPovExplainer = params.sb.genre === "pov-explainer";
  const isPovSeries = params.sb.genre === "pov-series";
  const isPovGenre = isPovExplainer || isPovSeries;
  const useExternalTts = resolveVoAudioMode(params.sb) === "tts-external";
  const directorMedium = detectVisualMedium(params.sb.visualStyle);
  const assetsList = (params.sb.assets ?? [])
    .map((a) => {
      const p = a.anchorProfile;
      const traits =
        a.category === "character" && p
          ? [
              p.personality ? `personality: ${p.personality}` : "",
              p.signatureGestures ? `gestures: ${p.signatureGestures}` : "",
            ]
              .filter(Boolean)
              .join("; ")
          : "";
      const rawDesc = a.visualDesc || a.roleInScript;
      const descForDirector =
        a.category === "character" ? adaptCharacterDescForMedium(rawDesc, params.sb.visualStyle) : rawDesc;
      return `- [${a.category.toUpperCase()}${a.isAnchor ? " ANCHOR" : ""}] ${a.name}: ${clip(descForDirector, 165)}${traits ? ` | Living traits: ${traits}` : ""}`;
    })
    .join("\n");
  const segList = params.segments
    .map((s, idx) => {
      const vo = (s.voLines ?? [])
        .map((l) => (l.kind === "narration" ? `VO: "${l.text}"` : `${l.speaker || "Tokoh"}: "${l.text}"`))
        .join(" | ");
      const sameAsPrevBatch =
        idx === 0 &&
        Boolean(params.previousBatchEndPose) &&
        (isPovExplainer ||
          (Boolean(params.previousBatchLocationHint) &&
            isSameLocationHint(params.previousBatchLocationHint, s.locationHint)));
      const prevInBatch = idx > 0 ? params.segments[idx - 1] : undefined;
      const prevWasFaceFree = Boolean(
        prevInBatch?.shotType && isValidShotType(prevInBatch.shotType) && !SHOT_TYPE_CATALOG[prevInBatch.shotType].faceVisible,
      );
      const curIsFaceFree = Boolean(
        s.shotType && isValidShotType(s.shotType) && !SHOT_TYPE_CATALOG[s.shotType].faceVisible,
      );
      const samePlaceLabel = isPovExplainer
        ? "SAME MASTER STAGE"
        : isPovSeries
          ? "SAME ROOM"
          : "SAME LOCATION";
      const prevWasMacroInsert = prevInBatch?.shotType === "insert-macro";
      const povSeriesNeedsRelock = isPovSeries && prevWasMacroInsert && s.shotType !== "insert-macro";
      const relayTag =
        idx === 0
          ? s.index === 1
            ? "OPENING (Ingredients)"
            : isPovExplainer || sameAsPrevBatch
              ? `${samePlaceLabel}, DIRECT ESTAFET FROM CLIP ${s.index - 1}'S FINAL FRAME`
              : "LOCATION TRANSITION (Ingredients)"
          : isPovExplainer
            ? `${samePlaceLabel}, DIRECT ESTAFET FROM CLIP ${params.segments[idx - 1].index}'S FINAL FRAME`
            : isSameLocation(params.segments[idx - 1], s)
              ? povSeriesNeedsRelock || (!isPovSeries && (prevWasFaceFree || curIsFaceFree))
                ? "SAME LOCATION AFTER/INTO INSERT (Ingredients — Re-Lock Exact Character Faces & Outfits)"
                : `${samePlaceLabel}, DIRECT ESTAFET FROM CLIP ${params.segments[idx - 1].index}'S FINAL FRAME`
              : "LOCATION TRANSITION (Ingredients)";
      const arcRole = arcRoleForSegment(s.index, totalSegs, params.sb.genre);
      const isDirectEstafet = relayTag.includes("DIRECT ESTAFET");
      const framingTarget =
        isDirectEstafet && isPovExplainer
          ? `Smooth Continuous Camera Glide from Clip ${s.index - 1} End Frame (slow push-in, lateral pan, or gentle pull-back revealing the next layer on the SAME Master Stage — ZERO angle jump)`
          : isDirectEstafet && isPovSeries
            ? `Smooth Continuous Camera Move from Clip ${s.index - 1} End Frame (slow dolly-in, tactile tilt, or unbroken tracking inside the SAME room — ZERO teleport or angle reset)`
            : shotProgressionHint(s.index, totalSegs);
      const holdTag = s.suspenseHold ? " [LONG HOLD 8s SUSPENSE]" : "";
      return `CLIP ${s.index}/${totalSegs} [${relayTag}]${holdTag} | Beat: ${arcRole} | Framing Target: ${framingTarget} | ${s.title}${s.locationHint ? ` | ${s.locationHint}` : ""}\nScript: ${s.scriptContent.trim()}${vo ? `\nSpoken Indonesian${useExternalTts ? " (External TTS Voiceover — ZERO lip-sync on screen)" : ""}: ${vo}` : ""}`;
    })
    .join("\n\n");

  const mid1 = Math.max(2, Math.round(dur * 0.35));
  const mid2 = Math.max(mid1 + 1, Math.round(dur * 0.72));
  const resolvedStyle = resolveEditStyle(params.sb.editStyle);
  const isMicrodrama = resolvedStyle === "microdrama";
  const isHybrid = resolvedStyle === "hybrid";
  const povExplainerHint = [
    "POV: EXPLAINER PROGRESSIVE DIORAMA SHOT GRAMMAR (Mildly Elsewhere DNA + STRICT ESTAFET):",
    "- STRICT FRAME-END ESTAFET (END FRAME N-1 -> START FRAME N): Every Clip 2..N renders via Frames-to-Video starting pixel-exact from Clip N-1's FINAL FRAME! Therefore Clip N's `startPose` MUST match Clip N-1's exact `endPose` (same diorama side, all previously built layers from Clips 1..N-1 STILL visibly intact on screen!), and `actionPrompt` MUST smoothly glide/push-in/pull-back the camera FROM that exact frame while adding ONLY the next domino layer — ZERO scene reset, ZERO teleporting, ZERO sudden angle jump-cuts!",
    "- MASTER STAGE EVOLUTION: Every single clip builds ONE concrete physical layer, cause, or side-effect directly on top of the previous clip's Master Stage / Cutaway Diorama!",
    "- ZERO LIP-SYNC & ZERO TALKING CHARACTERS: Narration is overlaid externally via TTS. Never direct a character talking to camera — direct physical mechanisms, hands/miniatures building, cutaway layers reacting, water/light/coins/gears moving!",
    "- PACING & TRANSITIONS: Use `flowClipSec: 4` or `6`, `multiShotBeats: false`, `durationSec: 3.5-5.5`, `transitionOut: \"cut\"` (ZERO `dip-black`!).",
    "- TACTILE FOLEY SFX ONLY: In `sfx`, specify super-crisp physical sounds (digging soil, timber click, valve hiss, water rush, coins clinking, mechanical lock).",
  ].join("\n");
  const povSeriesHint = [
    "POV: SERIES CINEMATIC MINIATURE / DIEGETIC THRILLER SHOT GRAMMAR (Eliot Room / Fable 9 DNA + STRICT ESTAFET):",
    params.sb.seriesWorldRule?.trim()
      ? `- LOCKED WORLD RULE (MUST BE VISIBLY OBEYED IN EVERY SHOT): ${params.sb.seriesWorldRule.trim()}`
      : "",
    "- STRICT FRAME-END ESTAFET INSIDE SAME ROOM (END FRAME N-1 -> START FRAME N): Every clip tagged `DIRECT ESTAFET FROM CLIP N-1'S FINAL FRAME` renders via Frames-to-Video starting pixel-exact from Clip N-1's FINAL FRAME! Therefore Clip N's `startPose` MUST visually match Clip N-1's exact `endPose` (same room corner, warm tungsten light, character posture, and prop state), and `actionPrompt` MUST glide/push-in/pan smoothly FROM that exact frame into the next beat — ZERO jarring angle teleports or scene resets! Only clips tagged `LOCATION TRANSITION` enter Room 2 cleanly.",
    "- ZERO LIP-SYNC & DIEGETIC STORYTELLING: Narration is 2nd-person inner voice overlaid via TTS. NEVER show talking mouths! Convey realizations through silent glances, trembling hands touching the signature imperfect prop, glowing dials, notes, clocks, and warm tungsten light shifts.",
    "- RHYTHM CONTRAST (FAST-CUT vs 8s LONG HOLD): Normal beats use `flowClipSec: 4`, `multiShotBeats: false`, `durationSec: 1.8-2.8` (`insert-macro`, `tracking-action`, `reaction-cu`). Clips tagged `[LONG HOLD 8s SUSPENSE]` MUST use `flowClipSec: 8`, `durationSec: 7.6`, slow dread-filled push-in with eerie stillness and subtle environmental cues!",
    "- FINAL SMASH-CUT BUILDUP: Last clip (`end-hook`, `durationSec: 3.5-4.5`) must escalate directly to the peak desperate action/reveal right before an abrupt SMASH CUT TO BLACK title card!",
  ]
    .filter(Boolean)
    .join("\n");
  const hybridCatalogHint = [
    "HYBRID ADAPTIVE SHOT GRAMMAR (PICK `flowClipSec`, `multiShotBeats`, `shotType`, `durationSec`, `transitionOut`, `visualOnly` PER SEGMENT):",
    '- DIALOGUE / CONFRONTATION MINI-SCENES (`flowClipSec: 8`, `multiShotBeats: true`, `durationSec: 7.4-8.0`, `shotType: "dialogue-ots" | "two-shot"`): For 2 speakers in one 8s clip, use EXACTLY 2 speaker-locked cuts (`[0-4s] OTS/Medium on Speaker A delivering complete line 1 -> [4-8s] clean cut to OTS/Close-up on Speaker B delivering complete line 2` — NEVER cut back to Speaker A while Speaker B is still talking!). For 1 speaker + silent reaction, you may use `[0-3s] -> [3-5.5s] -> [5.5-8s]`. Faces, outfits, room, lighting & voices stay 100% locked across all cuts!',
    "- VISUAL-ONLY INSERTS / AERIALS / ACTION (`flowClipSec: 4`, `multiShotBeats: false`, `durationSec: 1.8-2.8`, `visualOnly: true`): Use `insert-macro` (hands/prop ONLY, NO face), `establishing-aerial` (wide/top-down location bridge), or `tracking-action` (fast motion blur) as ONE unbroken single-take!",
    '- SILENT REACTION / BREATHING BEAT (`flowClipSec: 4`, `multiShotBeats: false`, `durationSec: 2.2-3.2`, `shotType: "reaction-cu"`): ONE unbroken intimate reaction close-up.',
    '- FINAL END HOOK (`flowClipSec: 6`, `multiShotBeats: false`, `durationSec: 4.5`, `shotType: "end-hook"`): ONE lingering close-up reaction push-in holding cliffhanger tension.',
    'TRANSITIONS: Use `transitionOut: "dip-black"` ONLY on the shot right BEFORE a location switch, `"l-cut"` after dialogue clips entering a reaction shot, and `"cut"` otherwise.',
  ].join("\n");
  const shotCatalogHint = isPovExplainer
    ? povExplainerHint
    : isPovSeries
      ? povSeriesHint
      : isHybrid
        ? hybridCatalogHint
        : isMicrodrama
          ? [
              "MICRODRAMA SHOT GRAMMAR (PICK EXACT `shotType`, `durationSec`, `transitionOut`, `visualOnly` PER SHOT):",
              "- `two-shot` (2.2-4.2s): medium two-shot showing both characters & body language.",
              "- `dialogue-ots` (2.2-4.2s): over-the-shoulder close-up on speaking character (use `transitionOut: \"l-cut\"` so voice carries onto listener's face!).",
              "- `reaction-cu` (1.8-4.4s): intimate close-up on listener's face catching micro-expression / emotional turn.",
              "- `insert-macro` (1.5-2.8s, visualOnly: true): tight macro on hands, prop, footsteps, or physical detail ONLY (NO face in frame — prevents face drift!).",
              "- `establishing-aerial` (1.5-2.5s, visualOnly: true): wide or top-down shot introducing a new location (use `transitionOut: \"dip-black\"` ONLY on the shot right BEFORE a location change!).",
              "- `tracking-action` (1.8-3.2s, visualOnly: true): energetic side-tracking shot with natural motion blur.",
              "- `end-hook` (3.8-4.8s): lingering close-up reaction shot on the final clip after the cliffhanger question/line.",
              "PACING RULE: Alternate shot scales every cut (never repeat identical framing twice in a row), keep ~25-35% of shots as `visualOnly: true` inserts/reactions/action so the film breathes, and make EVERY single shot focus on ONE clear visual beat (not crammed!).",
            ].join("\n")
          : "";

  return {
    system: `You are an elite Film Director & Veo 3.1 Cinematographer specializing in ${genreRule.label} short films for Google Flow. Your job is to turn a multi-segment Indonesian script into ONE unbroken narrative chain of 100% concrete, filmable ENGLISH choreography${isPovExplainer ? " on a progressive evolving Master Stage / Cutaway Diorama with strict END FRAME N-1 -> START FRAME N visual Estafet, ZERO character lip-sync, and crisp tactile foley" : isPovSeries ? " using cinematic miniature/diegetic thriller framing with strict END FRAME N-1 -> START FRAME N Estafet inside the same room (smooth glides between beats + 8s suspense holds, ZERO lip-sync)" : isHybrid ? " using Hybrid Adaptive editing (native 8s 2-3 internal-cut shot-reverse-shot dialogue mini-scenes + 4s single-take face-free inserts & reactions)" : isMicrodrama ? " with crisp 2-4.5s microdrama shot grammar (shot-reverse-shot, L-cuts, face-free inserts, and emotional reaction close-ups)" : " with continuous 3-beat motion per clip"} so Veo NEVER produces frozen statues, random character drift, or choppy jump cuts. Reply ONLY with valid JSON.`,
    prompt: [
      `Film Title: ${params.projectName}${isPovSeries && params.sb.episodeNumber ? ` (Episode ${params.sb.episodeNumber})` : ""}`,
      `Editing Mode: ${isPovExplainer ? "POV: EXPLAINER PROGRESSIVE DIORAMA (4s-6s single-take layers with END-FRAME ESTAFET, 0% lip-sync, External TTS + Veo Tactile Foley)" : isPovSeries ? "POV: SERIES CINEMATIC EPISODE (same-room END-FRAME ESTAFET + 8s suspense long-holds, 0% lip-sync, External TTS + Smash-Cut Cliffhanger)" : isHybrid ? "HYBRID ADAPTIVE (8s native multi-shot dialogue mini-scenes + 4s fast-cut inserts/action/reactions)" : isMicrodrama ? "MICRODRAMA FAST-CUT (1 segment = 1 crisp 1.8-4.8s shot, 4s Flow clip trimmed in final edit)" : `CLASSIC CONTINUOUS (${dur}s per clip)`}`,
      `Genre / Theme: ${genreRule.label} (${genreRule.voiceBalanceLabel})`,
      `Genre Camera Grammar: ${genreRule.flowCameraStyle}`,
      `Genre Lighting Direction: ${genreRule.flowLightingStyle}`,
      `Genre Sound Design (ambient & foley ONLY, NEVER background music): ${genreRule.flowSoundStyle}`,
      params.sb.storySpine ? `Master Story Thread (Benang Merah, EVERY clip must visibly advance this exact arc): ${params.sb.storySpine}` : "",
      isPovSeries && params.sb.seriesWorldRule?.trim()
        ? `Series World Rule: ${params.sb.seriesWorldRule.trim()}`
        : "",
      `Visual Style (MUST stay 100% identical across every clip): ${params.sb.visualStyle}`,
      directorMedium === "clay-stopmotion"
        ? "STRICT CLAYMATION CHARACTER MEDIUM LOCK: EVERY character in `startPose`, `actionPrompt`, and `endPose` MUST explicitly remain a handcrafted matte plasticine clay stop-motion puppet figurine (write 'clay puppet', 'sculpted matte clay face', 'sculpted clay hands', 'miniature knit/fabric clothes' — NEVER describe realistic human skin, real actors, or live-action people so Veo NEVER morphs clay characters into normal humans!)."
        : directorMedium === "illustrated-2d"
          ? "STRICT ILLUSTRATED MEDIUM LOCK: Keep every shot 100% faithful to the project's illustrated/animated style — NEVER describe live-action photography or realistic human skin."
          : "",
      params.sb.continuityNotes ? `Continuity Rules: ${params.sb.continuityNotes}` : "",
      assetsList ? `Locked Reference Assets:\n${assetsList}` : "",
      params.previousBatchEndPose
        ? `PREVIOUS BATCH FINAL FRAME (Clip ${(params.segments[0]?.index ?? 2) - 1} ended on — Clip ${params.segments[0]?.index ?? 2}'s startPose MUST continue directly from this exact state): ${params.previousBatchEndPose}`
        : "",
      shotCatalogHint ? `\n${shotCatalogHint}` : "",
      "",
      `CLIPS TO DIRECT (${params.segments.length} clips in this batch out of ${totalSegs} total${isHybrid || isPovGenre ? ", adaptive 4s/6s/8s per clip" : `, ${dur}s source clip each`}):`,
      segList,
      "",
      "CRITICAL VEO 3.1 MICRODRAMA & CONTINUITY DIRECTING RULES:",
      `1. Write startPose, actionPrompt, endPose, and sfx in crisp, concrete, filmable CINEMATIC ENGLISH (zero Indonesian prose inside actionPrompt${useExternalTts ? "; narration is mixed externally via TTS so NEVER show characters speaking or moving lips!" : "; spoken Indonesian dialogue is added automatically"}). Write \`storyGoal\` in 1 short Indonesian phrase (6-12 words) stating how this clip advances the Benang Merah.`,
      isPovGenre
        ? `2. SINGLE-TAKE CONTINUOUS ESTAFET CHOREOGRAPHY (ZERO TALKING MOUTHS, ZERO JUMP CUTS!): Keep \`multiShotBeats: false\`. Every clip is ONE unbroken visual take continuing directly from the previous clip's ending frame/state with smooth camera movement (push-in, pan, tilt, pull-back) showing tangible physical action, diorama layers transforming, or diegetic tension reacting to the narrator's beat — ZERO static slideshows and ZERO scene resets!`
        : isHybrid
          ? `2. HYBRID MULTI-SHOT vs SINGLE-TAKE: For \`multiShotBeats: true\` (8s dialogue mini-scenes), structure \`actionPrompt\` with explicit timestamped internal shot-reverse-shot beats (\`[0-3s] ... -> [3-5.5s] ... -> [5.5-8s] ...\`) maintaining 100% identical faces, outfits, room & light. For \`multiShotBeats: false\` (4s inserts/reactions/action), write ONE unbroken single camera take with continuous motion from 0s to 4s.`
          : isMicrodrama
            ? `2. CRISP SINGLE-BEAT MICRODRAMA ACTION (ZERO FROZEN STATUES!): Each shot lasts 1.8-4.8s in the final cut (generated as a ${dur}s clip). Fill EVERY second with continuous natural physical motion, eye movement, prop touch, or camera drift from 0s to ${dur}s so there is zero dead air.`
            : `2. 3-MICRO-BEAT CONTINUOUS MOTION (ZERO FROZEN STATUES!): Structure every ${dur}s \`actionPrompt\` as 3 unbroken physical beats (0-${mid1}s active trigger/continuation -> ${mid1}-${mid2}s clear physical reaction, prop interaction, or lip-synced speaking turn -> ${mid2}-${dur}s forward momentum gesture or movement carrying straight into the next clip). NEVER let a character stop moving and stare blankly for 5 seconds!`,
      `3. NO STATIC ASSET POSING / NO SLIDESHOW / NO SUDDEN TELEPORTS: Start motion within the first 0.5 seconds directly from \`startPose\`, and move smoothly to \`endPose\`.`,
      `4. LIVING ACTING & EXACT ACTION MATCH: Incorporate each anchored asset's exact physical traits and materials. If the script/VO describes a physical step, prop test, or consequence, it MUST visibly happen on screen!`,
      isHybrid && !isPovGenre
        ? `5. CAMERA GRAMMAR: Match ${genreRule.label} Camera Grammar above. Keep 180-degree spatial consistency on every internal cut in 8s dialogue scenes, and zero internal cuts on 4s insert/reaction clips.`
        : `5. ONE UNBROKEN SINGLE CAMERA TAKE per clip. NEVER write cuts, flashbacks, montages, or "cut to" inside one clip. Use one smooth, motivated camera movement matching the ${genreRule.label} Camera Grammar above.`,
      "6. STRICT PHYSICAL BATON-PASS & 180-DEGREE BLOCKING (END FRAME N-1 -> START FRAME N): For EVERY clip tagged `DIRECT ESTAFET FROM CLIP N-1'S FINAL FRAME`, `startPose` MUST visually match Clip N-1's exact `endPose` (identical camera framing, built diorama layers/props, lighting, spatial orientation, and wardrobe) and glide smoothly from that exact frame into the new action — NEVER jump-cut or reset the scene! And for EVERY clip tagged `SAME LOCATION AFTER/INTO INSERT`, `startPose` MUST preserve the exact seated/standing posture, chair/prop positions, open drawers/doors, and room blocking from the previous clip — NEVER teleport a seated character to standing/walking across the room!",
      "7. SHOW, DON'T TELL (ZERO ABSTRACT PROSE OR TINY TEXT): Never write unfilmable metaphors ('doubt squeezes his chest', 'his soul erupts') or microscopic text. Convert EVERY emotion, domino step, and twist into concrete physical motion, prop interaction, and lighting shifts.",
      params.sb.genre === "history"
        ? "8. STRICT HISTORICAL ANTI-ANACHRONISM: Every garment, tool, light source, and background detail MUST belong strictly to the script's historical era (zero modern clothes, phones, cars, asphalt, or LED lights)."
        : isHybrid && !isPovGenre
          ? "8. KEEP `actionPrompt` TIGHT: 55 to 80 English words for 8s multi-shot dialogue scenes (with `[0-3s] / [3-5.5s] / [5.5-8s]` beats), and 30 to 50 English words for 4s single-take inserts/reactions."
          : isMicrodrama || isPovGenre
            ? "8. KEEP `actionPrompt` CRISP: 35 to 60 English words ONLY, focused tightly on ONE vivid continuous physical beat + smooth camera motion from `startPose` to `endPose`."
            : `8. KEEP \`actionPrompt\` TIGHT: 50 to 75 English words ONLY, dense with concrete 3-beat physical choreography, facial emotion, and camera motion so Veo executes the full ${dur}s smoothly.`,
      "9. Reference assets ONLY by their exact asset names above. Keep exact same outfits, materials, and key thread prop throughout. In `sfx`, write ONLY realistic room ambience & physical foley (NEVER write 'music', 'piano score', or 'soundtrack').",
      ...FLOW_POLICY_DIRECTOR_RULES_EN.map((r, i) => `${10 + i}. ${r}`),
      "",
      "STRICT JSON OUTPUT FORMAT:",
      isHybrid || isPovGenre
        ? '{"segments":[{"index":1,"flowClipSec":4,"multiShotBeats":false,"shotType":"establishing-aerial|insert-macro|tracking-action|reaction-cu|two-shot|dialogue-ots|end-hook","durationSec":4.0,"transitionOut":"cut|l-cut|dip-black","visualOnly":false,"storyGoal":"6-12 kata Indonesia","startPose":"10-16 word visual start frame","actionPrompt":"35-60 word single-take concrete physical motion + camera movement in English (or [0-3s]/[3-5.5s]/[5.5-8s] for 8s multi-shot)","endPose":"10-16 word active final frame","sfx":"ambient & tactile foley only (no music)"}]}'
        : isMicrodrama
          ? '{"segments":[{"index":1,"shotType":"two-shot|dialogue-ots|reaction-cu|insert-macro|establishing-aerial|tracking-action|end-hook","durationSec":2.8,"transitionOut":"cut|l-cut|dip-black","visualOnly":false,"storyGoal":"6-12 kata Indonesia","startPose":"10-16 word visual start frame","actionPrompt":"35-60 word single-take concrete physical motion + camera movement in English","endPose":"10-16 word active final frame","sfx":"ambient & foley only (no music)"}]}'
          : '{"segments":[{"index":1,"storyGoal":"6-12 kata Indonesia: peran klip ini memajukan benang merah cerita","startPose":"10-18 word visual start frame","actionPrompt":"50-75 word single-take 3-beat continuous physical choreography + camera movement in English","endPose":"10-18 word active final frame handing off to next clip","sfx":"concise ambient & foley sounds only (no music)"}]}',
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function parseFlowDirectorPromptsResponse(
  text: string,
  segments: StorySegment[],
): StorySegment[] | null {
  const raw = String(text ?? "").replace(/```(?:json)?/gi, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const list = Array.isArray((parsed as { segments?: unknown }).segments)
    ? ((parsed as { segments: Array<Record<string, unknown>> }).segments)
    : [];
  const byIdx = new Map<
    number,
    {
      flowShot: FlowShotSpec;
      flowClipSec?: 4 | 6 | 8;
      multiShotBeats?: boolean;
      shotType?: ShotType;
      durationSec?: number;
      transitionOut?: ShotTransition;
      visualOnly?: boolean;
    }
  >();
  for (const item of list) {
    const idx = Number(item?.index);
    const actionPrompt = clean(String(item?.actionPrompt ?? ""));
    if (!Number.isFinite(idx) || !actionPrompt) continue;
    const rawShotType = clean(String(item?.shotType ?? "")).toLowerCase();
    const rawTrans = clean(String(item?.transitionOut ?? "")).toLowerCase();
    const rawDur = Number(item?.durationSec);
    const hasFlowSec = item?.flowClipSec !== undefined && item?.flowClipSec !== null && item?.flowClipSec !== "";
    byIdx.set(idx, {
      flowShot: {
        storyGoal: clean(String(item?.storyGoal ?? "")) || undefined,
        startPose: clean(String(item?.startPose ?? "")),
        actionPrompt,
        endPose: clean(String(item?.endPose ?? "")),
        sfx: clean(String(item?.sfx ?? "")) || undefined,
      },
      flowClipSec: hasFlowSec ? normalizeFlowClipSec(item.flowClipSec, 4) : undefined,
      multiShotBeats: typeof item?.multiShotBeats === "boolean" ? item.multiShotBeats : undefined,
      shotType: isValidShotType(rawShotType) ? rawShotType : undefined,
      durationSec: Number.isFinite(rawDur) && rawDur >= 1.2 && rawDur <= 10 ? Math.round(rawDur * 10) / 10 : undefined,
      transitionOut: isValidShotTransition(rawTrans) ? rawTrans : undefined,
      visualOnly: typeof item?.visualOnly === "boolean" ? item.visualOnly : undefined,
    });
  }
  if (byIdx.size === 0) return null;
  return segments.map((seg) => {
    const entry = byIdx.get(seg.index);
    if (!entry) return seg;
    return {
      ...seg,
      flowShot: entry.flowShot,
      ...(entry.flowClipSec ? { flowClipSec: entry.flowClipSec } : {}),
      ...(entry.multiShotBeats !== undefined ? { multiShotBeats: entry.multiShotBeats } : {}),
      ...(entry.shotType ? { shotType: entry.shotType } : {}),
      ...(entry.durationSec !== undefined ? { durationSec: entry.durationSec } : {}),
      ...(entry.transitionOut ? { transitionOut: entry.transitionOut } : {}),
      ...(entry.visualOnly !== undefined ? { visualOnly: entry.visualOnly } : {}),
    };
  });
}

export interface FlowClipAudit {
  ok: boolean;
  wordCount: number;
  voWords: number;
  voBudget: number;
  warnings: string[];
}

const INDONESIAN_ACTION_LEAK_RE =
  /\b(kemudian|berjalan|menatap|sambil|dengan|terlihat|sebuah|ketika|tiba-tiba|langsung|berlari|berteriak|membuka|memegang)\b/i;

const STATIC_POSE_ACTION_RE =
  /\b(stands?\s+(?:still|frozen|motionless)|freezes?\s+motionless|stares?\s+blankly|remains?\s+frozen)\b/i;

/**
 * Deterministic pre-render audit for a Google Flow clip so weak, static, over-long, or
 * Indonesian-leaked prompts are caught before spending a Veo generation.
 */
export function auditFlowClipPlan(params: {
  prompt: string;
  segment?: StorySegment;
  durationSec: number;
  imageCount: number;
  isRelayTarget?: boolean;
  hasRelayFrame?: boolean;
}): FlowClipAudit {
  const warnings: string[] = [];
  const wordCount = countWords(params.prompt);
  const voStat = voBudgetStatus(params.segment?.voLines, params.durationSec);

  if (!params.segment?.flowShot?.actionPrompt?.trim()) {
    warnings.push("Belum disutradarai AI (EN): klik 'Susun Prompt Sutradara Veo' agar aksi lebih konkret.");
  } else {
    const unquotedAction = params.segment.flowShot.actionPrompt.replace(/["“][^"”]*["”]/g, " ");
    if (INDONESIAN_ACTION_LEAK_RE.test(unquotedAction)) {
      warnings.push("Terdeteksi kata Indonesia di actionPrompt EN; susun ulang agar Veo tidak salah tafsir gerak.");
    }
    if (STATIC_POSE_ACTION_RE.test(unquotedAction)) {
      warnings.push("Aksi terdeteksi statis/diam membeku; tambahkan gerak fisik berantai 3 micro-beat.");
    }
  }
  if (wordCount > 310) {
    warnings.push(`Prompt terlalu padat (${wordCount} kata > 310); Veo bisa mengabaikan instruksi akhir.`);
  } else if (wordCount < 30) {
    warnings.push(`Prompt terlalu pendek (${wordCount} kata); tambahkan aksi fisik & gerakan kamera.`);
  }
  if (voStat.over) {
    warnings.push(`VO/Dialog kepanjangan (${voStat.words}/${voStat.budget} kata untuk ${params.durationSec} dtk).`);
  }
  if (params.isRelayTarget && !params.hasRelayFrame && params.imageCount === 0) {
    warnings.push("Menunggu Frame Akhir klip sebelumnya (Estafet) atau gambar aset ACC.");
  } else if (!params.isRelayTarget && params.imageCount === 0) {
    warnings.push("Belum ada gambar aset ACC terpasang di klip ini.");
  }

  return {
    ok: warnings.length === 0,
    wordCount,
    voWords: voStat.words,
    voBudget: voStat.budget,
    warnings,
  };
}

function formatSrtTimestamp(totalSeconds: number): string {
  const ms = Math.max(0, Math.round(totalSeconds * 1000));
  const hh = Math.floor(ms / 3_600_000);
  const mm = Math.floor((ms % 3_600_000) / 60_000);
  const ss = Math.floor((ms % 60_000) / 1000);
  const rem = ms % 1000;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")},${String(rem).padStart(3, "0")}`;
}

/** Exports clean `.srt` subtitle tracks timed to per-shot durationSec (or uniform durationSecPerClip) with optional L-cut carryover. */
export function buildFlowSegmentsSrt(segments: StorySegment[], durationSecPerClip: number): string {
  const fallbackDur = Math.max(2, Number(durationSecPerClip) || 8);
  const blocks: string[] = [];
  let cueIndex = 1;
  let cursorBase = 0;

  segments.forEach((seg, idx) => {
    const clipDur = Number(seg.durationSec) > 0 ? Math.max(1.2, Number(seg.durationSec)) : fallbackDur;
    const isLast = idx === segments.length - 1;
    const lCutExtra = !isLast && seg.transitionOut === "l-cut" ? Math.max(0, Math.min(1.2, Number(seg.lCutTailSec) || 0.6)) : 0;
    const startBase = cursorBase;
    cursorBase += clipDur;

    const lines = seg.visualOnly ? [] : (seg.voLines ?? []).filter((l) => clean(l.text));
    if (lines.length === 0) return;

    const rawOffset = Number(seg.subtitleOffsetSec);
    const defaultPad = clipDur >= 5 ? (idx === 0 ? 0.65 : 0.45) : 0.3;
    const pad =
      Number.isFinite(rawOffset) && rawOffset >= 0
        ? Math.min(Math.max(0, clipDur - 0.5), rawOffset)
        : Math.min(Math.max(0, clipDur - 0.5), defaultPad);
    const endLimit = startBase + clipDur + lCutExtra - (lCutExtra > 0 ? 0.05 : 0.1);
    const turnGap = lines.length >= 2 ? 0.22 : 0.05;
    const totalGap = turnGap * Math.max(0, lines.length - 1);
    const usable = Math.max(0.45, endLimit - (startBase + pad) - totalGap);
    const totalWords = lines.reduce((sum, l) => sum + Math.max(1, countWords(l.text)), 0);
    let cursor = startBase + pad;

    lines.forEach((line, li) => {
      const share = Math.max(1, countWords(line.text)) / Math.max(1, totalWords);
      const dur = li === lines.length - 1 ? endLimit - cursor : Math.max(0.55, usable * share);
      const end = Math.min(endLimit, cursor + Math.max(0.45, dur));
      const prefix = line.kind === "dialogue" && line.speaker?.trim() ? `${line.speaker.trim()}: ` : "";
      blocks.push(
        `${cueIndex}\n${formatSrtTimestamp(cursor)} --> ${formatSrtTimestamp(end)}\n${prefix}${clean(line.text)}`,
      );
      cueIndex += 1;
      cursor = end + turnGap;
    });
  });

  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}
