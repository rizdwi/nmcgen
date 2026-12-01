// Flow-only continuity engine for Google Flow "Ingredients to Video" (Veo 3.x).
// Goal: every clip looks like the SAME film (same faces, outfits, palette, lighting, lens, voices)
// and each clip continues exactly where the previous one ended (no jumps, no random re-staging).
import type {
  FlowShotSpec,
  SegmentVoLine,
  StoryAsset,
  StoryboardData,
  StorySegment,
  VoiceCastEntry,
} from "./types.ts";
import { uid } from "./presets.ts";

/** Indonesian speech pace for natural (not rushed) delivery in Veo audio. */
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

/** Maximum spoken words that comfortably fit in one clip of `durationSec`. */
export function voWordBudget(durationSec: number): number {
  const usable = Math.max(1, (Number(durationSec) || 8) - VO_SILENCE_MARGIN_SEC);
  return Math.max(4, Math.floor(usable * VO_WORDS_PER_SECOND));
}

export function voBudgetStatus(
  lines: SegmentVoLine[] | undefined,
  durationSec: number,
): { words: number; budget: number; over: boolean; estSeconds: number } {
  const words = (lines ?? []).reduce((sum, l) => sum + countWords(l.text), 0);
  const budget = voWordBudget(durationSec);
  return {
    words,
    budget,
    over: words > budget,
    estSeconds: Math.round((words / VO_WORDS_PER_SECOND) * 10) / 10,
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
export function extractVoLinesFromSegment(segment: StorySegment, assets: StoryAsset[] = []): SegmentVoLine[] {
  const raw = String(segment.scriptContent ?? "").replace(/\r\n?/g, "\n");
  if (!raw.trim()) return [];
  const characterNames = assets
    .filter((a) => a.category === "character")
    .map((a) => a.name.trim())
    .filter(Boolean);

  const out: SegmentVoLine[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim().replace(/^[-*•]\s*/, "");
    if (!trimmed) continue;

    const nar = trimmed.match(NARRATOR_LABEL_RE);
    if (nar) {
      const text = clean(nar[2]).replace(/^[“"']|[”"']$/g, "");
      if (text) out.push({ id: uid(), kind: "narration", delivery: clean(nar[1]) || undefined, text });
      continue;
    }

    const consumed: Array<[number, number]> = [];
    for (const m of trimmed.matchAll(SPEAKER_LINE_RE)) {
      const speaker = clean(m[1]);
      if (NON_SPEAKER_WORDS.has(speaker.toUpperCase())) continue;
      const text = clean(m[3]);
      if (!text) continue;
      consumed.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
      out.push({ id: uid(), kind: "dialogue", speaker, delivery: clean(m[2]) || undefined, text });
    }

    // Bare quotes not attached to "Name:" -> attribute to the nearest mentioned character (if any)
    for (const q of trimmed.matchAll(QUOTED_RE)) {
      const start = q.index ?? 0;
      if (consumed.some(([a, b]) => start >= a && start < b)) continue;
      const text = clean(q[1]);
      if (!text) continue;
      const before = trimmed.slice(0, start);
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
  genreLabel?: string;
}): { system: string; prompt: string } {
  const budget = voWordBudget(params.durationSec ?? 8);
  const chars = params.assets
    .filter((a) => a.category === "character")
    .map((a) => `- ${a.name}: ${clip(a.visualDesc || a.roleInScript, 120)}`)
    .join("\n");
  const segText = params.segments
    .map((s) => `SEGMEN ${s.index} — ${s.title}${s.locationHint ? ` | ${s.locationHint}` : ""}\n${s.scriptContent.trim()}`)
    .join("\n\n");
  return {
    system:
      "Kamu adalah Dialogue, Narrative Continuity & Voice-Over Director untuk film pendek AI (Google Flow / Veo). Tugasmu memastikan dialog & narasi VO di seluruh segmen membentuk SATU BENANG MERAH CERITA yang runut sebab-akibat, emosional, singkat, dan muat di setiap klip video. Jawab HANYA JSON valid tanpa penjelasan.",
    prompt: [
      `Proyek: ${params.projectName}${params.genreLabel ? ` (Tema: ${params.genreLabel})` : ""}`,
      params.storySpine?.trim() ? `BENANG MERAH CERITA UTUH (WAJIB TERASA DARI KLIP 1 SAMPAI AKHIR):\n${params.storySpine.trim()}` : "",
      chars ? `Karakter:\n${chars}` : "",
      `Naskah per segmen:\n${segText}`,
      "",
      "ATURAN KETAT RANTAI CERITA & VO:",
      `1. Setiap segmen = 1 klip ${params.durationSec ?? 8} detik. TOTAL kata yang diucapkan per segmen MAKSIMAL ${budget} kata agar tidak terpotong oleh Veo.`,
      "2. RANTAI SEBAB-AKIBAT: Kalimat di Segmen 2 harus merespons/melanjutkan Segmen 1, Segmen 3 memperuncing konflik, Segmen 4 menghantam klimaks, dan Segmen 5 meledakkan payoff/twist yang menyahut balik detail Segmen 1!",
      "3. Pertahankan dialog inti dari naskah (padatkan bila terlalu panjang) dalam bahasa Indonesia lisan yang hidup dan tajam.",
      "4. Tambahkan 1 baris narasi singkat (kind \"narration\", 5–10 kata) jika membantu menjembatani benang merah agar penonton langsung paham alurnya.",
      "5. Nama speaker WAJIB persis sama dengan nama karakter di atas. Jangan menambah tokoh baru.",
      "6. delivery = cara bicara singkat & spesifik (mis. \"berbisik panik\", \"tegas menekan\", \"terengah kaget\").",
      "7. Kunci suara unik tiap karakter (usia, gender, warna suara) dan suara narator dalam bahasa Inggris singkat untuk SEMUA klip.",
      "8. Isi juga `continuityNotes` (1 kalimat bahasa Inggris padat, maks 25 kata) mengunci cuaca, pencahayaan, warna ruang, kostum utama & benda benang merah agar semua klip seragam.",
      "",
      "FORMAT JSON:",
      '{"narratorVoice":"...","continuityNotes":"Steady night rain outside window, dark moody room with warm desk lamp, protagonist keeps exact jacket and key prop","voices":[{"name":"Nama","voice":"adult male Indonesian voice, deep, calm"}],"segments":[{"index":1,"lines":[{"kind":"dialogue","speaker":"Nama","delivery":"pelan","text":"..."},{"kind":"narration","text":"..."}]}]}',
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

export function buildContinuityCast(assets: StoryAsset[]): ContinuityCastMember[] {
  const chars = assets.filter((a) => a.category === "character");
  const approved = chars.filter((a) => a.approved);
  const pool = approved.length > 0 ? approved : chars;
  return [...pool]
    .sort((a, b) => Number(Boolean(b.isAnchor)) - Number(Boolean(a.isAnchor)))
    .slice(0, 4)
    .map((a) => ({ name: a.name.trim(), look: clipClean(a.visualDesc || a.roleInScript || "", 60) }));
}

/** Compact global film bible repeated verbatim across clips without crowding out scene action. */
export function buildContinuityBible(sb: StoryboardData): string {
  const cast = buildContinuityCast(sb.assets ?? []);
  const castText = cast.length
    ? cast.map((c) => `${c.name}${c.look ? ` (${c.look})` : ""}`).join("; ")
    : "";
  const parts = [
    `CONTINUITY LOCK: ${clipClean(sb.visualStyle || "cinematic", 90)}, ${sb.aspectRatio === "9:16" ? "9:16 vertical" : "16:9 widescreen"}, 35mm lens, identical lighting & grade.`,
    castText ? `Cast: ${castText}.` : "",
    clean(sb.continuityNotes) ? `Rules: ${clipClean(sb.continuityNotes ?? "", 140)}.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

function voiceFor(name: string | undefined, cast: VoiceCastEntry[]): string | undefined {
  if (!name) return undefined;
  return cast.find((v) => v.name.trim().toLowerCase() === name.trim().toLowerCase())?.voice;
}

/** Converts VO lines into Veo-native audio directions (Indonesian speech, locked voices). */
export function buildVoAudioDirections(
  lines: SegmentVoLine[],
  cast: VoiceCastEntry[] = [],
  narratorVoice?: string,
): string[] {
  return lines
    .filter((l) => clean(l.text))
    .map((l) => {
      const delivery = clean(l.delivery);
      if (l.kind === "narration") {
        return `Narrator VO (${clipClean(clean(narratorVoice) || DEFAULT_NARRATOR_VOICE, 65)}) says in Indonesian${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
      }
      const voice = voiceFor(l.speaker, cast);
      const who = l.speaker ? `${l.speaker}${voice ? ` (${clipClean(voice, 65)})` : ""}` : "Character";
      return `${who} says in Indonesian with natural lip-sync${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
    });
}

export function arcRoleForSegment(index: number, total: number): string {
  if (total >= 4 && index === total) {
    return "Final Resolution & Absolute Plot Twist";
  }
  if (total >= 4 && index === total - 1) {
    return "Peak Dramatic Climax";
  }
  if (total >= 5 && index === total - 2) {
    return "Breathless Crisis & Visual Spectacle";
  }
  if (index === 1) {
    return "Opening Hook & Hidden Clue";
  }
  return "Rising Action";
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
 *   3. Spoken Indonesian VO/dialogue with locked voices + concrete ambient SFX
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

  // 1. Short visual anchor line (keep concise so Veo's top attention hits the scene choreography!)
  if (deliveryMode === "relay-frame") {
    const startCue = hasDirectedShot && clean(shot?.startPose)
      ? ` (${clean(shot!.startPose).replace(/\.$/, "")})`
      : "";
    lines.push(
      `Continue seamlessly in one unbroken ${durationSec}-second cinematic shot directly from the attached starting frame${startCue}, keeping identical faces, outfits, room, and lighting.`,
    );
  } else if (ingredients.length > 0) {
    const refNames = ingredients
      .map((ing) => `${CATEGORY_EN[ing.category] || "Ref"}: ${ing.name}`)
      .join(", ");
    lines.push(
      `Use the ${ingredients.length} attached ingredient reference image${ingredients.length > 1 ? "s" : ""} (${refNames}) in one unbroken ${durationSec}-second cinematic shot.`,
    );
  } else {
    lines.push(`Render one unbroken ${durationSec}-second cinematic shot with consistent character faces, outfits, and lighting.`);
  }

  // 2. Scene bridge + Front-loaded single-take physical choreography
  if (hasDirectedShot && shot) {
    if (prevSegment && !isSameLocation(prevSegment, segment)) {
      lines.push(
        `Continuity from previous clip: keep identical faces and outfits as the story moves into ${location || segment.title}.`,
      );
    }
    const startPart =
      deliveryMode !== "relay-frame" && clean(shot.startPose)
        ? `Starts on: ${clean(shot.startPose).replace(/\.$/, "")}.`
        : "";
    const actionPart = clean(shot.actionPrompt).replace(/\.?$/, ".");
    const endPart = clean(shot.endPose)
      ? `Ends holding on: ${clean(shot.endPose).replace(/\.$/, "")}.`
      : params.nextSegment
        ? "Hold the final frame steadily for seamless handoff."
        : "Hold a lingering, conclusive final shot.";
    lines.push([startPart, actionPart, endPart].filter(Boolean).join(" "));
  } else {
    if (prevSegment) {
      const prevAnchor = prevSegment.flowShot?.endPose
        ? clipClean(prevSegment.flowShot.endPose, 110)
        : clipClean(buildVisualBeats(prevSegment, 2).slice(-1)[0] || prevSegment.title, 100);
      lines.push(
        isSameLocation(prevSegment, segment)
          ? `Direct continuation: this clip starts at the exact moment the previous clip ended (${prevAnchor}) — same room, lighting, positions, and outfits.`
          : `Continuity from previous clip: keep identical faces and outfits as the story moves into ${location || segment.title}.`,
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
        `Single unbroken camera take${settingCue ? ` (${settingCue})` : ""}, smooth motivated push-in, no jump cuts: ${pureAction}.${params.nextSegment ? " Hold the final frame steadily so the next clip continues seamlessly." : " End on a lingering, conclusive final shot."}`,
      );
    }
  }

  // 3. Spoken Indonesian VO / Dialogue + concrete SFX
  const voLines = segment.voLines ?? [];
  let directions: string[] = [];
  if (voLines.length > 0) {
    directions = buildVoAudioDirections(voLines, sb.voiceCast ?? [], sb.narratorVoice);
  } else if (params.legacyBeats?.some((b) => clean(b.dialogue))) {
    directions = params.legacyBeats
      .filter((b) => clean(b.dialogue))
      .map((b) => `Spoken Indonesian dialogue with natural lip-sync: "${clean(b.dialogue)}".`);
  } else {
    const fallback = extractVoLinesFromSegment(segment, sb.assets ?? []);
    directions = buildVoAudioDirections(fallback, sb.voiceCast ?? [], sb.narratorVoice);
  }
  lines.push(...directions);

  const sfxCue = clean(shot?.sfx);
  lines.push(
    directions.length > 0
      ? `Audio: speak only the Indonesian lines above with clear lip-sync${sfxCue ? `; SFX: ${sfxCue}` : "; realistic room ambience"}.`
      : `Audio: no spoken dialogue; ${sfxCue ? `SFX: ${sfxCue}` : "realistic atmospheric sound effects and subtle score"}.`,
  );

  // 4. Compact Continuity Bible + Arc cue + negative guardrails
  lines.push(
    `Clip ${segment.index}/${total} (${arcRoleForSegment(segment.index, total)}). ${buildContinuityBible(sb)} Avoid: unrelated location changes, jump cuts, extra characters, outfit/face morphing, on-screen text, subtitles.`,
  );

  return lines.join(" ");
}

/**
 * Builds ONE Gemini AI Shot-Director prompt that reads ALL segments together and compiles
 * tightly chained, 100% filmable English single-take Veo 3.1 choreography (startPose -> actionPrompt -> endPose)
 * so every clip flows logically in one unbroken story thread without jumps or abstract backstory.
 */
export function buildFlowDirectorPromptsPrompt(params: {
  projectName: string;
  sb: StoryboardData;
  segments: StorySegment[];
  durationSec?: number;
}): { system: string; prompt: string } {
  const dur = params.durationSec ?? 8;
  const assetsList = (params.sb.assets ?? [])
    .map((a) => `- [${a.category.toUpperCase()}] ${a.name}: ${clip(a.visualDesc || a.roleInScript, 150)}`)
    .join("\n");
  const segList = params.segments
    .map((s, idx) => {
      const vo = (s.voLines ?? [])
        .map((l) => (l.kind === "narration" ? `VO: "${l.text}"` : `${l.speaker || "Tokoh"}: "${l.text}"`))
        .join(" | ");
      const relayTag =
        idx === 0
          ? "OPENING (Ingredients)"
          : isSameLocation(params.segments[idx - 1], s)
            ? `SAME LOCATION — DIRECT ESTAFET FROM CLIP ${idx}'S FINAL FRAME`
            : "LOCATION TRANSITION (Ingredients)";
      return `CLIP ${s.index}/${params.segments.length} [${relayTag}] — ${s.title}${s.locationHint ? ` | ${s.locationHint}` : ""}\nScript: ${s.scriptContent.trim()}${vo ? `\nSpoken Indonesian: ${vo}` : ""}`;
    })
    .join("\n\n");

  return {
    system:
      "You are an elite Film Director & Veo 3.1 Cinematographer specializing in seamless multi-clip AI short films. Your job is to turn a multi-segment Indonesian story into ONE unbroken narrative chain of 100% concrete, filmable ENGLISH single-take shot choreography so Veo executes the exact plot & story thread without jumping, skipping beats, or reverting to static portrait poses. Reply ONLY with valid JSON.",
    prompt: [
      `Film Title: ${params.projectName}`,
      params.sb.storySpine ? `Master Story Thread (Benang Merah — EVERY clip must visibly advance this exact arc): ${params.sb.storySpine}` : "",
      `Visual Style: ${params.sb.visualStyle}`,
      params.sb.continuityNotes ? `Continuity Rules: ${params.sb.continuityNotes}` : "",
      assetsList ? `Locked Reference Assets:\n${assetsList}` : "",
      "",
      `ALL ${params.segments.length} CLIPS (${dur}s each — must play as ONE seamless continuous short film):`,
      segList,
      "",
      "CRITICAL VEO 3.1 STORY & CONTINUITY DIRECTING RULES:",
      `1. Write startPose, actionPrompt, endPose, and sfx in crisp, concrete, filmable CINEMATIC ENGLISH (zero Indonesian prose inside actionPrompt — spoken Indonesian dialogue is added automatically). Write \`storyGoal\` in 1 short Indonesian phrase (6–12 words) stating how this clip advances the Benang Merah.`,
      `2. NO STATIC ASSET POSING / NO SLIDESHOW: NEVER let characters stand still posing at the camera like their reference sheets! Within the first 1 second of every clip, characters MUST already be mid-motion performing a concrete plot action (lunging, opening/sliding/handing a key prop, reacting intensely, running, turning sharply).`,
      `3. ONE UNBROKEN SINGLE CAMERA TAKE per ${dur}-second clip. NEVER write cuts, flashbacks, montages, or "cut to" inside one clip. Use one smooth, motivated camera movement (slow dolly push-in, tracking two-shot, steady handheld pan).`,
      "4. STRICT PHYSICAL BATON-PASS & 180-DEGREE BLOCKING: For every clip marked SAME LOCATION, Clip N's `startPose` MUST visually equal Clip N-1's `endPose` (same exact left/right screen positions, same prop in the same hand, same lighting & room layout!).",
      "5. SHOW, DON'T TELL (ZERO ABSTRACT BACKSTORY OR TINY TEXT): Never write unfilmable lore or microscopic text/initials Veo cannot render. Convert EVERY plot clue and plot twist into unmistakable visual actions, prop interactions, expressions, and lighting shifts!",
      "6. KEEP `actionPrompt` TIGHT: 50 to 75 English words ONLY — dense with concrete physical motion, prop interaction, facial emotion, and camera motion so Veo hits every story beat cleanly.",
      "7. Reference characters ONLY by their exact asset names above. Keep exact same outfits & key thread prop throughout.",
      "",
      "STRICT JSON OUTPUT FORMAT:",
      '{"segments":[{"index":1,"storyGoal":"6-12 kata Indonesia: peran klip ini memajukan benang merah cerita","startPose":"10-18 word visual start frame","actionPrompt":"50-75 word single-take concrete physical choreography + camera movement in English","endPose":"10-18 word held final frame handing off to next clip","sfx":"concise ambient & foley sounds"}]}',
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
  const byIdx = new Map<number, FlowShotSpec>();
  for (const item of list) {
    const idx = Number(item?.index);
    const actionPrompt = clean(String(item?.actionPrompt ?? ""));
    if (!Number.isFinite(idx) || !actionPrompt) continue;
    byIdx.set(idx, {
      storyGoal: clean(String(item?.storyGoal ?? "")) || undefined,
      startPose: clean(String(item?.startPose ?? "")),
      actionPrompt,
      endPose: clean(String(item?.endPose ?? "")),
      sfx: clean(String(item?.sfx ?? "")) || undefined,
    });
  }
  if (byIdx.size === 0) return null;
  return segments.map((seg) => (byIdx.has(seg.index) ? { ...seg, flowShot: byIdx.get(seg.index) } : seg));
}
