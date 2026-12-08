import type {
  AspectRatio,
  CanvasNode,
  NmcProject,
  NodeKind,
  PlatformPreset,
  ProviderProfile,
  RuntimeStatus,
} from "./types.ts";

export const uid = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export const DEFAULT_EXTENSION_IMAGE_ID = "default-gemini-web-extension";
export const DEFAULT_FLOW_EXTENSION_ID = "default-flow-web-extension";
export const DEFAULT_CLOUDFLARE_ID = "default-cloudflare-ai";
export const DEFAULT_GEMINI_ID = "default-gemini";
export const DEFAULT_OPENAI_ID = "default-openai";
export const DEFAULT_ANTHROPIC_ID = "default-anthropic";
export const DEFAULT_OLLAMA_ID = "default-ollama";

export function isBrowserExtensionImageKind(kind: ProviderProfile["kind"] | undefined): boolean {
  return kind === "GeminiWebExtension" || kind === "FlowWebExtension";
}

export function imageRefStyleForProvider(kind: ProviderProfile["kind"] | undefined): "flux2" | "natural" {
  return kind === "CloudflareAI" ? "flux2" : "natural";
}

export function formatImageProviderLabel(profile: Pick<ProviderProfile, "kind" | "name">): string {
  if (profile.kind === "FlowWebExtension") return "Google Flow (Nano Banana)";
  if (profile.kind === "GeminiWebExtension") return "Gemini Web Extension";
  return profile.name;
}

export function hasServerImageKeyForKind(
  kind: ProviderProfile["kind"] | undefined,
  serverKeys?: RuntimeStatus["serverKeys"] | null,
): boolean {
  if (!serverKeys) return false;
  if (kind === "Gemini") return Boolean(serverKeys.geminiImage || serverKeys.gemini);
  if (kind === "OpenAI") return Boolean(serverKeys.openai);
  return false;
}

export function hasServerTextKeyForKind(
  kind: ProviderProfile["kind"] | undefined,
  serverKeys?: RuntimeStatus["serverKeys"] | null,
): boolean {
  if (!serverKeys) return false;
  if (kind === "Gemini") return Boolean(serverKeys.gemini);
  if (kind === "CloudflareAI") return Boolean(serverKeys.cloudflareAi);
  if (kind === "OpenAI") return Boolean(serverKeys.openai);
  return false;
}

export function resolveActiveTextProfileId(params: {
  profiles: ProviderProfile[];
  textProfileId: string;
  hasBrowserKey: (profileId: string) => boolean;
  serverKeys?: RuntimeStatus["serverKeys"] | null;
}): string {
  const hasGeminiKey =
    params.hasBrowserKey(DEFAULT_GEMINI_ID) || Boolean(params.serverKeys?.gemini);
  const preferredGeminiDefault = hasGeminiKey ? DEFAULT_GEMINI_ID : DEFAULT_EXTENSION_IMAGE_ID;

  const activeTextProf = params.profiles.find((p) => p.id === params.textProfileId);
  if (!activeTextProf || activeTextProf.kind === "FlowWebExtension") {
    return preferredGeminiDefault;
  }
  if (activeTextProf.kind === "GeminiWebExtension") {
    // If the user hasn't explicitly switched away and a Gemini API key is configured, prefer faster Gemini API.
    return activeTextProf.id;
  }
  if (activeTextProf.kind === "CloudflareAI" || activeTextProf.kind === "OpenAICompatible") {
    return activeTextProf.id;
  }
  if (params.hasBrowserKey(activeTextProf.id)) {
    return activeTextProf.id;
  }
  // Preserve server-key candidates until runtime status confirms whether server env keys exist.
  if (!params.serverKeys) {
    return activeTextProf.id;
  }
  return hasServerTextKeyForKind(activeTextProf.kind, params.serverKeys)
    ? activeTextProf.id
    : DEFAULT_EXTENSION_IMAGE_ID;
}

export function resolveActiveImageProfileId(params: {
  profiles: ProviderProfile[];
  imageProfileId: string;
  hasBrowserKey: (profileId: string) => boolean;
  serverKeys?: RuntimeStatus["serverKeys"] | null;
}): string {
  const activeImgProf = params.profiles.find((p) => p.id === params.imageProfileId);
  if (!activeImgProf || activeImgProf.kind === "CloudflareAI" || activeImgProf.kind === "Anthropic") {
    return DEFAULT_FLOW_EXTENSION_ID;
  }
  if (isBrowserExtensionImageKind(activeImgProf.kind) || activeImgProf.kind === "OpenAICompatible") {
    return activeImgProf.id;
  }
  if (params.hasBrowserKey(activeImgProf.id)) {
    return activeImgProf.id;
  }
  // Preserve server-key candidates until runtime status confirms whether server env keys exist.
  if (!params.serverKeys) {
    return activeImgProf.id;
  }
  return hasServerImageKeyForKind(activeImgProf.kind, params.serverKeys)
    ? activeImgProf.id
    : DEFAULT_FLOW_EXTENSION_ID;
}

export function isTrustedExtensionBridgeEvent(params: {
  isSameWindow: boolean;
  eventOrigin: string;
  pageOrigin: string;
}): boolean {
  if (!params.isSameWindow) return false;
  if (params.pageOrigin && params.pageOrigin !== "null" && params.eventOrigin) {
    return params.eventOrigin === params.pageOrigin;
  }
  return true;
}

export const STALE_BRIDGE_RECOVERY_MESSAGE =
  "Koneksi ekstensi terputus setelah ekstensi diperbarui/di-reload di Orion/Chrome. Tutup atau Refresh halaman nmcGen ini (dan tab Google Flow/Gemini), lalu ulangi.";

export function isStaleBridgeContextError(text: string | undefined, code?: string): boolean {
  if (code === "CONTEXT_INVALIDATED") return true;
  return /ext\.runtime\.sendMessage|runtime\.sendMessage|runtime\.connect|Extension context invalidated|CONTEXT_INVALIDATED|undefined is not an object \(evaluating '[^']*runtime/i.test(
    String(text || ""),
  );
}

export interface VisualStylePreset {
  id: string;
  label: string;
  summary: string;
  prompt: string;
}

export const VISUAL_STYLE_PRESETS: VisualStylePreset[] = [
  {
    id: "cinematic-35mm",
    label: "Sinematik Realistis (Film 35mm)",
    summary: "Live-action realistis, depth of field dangkal, cahaya hangat alami",
    prompt:
      "Cinematic realistic live-action 35mm film, natural skin texture, shallow depth of field, warm practical lighting, subtle film grain",
  },
  {
    id: "anime-modern",
    label: "Anime Modern (Cel-Shaded)",
    summary: "Garis bersih, pencahayaan atmosferik, ekspresi dramatis",
    prompt:
      "Modern high-budget Japanese anime, crisp clean lineart, vibrant cel shading, atmospheric light rays, expressive character acting",
  },
  {
    id: "editorial-explainer",
    label: "Ilustrasi Editorial / Sains Modern",
    summary: "Ilustrasi sinematik bersih, warna kontras tegas, dan visual objek sangat terbaca",
    prompt:
      "Crisp modern editorial cinematic illustration, vibrant clean color palette, sharp readable visual storytelling, expressive characters, clean dramatic lighting",
  },
  {
    id: "neo-noir",
    label: "Neo-Noir Malam",
    summary: "Kontras tinggi, pantulan aspal basah, cahaya amber & bayangan dalam",
    prompt:
      "High-contrast neo-noir night cinematography, wet street reflections, moody amber and deep shadow key light, anamorphic lens",
  },
  {
    id: "webtoon-comic",
    label: "Komik / Webtoon Clean Line",
    summary: "Ilustrasi digital bersih dengan tinta tegas & rim light",
    prompt:
      "Clean digital webtoon comic illustration, crisp ink outlines, editorial color blocks with focused rim lighting",
  },
  {
    id: "documentary",
    label: "Dokumenter Natural Handheld",
    summary: "Cahaya natural tanpa polesan studio, nuansa kamera genggam",
    prompt:
      "Naturalistic documentary cinematography, authentic overcast daylight, unpolished real-world wardrobe, subtle handheld camera feel",
  },
  {
    id: "retro-90s",
    label: "Vintage Retro 90-an",
    summary: "Palet analog Kodak, halation lembut, butiran film nostalgia",
    prompt:
      "1990s analog cinema aesthetic, Kodak Portra color palette, soft highlight halation, nostalgic warm film grain",
  },
  {
    id: "watercolor-warm",
    label: "Ilustrasi Cat Air Hangat",
    summary: "Sapuan kuas organik, suasana buku cerita golden hour",
    prompt:
      "Hand-painted warm watercolor and gouache illustration, gentle organic brushwork, storybook golden-hour color palette",
  },
  {
    id: "cutaway-diorama",
    label: "Diorama Cutaway / Penampang (POV Explainer)",
    summary: "Penampang arsitektur & mekanisme bersih bergaya Mildly Elsewhere, cahaya studio hangat",
    prompt:
      "Clean architectural cutaway diorama visualization, tactile miniature cross-section engineering aesthetic, crisp readable materials (soil, stone, wood, brass, water), soft natural studio daylight, smooth subtle depth of field",
  },
  {
    id: "stop-motion-wood",
    label: "Stop-Motion Kayu & Claymation (POV Series)",
    summary: "Boneka karakter tanah liat claymation, set kayu pahat & wol bergaya Laika / Aardman, lampu tungsten dramatis",
    prompt:
      "Handcrafted claymation and stop-motion puppet animation (Laika / Aardman style), sculpted matte plasticine clay character figurines with handmade clay faces and subtle fingerprint texture, carved matte wood miniature sets, knit wool miniature outfits, dramatic warm practical tungsten lamp against deep atmospheric shadows",
  },
  {
    id: "isometric-miniature",
    label: "Miniatur Isometrik / Tilt-Shift",
    summary: "Skala kota, ekonomi, bisnis & sejarah dalam sudut miniatur isometrik tajam",
    prompt:
      "Crisp isometric tilt-shift miniature world diorama, tactile handcrafted architecture and tiny moving elements, clean daylight key lighting, ultra-readable visual systems storytelling, subtle miniature lens bokeh",
  },
  {
    id: "macro-science",
    label: "Macro Sains & Penampang Anatomi",
    summary: "Visual mikroskopis tubuh manusia, kimia & fisika super bersih dan menggugah",
    prompt:
      "Ultra-clean macro scientific visualization and anatomical cross-section, luminous translucent organic and physical textures, crisp studio rim lighting, high-readability microscopic and systemic detail",
  },
];

export const DEFAULT_VISUAL_STYLE = VISUAL_STYLE_PRESETS[0].prompt;

export type VisualMediumCategory = "clay-stopmotion" | "miniature-diorama" | "illustrated-2d" | "live-action";

const CLAY_STOPMOTION_STYLE_RE =
  /\b(clay|claymation|plasticine|tanah\s*liat|stop[- ]?motion|puppet|figurine|laika|aardman)\b/i;
const ILLUSTRATED_2D_STYLE_RE =
  /\b(anime|cel[- ]?shad|comic|webtoon|editorial|illustration|watercolor|gouache|2d|lineart|hand[- ]?painted)\b/i;
const MINIATURE_DIORAMA_STYLE_RE =
  /\b(diorama|cutaway|miniature|isometric|tilt[- ]?shift)\b/i;

/** Classifies a project's visualStyle into its rendering medium so prompts lock characters strictly in that medium. */
export function detectVisualMedium(visualStyle?: string): VisualMediumCategory {
  const text = (visualStyle || "").trim();
  if (!text) return "live-action";
  if (CLAY_STOPMOTION_STYLE_RE.test(text)) return "clay-stopmotion";
  if (ILLUSTRATED_2D_STYLE_RE.test(text)) return "illustrated-2d";
  if (MINIATURE_DIORAMA_STYLE_RE.test(text)) return "miniature-diorama";
  return "live-action";
}

/**
 * Adapts character descriptions for claymation / stop-motion projects so realistic human skin/actor cues
 * never hijack Nano Banana or Veo into generating normal live-action human models.
 */
export function adaptCharacterDescForMedium(desc: string, visualStyle?: string): string {
  const cleanDesc = (desc || "").trim();
  if (!cleanDesc) return "";
  if (detectVisualMedium(visualStyle) !== "clay-stopmotion") return cleanDesc;
  const adapted = cleanDesc
    .replace(
      /\b(warm\s+indonesian\s+tan|deep\s+warm\s+brown\s+indonesian|fair\s+pale|weathered\s+gaunt\s+aged|natural|realistic)\s+skin\b/gi,
      "$1 matte sculpted clay surface",
    )
    .replace(/\bskin\s+tone\b/gi, "matte clay tone")
    .replace(/\bskin\b/gi, "matte clay surface")
    .replace(
      /\b(young\s+adult|older\s+elderly|adult)\s+(man|woman|person|guy|girl|boy|male|female)\b/gi,
      "sculpted claymation puppet figurine ($1 $2)",
    )
    .replace(/\b(photorealistic|live[- ]?action|real\s+human)\b/gi, "handcrafted matte claymation puppet");
  if (CLAY_STOPMOTION_STYLE_RE.test(adapted)) return adapted;
  return `handcrafted matte plasticine clay puppet figurine, ${adapted}`;
}

export function matchVisualStylePreset(styleText: string): string {
  const clean = styleText.trim();
  const found = VISUAL_STYLE_PRESETS.find((preset) => preset.prompt === clean);
  if (found) return found.id;
  if (/^Handcrafted Laika-inspired stop-motion miniature aesthetic/i.test(clean)) {
    return "stop-motion-wood";
  }
  return "custom";
}

export const defaultProfiles = (): ProviderProfile[] => [
  {
    id: DEFAULT_FLOW_EXTENSION_ID,
    name: "Google Flow Extension (Nano Banana)",
    kind: "FlowWebExtension",
    baseUrl: "chrome-extension://gemini-image-bridge/flow",
    textModel: "",
    imageModel: "nano-banana-2-lite",
    timeoutSecs: 180,
    autoModel: false,
  },
  {
    id: DEFAULT_EXTENSION_IMAGE_ID,
    name: "Gemini Web Extension (Teks & Gambar · Tanpa API Key)",
    kind: "GeminiWebExtension",
    baseUrl: "chrome-extension://gemini-image-bridge",
    textModel: "gemini-web",
    imageModel: "gemini-web",
    timeoutSecs: 180,
    autoModel: false,
  },
  {
    id: DEFAULT_GEMINI_ID,
    name: "Gemini API",
    kind: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    textModel: "",
    imageModel: "",
    timeoutSecs: 180,
    autoModel: true,
  },
  {
    id: DEFAULT_CLOUDFLARE_ID,
    name: "Cloudflare Workers AI (Cadangan Teks)",
    kind: "CloudflareAI",
    baseUrl: "https://api.cloudflare.com/client/v4",
    textModel: "",
    imageModel: "",
    timeoutSecs: 180,
    autoModel: true,
  },
  {
    id: DEFAULT_OPENAI_ID,
    name: "OpenAI",
    kind: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    textModel: "",
    imageModel: "",
    timeoutSecs: 180,
    autoModel: true,
  },
  {
    id: DEFAULT_ANTHROPIC_ID,
    name: "Anthropic",
    kind: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    textModel: "",
    imageModel: "",
    timeoutSecs: 180,
    autoModel: true,
  },
  {
    id: DEFAULT_OLLAMA_ID,
    name: "Ollama / OpenAI Lokal",
    kind: "OpenAICompatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    textModel: "",
    imageModel: "",
    timeoutSecs: 180,
    autoModel: true,
  },
];

export const NODE_META: Record<
  NodeKind,
  {
    label: string;
    stage: string;
    stageOrder: number;
    hasInput: boolean;
    hasOutput: boolean;
    allowedTargets: NodeKind[];
    hint: string;
  }
> = {
  script: {
    label: "Naskah & Beat",
    stage: "01 Naskah",
    stageOrder: 1,
    hasInput: false,
    hasOutput: true,
    allowedTargets: ["asset", "segment"],
    hint: "Premis, gaya visual, naskah AI, dan beat",
  },
  asset: {
    label: "Aset & Lock",
    stage: "02 Aset",
    stageOrder: 2,
    hasInput: true,
    hasOutput: true,
    allowedTargets: ["segment"],
    hint: "Karakter 4-view, lokasi kosong, atau prop",
  },
  segment: {
    label: "Segmen Video",
    stage: "03 Segmen",
    stageOrder: 3,
    hasInput: true,
    hasOutput: true,
    allowedTargets: ["assembly"],
    hint: "Prompt mandiri, Google Flow, kamera, media",
  },
  audio: {
    label: "Audio / BGM",
    stage: "03 Audio",
    stageOrder: 3,
    hasInput: false,
    hasOutput: true,
    allowedTargets: ["assembly"],
    hint: "VO, musik latar, atau ambient hujan",
  },
  assembly: {
    label: "Timeline & Check",
    stage: "04 Rakit",
    stageOrder: 4,
    hasInput: true,
    hasOutput: true,
    allowedTargets: ["export"],
    hint: "Validasi kontinuitas, SRT/ASS, loudness",
  },
  export: {
    label: "Render & Flow",
    stage: "05 Ekspor",
    stageOrder: 5,
    hasInput: true,
    hasOutput: false,
    allowedTargets: [],
    hint: "FFmpeg lokal, Draft CapCut, atau Google Flow",
  },
};

export function canConnect(sourceKind: NodeKind, targetKind: NodeKind): boolean {
  return NODE_META[sourceKind].allowedTargets.includes(targetKind);
}

export function resolutionFor(aspect: AspectRatio): { width: number; height: number } {
  return aspect === "9:16" ? { width: 1080, height: 1920 } : { width: 1280, height: 720 };
}

export function createDefaultNode(kind: NodeKind, x: number, y: number, index = 1): CanvasNode {
  const id = uid();
  switch (kind) {
    case "script":
      return {
        id,
        kind,
        title: "Naskah Utama",
        x,
        y,
        data: {
          kind: "script",
          premise: "",
          scriptText: "",
          aspectRatio: "16:9",
          maxSegmentSec: 8,
          targetSegments: 5,
          visualStyle: DEFAULT_VISUAL_STYLE,
          beats: [],
        },
      };
    case "asset":
      return {
        id,
        kind,
        title: `Aset ${index}`,
        x,
        y,
        data: {
          kind: "asset",
          tag: `@Aset${index}`,
          category: "character",
          lockPrompt: "",
        },
      };
    case "segment":
      return {
        id,
        kind,
        title: `Segmen G0${index}`,
        x,
        y,
        data: {
          kind: "segment",
          code: `G0${index}`,
          durationSec: 6,
          shotSize: "MS",
          cameraAngle: "Front",
          cameraMotion: "Push-In",
          timelineText: "",
          dialogue: "",
          continuityLock: "",
          candidates: [],
        },
      };
    case "audio":
      return {
        id,
        kind,
        title: "Audio Ambient",
        x,
        y,
        data: {
          kind: "audio",
          role: "ambient",
          volume: 0.14,
          startSec: 0,
          sourceMode: "ambient-rain",
        },
      };
    case "assembly":
      return {
        id,
        kind,
        title: "Timeline & Check",
        x,
        y,
        data: {
          kind: "assembly",
          fps: 24,
          targetLufs: -14,
          burnSubtitles: true,
          fadeOutSec: 1.0,
        },
      };
    case "export":
      return {
        id,
        kind,
        title: "Output Hybrid",
        x,
        y,
        data: {
          kind: "export",
          platform: "google-flow",
          capcutDraftsDir: "",
        },
      };
  }
}

export function createEmptyProject(name = "Proyek Baru"): NmcProject {
  return {
    schemaVersion: 1,
    id: uid(),
    name,
    updatedAt: Date.now(),
    viewport: { x: 48, y: 48, zoom: 0.92 },
    nodes: [],
    edges: [],
  };
}

export function createStarterProject(
  name = "Proyek Baru",
  options: {
    aspectRatio?: AspectRatio;
    visualStyle?: string;
    premise?: string;
    maxSegmentSec?: number;
    platform?: PlatformPreset;
  } = {},
): NmcProject {
  const scriptNode = createDefaultNode("script", 40, 120, 1);
  if (scriptNode.data.kind === "script") {
    scriptNode.data = {
      ...scriptNode.data,
      aspectRatio: options.aspectRatio ?? "16:9",
      visualStyle: options.visualStyle?.trim() || DEFAULT_VISUAL_STYLE,
      premise: options.premise ?? "",
      maxSegmentSec: options.maxSegmentSec ?? 8,
    };
  }
  const asmNode = createDefaultNode("assembly", 780, 120, 1);
  const expNode = createDefaultNode("export", 1120, 120, 1);
  if (expNode.data.kind === "export") {
    expNode.data = {
      ...expNode.data,
      platform:
        options.platform ??
        ((options.maxSegmentSec ?? 8) === 8
          ? "google-flow"
          : options.aspectRatio === "9:16"
            ? "reels"
            : "youtube"),
    };
  }

  return {
    schemaVersion: 1,
    id: uid(),
    name: name.trim() || "Proyek Baru",
    updatedAt: Date.now(),
    viewport: { x: 36, y: 40, zoom: 0.88 },
    nodes: [scriptNode, asmNode, expNode],
    edges: [{ id: uid(), source: asmNode.id, target: expNode.id }],
  };
}
