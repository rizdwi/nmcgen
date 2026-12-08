// Storyboard-to-Animation engine for Google Flow, Veo 3.1, and local/extension handoff.
import type {
  AspectRatio,
  NmcProject,
  OmniAnimationMode,
  OmniResolution,
  ShotTransition,
  ShotType,
  StoryAsset,
  StoryboardData,
  StoryFrame,
  StoryGenre,
  StorySegment,
} from "./types.ts";
import {
  CAMERA_ANGLE_META,
  ensureStoryboard,
  getSelectedAssetImage,
  getSelectedFrameImage,
  getStoryboardSegments,
  reindexStoryboardFrames,
  SHOT_SIZE_META,
} from "./storyboard.ts";
import { buildZip, type ZipEntryInput } from "./zip.ts";
import {
  buildFlowIngredientsPrompt,
  clampShotDuration,
  extractVoLinesFromSegment,
  inferMicrodramaShotDefaults,
  isSameLocation,
  isValidShotType,
  resolveEditStyle,
  resolveSegmentTimesOfDay,
  SHOT_TYPE_CATALOG,
  voBudgetStatus,
} from "./flowContinuity.ts";
import { detectVisualMedium } from "./presets.ts";
import { sanitizePromptForFlowPolicy } from "./policyGuard.ts";

export const ANIMATION_APP_LINKS = {
  gemini: "https://gemini.google.com/app",
  googleFlow: "https://labs.google/fx/tools/flow",
  googleVids: "https://workspace.google.com/products/vids/",
  aiStudio: "https://aistudio.google.com/apikey",
  flowConnectorExtension:
    "https://chromewebstore.google.com/detail/flow-connector-%E2%80%94-connect/feldfgfggmlcnoihdjbcemjknoegocnm",
  flowConnectorDocs: "https://github.com/srijan-kaiwart/flow-connector",
} as const;

export type FlowConnectorVideoModel = "veo-3.1-lite" | "veo-3.1-fast";

export const FLOW_CONNECTOR_MODELS: Array<{
  value: FlowConnectorVideoModel;
  label: string;
  hint: string;
  supportsCustomDuration: boolean;
}> = [
  {
    value: "veo-3.1-lite",
    label: "Veo 3.1 Lite (8 dtk · Flow Ingredients)",
    hint: "Mode hemat kredit di Google Flow (Ingredients to Video 8 dtk · 1–3 aset ACC)",
    supportsCustomDuration: false,
  },
  {
    value: "veo-3.1-fast",
    label: "Veo 3.1 Fast (8 dtk · Gerak Halus)",
    hint: "Render Google Flow Ingredients to Video 8 dtk dengan kualitas gerak lebih halus",
    supportsCustomDuration: false,
  },
];

export const OMNI_RESOLUTIONS: Array<{ value: OmniResolution; label: string; hint: string }> = [
  { value: "360p", label: "360p (Draft Cepat)", hint: "Paling cepat & hemat untuk cek gerak" },
  { value: "720p", label: "720p (Standar)", hint: "Default Google Flow (seimbang)" },
  { value: "1080p", label: "1080p (Full HD)", hint: "Upscale tajam 1920×1080 / 1080×1920" },
  { value: "4k", label: "4K (Ultra HD)", hint: "Kualitas tertinggi, proses lebih lama" },
];

export interface OmniInputImage {
  label: string;
  fileName: string;
  dataUrl: string;
}

export interface OmniClipPlan {
  id: string;
  label: string;
  mode: OmniAnimationMode;
  segmentId?: string;
  segmentIndex: number;
  frameIds: string[];
  durationSec: number;
  targetTrimSec?: number; // final microdrama edited duration (e.g. 2.1-4.5s trimmed from 4s Flow clip, or 7.6s for 8s multi-shot)
  multiShotBeats?: boolean; // true = 8s native Veo clip with 2-3 internal shot-reverse-shot cuts
  trimStartSec?: number;
  shotType?: ShotType;
  transitionOut?: ShotTransition;
  lCutTailSec?: number;
  visualOnly?: boolean;
  resolution: OmniResolution;
  aspectRatio: AspectRatio;
  images: OmniInputImage[];
  prompt: string;
  relayPrompt?: string;
  hasFlowShot?: boolean;
  summary: string;
  sameLocationAsPrev?: boolean;
  voWords?: number;
  voBudget?: number;
  voOver?: boolean;
}

export function clampOmniDuration(seconds: number | undefined, mode: OmniAnimationMode | "extend"): number {
  const maxSec =
    mode === "ingredients" || mode === "segment" || mode === "transition" || mode === "extend" ? 10 : 15;
  const fallback = mode === "ingredients" || mode === "segment" ? 8 : 6;
  const v = Math.round(Number(seconds) || fallback);
  return Math.max(3, Math.min(maxSec, v));
}

export function parseDataUrlBase64(dataUrl: string): { mimeType: string; data: string; ext: string } | null {
  const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) return null;
  const mimeType = m[1].trim().toLowerCase();
  const data = m[2].replace(/\s+/g, "");
  const ext = mimeType.includes("jpeg") || mimeType.includes("jpg") ? "jpg" : mimeType.includes("webp") ? "webp" : "png";
  return { mimeType, data, ext };
}

function cleanLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function buildAssetPackFileName(asset: StoryAsset, assetIndex: number, ext: string): string {
  const slug =
    asset.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || `aset_${assetIndex + 1}`;
  return `assets/${String(assetIndex + 1).padStart(2, "0")}_${slug}.${ext || "jpg"}`;
}

const ASSET_CATEGORY_EN: Record<StoryAsset["category"], string> = {
  character: "Character",
  location: "Location",
  prop: "Prop",
};

const ASSET_CATEGORY_ID_SHORT: Record<StoryAsset["category"], string> = {
  character: "Karakter",
  location: "Lokasi",
  prop: "Properti",
};

export interface SelectedIngredientAsset {
  asset: StoryAsset;
  assetIndex: number;
  dataUrl: string;
}

/**
 * Selects up to 3 asset reference images for Google Flow "Ingredients to Video" per segment.
 * Prioritizes locked Character Anchor(s), preserves the previous clip's core ingredients & slot order
 * when staying in the same scene (so Veo keeps faces/wardrobe/setting identical and the extension can
 * reuse attached uploads), while letting explicitly mentioned locations/characters swap in cleanly.
 */
export function selectSegmentIngredientAssets(
  segment: StorySegment,
  segFrames: StoryFrame[],
  sbAssets: StoryAsset[],
  maxCount = 3,
  continuity?: {
    prevPicked?: SelectedIngredientAsset[];
    sameLocationAsPrev?: boolean;
    lockedCoreIds?: Set<string>;
  },
): SelectedIngredientAsset[] {
  const cap = Math.max(1, Math.min(3, maxCount));
  const withImg: SelectedIngredientAsset[] = sbAssets
    .map((asset, assetIndex) => ({
      asset,
      assetIndex,
      dataUrl: getSelectedAssetImage(asset) || "",
    }))
    .filter((item) => Boolean(item.dataUrl));

  if (withImg.length === 0) return [];

  const approvedPool = withImg.filter((x) => x.asset.approved);
  const pool = approvedPool.length > 0 ? approvedPool : withImg;

  const linkedIds = new Set<string>();
  for (const f of segFrames) {
    for (const id of f.assetIds ?? []) linkedIds.add(id);
  }

  const prevIds = new Set((continuity?.prevPicked ?? []).map((x) => x.asset.id));
  const prevSlot = new Map((continuity?.prevPicked ?? []).map((x, i) => [x.asset.id, i]));
  const lockedCoreIds = continuity?.lockedCoreIds ?? new Set<string>();
  const sameLocationAsPrev = Boolean(continuity?.sameLocationAsPrev);

  const hay = [
    segment.title,
    segment.locationHint,
    segment.scriptContent,
    ...(segment.voLines ?? []).map((l) => `${l.speaker || ""} ${l.text}`),
    ...segFrames.map((f) => `${f.title} ${f.sceneSummary} ${f.dialogue} ${f.scriptExcerpt}`),
  ]
    .join(" ")
    .toLowerCase();

  const scoreOf = (item: SelectedIngredientAsset): number => {
    const { asset } = item;
    let score = 0;
    if (asset.isAnchor && asset.category === "character") score += 200;
    if (asset.approved) score += 20;
    if (linkedIds.has(asset.id)) score += 60;
    const nameLower = asset.name.trim().toLowerCase();
    if (nameLower.length >= 2 && hay.includes(nameLower)) score += 40;
    if (prevIds.has(asset.id)) {
      if (sameLocationAsPrev) score += 35;
      else if (asset.category !== "location") score += 20;
      else score += 6;
    }
    if (lockedCoreIds.has(asset.id) && asset.category !== "location") score += 12;
    if (asset.category === "character") score += 24;
    else if (asset.category === "location") score += 16;
    else score += 10;
    return score;
  };

  const ranked = [...pool].sort((a, b) => {
    const diff = scoreOf(b) - scoreOf(a);
    return diff !== 0 ? diff : a.assetIndex - b.assetIndex;
  });

  const chosen: SelectedIngredientAsset[] = [];
  const chosenIds = new Set<string>();

  const pushUnique = (item: SelectedIngredientAsset | undefined) => {
    if (!item || chosen.length >= cap || chosenIds.has(item.asset.id)) return;
    chosen.push(item);
    chosenIds.add(item.asset.id);
  };

  // 1. Always lock primary Character Anchor(s) first (up to 2 so location/prop still has room)
  const anchors = ranked.filter((x) => x.asset.isAnchor && x.asset.category === "character");
  for (const anc of anchors.slice(0, Math.min(2, cap))) {
    pushUnique(anc);
  }

  // 2. If no anchor character, pick top character first
  if (chosen.length === 0) {
    pushUnique(ranked.find((x) => x.asset.category === "character") ?? ranked[0]);
  }

  // 3. Prefer a matching/relevant location or second character + key prop while preserving score order
  const remaining = () => ranked.filter((x) => !chosenIds.has(x.asset.id));
  while (chosen.length < cap) {
    const rem = remaining();
    if (rem.length === 0) break;
    const hasLocation = chosen.some((x) => x.asset.category === "location");
    const bestLoc = !hasLocation
      ? rem.find((x) => x.asset.category === "location" && scoreOf(x) >= 36)
      : undefined;
    // If this is the last slot and we have no location yet, prefer a segment-matched location over an unmentioned prop
    if (chosen.length === cap - 1 && bestLoc && scoreOf(rem[0]) < scoreOf(bestLoc) + 25) {
      pushUnique(bestLoc);
      continue;
    }
    pushUnique(rem[0]);
  }

  // 4. Preserve slot positions from previous clip for shared assets (anchors stay first) so
  // Ingredient 1/2/3 never shuffle positions between consecutive clips and Flow can reuse uploads.
  if (prevSlot.size > 0 && chosen.length > 1) {
    const anchorCount = chosen.filter((x) => x.asset.isAnchor && x.asset.category === "character").length;
    const head = chosen.slice(0, anchorCount);
    const tail = chosen.slice(anchorCount).sort((a, b) => {
      const sa = prevSlot.has(a.asset.id) ? prevSlot.get(a.asset.id)! : 999;
      const sbSlot = prevSlot.has(b.asset.id) ? prevSlot.get(b.asset.id)! : 999;
      return sa - sbSlot;
    });
    return [...head, ...tail].slice(0, cap);
  }

  return chosen.slice(0, cap);
}

function buildIngredientsPrompt(params: {
  sb: StoryboardData;
  segment: StorySegment;
  prevSegment?: StorySegment;
  nextSegment?: StorySegment;
  frames: StoryFrame[];
  ingredients: SelectedIngredientAsset[];
  durationSec: number;
  totalSegments?: number;
  timeOfDay?: string;
  deliveryMode?: "ingredients" | "relay-frame";
}): string {
  const { sb, segment, frames, ingredients, durationSec, totalSegments = 1 } = params;
  return buildFlowIngredientsPrompt({
    sb,
    segment,
    prevSegment: params.prevSegment,
    nextSegment: params.nextSegment,
    totalSegments,
    durationSec,
    timeOfDay: params.timeOfDay,
    deliveryMode: params.deliveryMode,
    ingredients: ingredients.map((item) => ({
      category: item.asset.category,
      name: item.asset.name,
      desc: item.asset.visualDesc || item.asset.roleInScript || "",
    })),
    legacyBeats:
      frames.length > 0
        ? frames.map((f) => ({
            shot: `${SHOT_SIZE_META[f.shotSize]?.en || "medium shot"}, ${CAMERA_ANGLE_META[f.cameraAngle]?.en || "eye-level angle"}`,
            visual: cleanLine(f.visualPrompt || f.sceneSummary || f.title),
            dialogue: f.dialogue,
          }))
        : undefined,
  });
}

function buildSegmentTimestampPrompt(params: {
  segment: StorySegment;
  frames: StoryFrame[];
  durationSec: number;
  visualStyle: string;
  imageCount: number;
}): string {
  const { segment, frames, durationSec, visualStyle, imageCount } = params;
  const count = Math.max(1, frames.length);
  const lines: string[] = [];
  const clayLock =
    detectVisualMedium(visualStyle) === "clay-stopmotion"
      ? " STRICT CLAYMATION LOCK: Keep every character 100% handcrafted matte plasticine clay stop-motion puppet figurines (NEVER morph into real live-action humans or realistic human skin)."
      : "";

  if (imageCount === 1) {
    lines.push(
      `Use the attached image as the starting frame and visual reference. Animate this ${durationSec}-second cinematic scene in the exact style (${visualStyle}), keeping character likeness, wardrobe, lighting, and location completely consistent.${clayLock}`,
    );
  } else if (imageCount === 2) {
    lines.push(
      `Use the first image as the starting frame and the second image as the final frame, smoothly animating this ${durationSec}-second sequence in the exact style (${visualStyle}) while keeping character faces, clothing, and setting consistent.${clayLock}`,
    );
  } else {
    lines.push(
      `Use the ${imageCount} attached images in order as storyboard keyframes and character/environment visual references for this cohesive ${durationSec}-second sequence in the exact style (${visualStyle}). Preserve exact character faces, outfits, props, and lighting smoothly across every beat without jarring jump cuts.${clayLock}`,
    );
  }

  lines.push(`Scene: ${segment.title}${segment.locationHint ? ` (${segment.locationHint})` : ""}.`);

  const beatLines: string[] = [];
  for (let i = 0; i < count; i++) {
    const f = frames[i];
    const t0 = Math.floor((i * durationSec) / count);
    const t1 = i === count - 1 ? durationSec : Math.max(t0 + 1, Math.floor(((i + 1) * durationSec) / count));
    const shot = SHOT_SIZE_META[f.shotSize]?.en || "medium shot";
    const angle = CAMERA_ANGLE_META[f.cameraAngle]?.en || "eye-level angle";
    const visual = cleanLine(f.visualPrompt || f.sceneSummary || f.title);
    const dlg = f.dialogue.trim() ? ` Spoken Indonesian dialogue with natural lip-sync: "${cleanLine(f.dialogue)}".` : "";
    beatLines.push(`[${t0}-${t1}s] ${shot}, ${angle}. ${visual}.${dlg}`);
  }
  lines.push(...beatLines);

  const hasDialogue = frames.some((f) => Boolean(f.dialogue.trim()));
  lines.push(
    hasDialogue
      ? "Audio: Clear natural Indonesian voice acting matching lip movement, gentle matching ambient soundscape, subtle warm cinematic score, no on-screen text or subtitles."
      : "Audio: Natural atmospheric sound effects matching the environment and movement, subtle cinematic background score, no spoken dialogue, no on-screen text.",
  );

  return sanitizePromptForFlowPolicy(lines.join(" "), { kind: "video" }).prompt;
}

function buildTransitionPrompt(params: {
  fromFrame: StoryFrame;
  toFrame: StoryFrame;
  durationSec: number;
  visualStyle: string;
}): string {
  const { fromFrame, toFrame, durationSec, visualStyle } = params;
  const fromDesc = cleanLine(fromFrame.visualPrompt || fromFrame.sceneSummary || fromFrame.title);
  const toDesc = cleanLine(toFrame.visualPrompt || toFrame.sceneSummary || toFrame.title);
  const toShot = SHOT_SIZE_META[toFrame.shotSize]?.en || "medium shot";
  const toAngle = CAMERA_ANGLE_META[toFrame.cameraAngle]?.en || "eye-level angle";
  const dialogue = cleanLine(fromFrame.dialogue || toFrame.dialogue);
  const clayLock =
    detectVisualMedium(visualStyle) === "clay-stopmotion"
      ? "Keep every character 100% handcrafted matte plasticine clay stop-motion puppet figurines (NEVER morph into real live-action humans)."
      : "";

  const parts = [
    `Use the first image as the starting frame and the second image as the final frame.`,
    `In a single continuous ${durationSec}-second shot with smooth natural camera movement and no unwanted jump cuts, transition seamlessly from "${fromFrame.title}" (${fromDesc}) into "${toFrame.title}" (${toShot}, ${toAngle}: ${toDesc}).`,
    `Maintain exact character identity, clothing, lighting, and ${visualStyle} aesthetic throughout.`,
    clayLock,
    dialogue
      ? `Audio: Natural Indonesian dialogue "${dialogue}" with accurate lip-sync and realistic ambient sound, no on-screen text.`
      : `Audio: Realistic ambient environmental sound and subtle cinematic score, no dialogue, no on-screen text.`,
  ].filter(Boolean);
  return sanitizePromptForFlowPolicy(parts.join(" "), { kind: "video" }).prompt;
}

function buildSinglePanelPrompt(params: {
  frame: StoryFrame;
  durationSec: number;
  visualStyle: string;
}): string {
  const { frame, durationSec, visualStyle } = params;
  const shot = SHOT_SIZE_META[frame.shotSize]?.en || "medium shot";
  const angle = CAMERA_ANGLE_META[frame.cameraAngle]?.en || "eye-level angle";
  const desc = cleanLine(frame.visualPrompt || frame.sceneSummary || frame.title);
  const dialogue = cleanLine(frame.dialogue);
  const clayLock =
    detectVisualMedium(visualStyle) === "clay-stopmotion"
      ? "Keep every character 100% handcrafted matte plasticine clay stop-motion puppet figurines (NEVER morph into real live-action humans)."
      : "";

  const parts = [
    `Use this image as the starting frame. In a single unbroken ${durationSec}-second continuous shot (${shot}, ${angle}) with gentle cinematic camera motion and natural physics, animate: ${desc}.`,
    `Preserve exact character appearance, wardrobe, and ${visualStyle} look.`,
    clayLock,
    dialogue
      ? `Audio: Natural Indonesian spoken line "${dialogue}" with clear lip-sync and matching ambient sounds, no on-screen text.`
      : `Audio: Subtle atmospheric ambient sound effects matching the scene, no spoken dialogue, no on-screen text.`,
  ].filter(Boolean);
  return sanitizePromptForFlowPolicy(parts.join(" "), { kind: "video" }).prompt;
}

export function isFaceFreeShotType(shotType?: ShotType): boolean {
  return Boolean(shotType && isValidShotType(shotType) && !SHOT_TYPE_CATALOG[shotType].faceVisible);
}

/**
 * Determines whether Clip N should use Frames-to-Video Estafet from Clip N-1's end frame.
 * Critical character-consistency guard: NEVER relay from a face-free insert (e.g. hands/prop/aerial
 * with no faces or costumes) into a character-visible dialogue/reaction shot in "same-location" mode —
 * switching back to Ingredients re-locks exact character faces & signature outfits!
 * Likewise, a face-free insert itself stays on Location/Prop Ingredients unless user explicitly chooses "all-clips".
 */
export function isClipRelayEligibleForPlans(
  plan: Pick<OmniClipPlan, "sameLocationAsPrev" | "shotType" | "visualOnly">,
  prevPlan: Pick<OmniClipPlan, "shotType" | "visualOnly"> | null | undefined,
  relayMode: "same-location" | "all-clips" | "off" = "same-location",
  genre?: StoryGenre,
): boolean {
  if (!prevPlan || relayMode === "off") return false;
  if (relayMode === "all-clips") return true;
  // POV: Explainer continuously evolves ONE Master Stage / Diorama layer-by-layer —
  // always relay from Clip N-1's ending frame even if sub-layer location hints vary!
  if (genre === "pov-explainer") return true;
  if (!plan.sameLocationAsPrev) return false;
  // POV: Series relays seamlessly across same-room shots (including pushing INTO an insert-macro),
  // EXCEPT when pulling back OUT of a face-free `insert-macro` into a character-visible shot —
  // there we MUST switch back to Ingredients (+ same-room spatial bridge) so Veo re-locks exact faces & outfits!
  if (genre === "pov-series") {
    if (prevPlan.shotType === "insert-macro" && plan.shotType !== "insert-macro") return false;
    return true;
  }
  if (isFaceFreeShotType(prevPlan.shotType)) return false;
  if (isFaceFreeShotType(plan.shotType)) return false;
  return true;
}

/**
 * Builds an ordered list of Google Flow / Veo 3.1 animation clip plans from the project's
 * approved Ingredients assets (0 storyboard panel images required) or storyboard panels.
 */
export function buildOmniClipPlans(
  project: NmcProject,
  options: {
    mode: OmniAnimationMode;
    durationSec?: number;
    resolution?: OmniResolution;
    forceRelayAll?: boolean;
  },
): OmniClipPlan[] {
  const sb = ensureStoryboard(project);
  const segments = getStoryboardSegments(sb);
  const ordered = reindexStoryboardFrames(sb.frames, segments);
  const resolution: OmniResolution = options.resolution ?? "720p";
  const durationSec = clampOmniDuration(options.durationSec, options.mode);

  const plans: OmniClipPlan[] = [];

  if (options.mode === "ingredients") {
    const resolvedStyle = resolveEditStyle(sb.editStyle);
    const isMicrodrama = resolvedStyle === "microdrama";
    const isHybrid = resolvedStyle === "hybrid";
    const isPovExplainer = sb.genre === "pov-explainer";
    const isPovSeries = sb.genre === "pov-series";
    const isPovGenre = isPovExplainer || isPovSeries;
    const resolvedSegments =
      isMicrodrama || isHybrid || isPovGenre
        ? inferMicrodramaShotDefaults(segments, resolvedStyle, sb.genre)
        : segments;
    const defaultFlowSourceDur = isMicrodrama && options.durationSec === undefined ? 4 : durationSec;
    const safeDuration = clampOmniDuration(defaultFlowSourceDur, "ingredients");
    const timesOfDay = resolveSegmentTimesOfDay(resolvedSegments);
    let prevPicked: SelectedIngredientAsset[] | undefined;
    const lockedCoreIds = new Set<string>();

    resolvedSegments.forEach((seg, idx) => {
      const prevSeg = idx > 0 ? resolvedSegments[idx - 1] : undefined;
      const nextSeg = idx < resolvedSegments.length - 1 ? resolvedSegments[idx + 1] : undefined;
      // POV: Explainer always stays on ONE continuous evolving Master Stage / Diorama across all steps
      const sameLocationAsPrev = isPovExplainer ? Boolean(prevSeg) : isSameLocation(prevSeg, seg);
      const segFrames = ordered.filter((f) => f.segmentId === seg.id);
      const shotMeta = seg.shotType && isValidShotType(seg.shotType) ? SHOT_TYPE_CATALOG[seg.shotType] : undefined;
      const faceFreeInsert = Boolean(shotMeta && !shotMeta.faceVisible);
      // Hybrid Adaptive & POV modes: each clip picks its OWN native Flow duration (8s multi-shot/long-hold vs 4s/6s beats)!
      const clipFlowDurationSec = isHybrid || isPovGenre
        ? clampOmniDuration(seg.flowClipSec ?? (seg.visualOnly ? 4 : isPovGenre ? 4 : 8), "ingredients")
        : safeDuration;

      // For face-free macro/aerial inserts (non-POV), prioritize Location & Prop assets so Veo doesn't force a face close-up.
      // For POV: Explainer / POV: Series, keep core stage/character assets locked consistently as fallback too!
      const assetPool = faceFreeInsert && !isPovGenre
        ? (() => {
            const nonChars = sb.assets.filter((a) => a.category !== "character" && Boolean(getSelectedAssetImage(a)));
            return nonChars.length > 0 ? nonChars : sb.assets;
          })()
        : sb.assets;

      const lockAcrossFaceFree = isPovGenre;
      const picked = selectSegmentIngredientAssets(seg, segFrames, assetPool, 3, {
        prevPicked: faceFreeInsert && !lockAcrossFaceFree ? undefined : prevPicked,
        sameLocationAsPrev: faceFreeInsert && !lockAcrossFaceFree ? false : sameLocationAsPrev,
        lockedCoreIds: faceFreeInsert && !lockAcrossFaceFree ? undefined : lockedCoreIds,
      });
      if (idx === 0) {
        for (const p of picked) lockedCoreIds.add(p.asset.id);
      }
      if (!faceFreeInsert || lockAcrossFaceFree) prevPicked = picked;

      const images: OmniInputImage[] = picked.map(({ asset, assetIndex, dataUrl }) => {
        const dec = parseDataUrlBase64(dataUrl);
        const catShort = ASSET_CATEGORY_ID_SHORT[asset.category] || "Aset";
        return {
          label: `${catShort}: ${asset.name}`,
          fileName: buildAssetPackFileName(asset, assetIndex, dec?.ext || "jpg"),
          dataUrl,
        };
      });

      const targetTrimSec =
        isMicrodrama || isHybrid
          ? clampShotDuration(
              seg.durationSec,
              resolvedStyle,
              seg.multiShotBeats ? Math.min(clipFlowDurationSec, 7.6) : shotMeta?.defaultDurationSec ?? 3.0,
            )
          : Number(seg.durationSec) > 0
            ? Number(seg.durationSec)
            : undefined;

      const effectiveVo = seg.visualOnly
        ? []
        : seg.voLines && seg.voLines.length > 0
          ? seg.voLines
          : extractVoLinesFromSegment(seg, sb.assets);
      const voStats = voBudgetStatus(effectiveVo, targetTrimSec ?? clipFlowDurationSec);

      const prompt = buildIngredientsPrompt({
        sb,
        segment: seg,
        prevSegment: prevSeg,
        nextSegment: nextSeg,
        frames: segFrames,
        ingredients: picked,
        durationSec: clipFlowDurationSec,
        totalSegments: resolvedSegments.length,
        timeOfDay: timesOfDay[idx],
        deliveryMode: "ingredients",
      });

      const relayPrompt =
        prevSeg && (sameLocationAsPrev || isPovExplainer || Boolean(options.forceRelayAll))
          ? buildIngredientsPrompt({
              sb,
              segment: seg,
              prevSegment: prevSeg,
              nextSegment: nextSeg,
              frames: segFrames,
              ingredients: picked,
              durationSec: clipFlowDurationSec,
              totalSegments: resolvedSegments.length,
              timeOfDay: timesOfDay[idx],
              deliveryMode: "relay-frame",
            })
          : undefined;

      const bridgeLabel = prevSeg
        ? sameLocationAsPrev
          ? "sambung lokasi sama"
          : "transisi lokasi mulus"
        : "klip pembuka";

      plans.push({
        id: `ing-${seg.id}`,
        label: `Segmen ${String(seg.index).padStart(2, "0")}: ${seg.title}`,
        mode: "ingredients",
        segmentId: seg.id,
        segmentIndex: seg.index,
        frameIds: segFrames.map((f) => f.id),
        durationSec: clipFlowDurationSec,
        targetTrimSec,
        multiShotBeats: seg.multiShotBeats,
        trimStartSec: seg.trimStartSec,
        shotType: seg.shotType,
        transitionOut: seg.transitionOut,
        lCutTailSec: seg.lCutTailSec,
        visualOnly: seg.visualOnly,
        resolution,
        aspectRatio: sb.aspectRatio,
        images,
        prompt,
        relayPrompt,
        hasFlowShot: Boolean(seg.flowShot?.actionPrompt?.trim()),
        sameLocationAsPrev,
        voWords: voStats.words,
        voBudget: voStats.budget,
        voOver: voStats.over,
        summary:
          images.length > 0
            ? `${seg.multiShotBeats ? "8s Multi-Shot · " : ""}${shotMeta ? `${shotMeta.shortLabel} · ` : ""}Ingredients (${images.length} aset: ${picked.map((x) => x.asset.name).join(", ")}) · ${bridgeLabel}`
            : `${seg.multiShotBeats ? "8s Multi-Shot · " : ""}${shotMeta ? `${shotMeta.shortLabel} · ` : ""}Mode Ingredients (belum ada gambar aset ACC) · ${bridgeLabel}`,
      });
    });
    return plans;
  }

  if (options.mode === "segment") {
    segments.forEach((seg) => {
      const segFrames = ordered.filter((f) => f.segmentId === seg.id);
      if (segFrames.length === 0) return;

      // Clean First + Last Frame interpolation per segment:
      // send ONLY Panel 1 (Frame Awal) and Final Panel (Frame Akhir) for smooth, effortless Omni 1.2 video generation.
      const drawnFrames = segFrames
        .map((f, idx) => ({ frame: f, idx, img: getSelectedFrameImage(f) }))
        .filter((x): x is { frame: StoryFrame; idx: number; img: string } => Boolean(x.img));

      const picked =
        drawnFrames.length <= 1
          ? drawnFrames
          : [drawnFrames[0], drawnFrames[drawnFrames.length - 1]];

      const images: OmniInputImage[] = picked.map(({ frame: f, idx, img }, pos) => {
        const pNum = f.panelNumber ?? idx + 1;
        const dec = parseDataUrlBase64(img);
        const role = pos === 0 ? "Awal" : "Akhir";
        return {
          label: `${role}: Panel ${pNum} (${f.title})`,
          fileName: `keyframes/S${String(seg.index).padStart(2, "0")}_P${String(pNum).padStart(2, "0")}.${dec?.ext || "jpg"}`,
          dataUrl: img,
        };
      });

      const safeDuration = clampOmniDuration(durationSec, "segment");
      const prompt = buildSegmentTimestampPrompt({
        segment: seg,
        frames: segFrames,
        durationSec: safeDuration,
        visualStyle: sb.visualStyle,
        imageCount: images.length,
      });

      const firstPanelNum = picked[0] ? picked[0].frame.panelNumber ?? picked[0].idx + 1 : 1;
      const lastPanelNum =
        picked.length >= 2
          ? picked[1].frame.panelNumber ?? picked[1].idx + 1
          : firstPanelNum;

      plans.push({
        id: `seg-${seg.id}`,
        label: `Segmen ${String(seg.index).padStart(2, "0")}: ${seg.title}`,
        mode: "segment",
        segmentId: seg.id,
        segmentIndex: seg.index,
        frameIds: segFrames.map((f) => f.id),
        durationSec: safeDuration,
        resolution,
        aspectRatio: sb.aspectRatio,
        images,
        prompt,
        summary:
          images.length >= 2
            ? `Frame Awal (P${firstPanelNum}) → Frame Akhir (P${lastPanelNum})`
            : images.length === 1
              ? `Frame Awal (P${firstPanelNum})`
              : `${segFrames.length} panel (belum ada gambar)`,
      });
    });
    return plans;
  }

  if (options.mode === "transition") {
    segments.forEach((seg) => {
      const segFrames = ordered.filter((f) => f.segmentId === seg.id);
      if (segFrames.length === 0) return;

      const drawnSegFrames = segFrames.filter((f) => Boolean(getSelectedFrameImage(f)));
      const chainFrames = drawnSegFrames.length >= 2 ? drawnSegFrames : drawnSegFrames.length === 1 ? drawnSegFrames : segFrames;

      if (chainFrames.length === 1) {
        const f = chainFrames[0];
        const img = getSelectedFrameImage(f);
        const dec = img ? parseDataUrlBase64(img) : null;
        plans.push({
          id: `tr-${f.id}`,
          label: `S${seg.index} · Panel ${f.panelNumber ?? 1}: ${f.title}`,
          mode: "transition",
          segmentId: seg.id,
          segmentIndex: seg.index,
          frameIds: [f.id],
          durationSec,
          resolution,
          aspectRatio: sb.aspectRatio,
          images: img
            ? [
                {
                  label: `Panel ${f.panelNumber ?? 1}: ${f.title}`,
                  fileName: `keyframes/S${String(seg.index).padStart(2, "0")}_P${String(f.panelNumber ?? 1).padStart(2, "0")}.${dec?.ext || "jpg"}`,
                  dataUrl: img,
                },
              ]
            : [],
          prompt: buildSinglePanelPrompt({ frame: f, durationSec, visualStyle: sb.visualStyle }),
          summary: "Single panel (1 keyframe)",
        });
        return;
      }

      for (let i = 0; i < chainFrames.length - 1; i++) {
        const a = chainFrames[i];
        const b = chainFrames[i + 1];
        const pA = a.panelNumber ?? i + 1;
        const pB = b.panelNumber ?? i + 2;
        const imgA = getSelectedFrameImage(a);
        const imgB = getSelectedFrameImage(b);
        const images: OmniInputImage[] = [];
        if (imgA) {
          const dec = parseDataUrlBase64(imgA);
          images.push({
            label: `Start: Panel ${pA} (${a.title})`,
            fileName: `keyframes/S${String(seg.index).padStart(2, "0")}_P${String(pA).padStart(2, "0")}.${dec?.ext || "jpg"}`,
            dataUrl: imgA,
          });
        }
        if (imgB) {
          const dec = parseDataUrlBase64(imgB);
          images.push({
            label: `End: Panel ${pB} (${b.title})`,
            fileName: `keyframes/S${String(seg.index).padStart(2, "0")}_P${String(pB).padStart(2, "0")}.${dec?.ext || "jpg"}`,
            dataUrl: imgB,
          });
        }

        plans.push({
          id: `tr-${a.id}-${b.id}`,
          label: `S${seg.index} · Panel ${pA} → Panel ${pB}: ${a.title} → ${b.title}`,
          mode: "transition",
          segmentId: seg.id,
          segmentIndex: seg.index,
          frameIds: [a.id, b.id],
          durationSec,
          resolution,
          aspectRatio: sb.aspectRatio,
          images,
          prompt: buildTransitionPrompt({
            fromFrame: a,
            toFrame: b,
            durationSec,
            visualStyle: sb.visualStyle,
          }),
          summary: `Interpolasi Panel ${pA} → Panel ${pB} (${durationSec} dtk)`,
        });
      }
    });
    return plans;
  }

  // Per-Panel Image-to-Video mode
  segments.forEach((seg) => {
    const segFrames = ordered.filter((f) => f.segmentId === seg.id);
    segFrames.forEach((f, idx) => {
      const pNum = f.panelNumber ?? idx + 1;
      const img = getSelectedFrameImage(f);
      const dec = img ? parseDataUrlBase64(img) : null;
      plans.push({
        id: `panel-${f.id}`,
        label: `S${seg.index} · Panel ${pNum}: ${f.title}`,
        mode: "panel",
        segmentId: seg.id,
        segmentIndex: seg.index,
        frameIds: [f.id],
        durationSec,
        resolution,
        aspectRatio: sb.aspectRatio,
        images: img
          ? [
              {
                label: `Panel ${pNum}: ${f.title}`,
                fileName: `keyframes/S${String(seg.index).padStart(2, "0")}_P${String(pNum).padStart(2, "0")}.${dec?.ext || "jpg"}`,
                dataUrl: img,
              },
            ]
          : [],
        prompt: buildSinglePanelPrompt({ frame: f, durationSec, visualStyle: sb.visualStyle }),
        summary: `Image-to-Video (${durationSec} dtk · ${f.shotSize})`,
      });
    });
  });

  return plans;
}

/**
 * Generates a ready-to-paste Master Prompt for Antigravity or Google Flow to animate the entire storyboard.
 */
export function buildAntigravityGeminiHandoff(project: NmcProject, plans: OmniClipPlan[]): string {
  const sb = ensureStoryboard(project);
  const segments = getStoryboardSegments(sb);
  const totalSec = plans.reduce((s, p) => s + p.durationSec, 0);
  const isIngredients = plans.some((p) => p.mode === "ingredients");

  const lines: string[] = [
    `# Permintaan Animasi Storyboard (Google Flow / Veo 3.1)`,
    "",
    `Tolong animasikan seluruh storyboard proyek **"${project.name}"** menjadi video sinematik lengkap dengan audio & dialog yang tersinkronisasi.`,
    "",
    `- **Gaya Visual Wajib:** ${sb.visualStyle}`,
    `- **Rasio:** ${sb.aspectRatio} · **Total Segmen:** ${segments.length} · **Total Klip Rencana:** ${plans.length} (~${totalSec} detik)`,
    `- **Target Model Video:** Google Flow / Veo 3.1 (${isIngredients ? "Ingredients to Video · 1–3 aset referensi per klip" : "interpolasi Frame Awal → Frame Akhir 8 dtk per klip"})`,
    "",
    `## Instruksi Kerja`,
    isIngredients
      ? `1. Gunakan 1–3 gambar referensi karakter/lokasi/properti pada folder \`assets/\` dari paket ZIP terlampir di mode **Ingredients to Video** agar wajah, pakaian, properti, dan pencahayaan tetap 100% konsisten tanpa perlu panel storyboard.`
      : `1. Gunakan file keyframe pada folder \`keyframes/\` (dan acuan karakter ACC pada \`assets/\`) dari paket ZIP terlampir agar wajah, pakaian, dan pencahayaan tetap 100% konsisten.`,
    `2. Animasikan setiap klip di bawah secara berurutan menggunakan Google Flow (Veo 3.1).`,
    `3. Gabungkan seluruh klip menjadi satu video MP4 utuh beresolusi 1080p dengan transisi halus dan audio seimbang.`,
    "",
    `## Daftar Klip & Prompt Siap Jalan`,
  ];

  plans.forEach((plan, idx) => {
    lines.push(
      "",
      `### Klip ${String(idx + 1).padStart(2, "0")} — ${plan.label} (${plan.durationSec} dtk · ${plan.resolution})`,
      `- **Gambar Input (${plan.images.length}):** ${plan.images.map((im) => `\`${im.fileName}\``).join(", ") || "(Text-to-Video)"}`,
      `- **Prompt Animasi:**`,
      "```text",
      plan.prompt,
      "```",
    );
  });

  return lines.join("\n") + "\n";
}

export function buildOmniPromptsMarkdown(project: NmcProject, plans: OmniClipPlan[]): string {
  const sb = ensureStoryboard(project);
  const isIngredients = plans.some((p) => p.mode === "ingredients");
  const lines: string[] = [
    `# Prompt Animasi Google Flow / Veo 3.1 - ${project.name}`,
    "",
    `- Model: Google Flow (Veo 3.1 Lite / Veo 3.1 Fast)`,
    `- Rasio: \`${sb.aspectRatio}\` · Gaya Visual: ${sb.visualStyle}`,
    isIngredients
      ? `- Catatan: Pilih mode **Ingredients to Video** di Google Flow lalu lampirkan 1–3 gambar aset (\`assets/\`) sesuai daftar di bawah.`
      : `- Catatan: Lampirkan gambar keyframe sesuai urutan di bawah untuk interpolasi Frame Awal → Frame Akhir.`,
    "",
  ];

  plans.forEach((plan, idx) => {
    lines.push(
      `## ${String(idx + 1).padStart(2, "0")}. ${plan.label}`,
      `- Mode: **${plan.mode}** · Durasi: **${plan.durationSec}s** · Resolusi: **${plan.resolution}**`,
      `- Urutan Gambar Lampiran: ${plan.images.map((im, i) => `${i + 1}. \`${im.fileName}\``).join(" | ") || "(Belum ada gambar)"}`,
      "",
      "```text",
      plan.prompt,
      "```",
      "",
    );
  });

  return lines.join("\n");
}

/**
 * Generates a JSON batch file directly compatible with Google's official `gemini-omni-flash-api`
 * `generate_video.py --batch omni_batch_jobs.json` CLI runner.
 */
export function buildOmniBatchJobsJson(project: NmcProject, plans: OmniClipPlan[]): string {
  const slug =
    project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "storyboard";

  const jobs = plans.map((plan, idx) => {
    const base: Record<string, unknown> = {
      prompt: plan.prompt,
      duration: plan.durationSec,
      resolution: plan.resolution,
      aspect_ratio: plan.aspectRatio,
      output: `renders/${slug}_clip_${String(idx + 1).padStart(2, "0")}.mp4`,
    };
    if (plan.mode === "ingredients" && plan.images.length > 0) {
      base.mode = "ingredients";
      base.ingredients = plan.images.slice(0, 3).map((im) => im.fileName);
    } else if ((plan.mode === "segment" || plan.mode === "transition") && plan.images.length >= 2) {
      base.first_frame = plan.images[0].fileName;
      base.last_frame = plan.images[1].fileName;
    } else if (plan.images.length === 1) {
      base.first_frame = plan.images[0].fileName;
    } else if (plan.images.length > 1) {
      base.image = plan.images.map((im) => im.fileName);
    }
    return base;
  });

  return JSON.stringify(jobs, null, 2) + "\n";
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Clean subfolder name inside Downloads/ used by Flow Connector `--folder`.
 */
export function buildFlowConnectorFolderSlug(projectName: string): string {
  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 36) || "proyek";
  return `nmcgen-${slug}`;
}

/**
 * Extracts a 1-based clip/segment index from a downloaded video filename
 * (supports Flow Connector's `--index` prefix like `1 - ...mp4` as well as `S01_...mp4` / `clip-02.mp4`).
 */
export function extractVideoIndexFromFilename(filename: string): number | null {
  const base = (filename.split(/[/\\]/).pop() || filename).trim();
  const leading = base.match(/^0?([1-9]\d?)(?:\s*[-_. ]|$)/);
  if (leading) {
    const n = Number(leading[1]);
    if (n >= 1 && n <= 99) return n;
  }
  const tagged = base.match(/(?:^|[\s_-])(?:s|seg|segmen|clip|klip)[\s_-]?0?([1-9]\d?)(?:\b|[._-])/i);
  if (tagged) {
    const n = Number(tagged[1]);
    if (n >= 1 && n <= 99) return n;
  }
  return null;
}

/**
 * Matches a newly downloaded video file (from Downloads/ or Downloads/<folder>/) to the exact target clip plan.
 * Prioritizes `--index` / segment number in filename so out-of-order Flow Connector batch finishes still land accurately.
 */
export function matchDownloadedVideoToPlan(
  filename: string,
  plans: OmniClipPlan[],
  attachedIds: ReadonlySet<string>,
  waitingPlanId?: string | null,
): OmniClipPlan | null {
  const indexed = extractVideoIndexFromFilename(filename);
  if (indexed !== null && indexed >= 1 && indexed <= plans.length) {
    const byIdx = plans[indexed - 1];
    if (byIdx && !attachedIds.has(byIdx.id)) return byIdx;
  }
  if (waitingPlanId) {
    const waiting = plans.find((p) => p.id === waitingPlanId && !attachedIds.has(p.id));
    if (waiting) return waiting;
  }
  return plans.find((p) => !attachedIds.has(p.id)) ?? null;
}

/**
 * Generates a verified `flow-auto` CLI command for `flow-connector-cli` (Flow Connector Chrome Extension).
 */
export function buildFlowConnectorCliCommand(
  plan: OmniClipPlan,
  options: {
    index: number;
    folderSlug: string;
    model?: FlowConnectorVideoModel;
    wait?: boolean;
  },
): string {
  const model: FlowConnectorVideoModel = options.model ?? "veo-3.1-lite";
  const isIngredients = plan.mode === "ingredients";
  const mode =
    plan.images.length > 0
      ? isIngredients
        ? "flow-ingredients-to-video"
        : "flow-frame-to-video"
      : "flow-text-to-video";
  const safePrompt = plan.prompt
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n+/g, " ")
    .trim();
  const resFlag = plan.resolution === "360p" ? "360p" : "720p";

  const parts: string[] = [
    "flow-auto",
    "generate",
    "create",
    mode,
    `--prompt "${safePrompt}"`,
  ];

  for (const im of plan.images.slice(0, isIngredients ? 3 : 2)) {
    parts.push(`--image "./${im.fileName}"`);
  }

  parts.push(`--model ${model}`);
  parts.push(`--aspect-ratio ${plan.aspectRatio}`);
  parts.push(`--resolution ${resFlag}`);
  parts.push(`--index ${options.index}`);
  parts.push(`--folder ${options.folderSlug}`);
  if (options.wait) {
    parts.push("--wait", "--wait-timeout 15");
  }
  return parts.join(" ");
}

/**
 * Generates a ready-to-paste prompt for AI Coding Agents (Antigravity Desktop / Claude Code / Cursor / Gemini CLI)
 * connected to the Flow Connector Chrome Extension (`flow-connector-cli` / `flow-auto-mcp`).
 */
export function buildFlowConnectorAgentPrompt(
  project: NmcProject,
  plans: OmniClipPlan[],
  options?: { model?: FlowConnectorVideoModel },
): string {
  const sb = ensureStoryboard(project);
  const model: FlowConnectorVideoModel = options?.model ?? "veo-3.1-lite";
  const folderSlug = buildFlowConnectorFolderSlug(project.name);
  const isIngredients = plans.some((p) => p.mode === "ingredients");

  const lines: string[] = [
    `# Otomatisasi Google Flow via Flow Connector - ${project.name}`,
    "",
    `Tolong jalankan animasi otomatis seluruh segmen proyek **"${project.name}"** di Google Flow menggunakan **Flow Connector** (\`flow-auto\` / MCP \`flow-connector\`).`,
    "",
    `- **Model Target:** \`${model}\` (Veo 3.1 · 8 dtk · ${isIngredients ? "Ingredients to Video (1–3 Aset)" : "Frame Awal & Akhir"})`,
    `- **Rasio:** \`${sb.aspectRatio}\` · **Total Klip:** ${plans.length}`,
    `- **Folder Unduhan Wajib (\`--folder\`):** \`${folderSlug}\` (agar nmcGen otomatis menangkap semua MP4 via Pantau Downloads)`,
    "",
    `## Langkah Eksekusi`,
    `1. Cek koneksi dulu dengan \`flow-auto status --site flow\`. Pastikan tab \`https://flow.google.com\` terbuka & terlihat di Chrome Desktop.`,
    `2. Pastikan folder proyek ini adalah folder hasil ekstrak paket ZIP dari nmcGen (berisi folder \`${isIngredients ? "assets/" : "keyframes/"}\` dan \`run_flow_connector.mjs\`).`,
    `3. Cara tercepat: jalankan \`node run_flow_connector.mjs\` di terminal (atau jalankan perintah \`flow-auto generate create\` per klip di bawah tanpa \`--wait\` agar masuk antrean batch dengan \`--index 1..${plans.length}\`, lalu pantau dengan \`flow-auto generate list\`).`,
    `4. Setelah selesai, jalankan \`flow-auto generate list --failed --run ${folderSlug}\` dan laporkan daftar file MP4 yang sudah tersimpan di \`Downloads/${folderSlug}/\`.`,
    "",
    `## Daftar Klip Siap Kirim (${isIngredients ? "Ingredients 1–3 Aset" : "Frame Awal → Akhir"})`,
  ];

  plans.forEach((plan, idx) => {
    const cmd = buildFlowConnectorCliCommand(plan, {
      index: idx + 1,
      folderSlug,
      model,
      wait: plans.length === 1,
    });
    lines.push(
      "",
      `### Klip ${String(idx + 1).padStart(2, "0")} — ${plan.label} (${plan.summary})`,
      `- **${plan.mode === "ingredients" ? "Aset Ingredients" : "Keyframe"}:** ${plan.images.map((im) => `\`${im.fileName}\``).join(plan.mode === "ingredients" ? ", " : " → ") || "(Text-to-Video)"}`,
      "```bash",
      cmd,
      "```",
    );
  });

  return lines.join("\n") + "\n";
}

/**
 * Generates a self-contained cross-platform Node.js 20+ runner (`run_flow_connector.mjs`)
 * that drives Flow Connector CLI (`flow-auto`) for all or a single segment with zero shell-quoting bugs.
 */
export function buildFlowConnectorRunnerScript(
  project: NmcProject,
  plans: OmniClipPlan[],
  options?: { model?: FlowConnectorVideoModel },
): string {
  const defaultModel: FlowConnectorVideoModel = options?.model ?? "veo-3.1-lite";
  const folderSlug = buildFlowConnectorFolderSlug(project.name);

  const manifest = plans.map((plan, idx) => {
    const isIngredients = plan.mode === "ingredients";
    return {
      index: idx + 1,
      label: plan.label,
      mode:
        plan.images.length > 0
          ? isIngredients
            ? "flow-ingredients-to-video"
            : "flow-frame-to-video"
          : "flow-text-to-video",
      images: plan.images.slice(0, isIngredients ? 3 : 2).map((im) => im.fileName),
      durationSec: plan.durationSec,
      resolution: plan.resolution === "360p" ? "360p" : "720p",
      aspectRatio: plan.aspectRatio,
      prompt: plan.prompt,
    };
  });

  return [
    "#!/usr/bin/env node",
    "// Auto-generated by nmcGen — Flow Connector Automated Runner (Node.js 20+)",
    '// Membutuhkan Chrome Desktop + Ekstensi "Flow Connector" + CLI: npm install -g flow-connector-cli',
    'import { spawnSync } from "node:child_process";',
    'import { existsSync } from "node:fs";',
    'import { dirname, join } from "node:path";',
    'import { fileURLToPath } from "node:url";',
    "",
    "const __dirname = dirname(fileURLToPath(import.meta.url));",
    'const IS_WIN = process.platform === "win32";',
    `const PROJECT_NAME = ${JSON.stringify(project.name)};`,
    `const DEFAULT_FOLDER = ${JSON.stringify(folderSlug)};`,
    `const DEFAULT_MODEL = ${JSON.stringify(defaultModel)};`,
    `const JOBS = ${JSON.stringify(manifest, null, 2)};`,
    "",
    "function parseArgs(argv) {",
    "  const out = { segment: null, model: DEFAULT_MODEL, folder: DEFAULT_FOLDER, waitEach: false };",
    "  for (let i = 0; i < argv.length; i++) {",
    "    const a = argv[i];",
    '    if ((a === "--segment" || a === "-s") && argv[i + 1]) {',
    "      out.segment = Number(argv[++i]);",
    '    } else if ((a === "--model" || a === "-m") && argv[i + 1]) {',
    "      out.model = argv[++i];",
    '    } else if ((a === "--folder" || a === "-f") && argv[i + 1]) {',
    "      out.folder = argv[++i];",
    '    } else if (a === "--wait-each") {',
    "      out.waitEach = true;",
    "    }",
    "  }",
    "  return out;",
    "}",
    "",
    "function runFlowAuto(args, stdinText) {",
    '  return spawnSync("flow-auto", args, {',
    "    cwd: __dirname,",
    "    input: stdinText,",
    '    encoding: "utf8",',
    "    shell: IS_WIN,",
    "  });",
    "}",
    "",
    "function sleep(ms) {",
    "  return new Promise((resolve) => setTimeout(resolve, ms));",
    "}",
    "",
    "async function main() {",
    "  const opts = parseArgs(process.argv.slice(2));",
    '  console.log("\\n=== nmcGen x Flow Connector Runner ===");',
    '  console.log("Proyek :", PROJECT_NAME);',
    '  console.log("Model  :", opts.model);',
    '  console.log("Folder : Downloads/" + opts.folder + "/");',
    "",
    '  const ver = runFlowAuto(["--version"]);',
    "  if (ver.error || ver.status !== 0) {",
    '    console.error("\\n[!] CLI \'flow-auto\' belum terpasang di komputer ini.");',
    '    console.error("    Jalankan sekali di terminal: npm install -g flow-connector-cli");',
    '    console.error("    Lalu pasang ekstensi Chrome: Flow Connector (srijan-kaiwart/flow-connector)");',
    "    process.exit(1);",
    "  }",
    '  console.log("CLI    :", (ver.stdout || "").trim());',
    "",
    '  const st = runFlowAuto(["status", "--site", "flow"]);',
    '  if (st.stdout) console.log("\\nStatus Flow Connector:\\n" + st.stdout.trim());',
    "  if (st.stderr) console.error(st.stderr.trim());",
    '  console.log("\\n[Tips] Pastikan tab https://flow.google.com terbuka & terlihat di Chrome Desktop (jangan diminimize).");',
    '  console.log("[Tips] Aktifkan \'Pantau Downloads\' di nmcGen agar MP4 hasil render otomatis menempel ke segmen!\\n");',
    "",
    "  const selected = opts.segment ? JOBS.filter((j) => j.index === opts.segment) : JOBS;",
    "  if (selected.length === 0) {",
    '    console.error("Segmen/klip tidak ditemukan. Total klip tersedia:", JOBS.length);',
    "    process.exit(1);",
    "  }",
    "",
    "  const shouldWaitPerJob = selected.length === 1 || opts.waitEach;",
    "  const submitted = [];",
    "",
    "  for (const job of selected) {",
    "    for (const imgPath of job.images) {",
    "      if (!existsSync(join(__dirname, imgPath))) {",
    '        console.error("[!] File gambar tidak ditemukan: " + imgPath + " (pastikan ekstrak seluruh isi ZIP).");',
    "        process.exit(1);",
    "      }",
    "    }",
    "",
    '    const args = ["generate", "create", job.mode];',
    "    for (const imgPath of job.images) {",
    '      args.push("--image", imgPath);',
    "    }",
    '    args.push("--model", opts.model);',
    '    args.push("--aspect-ratio", job.aspectRatio);',
    '    args.push("--resolution", job.resolution);',
    '    args.push("--index", String(job.index));',
    '    args.push("--folder", opts.folder);',
    "    if (shouldWaitPerJob) {",
    '      args.push("--wait", "--wait-timeout", "15");',
    "    }",
    "",
    '    console.log("[" + job.index + "/" + JOBS.length + "] Mengirim: " + job.label + " (" + job.images.length + " gambar)...");',
    "    const res = runFlowAuto(args, job.prompt);",
    '    if (res.stdout && res.stdout.trim()) console.log("  ->", res.stdout.trim());',
    '    if (res.stderr && res.stderr.trim()) console.error("  [info]", res.stderr.trim());',
    "    if (res.status !== 0) {",
    '      console.error("  [!] Gagal mengirim Klip " + job.index + ". Lanjut ke klip berikutnya...");',
    "    } else {",
    "      submitted.push(job.index);",
    "    }",
    "  }",
    "",
    "  if (shouldWaitPerJob) {",
    '    console.log("\\nSelesai! Cek hasil MP4 di folder Downloads/" + opts.folder + "/");',
    "    return;",
    "  }",
    "",
    '  console.log("\\n" + submitted.length + " klip sudah masuk antrean Flow Connector! Memantau progres sampai selesai...");',
    '  console.log("(Tekan Ctrl+C untuk menutup log saja; antrean tetap jalan di Chrome, atau jalankan \'flow-auto stop --site flow\'.)\\n");',
    "",
    "  for (;;) {",
    "    await sleep(10000);",
    '    const list = runFlowAuto(["generate", "list"]);',
    '    const out = (list.stdout || "").trim();',
    "    const activeLines = out",
    "      .split(/\\r?\\n/)",
    "      .filter((ln) => /\\b(queued|running|downloading|waiting_for_extension)\\b/i.test(ln));",
    "    if (activeLines.length === 0) {",
    '      console.log("\\nSemua antrean Flow Connector selesai!");',
    "      break;",
    "    }",
    '    console.log("[" + new Date().toLocaleTimeString() + "] Masih memproses " + activeLines.length + " klip di Google Flow...");',
    "  }",
    "",
    '  const failed = runFlowAuto(["generate", "list", "--failed", "--run", opts.folder]);',
    "  if (failed.stdout && failed.stdout.trim()) {",
    '    console.log("\\nRingkasan klip gagal (jika ada):\\n" + failed.stdout.trim());',
    "  }",
    '  console.log("\\nSelesai! Hasil MP4 tersimpan di Downloads/" + opts.folder + "/");',
    '  console.log("Buka kembali tab nmcGen (dengan \'Pantau Downloads\' aktif) untuk melihat semua video terpasang otomatis.");',
    "}",
    "",
    "main().catch((err) => {",
    '  console.error("Error:", err);',
    "  process.exit(1);",
    "});",
    "",
  ].join("\n");
}

export function buildFlowConnectorBatWrapper(): string {
  return '@echo off\r\nchcp 65001 >nul\r\ncd /d "%~dp0"\r\nnode run_flow_connector.mjs %*\r\necho.\r\npause\r\n';
}

export function buildFlowConnectorCommandWrapper(): string {
  return '#!/bin/bash\ncd "$(dirname "$0")"\nnode ./run_flow_connector.mjs "$@"\necho ""\nread -p "Tekan Enter untuk menutup..." _\n';
}

/**
 * Packages the Google Flow / Veo 3.1 animation handoff kit into a zero-dependency ZIP.
 */
export function buildOmniAnimationPackZip(
  project: NmcProject,
  plans: OmniClipPlan[],
  options?: { flowModel?: FlowConnectorVideoModel },
): Uint8Array {
  const sb = ensureStoryboard(project);
  const flowModel: FlowConnectorVideoModel = options?.flowModel ?? "veo-3.1-lite";
  const entries: ZipEntryInput[] = [
    { name: "run_flow_connector.mjs", data: buildFlowConnectorRunnerScript(project, plans, { model: flowModel }) },
    { name: "run_flow_connector.bat", data: buildFlowConnectorBatWrapper() },
    { name: "run_flow_connector.command", data: buildFlowConnectorCommandWrapper() },
    { name: "FLOW_CONNECTOR_PROMPT.md", data: buildFlowConnectorAgentPrompt(project, plans, { model: flowModel }) },
    { name: "ANTIGRAVITY_ANIMATE_PROMPT.md", data: buildAntigravityGeminiHandoff(project, plans) },
    { name: "FLOW_PROMPTS.md", data: buildOmniPromptsMarkdown(project, plans) },
    { name: "flow_batch_jobs.json", data: buildOmniBatchJobsJson(project, plans) },
  ];

  const addedPaths = new Set<string>();
  for (const plan of plans) {
    for (const im of plan.images) {
      if (addedPaths.has(im.fileName)) continue;
      const dec = parseDataUrlBase64(im.dataUrl);
      if (!dec) continue;
      const bytes = decodeBase64Bytes(dec.data);
      if (!bytes) continue;
      addedPaths.add(im.fileName);
      entries.push({ name: im.fileName, data: bytes });
    }
  }

  sb.assets.forEach((a, idx) => {
    const img = getSelectedAssetImage(a);
    if (!img) return;
    const dec = parseDataUrlBase64(img);
    if (!dec) return;
    const bytes = decodeBase64Bytes(dec.data);
    if (!bytes) return;
    const path = buildAssetPackFileName(a, idx, dec.ext);
    if (addedPaths.has(path)) return;
    addedPaths.add(path);
    entries.push({ name: path, data: bytes });
  });

  return buildZip(entries);
}
