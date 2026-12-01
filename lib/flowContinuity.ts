// Flow-only continuity engine for Google Flow "Ingredients to Video" (Veo 3.x).
// Goal: every clip looks like the SAME film (same faces, outfits, palette, lighting, lens, voices)
// and each clip continues exactly where the previous one ended (no jumps, no random re-staging).
import type {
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
      "Kamu adalah Dialogue & Voice-Over Director untuk film pendek AI (Google Flow / Veo). Tugasmu menyusun VO dan dialog per segmen yang singkat, natural, dan muat dalam 1 klip video. Jawab HANYA JSON valid tanpa penjelasan.",
    prompt: [
      `Proyek: ${params.projectName}`,
      chars ? `Karakter:\n${chars}` : "",
      `Naskah per segmen:\n${segText}`,
      "",
      "ATURAN:",
      `1. Setiap segmen = 1 klip ${params.durationSec ?? 8} detik. TOTAL kata yang diucapkan per segmen MAKSIMAL ${budget} kata.`,
      "2. Pertahankan dialog penting dari naskah (boleh dipadatkan), bahasa Indonesia lisan yang natural.",
      "3. Tambahkan narasi (kind \"narration\") HANYA jika membantu penonton memahami alur/transisi antar segmen.",
      "4. Nama speaker WAJIB persis sama dengan nama karakter di atas. Jangan menambah tokoh baru.",
      "5. delivery = cara bicara singkat (mis. \"berbisik panik\", \"tegas\", \"tertawa kecil\").",
      "6. Tentukan suara unik tiap karakter (usia, gender, warna suara, logat) dan suara narator; suara ini dikunci untuk SEMUA klip.",
      "",
      "FORMAT JSON:",
      '{"narratorVoice":"...","voices":[{"name":"Nama","voice":"adult male Indonesian voice, deep, calm"}],"segments":[{"index":1,"lines":[{"kind":"dialogue","speaker":"Nama","delivery":"pelan","text":"..."},{"kind":"narration","text":"..."}]}]}',
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function parseVoExtractionResponse(
  text: string,
  segments: StorySegment[],
): { segments: StorySegment[]; voices: VoiceCastEntry[]; narratorVoice?: string } | null {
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
  return { segments: nextSegments, voices, narratorVoice };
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

function normalizeLocation(hint: string): string {
  return clean(hint)
    .toLowerCase()
    .replace(/\b(int|ext)\.?\s*/g, "")
    .replace(/[-–—]\s*(subuh|pagi|siang|sore|senja|malam|tengah malam|dawn|morning|day|dusk|night).*$/i, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isSameLocation(a?: StorySegment, b?: StorySegment): boolean {
  if (!a || !b) return false;
  const la = normalizeLocation(a.locationHint);
  const lb = normalizeLocation(b.locationHint);
  return Boolean(la) && la === lb;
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

export function buildContinuityCast(assets: StoryAsset[]): ContinuityCastMember[] {
  const chars = assets.filter((a) => a.category === "character");
  const approved = chars.filter((a) => a.approved);
  const pool = approved.length > 0 ? approved : chars;
  return [...pool]
    .sort((a, b) => Number(Boolean(b.isAnchor)) - Number(Boolean(a.isAnchor)))
    .slice(0, 4)
    .map((a) => ({ name: a.name.trim(), look: clip(a.visualDesc || a.roleInScript || "", 260) }));
}

/** Global "film bible" that is repeated verbatim in EVERY clip so Veo never re-invents the look. */
export function buildContinuityBible(sb: StoryboardData): string {
  const cast = buildContinuityCast(sb.assets ?? []);
  const castText = cast.length
    ? cast.map((c) => `${c.name}${c.look ? ` (${c.look})` : ""}`).join("; ")
    : "";
  const parts = [
    `CONTINUITY LOCK (identical in every clip of this film): ${clip(sb.visualStyle || "cinematic", 260)} look, ${sb.aspectRatio === "9:16" ? "vertical 9:16" : "widescreen 16:9"} framing, same color palette and color grade, same lighting direction and color temperature, same 35mm cinematic lens with natural depth of field, same film texture.`,
    castText
      ? `Locked cast — exact same face, hairstyle, body, outfit and outfit colors in every shot, never change clothes: ${castText}.`
      : "",
    clean(sb.continuityNotes) ? `Extra continuity rules: ${clip(sb.continuityNotes ?? "", 420)}.` : "",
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
        return `Off-screen narrator voice-over (${clean(narratorVoice) || DEFAULT_NARRATOR_VOICE}) says in Indonesian${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
      }
      const voice = voiceFor(l.speaker, cast);
      const who = l.speaker ? `${l.speaker}${voice ? ` (${voice})` : ""}` : "The on-screen character";
      return `${who} says in Indonesian with accurate lip-sync${delivery ? `, ${delivery}` : ""}: "${clean(l.text)}".`;
    });
}

export function arcRoleForSegment(index: number, total: number): string {
  if (total >= 4 && index === total) {
    return "Final Resolution & Absolute Plot Twist — jaw-dropping visual recontextualization that flips the opening scene upside down, unforgettable lingering final shot";
  }
  if (total >= 4 && index === total - 1) {
    return "Peak Dramatic Climax — breathtaking cinematic spectacle, maximum visceral intensity, decisive bold action, raw expressive acting";
  }
  if (total >= 5 && index === total - 2) {
    return "Breathless Crisis & Visual Spectacle — urgent kinetic motion, dramatic lighting contrast, soaring emotional stakes";
  }
  if (index === 1) {
    return "Spectacular Opening Hook & Hidden Clue — arresting cinematic composition, immediate intrigue, subtly highlight the foreshadowing detail";
  }
  return "Surging Momentum & Rising Action — kinetic camera energy, escalating mystery and cause-and-effect stakes";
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
 * Optimized Google Flow "Ingredients to Video" prompt for ONE segment clip.
 * Structure (front-loaded for Veo): references -> continuity lock -> bridge from previous clip ->
 * chronological timed beats -> end hand-off -> locked voices/VO -> negative guardrails.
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
  /** Optional legacy storyboard beats (from old projects with panels). */
  legacyBeats?: Array<{ shot: string; visual: string; dialogue?: string }>;
}): string {
  const { sb, segment, prevSegment, totalSegments, ingredients, durationSec, timeOfDay } = params;
  const lines: string[] = [];
  const total = Math.max(1, totalSegments);

  if (ingredients.length > 0) {
    const refs = ingredients
      .map((ing, i) => `Ingredient ${i + 1} (${CATEGORY_EN[ing.category] || "Reference"}: ${ing.name}${ing.desc ? ` — ${clip(ing.desc, 200)}` : ""})`)
      .join("; ");
    lines.push(
      `Use the ${ingredients.length} attached ingredient reference image${ingredients.length > 1 ? "s" : ""} (${refs}) as the single source of truth for faces, wardrobe, props and environment in this ${durationSec}-second cinematic clip.`,
    );
  } else {
    lines.push(`Create a ${durationSec}-second cinematic clip with consistent character appearance, wardrobe and lighting.`);
  }

  lines.push(`Clip ${segment.index} of ${total} of ONE continuous short film — ${arcRoleForSegment(segment.index, total)}.`);
  lines.push(buildContinuityBible(sb));

  const location = clean(segment.locationHint);
  const setting = [location ? `Location: ${location}` : "", timeOfDay ? `Time: ${timeOfDay}` : ""].filter(Boolean).join(". ");

  if (prevSegment) {
    const prevBeats = buildVisualBeats(prevSegment, 3);
    const prevEnd = clip(prevBeats[prevBeats.length - 1] || prevSegment.title, 260);
    lines.push(
      isSameLocation(prevSegment, segment)
        ? `Direct continuation: this clip starts at the exact moment the previous clip ended (${prevEnd}) — same location, same time of day, same character positions, outfits and lighting; continue the motion smoothly without resetting the scene.`
        : `Continuity from previous clip (which ended on: ${prevEnd}): characters keep the exact same outfits, hair and props; open with a clear establishing beat of the new place so the story flows logically.`,
    );
  } else {
    lines.push("Opening clip: clearly establish the main location and introduce the characters in a readable wide-to-medium composition.");
  }

  lines.push(`Scene: ${segment.title}${location ? ` (${location})` : ""}.${setting ? ` ${setting}.` : ""}`);

  let beatTexts: string[] = [];
  if (params.legacyBeats && params.legacyBeats.length > 0) {
    const count = params.legacyBeats.length;
    params.legacyBeats.forEach((b, i) => {
      const t0 = Math.floor((i * durationSec) / count);
      const t1 = i === count - 1 ? durationSec : Math.max(t0 + 1, Math.floor(((i + 1) * durationSec) / count));
      beatTexts.push(`[${t0}-${t1}s] ${b.shot}. ${clean(b.visual)}.`);
    });
  } else {
    const beats = buildVisualBeats(segment, durationSec <= 6 ? 2 : 3);
    const count = beats.length;
    const cameraCues =
      count === 1
        ? ["slow cinematic push-in, single continuous take"]
        : count === 2
          ? ["steady medium shot", "smooth push-in to expressive close-up"]
          : ["establishing medium-wide shot", "smooth tracking medium shot", "expressive close-up reaction"];
    beatTexts = beats.map((b, i) => {
      const t0 = Math.floor((i * durationSec) / count);
      const t1 = i === count - 1 ? durationSec : Math.max(t0 + 1, Math.floor(((i + 1) * durationSec) / count));
      return `[${t0}-${t1}s] ${cameraCues[i] || "smooth continuous camera move"}: ${clip(b, 380)}`;
    });
  }
  lines.push(...beatTexts);
  lines.push("Keep actions in this exact chronological order as one continuous take with motivated camera movement, consistent screen direction (180-degree rule) and no random jump cuts.");
  if (params.nextSegment) {
    lines.push("End on a stable, held final frame of the last action so the next clip can continue seamlessly.");
  } else {
    lines.push("End on a lingering, conclusive final shot that resolves the film.");
  }

  // Audio / VO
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
  lines.push(
    directions.length > 0
      ? "Audio: only the lines above are spoken, clear natural Indonesian voice acting with the same voice for each character as in previous clips, realistic matching ambient sound, subtle cinematic score."
      : "Audio: no spoken dialogue, natural atmospheric sound effects matching the environment and movement, subtle cinematic score.",
  );
  lines.push(
    "Avoid: unrelated location changes, extra or new characters, costume/hairstyle/color changes, face morphing, duplicated people, on-screen text, subtitles, captions, watermarks.",
  );

  return lines.join(" ");
}
