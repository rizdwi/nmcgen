// Core 3-step Storyboard engine: Idea -> Script -> Script-Grounded Assets (ACC) -> Per-Frame Storyboard (Continue).
import type {
  AspectRatio,
  AssetCategory,
  AssetNodeData,
  CameraAngle,
  EditStyle,
  ImageAspect,
  NmcProject,
  ScriptNodeData,
  SegmentNodeData,
  ShotSize,
  StoryAsset,
  StoryboardData,
  StoryEmotion,
  StoryFrame,
  StoryGenre,
  StorySegment,
} from "./types.ts";
import { adaptCharacterDescForMedium, DEFAULT_VISUAL_STYLE, detectVisualMedium, uid } from "./presets.ts";
import { buildZip, type ZipEntryInput } from "./zip.ts";
import {
  getEmotionEnglishCue,
  getGenreRulebook,
  isSecondPersonPovGenre,
  VALID_STORY_EMOTIONS,
} from "./genreRules.ts";
import {
  buildLockedIdentityDirective,
  buildScriptCharacterGuide,
  inferDefaultAnchorProfile,
} from "./characterAnchor.ts";
import {
  countDistinctLocations,
  extractVoLinesFromSegment,
  resolveEditStyle,
  voBudgetStatus,
} from "./flowContinuity.ts";
import {
  FLOW_POLICY_ASSET_RULES_ID,
  FLOW_POLICY_SCRIPT_RULES_ID,
  sanitizePromptForFlowPolicy,
} from "./policyGuard.ts";

export const VALID_SHOT_SIZES: ShotSize[] = ["WS", "MS", "MCU", "CU", "ECU"];
export const VALID_CAMERA_ANGLES: CameraAngle[] = ["Front", "Side 90", "Rear 3/4", "High", "Low"];

export const SHOT_SIZE_META: Record<ShotSize, { label: string; en: string }> = {
  WS: { label: "Jauh (Wide)", en: "wide establishing shot" },
  MS: { label: "Sedang (Medium)", en: "medium shot" },
  MCU: { label: "Sedang Dekat (MCU)", en: "medium close-up shot" },
  CU: { label: "Dekat (Close-Up)", en: "close-up shot" },
  ECU: { label: "Sangat Dekat (ECU)", en: "extreme close-up shot" },
};

export const CAMERA_ANGLE_META: Record<CameraAngle, { label: string; en: string }> = {
  Front: { label: "Sejajar Mata", en: "eye-level angle" },
  "Side 90": { label: "Samping (Side)", en: "side profile angle" },
  "Rear 3/4": { label: "Belakang / Bahu (OTS)", en: "over-the-shoulder rear three-quarter angle" },
  High: { label: "Dari Atas (High)", en: "high-angle shot looking slightly down" },
  Low: { label: "Dari Bawah (Low)", en: "low-angle shot looking slightly up" },
};

export const ASSET_CATEGORY_LABEL: Record<AssetCategory, string> = {
  character: "Karakter",
  location: "Lokasi",
  prop: "Properti",
};

export function assetAspectFor(category: AssetCategory, projectRatio: AspectRatio): ImageAspect {
  if (category === "character") return "3:4";
  if (category === "prop") return "1:1";
  return projectRatio;
}

export function getSelectedAssetImage(asset: StoryAsset): string | null {
  if (!asset.candidates.length) return null;
  const hit = asset.candidates.find((c) => c.id === asset.selectedCandidateId);
  return (hit ?? asset.candidates[asset.candidates.length - 1]).dataUrl || null;
}

export function getSelectedFrameImage(frame: StoryFrame): string | null {
  if (!frame.candidates.length) return null;
  const hit = frame.candidates.find((c) => c.id === frame.selectedCandidateId);
  return (hit ?? frame.candidates[frame.candidates.length - 1]).dataUrl || null;
}

/**
 * Keeps at most `maxCount` image candidates (default 3) while ALWAYS preserving `selectedId`,
 * preventing old draft versions from bloating IndexedDB / Supabase JSON payloads.
 */
export function trimCandidates<T extends { id: string }>(
  candidates: T[],
  selectedId?: string,
  maxCount = 3,
): T[] {
  if (candidates.length <= maxCount) return candidates;
  const limit = Math.max(1, maxCount);
  const recent = candidates.slice(-limit);
  if (!selectedId || recent.some((c) => c.id === selectedId)) {
    return recent;
  }
  const chosen = candidates.find((c) => c.id === selectedId);
  if (!chosen) return recent;
  return [chosen, ...candidates.slice(-(limit - 1))];
}

export function createEmptyStoryboard(options: {
  idea?: string;
  genre?: StoryGenre;
  editStyle?: StoryboardData["editStyle"];
  aspectRatio?: AspectRatio;
  visualStyle?: string;
} = {}): StoryboardData {
  const genre = options.genre ?? "umum";
  const rule = getGenreRulebook(genre);
  const isPov = Boolean(rule.isSecondPersonPov);
  return {
    step: "script",
    genre,
    editStyle: options.editStyle ?? "hybrid",
    ...(isPov && rule.recommendedTargetSegments ? { targetSegments: rule.recommendedTargetSegments } : {}),
    ...(isPov && rule.recommendedVoAudioMode ? { voAudioMode: rule.recommendedVoAudioMode } : {}),
    ...(isPov && rule.recommendedSubtitleStyle ? { subtitleStyle: rule.recommendedSubtitleStyle } : {}),
    ...(isPov && rule.recommendedEndCardStyle ? { endCardStyle: rule.recommendedEndCardStyle } : {}),
    ...(isPov && typeof rule.recommendedBurnSubtitles === "boolean"
      ? { burnSubtitles: rule.recommendedBurnSubtitles }
      : {}),
    ...(genre === "pov-series" ? { episodeNumber: 1, episodeBadge: "EPISODE 1" } : {}),
    idea: options.idea ?? "",
    aspectRatio: options.aspectRatio ?? rule.recommendedAspectRatio ?? "16:9",
    visualStyle: options.visualStyle?.trim() || DEFAULT_VISUAL_STYLE,
    scriptText: "",
    segments: [],
    scriptApproved: false,
    assets: [],
    assetsApproved: false,
    frames: [],
    storyFinished: false,
  };
}

export function createStoryboardProject(
  name = "Proyek Baru",
  options: {
    idea?: string;
    genre?: StoryGenre;
    editStyle?: StoryboardData["editStyle"];
    aspectRatio?: AspectRatio;
    visualStyle?: string;
  } = {},
): NmcProject {
  return {
    schemaVersion: 2,
    id: uid(),
    name: name.trim() || "Proyek Baru",
    updatedAt: Date.now(),
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [],
    edges: [],
    storyboard: createEmptyStoryboard(options),
  };
}

/**
 * Ensures any project (including legacy schemaVersion 1 canvas projects) has a clean StoryboardData object.
 */
export function ensureStoryboard(project: NmcProject): StoryboardData {
  if (project.storyboard) {
    return project.storyboard;
  }

  const scriptNode = project.nodes.find((n) => n.kind === "script" && n.data.kind === "script");
  const sd = scriptNode?.data.kind === "script" ? (scriptNode.data as ScriptNodeData) : null;
  const migratedScriptText = sd?.scriptText ?? "";
  const migratedSegments = migratedScriptText.trim()
    ? parseScriptIntoSegments(migratedScriptText, [], 2)
    : [];

  const legacyAssets = project.nodes.filter((n) => n.kind === "asset" && n.data.kind === "asset");
  const assetIdMap = new Map<string, string>();
  const assets: StoryAsset[] = legacyAssets.map((n) => {
    const ad = n.data as AssetNodeData;
    const newId = uid();
    assetIdMap.set(n.id, newId);
    const candId = ad.imageDataUrl ? uid() : undefined;
    return {
      id: newId,
      name: n.title || ad.tag.replace(/^@/, "") || "Aset",
      category: ad.category,
      roleInScript: ad.tag || n.title,
      visualDesc: ad.lockPrompt || n.title,
      approved: Boolean(ad.imageDataUrl),
      candidates: ad.imageDataUrl
        ? [{ id: candId!, dataUrl: ad.imageDataUrl, createdAt: project.updatedAt || Date.now() }]
        : [],
      selectedCandidateId: candId,
    };
  });

  const legacySegments = project.nodes
    .filter((n) => n.kind === "segment" && n.data.kind === "segment")
    .sort((a, b) => {
      const ca = (a.data as SegmentNodeData).code || "";
      const cb = (b.data as SegmentNodeData).code || "";
      return ca.localeCompare(cb, undefined, { numeric: true });
    });

  const defaultSegId = migratedSegments[0]?.id;
  const frames: StoryFrame[] = legacySegments.map((n, idx) => {
    const seg = n.data as SegmentNodeData;
    const wiredOldIds = project.edges.filter((e) => e.target === n.id).map((e) => e.source);
    const mappedAssetIds = wiredOldIds
      .map((oldId) => assetIdMap.get(oldId))
      .filter((x): x is string => Boolean(x));

    const imageCands = seg.candidates
      .filter((c) => c.kind === "image" && c.dataUrl)
      .map((c) => ({
        id: c.id,
        dataUrl: c.dataUrl,
        model: c.label,
        createdAt: c.createdAt,
      }));
    const selectedId =
      imageCands.find((c) => c.id === seg.adoptedId)?.id ?? imageCands[imageCands.length - 1]?.id;

    return {
      id: uid(),
      segmentId: defaultSegId,
      panelNumber: idx + 1,
      index: idx + 1,
      title: n.title.replace(/^G\d+:\s*/i, "").trim() || `Frame ${idx + 1}`,
      scriptExcerpt: "",
      sceneSummary: seg.timelineText.replace(/^\[[^\]]+\]\s*/gm, "").trim(),
      dialogue: seg.dialogue || "",
      shotSize: VALID_SHOT_SIZES.includes(seg.shotSize) ? seg.shotSize : "MS",
      cameraAngle: VALID_CAMERA_ANGLES.includes(seg.cameraAngle) ? seg.cameraAngle : "Front",
      assetIds: mappedAssetIds,
      sameLocationAsPrev: idx > 0,
      visualPrompt: seg.visualPrompt || "",
      approved: Boolean(selectedId),
      candidates: imageCands,
      selectedCandidateId: selectedId,
    };
  });

  const hasScript = Boolean(migratedScriptText.trim());
  const allAssetsApproved = assets.length > 0 && assets.every((a) => a.approved);
  const step = frames.length > 0 ? "storyboard" : assets.length > 0 ? "assets" : "script";

  return {
    step,
    idea: sd?.premise ?? "",
    aspectRatio: sd?.aspectRatio ?? "16:9",
    visualStyle: sd?.visualStyle?.trim() || DEFAULT_VISUAL_STYLE,
    scriptText: migratedScriptText,
    segments: migratedSegments,
    scriptApproved: hasScript && (assets.length > 0 || frames.length > 0),
    assets,
    assetsApproved: allAssetsApproved,
    frames,
    storyFinished: false,
  };
}

export function getStoryboardCover(project: NmcProject): string | null {
  const sb = project.storyboard;
  if (sb) {
    for (const f of sb.frames) {
      const img = getSelectedFrameImage(f);
      if (img) return img;
    }
    for (const a of sb.assets) {
      const img = getSelectedAssetImage(a);
      if (img) return img;
    }
  }
  return null;
}

export function countApprovedAssets(sb: StoryboardData): { approved: number; total: number; withImages: number } {
  const total = sb.assets.length;
  const approved = sb.assets.filter((a) => a.approved).length;
  const withImages = sb.assets.filter((a) => Boolean(getSelectedAssetImage(a))).length;
  return { approved, total, withImages };
}

function extractJsonSlice(raw: string, openChar: "[" | "{"): string | null {
  const closeChar = openChar === "[" ? "]" : "}";
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf(openChar);
  const end = cleaned.lastIndexOf(closeChar);
  if (start === -1 || end === -1 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

function cleanPromptSnippet(text: string): string {
  return text
    .replace(/^\[[^\]]+\]\s*/gm, "")
    .replace(/@([A-Za-z0-9_]+)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export const DEFAULT_TARGET_SEGMENTS = 8;
export const DEFAULT_MICRODRAMA_SEGMENTS = 16;
export const MIN_TARGET_SEGMENTS = 4;
export const MAX_TARGET_SEGMENTS = 24;

export function clampTargetSegments(n?: number): number {
  if (n === undefined || n === null || !Number.isFinite(Number(n))) return DEFAULT_TARGET_SEGMENTS;
  return Math.max(MIN_TARGET_SEGMENTS, Math.min(MAX_TARGET_SEGMENTS, Math.round(Number(n))));
}

/**
 * Distributes any segment count (4..20) smoothly across the 5 dramatic phases so longer microdramas
 * unfold organically beat-by-beat instead of cramming everything into 5 jumpy segments.
 */
export function buildDynamicActPlan(
  totalSegments: number,
  actTitles: [string, string, string, string, string],
): {
  summary: string;
  climaxRange: string;
  endingRange: string;
  ranges: Array<{ label: string; start: number; end: number; title: string }>;
} {
  const n = clampTargetSegments(totalSegments);
  // Proportional weights: Setup 15%, Rising 25%, Escalation 25%, Climax 20%, Resolution/Twist 15%
  const rawCounts =
    n <= 4
      ? [1, 1, 1, 0, 1]
      : n === 5
        ? [1, 1, 1, 1, 1]
        : (() => {
            const c1 = Math.max(1, Math.round(n * 0.15));
            const c5 = Math.max(1, Math.round(n * 0.15));
            const c4 = Math.max(1, Math.round(n * 0.2));
            const rem = Math.max(2, n - c1 - c4 - c5);
            const c2 = Math.ceil(rem / 2);
            const c3 = Math.max(1, rem - c2);
            // Rebalance if sum drifted from n
            const arr = [c1, c2, c3, c4, c5];
            let diff = n - arr.reduce((a, b) => a + b, 0);
            let idx = 1;
            while (diff !== 0) {
              if (diff > 0) {
                arr[idx % 4] += 1;
                diff -= 1;
              } else if (arr[idx % 4] > 1) {
                arr[idx % 4] -= 1;
                diff += 1;
              }
              idx += 1;
              if (idx > 40) break;
            }
            return arr;
          })();

  const ranges: Array<{ label: string; start: number; end: number; title: string }> = [];
  let cursor = 1;
  rawCounts.forEach((cnt, idx) => {
    if (cnt <= 0) return;
    const start = cursor;
    const end = cursor + cnt - 1;
    cursor = end + 1;
    const label = start === end ? `SEGMEN ${start}` : `SEGMEN ${start}–${end}`;
    ranges.push({ label, start, end, title: actTitles[idx] });
  });

  const climaxEntry = ranges[Math.max(0, ranges.length - 2)] ?? ranges[0];
  const endingEntry = ranges[ranges.length - 1] ?? ranges[0];
  return {
    summary: ranges.map((r) => `${r.label} (${r.title})`).join(" -> "),
    climaxRange: climaxEntry.label,
    endingRange: endingEntry.label,
    ranges,
  };
}

export function clampTargetPanels(n: number | undefined): number {
  const v = Math.round(Number(n) || 2);
  return Math.max(1, Math.min(7, v));
}

const SEGMENT_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:\*\*)?(?:SEGMEN|SEGMENT|ADEGAN|SCENE|BABAK)\s*(\d+)\s*(?:[—\-–:]\s*(.*))?(?:\*\*)?$/i;

const STORY_SPINE_LINE_RE =
  /^(?:#{1,3}\s*)?(?:\*\*)?(?:BENANG\s*MERAH|PREMIS(?:\s*UTUH)?|LOGLINE|RINGKASAN\s*CERITA|STORY\s*SPINE)(?:\*\*)?\s*:\s*(.*)$/i;

const CONTINUITY_LINE_RE =
  /^(?:#{1,3}\s*)?(?:\*\*)?(?:CONTINUITY(?:\s*NOTES|\s*LOCK)?|ATURAN\s*CONTINUITY|KUNCI\s*VISUAL)(?:\*\*)?\s*:\s*(.*)$/i;

/**
 * Extracts optional `BENANG MERAH: ...` and `CONTINUITY: ...` header lines placed before `SEGMEN 1`
 * so the unified story spine and visual continuity lock are stored cleanly without polluting Segment 1.
 */
export function extractStorySpineFromScript(rawScript: string): {
  storySpine: string;
  continuityNotes: string;
  cleanScript: string;
} {
  const raw = rawScript.replace(/\r\n?/g, "\n").trim();
  if (!raw) return { storySpine: "", continuityNotes: "", cleanScript: "" };

  const lines = raw.split("\n");
  const firstHeadingIdx = lines.findIndex((ln) => SEGMENT_HEADING_RE.test(ln.trim()));
  const searchEnd = firstHeadingIdx === -1 ? Math.min(lines.length, 10) : firstHeadingIdx;

  const spineLines: string[] = [];
  const continuityLines: string[] = [];
  let mode: "none" | "spine" | "continuity" = "none";
  let capturedEndIdx = -1;

  for (let i = 0; i < searchEnd; i++) {
    const trimmed = lines[i].trim();
    const mSpine = trimmed.match(STORY_SPINE_LINE_RE);
    if (mSpine) {
      mode = "spine";
      const tail = (mSpine[1] || "").replace(/^\*+|\*+$/g, "").trim();
      if (tail) spineLines.push(tail);
      capturedEndIdx = i;
      continue;
    }
    const mCont = trimmed.match(CONTINUITY_LINE_RE);
    if (mCont) {
      mode = "continuity";
      const tail = (mCont[1] || "").replace(/^\*+|\*+$/g, "").trim();
      if (tail) continuityLines.push(tail);
      capturedEndIdx = i;
      continue;
    }
    if (mode !== "none") {
      if (!trimmed) {
        mode = "none";
        capturedEndIdx = i;
        continue;
      }
      const cleanLine = trimmed.replace(/^\*+|\*+$/g, "").trim();
      if (mode === "spine") spineLines.push(cleanLine);
      else continuityLines.push(cleanLine);
      capturedEndIdx = i;
    }
  }

  const storySpine = spineLines.join(" ").replace(/\s+/g, " ").trim();
  const continuityNotes = continuityLines.join(" ").replace(/\s+/g, " ").trim();
  if (!storySpine && !continuityNotes) {
    return { storySpine: "", continuityNotes: "", cleanScript: raw };
  }

  const remaining =
    firstHeadingIdx !== -1
      ? lines.slice(firstHeadingIdx).join("\n").trim()
      : lines.slice(capturedEndIdx + 1).join("\n").trim();

  return { storySpine, continuityNotes, cleanScript: remaining || raw };
}

export interface StoryCoherenceAudit {
  ok: boolean;
  warnings: string[];
  locationCount: number;
  relayPairs: number;
  tips: string[];
}

const HOLLOW_ENDING_RE =
  /\b(bersambung|to be continued|entah apa yang terjadi(?:\s+selanjutnya)?|semuanya menjadi gelap|lampu\s+(?:pun\s+)?padam\s*(?:lalu|dan\s+semuanya)?|bus\s+terus\s+melaju\s+(?:menembus|ke\s+dalam)|terdiam\s+menatap\s+(?:kegelapan|bayangan|kekosongan))\b/i;

function inspectLastSegmentEnding(
  segs: StorySegment[],
  opts?: { allowCliffhanger?: boolean },
): { incomplete: boolean; reason: string } {
  const last = segs[segs.length - 1];
  if (!last) return { incomplete: true, reason: "Belum ada segmen penutup cerita." };

  const body = (last.scriptContent || "").trim();
  const wordCount = body ? body.split(/\s+/).filter(Boolean).length : 0;
  if (wordCount < 8) {
    return {
      incomplete: true,
      reason: `Segmen terakhir (Segmen ${last.index}) terlalu singkat atau terpotong sebelum cerita selesai.`,
    };
  }
  if (/(\.{3}|…)\s*["”'’)]*$/.test(body)) {
    return {
      incomplete: true,
      reason: `Segmen terakhir (Segmen ${last.index}) berhenti menggantung dengan tanda '...' tanpa penutup tuntas.`,
    };
  }
  if (/[,;:\-–—]$/.test(body) || !/[.!?"”'’)]$/.test(body)) {
    return {
      incomplete: true,
      reason: `Kalimat akhir di Segmen ${last.index} tampak terpotong sebelum selesai.`,
    };
  }
  if (!opts?.allowCliffhanger && HOLLOW_ENDING_RE.test(body)) {
    return {
      incomplete: true,
      reason: `Ending di Segmen ${last.index} masih terasa menggantung atau klise tanpa klimaks & resolusi tuntas.`,
    };
  }
  return { incomplete: false, reason: "" };
}

/**
 * Checks whether a generated script stopped early, got truncated mid-sentence,
 * or ended with a hollow/hanging cliffhanger instead of a finished short-film ending.
 */
export function isScriptIncompleteOrTruncated(
  segments: StorySegment[],
  expectedSegments?: number,
  genre?: StoryGenre,
): { incomplete: boolean; reason: string } {
  const target = expectedSegments ? clampTargetSegments(expectedSegments) : 0;
  const minRequired =
    target >= 6
      ? target - 1
      : target > 0
        ? Math.max(4, Math.min(target, Math.ceil(target * 0.75)))
        : 4;
  if (segments.length < minRequired) {
    return {
      incomplete: true,
      reason: target > 0
        ? `Naskah baru memiliki ${segments.length} dari target ${target} segmen (terpotong sebelum cerita rapi & tuntas).`
        : `Naskah baru memiliki ${segments.length} segmen (minimal 4 segmen agar punya klimaks puncak dan ending tuntas).`,
    };
  }
  const allowCliffhanger = Boolean(getGenreRulebook(genre).allowCliffhangerEnding);
  return inspectLastSegmentEnding(segments, { allowCliffhanger });
}

/**
 * Deterministic check to catch fragmented, aimless, location-hopping, truncated, or off-genre scripts before VO/Flow.
 */
export function auditStoryCoherence(
  sb: Pick<StoryboardData, "scriptText" | "segments" | "storySpine" | "frames"> &
    Partial<Pick<StoryboardData, "genre" | "assets" | "editStyle" | "seriesWorldRule">>,
): StoryCoherenceAudit {
  const warnings: string[] = [];
  const tips: string[] = [];
  const text = (sb.scriptText || "").trim();
  if (!text) return { ok: true, warnings: [], locationCount: 0, relayPairs: 0, tips: [] };

  const rule = getGenreRulebook(sb.genre);
  const segs = sb.segments && sb.segments.length > 0 ? sb.segments : parseScriptIntoSegments(text, [], 2);
  const { storySpine: inlineSpine } = extractStorySpineFromScript(text);
  const hasSpine = Boolean((sb.storySpine || inlineSpine).trim());
  const locStats = countDistinctLocations(segs);

  if (!hasSpine) {
    warnings.push(
      "Benang Merah cerita belum terkunci. Isi ringkasan 1 kalimat atau klik Perkuat Benang Merah & Rantai Cerita (AI).",
    );
  }
  if (segs.length < 4) {
    warnings.push(
      `Baru ada ${segs.length} segmen. Minimal 4 sampai 5 segmen (${rule.actTitles.join(" -> ")}) agar punya klimaks puncak & absolut plot twist ${rule.label} yang utuh.`,
    );
  }

  // Catch truncated final sentences or hollow/hanging cliffhanger endings
  if (segs.length > 0) {
    const endingAudit = inspectLastSegmentEnding(segs, { allowCliffhanger: Boolean(rule.allowCliffhangerEnding) });
    if (endingAudit.incomplete) {
      warnings.push(`${endingAudit.reason} Klik "Perkuat Benang Merah & Rantai Cerita (AI)" agar cerita tuntas.`);
    }
  }

  // Flow continuity check: missing locations or extreme location-hopping destroys benang merah & Estafet!
  const maxIdealLocations = sb.genre === "pov-explainer" ? 1 : sb.genre === "pov-series" ? 2 : segs.length >= 10 ? 3 : 2;
  if (segs.length >= 3 && locStats.missingCount >= 2) {
    warnings.push(
      `${locStats.missingCount} segmen belum memiliki label Lokasi/Waktu — isi Lokasi agar Estafet Frame Akhir antar klip bisa menyambung otomatis.`,
    );
  } else if (segs.length >= 5 && locStats.count >= maxIdealLocations + 2) {
    warnings.push(
      `Terlalu banyak pindah tempat (${locStats.count} lokasi berbeda dalam ${segs.length} klip) — video rawan loncat-loncat! Padatkan ke 1–${maxIdealLocations} lokasi utama agar alur & Estafet mulus.`,
    );
  } else if (segs.length >= 4 && locStats.count > maxIdealLocations) {
    tips.push(
      `Ada ${locStats.count} lokasi berbeda. Untuk hasil Google Flow paling menyatu, idealnya fokus di 1–${maxIdealLocations} lokasi utama agar Estafet Frame Akhir aktif maksimal.`,
    );
  }

  // Detect camera-shot-list scripts ("1. Wide shot... 2. Close-up...") which lack narrative substance
  const shotListHits = text.match(/\b(wide\s+shot|close[\s-]?up|medium\s+shot|kamera\s+fokus|kamera\s+memperlihatkan)\b/gi) ?? [];
  if (shotListHits.length >= 3) {
    warnings.push(
      "Naskah terlalu banyak berisi instruksi kamera teknis ('Wide shot / Close-up') alih-alih aksi dan alur cerita.",
    );
  }

  // Genre-aware voice/dialogue audit
  const quoteMatches = text.match(/["“][^"”\n]{4,}["”]/g) ?? [];
  const narratorHits = text.match(/\b(narator|voice\s*over|\bvo\b)\s*:/gi) ?? [];
  const isPovGenre = isSecondPersonPovGenre(sb.genre);
  const resolvedEditStyle = resolveEditStyle(sb.editStyle);
  const minDialogueRatio = resolvedEditStyle === "microdrama" ? 0.35 : resolvedEditStyle === "hybrid" ? 0.45 : 0.75;
  if (rule.requireDialogueQuotes && quoteMatches.length < Math.max(2, Math.floor(segs.length * minDialogueRatio))) {
    warnings.push(
      `Untuk tema ${rule.label}, dialog tokoh masih terlalu sedikit. Tambahkan dialog tektokan atau ucapan bermakna di segmen percakapan.`,
    );
  } else if (!rule.requireDialogueQuotes && quoteMatches.length === 0 && narratorHits.length === 0) {
    warnings.push(
      `Belum terlihat garis Narator/VO atau dialog yang jelas untuk tema ${rule.label}.`,
    );
  }
  if (rule.voiceBalance !== "narrator-heavy" && narratorHits.length > 0 && quoteMatches.length > narratorHits.length) {
    tips.push(
      "Terdeteksi campuran Narator dan dialog tokoh di tengah microdrama — sebaiknya pilih 1 POV suara konsisten agar Veo tidak gonta-ganti suara narator acak antar klip.",
    );
  }

  // Dedicated 2nd-person POV: Explainer & POV: Series quality guardrails
  if (isPovGenre) {
    const secondPersonHits = text.match(/\b(kamu|kau|mu)\b/gi) ?? [];
    if (secondPersonHits.length < 2) {
      warnings.push(
        `Tema ${rule.label} wajib memakai sudut pandang orang ke-2 ("Kamu...") agar penonton langsung merasa berada di dalam pengalaman video.`,
      );
    }
    const nonNarratorDialogue = text.match(/^(?!\s*(?:narator|voice\s*over|vo|benang\s*merah|continuity|segmen|segment|babak)\b)[A-Z][A-Za-z0-9\s]{1,22}:\s*["“]/gm) ?? [];
    if (nonNarratorDialogue.length >= 2) {
      tips.push(
        `Terdeteksi ${nonNarratorDialogue.length} dialog karakter di tema ${rule.label}. Sebaiknya pakai 100% 1 suara Narator ("Narator: ...") tanpa lip-sync karakter agar TTS + Veo Foley bekerja maksimal.`,
      );
    }
    if (sb.genre === "pov-explainer") {
      const dominoHits = text.match(/\b(kalau|tapi|tetapi|jadi|sekarang|akibatnya|hasilnya|selamat)\b/gi) ?? [];
      if (dominoHits.length < 3) {
        tips.push(
          'Tema POV: Explainer paling memikat memakai penghubung Tangga Domino ("Kalau kamu...", "Tapi...", "Jadi...", "Sekarang...", "Selamat...") agar tiap segmen saling mengunci sebab-akibat.',
        );
      }
    }
    if (sb.genre === "pov-series") {
      if (!sb.seriesWorldRule?.trim()) {
        tips.push(
          "Isi kolom Aturan Dunia (World Rule) di Tahap 1 agar konsistensi premis episode & seri terkunci sampai Smash-Cut akhir.",
        );
      }
      const hasHold =
        segs.some((s) => Boolean(s.suspenseHold)) ||
        /\[(?:long\s*hold(?:\s*8s)?|tahan\s*8\s*(?:dtk|detik|s)|suspense\s*hold)\]/i.test(text);
      if (!hasHold && segs.length >= 6) {
        tips.push(
          'Tambahkan minimal 1 momen jeda tegang [LONG HOLD 8s] di babak tengah agar kontras ritme Fast-Cut vs Long Hold terasa sinematik (otomatis disisipkan saat directing bila belum ditandai).',
        );
      }
    }
  }

  if (rule.requireEraContext) {
    const hasEraCue =
      /\b(abad|tahun|era|zaman|masa|kerajaan|kesultanan|kolonial|dinasti|perang|revolusi|proklamasi|sebelum\s+masehi|\d{3,4}\s*(?:m|sm)?)\b/i.test(
        text,
      );
    if (!hasEraCue) {
      warnings.push(
        "Tema History belum menyebut era, tahun, atau latar zaman secara eksplisit. Tambahkan penanda era agar kostum dan lokasi bebas anakronisme.",
      );
    }
  }

  // Verify locked Anchor characters appear in the script AND don't vanish mid-story
  const lockedAnchors = (sb.assets ?? []).filter((a) => a.category === "character" && a.isAnchor);
  for (const anc of lockedAnchors) {
    const firstWord = anc.name.trim().split(/\s+/)[0] || "";
    if (firstWord.length >= 2) {
      const nameRe = new RegExp(`\\b${firstWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      if (!nameRe.test(text)) {
        warnings.push(
          `Karakter Anchor terkunci "${anc.name}" belum disebut di naskah. Pastikan namanya muncul agar tetap dipakai dari awal sampai akhir.`,
        );
      } else if (segs.length >= 4) {
        let consecutiveMissing = 0;
        let maxGap = 0;
        for (const s of segs) {
          const hay = `${s.title} ${s.scriptContent} ${(s.voLines ?? []).map((l) => `${l.speaker ?? ""} ${l.text}`).join(" ")}`;
          if (nameRe.test(hay)) consecutiveMissing = 0;
          else {
            consecutiveMissing += 1;
            if (consecutiveMissing > maxGap) maxGap = consecutiveMissing;
          }
        }
        if (maxGap >= 3) {
          tips.push(
            `Tokoh utama "${anc.name}" sempat absen ${maxGap} segmen berturut-turut — pertahankan kehadirannya agar benang merah cerita tetap terasa kuat.`,
          );
        }
      }
    }
  }

  // Advisory check for overlong spoken lines per 8s Flow clip
  const longVoSegs = segs
    .filter((s) => {
      const lines = s.voLines && s.voLines.length > 0 ? s.voLines : extractVoLinesFromSegment(s, sb.assets ?? []);
      return voBudgetStatus(lines, 8).words > 18;
    })
    .map((s) => s.index);
  if (longVoSegs.length > 0) {
    tips.push(
      `Dialog/VO di Segmen ${longVoSegs.join(", ")} cukup panjang (>18 kata) untuk klip 8 detik — padatkan di Tahap 2 (VO) agar tidak terpotong di Veo.`,
    );
  }

  return {
    ok: warnings.length === 0,
    warnings,
    locationCount: locStats.count,
    relayPairs: locStats.relayPairs,
    tips,
  };
}

export function parseScriptIntoSegments(
  scriptText: string,
  existing: StorySegment[] = [],
  defaultPanels = 2,
): StorySegment[] {
  const { cleanScript } = extractStorySpineFromScript(scriptText);
  const raw = cleanScript.replace(/\r\n?/g, "\n").trim();
  if (!raw) return [];

  const lines = raw.split("\n");
  const hasExplicitHeading = lines.some((ln) => SEGMENT_HEADING_RE.test(ln.trim()));
  const buckets: Array<{ headerRest: string; bodyLines: string[] }> = [];
  let cur: { headerRest: string; bodyLines: string[] } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const m = trimmed.match(SEGMENT_HEADING_RE);
    if (m) {
      if (cur && (cur.bodyLines.join("").trim() || cur.headerRest)) buckets.push(cur);
      const rest = (m[2] || "").replace(/\*+$/g, "").trim();
      cur = { headerRest: rest, bodyLines: [] };
    } else {
      // If explicit SEGMEN/ADEGAN headings exist, ignore any preamble lines before SEGMEN 1
      if (!cur) {
        if (hasExplicitHeading) continue;
        cur = { headerRest: "", bodyLines: [] };
      }
      cur.bodyLines.push(line);
    }
  }
  if (cur && (cur.bodyLines.join("").trim() || cur.headerRest)) buckets.push(cur);

  // If user pasted plain paragraphs without headings, split by double newline into segments (up to 8).
  if (buckets.length <= 1) {
    const paras = raw.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    if (paras.length >= 2 && !SEGMENT_HEADING_RE.test(lines[0]?.trim() || "")) {
      return paras.slice(0, 8).map((p, idx) => {
        const prev = existing[idx];
        const firstSentence = p.split(/[.!?\n]/)[0]?.trim().slice(0, 56) || `Segmen ${idx + 1}`;
        return {
          id: prev?.id || uid(),
          index: idx + 1,
          title: prev?.title || firstSentence,
          locationHint: prev?.locationHint || "",
          scriptContent: p,
          targetPanels: clampTargetPanels(prev?.targetPanels ?? defaultPanels),
          ...(prev?.voLines && prev.scriptContent.trim() === p ? { voLines: prev.voLines } : {}),
          ...(prev?.flowShot && prev.scriptContent.trim() === p ? { flowShot: prev.flowShot } : {}),
        };
      });
    }
  }

  return buckets.map((b, idx) => {
    const prev = existing[idx];
    const rest = b.headerRest;
    let title = rest || `Segmen ${idx + 1}`;
    let locationHint = "";
    const splitParts = rest.split(/\s*[|·]\s*/);
    if (splitParts.length >= 2) {
      title = splitParts[0].trim();
      locationHint = splitParts.slice(1).join(" · ").trim();
    } else if (/^(?:EXT\.|INT\.)/i.test(rest)) {
      locationHint = rest;
      title = rest.replace(/^(?:EXT\.|INT\.)\s*/i, "").split(/\s+[-—]\s+/)[0]?.trim() || `Segmen ${idx + 1}`;
    }
    const scriptContent = b.bodyLines.join("\n").trim();
    return {
      id: prev?.id || uid(),
      index: idx + 1,
      title: title || `Segmen ${idx + 1}`,
      locationHint,
      scriptContent,
      targetPanels: clampTargetPanels(prev?.targetPanels ?? defaultPanels),
      ...(prev?.voLines && prev.scriptContent.trim() === scriptContent ? { voLines: prev.voLines } : {}),
      ...(prev?.flowShot && prev.scriptContent.trim() === scriptContent ? { flowShot: prev.flowShot } : {}),
    };
  });
}

export function formatSegmentsToScript(segments: StorySegment[]): string {
  return segments
    .map((seg, idx) => {
      const headerTail = seg.locationHint.trim()
        ? `${seg.title.trim() || `Segmen ${idx + 1}`} | ${seg.locationHint.trim()}`
        : seg.title.trim() || `Segmen ${idx + 1}`;
      return `SEGMEN ${idx + 1} — ${headerTail}\n${seg.scriptContent.trim()}`;
    })
    .join("\n\n")
    .trim();
}

export function getStoryboardSegments(sb: StoryboardData): StorySegment[] {
  if (sb.segments && sb.segments.length > 0) {
    return sb.segments.map((s, idx) => ({
      ...s,
      index: idx + 1,
      targetPanels: clampTargetPanels(s.targetPanels),
    }));
  }
  const parsed = parseScriptIntoSegments(sb.scriptText, [], 2);
  if (parsed.length > 0) return parsed;
  return [
    {
      id: "seg-default-1",
      index: 1,
      title: "Segmen 1",
      locationHint: "",
      scriptContent: sb.scriptText || sb.idea || "",
      targetPanels: 2,
    },
  ];
}

export function getSegmentFrames(sb: StoryboardData, segmentId: string, segIndexZeroBased: number): StoryFrame[] {
  const direct = sb.frames.filter((f) => f.segmentId === segmentId);
  if (direct.length > 0) return direct;
  // Backward compatibility: legacy frames without segmentId attach to Segment 1.
  if (segIndexZeroBased === 0) {
    return sb.frames.filter((f) => !f.segmentId);
  }
  return [];
}

/**
 * Orders frames cleanly by Segment order, assigns per-segment `panelNumber` (1..K)
 * and global `index` (1..N), and guarantees Frame 1 has `sameLocationAsPrev = false`.
 */
export function reindexStoryboardFrames(frames: StoryFrame[], segments: StorySegment[]): StoryFrame[] {
  if (frames.length === 0) return [];
  if (segments.length === 0) {
    return frames.map((f, idx) => ({
      ...f,
      index: idx + 1,
      panelNumber: idx + 1,
      sameLocationAsPrev: idx === 0 ? false : f.sameLocationAsPrev,
    }));
  }

  const ordered: StoryFrame[] = [];
  const used = new Set<string>();

  segments.forEach((seg, segIdx) => {
    const segFrames = frames.filter((f) =>
      f.segmentId ? f.segmentId === seg.id : segIdx === 0,
    );
    segFrames.forEach((f, pIdx) => {
      used.add(f.id);
      ordered.push({
        ...f,
        segmentId: seg.id,
        panelNumber: pIdx + 1,
      });
    });
  });

  // Preserve any orphan frames (e.g. if user deleted a segment) by attaching them cleanly at the end
  for (const f of frames) {
    if (!used.has(f.id)) {
      ordered.push({
        ...f,
        segmentId: f.segmentId ?? segments[segments.length - 1]?.id,
      });
    }
  }

  return ordered.map((f, idx) => ({
    ...f,
    index: idx + 1,
    sameLocationAsPrev: idx === 0 ? false : f.sameLocationAsPrev,
  }));
}

// ============================================================================
// STEP 1: WRITERS' ROOM (Fresh Idea Spark -> Continuity Blueprint -> Flexible 4-20 Segment Microdrama)
// ============================================================================

const ANTI_CLICHE_SPECTACLE_RULES = [
  "ANTI-KLISE WAJIB: DILARANG memakai twist basi pasaran AI ('ternyata semua cuma mimpi', 'terbangun di rumah sakit', 'ternyata tokoh utamanya sudah mati / nama di nisan', 'lampu padam lalu gelap', 'bersambung', atau monolog motivasi klise seperti 'musuh terbesarku adalah diriku sendiri') KECUALI diminta eksplisit oleh pengguna.",
  "NAMA SEGAR: Jika tidak ada Karakter Anchor atau nama pilihan pengguna, hindari nama klise AI (Aris, Bima, Raka, Nadia, Sari) — gunakan nama Indonesia yang segar & berkarakter (mis. Damar, Kirana, Genta, Laras, Mahesa, Sekar, Tala, Cakra, Wening, Jaka, Runa, Naufal).",
  "CHEKHOV'S GUN / BENDA BENANG MERAH (WAJIB): Tanam 1 benda fisik/detail konkret yang tampak biasa di SEGMEN 1, terus dipakai/berpindah tangan di segmen tengah, lalu meledak maknanya menjadi PLOT TWIST 180 derajat yang masuk akal dan 100% terjawab jelas di babak akhir!",
  "LOGIKA PERAN & TWIST 100% KONSISTEN (ANTI-TUKAR / ANTI-AMBIGU): Kunci identitas asli SETIAP tokoh (siapa korban, siapa pelaku/buronan, siapa penyidik/jebakan) PERSIS SAMA dari baris `BENANG MERAH` sampai SEGMEN terakhir — DILARANG menukar peran tokoh di tengah naskah, DILARANG menulis 2 tokoh berkontradiksi dengan `BENANG MERAH`, dan DILARANG membiarkan inti twist menggantung ambigu tanpa penjelasan yang langsung dipahami penonton dalam 1x tonton!",
  "MICRODRAMA KONKRET (SHOW, DON'T TELL): Setiap segmen WAJIB penuh aksi fisik nyata, ekspresi, dan interaksi 2 arah antar tokoh atau lingkungan; DILARANG menulis kalimat puitis abstrak yang tidak bisa difilmkan kamera (seperti 'keraguan meremas dadanya' atau 'jiwanya bergejolak').",
];

function buildFlowContinuousStoryRules(
  segCount: number,
  isNarratorLed: boolean,
  editStyle: EditStyle = "classic",
  genre?: StoryGenre,
): string[] {
  if (genre === "pov-explainer") {
    return [
      `SATU PANGGUNG MASTER / DIORAMA BERTUMBUH (${segCount} SEGMEN): Seluruh ${segCount} segmen WAJIB memakai 1 teks header lokasi Master Stage / Penampang Utama yang PERSIS IDENTIK huruf-per-huruf (JANGAN ubah-ubah nama lokasi di tiap segmen!) agar Estafet Frame Akhir aktif penuh dari S1 sampai S${segCount}!`,
      `ESTAFET VISUAL KUMULATIF (AKHIR SEGMEN N -> AWAL SEGMEN N+1): Kalimat visual pertama SEGMEN 2 sampai SEGMEN ${segCount} WAJIB melanjutkan LANGSUNG dari keadaan fisik akhir segmen sebelumnya (semua lapisan/objek dari segmen sebelumnya TETAP ADA dan terlihat utuh di panggung yang sama, lalu kamera bergerak mulus menambahkan 1 perubahan/lapisan baru tanpa reset dan tanpa loncat sudut acak!).`,
      "MESIN TANGGA DOMINO (WAJIB): Setiap segmen adalah rantai sebab-akibat ketat memakai kata hubung natural: 'Kalau kamu...' -> 'Tapi...' -> 'Jadi kamu...' -> 'Sekarang..., tapi...' -> 'Aha! Di dunia nyata...' -> 'Selamat, kamu baru saja...'. DILARANG menulis daftar poin terpisah!",
      "100% NARATOR ORANG KE-2 ('Kamu...'): Gunakan HANYA `Narator: \"...\"` sepanjang seluruh segmen (8–15 kata lugas santai per segmen ~150 WPM). DILARANG menulis dialog tokoh/lip-sync agar audio TTS murni + Veo fokus animasi fisik & tactile foley!",
      "AKSI FISIK TAKTIL DI TIAP SEGMEN: Setiap segmen wajib mendeskripsikan 1 perubahan fisik konkret pada diorama/penampang/objek (lapisan tanah, aliran air, koin, katup, struktur, reaksi mikro) beserta isyarat suara foley nyata.",
    ];
  }
  if (genre === "pov-series") {
    const maxSilentRule =
      segCount <= 7
        ? "RITME RINGKAS (4–7 SEGMEN): Maksimal hanya 1 segmen tengah yang boleh `[VISUAL ONLY]` hening/foley; SEGMEN 1 dan SEGMEN TERAKHIR WAJIB memiliki baris `Narator: \"...\"` yang jelas agar penonton 100% paham konflik & puncak twist!"
        : "KONTRAS RITME FAST-CUT vs LONG HOLD 8s: Sisipkan 2 segmen tengah `[VISUAL ONLY]` hening/foley dan tandai minimal 1 segmen peringatan dengan `[LONG HOLD 8s]`, tetapi SEGMEN 1 dan SEGMEN TERAKHIR WAJIB tetap bernarasi jelas!";
    return [
      `RUANG UTAMA + BUKAAN RUANG KE-2 (${segCount} SEGMEN): Kunci 1 Ruang Utama yang hangat-claustrophobic untuk Babak 1–3, lalu buka tepat 1 Ruang Ke-2 bersebelahan di Babak 4 sebagai puncak konsekuensi! Tulis header lokasi PERSIS IDENTIK huruf-per-huruf untuk semua segmen di ruangan yang sama agar Estafet Frame Akhir menyambung mulus.`,
      `ESTAFET VISUAL REAL-TIME (AKHIR SEGMEN N -> AWAL SEGMEN N+1 — ANTI-LOMPAT): Untuk semua segmen di ruangan yang sama, kalimat pertama SEGMEN N+1 WAJIB melanjutkan LANGSUNG dari posisi tangan, tubuh, objek, dan keadaan akhir SEGMEN N (kamera meluncur mulus dari frame akhir video sebelumnya — DILARANG loncat acak antar sudut/momen atau time-skip mendadak!).`,
      "1 ATURAN DUNIA / KONFLIK TUNGGAL YANG LOGIS (ANTI-GADGET ACAK): Pegang tepat 1 premis sederhana yang langsung dipahami penonton awam dalam 1 kalimat (DILARANG menumpuk keajaiban/gadget aneh sekaligus seperti tinta membakar + laser + pintu rak rahasia dalam 1 benda!).",
      "100% NARATOR BATIN ORANG KE-2 ('Kamu...', 0% LIP-SYNC): Gunakan HANYA `Narator: \"...\"` lugas-mencekam (~120 WPM, 8–14 kata per segmen bernarasi). DILARANG menulis dialog lip-sync karakter dan DILARANG memakai tanda kutip ganda untuk inisial/label benda di dalam prosa (tulis `inisial K.W.` tanpa tanda kutip!).",
      maxSilentRule,
      "ENDING TWIST JELAS SEBELUM SMASH-CUT: Pada SEGMEN TERAKHIR, WAJIB tutup dengan 1 kalimat `Narator: \"...\"` pamungkas yang mengungkap secara GAMBLANG apa yang baru terungkap atau bahaya fatal di detik puncak tepat sebelum SMASH-CUT HITAM (`JUDUL | EPISODE N`)!",
    ];
  }
  const isMicrodrama = editStyle === "microdrama";
  const isHybrid = editStyle === "hybrid";
  const secPerSeg = isMicrodrama ? 3 : isHybrid ? 6 : 8;
  const totalSec = segCount * secPerSeg;
  const maxLocs = isMicrodrama || isHybrid ? "1–2 lokasi saja" : segCount >= 10 ? "1–3 lokasi utama" : "1–2 lokasi utama";
  const rules = [
    `KESATUAN LOKASI & WAKTU (WAJIB UNTUK MICRODRAMA FLOW): Seluruh ${segCount} segmen (~${totalSec} detik) WAJIB berlangsung di ${maxLocs} dengan 1 waktu & pencahayaan seragam (tahan beberapa segmen beruntun di ruangan yang sama sebelum berpindah). DILARANG loncat acak ke banyak tempat/hari berbeda!`,
    "HEADER LOKASI PERSIS IDENTIK: Untuk segmen yang masih berada di ruangan/tempat sama, WAJIB tulis teks `EXT./INT. LOKASI - WAKTU` PERSIS SAMA huruf-per-huruf agar transisi & Estafet menyambung mulus tanpa reset wajah atau baju!",
    `ESTAFET SEBAB-AKIBAT (AKHIR N -> AWAL N+1): Kalimat pertama SEGMEN 2 sampai SEGMEN ${segCount} WAJIB melanjutkan LANGSUNG secara fisik atau emosional dari segmen sebelumnya (termasuk posisi duduk/berdiri dan benda yang sedang dipegang) — DILARANG time-skip atau teleportasi posisi acak!`,
    `TOKOH INTI TETAP & KOSTUM IKONIK (2–3 TOKOH MAKS): Pertahankan 2–3 tokoh inti dengan 1 kostum ikonik ber-2 warna aksen kuat (mis. kemeja putih + dasi/vest marun, atau jaket zaitun + syal kuning) agar identitas selalu terbaca sepanjang SEGMEN 1 sampai SEGMEN ${segCount}.`,
    isNarratorLed
      ? `SATU POV SUARA KONSISTEN: Gunakan 1 suara Narator (\`Narator: "..."\`) secara konsisten sepanjang cerita (total ucapan maksimal ${isMicrodrama ? "8–12" : "12–16"} kata per segmen berdialog).`
      : `SATU POV SUARA MICRODRAMA (TANPA NARATOR ACAK): Gunakan 100% dialog lisan antar tokoh (\`NamaTokoh: "..."\`, maksimal ${isMicrodrama ? "6–12" : isHybrid ? "12–16" : "12–15"} kata per segmen berdialog). DILARANG menyelipkan baris \`Narator:\` di tengah cerita agar Veo tidak gonta-ganti suara narator wanita/pria secara acak!`,
  ];
  if (isHybrid) {
    rules.push(
      "MODE HYBRID ADAPTIVE (8s DIALOG MULTI-SHOT + 4s INSERT FAST-CUT): Selang-selingkan ~60% segmen percakapan 2 arah (12–16 kata dialog tektokan tanya-jawab untuk klip 8 dtk multi-shot Veo sehingga wajah & suara 100% terkunci) dengan ~30–40% segmen bertanda `[VISUAL ONLY]` (insert tangan/benda tanpa wajah, aerial jembatan pindah lokasi, atau reaksi 2–3 dtk)!",
      segCount <= 6
        ? "PENUTUP JELAS & TUNTAS (ANTI-AMBIGU): Karena cerita ringkas (4–6 segmen), SEGMEN terakhir WAJIB menuntaskan dan mengungkapkan inti twist secara gamblang lewat dialog/aksi bukti fisik yang 100% selaras dengan `BENANG MERAH` (JANGAN menutup dengan tatapan diam ambigu yang bikin penonton bingung siapa pelaku/korban!)."
        : "PENUTUP END HOOK JELAS: Pada segmen sebelum terakhir, ungkapkan inti twist secara gamblang & masuk akal selaras `BENANG MERAH`; baru tutup segmen terakhir dengan `[VISUAL ONLY]` reaksi emosi/bukti final ~4,5 detik yang langsung dipahami penonton!",
    );
  } else if (isMicrodrama) {
    rules.push(
      "RITME FAST-CUT MICRODRAMA (1 SEGMEN = 1 SHOT 2–4,5 DTK): Sertakan ~25–35% segmen bertanda `[VISUAL ONLY]` (montase aksi, insert tangan/benda/langkah kaki tanpa wajah, aerial jembatan pindah lokasi, atau reaksi wajah diam) tanpa dialog paksaan agar cerita bernapas dan tidak terasa sesak!",
      segCount <= 6
        ? "PENUTUP JELAS & TUNTAS (ANTI-AMBIGU): Pada cerita ringkas 4–6 segmen, ungkapkan inti twist secara gamblang di 1–2 segmen akhir selaras `BENANG MERAH` sehingga penonton langsung paham 100% tanpa bingung!"
        : "SHOT-REVERSE-SHOT, L-CUT & END HOOK: Pecah dialog panjang menjadi shot pembicara -> shot reaksi wajah pendengar. Di 2 segmen terakhir, ungkapkan inti twist secara jelas, lalu tutup segmen terakhir dengan `[VISUAL ONLY]` reaksi final 4,5 detik yang kuat!",
    );
  }
  return rules;
}

/**
 * Generates a fresh, high-concept microdrama / POV Explainer / POV Series title + premise with a built-in twist seed.
 */
export function buildFreshIdeaSparkPrompt(params: {
  genre?: StoryGenre;
  seedTopic?: string;
  lockedCharacters?: StoryAsset[];
  targetSegments?: number;
  editStyle?: EditStyle;
  seriesWorldRule?: string;
  episodeNumber?: number;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const segCount = clampTargetSegments(params.targetSegments);
  const isPovExplainer = params.genre === "pov-explainer";
  const isPovSeries = params.genre === "pov-series";
  const isMicrodrama = params.editStyle === "microdrama";
  const isHybrid = params.editStyle === "hybrid";
  const totalSec = segCount * (isPovExplainer ? 5 : isPovSeries ? 3 : isMicrodrama ? 3 : isHybrid ? 6 : 8);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const seed = (params.seedTopic ?? "").trim();
  return {
    system: isPovExplainer
      ? `${rule.scriptSystemRole} Kamu adalah Creative Director viral explainer 2nd-person ('Kamu...') yang ahli mengubah topik apa pun (teknik, ekonomi, tubuh manusia, bisnis, sains, sejarah) menjadi rantai Tangga Domino visual yang bikin penonton melongo.`
      : isPovSeries
        ? `${rule.scriptSystemRole} Kamu adalah Showrunner serial fabel/thriller sinematik berseri 2nd-person ('Kamu...') yang ahli menciptakan 1 Aturan Dunia memikat, 1 Properti Cacat Ikonik, dan Smash-Cut Cliffhanger Episode yang bikin penonton wajib nonton Episode berikutnya.`
        : `${rule.scriptSystemRole} Kamu adalah Showrunner microdrama pemenang festival yang ahli meracik premis SUPER FRESH, terfokus di 1–2 lokasi real-time yang intens, melibatkan konflik 2 arah antar tokoh nyata, 1 benda benang merah kuat, dan ABSOLUT PLOT TWIST atau cliffhanger tajam.`,
    prompt: [
      isPovExplainer
        ? `Ciptakan 1 konsep video POV: Explainer (~${totalSec} detik · ${segCount} langkah Tangga Domino) memakai sudut pandang 'Kamu...' dan 1 Panggung Diorama/Penampang Utama yang bertumbuh lapis demi lapis.`
        : isPovSeries
          ? `Ciptakan 1 konsep episode POV: Series (~${totalSec} detik · ${segCount} shot · Episode ${params.episodeNumber || 1}) memakai sudut pandang 'Kamu...', 1 Aturan Dunia konsisten, 1 Ruang Utama + Bukaan Ruang Ke-2, 1 Properti Cacat Ikonik, dan Smash-Cut Cliffhanger.`
          : `Ciptakan 1 konsep microdrama (~${totalSec} detik · ${segCount} ${isHybrid ? "segmen Hybrid Adaptive (8s dialog multi-shot + 4s insert)" : isMicrodrama ? "shot cepat 2–4,5 dtk" : "klip × 8 dtk"}) yang SEGAR, RUNUT, RAPI, dan BER-PLOT TWIST/HOOK KUAT untuk tema: ${rule.label}.`,
      seed ? `Gunakan/kembangkan secara tajam dari kata kunci pengguna ini: "${seed}"` : "",
      isPovSeries && params.seriesWorldRule?.trim()
        ? `Aturan Dunia (World Rule) yang WAJIB dipakai: "${params.seriesWorldRule.trim()}"`
        : "",
      castBlock ? `Wajib libatkan Karakter Tetap (Anchor) berikut:\n${castBlock}` : "",
      "",
      "Syarat WAJIB:",
      ...ANTI_CLICHE_SPECTACLE_RULES.map((r, i) => `${i + 1}. ${r}`),
      isPovExplainer
        ? `5. FOKUS 1 PANGGUNG MASTER (Diorama/Penampang/Miniatur) yang berevolusi terus dari Langkah 1 sampai ${segCount} lewat rantai 'Kalau kamu... -> Tapi... -> Jadi... -> Sekarang...' hingga Payoff Inversi cerdas!`
        : isPovSeries
          ? `5. FOKUS 1 ATURAN DUNIA KONKRET + 1 Ruang Utama & 1 Ruang Ke-2 + 1 Properti Cacat Ikonik, 100% narasi batin 'Kamu...' (0% dialog lip-sync), dan aksi putus asa menjelang Smash-Cut Episode!`
          : `5. FOKUS ${!isMicrodrama && !isHybrid && segCount >= 10 ? "1–3 LOKASI BERDEKATAN" : "1–2 LOKASI UTAMA"}, 2–3 tokoh inti berkonflik nyata dengan kostum ikonik, dan 1 benda benang merah konkret yang tampil dari SEGMEN 1 sampai SEGMEN ${segCount} agar cerita 100% menyambung tanpa loncat-loncat.`,
      ...FLOW_POLICY_SCRIPT_RULES_ID.map((r, i) => `${i + 6}. ${r}`),
      "",
      "Balas HANYA dalam format persis 2 bagian ini tanpa pengantar:",
      "JUDUL: [Judul keren, kuat, 2-4 kata]",
      isPovExplainer
        ? "IDE: [2-3 kalimat padat bahasa Indonesia diawali 'Kalau kamu mencoba...' berisi 1 Panggung Diorama Utama, rantai masalah domino sebab-akibat, momen Aha! dunia nyata, dan Payoff Inversi penutup]"
        : isPovSeries
          ? "IDE: [2-3 kalimat padat bahasa Indonesia memakai sudut pandang 'Kamu...' berisi 1 Aturan Dunia konkret, 1 Ruang Utama + 1 Properti Cacat Ikonik, eskalasi hubris, bukaan Ruang Ke-2, dan Smash-Cut Cliffhanger Episode]"
          : "IDE: [2-3 kalimat padat bahasa Indonesia berisi 2-3 tokoh inti berkonflik, 1-2 lokasi utama & waktu/cuaca tunggal, 1 benda benang merah, konflik beruntun real-time, dan inti plot twist/cliffhanger dahsyat di akhir]",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function parseFreshIdeaSparkResponse(raw: string): { title: string; idea: string } {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, "").replace(/```/g, ""))
    .replace(/\r\n?/g, "\n")
    .trim();
  const titleMatch = cleaned.match(/(?:^|\n)\s*\*{0,2}JUDUL\*{0,2}\s*[:\-–—]\s*\*{0,2}\s*(.+)/i);
  const ideaMatch = cleaned.match(/(?:^|\n)\s*\*{0,2}IDE\*{0,2}\s*[:\-–—]\s*\*{0,2}\s*([\s\S]+)/i);
  const stripDecor = (s: string) =>
    s
      .trim()
      .replace(/^\*{1,2}|\*{1,2}$/g, "")
      .trim()
      .replace(/^["“]|["”]$/g, "")
      .trim();
  const title = titleMatch ? stripDecor(titleMatch[1].split("\n")[0]) : "";
  const idea = ideaMatch ? stripDecor(ideaMatch[1]) : stripDecor(cleaned);
  return { title, idea };
}

/**
 * Pass 1 (Writers' Room Continuity & Twist Architect): Locks spatial/temporal unity,
 * core cast, recurring thread prop, exact N-segment causal chain, and an Absolute Plot Twist BEFORE writing Segment 1.
 */
export function buildStoryBlueprintPrompt(params: {
  projectName: string;
  idea: string;
  genre?: StoryGenre;
  lockedCharacters?: StoryAsset[];
  existingScript?: string;
  targetSegments?: number;
  editStyle?: EditStyle;
  seriesWorldRule?: string;
  episodeNumber?: number;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const segCount = clampTargetSegments(params.targetSegments);
  const editStyle: EditStyle = params.editStyle ?? "classic";
  const isPovExplainer = params.genre === "pov-explainer";
  const isPovSeries = params.genre === "pov-series";
  const isMicrodrama = editStyle === "microdrama";
  const isHybrid = editStyle === "hybrid";
  const totalSec = segCount * (isPovExplainer ? 5 : isPovSeries ? 3 : isMicrodrama ? 3 : isHybrid ? 6 : 8);
  const actPlan = buildDynamicActPlan(segCount, rule.actTitles);
  const isNarratorLed = rule.voiceBalance === "narrator-heavy";
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const continuousRules = buildFlowContinuousStoryRules(segCount, isNarratorLed, editStyle, params.genre);
  return {
    system: `${rule.scriptSystemRole} Kamu berperan sebagai SHOWRUNNER & CONTINUITY ARCHITECT. Tugasmu BUKAN menulis naskah dulu, melainkan mengunci LOKASI/PANGGUNG TERBATAS, ${isPovExplainer ? "RANTAI TANGGA DOMINO PROGRESIF" : isPovSeries ? "ATURAN DUNIA + PROPERTI CACAT + BUKAAN RUANG KE-2 + LONG HOLD 8s" : "TOKOH INTI BERKONFLIK + KOSTUM IKONIK + BENDA BENANG MERAH"}, RANTAI SEBAB-AKIBAT ${segCount} ${isPovExplainer ? "LANGKAH DOMINO" : isPovSeries ? "SHOT SERIAL" : isHybrid ? "SEGMEN HYBRID ADAPTIVE (8s DIALOG MULTI-SHOT + 4s INSERT)" : isMicrodrama ? "SHOT CEPAT (2–4,5 DTK)" : "SEGMEN REAL-TIME"}, dan klimaks/twist visual sebelum penulis skenario bekerja.`,
    prompt: [
      `Rancang Cetak Biru Benang Merah & Twist untuk "${params.projectName}"${isPovSeries && params.episodeNumber ? ` (Episode ${params.episodeNumber})` : ""} (~${totalSec} detik · ${segCount} ${isPovExplainer ? "langkah Tangga Domino" : isPovSeries ? "shot POV Series" : isHybrid ? "segmen Hybrid Adaptive ≈ 6 dtk/rata-rata" : isMicrodrama ? "shot × ~3 dtk" : "segmen × 8 dtk"} · Tema: ${rule.label}).`,
      `Ide / premis pengguna:\n${params.idea.trim()}`,
      isPovSeries && params.seriesWorldRule?.trim()
        ? `Aturan Dunia (World Rule) terkunci:\n${params.seriesWorldRule.trim()}`
        : "",
      params.existingScript?.trim()
        ? `\nDraf lama yang masih terasa loncat/kurang rapi (ROMBAK TOTAL jadi 1 rantai sebab-akibat ketat ${segCount} segmen!):\n${params.existingScript.trim().slice(0, 1400)}`
        : "",
      castBlock ? `\nKARAKTER TETAP (ANCHOR) YANG WAJIB DIPAKAI:\n${castBlock}` : "",
      "",
      "Prinsip Wajib Continuity & Showrunner:",
      ...ANTI_CLICHE_SPECTACLE_RULES.map((r, i) => `${i + 1}. ${r}`),
      ...continuousRules.map((r, i) => `${i + 5}. ${r}`),
      ...FLOW_POLICY_SCRIPT_RULES_ID.map((r) => `- ${r}`),
      `Pembagian ${segCount} segmen tema ${rule.label}: ${actPlan.summary}.`,
      "",
      "Balas RINGKAS & TAJAM (maksimal 280 kata) dengan persis 6 label ini:",
      "KLISE YANG DIBUANG: [2 arah cerita/penjelasan basi yang langsung kita buang]",
      isPovExplainer
        ? `PANGGUNG DIORAMA & CAHAYA TUNGGAL: [Tepat 1 Master Stage / Penampang Utama + pencahayaan studio cerah konsisten dari S1 sampai S${segCount}]`
        : isPovSeries
          ? `RUANG UTAMA, RUANG KE-2 & CAHAYA: [1 Ruang Utama hangat-tungsten + 1 Ruang Ke-2 bersebelahan yang baru terbuka di Babak 4 + Aturan Dunia saklek]`
          : `LOKASI & WAKTU TUNGGAL: [Tepat ${!isMicrodrama && !isHybrid && segCount >= 10 ? "1–3 lokasi berdekatan" : "1–2 lokasi bersebelahan"} + 1 waktu/cuaca konsisten, mis. INT. RUANG KELAS - SIANG CERAH & EXT. LAPANGAN BASKET - SIANG CERAH]`,
      isPovExplainer
        ? `ELEMEN DIORAMA & BENIH PAYOFF: [1 Panggung Utama + 2–3 elemen/lapisan fisik kunci yang bertumbuh dari S1 sampai S${segCount}]`
        : isPovSeries
          ? `PROTAGONIS 'KAMU' & PROPERTI CACAT IKONIK: [Siluet & kostum 'Kamu' (0% lip-sync) + 1 Properti Cacat Ikonik + indikator diegetik aturan dunia]`
          : `TOKOH INTI & BENIH PETUNJUK (BENDA BENANG MERAH): [2–3 tokoh inti berkonflik (dengan kostum ikonik 2 warna aksen) + 1 objek fisik kunci yang tampil terus dari S1 sampai S${segCount}]`,
      `RANTAI ESTAFET ${segCount} SEGMEN: [Tuliskan rantai singkat S1 -> S2 -> ... -> S${segCount}${isPovExplainer ? " memakai kata kunci domino (Kalau -> Tapi -> Jadi -> Sekarang -> Aha -> Payoff)" : isPovSeries ? " (tandai 1 segmen [LONG HOLD 8s] di Babak 2/3 dan 2–3 segmen [VISUAL ONLY])" : isHybrid ? " — tandai ~55% segmen DIALOG 2 ARAH (8s multi-shot) dan ~40% segmen [VISUAL ONLY] (insert tangan/benda, aerial, reaksi 2–3 dtk) + End Hook diam" : isMicrodrama ? " termasuk tandai 25–35% shot [VISUAL ONLY] (insert tangan/benda, aerial, reaksi diam)" : ""} di mana setiap segmen memicu langsung segmen berikutnya]`,
      `KLIMAKS PUNCAK (${actPlan.climaxRange}): [${isPovExplainer ? "Momen sistem utuh semua lapisan bekerja serempak & bukti dunia nyata" : isPovSeries ? "Konsekuensi fatal Aturan Dunia & Bukaan Ruang Ke-2 yang mengejutkan" : "Aksi konfrontasi fisik & emosional paling menggetarkan yang 100% terlihat kamera"}]`,
      `ABSOLUT PLOT TWIST VISUAL (${actPlan.endingRange}): [${isPovExplainer ? "Payoff Inversi cerdas ('Selamat, kamu baru saja...') yang membalik premis S1" : isPovSeries ? "Aksi putus asa terakhir yang memicu Twist Cliffhanger tepat sebelum SMASH-CUT HITAM Episode!" : "Pembalikan 180 derajat atau cliffhanger tajam yang terlihat jelas lewat gerak & benda S1 + 1 kalimat penutup tajam (tanpa quote motivasi klise)"}]`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function buildGenerateScriptPrompt(params: {
  projectName: string;
  idea: string;
  genre?: StoryGenre;
  visualStyle: string;
  aspectRatio: AspectRatio;
  lockedCharacters?: StoryAsset[];
  storyBlueprint?: string;
  targetSegments?: number;
  editStyle?: EditStyle;
  seriesWorldRule?: string;
  episodeNumber?: number;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const segCount = clampTargetSegments(params.targetSegments);
  const editStyle: EditStyle = params.editStyle ?? "classic";
  const isPovExplainer = params.genre === "pov-explainer";
  const isPovSeries = params.genre === "pov-series";
  const isPovGenre = isPovExplainer || isPovSeries;
  const isMicrodrama = editStyle === "microdrama";
  const isHybrid = editStyle === "hybrid";
  const totalSec = segCount * (isPovExplainer ? 5 : isPovSeries ? 3 : isMicrodrama ? 3 : isHybrid ? 6 : 8);
  const actPlan = buildDynamicActPlan(segCount, rule.actTitles);
  const isNarratorLed = rule.voiceBalance === "narrator-heavy";
  const continuousRules = buildFlowContinuousStoryRules(segCount, isNarratorLed, editStyle, params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const blueprint = (params.storyBlueprint ?? "").trim();
  return {
    system: `${rule.scriptSystemRole} Fokus menulis naskah ~${totalSec} detik (${segCount} segmen) yang 100% RUNUT, RAPI, punya SATU BENANG MERAH KOKOH dari SEGMEN 1 sampai SEGMEN ${segCount}, berlangsung beruntun agar video Google Flow menyambung mulus tanpa loncat-loncat. DILARANG menulis instruksi kamera teknis ('Wide shot', 'Close-up', 'Kamera fokus') di dalam naskah.`,
    prompt: [
      `Tulis naskah lengkap berbahasa Indonesia untuk proyek berjudul "${params.projectName}"${isPovSeries && params.episodeNumber ? ` (Episode ${params.episodeNumber})` : ""}.`,
      `Tema / Genre Video: ${rule.label} (${rule.voiceBalanceLabel})`,
      `Mode Editing: ${isPovExplainer ? `POV: EXPLAINER PROGRESSIVE DIORAMA (${segCount} langkah Tangga Domino ≈ ${totalSec} dtk · 1 Narator 'Kamu...' TTS + Veo Tactile Foley Only)` : isPovSeries ? `POV: SERIES SINEMATIK BERSERI (${segCount} shot ≈ ${totalSec} dtk · Fast-Cut 1.8–2.6s + 1 [LONG HOLD 8s] + 1 Narator Batin 'Kamu...' TTS + Smash-Cut Cliffhanger)` : isHybrid ? `HYBRID ADAPTIVE (${segCount} segmen ≈ ${totalSec} dtk · dialog 2 arah = 8s multi-shot 2–3 cut internal, insert/montase/reaksi = [VISUAL ONLY] 4s dipotong 2–3 dtk)` : isMicrodrama ? `MICRODRAMA FAST-CUT (1 segmen = 1 shot tajam 2–4,5 dtk · ${segCount} shot ≈ ${totalSec} dtk, ~30% shot [VISUAL ONLY] montase/insert/reaksi diam)` : `SINEMATIK KLASIK (${segCount} klip × 8 dtk ≈ ${totalSec} dtk)`}`,
      `Target Panjang: TEPAT ${segCount} SEGMEN (~${totalSec} detik)`,
      `Ide cerita pengguna:\n${params.idea.trim()}`,
      isPovSeries && params.seriesWorldRule?.trim()
        ? `Aturan Dunia (World Rule) Episode ${params.episodeNumber || 1}: ${params.seriesWorldRule.trim()}`
        : "",
      `Gaya visual rencana: ${params.visualStyle}`,
      `Rasio frame: ${params.aspectRatio}`,
      castBlock
        ? `\nKARAKTER TETAP (ANCHOR) YANG WAJIB DIPAKAI DI NASKAH INI (JANGAN GANTI NAMA, SIFAT, ATAU KOSTUMNYA):\n${castBlock}`
        : "",
      blueprint
        ? `\nCETAK BIRU SPEKTAKEL & ABSOLUT PLOT TWIST (WAJIB DIEKSEKUSI PERSIS — JANGAN UBAH LOKASI, TOKOH, ATAU RANTAI ESTAFETNYA):\n${blueprint}`
        : "",
      "",
      `Aturan WAJIB Runut & Anti-Loncat Tema ${rule.label} (${segCount} Segmen Utuh + Estafet Real-Time):`,
      `1. DUA BARIS PALING ATAS (sebelum SEGMEN 1) WAJIB ditulis persis dalam format ini:`,
      `   BENANG MERAH: [${isPovExplainer ? "Premis 'Kamu' & Panggung Diorama" : isPovSeries ? "Aturan Dunia & Properti Cacat" : "Tokoh & Benda Kunci"}] -> [Pemicu S1] -> [Eskalasi Tengah] -> [Klimaks ${actPlan.climaxRange}] -> [${isPovExplainer ? "Payoff Inversi" : isPovSeries ? "Smash-Cut Cliffhanger" : "Absolut Plot Twist / End Hook"} ${actPlan.endingRange}].`,
      `   CONTINUITY: [1 kalimat Inggris padat mengunci cahaya, warna panggung/ruang, tekstur material/kostum exact, dan benda kunci yang sama di seluruh ${segCount} shot].`,
      `2. Bagi naskah menjadi TEPAT ${segCount} SEGMEN berurutan dengan format header persis:`,
      `   SEGMEN 1 — Judul Singkat | EXT./INT. LOKASI SPESIFIK - WAKTU/ERA`,
      `   Peta 5 Babak ke ${segCount} Segmen: ${actPlan.summary}`,
      ...rule.scriptRules.map((r) => `   - ${r}`),
      `3. ATURAN ANTI-LONCAT & ESTAFET REAL-TIME (WAJIB DIPATUHI):`,
      ...continuousRules.map((r) => `   - ${r}`),
      `4. Kaidah Pacing & Aksi Per Segmen:`,
      isPovExplainer
        ? `   - 1 SEGMEN = 1 BATU DOMINO VISUAL + 1 KALIMAT NARATOR LUGAS: Tulis 1 kalimat aksi visual konkret perubahan fisik di diorama/penampang + 1 baris \`Narator: "..."\` sepanjang 8–15 kata memakai sudut pandang 'Kamu...' dan penghubung domino ('Kalau kamu...', 'Tapi...', 'Jadi...', 'Sekarang...', 'Selamat...').`
        : isPovSeries
          ? `   - 1 SEGMEN = 1 BEAT SINEMATIK TAKTIL: Tulis 1–2 kalimat aksi fisik/diegetik konkret + 1 baris \`Narator: "..."\` tenang-mencekam (6–13 kata, sudut pandang 'Kamu...'), ATAU tandai \`[VISUAL ONLY]\` untuk 2–3 shot hening/foley, serta tandai minimal 1 segmen puncak peringatan dengan \`[LONG HOLD 8s]\`.`
          : isMicrodrama
            ? `   - 1 SEGMEN = 1 AKSI ATAU 1 REAKSI TUNGGAL (1–2 kalimat tajam, JANGAN menumpuk 3 kejadian dalam 1 segmen!). Pada shot [VISUAL ONLY] (sekitar 30% dari total segmen: insert tangan/benda, aerial jembatan pindah lokasi, atau reaksi wajah diam), tulis label [VISUAL ONLY] tanpa kutipan dialog.`
            : `   - Tulis isi setiap segmen dalam 2 sampai 3 kalimat PADAT berisi aksi fisik langsung (bukan diam melamun!) yang menyambung dari akhir segmen sebelumnya + ucapan singkat tajam (total ucapan ≤ 12–13 kata bila 2 pembicara, atau ≤ 14 kata bila 1 pembicara, agar kalimat tidak terpotong di Veo!).`,
      isPovGenre
        ? "   - WAJIB 100% `Narator: \"...\"` orang ke-2 ('Kamu...'). DILARANG menulis dialog tokoh lip-sync (`Nama: \"...\"`)!"
        : isNarratorLed
          ? "   - Gunakan format `Narator: \"...\"` secara konsisten, dan `NamaTokoh: \"...\"` hanya bila tokoh benar-benar berucap."
          : "   - Gunakan format `NamaTokoh: \"...\"` untuk semua dialog tokoh; DILARANG menyelipkan `Narator:` acak di tengah adegan!",
      `   - DILARANG menulis istilah kamera teknis ('Wide shot', 'Close-up', 'Kamera fokus') dan DILARANG menulis kalimat puitis abstrak tak terfilmkan!`,
      `5. Standar Orisinalitas & Anti-Klise:`,
      ...ANTI_CLICHE_SPECTACLE_RULES.map((r) => `   - ${r}`),
      `6. Larangan keras untuk tema ${rule.label} & Kebijakan Aman TOS Google Flow / Gemini:`,
      ...rule.forbiddenRules.map((f) => `   - ${f}`),
      ...FLOW_POLICY_SCRIPT_RULES_ID.map((r) => `   - ${r}`),
      `7. Saat panggung/tokoh/benda kunci pertama kali muncul di SEGMEN 1, selipkan ciri visual konkretnya secara singkat (tekstur material, warna aksen, bentuk benda, cahaya/waktu) lalu JAGA KONSISTEN hingga SEGMEN ${segCount}.`,
      `8. Balas langsung mulai dari baris BENANG MERAH: dilanjutkan CONTINUITY: lalu SEGMEN 1 sampai SEGMEN ${segCount} lengkap sampai titik terakhir tanpa pengantar.`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function buildReviseScriptPrompt(params: {
  projectName: string;
  idea: string;
  genre?: StoryGenre;
  storySpine?: string;
  currentScript: string;
  instruction: string;
  lockedCharacters?: StoryAsset[];
  storyBlueprint?: string;
  targetSegments?: number;
  editStyle?: EditStyle;
  seriesWorldRule?: string;
  episodeNumber?: number;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const segCount = clampTargetSegments(params.targetSegments);
  const editStyle: EditStyle = params.editStyle ?? "classic";
  const isPovGenre = isSecondPersonPovGenre(params.genre);
  const isMicrodrama = editStyle === "microdrama";
  const isHybrid = editStyle === "hybrid";
  const actPlan = buildDynamicActPlan(segCount, rule.actTitles);
  const isNarratorLed = rule.voiceBalance === "narrator-heavy";
  const continuousRules = buildFlowContinuousStoryRules(segCount, isNarratorLed, editStyle, params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const blueprint = (params.storyBlueprint ?? "").trim();
  return {
    system: `${rule.scriptSystemRole} Kamu bertugas sebagai Story Doctor, Continuity Supervisor & Plot-Twist Specialist yang merombak naskah sesuai instruksi pengguna agar 100% RUNUT dan RAPI dalam TEPAT ${segCount} SEGMEN beruntun real-time (tanpa loncat-loncat), dengan estafet sebab-akibat ketat (Akhir N -> Awal N+1), KLIMAKS PUNCAK di ${actPlan.climaxRange}, dan PENUTUP/TWIST KUAT di ${actPlan.endingRange} sesuai tema ${rule.label}.`,
    prompt: [
      `Judul proyek: ${params.projectName}${params.genre === "pov-series" && params.episodeNumber ? ` (Episode ${params.episodeNumber})` : ""}`,
      `Tema / Genre: ${rule.label} (${rule.voiceBalanceLabel})`,
      `Mode Editing: ${isPovGenre ? `${rule.label} (${segCount} segmen · 1 Narator 'Kamu...' TTS + Veo Foley)` : isHybrid ? `HYBRID ADAPTIVE (${segCount} segmen ≈ ${segCount * 6} dtk · 8s dialog multi-shot + 4s insert cepat)` : isMicrodrama ? `MICRODRAMA FAST-CUT (${segCount} shot × 2–4,5 dtk ≈ ${segCount * 3} dtk)` : `SINEMATIK KLASIK (${segCount} klip × 8 dtk ≈ ${segCount * 8} dtk)`}`,
      `Target Panjang: TEPAT ${segCount} SEGMEN`,
      params.idea.trim() ? `Ide awal: ${params.idea.trim()}` : "",
      params.genre === "pov-series" && params.seriesWorldRule?.trim()
        ? `Aturan Dunia (World Rule): ${params.seriesWorldRule.trim()}`
        : "",
      params.storySpine?.trim() ? `Benang merah saat ini: ${params.storySpine.trim()}` : "",
      castBlock ? `Karakter Tetap (Anchor) yang WAJIB dipertahankan:\n${castBlock}` : "",
      blueprint
        ? `CETAK BIRU BENANG MERAH & PLOT TWIST BARU (WAJIB DIEKSEKUSI PERSIS):\n${blueprint}`
        : "",
      `Instruksi revisi dari pengguna:\n${params.instruction.trim()}`,
      `Naskah saat ini:\n${params.currentScript.trim()}`,
      "",
      `Aturan revisi wajib tema ${rule.label}:`,
      `1. Awali dengan DUA baris header persis:\n   BENANG MERAH: [Premis/Kunci] -> [Pemicu S1] -> [Eskalasi Tengah] -> [Klimaks ${actPlan.climaxRange}] -> [Twist / Penutup ${actPlan.endingRange}]\n   CONTINUITY: [1 kalimat Inggris padat mengunci cahaya, warna panggung/ruang, material/kostum exact & benda kunci untuk semua ${segCount} shot]`,
      `2. Gunakan struktur TEPAT ${segCount} SEGMEN (\`SEGMEN 1\` sampai \`SEGMEN ${segCount}\`) mengikuti peta babak: ${actPlan.summary}, dengan header persis \`SEGMEN N — Judul | EXT./INT. LOKASI - WAKTU/ERA\` (${isPovGenre ? "aksi fisik konkret + 100% Narator 'Kamu...' 6–15 kata" : isMicrodrama ? "1–2 kalimat padat, 1 shot = 1 aksi/reaksi, sertakan ~30% shot [VISUAL ONLY]" : "2–3 kalimat padat aksi fisik + ucapan tajam ≤ 15 kata per segmen"}).`,
      ...continuousRules.map((r, i) => `${i + 3}. ${r}`),
      "Hapus istilah teknis kamera ('Wide shot', 'Close-up', 'Kamera fokus') dan buang metafora puitis abstrak yang tak bisa difilmkan.",
      ...ANTI_CLICHE_SPECTACLE_RULES.slice(0, 2).map((r) => `- ${r}`),
      ...FLOW_POLICY_SCRIPT_RULES_ID.map((r) => `- ${r}`),
      ...rule.forbiddenRules.map((f) => `- ${f}`),
      `Balas langsung mulai dari \`BENANG MERAH:\` lalu \`CONTINUITY:\` lalu \`SEGMEN 1\` sampai \`SEGMEN ${segCount}\` lengkap tanpa kata pengantar.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

export function buildCompleteScriptEndingPrompt(params: {
  projectName: string;
  idea: string;
  genre?: StoryGenre;
  storySpine?: string;
  incompleteScript: string;
  lockedCharacters?: StoryAsset[];
  targetSegments?: number;
  editStyle?: EditStyle;
  seriesWorldRule?: string;
  episodeNumber?: number;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const segCount = clampTargetSegments(params.targetSegments);
  const isMicrodrama = params.editStyle === "microdrama";
  const isHybrid = params.editStyle === "hybrid";
  const actPlan = buildDynamicActPlan(segCount, rule.actTitles);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  return {
    system: `${rule.scriptSystemRole} Kamu adalah Story Doctor & Continuity Supervisor yang melengkapi naskah yang terpotong/menggantung agar menjadi TEPAT ${segCount} SEGMEN beruntun real-time dengan KLIMAKS PUNCAK dan PENUTUP 100% TUNTAS.`,
    prompt: [
      `Naskah "${params.projectName}" (Tema: ${rule.label}) berikut ini TERPOTONG, KURANG SEGMEN, atau ENDING-NYA MENGGANTUNG.`,
      params.idea.trim() ? `Ide awal pengguna:\n${params.idea.trim()}` : "",
      params.genre === "pov-series" && params.seriesWorldRule?.trim()
        ? `Aturan Dunia (World Rule) Episode ${params.episodeNumber || 1}: ${params.seriesWorldRule.trim()}`
        : "",
      params.storySpine?.trim() ? `Benang merah sebelumnya: ${params.storySpine.trim()}` : "",
      castBlock ? `Karakter Tetap (Anchor) yang WAJIB dipertahankan:\n${castBlock}` : "",
      `Draf naskah yang belum tuntas:\n${params.incompleteScript.trim()}`,
      "",
      `Tugasmu SEKARANG:`,
      `1. Pertahankan tokoh/panggung inti, kostum/material, lokasi utama, waktu, dan benda kunci terbaik dari draf di atas (dengan header lokasi PERSIS IDENTIK untuk segmen satu tempat).`,
      `2. Tulis ulang & LENGKAPI menjadi naskah utuh TEPAT ${segCount} SEGMEN beruntun real-time (${actPlan.summary}):`,
      ...rule.scriptRules.map((r) => `   - ${r}`),
      `3. Pastikan akhir Segmen N langsung memicu Segmen N+1, ${actPlan.climaxRange} adalah KLIMAKS PUNCAK, dan ${actPlan.endingRange} adalah PENUTUP / END HOOK TUNTAS${isHybrid && !isSecondPersonPovGenre(params.genre) ? " (kombinasi segmen dialog 2 arah 8s multi-shot dan ~40% segmen [VISUAL ONLY] insert/reaksi cepat)" : isMicrodrama ? " (termasuk ~30% shot [VISUAL ONLY] insert/reaksi agar ritme 2–4,5 dtk mengalir)" : ""}.`,
      ...FLOW_POLICY_SCRIPT_RULES_ID.map((r) => `- ${r}`),
      `4. Awali dengan baris \`BENANG MERAH:\` dan \`CONTINUITY:\`, lalu \`SEGMEN 1\` sampai \`SEGMEN ${segCount}\`.`,
      `5. Balas langsung mulai dari \`BENANG MERAH:\` sampai akhir \`SEGMEN ${segCount}\` tanpa kata pengantar.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

// ============================================================================
// STEP 3: SCRIPT -> FLOW-LEAN ASSETS & CHARACTERS (2-4 Core Assets, Auto-Anchor)
// ============================================================================

export function buildExtractAssetsFromScriptPrompt(params: {
  projectName: string;
  scriptText: string;
  visualStyle: string;
  genre?: StoryGenre;
  existingAnchors?: StoryAsset[];
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const lockedNames = (params.existingAnchors ?? [])
    .filter((a) => a.category === "character" && (a.isAnchor || Boolean(a.anchorProfile)))
    .map((a) => `${a.name} (${a.visualDesc.slice(0, 100)})`);
  const visualMedium = detectVisualMedium(params.visualStyle);
  const mediumAssetRule =
    visualMedium === "clay-stopmotion"
      ? "5b. KHUSUS GAYA CLAYMATION / STOP-MOTION: Untuk setiap aset karakter, WAJIB deskripsikan sebagai boneka figurin tanah liat pahat (`sculpted matte plasticine clay stop-motion puppet figurine`, wajah tanah liat pahat, rambut tanah liat, tangan tanah liat, baju kain rajut/felt miniatur) — DILARANG menyebut kulit manusia realistis atau manusia live-action!"
      : visualMedium === "illustrated-2d"
        ? "5b. KHUSUS GAYA ILUSTRASI/ANIME: Hindari kata-kata kulit fotorealistis atau foto live-action di visualDesc; jaga bentuk karakter tetap sesuai gaya ilustrasi proyek."
        : "";
  return {
    system:
      "Kamu adalah Art Director & Google Flow Continuity Supervisor. Tugasmu mengekstrak SEMUA aset inti yang penting langsung dari naskah secara KOMPLIT (2–3 tokoh inti yang berdialog/muncul + 1–2 lokasi utama + 1 benda benang merah kunci — total 4–6 aset; nantinya tiap klip Flow otomatis memilih 3 aset paling relevan untuk adegan itu) agar seluruh karakter dan cerita tampil 100% konsisten tanpa ada tokoh yang terlewat. Balas HANYA JSON array valid tanpa markdown.",
    prompt: [
      `Baca keseluruhan naskah "${params.projectName}" (Tema: ${rule.label}) secara teliti, lalu ekstrak SEMUA ASET INTI secara komplit untuk Google Flow Ingredients.`,
      "",
      'Format JSON array wajib: [{"name":"Nama Jelas","category":"character|location|prop","roleInScript":"Penjelasan singkat bahasa Indonesia + muncul di segmen mana","visualDesc":"Concise pure English visual description strictly matching every physical/clothing/architectural/era/time-of-day detail stated in the script"}]',
      "",
      "Aturan KETAT Kelengkapan Karakter & Anti-Loncat:",
      "1. WAJIB ekstrak SEMUA karakter kunci yang berbicara atau tampil penting di naskah (JANGAN pernah melewatkan tokoh utama atau lawan mainnya!), plus lokasi utama dan properti benang merah yang fisik/wujudnya muncul di naskah. DILARANG menambah karakter, lokasi, atau properti baru maupun figuran sekilas.",
      ...rule.assetRules.map((r, idx) => `${idx + 2}. Aturan tema ${rule.label}: ${r}`),
      lockedNames.length > 0
        ? `3. KARAKTER ANCHOR SUDAH TERKUNCI DI PROYEK (${lockedNames.join("; ")}): tetap cantumkan namanya bila muncul di naskah dengan roleInScript terbaru, tetapi JANGAN ubah pakaian, rambut, atau identitas fisiknya!`
        : "3. Tempatkan TOKOH UTAMA (Protagonis) di urutan PERTAMA array JSON dengan ciri wajah, rambut, dan kostum super spesifik (termasuk warna jaket/selendang/baju ikonik!) agar otomatis menjadi Karakter Anchor Slot 1 di semua klip.",
      "4. KHUSUS ASET LOKASI (`location`): JANGAN memecah 1 tempat menjadi beberapa kartu lokasi (mis. jangan buat kartu terpisah untuk 'Meja Gudang' dan 'Gudang Tua' — gabung jadi 1 lokasi utuh!). Wajib sertakan waktu hari, cuaca, dan pencahayaan persis sesuai naskah, tanpa manusia.",
      "5. Field visualDesc WAJIB bahasa Inggris murni (25-50 kata) yang mengunci warna & detail kostum ikonik, tanpa sudut kamera, tanpa dialog, tanpa simbol @.",
      mediumAssetRule,
      "6. JUMLAH ASET IDEAL FLOW: 4 sampai 6 aset inti komplit (SEMUA 2–3 karakter kunci + 1–2 lokasi utama + 1 properti benang merah). Jangan lewatkan karakter penting mana pun, dan jangan mengekstrak lebih dari 7 aset!",
      ...FLOW_POLICY_ASSET_RULES_ID.map((r, i) => `${7 + i}. ${r}`),
      "",
      `Gaya visual proyek: ${params.visualStyle}`,
      "",
      `NASKAH LENGKAP:\n${params.scriptText.trim().slice(0, 9000)}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/**
 * Merges newly extracted script assets with existing project assets while strictly
 * preserving locked Character Anchors (id, images, anchorProfile, isAnchor, approved)
 * and automatically promoting the primary protagonist to Anchor if none exists yet.
 */
export function mergeExtractedWithAnchoredAssets(
  existingAssets: StoryAsset[],
  extractedAssets: StoryAsset[],
): StoryAsset[] {
  const lockedExisting = existingAssets.filter(
    (a) => a.category === "character" && (a.isAnchor || Boolean(a.anchorProfile)),
  );
  const existingByName = new Map(existingAssets.map((a) => [a.name.trim().toLowerCase(), a]));
  const result: StoryAsset[] = [];
  const usedNames = new Set<string>();

  // 1. Always preserve locked Anchor characters first so they NEVER reset or disappear
  for (const anc of lockedExisting) {
    const key = anc.name.trim().toLowerCase();
    const matchedExtracted = extractedAssets.find((e) => e.name.trim().toLowerCase() === key);
    usedNames.add(key);
    result.push({
      ...anc,
      roleInScript: matchedExtracted?.roleInScript || anc.roleInScript,
    });
  }

  // 2. Append extracted assets, keeping previously generated images/ACC if name matches
  for (const item of extractedAssets) {
    const key = item.name.trim().toLowerCase();
    if (usedNames.has(key)) continue;
    usedNames.add(key);
    const prev = existingByName.get(key);
    if (prev && prev.category === item.category && prev.candidates.length > 0) {
      result.push({
        ...prev,
        roleInScript: item.roleInScript || prev.roleInScript,
        visualDesc: prev.approved ? prev.visualDesc : item.visualDesc || prev.visualDesc,
      });
    } else {
      result.push(item);
    }
  }

  // 3. Auto-lock primary protagonist as Anchor when no Anchor exists yet so Flow Slot 1 never drifts
  const hasAnchorChar = result.some((a) => a.category === "character" && a.isAnchor);
  if (!hasAnchorChar) {
    const firstCharIdx = result.findIndex((a) => a.category === "character");
    if (firstCharIdx >= 0) {
      const target = result[firstCharIdx];
      result[firstCharIdx] = {
        ...target,
        isAnchor: true,
        anchorProfile: target.anchorProfile ?? inferDefaultAnchorProfile(target),
      };
    }
  }

  return result.slice(0, 12);
}

export function parseExtractedStoryAssets(raw: string): StoryAsset[] {
  const slice = extractJsonSlice(raw, "[");
  if (!slice) throw new Error("Respons AI untuk daftar aset tidak berbentuk JSON array.");
  const parsed = JSON.parse(slice);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("AI tidak menemukan aset pada naskah. Coba lengkapi detail tokoh/lokasi di naskah.");
  }

  const validCats: AssetCategory[] = ["character", "location", "prop"];
  const seen = new Set<string>();
  const out: StoryAsset[] = [];

  for (const item of parsed as Record<string, unknown>[]) {
    const name = String(item.name || item.title || "").replace(/^@/, "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const category = validCats.includes(item.category as AssetCategory)
      ? (item.category as AssetCategory)
      : "character";
    const roleInScript = String(item.roleInScript || item.role || "").trim();
    const visualDesc = cleanPromptSnippet(String(item.visualDesc || item.lockPrompt || name));

    out.push({
      id: uid(),
      name,
      category,
      roleInScript: roleInScript || `Tampil di naskah (${ASSET_CATEGORY_LABEL[category]})`,
      visualDesc,
      approved: false,
      candidates: [],
    });
  }

  if (out.length === 0) {
    throw new Error("Daftar aset hasil ekstraksi kosong.");
  }
  return out.slice(0, 10);
}

/**
 * Clean, style-faithful English image prompt for generating an Asset reference with FLUX.2 Klein 4B.
 * Strictly obeys visualStyle (never forces "Photorealistic" onto anime/3D/comic/watercolor styles).
 */
export function buildAssetImagePrompt(
  asset: Pick<StoryAsset, "name" | "category" | "visualDesc"> & { isAnchor?: boolean },
  visualStyle: string,
): string {
  const style = (visualStyle || DEFAULT_VISUAL_STYLE).trim();
  const medium = detectVisualMedium(style);
  const rawDesc = cleanPromptSnippet(asset.visualDesc || asset.name);

  if (asset.category === "character") {
    const mediumAdapted = adaptCharacterDescForMedium(rawDesc, style);
    const safeDesc = sanitizePromptForFlowPolicy(mediumAdapted, {
      kind: "image",
      stripNames: [asset.name],
    }).prompt;
    const anchorClause = asset.isAnchor
      ? medium === "clay-stopmotion"
        ? " Primary locked anchor clay puppet identity with unmistakable sculpted matte clay face, sculpted clay hair, and miniature knit/felt signature outfit for multi-shot stop-motion consistency."
        : " Primary locked anchor character identity with crisp memorable facial structure, hairstyle, and signature outfit for multi-shot consistency."
      : "";
    const bodyPrompt =
      medium === "clay-stopmotion"
        ? `${style}. Original fictional adult claymation stop-motion puppet figurine design sheet (completely fictional non-real handcrafted matte plasticine clay puppet character, not based on any real person or celebrity; sculpted clay face, sculpted clay hair, sculpted clay hands, subtle handmade thumbprint texture, miniature knit/felt clothing — STRICTLY NOT a real human person, NOT live-action photography, NOT realistic human skin) standing upright as a tabletop stop-motion figurine, three-quarter to full body view, clear sculpted clay face looking toward camera, centered on a plain solid neutral light-grey studio background. Clay puppet subject: ${safeDesc}.${anchorClause} Exact miniature fabric outfit, sculpted clay hairstyle, and matte clay features, single clay puppet figurine only, no real humans, no realistic human skin, no split panels, no multiple angles, no cropped head, no text, no watermark.`
        : `${style}. Original fictional adult character design sheet (completely fictional non-real persona, not based on any real person or celebrity) depicting one adult character standing upright with natural well-proportioned body anatomy, three-quarter to full body view, clear face looking toward camera, centered on a plain solid neutral light-grey studio background. Subject: ${safeDesc}.${anchorClause} Exact outfit, hairstyle, and features, single character only, no split panels, no multiple angles, no cropped head, no text, no watermark.`;
    return sanitizePromptForFlowPolicy(bodyPrompt, {
      kind: "image",
      stripNames: [asset.name],
      isCharacterSheet: true,
    }).prompt;
  }
  if (asset.category === "location") {
    const locPrompt =
      medium === "clay-stopmotion"
        ? `${style}. Wide establishing handcrafted tabletop stop-motion miniature diorama set made of carved matte wood, sculpted clay, and miniature textiles with NO real people, NO live-action elements, NO characters, NO silhouettes, and NO temporary movable props. Miniature set: ${rawDesc}. Strictly match the exact time of day, weather, and practical tungsten/ambient lighting atmosphere described, clear foreground, midground, and background depth, single clean frame, no text, no watermark.`
        : `${style}. Wide establishing background illustration of an empty location with NO people, NO characters, NO silhouettes, and NO temporary movable props. Setting: ${rawDesc}. Strictly match the exact time of day, weather, and lighting atmosphere described, clear foreground, midground, and background depth, single clean frame, no text, no watermark.`;
    return sanitizePromptForFlowPolicy(locPrompt, { kind: "image" }).prompt;
  }
  const propPrompt =
    medium === "clay-stopmotion"
      ? `${style}. Single isolated handcrafted miniature claymation and carved wood stop-motion prop figurine centered on a plain neutral grey background, no hands, no real people. Miniature prop: ${rawDesc}. Crisp handmade clay/wood textures and exact colors, single item only, no split grid, no text, no watermark.`
      : `${style}. Single isolated object reference centered on a plain neutral grey background, no hands, no people. Object: ${rawDesc}. Crisp clear details and exact colors, single item only, no split grid, no text, no watermark.`;
  return sanitizePromptForFlowPolicy(propPrompt, { kind: "image" }).prompt;
}

// ============================================================================
// STEP 3: PER-SEGMENT STORYBOARD (4-7 SMOOTH PANELS PER SEGMENT + CONTINUE)
// ============================================================================

export function buildNextFramePrompt(params: {
  projectName: string;
  scriptText: string;
  genre?: StoryGenre;
  storySpine?: string;
  visualStyle: string;
  aspectRatio: AspectRatio;
  approvedAssets: StoryAsset[];
  previousFrames: StoryFrame[];
  activeSegment?: StorySegment;
  segmentFrames?: StoryFrame[];
  totalSegments?: number;
  userDirection?: string;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const seg = params.activeSegment;
  const segFrames = params.segmentFrames ?? params.previousFrames;
  const targetPanels = clampTargetPanels(seg?.targetPanels ?? 2);
  const panelNum = segFrames.length + 1;
  const globalIndex = params.previousFrames.length + 1;
  const effectiveSpine = (
    params.storySpine || extractStorySpineFromScript(params.scriptText).storySpine
  ).trim();

  const sortedApprovedAssets = [...params.approvedAssets].sort(
    (a, b) => Number(Boolean(b.isAnchor)) - Number(Boolean(a.isAnchor)),
  );
  const anchorNames = sortedApprovedAssets.filter((a) => a.isAnchor).map((a) => a.name);
  const assetCatalog = sortedApprovedAssets
    .map((a) => {
      const p = a.anchorProfile;
      const living = p
        ? [
            p.personality ? `sifat="${p.personality}"` : "",
            p.speechStyle ? `gayaBicara="${p.speechStyle}"` : "",
            p.signatureGestures ? `gestur="${p.signatureGestures}"` : "",
          ]
            .filter(Boolean)
            .join(" | ")
        : "";
      return `- id="${a.id}" | nama="${a.name}" | jenis=${a.category}${a.isAnchor ? " | [KARAKTER ANCHOR TERKUNCI - WAJIB KONSISTEN DI SETIAP PANEL]" : ""} | peran="${a.roleInScript}"${living ? ` | ${living}` : ""} | visual="${a.visualDesc}"`;
    })
    .join("\n");

  // Summarize closing beats of previous segments so Segment 2/3/4 bridges cause->effect without jump cuts
  const earlierSegFrames = seg
    ? params.previousFrames.filter((f) => f.segmentId && f.segmentId !== seg.id)
    : [];
  const prevSegmentsRecap = earlierSegFrames.length
    ? earlierSegFrames
        .slice(-3)
        .map((f) => {
          const vo = f.narration?.trim() ? ` | Narasi: "${f.narration.trim()}"` : "";
          const dlg = f.dialogue.trim() ? ` | Dialog: "${f.dialogue.trim()}"` : "";
          return `- Frame #${f.index} "${f.title}": ${f.sceneSummary}${vo}${dlg}`;
        })
        .join("\n")
    : "";

  const prevInSegSummary = segFrames.length
    ? segFrames
        .map((f, i) => {
          const names = f.assetIds
            .map((id) => params.approvedAssets.find((a) => a.id === id)?.name)
            .filter(Boolean)
            .join(", ");
          const vo = f.narration?.trim() ? ` | Narasi: "${f.narration.trim()}"` : "";
          const dlg = f.dialogue ? ` | Dialog: "${f.dialogue}"` : "";
          return `Panel ${f.panelNumber ?? i + 1}/${targetPanels} [${f.shotSize}/${f.cameraAngle}/${f.emotion || "neutral"}] "${f.title}" | Aset:[${names || "-"}] | Aksi: ${f.sceneSummary}${vo}${dlg}`;
        })
        .join("\n")
    : seg
      ? `(Belum ada panel di Segmen ${seg.index}, ini adalah Panel 1/${targetPanels} pembuka Segmen ${seg.index}.)`
      : "(Belum ada frame sebelumnya, ini adalah Frame 1 pembuka cerita.)";

  const lastGlobal = params.previousFrames[params.previousFrames.length - 1];
  const lastInSeg = segFrames[segFrames.length - 1];
  const prevRefFrame = lastInSeg ?? lastGlobal;

  const pacingGuide = seg
    ? targetPanels === 1
      ? `Panel 1 dari 1 (KEYFRAME UTAMA SEGMEN ${seg.index}): Rangkum momen inti dan suasana terkuat Segmen ${seg.index} secara utuh agar langsung siap dijadikan video.`
      : panelNum === 1
        ? seg.index > 1 && lastGlobal
          ? `Panel 1 dari ${targetPanels}${targetPanels === 2 ? " (FRAME AWAL)" : ""}: BUKA Segmen ${seg.index} dengan MENYAMBUNG LANGSUNG secara sebab-akibat dari akhir segmen sebelumnya ("${lastGlobal.title}"). Tunjukkan pergeseran situasi/aksi baru yang jelas.`
          : `Panel 1 dari ${targetPanels}${targetPanels === 2 ? " (FRAME AWAL)" : ""}: BUKA Segmen ${seg.index} sesuai aturan tema ${rule.label} (${rule.actTitles[Math.min(seg.index - 1, rule.actTitles.length - 1)]}). JANGAN langsung melompat ke akhir segmen.`
        : panelNum < targetPanels
          ? `Panel ${panelNum} dari ${targetPanels}: MAJU 1 LANGKAH SEBAB-AKIBAT yang nyata setelah Panel ${panelNum - 1} ("${lastInSeg?.title ?? ""}") dengan perkembangan aksi, ekspresi, atau reaksi emosi baru.`
          : `Panel ${panelNum} dari ${targetPanels} (${targetPanels === 2 ? "FRAME AKHIR" : "PANEL PENUTUP"} SEGMEN ${seg.index}): Selesaikan titik penting Segmen ${seg.index} dengan jembatan kuat ke segmen berikutnya (atau penutup tuntas jika segmen terakhir).`
    : globalIndex === 1
      ? "Mulailah tepat dari pembukaan cerita sesuai naskah."
      : `Lanjutkan TEPAT 1 langkah sebab-akibat setelah Frame ${globalIndex - 1} tanpa melompat atau mengulang pose.`;

  const isLastSegment = seg && params.totalSegments ? seg.index >= params.totalSegments : false;
  const voiceGuide =
    rule.voiceBalance === "narrator-heavy"
      ? `Tema ${rule.label}: prioritaskan \`narration\` (VO Narator 6-18 kata bahasa Indonesia, mulut tokoh diam). Isi \`dialogue\` + \`speakerAssetId\` HANYA saat karakter/host benar-benar berbicara di adegan.`
      : rule.voiceBalance === "dialogue-heavy"
        ? `Tema ${rule.label}: prioritaskan \`dialogue\` pendek & tajam (3-12 kata) + \`speakerAssetId\` karakter pembicara untuk lip-sync! Kosongkan \`narration\` kecuali perlu pengantar super singkat.`
        : rule.voiceBalance === "atmospheric"
          ? `Tema ${rule.label}: hemat kata, padukan \`narration\` atmosferik singkat atau \`dialogue\` bisikan/reaksi pendek + \`speakerAssetId\`, boleh hening jika visual sudah menegangkan.`
          : `Tema ${rule.label}: seimbangkan \`narration\` (VO) dan \`dialogue\` + \`speakerAssetId\` agar alur dan emosi tokoh langsung mudah dipahami.`;

  return {
    system: `Kamu adalah Storyboard Director & Narrative Continuity Supervisor profesional untuk tema ${rule.label}. Tugasmu memecah SATU SEGMEN naskah menjadi 1-7 PANEL storyboard berurutan yang hidup, ekspresif, menjaga karakter tetap konsisten, dan memisahkan tegas Narasi (VO) vs Dialog karakter. Gunakan HANYA aset dari daftar ACC. Balas HANYA 1 JSON object valid tanpa markdown.`,
    prompt: [
      seg
        ? `Susun rancangan untuk PANEL ${panelNum} dari ${targetPanels} pada SEGMEN ${seg.index} ("${seg.title}") proyek "${params.projectName}" (${params.aspectRatio}, Tema: ${rule.label}).`
        : `Susun rancangan untuk FRAME ${globalIndex} dari storyboard "${params.projectName}" (${params.aspectRatio}, Tema: ${rule.label}).`,
      effectiveSpine ? `\nBENANG MERAH CERITA UTUH:\n${effectiveSpine}` : "",
      "",
      'Format JSON object wajib: {"title":"judul singkat 2-4 kata","scriptExcerpt":"potongan naskah segmen yang divisualkan","sceneSummary":"1-2 kalimat bahasa Indonesia tentang SATU aksi sebab-akibat dan reaksi hidup di panel ini","narration":"teks VO Narator bahasa Indonesia (kosongkan jika adegan murni dialog tokoh)","dialogue":"dialog lisan yang diucapkan karakter di panel ini (kosongkan jika hanya narasi VO)","speakerAssetId":"id-aset-karakter-pembicara-atau-kosong","emotion":"neutral|curious|suspense|fear|shock|angry|sad|menace|happy","durationSec":3.5,"shotSize":"WS|MS|MCU|CU|ECU","cameraAngle":"Front|Side 90|Rear 3/4|High|Low","assetIds":["id-aset-acc-yang-fisiknya-tampil"],"sameLocationAsPrev":true,"visualPrompt":"Concise vivid pure English description (50-85 words) of THIS SINGLE PANEL: expressive pose & living facial acting, natural body proportions, exact story action, time-of-day/era lighting, foreground/background environment. NO Indonesian words, NO @ symbols, NO dialogue quotes, NO text on image.","segmentFinished":false,"storyFinished":false}',
      "",
      `Aturan KETAT Tema ${rule.label} & Karakter Hidup:`,
      `1. Pacing & Sebab-Akibat: ${pacingGuide}`,
      `2. Pemisahan Narasi vs Dialog: ${voiceGuide}`,
      ...rule.storyboardRules.map((r, i) => `${i + 3}. Arahan Tema ${rule.label}: ${r}`),
      `5. SATU panel = SATU perkembangan aksi & ekspresi baru (pilih \`emotion\` yang hidup dan berubah mengikuti momen, bukan \`neutral\` terus!).`,
      `6. Field \`assetIds\` WAJIB hanya berisi id dari DAFTAR ASET ACC yang BENAR-BENAR TERLIHAT DI KAMERA pada panel ini.`,
      prevRefFrame
        ? `7. Variasikan framing & sudut kamera dari panel sebelumnya (${prevRefFrame.shotSize} / ${prevRefFrame.cameraAngle}).`
        : "7. Pilih komposisi pembuka yang kuat (biasanya WS atau MS).",
      `8. Set \`durationSec\` di kisaran ${Math.max(2, rule.defaultSecPerPanel - 1).toFixed(1)} sampai ${Math.min(7, rule.defaultSecPerPanel + 1.5).toFixed(1)} detik sesuai tempo tema ${rule.label}.`,
      `9. Set sameLocationAsPrev = ${panelNum > 1 ? "true jika masih di lokasi yang sama, false jika pindah ruang/insert" : "false jika lokasi berganti dari segmen sebelumnya, true hanya jika tepat di tempat & momen yang sama"}.`,
      `10. Set segmentFinished = ${panelNum >= targetPanels ? "true" : "false"}. Set storyFinished = ${isLastSegment && panelNum >= targetPanels ? "true" : "false"}.`,
      `11. Field visualPrompt WAJIB 100% bahasa Inggris murni (50-85 kata), JANGAN mengganti warna pakaian/rambut/usia karakter dari daftar aset.`,
      anchorNames.length > 0
        ? `12. KARAKTER ANCHOR TERKUNCI (${anchorNames.join(", ")}): kapan pun tampil di adegan, WAJIB sertakan id-nya di \`assetIds\`, pertahankan identitas persis, dan hidupkan pose/ekspresinya sesuai sifat & gestur khasnya.`
        : "",
      params.userDirection?.trim()
        ? `\nARAHAN KHUSUS PENGGUNA UNTUK PANEL ${panelNum} (WAJIB DIIKUTI):\n${params.userDirection.trim()}`
        : "",
      "",
      `DAFTAR ASET ACC (gunakan HANYA id dari daftar ini):\n${assetCatalog || "(Belum ada aset ACC)"}`,
      "",
      seg
        ? `FOKUS NASKAH SEGMEN ${seg.index} (${seg.title}${seg.locationHint ? ` | ${seg.locationHint}` : ""}):\n${seg.scriptContent}`
        : "",
      prevSegmentsRecap ? `\nAKHIR SEGMEN SEBELUMNYA:\n${prevSegmentsRecap}` : "",
      "",
      `PANEL YANG SUDAH DIBUAT DI SEGMEN INI:\n${prevInSegSummary}`,
      "",
      `KONTEKS NASKAH KESELURUHAN:\n${params.scriptText.trim().slice(0, 6000)}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function parseNextFrameResponse(
  raw: string,
  approvedAssets: StoryAsset[],
  previousFrames: StoryFrame[],
  options?: {
    activeSegment?: StorySegment;
    segmentFrames?: StoryFrame[];
    genre?: StoryGenre;
  },
): { frame: StoryFrame; segmentFinished: boolean; storyFinished: boolean } {
  const slice = extractJsonSlice(raw, "{");
  if (!slice) throw new Error("Respons AI untuk panel storyboard tidak berbentuk JSON object.");
  const obj = JSON.parse(slice) as Record<string, unknown>;

  const rule = getGenreRulebook(options?.genre);
  const seg = options?.activeSegment;
  const segFrames = options?.segmentFrames ?? previousFrames;
  const targetPanels = clampTargetPanels(seg?.targetPanels ?? 2);
  const panelNumber = segFrames.length + 1;
  const nextIndex = previousFrames.length + 1;
  const lastFrame = segFrames[segFrames.length - 1] ?? previousFrames[previousFrames.length - 1];

  const fallbackShots: ShotSize[] = ["WS", "MS", "CU", "MCU", "WS", "MS", "CU"];
  const fallbackAngles: CameraAngle[] = ["Front", "Side 90", "Rear 3/4", "Low", "High"];

  const shotSize: ShotSize = VALID_SHOT_SIZES.includes(obj.shotSize as ShotSize)
    ? (obj.shotSize as ShotSize)
    : fallbackShots[(panelNumber - 1) % fallbackShots.length];

  let cameraAngle: CameraAngle = VALID_CAMERA_ANGLES.includes(obj.cameraAngle as CameraAngle)
    ? (obj.cameraAngle as CameraAngle)
    : fallbackAngles[(panelNumber - 1) % fallbackAngles.length];

  if (lastFrame && lastFrame.shotSize === shotSize && lastFrame.cameraAngle === cameraAngle) {
    cameraAngle = VALID_CAMERA_ANGLES[(VALID_CAMERA_ANGLES.indexOf(cameraAngle) + 1) % VALID_CAMERA_ANGLES.length];
  }

  // Strictly resolve assetIds ONLY against approvedAssets (by exact id OR fallback case-insensitive name match).
  const byId = new Map(approvedAssets.map((a) => [a.id, a.id]));
  const byName = new Map(approvedAssets.map((a) => [a.name.toLowerCase(), a.id]));
  const rawIds = Array.isArray(obj.assetIds) ? obj.assetIds : [];
  const assetIds: string[] = [];
  for (const item of rawIds) {
    const val = String(item || "").trim();
    if (!val) continue;
    const hit = byId.get(val) ?? byName.get(val.replace(/^@/, "").toLowerCase());
    if (hit && !assetIds.includes(hit)) assetIds.push(hit);
  }

  // Resolve explicit narration, dialogue, speakerAssetId, emotion, and durationSec
  const narration = String(obj.narration || "").trim();
  const dialogue = String(obj.dialogue || "").trim();
  const rawSpeaker = String(obj.speakerAssetId || obj.speaker || "").trim();
  let speakerAssetId = "";
  if (rawSpeaker) {
    const resolved = byId.get(rawSpeaker) ?? byName.get(rawSpeaker.replace(/^@/, "").toLowerCase());
    if (resolved) {
      const spkAsset = approvedAssets.find((a) => a.id === resolved && a.category === "character");
      if (spkAsset) speakerAssetId = spkAsset.id;
    }
  }
  if (!speakerAssetId && dialogue) {
    const firstCharInShot = assetIds
      .map((id) => approvedAssets.find((a) => a.id === id))
      .find((a) => a?.category === "character");
    if (firstCharInShot) speakerAssetId = firstCharInShot.id;
  }

  const rawEmotion = String(obj.emotion || "").trim().toLowerCase() as StoryEmotion;
  const emotion: StoryEmotion = VALID_STORY_EMOTIONS.includes(rawEmotion)
    ? rawEmotion
    : rule.defaultEmotion;

  const hasExplicitDur = obj.durationSec !== undefined && obj.durationSec !== null && obj.durationSec !== "";
  const rawDur = hasExplicitDur ? Number(obj.durationSec) : NaN;
  const durationSec =
    Number.isFinite(rawDur) && rawDur >= 1.8 && rawDur <= 8.5
      ? Number(rawDur.toFixed(1))
      : undefined;

  // Inside a segment, Panel 2..K defaults to continuous lighting/location unless explicitly false
  const sameLocationAsPrev =
    nextIndex > 1 && (panelNumber > 1 ? obj.sameLocationAsPrev !== false : Boolean(obj.sameLocationAsPrev));

  const frame: StoryFrame = {
    id: uid(),
    segmentId: seg?.id,
    panelNumber,
    index: nextIndex,
    title: String(obj.title || `Panel ${panelNumber}`).trim(),
    scriptExcerpt: String(obj.scriptExcerpt || "").trim(),
    sceneSummary: String(obj.sceneSummary || obj.summary || "").trim(),
    narration: narration || undefined,
    dialogue,
    speakerAssetId: speakerAssetId || undefined,
    emotion,
    durationSec,
    shotSize,
    cameraAngle,
    assetIds,
    sameLocationAsPrev,
    visualPrompt: cleanPromptSnippet(String(obj.visualPrompt || "")),
    approved: false,
    candidates: [],
  };

  return {
    frame,
    segmentFinished: Boolean(obj.segmentFinished) || (Boolean(seg) && panelNumber >= targetPanels),
    storyFinished: Boolean(obj.storyFinished),
  };
}

export interface ResolvedFrameReference {
  kind: "asset" | "previous-frame";
  label: string;
  roleDesc: string;
  dataUrl: string;
}

function isExtremeShotScaleJump(prevShot: ShotSize, curShot: ShotSize): boolean {
  const prevTight = prevShot === "CU" || prevShot === "ECU";
  const curTight = curShot === "CU" || curShot === "ECU";
  return (prevShot === "WS" && curTight) || (prevTight && curShot === "WS");
}

/**
 * Selects up to 3 reference images tailored for FLUX.2 Klein 4B:
 * - Priority 1: Visible Characters (up to 2) -> locked face & outfit
 * - Priority 2: Visible Location (for WS/MS) or Prop -> locked setting/object
 * - Priority 3: Previous Frame image -> ONLY when safe from character ghosting and extreme shot-scale cloning
 *   (skip if previous frame had characters that are absent in this shot, or across WS <-> CU/ECU jumps!)
 */
export function selectFrameReferences(
  frame: StoryFrame,
  assets: StoryAsset[],
  previousFrame?: StoryFrame | null,
  options?: { approvedOnly?: boolean; stableAnchorMode?: boolean },
): ResolvedFrameReference[] {
  const hasApproved = assets.some((a) => a.approved);
  const eligibleAssets = options?.approvedOnly && hasApproved ? assets.filter((a) => a.approved) : assets;
  const assetMap = new Map(eligibleAssets.map((a) => [a.id, a]));
  const selectedAssets = frame.assetIds
    .map((id) => assetMap.get(id))
    .filter((a): a is StoryAsset => Boolean(a));

  const refs: ResolvedFrameReference[] = [];
  const pushAsset = (a: StoryAsset) => {
    const url = getSelectedAssetImage(a);
    if (!url || refs.length >= 3) return;
    refs.push({
      kind: "asset",
      label: a.name,
      roleDesc: a.category === "character"
        ? `${a.isAnchor ? "locked primary anchor character" : "character"} ${a.name} (${a.visualDesc.slice(0, 140)})`
        : a.category === "location"
          ? `environment/location ${a.name}`
          : `object ${a.name}`,
      dataUrl: url,
    });
  };

  // In Google Flow Nano Banana stable-anchor mode, pin the project's locked character anchor(s)
  // consistently across panels without rotating previous-frame or per-panel props, so the
  // extension uploads the anchor image(s) ONCE and only swaps the prompt text on subsequent shots.
  if (options?.stableAnchorMode) {
    const allCharsWithImg = eligibleAssets
      .filter((a) => a.category === "character" && Boolean(getSelectedAssetImage(a)))
      .sort((a, b) => Number(Boolean(b.isAnchor)) - Number(Boolean(a.isAnchor)));
    const lockedAnchors = allCharsWithImg.filter((a) => a.isAnchor || Boolean(a.anchorProfile));
    const stableChars = (lockedAnchors.length > 0 ? lockedAnchors : allCharsWithImg).slice(0, 2);
    for (const c of stableChars) pushAsset(c);
    if (refs.length === 0) {
      const fallbackAssets = eligibleAssets.filter((a) => Boolean(getSelectedAssetImage(a))).slice(0, 2);
      for (const a of fallbackAssets) pushAsset(a);
    }
    return refs;
  }

  const isTightShot = frame.shotSize === "CU" || frame.shotSize === "ECU";

  const chars = selectedAssets
    .filter((a) => a.category === "character" && Boolean(getSelectedAssetImage(a)))
    .sort((a, b) => Number(Boolean(b.isAnchor)) - Number(Boolean(a.isAnchor)));
  const props = selectedAssets.filter((a) => a.category === "prop" && Boolean(getSelectedAssetImage(a)));
  const locs = selectedAssets.filter((a) => a.category === "location" && Boolean(getSelectedAssetImage(a)));

  // Up to 2 primary characters first
  for (const c of chars.slice(0, 2)) pushAsset(c);

  // If tight shot, prioritize prop over wide location; otherwise include location first
  if (isTightShot) {
    for (const p of props.slice(0, 1)) pushAsset(p);
  } else {
    for (const l of locs.slice(0, 1)) pushAsset(l);
    if (refs.length < 3) {
      for (const p of props.slice(0, 1)) pushAsset(p);
    }
  }

  // Optional previous-frame visual continuity ONLY when safe from FLUX.2 composition cloning & character ghosting
  if (frame.sameLocationAsPrev && previousFrame && refs.length < 3) {
    const prevHasChar = previousFrame.assetIds.some((id) => assetMap.get(id)?.category === "character");
    const curHasChar = selectedAssets.some((a) => a.category === "character");
    const ghostingRisk = prevHasChar && !curHasChar;
    const shotJumpRisk = isExtremeShotScaleJump(previousFrame.shotSize, frame.shotSize);

    if (!ghostingRisk && !shotJumpRisk) {
      const prevUrl = getSelectedFrameImage(previousFrame);
      if (prevUrl) {
        refs.push({
          kind: "previous-frame",
          label: `Frame ${previousFrame.index}`,
          roleDesc: `the previous shot's lighting, color palette, and set continuity`,
          dataUrl: prevUrl,
        });
      }
    }
  }

  return refs;
}

/**
 * Builds the exact pure-English FLUX.2 Klein 4B prompt using official 0-based `image 0`, `image 1`, `image 2` indices,
 * strictly obeying visualStyle with zero Indonesian leakage and zero hardcoded "Photorealistic".
 */
export function composeStoryboardFramePrompt(
  frame: StoryFrame,
  sb: Pick<StoryboardData, "visualStyle" | "assets" | "genre">,
  previousFrame?: StoryFrame | null,
  options?: { approvedOnly?: boolean; refStyle?: "flux2" | "natural"; stableAnchorMode?: boolean },
): { prompt: string; refs: ResolvedFrameReference[] } {
  const style = (sb.visualStyle || DEFAULT_VISUAL_STYLE).trim();
  const medium = detectVisualMedium(style);
  const refStyle = options?.refStyle ?? "flux2";
  const refs = selectFrameReferences(frame, sb.assets, previousFrame, {
    approvedOnly: options?.approvedOnly,
    stableAnchorMode: options?.stableAnchorMode,
  });
  const shotLabel = SHOT_SIZE_META[frame.shotSize]?.en || "medium shot";
  const angleLabel = CAMERA_ANGLE_META[frame.cameraAngle]?.en || "eye-level angle";
  const sceneCore = cleanPromptSnippet(frame.visualPrompt || frame.sceneSummary || frame.title);
  const scriptNote = refStyle === "natural" ? cleanPromptSnippet(frame.scriptExcerpt || "") : "";

  const visibleChars = frame.assetIds
    .map((id) => sb.assets.find((a) => a.id === id))
    .filter((a): a is StoryAsset => Boolean(a && a.category === "character"));
  const lockedDirectives = visibleChars
    .filter((c) => c.isAnchor || Boolean(c.anchorProfile))
    .map((c) => adaptCharacterDescForMedium(buildLockedIdentityDirective(c), style));

  const parts: string[] = [`${style}.`, `${shotLabel}, ${angleLabel}.`];
  if (medium === "clay-stopmotion") {
    parts.push(
      "STRICT CLAYMATION MEDIUM LOCK: 100% handcrafted matte plasticine clay stop-motion puppet figurines in a tactile miniature set (sculpted clay faces, sculpted clay hands, miniature fabric outfits — STRICTLY NO real live-action humans, NO realistic human skin, NO live-action actors).",
    );
  }
  if (sb.genre === "history") {
    parts.push("Historical era accuracy strictly enforced: period-authentic wardrobe, architecture, lighting, and props; no modern objects, phones, LED lights, or anachronisms.");
  }
  if (scriptNote && !sceneCore.toLowerCase().includes(scriptNote.toLowerCase().slice(0, 24))) {
    parts.push(`Script context: ${scriptNote.endsWith(".") ? scriptNote : `${scriptNote}.`}`);
  }
  if (sceneCore) {
    parts.push(sceneCore.endsWith(".") ? sceneCore : `${sceneCore}.`);
  }
  if (frame.emotion && visibleChars.length > 0) {
    parts.push(`Character acting and expression: ${getEmotionEnglishCue(frame.emotion)}.`);
  }
  if (lockedDirectives.length > 0) {
    parts.push(lockedDirectives.join(" "));
  }

  if (refs.length > 0) {
    const refClauses = refs.map((r, idx) =>
      refStyle === "natural"
        ? `Reference image ${idx + 1} shows ${r.roleDesc}`
        : `image ${idx} shows ${r.roleDesc}`,
    );
    const hasPrevRef = refs.some((r) => r.kind === "previous-frame");
    const proportionClause =
      medium === "clay-stopmotion"
        ? "exact sculpted matte clay puppet face, clay hair, miniature figurine proportions, and miniature fabric clothing"
        : "exact face, hair, age, natural body proportions, and clothing";
    parts.push(
      `Reference alignment: ${refClauses.join("; ")}. Keep the ${proportionClause} of any referenced character while composing a fresh camera angle and expressive living pose matching this shot.${
        hasPrevRef
          ? " Use the previous shot reference ONLY for lighting, color palette, and environment continuity, never copy its layout or pose, and never alter the anchored character's face."
          : ""
      }`,
    );
  } else if (frame.assetIds.length > 0) {
    const fallbackDescs = frame.assetIds
      .map((id) => sb.assets.find((a) => a.id === id))
      .filter((a): a is StoryAsset => Boolean(a))
      .map((a) =>
        `${a.name}: ${
          a.category === "character"
            ? adaptCharacterDescForMedium(cleanPromptSnippet(a.visualDesc), style)
            : cleanPromptSnippet(a.visualDesc)
        }`,
      );
    if (fallbackDescs.length > 0) {
      parts.push(`Subjects & setting: ${fallbackDescs.join("; ")}.`);
    }
  }

  parts.push(
    medium === "clay-stopmotion"
      ? "Single cohesive handcrafted claymation stop-motion frame, consistent matte clay puppet aesthetic, no real humans, no live-action skin, no text, no speech bubbles, no subtitles, no split panels, no watermark."
      : "Single cohesive storyboard frame, consistent art style, no text, no speech bubbles, no subtitles, no split panels, no watermark.",
  );

  return {
    prompt: parts.join(" ").replace(/\s+/g, " ").trim(),
    refs,
  };
}

// ============================================================================
// QUICK VISUAL EDIT
// ============================================================================

export function buildQuickEditPrompt(params: {
  mode: "asset" | "frame";
  label: string;
  currentVisualDesc: string;
  instruction: string;
  visualStyle: string;
  refStyle?: "flux2" | "natural";
}): { system: string; prompt: string } {
  const isNatural = params.refStyle === "natural";
  const isClay = detectVisualMedium(params.visualStyle) === "clay-stopmotion";
  const targetRef = isNatural ? "attached reference image" : "`image 0` (gambar saat ini)";
  const exampleRef = isNatural
    ? "Edit the attached reference image: keep the same character, pose, and art style, but change..."
    : "Edit image 0: keep the same character, pose, and art style, but change...";
  return {
    system:
      `Kamu adalah Prompt Editor untuk image editing. Ubah instruksi revisi bahasa Indonesia menjadi 1 prompt edit bahasa Inggris yang singkat, tepat sasaran, dan merujuk langsung pada ${targetRef}. Balas HANYA JSON object valid.`,
    prompt: [
      `Mode: ${params.mode === "asset" ? "Edit gambar referensi aset" : "Edit gambar frame storyboard"} (${params.label}).`,
      `Gaya visual wajib dipertahankan: ${params.visualStyle}`,
      isClay
        ? "WAJIB KUNCI MEDIUM CLAYMATION: Pertahankan 100% wujud boneka tanah liat matte (sculpted plasticine clay stop-motion puppet figurine) — DILARANG mengubah karakter menjadi manusia realistis/live-action!"
        : "",
      `Deskripsi visual saat ini: ${params.currentVisualDesc}`,
      `Instruksi revisi pengguna: "${params.instruction.trim()}"`,
      "Aturan TOS Google Flow/Gemini: Gambarkan tokoh fiktif dewasa original saja (tanpa selebriti/figur publik/IP berhak cipta/anak di bawah umur/darah/luka/senjata berbahaya).",
      `Balas JSON object: {"editPrompt":"Pure English edit prompt (${exampleRef})","updatedVisualDesc":"Updated pure English visual description incorporating the change"}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function parseQuickEditResponse(
  raw: string,
  fallbackStyle: string,
  fallbackInstruction: string,
  refStyle: "flux2" | "natural" = "flux2",
): { editPrompt: string; updatedVisualDesc: string } {
  const fallbackPrefix =
    refStyle === "natural" ? "Edit the attached reference image:" : "Edit image 0:";
  const fallbackPrompt = `${fallbackStyle}. ${fallbackPrefix} ${cleanPromptSnippet(fallbackInstruction)}. Keep consistent art style and subject identity, single clean frame, no text, no watermark.`;
  const slice = extractJsonSlice(raw, "{");
  if (!slice) {
    return {
      editPrompt: fallbackPrompt,
      updatedVisualDesc: "",
    };
  }
  try {
    const obj = JSON.parse(slice) as Record<string, unknown>;
    const editPrompt = cleanPromptSnippet(String(obj.editPrompt || ""));
    const updatedVisualDesc = cleanPromptSnippet(String(obj.updatedVisualDesc || ""));
    return {
      editPrompt: editPrompt || fallbackPrompt,
      updatedVisualDesc,
    };
  } catch {
    return {
      editPrompt: fallbackPrompt,
      updatedVisualDesc: "",
    };
  }
}

export function buildSyncAssetVisualPrompt(asset: Pick<StoryAsset, "name" | "category" | "roleInScript">): {
  system: string;
  prompt: string;
} {
  return {
    system:
      "You translate Indonesian character/location/prop notes into a concise 25-45 word pure English visual description for Google Flow / Gemini image generation. Characters MUST be original fictional adults (20s-50s) with zero celebrity names, copyrighted franchises, underage high-school cues, blood, or weapons. Reply ONLY with the plain English description, no quotes, no markdown.",
    prompt: `Category: ${asset.category}\nName: ${asset.name}\nIndonesian description: ${asset.roleInScript || asset.name}\nWrite a clear, concrete, policy-safe physical/visual description in pure English without mentioning art style, camera angles, celebrities, copyrighted titles, minors, blood, or weapons.`,
  };
}

export function buildSyncFrameVisualPrompt(params: {
  sceneSummary: string;
  shotSize: ShotSize;
  cameraAngle: CameraAngle;
  selectedAssets: StoryAsset[];
}): { system: string; prompt: string } {
  const cast = params.selectedAssets
    .map((a) => `- ${a.name} (${a.category}): ${a.visualDesc}`)
    .join("\n");
  return {
    system:
      "You write a concise 45-75 word pure English storyboard frame visual description from Indonesian scene notes. Reply ONLY with the plain English scene description, no quotes, no @ symbols, no art style keywords.",
    prompt: [
      `Shot: ${SHOT_SIZE_META[params.shotSize].en}, ${CAMERA_ANGLE_META[params.cameraAngle].en}`,
      `Indonesian scene action: ${params.sceneSummary}`,
      cast ? `Visible assets:\n${cast}` : "",
      "Write ONLY one clean English paragraph describing the exact pose, expression, action, environment, and lighting for this single frame.",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

// ============================================================================
// OPTIONAL STORYBOARD EXPORT (Markdown + ZIP)
// ============================================================================

export function buildStoryboardMarkdown(project: NmcProject): string {
  const sb = ensureStoryboard(project);
  const segments = getStoryboardSegments(sb);
  const lines: string[] = [
    `# Storyboard: ${project.name}`,
    "",
    `- Rasio: ${sb.aspectRatio}`,
    `- Gaya Visual: ${sb.visualStyle}`,
    `- Total Segmen: ${segments.length}`,
    `- Total Aset ACC: ${sb.assets.filter((a) => a.approved).length}/${sb.assets.length}`,
    `- Total Panel: ${sb.frames.length}`,
    "",
    "## 1. Ide Cerita",
    sb.idea || "(Belum diisi)",
    ...(sb.storySpine?.trim() ? ["", "### Benang Merah Cerita", sb.storySpine.trim()] : []),
    "",
    "## 2. Naskah Per-Segmen",
    sb.scriptText || formatSegmentsToScript(segments) || "(Belum diisi)",
    "",
    "## 3. Aset & Karakter (ACC)",
  ];

  for (const a of sb.assets) {
    lines.push(
      `- **${a.name}** (${ASSET_CATEGORY_LABEL[a.category]}${a.approved ? " · ACC" : ""}) — ${a.roleInScript}`,
      `  - Visual (EN): ${a.visualDesc}`,
    );
  }

  lines.push("", "## 4. Storyboard Per-Segmen");
  const writtenIds = new Set<string>();
  const appendFrame = (f: StoryFrame, panelNum: number) => {
    writtenIds.add(f.id);
    const cast = f.assetIds
      .map((id) => sb.assets.find((a) => a.id === id)?.name)
      .filter(Boolean)
      .join(", ");
    lines.push(
      "",
      `#### Panel ${panelNum} — Frame ${String(f.index).padStart(2, "0")}: ${f.title}`,
      `- Kamera: ${SHOT_SIZE_META[f.shotSize].label} · ${CAMERA_ANGLE_META[f.cameraAngle].label}`,
      `- Aset Tampil: ${cast || "-"}`,
      f.scriptExcerpt ? `- Bagian Naskah: ${f.scriptExcerpt}` : "",
      `- Aksi: ${f.sceneSummary}`,
      f.dialogue ? `- Dialog: "${f.dialogue}"` : "",
      `- Prompt Visual (EN): ${f.visualPrompt}`,
    );
  };

  segments.forEach((seg, segIdx) => {
    const segFrames = getSegmentFrames(sb, seg.id, segIdx);
    lines.push(
      "",
      `### Segmen ${String(seg.index).padStart(2, "0")}: ${seg.title}${seg.locationHint ? ` (${seg.locationHint})` : ""} — ${segFrames.length}/${seg.targetPanels} Panel`,
    );
    if (segFrames.length === 0) {
      lines.push("- *(Belum ada panel di segmen ini)*");
    } else {
      segFrames.forEach((f, pIdx) => appendFrame(f, f.panelNumber ?? pIdx + 1));
    }
  });

  for (const f of sb.frames) {
    if (!writtenIds.has(f.id)) {
      appendFrame(f, f.panelNumber ?? f.index);
    }
  }

  return lines.filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n") + "\n";
}

function decodeBase64DataUrl(dataUrl: string): { ext: string; bytes: Uint8Array } | null {
  const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { ext, bytes };
}

export function buildStoryboardZip(project: NmcProject): Uint8Array {
  const sb = ensureStoryboard(project);
  const segments = getStoryboardSegments(sb);
  const entries: ZipEntryInput[] = [
    { name: "storyboard.md", data: buildStoryboardMarkdown(project) },
    { name: "project.json", data: JSON.stringify(project, null, 2) },
  ];

  sb.assets.forEach((a, idx) => {
    const img = getSelectedAssetImage(a);
    if (!img) return;
    const dec = decodeBase64DataUrl(img);
    if (!dec) return;
    const slug = a.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || `aset_${idx + 1}`;
    entries.push({ name: `assets/${String(idx + 1).padStart(2, "0")}_${slug}.${dec.ext}`, data: dec.bytes });
  });

  const addedIds = new Set<string>();
  segments.forEach((seg, segIdx) => {
    const segFrames = getSegmentFrames(sb, seg.id, segIdx);
    segFrames.forEach((f, pIdx) => {
      addedIds.add(f.id);
      const img = getSelectedFrameImage(f);
      if (!img) return;
      const dec = decodeBase64DataUrl(img);
      if (!dec) return;
      const pNum = f.panelNumber ?? pIdx + 1;
      entries.push({
        name: `frames/segmen_${String(seg.index).padStart(2, "0")}_panel_${String(pNum).padStart(2, "0")}.${dec.ext}`,
        data: dec.bytes,
      });
    });
  });

  sb.frames.forEach((f) => {
    if (addedIds.has(f.id)) return;
    const img = getSelectedFrameImage(f);
    if (!img) return;
    const dec = decodeBase64DataUrl(img);
    if (!dec) return;
    entries.push({
      name: `frames/frame_${String(f.index).padStart(2, "0")}.${dec.ext}`,
      data: dec.bytes,
    });
  });

  return buildZip(entries);
}
