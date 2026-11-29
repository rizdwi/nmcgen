// Generic Story3D Compiler for nmcGen: compiles ANY NmcProject + StoryboardData
// into a deterministic 3D scene specification (cast, environments, expressive choreography,
// indoor/outdoor audio zones, Foley SFX, and strict narration-vs-dialogue lip-sync separation).

import type {
  CameraAngle,
  CharacterAnchorAccessory,
  CharacterAnchorBodyBuild,
  CharacterAnchorModelStyle,
  NmcProject,
  ShotSize,
  StoryAsset,
  StoryboardData,
  StoryFrame,
  StoryGenre,
} from "./types.ts";
import { getStoryboardSegments, reindexStoryboardFrames } from "./storyboard.ts";
import { getGenreRulebook } from "./genreRules.ts";
import { buildZip, type ZipEntryInput } from "./zip.ts";

export type Story3DMood = "horror" | "cinema" | "action" | "studio";
export type Story3DWeather = "auto" | "rain" | "mist" | "embers" | "snow" | "none";
export type Story3DResolvedWeather = "rain" | "mist" | "embers" | "snow" | "none";
export type Story3DEnvironment =
  | "night_alley"
  | "indoor_shop"
  | "indoor_room"
  | "forest_mist"
  | "modern_studio"
  | "street_day"
  | "historical_hall";
export type Story3DLighting =
  | "neon_cold"
  | "neon_flicker"
  | "red_alert"
  | "warm_lamp"
  | "moonlight"
  | "daylight"
  | "dark_abandoned";
export type Story3DPropKind =
  | "none"
  | "scissors"
  | "phone"
  | "flashlight"
  | "knife"
  | "book"
  | "cup"
  | "umbrella"
  | "lantern"
  | "bag";
export type Story3DHairStyle = "swept" | "short" | "long" | "elder" | "shadow";
export type Story3DAction =
  | "walk_in"
  | "stand_talk"
  | "sit_chair"
  | "gesture_invite"
  | "mirror_reveal"
  | "stalk_behind"
  | "run_escape"
  | "inspect_phone"
  | "confront"
  | "present_explain"
  | "celebrate_react"
  | "investigate";
export type Story3DEmotion =
  | "neutral"
  | "curious"
  | "suspense"
  | "fear"
  | "shock"
  | "angry"
  | "sad"
  | "menace"
  | "happy";
export type Story3DSpeechKind = "narration" | "dialogue" | "none";
export type Story3DNarratorVoice = "id-ID-ArdiNeural" | "id-ID-GadisNeural" | "none";

export interface Story3DVoiceProfile {
  voice: string;
  rate: string;
  pitch: string;
  fx: "outdoor" | "indoor" | "elder_room" | "whisper" | "panic_shout" | "narrator";
}

export interface Story3DCharacter {
  id: string;
  name: string;
  role: "protagonist" | "antagonist" | "supporting" | "shadow";
  gender: "male" | "female" | "entity";
  ageGroup: "young" | "adult" | "elder";
  scale: number;
  skinTone: "warm" | "tan" | "pale" | "elder" | "shadow";
  hairStyle: Story3DHairStyle;
  hairColor: string;
  shirtColor: string;
  pantsColor: string;
  jacketStyle: "denim" | "shirt" | "hoodie" | "cloak";
  modelStyle?: CharacterAnchorModelStyle;
  bodyBuild?: CharacterAnchorBodyBuild;
  accessory?: CharacterAnchorAccessory;
  voice: Story3DVoiceProfile;
  isAnchor?: boolean;
  signatureProp?: Story3DPropKind;
}

export interface Story3DCameraTrack {
  startPos: [number, number, number];
  endPos: [number, number, number];
  startLook: [number, number, number];
  endLook: [number, number, number];
  startFov: number;
  endFov: number;
}

export interface Story3DSpeechLine {
  kind: Story3DSpeechKind;
  lipSync: boolean;
  speakerId: string;
  speakerName: string;
  text: string;
  spokenText: string;
  whisper: boolean;
  start: number;
  end: number;
}

export interface Story3DCallout {
  anchor: "lead" | "other" | "prop" | "sign" | "env";
  num: string;
  title: string;
  detail: string;
  side: "left" | "right";
}

export interface Story3DSfxEvent {
  kind: "footstep" | "door_creak" | "door_bang" | "snip" | "sting" | "boom" | "spark";
  at: number;
  intense?: boolean;
}

export interface Story3DShot {
  id: string;
  frameId: string;
  index: number;
  segmentIndex: number;
  tag: string;
  title: string;
  start: number;
  end: number;
  duration: number;
  environment: Story3DEnvironment;
  isIndoor: boolean;
  isBarbershop: boolean;
  locationLabel: string;
  lighting: Story3DLighting;
  hasMirror: boolean;
  hasCape: boolean;
  signText: string | null;
  leadId: string;
  otherId: string | null;
  action: Story3DAction;
  emotion: Story3DEmotion;
  prop: Story3DPropKind;
  shotSize: ShotSize;
  cameraAngle: CameraAngle;
  camera: Story3DCameraTrack;
  speech: Story3DSpeechLine;
  callout: Story3DCallout | null;
  sfx: Story3DSfxEvent[];
}

export interface Story3DSpec {
  version: 1;
  engine: "story3d";
  projectName: string;
  genre?: StoryGenre;
  eyebrow: string;
  title: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  mood: Story3DMood;
  weather: Story3DResolvedWeather;
  renderStyle?: CharacterAnchorModelStyle;
  accent: string;
  narratorVoice: Story3DNarratorVoice;
  showHeader: boolean;
  showPins: boolean;
  showProgress: boolean;
  showSubtitles: boolean;
  audioVolume: number;
  customAudioFile: string | null;
  finalCutSec: number;
  cast: Story3DCharacter[];
  shots: Story3DShot[];
}

export interface Story3DSpeechOverride {
  kind: Story3DSpeechKind;
  speakerId?: string;
}

export interface Story3DCompileOptions {
  segmentId?: string | null;
  secPerShot?: number;
  mood?: Story3DMood | "auto";
  weather?: Story3DWeather;
  narratorVoice?: Story3DNarratorVoice;
  showHeader?: boolean;
  showPins?: boolean;
  showProgress?: boolean;
  showSubtitles?: boolean;
  audioVolume?: number;
  customAudioFile?: string | null;
  speechOverrides?: Record<string, Story3DSpeechOverride>;
}

export const STORY3D_MOOD_OPTIONS: Array<{ value: Story3DMood | "auto"; label: string }> = [
  { value: "auto", label: "Otomatis (Ikuti Cerita)" },
  { value: "horror", label: "Horor / Thriller Gelap" },
  { value: "cinema", label: "Drama Sinematik Hangat" },
  { value: "action", label: "Aksi / Misteri Tegang" },
  { value: "studio", label: "Dokumenter / Studio" },
];

export const STORY3D_WEATHER_OPTIONS: Array<{ value: Story3DWeather; label: string }> = [
  { value: "auto", label: "Otomatis" },
  { value: "rain", label: "Hujan 3D" },
  { value: "mist", label: "Kabut Malam" },
  { value: "embers", label: "Cahaya Hangat" },
  { value: "snow", label: "Salju" },
  { value: "none", label: "Cerah" },
];

export const STORY3D_NARRATOR_OPTIONS: Array<{ value: Story3DNarratorVoice; label: string }> = [
  { value: "id-ID-ArdiNeural", label: "Narator Pria (Ardi ID)" },
  { value: "id-ID-GadisNeural", label: "Narator Wanita (Gadis ID)" },
  { value: "none", label: "Tanpa Suara Narator" },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function cleanText(raw: string | undefined | null): string {
  return String(raw || "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSpokenIndonesian(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/["""'']/g, "")
    .replace(/\b19(\d{2})\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectStoryMood(text: string): Story3DMood {
  const s = text.toLowerCase();
  if (/(horor|horror|hantu|mistis|setan|kubur|gelap|teror|bisik|bayangan|malam|seram|darah|cukur tengah|angker|kuntilanak|pocong|arwah)/.test(s)) {
    return "horror";
  }
  if (/(aksi|action|kejar|ledak|tembak|misteri|detektif|polisi|kabur|pertarungan|pedang|perang)/.test(s)) {
    return "action";
  }
  if (/(dokumenter|tutorial|edukasi|penjelasan|presentasi|produk|teknologi|review|anatomi|fakta)/.test(s)) {
    return "studio";
  }
  return "cinema";
}

export function detectStoryWeather(text: string, mood: Story3DMood): Story3DResolvedWeather {
  const s = text.toLowerCase();
  if (/(hujan|gerimis|badai|basah|genangan|rain|storm|payung)/.test(s)) return "rain";
  if (/(salju|snow|dingin|es|winter)/.test(s)) return "snow";
  if (/(kabut|mist|fog|hutan|embun|asap)/.test(s)) return "mist";
  if (/(api|senja|sore|matahari|hangat|emas|lilin|obor|bara|golden)/.test(s)) return "embers";
  if (mood === "horror") return "rain";
  if (mood === "cinema") return "embers";
  if (mood === "action") return "mist";
  return "none";
}

function inferCharacterFromAsset(asset: StoryAsset, idx: number, mood: Story3DMood): Story3DCharacter {
  // Explicit Character Anchor profile bypasses regex guesswork so 3D cast matches user design 1:1.
  if (asset.anchorProfile) {
    const p = asset.anchorProfile;
    const fx: Story3DVoiceProfile["fx"] =
      p.role === "shadow"
        ? "whisper"
        : p.ageGroup === "elder" || (p.role === "antagonist" && mood === "horror")
          ? "elder_room"
          : "indoor";
    return {
      id: asset.id || `char_${idx + 1}`,
      name: cleanText(asset.name) || `Tokoh ${idx + 1}`,
      role: p.role,
      gender: p.gender,
      ageGroup: p.ageGroup,
      scale: clamp(Number(p.scale) || 1.0, 0.85, 1.18),
      skinTone: p.skinTone,
      hairStyle: p.hairStyle,
      hairColor: p.hairColor || "#101318",
      shirtColor: p.shirtColor || "#1a2e46",
      pantsColor: p.pantsColor || "#11151b",
      jacketStyle: p.jacketStyle,
      modelStyle: p.modelStyle || "stylized",
      bodyBuild: p.bodyBuild || "standard",
      accessory: p.accessory || "none",
      voice: {
        voice: p.voiceId || (p.gender === "female" ? "id-ID-GadisNeural" : "id-ID-ArdiNeural"),
        rate: p.voiceRate || "+6%",
        pitch: p.voicePitch || "+0Hz",
        fx,
      },
      isAnchor: Boolean(asset.isAnchor),
      signatureProp: p.signatureProp && p.signatureProp !== "none" ? p.signatureProp : undefined,
    };
  }

  const blob = `${asset.name} ${asset.roleInScript} ${asset.visualDesc}`.toLowerCase();
  const isShadow = /(bayangan|sosok|hantu|arwah|siluet|shadow|entity|iblis|setan)/.test(blob);
  const isElder = /(pak |bu |kakek|nenek|tua|lansia|uban|old|elder|barber|tukang cukur|pendeta|dukun)/.test(blob);
  const isFemale = /(wanita|perempuan|gadis|ibu|cewek|mbak|siti|ayu|putri|rina|dewi|sari|woman|girl|female|hijab|gaun)/.test(blob);
  const isAntagonist =
    isShadow ||
    /(antagonis|penjahat|musuh|villain|stalker|pembunuh|seram|teror|hantu)/.test(blob) ||
    (mood === "horror" && idx === 1);

  let role: Story3DCharacter["role"] = idx === 0 ? "protagonist" : isAntagonist ? "antagonist" : "supporting";
  if (isShadow) role = "shadow";

  const gender: Story3DCharacter["gender"] = isShadow ? "entity" : isFemale ? "female" : "male";
  const ageGroup: Story3DCharacter["ageGroup"] = isElder ? "elder" : /(muda|remaja|mahasiswa|pemuda|anak|young|teen)/.test(blob) ? "young" : "adult";

  const shirtPalette = ["#1a2e46", "#c5bca8", "#3a252d", "#243a33", "#4a3b2c"];
  let shirtColor = shirtPalette[idx % shirtPalette.length];
  if (/(putih|kemeja|linen|white|cream|krem)/.test(blob)) shirtColor = "#cbc3b0";
  else if (/(merah|maroon|crimson|red)/.test(blob)) shirtColor = "#5c2024";
  else if (/(hijau|olive|green)/.test(blob)) shirtColor = "#243b2e";
  else if (/(hitam|gelap|black|hoodie)/.test(blob)) shirtColor = "#1a1e24";
  else if (/(biru|denim|jeans|blue)/.test(blob)) shirtColor = "#1b2e46";

  const hairStyle: Story3DHairStyle = isShadow
    ? "shadow"
    : isElder
      ? "elder"
      : isFemale
        ? "long"
        : /(cepak|botak|pendek|buzz|short)/.test(blob)
          ? "short"
          : "swept";

  const hairColor = isShadow
    ? "#050608"
    : isElder || /(uban|abu|grey|gray|putih)/.test(blob)
      ? "#80868a"
      : /(cokelat|brown|pirang|blonde)/.test(blob)
        ? "#3b281c"
        : "#101318";

  const skinTone: Story3DCharacter["skinTone"] = isShadow
    ? "shadow"
    : isElder
      ? "elder"
      : /(pucat|pale|dingin)/.test(blob)
        ? "pale"
        : idx % 2 === 0
          ? "warm"
          : "tan";

  const jacketStyle: Story3DCharacter["jacketStyle"] = isShadow
    ? "cloak"
    : /(kemeja|linen|barber|shirt|batik|putih)/.test(blob) || isElder
      ? "shirt"
      : /(hoodie|sweater|jaket tebal)/.test(blob)
        ? "hoodie"
        : "denim";

  const voice: Story3DVoiceProfile = isShadow
    ? { voice: "id-ID-ArdiNeural", rate: "+2%", pitch: "-22Hz", fx: "whisper" }
    : isFemale
      ? {
          voice: "id-ID-GadisNeural",
          rate: isElder ? "-4%" : "+6%",
          pitch: isElder ? "-8Hz" : "+0Hz",
          fx: isElder ? "elder_room" : "indoor",
        }
      : isElder || (role === "antagonist" && mood === "horror")
        ? { voice: "id-ID-ArdiNeural", rate: "+2%", pitch: "-16Hz", fx: "elder_room" }
        : { voice: "id-ID-ArdiNeural", rate: "+10%", pitch: "-2Hz", fx: "indoor" };

  return {
    id: asset.id || `char_${idx + 1}`,
    name: cleanText(asset.name) || `Tokoh ${idx + 1}`,
    role,
    gender,
    ageGroup,
    scale: isShadow ? 1.07 : isElder ? 1.03 : isFemale ? 0.95 : 1.0,
    skinTone,
    hairStyle,
    hairColor,
    shirtColor,
    pantsColor: isShadow ? "#040507" : "#11151b",
    jacketStyle,
    voice,
    isAnchor: Boolean(asset.isAnchor),
  };
}

function anchorSortRank(a: StoryAsset): number {
  if (!a.isAnchor) return 2;
  if (a.anchorProfile?.role === "antagonist" || a.anchorProfile?.role === "shadow") return 1;
  return 0;
}

function buildDefaultCast(sb: StoryboardData, mood: Story3DMood): Story3DCharacter[] {
  const charAssets = (sb.assets ?? [])
    .filter((a) => a.category === "character")
    .map((asset, origIdx) => ({ asset, origIdx }))
    .sort((x, y) => {
      const rankDiff = anchorSortRank(x.asset) - anchorSortRank(y.asset);
      return rankDiff !== 0 ? rankDiff : x.origIdx - y.origIdx;
    })
    .map((x) => x.asset);
  if (charAssets.length > 0) {
    return charAssets.slice(0, 4).map((a, i) => inferCharacterFromAsset(a, i, mood));
  }
  const protagonist: Story3DCharacter = {
    id: "char_lead",
    name: "Tokoh Utama",
    role: "protagonist",
    gender: "male",
    ageGroup: "young",
    scale: 1.0,
    skinTone: "warm",
    hairStyle: "swept",
    hairColor: "#101318",
    shirtColor: "#1b2e46",
    pantsColor: "#11151b",
    jacketStyle: "denim",
    voice: { voice: "id-ID-ArdiNeural", rate: "+10%", pitch: "-2Hz", fx: "indoor" },
  };
  const counterpart: Story3DCharacter = {
    id: "char_other",
    name: mood === "horror" ? "Sosok Misterius" : "Tokoh Pendamping",
    role: mood === "horror" ? "antagonist" : "supporting",
    gender: "male",
    ageGroup: mood === "horror" ? "elder" : "adult",
    scale: 1.03,
    skinTone: mood === "horror" ? "elder" : "tan",
    hairStyle: mood === "horror" ? "elder" : "short",
    hairColor: mood === "horror" ? "#80868a" : "#1a1816",
    shirtColor: mood === "horror" ? "#cbc3b0" : "#2f3d35",
    pantsColor: "#11151b",
    jacketStyle: "shirt",
    voice:
      mood === "horror"
        ? { voice: "id-ID-ArdiNeural", rate: "+2%", pitch: "-16Hz", fx: "elder_room" }
        : { voice: "id-ID-ArdiNeural", rate: "+6%", pitch: "-6Hz", fx: "indoor" },
  };
  return [protagonist, counterpart];
}

const NARRATOR_PREFIX_RE = /^(narator|narrator|vo|voice\s*over|batin|monolog|monologue|pikiran|inner\s*thought|teks|caption)\b/i;

// Strict separation: ONLY explicit character-spoken lines ("NAME: ..." or direct quoted dialogue
// without inner-thought/narrator cues) trigger character lip-sync. Everything else is narration (lipSync: false).
export function classifySpeechLine(params: {
  rawDialogue: string;
  sceneSummary: string;
  cast: Story3DCharacter[];
  leadId: string;
  otherId: string | null;
  shotStart: number;
  shotEnd: number;
  override?: Story3DSpeechOverride;
}): Story3DSpeechLine {
  const { rawDialogue, sceneSummary, cast, leadId, otherId, shotStart, shotEnd, override } = params;
  const raw = cleanText(rawDialogue);
  const start = Number((shotStart + 0.25).toFixed(3));
  const end = Number(Math.max(start + 0.6, shotEnd - 0.16).toFixed(3));

  if (!raw || raw === "-" || raw.toLowerCase() === "none" || raw.toLowerCase() === "hening") {
    return {
      kind: "none",
      lipSync: false,
      speakerId: "narrator",
      speakerName: "Narator",
      text: "",
      spokenText: "",
      whisper: false,
      start,
      end,
    };
  }

  const byId = new Map(cast.map((c) => [c.id, c]));
  const matchCharacterByText = (probe: string): Story3DCharacter | null => {
    const low = probe.toLowerCase();
    for (const c of cast) {
      const full = c.name.toLowerCase();
      const first = full.split(/\s+/)[0] || "";
      if (full && low.includes(full)) return c;
      if (first.length >= 3 && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(low)) {
        return c;
      }
    }
    return null;
  };

  let kind: Story3DSpeechKind = "narration";
  let speakerId = "narrator";
  let speakerName = "Narator";
  let displayText = raw;
  let whisper = /(bisik|berbisik|whisper|lirih)/.test(`${raw} ${sceneSummary}`.toLowerCase());

  // 1. Check explicit "SPEAKER (stage): line" prefix
  const prefixMatch = raw.match(/^([^:]{1,36}):\s*(.+)$/);
  if (prefixMatch) {
    const rawSpeaker = cleanText(prefixMatch[1]);
    const body = cleanText(prefixMatch[2]).replace(/^["""']|["""']$/g, "").trim();
    displayText = body || raw;
    if (NARRATOR_PREFIX_RE.test(rawSpeaker)) {
      kind = "narration";
      speakerId = "narrator";
      speakerName = "Narator";
    } else {
      const matched =
        matchCharacterByText(rawSpeaker) ||
        (/(bayangan|sosok|suara|hantu|bisikan)/.test(rawSpeaker.toLowerCase())
          ? cast.find((c) => c.role === "shadow" || c.role === "antagonist") || byId.get(otherId || "") || cast[0]
          : byId.get(leadId) || cast[0]);
      kind = "dialogue";
      speakerId = matched?.id || leadId;
      speakerName = matched?.name || rawSpeaker;
      if (/(bisik|whisper)/.test(rawSpeaker.toLowerCase())) whisper = true;
    }
  } else {
    // 2. Check direct quoted dialogue ("..." or “...”) NOT framed as inner thought / narration
    const isInnerThought = /(membatin|dalam hati|batinnya|pikirnya|termenung|narasi|voice\s*over|\bvo\b)/.test(
      sceneSummary.toLowerCase(),
    );
    const isQuoted = /^["“«].+["”»]$/.test(raw) || /["“][^"”]{4,}["”]/.test(raw);
    const hasSpokenVerb = /(berkata|ucap|teriak|berteriak|bisik|berbisik|menyapa|bertanya|menjawab|sahut|seru)/.test(
      sceneSummary.toLowerCase(),
    );

    if ((isQuoted || hasSpokenVerb) && !isInnerThought) {
      displayText = raw.replace(/^["“«]|["”»]$/g, "").trim();
      const mentioned = matchCharacterByText(sceneSummary);
      const speaker =
        mentioned ||
        (whisper ? cast.find((c) => c.role === "shadow" || c.role === "antagonist") || byId.get(otherId || "") : null) ||
        byId.get(leadId) ||
        cast[0];
      kind = "dialogue";
      speakerId = speaker?.id || leadId;
      speakerName = speaker?.name || "Tokoh";
    } else {
      // Plain unquoted line defaults strictly to off-screen Narration (NO character lip-sync!)
      kind = "narration";
      speakerId = "narrator";
      speakerName = "Narator";
    }
  }

  // 3. Apply explicit director override from UI (if set)
  if (override) {
    kind = override.kind;
    if (kind === "narration" || kind === "none") {
      speakerId = "narrator";
      speakerName = "Narator";
    } else {
      const chosen = (override.speakerId && byId.get(override.speakerId)) || byId.get(leadId) || cast[0];
      speakerId = chosen?.id || leadId;
      speakerName = chosen?.name || "Tokoh";
    }
  }

  return {
    kind,
    lipSync: kind === "dialogue",
    speakerId,
    speakerName,
    text: displayText,
    spokenText: normalizeSpokenIndonesian(displayText),
    whisper: kind === "dialogue" && whisper,
    start,
    end,
  };
}

function isBarbershopContext(text: string): boolean {
  return /(pangkas|barber|tukang cukur|potong rambut|gunting rambut|cukur tengah|salon cukur|kursi cukur)/.test(
    text.toLowerCase(),
  );
}

function matchExplicitEnvironment(
  s: string,
  mood: Story3DMood,
  genre?: StoryGenre,
): { env: Story3DEnvironment; isIndoor: boolean; isBarbershop: boolean } | null {
  const isBarbershop = isBarbershopContext(s);

  if (/(hutan|rimba|pepohonan|gunung|kebun|sawah|desa|kampung|ladang|pantai|sungai|danau|forest|woods|meadow)/.test(s)) {
    return { env: "forest_mist", isIndoor: false, isBarbershop: false };
  }
  if (
    isBarbershop ||
    (/(kios|warung|toko|kafe|cafe|kedai|restoran|minimarket|pasar dalam)/.test(s) &&
      !/(depan kios|luar kios|depan toko|papan tutup|terbengkalai|gang)/.test(s))
  ) {
    return { env: "indoor_shop", isIndoor: true, isBarbershop };
  }
  if (
    /(studio|kantor|office|lab|laboratorium|ruang kerja|panggung|modern|presentasi|kelas|sekolah|universitas|observatorium|eksperimen)/.test(
      s,
    )
  ) {
    return { env: "modern_studio", isIndoor: true, isBarbershop: false };
  }
  if (
    /(kerajaan|istana|candi|pendopo|desa kuno|kolonial|keraton|benteng|kuil|padepokan|tempo dulu|zaman dulu|sejarah|balai adat)/.test(
      s,
    )
  ) {
    const outdoorHist = /(halaman|alun-alun|lapangan|jalan|medan|pelabuhan|luar)/.test(s);
    return { env: "historical_hall", isIndoor: !outdoorHist, isBarbershop: false };
  }
  if (
    /(ruang tunggu|di dalam|dalam ruang|kamar|lorong|koridor|ruang tamu|rumah|apartemen|perpustakaan|gerbong|indoor)/.test(s) &&
    !/(di luar|keluar ke gang|halaman luar|outdoor)/.test(s)
  ) {
    return { env: genre === "history" ? "historical_hall" : "indoor_room", isIndoor: true, isBarbershop: false };
  }
  if (
    /(gang|jalan|trotoar|peron|luar|depan kios|depan toko|halaman|taman|\bpark\b|outdoor|parkir|kota|pasar|stasiun|alley|street|asphalt|aspal|papan tutup|terbengkalai)/.test(
      s,
    )
  ) {
    const isNight =
      mood === "horror" || /(malam|tengah malam|gelap|dini hari|angker|terbengkalai|night|midnight|hujan malam)/.test(s);
    const isExplicitDay = /(siang|pagi|cerah|sore|matahari|daylight|sunny)/.test(s);
    return {
      env:
        isExplicitDay || (!isNight && (mood === "studio" || genre === "komedi" || genre === "science" || genre === "umum"))
          ? "street_day"
          : "night_alley",
      isIndoor: false,
      isBarbershop: false,
    };
  }
  return null;
}

function inferEnvironment(
  frameOwnText: string,
  mood: Story3DMood,
  genre?: StoryGenre,
  fallbackText = "",
): { env: Story3DEnvironment; isIndoor: boolean; isBarbershop: boolean } {
  const fromFrame = matchExplicitEnvironment(frameOwnText.toLowerCase(), mood, genre);
  if (fromFrame) return fromFrame;

  if (fallbackText) {
    const fromFallback = matchExplicitEnvironment(fallbackText.toLowerCase(), mood, genre);
    if (fromFallback) return fromFallback;
  }

  if (genre === "science" || mood === "studio") {
    return { env: "modern_studio", isIndoor: true, isBarbershop: false };
  }
  if (genre === "history") {
    return { env: "historical_hall", isIndoor: true, isBarbershop: false };
  }
  return { env: "indoor_room", isIndoor: true, isBarbershop: false };
}

function inferProp(frameText: string, linkedPropAssets: StoryAsset[], isBarbershop: boolean): Story3DPropKind {
  const shotLower = frameText.toLowerCase();
  const linkedLower = linkedPropAssets.map((a) => `${a.name} ${a.visualDesc}`).join(" ").toLowerCase();
  const combined = `${shotLower} ${linkedLower}`;

  // Scissors ONLY when the shot text itself or an explicitly barbershop scene mentions them
  if (/(gunting|scissors|pisau cukur)/.test(shotLower) || (isBarbershop && /(cukur|gunting|scissors)/.test(combined))) {
    return "scissors";
  }
  if (/(hp|ponsel|handphone|telepon|smartphone|layar hp|kamera depan|\bphone\b)/.test(combined)) return "phone";
  if (/(senter|flashlight|lampu senter)/.test(combined)) return "flashlight";
  if (/(pisau|belati|knife|parang|pedang|keris)/.test(combined)) return "knife";
  if (/(lentera|lampu minyak|obor|lantern|lilin)/.test(combined)) return "lantern";
  if (/(payung|umbrella)/.test(combined)) return "umbrella";
  if (/(buku|catatan|kitab|book|dokumen|surat|peta|naskah|arsip|mikroskop|tabung)/.test(combined)) return "book";
  if (/(kopi|gelas|cangkir|teh|cup|mug|minuman|es teh)/.test(combined)) return "cup";
  if (/(tas|ransel|koper|bag)/.test(combined)) return "bag";
  return "none";
}

function inferAction(
  text: string,
  idx: number,
  total: number,
  isIndoor: boolean,
  prop: Story3DPropKind,
  mood: Story3DMood,
  genre?: StoryGenre,
): Story3DAction {
  const s = text.toLowerCase();
  if (/(cermin|mirror|pantulan|tangan melayang)/.test(s)) return "mirror_reveal";
  if (/(kabur|lari|berlari|dobrak|melompat|panik keluar|escape|sprint|kejar)/.test(s)) return "run_escape";
  if (/(di belakang|belakang bahu|mengintai|berbisik|bisikan|sosok bayangan|stalk|behind)/.test(s)) return "stalk_behind";
  if (/(layar hp|cek hp|kamera depan|melihat ponsel|smartphone|\bphone\b|chat|pesan hp)/.test(s) || prop === "phone") {
    return "inspect_phone";
  }
  if (/(duduk|kursi|bangku|sofa|meja makan|meja kerja|\bsit\b|\bchair\b)/.test(s)) return "sit_chair";
  if (/(pintu|masuk|menyambut|persilakan|invite|membuka pintu)/.test(s)) return "gesture_invite";
  if (
    /(jelaskan|menjelaskan|menunjuk|eksperimen|presentasi|demonstrasi|peraga|fakta|skala|analogi|membuktikan|explain)/.test(s) ||
    (genre === "science" && (idx === 0 || idx === 1 || idx === total - 1))
  ) {
    return "present_explain";
  }
  if (
    /(tertawa|tawa|kocak|konyol|hore|menang|berhasil|senyum lebar|tepuk tangan|celebrate|laugh|punchline)/.test(s) &&
    mood !== "horror"
  ) {
    return "celebrate_react";
  }
  if (/(teliti|amati|mengamati|periksa|memeriksa|cari|mencari|petunjuk|membaca|dokumen|surat|peta|kitab|arsip|investigate|examine)/.test(s)) {
    return "investigate";
  }
  if (/(berjalan|melangkah|menuju|walk|gang|menyusuri|tiba|datang)/.test(s) || (!isIndoor && idx === 0)) return "walk_in";
  if (/(berhadapan|konfrontasi|tatap|marah|bertengkar|debat|tantang)/.test(s)) return "confront";

  // Theme-faithful fallbacks (never force horror stalking onto non-horror stories!)
  if (mood === "horror" && idx === total - 1 && !isIndoor) return "stalk_behind";
  if (genre === "science" || mood === "studio") return "present_explain";
  if (genre === "komedi" && idx === total - 1) return "celebrate_react";
  if (genre === "history" && idx === 1) return "investigate";
  return "stand_talk";
}

function inferEmotion(text: string, mood: Story3DMood, action: Story3DAction, genre?: StoryGenre): Story3DEmotion {
  const s = text.toLowerCase();
  if (/(kaget|terkejut|shock|nggak mungkin|tidak mungkin|terbelalak|melongo|tangan siapa)/.test(s) || action === "mirror_reveal") {
    return "shock";
  }
  if (/(takut|panik|gemetar|merinding|kabur|lepas|jangan|ngeri|fear|terror)/.test(s) || action === "run_escape") {
    return "fear";
  }
  if (/(marah|geram|bentak|kesal|angry|emosi)/.test(s)) return "angry";
  if (/(sedih|menangis|duka|pilu|haru|sad|air mata)/.test(s)) return "sad";
  if (
    (/(senyum|bahagia|tertawa|lega|happy|cerah|lucu|kocak|berhasil|hore)/.test(s) || action === "celebrate_react") &&
    mood !== "horror"
  ) {
    return "happy";
  }
  if (/(ancam|jahat|seringai|menace|mengintai)/.test(s)) return "menace";
  if (
    /(aneh|heran|bingung|curiga|penasaran|tanya|curious|kenapa|mengapa|bagaimana)/.test(s) ||
    action === "present_explain" ||
    action === "investigate"
  ) {
    return "curious";
  }
  if (genre === "komedi") return "happy";
  if (genre === "science") return "curious";
  if (mood === "horror") return "suspense";
  return "neutral";
}

function inferLighting(
  text: string,
  mood: Story3DMood,
  env: Story3DEnvironment,
  action: Story3DAction,
  genre?: StoryGenre,
): Story3DLighting {
  const s = text.toLowerCase();
  if (/(padam|mati lampu|kedip|berkedip|konslet|darurat|alarm merah|bisikan)/.test(s) && mood !== "studio" && genre !== "komedi") {
    return "red_alert";
  }
  if (/(terbengkalai|tutup sejak|rusak|papan kayu|gelap gulita|abandoned)/.test(s) && mood === "horror") {
    return "dark_abandoned";
  }
  if (env === "street_day") return "daylight";
  if (env === "historical_hall") {
    return /(siang|pagi|cerah|matahari)/.test(s) ? "daylight" : "warm_lamp";
  }
  if (env === "forest_mist") {
    if (/(siang|pagi|cerah|matahari|sore)/.test(s) || genre === "komedi" || genre === "science") return "daylight";
    if (mood === "cinema" && !/(malam|gelap|horor)/.test(s)) return "warm_lamp";
    return "moonlight";
  }
  if (env === "night_alley") return "moonlight";
  if (env === "modern_studio" || genre === "science" || mood === "studio") return "neon_cold";
  if (genre === "komedi") return "warm_lamp";
  if (mood === "horror") return action === "stalk_behind" ? "red_alert" : "neon_flicker";
  if (mood === "cinema") return "warm_lamp";
  return "warm_lamp";
}

function extractSignText(text: string): string | null {
  const explicit = text.match(/["“]([A-Z0-9][A-Z0-9\s\-!?.,]{3,26})["”]/);
  if (explicit) return explicit[1].trim();
  const tutup = text.match(/(tutup\s+sejak\s+\d{4})/i);
  if (tutup) return tutup[1].toUpperCase();
  const papan = text.match(/papan[^.,;\n]{0,24}?["“]([^"”]{3,26})["”]/i);
  if (papan) return papan[1].toUpperCase();
  return null;
}

function computeShotCamera(
  action: Story3DAction,
  shotSize: ShotSize,
  angle: CameraAngle,
  isPortrait: boolean,
  env: Story3DEnvironment = "indoor_room",
  isIndoor = true,
  isBarbershop = false,
): Story3DCameraTrack {
  const fovBoost = isPortrait ? 6 : 0;
  const isOpenOutdoor = env === "forest_mist" || env === "historical_hall";
  if (action === "walk_in") {
    const zBase = env === "forest_mist" ? 3.8 : 6.4;
    const zEnd = env === "forest_mist" ? 2.1 : 4.1;
    const lookZ = env === "forest_mist" ? 0.0 : 0.2;
    return {
      startPos: [1.05, 1.80, zBase],
      endPos: [0.65, 1.64, zEnd],
      startLook: [-0.20, 1.48, lookZ],
      endLook: [-0.28, 1.46, lookZ - 0.3],
      startFov: 48 + fovBoost,
      endFov: 44 + fovBoost,
    };
  }
  if (action === "gesture_invite") {
    return {
      startPos: [-0.95, 1.54, 1.95],
      endPos: [-0.75, 1.52, 1.20],
      startLook: [-0.72, 1.42, -0.95],
      endLook: [-0.70, 1.42, -0.95],
      startFov: 42 + fovBoost,
      endFov: 38 + fovBoost,
    };
  }
  if (action === "sit_chair") {
    if (isBarbershop) {
      return {
        startPos: [1.55, 1.58, -2.85],
        endPos: [1.28, 1.62, -2.42],
        startLook: [0.06, 1.38, -1.55],
        endLook: [0.04, 1.42, -1.55],
        startFov: 46 + fovBoost,
        endFov: 42 + fovBoost,
      };
    }
    // Natural conversation / seated drama / cafe / room camera
    return {
      startPos: [1.28, 1.52, -2.88],
      endPos: [0.92, 1.48, -2.62],
      startLook: [0.0, 1.26, -1.52],
      endLook: [0.0, 1.28, -1.52],
      startFov: 44 + fovBoost,
      endFov: 40 + fovBoost,
    };
  }
  if (action === "mirror_reveal") {
    return {
      startPos: [0.16, 1.60, -2.04],
      endPos: [0.04, 1.55, -2.52],
      startLook: [0.0, 1.46, -4.55],
      endLook: [0.0, 1.45, -4.55],
      startFov: 42 + fovBoost,
      endFov: 36 + fovBoost,
    };
  }
  if (action === "stalk_behind") {
    if (isIndoor) {
      return {
        startPos: [0.02, 1.50, -3.14],
        endPos: [0.02, 1.48, -2.90],
        startLook: [0.04, 1.42, -1.65],
        endLook: [0.04, 1.42, -1.65],
        startFov: 38 + fovBoost,
        endFov: 34 + fovBoost,
      };
    }
    return {
      startPos: [-0.26, 1.54, 1.48],
      endPos: [-0.08, 1.52, 1.95],
      startLook: [0.18, 1.44, 3.45],
      endLook: [0.22, 1.45, 3.55],
      startFov: 42 + fovBoost,
      endFov: 37 + fovBoost,
    };
  }
  if (action === "run_escape") {
    if (!isIndoor) {
      return {
        startPos: [1.65, 1.62, 4.65],
        endPos: [1.15, 1.56, 3.15],
        startLook: [0.0, 1.32, 2.55],
        endLook: [0.0, 1.32, 1.25],
        startFov: 50 + fovBoost,
        endFov: 46 + fovBoost,
      };
    }
    return {
      startPos: [1.52, 1.72, -2.52],
      endPos: [1.14, 1.62, -1.35],
      startLook: [-0.68, 1.24, -0.15],
      endLook: [-0.80, 1.24, 0.65],
      startFov: 50 + fovBoost,
      endFov: 46 + fovBoost,
    };
  }
  if (action === "inspect_phone") {
    if (isIndoor && !isOpenOutdoor) {
      return {
        startPos: [0.58, 1.52, -2.65],
        endPos: [0.42, 1.48, -2.42],
        startLook: [0.0, 1.38, -1.35],
        endLook: [0.0, 1.38, -1.35],
        startFov: 40 + fovBoost,
        endFov: 36 + fovBoost,
      };
    }
    return {
      startPos: [-0.34, 1.56, 1.44],
      endPos: [-0.14, 1.54, 1.90],
      startLook: [0.16, 1.44, 3.35],
      endLook: [0.18, 1.45, 3.45],
      startFov: 42 + fovBoost,
      endFov: 38 + fovBoost,
    };
  }
  if (action === "present_explain") {
    const stageZ = isOpenOutdoor ? 0.0 : isIndoor ? -1.35 : 2.65;
    const camZ = isIndoor && !isOpenOutdoor ? -2.92 : stageZ + 2.35;
    const endZ = isIndoor && !isOpenOutdoor ? -2.68 : stageZ + 2.05;
    return {
      startPos: [0.28, 1.52, camZ],
      endPos: [-0.12, 1.50, endZ],
      startLook: [0.0, 1.44, stageZ],
      endLook: [0.0, 1.46, stageZ],
      startFov: 44 + fovBoost,
      endFov: 40 + fovBoost,
    };
  }
  if (action === "celebrate_react" || action === "investigate") {
    const stageZ = isOpenOutdoor ? 0.0 : isIndoor ? -1.35 : 2.65;
    const camZ = isIndoor && !isOpenOutdoor ? -2.85 : stageZ + 2.15;
    const endZ = isIndoor && !isOpenOutdoor ? -2.55 : stageZ + 1.85;
    return {
      startPos: [action === "investigate" ? 0.68 : -0.35, 1.54, camZ],
      endPos: [action === "investigate" ? 0.42 : 0.25, 1.48, endZ],
      startLook: [0.0, 1.38, stageZ],
      endLook: [0.0, 1.42, stageZ],
      startFov: 43 + fovBoost,
      endFov: 38 + fovBoost,
    };
  }

  // Generic framing driven by ShotSize + CameraAngle for stand_talk / confront,
  // synchronized with story3dRuntime stageZ (avoiding z=0 wall collision and room bounds).
  const isForest = env === "forest_mist";
  const stageZ = isForest ? 0.0 : isIndoor ? -1.35 : 2.65;
  const distBySize: Record<ShotSize, number> = { WS: 3.8, MS: 2.6, MCU: 2.0, CU: 1.45, ECU: 1.15 };
  const d = distBySize[shotSize] ?? 2.4;
  const yOff = angle === "High" ? 2.12 : angle === "Low" ? 1.12 : 1.56;

  if (isIndoor && !isForest) {
    const dIndoor = clamp(d, 1.15, 1.68);
    const camX = clamp(angle === "Side 90" ? 1.42 : angle === "Rear 3/4" ? -0.92 : 0.36, -1.55, 1.55);
    const camZ =
      angle === "Rear 3/4"
        ? clamp(stageZ + 0.92, -0.62, -0.35)
        : clamp(stageZ - dIndoor, -3.08, -2.25);
    const endZ =
      angle === "Rear 3/4"
        ? clamp(stageZ + 0.78, -0.72, -0.45)
        : clamp(stageZ - dIndoor * 0.88, -2.96, -2.18);
    return {
      startPos: [camX, clamp(yOff, 1.12, 2.15), camZ],
      endPos: [camX * 0.74, clamp(yOff - 0.04, 1.10, 2.12), endZ],
      startLook: [0, 1.44, stageZ],
      endLook: [0, 1.46, stageZ],
      startFov: 44 + fovBoost,
      endFov: 40 + fovBoost,
    };
  }

  const xOff = clamp(angle === "Side 90" ? d * 0.72 : angle === "Rear 3/4" ? -d * 0.55 : 0.38, -2.2, 2.2);
  const zSign = angle === "Rear 3/4" ? -1 : 1;
  const rawStartZ = stageZ + zSign * d;
  const rawEndZ = stageZ + zSign * (d * 0.84);
  const startZ = !isForest && rawStartZ < 0.45 ? 0.55 : rawStartZ;
  const endZ = !isForest && rawEndZ < 0.45 ? 0.55 : rawEndZ;
  return {
    startPos: [xOff, yOff, startZ],
    endPos: [xOff * 0.72, yOff - 0.04, endZ],
    startLook: [0, 1.44, stageZ],
    endLook: [0, 1.46, stageZ],
    startFov: 44 + fovBoost,
    endFov: 40 + fovBoost,
  };
}

function buildShotSfx(
  action: Story3DAction,
  emotion: Story3DEmotion,
  prop: Story3DPropKind,
  start: number,
  dur: number,
  signText: string | null,
): Story3DSfxEvent[] {
  const sfx: Story3DSfxEvent[] = [];
  if (action === "walk_in") {
    for (let t = start + 0.45; t < start + dur - 0.4; t += 0.62) {
      sfx.push({ kind: "footstep", at: Number(t.toFixed(3)) });
    }
  } else if (action === "gesture_invite") {
    sfx.push({ kind: "door_creak", at: Number((start + 0.2).toFixed(3)) });
    if (prop === "scissors") {
      sfx.push({ kind: "snip", at: Number((start + dur * 0.42).toFixed(3)) });
      sfx.push({ kind: "snip", at: Number((start + dur * 0.72).toFixed(3)) });
    }
  } else if (action === "sit_chair") {
    if (prop === "scissors") {
      sfx.push({ kind: "snip", at: Number((start + dur * 0.25).toFixed(3)) });
      sfx.push({ kind: "snip", at: Number((start + dur * 0.55).toFixed(3)) });
      sfx.push({ kind: "snip", at: Number((start + dur * 0.82).toFixed(3)) });
    }
  } else if (action === "mirror_reveal") {
    sfx.push({ kind: "sting", at: Number((start + 0.18).toFixed(3)) });
    if (prop === "scissors") {
      sfx.push({ kind: "snip", at: Number((start + dur * 0.35).toFixed(3)) });
      sfx.push({ kind: "snip", at: Number((start + dur * 0.68).toFixed(3)) });
    }
  } else if (action === "run_escape") {
    sfx.push({ kind: "boom", at: Number((start + 0.25).toFixed(3)) });
    sfx.push({ kind: "door_bang", at: Number((start + dur * 0.42).toFixed(3)) });
    for (let t = start + dur * 0.48; t < start + dur - 0.2; t += 0.42) {
      sfx.push({ kind: "footstep", at: Number(t.toFixed(3)) });
    }
  } else if (action === "stalk_behind" || action === "inspect_phone") {
    if (emotion === "fear" || emotion === "shock" || emotion === "suspense") {
      sfx.push({ kind: "spark", at: Number((start + 0.12).toFixed(3)) });
    }
    if (prop === "scissors") {
      sfx.push({ kind: "snip", at: Number((start + dur - 0.38).toFixed(3)), intense: true });
    }
  }

  if (signText) {
    sfx.push({ kind: "boom", at: Number((start + 0.2).toFixed(3)) });
  }
  return sfx;
}

export function compileProjectToStory3DSpec(
  project: NmcProject,
  sb: StoryboardData,
  opts: Story3DCompileOptions = {},
): Story3DSpec {
  const aspect = sb.aspectRatio || "9:16";
  const isPortrait = aspect === "9:16";
  const width = isPortrait ? 1080 : 1920;
  const height = isPortrait ? 1920 : 1080;
  const fps = 30;
  const baseSec = clamp(opts.secPerShot ?? 3.6, 2.2, 8.0);

  const segments = getStoryboardSegments(sb);
  const orderedFrames = reindexStoryboardFrames(sb.frames ?? [], segments);
  const segById = new Map(segments.map((s) => [s.id, s]));
  const scopedFrames: StoryFrame[] = opts.segmentId
    ? orderedFrames.filter((f) => f.segmentId === opts.segmentId)
    : orderedFrames;

  const projectBlob = [
    project.name,
    sb.idea,
    sb.storySpine,
    sb.visualStyle,
    sb.scriptText,
    ...segments.map((s) => `${s.title} ${s.locationHint} ${s.scriptContent}`),
    ...scopedFrames.map((f) => `${f.title} ${f.sceneSummary} ${f.dialogue}`),
  ]
    .filter(Boolean)
    .join(" ");

  const activeGenre: StoryGenre = sb.genre || "umum";
  const genreRule = sb.genre && sb.genre !== "umum" ? getGenreRulebook(sb.genre) : null;
  const mood: Story3DMood =
    opts.mood && opts.mood !== "auto"
      ? opts.mood
      : genreRule
        ? genreRule.story3dMood
        : detectStoryMood(projectBlob);
  const weather: Story3DResolvedWeather =
    opts.weather && opts.weather !== "auto"
      ? opts.weather
      : genreRule && genreRule.story3dWeather !== "auto"
        ? genreRule.story3dWeather
        : detectStoryWeather(projectBlob, mood);
  const cast = buildDefaultCast(sb, mood);
  const allPropAssets = (sb.assets ?? []).filter((a) => a.category === "prop");
  const leadDefault = cast[0]?.id || "char_lead";
  const otherDefault = cast.length > 1 ? cast[1].id : null;

  // Fallback synthetic frames when a project has segments/script but no storyboard panels yet
  const sourceFrames: StoryFrame[] =
    scopedFrames.length > 0
      ? scopedFrames
      : segments.length > 0
        ? segments.map((seg, i) => ({
            id: `seg_shot_${i + 1}`,
            segmentId: seg.id,
            index: i + 1,
            title: seg.title,
            scriptExcerpt: seg.scriptContent,
            sceneSummary: `${seg.locationHint}. ${seg.scriptContent}`,
            dialogue: seg.scriptContent,
            shotSize: i === 0 ? "WS" : "MCU",
            cameraAngle: "Front",
            assetIds: [],
            sameLocationAsPrev: false,
            visualPrompt: seg.scriptContent,
            approved: true,
            candidates: [],
          }))
        : [
            {
              id: "shot_01",
              index: 1,
              title: project.name || "Pembuka",
              scriptExcerpt: sb.idea || sb.scriptText || "Adegan pembuka.",
              sceneSummary: sb.idea || sb.scriptText || "Adegan pembuka.",
              dialogue: sb.idea || "Adegan dimulai.",
              shotSize: "MS",
              cameraAngle: "Front",
              assetIds: [],
              sameLocationAsPrev: false,
              visualPrompt: sb.idea || "",
              approved: true,
              candidates: [],
            },
          ];

  const accentByGenre: Record<StoryGenre, string> = {
    science: "#38B6E8",
    komedi: "#F59E0B",
    horror: "#E86A35",
    history: "#D4A359",
    umum: "#E8A235",
  };
  const accentByMood: Record<Story3DMood, string> = {
    horror: "#E86A35",
    cinema: "#E8A235",
    action: "#E84C35",
    studio: "#38B6E8",
  };

  let cursor = 0;
  const shots: Story3DShot[] = [];
  let prevSign: string | null = null;

  for (let i = 0; i < sourceFrames.length; i++) {
    const fr = sourceFrames[i];
    const seg = fr.segmentId ? segById.get(fr.segmentId) : segments[0];
    const segIdx = seg?.index ?? 1;
    const segTitle = cleanText(seg?.title || fr.title || `Babak ${segIdx}`);
    const tag = `BABAK ${String(segIdx).padStart(2, "0")} · ${segTitle.slice(0, 34).toUpperCase()}`;

    const frameOwnText = `${fr.title} ${fr.sceneSummary} ${fr.narration || ""} ${fr.dialogue} ${fr.visualPrompt}`;
    const frameText = `${seg?.locationHint || ""} ${frameOwnText}`;
    const frameLower = frameText.toLowerCase();
    const spokenSample = cleanText(fr.dialogue || fr.narration || fr.sceneSummary);
    const wordCount = spokenSample.split(/\s+/).filter(Boolean).length;
    const minDur = fr.durationSec && Number.isFinite(fr.durationSec) ? clamp(fr.durationSec, 1.8, 8.0) : baseSec;
    const duration = Number(clamp(Math.max(minDur, 1.4 + wordCount * 0.19), 2.2, 8.0).toFixed(2));
    const start = Number(cursor.toFixed(3));
    const end = Number((cursor + duration).toFixed(3));
    cursor = end;

    const { env, isIndoor, isBarbershop } = inferEnvironment(frameOwnText, mood, activeGenre, seg?.locationHint || "");
    const linkedProps = allPropAssets.filter((p) => fr.assetIds.includes(p.id));
    const sceneProp = inferProp(frameText, linkedProps, isBarbershop);
    const action = inferAction(frameText, i, sourceFrames.length, isIndoor, sceneProp, mood, activeGenre);
    const emotion: Story3DEmotion = fr.emotion ? fr.emotion : inferEmotion(frameText, mood, action, activeGenre);
    const lighting = inferLighting(frameText, mood, env, action, activeGenre);
    const hasMirror = action === "mirror_reveal" || /(cermin|mirror|pantulan)/.test(frameLower);
    const hasCape =
      /(jubah cukur|kain cukur|\bcape\b|jubah)/.test(frameLower) ||
      (isBarbershop && (action === "sit_chair" || action === "mirror_reveal"));
    const signText: string | null =
      extractSignText(frameText) || (lighting === "dark_abandoned" && mood === "horror" ? prevSign || "TUTUP" : null);
    if (signText) prevSign = signText;
    const locationLabel = cleanText(seg?.locationHint || fr.title || project.name || "ADEGAN").slice(0, 28);

    // Resolve cast present in this shot (locked Character Anchor takes lead priority)
    const linkedChars = cast.filter((c) => fr.assetIds.includes(c.id));
    const anchorLinked = linkedChars.find((c) => c.isAnchor && c.role === "protagonist") ?? linkedChars.find((c) => c.isAnchor);
    const leadId = anchorLinked?.id || linkedChars[0]?.id || leadDefault;
    const otherId =
      linkedChars.find((c) => c.id !== leadId)?.id ||
      (action === "gesture_invite" || action === "sit_chair" || action === "stalk_behind" || action === "confront"
        ? otherDefault
        : null);

    // Carry anchor signatureProp cleanly when the scene text does not dictate another prop
    // (never inject scissors into non-barbershop stories!)
    const leadChar = cast.find((c) => c.id === leadId);
    const otherChar = otherId ? cast.find((c) => c.id === otherId) : undefined;
    let prop: Story3DPropKind = sceneProp;
    if (prop === "none") {
      const otherSig = otherChar?.signatureProp;
      const leadSig = leadChar?.signatureProp;
      if (
        otherSig &&
        (otherSig !== "scissors" || isBarbershop) &&
        (action === "gesture_invite" || action === "sit_chair" || action === "stalk_behind")
      ) {
        prop = otherSig;
      } else if (
        leadSig &&
        (leadSig !== "scissors" || isBarbershop) &&
        (action === "walk_in" || action === "stand_talk" || action === "confront" || action === "present_explain" || action === "investigate")
      ) {
        prop = leadSig;
      }
    }

    const explicitNarration = cleanText(fr.narration || "");
    const explicitDialogue = cleanText(fr.dialogue || "");
    const userSpeechOverride = opts.speechOverrides?.[fr.id];
    const explicitSpeaker = fr.speakerAssetId ? cast.find((c) => c.id === fr.speakerAssetId) : undefined;
    const derivedOverride: Story3DSpeechOverride | undefined =
      userSpeechOverride ??
      (explicitDialogue && explicitSpeaker
        ? { kind: "dialogue", speakerId: explicitSpeaker.id }
        : !explicitDialogue && explicitNarration
          ? { kind: "narration" }
          : undefined);
    const speech = classifySpeechLine({
      rawDialogue: explicitDialogue || explicitNarration || fr.scriptExcerpt || "",
      sceneSummary: `${fr.title}. ${fr.sceneSummary}`,
      cast,
      leadId,
      otherId,
      shotStart: start,
      shotEnd: end,
      override: derivedOverride,
    });

    const showPins = opts.showPins !== false;
    const pinTitle = cleanText(fr.title || segTitle).slice(0, 22).toUpperCase();
    const pinDetail =
      speech.kind === "dialogue"
        ? `${speech.speakerName} · Dialog`
        : signText
          ? signText
          : cleanText(fr.sceneSummary || seg?.locationHint || "Adegan 3D").slice(0, 32);

    const callout: Story3DCallout | null = showPins
      ? {
          anchor: signText ? "sign" : prop !== "none" && otherId ? "prop" : otherId ? "other" : "lead",
          num: String(i + 1).padStart(2, "0"),
          title: pinTitle || `ADEGAN ${String(i + 1).padStart(2, "0")}`,
          detail: pinDetail,
          side: i % 2 === 0 ? "left" : "right",
        }
      : null;

    shots.push({
      id: `shot_${String(i + 1).padStart(2, "0")}`,
      frameId: fr.id,
      index: i,
      segmentIndex: segIdx,
      tag,
      title: cleanText(fr.title || segTitle),
      start,
      end,
      duration,
      environment: env,
      isIndoor,
      isBarbershop,
      locationLabel,
      lighting,
      hasMirror,
      hasCape,
      signText,
      leadId,
      otherId,
      action,
      emotion,
      prop,
      shotSize: fr.shotSize || "MS",
      cameraAngle: fr.cameraAngle || "Front",
      camera: computeShotCamera(action, fr.shotSize || "MS", fr.cameraAngle || "Front", isPortrait, env, isIndoor, isBarbershop),
      speech,
      callout,
      sfx: buildShotSfx(action, emotion, prop, start, duration, signText),
    });
  }

  const totalDur = Number(Math.max(0.5, cursor).toFixed(3));
  const eyebrowByGenre: Record<StoryGenre, string> = {
    science: "SAINS & EDUKASI 3D · NMCGEN",
    komedi: "SKETSA KOMEDI 3D · NMCGEN",
    horror: "CERITA HOROR 3D · NMCGEN",
    history: "DOKUMENTER SEJARAH 3D · NMCGEN",
    umum: "FILM PENDEK 3D · NMCGEN",
  };
  const eyebrowByMood: Record<Story3DMood, string> = {
    horror: "CERITA HOROR 3D · NMCGEN",
    cinema: "FILM PENDEK 3D · NMCGEN",
    action: "THRILLER 3D · NMCGEN",
    studio: "NMCGEN STUDIO · 3D STORY",
  };

  const primaryAnchorStyle = cast.find((c) => c.isAnchor)?.modelStyle ?? cast[0]?.modelStyle;
  const visualStyleLower = (sb.visualStyle || "").toLowerCase();
  const inferredRenderStyle: CharacterAnchorModelStyle =
    primaryAnchorStyle && primaryAnchorStyle !== "stylized"
      ? primaryAnchorStyle
      : /(low[\s-]?poly|faceted|ps1|psx)/.test(visualStyleLower)
        ? "lowpoly"
        : /(voxel|blocky|minecraft)/.test(visualStyleLower)
          ? "voxel"
          : /(toon|cel[\s-]?shad|anime|manga|komik)/.test(visualStyleLower)
            ? "toon"
            : /(clay|stop[\s-]?motion|plastisin)/.test(visualStyleLower)
              ? "clay"
              : /(noir|monochrome|hitam putih)/.test(visualStyleLower)
                ? "noir"
                : primaryAnchorStyle || "stylized";

  const styledCast = cast.map((c) => ({
    ...c,
    modelStyle: c.modelStyle ?? inferredRenderStyle,
  }));

  return {
    version: 1,
    engine: "story3d",
    projectName: project.name || "nmcGen Story 3D",
    genre: activeGenre,
    eyebrow: genreRule ? eyebrowByGenre[activeGenre] : eyebrowByMood[mood],
    title: cleanText(project.name || "Proyek nmcGen"),
    width,
    height,
    fps,
    duration: totalDur,
    mood,
    weather,
    renderStyle: inferredRenderStyle,
    accent: genreRule ? accentByGenre[activeGenre] : accentByMood[mood],
    narratorVoice: opts.narratorVoice ?? "id-ID-ArdiNeural",
    showHeader: opts.showHeader !== false,
    showPins: opts.showPins !== false,
    showProgress: opts.showProgress !== false,
    showSubtitles: opts.showSubtitles !== false,
    audioVolume: clamp(opts.audioVolume ?? 0.88, 0.05, 1.2),
    customAudioFile: opts.customAudioFile ?? null,
    finalCutSec: mood === "horror" && totalDur >= 4.0 ? Number((totalDur - 0.35).toFixed(3)) : totalDur,
    cast: styledCast,
    shots,
  };
}

export function buildStory3DRenderPackZip(params: {
  spec: Story3DSpec;
  renderPyText: string;
  runtimeJsText: string;
  threeCoreBytes: Uint8Array;
  threeModuleBytes: Uint8Array;
}): Uint8Array {
  const { spec, renderPyText, runtimeJsText, threeCoreBytes, threeModuleBytes } = params;
  const slug =
    spec.projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "nmcgen-3d";

  const batScript = [
    "@echo off",
    "chcp 65001 >nul",
    'cd /d "%~dp0"',
    `python render_story3d_cdp.py --spec story3d.json --out "${slug}-3d-1080p.mp4" %*`,
    "echo.",
    "pause",
    "",
  ].join("\r\n");

  const cmdScript = [
    "#!/bin/bash",
    'cd "$(dirname "$0")"',
    `python3 ./render_story3d_cdp.py --spec story3d.json --out "${slug}-3d-1080p.mp4" "$@"`,
    'echo ""',
    'read -p "Tekan Enter untuk menutup..." _',
    "",
  ].join("\n");

  const readme = [
    `nmcGen Story3D Local MP4 Render Pack (${spec.projectName})`,
    "",
    "Render film animasi 3D penuh (Three.js + Narasi Indonesia Neural TTS + Lip-Sync Dialog + Foley) tanpa Veo/Flow:",
    "1. Ekstrak seluruh isi ZIP ini ke satu folder.",
    "2. Pastikan terpasang: Python 3 (pip install websockets numpy edge-tts), Google Chrome/Edge, dan FFmpeg.",
    "3. Windows: klik dua kali render_3d_mp4.bat",
    "   macOS/Linux: jalankan ./render_3d_mp4.command",
    `4. Hasil video tersimpan di "${slug}-3d-1080p.mp4" (${spec.width}x${spec.height}, ${spec.fps}fps, ${spec.duration.toFixed(1)} dtk).`,
    "",
    "Catatan: Baris bertipe 'narration' hanya dibacakan narator (mulut karakter tetap diam),",
    "sedangkan baris bertipe 'dialogue' menggerakkan lip-sync mulut karakter yang berbicara.",
    "",
  ].join("\n");

  const entries: ZipEntryInput[] = [
    { name: "story3d.json", data: JSON.stringify(spec, null, 2) + "\n" },
    { name: "render_story3d_cdp.py", data: renderPyText },
    { name: "story3d_runtime.mjs", data: runtimeJsText },
    { name: "vendor/three/three.core.js", data: threeCoreBytes },
    { name: "vendor/three/three.module.js", data: threeModuleBytes },
    { name: "render_3d_mp4.bat", data: batScript },
    { name: "render_3d_mp4.command", data: cmdScript },
    { name: "README_RENDER_3D.txt", data: readme },
  ];
  return buildZip(entries);
}
