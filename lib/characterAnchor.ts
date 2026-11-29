// Reusable Character Anchor studio helpers & cross-project library for nmcGen.
// Pure functions (no TS enums) so Node type-stripping tests run natively.

import type {
  CharacterAnchorAccessory,
  CharacterAnchorAge,
  CharacterAnchorBodyBuild,
  CharacterAnchorGender,
  CharacterAnchorHairStyle,
  CharacterAnchorJacket,
  CharacterAnchorModelStyle,
  CharacterAnchorProfile,
  CharacterAnchorProp,
  CharacterAnchorRole,
  CharacterAnchorSkin,
  StoryAsset,
} from "./types.ts";

export interface SavedCharacterAnchor {
  id: string;
  name: string;
  roleInScript: string;
  profile: CharacterAnchorProfile;
  visualDesc: string;
  previewDataUrl?: string;
  updatedAt: number;
}

export interface CharacterAnchorPreset {
  id: string;
  label: string;
  summary: string;
  defaultName: string;
  defaultRoleText: string;
  profile: CharacterAnchorProfile;
}

export const ANCHOR_STORAGE_KEY = "nmcgen.characterAnchors.v1";

export const CHARACTER_ANCHOR_PRESETS: CharacterAnchorPreset[] = [
  {
    id: "pemuda_protagonis",
    label: "Pemuda Protagonis",
    summary: "Tokoh utama pria muda berjaket denim dengan rambut swept rapi.",
    defaultName: "Raka",
    defaultRoleText: "Tokoh utama pemuda pemberani dengan jaket denim biru gelap.",
    profile: {
      role: "protagonist",
      gender: "male",
      ageGroup: "young",
      skinTone: "warm",
      hairStyle: "swept",
      hairColor: "#101318",
      shirtColor: "#1a2e46",
      pantsColor: "#11151b",
      jacketStyle: "denim",
      scale: 1.0,
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "-2Hz",
      voiceRate: "+8%",
      signatureProp: "phone",
      distinctiveNotes: "jaket denim biru tua dengan kaos dalam abu gelap",
    },
  },
  {
    id: "wanita_protagonis",
    label: "Wanita Protagonis",
    summary: "Tokoh utama wanita berambut panjang dengan palet hangat natural.",
    defaultName: "Sari",
    defaultRoleText: "Tokoh utama wanita muda yang cerdas dan ekspresif.",
    profile: {
      role: "protagonist",
      gender: "female",
      ageGroup: "young",
      skinTone: "warm",
      hairStyle: "long",
      hairColor: "#161210",
      shirtColor: "#5c2530",
      pantsColor: "#14171d",
      jacketStyle: "hoodie",
      scale: 0.95,
      voiceId: "id-ID-GadisNeural",
      voicePitch: "+0Hz",
      voiceRate: "+6%",
      signatureProp: "flashlight",
      distinctiveNotes: "rambut hitam panjang terurai, hoodie merah marun",
    },
  },
  {
    id: "sesepuh_misterius",
    label: "Sesepuh / Tukang Cukur",
    summary: "Tokoh pria tua beruban berkemeja kancing klasik + saku sisir.",
    defaultName: "Pak Tarno",
    defaultRoleText: "Pria tua misterius beruban dengan kemeja putih lusuh dan suara berat.",
    profile: {
      role: "antagonist",
      gender: "male",
      ageGroup: "elder",
      skinTone: "elder",
      hairStyle: "elder",
      hairColor: "#80868a",
      shirtColor: "#cbc3b0",
      pantsColor: "#11151b",
      jacketStyle: "shirt",
      scale: 1.04,
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "-16Hz",
      voiceRate: "+2%",
      signatureProp: "scissors",
      distinctiveNotes: "rambut uban disisir rapi, kemeja linen krem berkancing dengan saku dada",
    },
  },
  {
    id: "sosok_bayangan",
    label: "Sosok Bayangan Horor",
    summary: "Entitas gelap berjubah dengan sepasang mata menyala tipis untuk adegan teror.",
    defaultName: "Sosok Bayangan",
    defaultRoleText: "Entitas bayangan hitam tinggi yang berbisik di kegelapan.",
    profile: {
      role: "shadow",
      gender: "entity",
      ageGroup: "adult",
      skinTone: "shadow",
      hairStyle: "shadow",
      hairColor: "#050608",
      shirtColor: "#050608",
      pantsColor: "#040507",
      jacketStyle: "cloak",
      scale: 1.07,
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "-22Hz",
      voiceRate: "+0%",
      signatureProp: "scissors",
      distinctiveNotes: "siluet jubah hitam pekat, tatapan mata menyala redup di kegelapan",
    },
  },
  {
    id: "detektif_aksi",
    label: "Detektif / Aksi",
    summary: "Tokoh investigasi dewasa berjaket gelap dengan senter/lentera.",
    defaultName: "Bima",
    defaultRoleText: "Detektif lapangan tenang dengan jaket gelap dan senter.",
    profile: {
      role: "protagonist",
      gender: "male",
      ageGroup: "adult",
      skinTone: "tan",
      hairStyle: "short",
      hairColor: "#181615",
      shirtColor: "#24342d",
      pantsColor: "#101318",
      jacketStyle: "denim",
      scale: 1.02,
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "-6Hz",
      voiceRate: "+6%",
      signatureProp: "lantern",
      distinctiveNotes: "rambut cepak rapi, jaket lapangan hijau zaitun gelap",
    },
  },
  {
    id: "host_studio",
    label: "Host / Edukasi Studio",
    summary: "Pembawa cerita modern untuk video penjelasan atau dokumenter.",
    defaultName: "Nadia",
    defaultRoleText: "Pembawa acara studio yang ramah dan komunikatif.",
    profile: {
      role: "protagonist",
      gender: "female",
      ageGroup: "adult",
      skinTone: "warm",
      hairStyle: "swept",
      hairColor: "#201713",
      shirtColor: "#25405c",
      pantsColor: "#151922",
      jacketStyle: "shirt",
      scale: 0.96,
      voiceId: "id-ID-GadisNeural",
      voicePitch: "+1Hz",
      voiceRate: "+8%",
      signatureProp: "book",
      distinctiveNotes: "kemeja biru navy modern rapi, pembawaan tenang dan jelas",
      personality: "penasaran, analitis, ramah, dan selalu antusias menjelaskan fakta unik",
      speechStyle: "lugas, runtut, suka memakai analogi benda sehari-hari",
      signatureGestures: "mengangkat satu alis saat melontarkan pertanyaan dan menunjuk objek penjelasan",
    },
  },
  {
    id: "komedi_ekspresif",
    label: "Tokoh Komedi Ekspresif",
    summary: "Tokoh komedi sehari-hari yang percaya diri tapi gampang panik dan salah paham.",
    defaultName: "Budi",
    defaultRoleText: "Tokoh komedi sok tahu yang sering salah paham tapi polos.",
    profile: {
      role: "protagonist",
      gender: "male",
      ageGroup: "young",
      skinTone: "warm",
      hairStyle: "short",
      hairColor: "#171412",
      shirtColor: "#d97706",
      pantsColor: "#1e293b",
      jacketStyle: "hoodie",
      scale: 0.98,
      modelStyle: "toon",
      bodyBuild: "standard",
      accessory: "cap",
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "+3Hz",
      voiceRate: "+12%",
      signatureProp: "cup",
      distinctiveNotes: "hoodie mustard cerah dan topi cap terbalik/rapi, ekspresi wajah sangat hidup",
      personality: "terlalu percaya diri di awal, gampang kaget, ekspresif dan dramatis",
      speechStyle: "ceplas-ceplos, kalimat pendek cepat, sering melontarkan respons spontan",
      signatureGestures: "kedua tangan terangkat saat panik atau menatap datar kamera saat sadar salah",
    },
  },
  {
    id: "sejarawan_history",
    label: "Sejarawan / Tokoh Klasik",
    summary: "Pembawa kisah sejarah berwibawa dengan kemeja klasik dan buku catatan era lama.",
    defaultName: "Wira",
    defaultRoleText: "Pencerita dan peneliti sejarah yang tenang, tajam, dan teliti.",
    profile: {
      role: "protagonist",
      gender: "male",
      ageGroup: "adult",
      skinTone: "tan",
      hairStyle: "swept",
      hairColor: "#1f1a17",
      shirtColor: "#5c4632",
      pantsColor: "#1b1815",
      jacketStyle: "shirt",
      scale: 1.02,
      modelStyle: "stylized",
      bodyBuild: "standard",
      accessory: "glasses",
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "-8Hz",
      voiceRate: "+4%",
      signatureProp: "book",
      distinctiveNotes: "kemeja cokelat tua klasik berkancing, kacamata bingkai tipis, aura dokumenter",
      personality: "berwibawa, teliti, reflektif, menghargai detail zaman",
      speechStyle: "tenang, ritmis, kalimat berkelas dokumenter sejarah",
      signatureGestures: "membuka catatan tua perlahan dan memandang jauh ke arah bangunan bersejarah",
    },
  },
  {
    id: "petualang_lowpoly",
    label: "3D Low-Poly",
    summary: "Karakter poligon datar (faceted low-poly) bergaya indie game 3D dengan topi.",
    defaultName: "Arga",
    defaultRoleText: "Petualang low-poly 3D dengan jaket lapangan dan topi gelap.",
    profile: {
      role: "protagonist",
      gender: "male",
      ageGroup: "young",
      skinTone: "warm",
      hairStyle: "short",
      hairColor: "#1a1714",
      shirtColor: "#c2572b",
      pantsColor: "#1b2430",
      jacketStyle: "denim",
      scale: 1.0,
      modelStyle: "lowpoly",
      bodyBuild: "athletic",
      accessory: "cap",
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "-2Hz",
      voiceRate: "+8%",
      signatureProp: "flashlight",
      distinctiveNotes: "gaya 3D low-poly faceted tegas dengan jaket oranye terakota",
    },
  },
  {
    id: "karakter_voxel",
    label: "3D Voxel / Blocky",
    summary: "Karakter kotak kubik bergaya voxel 3D dengan kacamata modern.",
    defaultName: "Kiko",
    defaultRoleText: "Tokoh voxel 3D berkacamata dengan hoodie biru elektrik.",
    profile: {
      role: "protagonist",
      gender: "male",
      ageGroup: "young",
      skinTone: "warm",
      hairStyle: "swept",
      hairColor: "#161a22",
      shirtColor: "#2563a8",
      pantsColor: "#161b24",
      jacketStyle: "hoodie",
      scale: 1.0,
      modelStyle: "voxel",
      bodyBuild: "standard",
      accessory: "glasses",
      voiceId: "id-ID-ArdiNeural",
      voicePitch: "+0Hz",
      voiceRate: "+8%",
      signatureProp: "phone",
      distinctiveNotes: "siluet kotak blocky 3D voxel rapi dengan kacamata gelap",
    },
  },
  {
    id: "chibi_toon",
    label: "3D Toon Chibi",
    summary: "Karakter 3D cel-shaded garis tinta anime dengan proporsi chibi ekspresif.",
    defaultName: "Mika",
    defaultRoleText: "Tokoh 3D toon chibi cel-shaded dengan syal hangat.",
    profile: {
      role: "protagonist",
      gender: "female",
      ageGroup: "young",
      skinTone: "pale",
      hairStyle: "long",
      hairColor: "#2a1a35",
      shirtColor: "#a8364e",
      pantsColor: "#1a1d28",
      jacketStyle: "hoodie",
      scale: 0.96,
      modelStyle: "toon",
      bodyBuild: "chibi",
      accessory: "scarf",
      voiceId: "id-ID-GadisNeural",
      voicePitch: "+3Hz",
      voiceRate: "+8%",
      signatureProp: "lantern",
      distinctiveNotes: "gaya 3D cel-shaded toon dengan outline tinta dan proporsi chibi",
    },
  },
];

export const ANCHOR_MODEL_STYLE_OPTIONS: Array<{
  value: CharacterAnchorModelStyle;
  label: string;
  hint: string;
}> = [
  { value: "stylized", label: "3D Stylized Halus", hint: "Permukaan mulus sinematik standar Story3D" },
  { value: "lowpoly", label: "3D Low-Poly (Faceted)", hint: "Poligon geometris datar khas game indie 3D" },
  { value: "voxel", label: "3D Voxel / Blocky", hint: "Proporsi kubik kotak bergaya voxel" },
  { value: "toon", label: "3D Toon / Cel-Shaded", hint: "Shading bertingkat anime + garis tinta outline" },
  { value: "clay", label: "3D Clay / Stop-Motion", hint: "Tekstur tanah liat matte hangat ala miniatur" },
  { value: "noir", label: "3D Noir / Komik Gelap", hint: "Kontras tinggi monokrom dengan outline tajam" },
];

export const ANCHOR_BODY_BUILD_OPTIONS: Array<{ value: CharacterAnchorBodyBuild; label: string }> = [
  { value: "standard", label: "Proporsi Standar" },
  { value: "slim", label: "Ramping (Slim)" },
  { value: "athletic", label: "Bahu Lebar (Atletis)" },
  { value: "chibi", label: "Chibi / Kepala Besar" },
];

export const ANCHOR_ACCESSORY_OPTIONS: Array<{ value: CharacterAnchorAccessory; label: string }> = [
  { value: "none", label: "Tanpa Aksesori" },
  { value: "glasses", label: "Kacamata" },
  { value: "cap", label: "Topi Cap" },
  { value: "beanie", label: "Kupluk Beanie" },
  { value: "mask", label: "Masker Kain" },
  { value: "scarf", label: "Syal Leher" },
];

export const ANCHOR_SKIN_OPTIONS: Array<{ value: CharacterAnchorSkin; label: string; swatch: string }> = [
  { value: "warm", label: "Sawo Matang Hangat", swatch: "#c59474" },
  { value: "tan", label: "Cokelat Gelap", swatch: "#ab7b5c" },
  { value: "pale", label: "Terang / Pucat", swatch: "#d2bfb2" },
  { value: "elder", label: "Pucat Berusia", swatch: "#a79d8c" },
  { value: "shadow", label: "Bayangan Gelap", swatch: "#14161a" },
];

export const ANCHOR_HAIR_OPTIONS: Array<{ value: CharacterAnchorHairStyle; label: string }> = [
  { value: "swept", label: "Rambut Belah Samping (Swept)" },
  { value: "short", label: "Cepak Rapi (Buzz/Short)" },
  { value: "long", label: "Panjang Terurai" },
  { value: "elder", label: "Sisir Belakang Klasik (Uban/Tua)" },
  { value: "shadow", label: "Siluet Tanpa Rambut (Entitas)" },
];

export const ANCHOR_JACKET_OPTIONS: Array<{ value: CharacterAnchorJacket; label: string }> = [
  { value: "denim", label: "Jaket Denim + Kerah Lapel" },
  { value: "shirt", label: "Kemeja Kancing + Saku Dada" },
  { value: "hoodie", label: "Hoodie / Sweater Kasual" },
  { value: "cloak", label: "Jubah Gelap Misterius" },
];

export const ANCHOR_PROP_OPTIONS: Array<{ value: CharacterAnchorProp; label: string }> = [
  { value: "none", label: "Tanpa Properti" },
  { value: "phone", label: "Smartphone Menyala" },
  { value: "scissors", label: "Gunting Baja" },
  { value: "flashlight", label: "Senter" },
  { value: "lantern", label: "Lentera Hangat" },
  { value: "knife", label: "Belati" },
  { value: "book", label: "Buku Catatan" },
  { value: "cup", label: "Gelas / Kopi" },
  { value: "bag", label: "Tas Selempang" },
];

const SKIN_DESC_EN: Record<CharacterAnchorSkin, string> = {
  warm: "warm Indonesian tan skin",
  tan: "deep warm brown Indonesian skin",
  pale: "fair pale skin",
  elder: "weathered gaunt aged skin with subtle creases",
  shadow: "pitch-black shadowy ethereal silhouette with faint glowing eyes",
};

const HAIR_DESC_EN: Record<CharacterAnchorHairStyle, string> = {
  swept: "neatly swept side-parted hair",
  short: "clean tight short buzz-cut hair",
  long: "shoulder-length flowing hair",
  elder: "combed-back thinning hair",
  shadow: "shadow-hooded featureless head silhouette",
};

const JACKET_DESC_EN: Record<CharacterAnchorJacket, string> = {
  denim: "open collared denim jacket over dark inner tee",
  shirt: "buttoned vintage linen shirt with chest pocket",
  hoodie: "casual structured hoodie",
  cloak: "draped dark cloak",
};

const PROP_DESC_EN: Record<CharacterAnchorProp, string> = {
  none: "",
  scissors: "holding stainless steel barber scissors",
  phone: "holding a glowing smartphone",
  flashlight: "holding a handheld flashlight",
  lantern: "holding a glowing warm oil lantern",
  knife: "holding a steel blade",
  book: "holding a notebook",
  cup: "holding a ceramic cup",
  bag: "carrying a leather shoulder bag",
};

const MODEL_STYLE_DESC_EN: Record<CharacterAnchorModelStyle, string> = {
  stylized: "stylized smooth 3D animated character",
  lowpoly: "crisp low-poly faceted 3D geometric character with sharp flat-shaded polygons",
  voxel: "blocky cubic 3D voxel character with clean squared geometry",
  toon: "3D anime cel-shaded toon character with bold dark ink outlines",
  clay: "handcrafted matte stop-motion clay 3D miniature character",
  noir: "high-contrast monochrome 3D comic noir character with sharp ink outlines",
};

const BODY_BUILD_DESC_EN: Record<CharacterAnchorBodyBuild, string> = {
  standard: "",
  slim: "slender build",
  athletic: "broad-shouldered athletic build",
  chibi: "expressive chibi miniature proportions with oversized head",
};

const ACCESSORY_DESC_EN: Record<CharacterAnchorAccessory, string> = {
  none: "",
  glasses: "wearing sleek dark-framed eyeglasses",
  cap: "wearing a structured baseball cap",
  beanie: "wearing a knit beanie hat",
  mask: "wearing a dark cloth face mask",
  scarf: "wearing a wrapped neck scarf",
};

export function buildAnchorVisualDescription(name: string, profile: CharacterAnchorProfile): string {
  const styleKey = profile.modelStyle ?? "stylized";
  const buildKey = profile.bodyBuild ?? "standard";
  const accKey = profile.accessory ?? "none";
  if (profile.role === "shadow" || profile.skinTone === "shadow") {
    return [
      `${name}: ${MODEL_STYLE_DESC_EN[styleKey]}, tall ominous pitch-black shadowy entity in a draped dark cloak`,
      "faint pale-red eyes peering from darkness",
      BODY_BUILD_DESC_EN[buildKey],
      ACCESSORY_DESC_EN[accKey],
      profile.signatureProp && profile.signatureProp !== "none" ? PROP_DESC_EN[profile.signatureProp] : "",
      profile.distinctiveNotes ? profile.distinctiveNotes.trim() : "",
    ]
      .filter(Boolean)
      .join(", ");
  }
  const ageWord = profile.ageGroup === "elder" ? "older elderly" : profile.ageGroup === "young" ? "young adult" : "adult";
  const genderWord = profile.gender === "female" ? "Indonesian woman" : "Indonesian man";
  return [
    `${name}: ${MODEL_STYLE_DESC_EN[styleKey]}, ${ageWord} ${genderWord}`,
    BODY_BUILD_DESC_EN[buildKey],
    SKIN_DESC_EN[profile.skinTone],
    `${HAIR_DESC_EN[profile.hairStyle]} (${profile.hairColor})`,
    `wearing ${JACKET_DESC_EN[profile.jacketStyle]} (${profile.shirtColor}) and dark trousers (${profile.pantsColor})`,
    ACCESSORY_DESC_EN[accKey],
    profile.signatureProp && profile.signatureProp !== "none" ? PROP_DESC_EN[profile.signatureProp] : "",
    profile.distinctiveNotes ? profile.distinctiveNotes.trim() : "",
    "consistent locked anchor character identity across every shot",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Deterministic English identity lock injected into storyboard image prompts so the character's
 * face, hairstyle, age, outfit, and accessories NEVER drift across panels.
 */
export function buildLockedIdentityDirective(asset: StoryAsset): string {
  const base = asset.anchorProfile
    ? buildAnchorVisualDescription(asset.name, asset.anchorProfile)
    : `${asset.name}: ${asset.visualDesc || asset.name}`;
  const gestures = asset.anchorProfile?.signatureGestures?.trim();
  const personality = asset.anchorProfile?.personality?.trim();
  const actingNote = [personality, gestures].filter(Boolean).join("; ");
  return actingNote
    ? `[LOCKED IDENTITY ${asset.name}] ${base}. Living character vibe: ${actingNote}.`
    : `[LOCKED IDENTITY ${asset.name}] ${base}.`;
}

/**
 * Formats locked Anchor characters for Step 1 script generation so the LLM writes
 * specifically FOR these permanent characters instead of inventing disposable ones.
 */
export function buildScriptCharacterGuide(anchors: StoryAsset[]): string {
  const chars = anchors.filter((a) => a.category === "character" && (a.isAnchor || Boolean(a.anchorProfile)));
  if (chars.length === 0) return "";
  return chars
    .map((c, idx) => {
      const p = c.anchorProfile;
      const traits = [
        p?.personality ? `Sifat: ${p.personality}` : "",
        p?.speechStyle ? `Gaya bicara: ${p.speechStyle}` : "",
        p?.signatureGestures ? `Gestur khas: ${p.signatureGestures}` : "",
        p?.distinctiveNotes ? `Ciri visual terkunci: ${p.distinctiveNotes}` : c.visualDesc ? `Visual: ${c.visualDesc}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      return `${idx + 1}. ${c.name} (${c.roleInScript || "Tokoh Tetap"})${traits ? ` -> ${traits}` : ""}`;
    })
    .join("\n");
}

/**
 * Converts a saved cross-project character anchor into an approved StoryAsset ready for Step 1/2/3/4.
 */
export function savedAnchorToStoryAsset(saved: SavedCharacterAnchor, newId: string): StoryAsset {
  const candId = saved.previewDataUrl ? `anchor_lib_${Date.now()}` : undefined;
  return {
    id: newId,
    name: saved.name.trim() || "Karakter Tetap",
    category: "character",
    roleInScript: saved.roleInScript.trim() || `${saved.name} (Karakter Tetap)`,
    visualDesc: saved.visualDesc.trim() || buildAnchorVisualDescription(saved.name, saved.profile),
    approved: Boolean(saved.previewDataUrl),
    candidates: saved.previewDataUrl
      ? [
          {
            id: candId!,
            dataUrl: saved.previewDataUrl,
            model: "anchor-library",
            createdAt: saved.updatedAt || Date.now(),
          },
        ]
      : [],
    selectedCandidateId: candId,
    isAnchor: true,
    anchorProfile: { ...saved.profile },
  };
}

export function inferDefaultAnchorProfile(asset?: Partial<StoryAsset> | null): CharacterAnchorProfile {
  if (asset?.anchorProfile) {
    return { ...asset.anchorProfile };
  }
  const blob = `${asset?.name || ""} ${asset?.roleInScript || ""} ${asset?.visualDesc || ""}`.toLowerCase();
  if (/(bayangan|sosok|hantu|arwah|siluet|shadow|entity)/.test(blob)) {
    return { ...CHARACTER_ANCHOR_PRESETS[3].profile };
  }
  if (/(pak |kakek|tua|uban|tarno|elder|barber|tukang cukur)/.test(blob)) {
    return { ...CHARACTER_ANCHOR_PRESETS[2].profile };
  }
  if (/(wanita|perempuan|gadis|ibu|cewek|mbak|siti|ayu|sari|nadia|putri|female|woman)/.test(blob)) {
    return { ...CHARACTER_ANCHOR_PRESETS[1].profile };
  }
  return { ...CHARACTER_ANCHOR_PRESETS[0].profile };
}

export function applyAnchorAssetToList(
  assets: StoryAsset[],
  draft: {
    id: string;
    name: string;
    roleInScript: string;
    profile: CharacterAnchorProfile;
    isPrimaryAnchor: boolean;
    previewDataUrl?: string;
    visualDesc?: string;
  },
): StoryAsset[] {
  const cleanName = draft.name.trim() || "Karakter Anchor";
  const visualDesc = (draft.visualDesc || "").trim() || buildAnchorVisualDescription(cleanName, draft.profile);
  const existingIdx = assets.findIndex((a) => a.id === draft.id);

  const existing = existingIdx >= 0 ? assets[existingIdx] : null;
  let candidates = existing ? [...existing.candidates] : [];
  let selectedCandidateId = existing?.selectedCandidateId;

  if (draft.previewDataUrl) {
    const alreadySame = candidates.find((c) => c.dataUrl === draft.previewDataUrl);
    if (alreadySame) {
      selectedCandidateId = alreadySame.id;
    } else {
      const candId = `anchor3d_${Date.now()}`;
      candidates = [
        ...candidates.slice(-2),
        {
          id: candId,
          dataUrl: draft.previewDataUrl,
          model: "story3d-anchor",
          createdAt: Date.now(),
        },
      ];
      selectedCandidateId = candId;
    }
  }

  const nextAsset: StoryAsset = {
    id: draft.id,
    name: cleanName,
    category: "character",
    roleInScript: draft.roleInScript.trim() || `${cleanName} (Karakter Anchor)`,
    visualDesc,
    approved: true,
    candidates,
    selectedCandidateId,
    isAnchor: draft.isPrimaryAnchor,
    anchorProfile: { ...draft.profile },
  };

  // If setting as primary anchor, clear isAnchor on other assets unless they are secondary anchors;
  // keep primary anchor cleanly at the front of the list when newly created so Storyboard & Story3D prioritize it!
  const updatedList = assets.map((a) => {
    if (a.id === nextAsset.id) return nextAsset;
    if (draft.isPrimaryAnchor && a.isAnchor && nextAsset.anchorProfile?.role === "protagonist" && a.anchorProfile?.role === "protagonist") {
      return { ...a, isAnchor: false };
    }
    return a;
  });

  if (existingIdx === -1) {
    return draft.isPrimaryAnchor ? [nextAsset, ...updatedList] : [...updatedList, nextAsset];
  }
  return updatedList;
}

export function togglePrimaryAnchor(assets: StoryAsset[], assetId: string): StoryAsset[] {
  const target = assets.find((a) => a.id === assetId);
  if (!target || target.category !== "character") return assets;
  const nextVal = !target.isAnchor;
  return assets.map((a) => {
    if (a.id !== assetId) return a;
    return {
      ...a,
      isAnchor: nextVal,
      approved: nextVal ? true : a.approved,
      anchorProfile: a.anchorProfile ?? inferDefaultAnchorProfile(a),
    };
  });
}

export function loadSavedCharacterAnchors(): SavedCharacterAnchor[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ANCHOR_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.id === "string" && typeof x.name === "string" && x.profile);
  } catch {
    return [];
  }
}

export function saveCharacterAnchorToLibrary(item: SavedCharacterAnchor): SavedCharacterAnchor[] {
  const existing = loadSavedCharacterAnchors();
  const idx = existing.findIndex((x) => x.id === item.id || x.name.toLowerCase() === item.name.toLowerCase());
  const next =
    idx >= 0
      ? existing.map((x, i) => (i === idx ? { ...item, id: x.id, updatedAt: Date.now() } : x))
      : [{ ...item, updatedAt: Date.now() }, ...existing].slice(0, 24);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ANCHOR_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}

export function deleteSavedCharacterAnchor(anchorId: string): SavedCharacterAnchor[] {
  const next = loadSavedCharacterAnchors().filter((x) => x.id !== anchorId);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ANCHOR_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}
