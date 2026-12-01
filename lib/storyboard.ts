// Core 3-step Storyboard engine: Idea -> Script -> Script-Grounded Assets (ACC) -> Per-Frame Storyboard (Continue).
import type {
  AspectRatio,
  AssetCategory,
  AssetNodeData,
  CameraAngle,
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
import { DEFAULT_VISUAL_STYLE, uid } from "./presets.ts";
import { buildZip, type ZipEntryInput } from "./zip.ts";
import {
  getEmotionEnglishCue,
  getGenreRulebook,
  VALID_STORY_EMOTIONS,
} from "./genreRules.ts";
import {
  buildLockedIdentityDirective,
  buildScriptCharacterGuide,
} from "./characterAnchor.ts";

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
  aspectRatio?: AspectRatio;
  visualStyle?: string;
} = {}): StoryboardData {
  return {
    step: "script",
    genre: options.genre ?? "umum",
    idea: options.idea ?? "",
    aspectRatio: options.aspectRatio ?? "16:9",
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

export function clampTargetPanels(n: number | undefined): number {
  const v = Math.round(Number(n) || 2);
  return Math.max(1, Math.min(7, v));
}

const SEGMENT_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:\*\*)?(?:SEGMEN|SEGMENT|ADEGAN|SCENE|BABAK)\s*(\d+)\s*(?:[—\-–:]\s*(.*))?(?:\*\*)?$/i;

const STORY_SPINE_LINE_RE =
  /^(?:#{1,3}\s*)?(?:\*\*)?(?:BENANG\s*MERAH|PREMIS(?:\s*UTUH)?|LOGLINE|RINGKASAN\s*CERITA|STORY\s*SPINE)(?:\*\*)?\s*:\s*(.*)$/i;

/**
 * Extracts an optional `BENANG MERAH: ...` header block placed before `SEGMEN 1`
 * so the unified story spine is stored cleanly without polluting Segment 1.
 */
export function extractStorySpineFromScript(rawScript: string): {
  storySpine: string;
  cleanScript: string;
} {
  const raw = rawScript.replace(/\r\n?/g, "\n").trim();
  if (!raw) return { storySpine: "", cleanScript: "" };

  const lines = raw.split("\n");
  const firstHeadingIdx = lines.findIndex((ln) => SEGMENT_HEADING_RE.test(ln.trim()));
  const searchEnd = firstHeadingIdx === -1 ? Math.min(lines.length, 8) : firstHeadingIdx;

  const spineLines: string[] = [];
  let capturing = false;
  let capturedEndIdx = -1;

  for (let i = 0; i < searchEnd; i++) {
    const trimmed = lines[i].trim();
    const m = trimmed.match(STORY_SPINE_LINE_RE);
    if (m) {
      capturing = true;
      const tail = (m[1] || "").replace(/^\*+|\*+$/g, "").trim();
      if (tail) spineLines.push(tail);
      capturedEndIdx = i;
      continue;
    }
    if (capturing) {
      if (!trimmed) {
        capturedEndIdx = i;
        break;
      }
      spineLines.push(trimmed.replace(/^\*+|\*+$/g, "").trim());
      capturedEndIdx = i;
    }
  }

  const storySpine = spineLines.join(" ").replace(/\s+/g, " ").trim();
  if (!storySpine) {
    return { storySpine: "", cleanScript: raw };
  }

  const remaining =
    firstHeadingIdx !== -1
      ? lines.slice(firstHeadingIdx).join("\n").trim()
      : lines.slice(capturedEndIdx + 1).join("\n").trim();

  return { storySpine, cleanScript: remaining || raw };
}

export interface StoryCoherenceAudit {
  ok: boolean;
  warnings: string[];
}

const HOLLOW_ENDING_RE =
  /\b(bersambung|to be continued|entah apa yang terjadi(?:\s+selanjutnya)?|semuanya menjadi gelap|lampu\s+(?:pun\s+)?padam\s*(?:lalu|dan\s+semuanya)?|bus\s+terus\s+melaju\s+(?:menembus|ke\s+dalam)|terdiam\s+menatap\s+(?:kegelapan|bayangan|kekosongan))\b/i;

function inspectLastSegmentEnding(segs: StorySegment[]): { incomplete: boolean; reason: string } {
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
  if (HOLLOW_ENDING_RE.test(body)) {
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
): { incomplete: boolean; reason: string } {
  if (segments.length < 4) {
    return {
      incomplete: true,
      reason: `Naskah baru memiliki ${segments.length} segmen (butuh 4–5 segmen agar punya klimaks puncak dan ending tuntas).`,
    };
  }
  return inspectLastSegmentEnding(segments);
}

/**
 * Deterministic check to catch fragmented, aimless, truncated, or off-genre scripts before generating assets/panels.
 */
export function auditStoryCoherence(
  sb: Pick<StoryboardData, "scriptText" | "segments" | "storySpine" | "frames"> &
    Partial<Pick<StoryboardData, "genre" | "assets">>,
): StoryCoherenceAudit {
  const warnings: string[] = [];
  const text = (sb.scriptText || "").trim();
  if (!text) return { ok: true, warnings: [] };

  const rule = getGenreRulebook(sb.genre);
  const segs = sb.segments && sb.segments.length > 0 ? sb.segments : parseScriptIntoSegments(text, [], 2);
  const { storySpine: inlineSpine } = extractStorySpineFromScript(text);
  const hasSpine = Boolean((sb.storySpine || inlineSpine).trim());

  if (!hasSpine) {
    warnings.push(
      "Benang Merah cerita belum terkunci. Isi ringkasan 1 kalimat atau klik Ledakkan Plot Twist & Gelora (AI).",
    );
  }
  if (segs.length < 4) {
    warnings.push(
      `Baru ada ${segs.length} segmen. Minimal 4 sampai 5 segmen (${rule.actTitles.join(" -> ")}) agar punya klimaks puncak & absolut plot twist ${rule.label} yang utuh.`,
    );
  }

  // Catch truncated final sentences or hollow/hanging cliffhanger endings
  if (segs.length > 0) {
    const endingAudit = inspectLastSegmentEnding(segs);
    if (endingAudit.incomplete) {
      warnings.push(`${endingAudit.reason} Klik "Ledakkan Plot Twist & Gelora (AI)" agar cerita tuntas.`);
    }
  }

  // Detect camera-shot-list scripts ("1. Wide shot... 2. Close-up...") which lack narrative substance
  const shotListHits = text.match(/\b(wide\s+shot|close[\s-]?up|medium\s+shot|kamera\s+fokus|kamera\s+memperlihatkan)\b/gi) ?? [];
  if (shotListHits.length >= 3) {
    warnings.push(
      "Naskah terlalu banyak berisi instruksi kamera teknis ('Wide shot / Close-up') alih-alih aksi dan alur cerita.",
    );
  }

  // Genre-aware voice/dialogue audit: narrator-heavy genres (science/history) do not require dense dialogue quotes
  const quoteMatches = text.match(/["“][^"”\n]{4,}["”]/g) ?? [];
  const narratorHits = text.match(/\b(narator|voice\s*over|\bvo\b)\s*:/gi) ?? [];
  if (rule.requireDialogueQuotes && quoteMatches.length < Math.max(2, Math.floor(segs.length * 0.75))) {
    warnings.push(
      `Untuk tema ${rule.label}, dialog tokoh masih terlalu sedikit. Tambahkan dialog tektokan atau ucapan bermakna di tiap segmen.`,
    );
  } else if (!rule.requireDialogueQuotes && quoteMatches.length === 0 && narratorHits.length === 0) {
    warnings.push(
      `Belum terlihat garis Narator/VO atau dialog yang jelas untuk tema ${rule.label}.`,
    );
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

  // Verify locked Anchor characters appear in the script
  const lockedAnchors = (sb.assets ?? []).filter((a) => a.category === "character" && a.isAnchor);
  for (const anc of lockedAnchors) {
    const firstWord = anc.name.trim().split(/\s+/)[0] || "";
    if (firstWord.length >= 2 && !new RegExp(`\\b${firstWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) {
      warnings.push(
        `Karakter Anchor terkunci "${anc.name}" belum disebut di naskah. Pastikan namanya muncul agar tetap dipakai dari awal sampai akhir.`,
      );
    }
  }

  return { ok: warnings.length === 0, warnings };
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
// STEP 1: WRITERS' ROOM (Fresh Idea Spark -> Twist Blueprint -> 5-Act Spectacular Script)
// ============================================================================

const ANTI_CLICHE_SPECTACLE_RULES = [
  "ANTI-KLISE WAJIB: DILARANG memakai twist basi pasaran AI ('ternyata semua cuma mimpi', 'terbangun di rumah sakit', 'ternyata tokoh utamanya sudah mati / nama di nisan', 'lampu padam lalu gelap', atau 'bersambung') KECUALI diminta eksplisit oleh pengguna.",
  "NAMA SEGAR: Jika tidak ada Karakter Anchor atau nama pilihan pengguna, hindari nama klise AI (Aris, Bima, Raka, Nadia, Sari) — gunakan nama Indonesia yang segar & berkarakter (mis. Damar, Kirana, Genta, Laras, Mahesa, Sekar, Tala, Cakra, Wening, Jaka, Runa, Naufal).",
  "CHEKHOV'S GUN (WAJIB): Tanam 1-2 detail konkret yang tampak polos di SEGMEN 1-2 (benda, angka, kebiasaan, pantulan, atau kalimat sepele) yang di SEGMEN 5 meledak maknanya menjadi ABSOLUT PLOT TWIST 180 derajat!",
  "SPEKTAKEL & GELORA: Setiap segmen wajib terasa seperti film pendek kelas festival/viral — visual memukau penuh gerak kinetik, kontras cahaya/skala dramatis, taruhan tinggi yang bikin deg-degan, dan dialog tajam penuh subteks.",
];

/**
 * Generates a fresh, high-concept, mind-blowing short-film title + premise with a built-in twist seed.
 */
export function buildFreshIdeaSparkPrompt(params: {
  genre?: StoryGenre;
  seedTopic?: string;
  lockedCharacters?: StoryAsset[];
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const seed = (params.seedTopic ?? "").trim();
  return {
    system: `${rule.scriptSystemRole} Kamu adalah Showrunner film pendek pemenang festival yang ahli meracik premis SUPER FRESH, belum pernah terpikirkan, visualnya spektakuler, emosinya menggelora, dan menyimpan ABSOLUT PLOT TWIST tak tertebak.`,
    prompt: [
      `Ciptakan 1 konsep film pendek (35-45 detik) yang SEGAR, SPEKTAKULER, dan BER-PLOT TWIST ABSOLUT untuk tema: ${rule.label}.`,
      seed ? `Gunakan/kembangkan secara liar dari kata kunci pengguna ini: "${seed}"` : "",
      castBlock ? `Wajib libatkan Karakter Tetap (Anchor) berikut:\n${castBlock}` : "",
      "",
      "Syarat WAJIB:",
      ...ANTI_CLICHE_SPECTACLE_RULES.map((r, i) => `${i + 1}. ${r}`),
      `5. Pastikan premisnya langsung punya pancingan visual memukau di detik ke-1, konflik makin menggelora, dan menyimpan rahasia pembalik 180 derajat yang cerdas.`,
      "",
      "Balas HANYA dalam format persis 2 bagian ini tanpa pengantar:",
      "JUDUL: [Judul keren, kuat, 2-4 kata]",
      "IDE: [2-3 kalimat padat bahasa Indonesia berisi tokoh unik, situasi spektakuler, taruhan mendesak, dan inti plot twist dahsyat yang membalik semuanya di akhir]",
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
 * Pass 1 (Writers' Room Architect): Rejects obvious clichés and engineers a fresh,
 * high-concept spectacle blueprint with planted Chekhov's Guns and an Absolute Plot Twist
 * BEFORE writing Segment 1.
 */
export function buildStoryBlueprintPrompt(params: {
  projectName: string;
  idea: string;
  genre?: StoryGenre;
  lockedCharacters?: StoryAsset[];
  existingScript?: string;
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  return {
    system: `${rule.scriptSystemRole} Kamu berperan sebagai SHOWRUNNER & PLOT TWIST ARCHITECT (gaya Black Mirror, Love Death + Robots, Christopher Nolan, Joko Anwar). Tugasmu BUKAN menulis naskah dulu, melainkan merancang CETAK BIRU cerita yang paling segar, spektakuler, menggelora, dan ber-ABSOLUT PLOT TWIST sebelum penulis skenario bekerja.`,
    prompt: [
      `Rancang Cetak Biru Spektakel & Absolut Plot Twist untuk film pendek "${params.projectName}" (Tema: ${rule.label}).`,
      `Ide / premis pengguna:\n${params.idea.trim()}`,
      params.existingScript?.trim()
        ? `\nDraf lama yang masih terasa datar/aneh (ROMBAK TOTAL agar jauh lebih spektakuler, segar, dan mengejutkan!):\n${params.existingScript.trim().slice(0, 1400)}`
        : "",
      castBlock ? `\nKARAKTER TETAP (ANCHOR) YANG WAJIB DIPAKAI:\n${castBlock}` : "",
      "",
      "Prinsip Wajib Showrunner:",
      ...ANTI_CLICHE_SPECTACLE_RULES.map((r, i) => `${i + 1}. ${r}`),
      `5. Sesuaikan penuh dengan struktur tema ${rule.label}: ${rule.actTitles.join(" -> ")}.`,
      "",
      "Balas RINGKAS & TAJAM (maksimal 180 kata) dengan persis 5 label ini:",
      "KLISE YANG DIBUANG: [Sebutkan 2 arah cerita/twist paling basi yang langsung kita buang ke tong sampah]",
      "KONSEP SEGAR & SPEKTAKULER: [Sudut pandang orisinal yang memukau mata & bikin penonton langsung terpaku]",
      "BENIH PETUNJUK (SEGMEN 1-2): [1-2 detail visual/dialog konkret yang tampak polos di awal namun jadi bom waktu twist]",
      "GELORA & KLIMAKS MEMUKAU (SEGMEN 3-4): [Eskalasi taruhan tinggi + momen klimaks paling menggetarkan & sinematik]",
      "ABSOLUT PLOT TWIST (SEGMEN 5): [Pembalikan 180 derajat yang mengubah total arti Benih Petunjuk di Segmen 1 dalam 1 adegan visual akhir & 1 kalimat penutup maut]",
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
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const blueprint = (params.storyBlueprint ?? "").trim();
  return {
    system: `${rule.scriptSystemRole} Fokus menulis naskah film pendek 35-45 detik yang SPEKTAKULER, SEGAR, MENGGELORA, punya KLIMAKS PUNCAK memukau, dan ditutup ABSOLUT PLOT TWIST yang 100% tuntas dan bikin penonton merinding/ternganga. DILARANG menulis daftar instruksi kamera teknis ('Wide shot', 'Close-up', 'Kamera fokus') di dalam naskah, dan wajib mematuhi seluruh aturan tema ${rule.label}.`,
    prompt: [
      `Tulis naskah film pendek lengkap berbahasa Indonesia untuk proyek berjudul "${params.projectName}".`,
      `Tema / Genre Video: ${rule.label} (${rule.voiceBalanceLabel})`,
      `Ide cerita pengguna:\n${params.idea.trim()}`,
      `Gaya visual rencana: ${params.visualStyle}`,
      `Rasio frame: ${params.aspectRatio}`,
      castBlock
        ? `\nKARAKTER TETAP (ANCHOR) YANG WAJIB DIPAKAI DI NASKAH INI (JANGAN GANTI NAMA, SIFAT, ATAU KOSTUMNYA):\n${castBlock}`
        : "",
      blueprint
        ? `\nCETAK BIRU SPEKTAKEL & ABSOLUT PLOT TWIST (WAJIB DIEKSEKUSI PERSIS — TANAM BENIH PETUNJUK DI SEGMEN 1-2 & LEDAKKAN TWIST DI SEGMEN 5):\n${blueprint}`
        : "",
      "",
      `Aturan WAJIB Film Pendek Spektakuler Tema ${rule.label} (5 Babak Utuh + Klimaks Memukau + Absolut Plot Twist):`,
      `1. Baris PALING ATAS (sebelum SEGMEN 1) WAJIB mengunci cetak biru alur, klimaks, dan plot twist dalam 1 kalimat dengan format persis:`,
      `   BENANG MERAH: [Tokoh & Benih Petunjuk] -> [Konflik Menggelora] -> [Klimaks Puncak Spektakuler] -> [Absolut Plot Twist Tuntas yang Membalik Segmen 1].`,
      `2. Bagi naskah menjadi TEPAT 5 SEGMEN berurutan yang saling menyambung sebab-akibat (total film pendek ~40 detik, ~7-9 detik/segmen) dengan format header persis:`,
      `   SEGMEN 1 — Judul Singkat | EXT./INT. LOKASI SPESIFIK - WAKTU/ERA`,
      `   Alur 5 babak wajib: ${rule.actTitles.join(" -> ")}`,
      ...rule.scriptRules.map((r) => `   - ${r}`),
      `3. Kaidah Pacing Film Pendek Spektakuler (WAJIB):`,
      `   - Tulis isi setiap segmen dalam 3 sampai 4 kalimat PADAT penuh aksi fisik kinetik, visual memukau, gejolak emosi, dan dialog tajam penuh subteks (JANGAN deskripsi pasif bertele-tele).`,
      `   - SEGMEN 1 langsung meledak dari detik pertama (in media res) sambil menanam 1 detail kecil konkret (Chekhov's Gun) secara natural.`,
      `   - SEGMEN 2 sampai 4 wajib berupa eskalasi SEBAB-AKIBAT yang makin cepat dan menggelora hingga mencapai Klimaks Puncak paling memukau di SEGMEN 4.`,
      `   - SEGMEN 5 WAJIB meledakkan ABSOLUT PLOT TWIST 180 derajat yang membalik makna detail SEGMEN 1 secara logis & tuntas dalam 1 citra visual pamungkas + 1 kalimat penutup berbekas! DILARANG menggantung atau terpotong!`,
      `   - DILARANG menulis istilah kamera teknis ('Wide shot', 'Close-up', 'Kamera fokus')!`,
      `4. Pisahkan jelas antara suara Narator (` + "`Narator: \"...\"`" + `) dan dialog lisan tokoh (` + "`NamaTokoh: \"...\"`" + `) agar lip-sync dan narasi otomatis akurat.`,
      `5. Standar Orisinalitas & Anti-Klise:`,
      ...ANTI_CLICHE_SPECTACLE_RULES.map((r) => `   - ${r}`),
      `6. Larangan keras untuk tema ${rule.label}:`,
      ...rule.forbiddenRules.map((f) => `   - ${f}`),
      `7. Saat tokoh, lokasi, atau benda penting pertama kali muncul, selipkan ciri visual konkretnya secara singkat dan alami di dalam aksi (umur, pakaian & warna, bentuk benda, waktu/era yang konsisten).`,
      `8. Balas langsung mulai dari baris BENANG MERAH: dilanjutkan SEGMEN 1 sampai SEGMEN 5 lengkap sampai kalimat penutup terakhir tanpa terpotong, tanpa kata pengantar atau penutup.`,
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
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  const blueprint = (params.storyBlueprint ?? "").trim();
  return {
    system: `${rule.scriptSystemRole} Kamu bertugas sebagai Story Doctor & Plot-Twist Specialist yang merombak naskah sesuai instruksi pengguna agar SPEKTAKULER, SEGAR, MENGGELORA, punya Benih Petunjuk di Segmen 1-2, KLIMAKS PUNCAK memukau di Segmen 4, dan ABSOLUT PLOT TWIST tuntas di Segmen 5 sesuai tema ${rule.label} (${rule.actTitles.join(" -> ")}).`,
    prompt: [
      `Judul proyek: ${params.projectName}`,
      `Tema / Genre: ${rule.label} (${rule.voiceBalanceLabel})`,
      params.idea.trim() ? `Ide awal: ${params.idea.trim()}` : "",
      params.storySpine?.trim() ? `Benang merah saat ini: ${params.storySpine.trim()}` : "",
      castBlock ? `Karakter Tetap (Anchor) yang WAJIB dipertahankan:\n${castBlock}` : "",
      blueprint
        ? `CETAK BIRU SPEKTAKEL & ABSOLUT PLOT TWIST BARU (WAJIB DIEKSEKUSI PERSIS):\n${blueprint}`
        : "",
      `Instruksi revisi dari pengguna:\n${params.instruction.trim()}`,
      `Naskah saat ini:\n${params.currentScript.trim()}`,
      "",
      `Aturan revisi wajib tema ${rule.label}:`,
      `1. Awali baris pertama dengan \`BENANG MERAH: [Tokoh & Benih Petunjuk] -> [Konflik Menggelora] -> [Klimaks Puncak Spektakuler] -> [Absolut Plot Twist Tuntas]\` sesuai alur ${rule.actTitles.join(" -> ")}.`,
      "2. Gunakan struktur TEPAT 5 SEGMEN (`SEGMEN 1` sampai `SEGMEN 5`) dengan header persis `SEGMEN N — Judul | EXT./INT. LOKASI - WAKTU/ERA` (3–4 kalimat padat penuh aksi kinetik, spektakel visual, & dialog tajam per segmen).",
      "3. Tanam 1-2 Benih Petunjuk polos di SEGMEN 1-2, hadirkan KLIMAKS PUNCAK paling memukau di SEGMEN 4, lalu ledakkan ABSOLUT PLOT TWIST 180 derajat yang tuntas di SEGMEN 5.",
      "4. Hapus istilah teknis kamera ('Wide shot', 'Close-up', 'Kamera fokus') dan pisahkan jelas `Narator: \"...\"` vs `NamaTokoh: \"...\"`.",
      ...ANTI_CLICHE_SPECTACLE_RULES.slice(0, 2).map((r, i) => `${i + 5}. ${r}`),
      ...rule.forbiddenRules.map((f, i) => `${i + 7}. ${f}`),
      "Balas langsung mulai dari `BENANG MERAH:` lalu `SEGMEN 1` sampai `SEGMEN 5` lengkap sampai kalimat terakhir tanpa kata pengantar.",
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
}): { system: string; prompt: string } {
  const rule = getGenreRulebook(params.genre);
  const castBlock = buildScriptCharacterGuide(params.lockedCharacters ?? []);
  return {
    system: `${rule.scriptSystemRole} Kamu adalah Story Doctor darurat yang melengkapi naskah film pendek yang terpotong, kurang segmen, atau menggantung agar menjadi 5 babak spektakuler yang punya KLIMAKS PUNCAK memukau dan ABSOLUT PLOT TWIST 100% TUNTAS.`,
    prompt: [
      `Naskah film pendek "${params.projectName}" (Tema: ${rule.label}) berikut ini TERPOTONG, BELUM SELESAI, atau ENDING-NYA MENGGANTUNG.`,
      params.idea.trim() ? `Ide awal pengguna:\n${params.idea.trim()}` : "",
      params.storySpine?.trim() ? `Benang merah sebelumnya: ${params.storySpine.trim()}` : "",
      castBlock ? `Karakter Tetap (Anchor) yang WAJIB dipertahankan:\n${castBlock}` : "",
      `Draf naskah yang belum tuntas:\n${params.incompleteScript.trim()}`,
      "",
      `Tugasmu SEKARANG:`,
      `1. Pertahankan tokoh, lokasi, waktu, dan premis terbaik dari draf di atas.`,
      `2. Tulis ulang & LENGKAPI menjadi naskah film pendek utuh TEPAT 5 SEGMEN (${rule.actTitles.join(" -> ")}):`,
      ...rule.scriptRules.map((r) => `   - ${r}`),
      `3. Pastikan SEGMEN 4 adalah KLIMAKS PUNCAK paling spektakuler dan SEGMEN 5 adalah ABSOLUT PLOT TWIST TUNTAS yang membalik detail awal dengan kalimat final sempurna (tanpa '...', tanpa 'bersambung', tanpa ending klise/gelap/mimpi).`,
      `4. Awali dengan baris \`BENANG MERAH: [Tokoh & Benih Petunjuk] -> [Konflik Menggelora] -> [Klimaks Spektakuler] -> [Absolut Plot Twist Tuntas]\`, lalu \`SEGMEN 1\` sampai \`SEGMEN 5\` masing-masing 3–4 kalimat padat penuh aksi & dialog.`,
      `5. Balas langsung mulai dari \`BENANG MERAH:\` sampai akhir \`SEGMEN 5\` tanpa kata pengantar.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

// ============================================================================
// STEP 2: SCRIPT -> ASSETS & CHARACTERS (Strict grounding, preserves Anchors)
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
  return {
    system:
      "Kamu adalah Art Director & Continuity Supervisor. Tugasmu mengekstrak daftar lengkap Karakter, Lokasi, dan Properti penting LANGSUNG dari naskah dengan pencahayaan/waktu/era yang 100% konsisten. DILARANG mengarang tokoh, lokasi, atau benda yang tidak ada di naskah. Balas HANYA JSON array valid tanpa markdown.",
    prompt: [
      `Baca keseluruhan naskah "${params.projectName}" (Tema: ${rule.label}) secara teliti, lalu ekstrak SEMUA aset visual yang benar-benar dibutuhkan.`,
      "",
      'Format JSON array wajib: [{"name":"Nama Jelas","category":"character|location|prop","roleInScript":"Penjelasan singkat bahasa Indonesia + muncul di segmen mana","visualDesc":"Concise pure English visual description strictly matching every physical/clothing/architectural/era/time-of-day detail stated in the script"}]',
      "",
      "Aturan KETAT anti-melenceng & anti-bentrok visual:",
      "1. HANYA ekstrak karakter, lokasi, dan properti kunci yang FISIKNYA MUNCUL di naskah. DILARANG menambah karakter, lokasi, atau properti yang tidak ada di naskah.",
      ...rule.assetRules.map((r, idx) => `${idx + 2}. Aturan tema ${rule.label}: ${r}`),
      lockedNames.length > 0
        ? `3. KARAKTER ANCHOR SUDAH TERKUNCI DI PROYEK (${lockedNames.join("; ")}): tetap cantumkan namanya bila muncul di naskah dengan roleInScript terbaru, tetapi JANGAN ubah pakaian, rambut, atau identitas fisiknya!`
        : "3. Untuk setiap karakter, pastikan proporsi tubuh normal dan ciri wajah, rambut, serta pakaian sangat spesifik agar tidak berubah-ubah antar panel.",
      "4. KHUSUS ASET LOKASI (`location`): WAJIB menyertakan waktu hari, era, dan cuaca persis sesuai naskah, tanpa manusia dan tanpa properti bergerak yang sudah dibuat kartu `prop` terpisah.",
      "5. Field visualDesc WAJIB bahasa Inggris murni (25-55 kata), tanpa nama gaya seni, tanpa sudut kamera, tanpa dialog, tanpa simbol @.",
      "6. Jumlah aset ideal: semua tokoh yang tampil + lokasi utama + 1-2 properti paling krusial (total biasanya 3 sampai 7 aset).",
      "",
      `Gaya visual proyek (untuk konteks saja): ${params.visualStyle}`,
      "",
      `NASKAH LENGKAP:\n${params.scriptText.trim().slice(0, 9000)}`,
    ].join("\n"),
  };
}

/**
 * Merges newly extracted script assets with existing project assets while strictly
 * preserving locked Character Anchors (id, images, anchorProfile, isAnchor, approved).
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
  const desc = cleanPromptSnippet(asset.visualDesc || asset.name);

  if (asset.category === "character") {
    const anchorClause = asset.isAnchor
      ? " Primary locked anchor character identity with crisp memorable facial structure, hairstyle, and signature outfit for multi-shot consistency."
      : "";
    return `${style}. Clean character reference sheet portrait of one single person standing upright with natural well-proportioned body anatomy, three-quarter to full body view, clear face looking toward camera, centered on a plain solid neutral light-grey studio background. Subject: ${desc}.${anchorClause} Exact outfit, hairstyle, and features, single character only, no split panels, no multiple angles, no cropped head, no text, no watermark.`;
  }
  if (asset.category === "location") {
    return `${style}. Wide establishing background illustration of an empty location with NO people, NO characters, NO silhouettes, and NO temporary movable props. Setting: ${desc}. Strictly match the exact time of day, weather, and lighting atmosphere described, clear foreground, midground, and background depth, single clean frame, no text, no watermark.`;
  }
  return `${style}. Single isolated object reference centered on a plain neutral grey background, no hands, no people. Object: ${desc}. Crisp clear details and exact colors, single item only, no split grid, no text, no watermark.`;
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
    .map((c) => buildLockedIdentityDirective(c));

  const parts: string[] = [`${style}.`, `${shotLabel}, ${angleLabel}.`];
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
    parts.push(
      `Reference alignment: ${refClauses.join("; ")}. Keep the exact face, hair, age, natural body proportions, and clothing of any referenced character while composing a fresh camera angle and expressive living pose matching this shot.${
        hasPrevRef
          ? " Use the previous shot reference ONLY for lighting, color palette, and environment continuity, never copy its layout or pose, and never alter the anchored character's face."
          : ""
      }`,
    );
  } else if (frame.assetIds.length > 0) {
    const fallbackDescs = frame.assetIds
      .map((id) => sb.assets.find((a) => a.id === id))
      .filter((a): a is StoryAsset => Boolean(a))
      .map((a) => `${a.name}: ${cleanPromptSnippet(a.visualDesc)}`);
    if (fallbackDescs.length > 0) {
      parts.push(`Subjects & setting: ${fallbackDescs.join("; ")}.`);
    }
  }

  parts.push("Single cohesive storyboard frame, consistent art style, no text, no speech bubbles, no subtitles, no split panels, no watermark.");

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
      `Deskripsi visual saat ini: ${params.currentVisualDesc}`,
      `Instruksi revisi pengguna: "${params.instruction.trim()}"`,
      `Balas JSON object: {"editPrompt":"Pure English edit prompt (${exampleRef})","updatedVisualDesc":"Updated pure English visual description incorporating the change"}`,
    ].join("\n"),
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
      "You translate Indonesian character/location/prop notes into a concise 25-45 word pure English visual description for image generation. Reply ONLY with the plain English description, no quotes, no markdown.",
    prompt: `Category: ${asset.category}\nName: ${asset.name}\nIndonesian description: ${asset.roleInScript || asset.name}\nWrite a clear, concrete physical/visual description in pure English without mentioning art style or camera angles.`,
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
