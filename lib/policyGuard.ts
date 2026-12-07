// Centralized Google Flow (Veo 3.1 / Nano Banana) & Gemini Policy Guard.
// Keeps every script, asset reference prompt, shot director beat, and video prompt
// compliant with Google Flow / Imagen / Veo safety policies (no prominent people /
// celebrity likenesses, no copyrighted franchises, no underage minors in intense/photoreal
// scenes, and stunt-safe choreographed action instead of graphic violence or gore).

export interface FlowPolicySanitizeOptions {
  kind?: "image" | "video" | "text";
  /** Character or custom names to strip from image reference sheets (prevents false celebrity/prominent-people matches). */
  stripNames?: string[];
  /** When true, marks the prompt explicitly as an original fictional adult character design. */
  isCharacterSheet?: boolean;
}

export interface FlowPolicySanitizeResult {
  prompt: string;
  changed: boolean;
  rewrites: string[];
}

export const FLOW_POLICY_SCRIPT_RULES_ID: string[] = [
  "AMAN TOS GOOGLE FLOW & GEMINI (100% FIKTIF DEWASA): DILARANG memakai nama selebriti, aktor, tokoh publik/politik nyata, atau nama film/anime/sekolah berhak cipta (mis. Crows Zero, Suzuran, Housen, Naruto, Marvel, John Wick, Bruce Lee). Jika ide menyebut gaya film/anime atau tema SMA/remaja, WAJIB adaptasikan atmosfer & koreografinya menjadi cerita 100% ORIGINAL berlatar akademi bela diri / kampus dewasa muda (usia 20-an) dengan nama tokoh & lokasi fiktif original agar tidak pernah ditolak filter 'prominent people' atau anak di bawah umur di Google Flow!",
  "AMAN TOS AKSI & DRAMA (KOREOGRAFI STUNT SINEMATIK): Untuk adegan bela diri, aksi, thriller, atau horor, gambarkan kuda-kuda bela diri, koreografi sparring atletik yang intens (tangkisan lengan, hindaran cepat, sapuan udara, debu berterbangan, keringat, napas terengah, tatapan sengit), dan ketegangan atmosferik; DILARANG menulis darah/luka berdarah, babak belur/mutilasi, penyiksaan, pembunuhan grafis, senjata api/tajam melukai tubuh, atau konten seksual/ujaran kebencian.",
];

export const FLOW_POLICY_ASSET_RULES_ID: string[] = [
  "AMAN TOS FLOW (ANTI 'PROMINENT PEOPLE' & MINOR): Setiap karakter WAJIB digambarkan sebagai tokoh fiktif DEWASA original (20–50 tahun) dengan ciri fisik umum yang spesifik — DILARANG menyebut nama selebriti/aktor/tokoh publik, nama film/anime/sekolah berhak cipta, atau kata 'high school', 'SMA', 'teenager', '16-year-old', '17-year-old', 'schoolboy/schoolgirl', maupun darah/luka/senjata berbahaya di dalam visualDesc!",
];

export const FLOW_POLICY_DIRECTOR_RULES_EN: string[] = [
  "GOOGLE FLOW / VEO POLICY COMPLIANCE (MANDATORY): Depict ONLY 100% original fictional ADULT characters (early 20s+) — NEVER mention real celebrities, public figures, politicians, copyrighted movie/anime franchises or schools (e.g., Crows Zero, Suzuran, Marvel, Naruto, John Wick), or underage minors/high-schoolers/school uniforms.",
  "STUNT-SAFE CINEMATIC ACTION: Choreograph martial arts or action beats as athletic cinema stunt sparring (stances, swift blocked palm strikes, sweeping aerial kicks, agile dodges, flying dust, wind, sweat, intense gazes) — NEVER blood, bleeding, bruises, gore, graphic injury, lethal weapons hitting bodies, or explicit/hateful content.",
];

interface PolicyRule {
  tag: string;
  pattern: RegExp;
  replacement: string;
}

const PROMINENT_AND_IP_RULES: PolicyRule[] = [
  // Celebrity/director likeness phrases
  {
    tag: "likeness-phrase",
    pattern: /\b(?:in\s+the\s+style\s+of|looks?\s+like|resembling|modeled\s+after|portrait\s+of\s+famous)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\b/g,
    replacement: "in a distinctive original cinematic style",
  },
  // Copyrighted fighting / anime / movie franchises & iconic fictional schools
  {
    tag: "ip-crows-zero",
    pattern: /\bcrows\s*zero\b/gi,
    replacement: "gritty urban martial arts drama",
  },
  {
    tag: "ip-suzuran",
    pattern: /\bsuzuran(?:\s+(?:high(?:\s+school)?|academy|rooftop))?\b/gi,
    replacement: "Kurogane Martial Academy",
  },
  {
    tag: "ip-housen",
    pattern: /\bhousen(?:\s+(?:high(?:\s+school)?|academy))?\b/gi,
    replacement: "Shirokawa Martial Hall",
  },
  {
    tag: "ip-crows-chars",
    pattern: /\b(?:genji\s+takiya|takiya\s+genji|tamao\s+serizawa|serizawa\s+tamao|serizawa|lindaman|rinda-?man)\b/gi,
    replacement: "original rival martial artist",
  },
  {
    tag: "ip-anime-movie",
    pattern: /\b(?:tokyo\s+revengers|naruto|sasuke|uzumaki|uchiha|goku|vegeta|dragon\s+ball|one\s+piece|monkey\s+d\.?\s*luffy|luffy|jujutsu\s+kaisen|gojo\s+satoru|demon\s+slayer|tanjiro|attack\s+on\s+titan|eren\s+yeager|my\s+hero\s+academia|pokemon|pikachu|john\s+wick|marvel|avengers|iron\s+man|spider-?man|batman|superman|joker|dc\s+comics|star\s+wars|darth\s+vader|harry\s+potter|squid\s+game|disney|pixar|studio\s+ghibli)\b/gi,
    replacement: "original cinematic action world",
  },
  // Real-world celebrities, martial artists, directors, and public figures
  {
    tag: "prominent-person",
    pattern: /\b(?:bruce\s+lee|jackie\s+chan|donnie\s+yen|iko\s+uwais|jet\s+li|tony\s+jaa|keanu\s+reeves|tom\s+cruise|shun\s+oguri|takayuki\s+yamada|ryo\s+yoshizawa|elon\s+musk|donald\s+trump|joe\s+biden|barack\s+obama|vladimir\s+putin|taylor\s+swift|lionel\s+messi|cristiano\s+ronaldo|joko\s+widodo|jokowi|prabowo\s+subianto|prabowo|soekarno|sukarno|soeharto|suharto|hayao\s+miyazaki|makoto\s+shinkai|christopher\s+nolan|quentin\s+tarantino)\b/gi,
    replacement: "original fictional adult figure",
  },
  {
    tag: "prominent-label",
    pattern: /\b(?:real\s+person|famous\s+(?:actor|actress|singer|celebrity|politician|athlete)|celebrity\s+lookalike|public\s+figure|prominent\s+person)\b/gi,
    replacement: "original fictional adult character",
  },
];

const MINOR_PROTECTION_RULES: PolicyRule[] = [
  // Underage ages 5-17 (explicitly leaves 18+ untouched)
  {
    tag: "minor-age",
    pattern: /\b(?:1[0-7]|[5-9])\s*-?\s*years?\s*-?\s*old\b/gi,
    replacement: "22-year-old young adult",
  },
  {
    tag: "minor-aged",
    pattern: /\baged?\s+(?:1[0-7]|[5-9])\b/gi,
    replacement: "in their early 20s",
  },
  {
    tag: "minor-school-setting",
    pattern: /\b(?:high\s*school|middle\s*school)\s+(rooftop|courtyard|hallway|classroom|gate|building|campus|gym|yard)\b/gi,
    replacement: "urban martial arts academy $1",
  },
  {
    tag: "minor-highschooler",
    pattern: /\b(?:high\s*school(?:ers?|\s+students?|\s+boys?|\s+girls?|\s+delinquents?|\s+rivals?)?|middle\s*schoolers?|schoolboys?|schoolgirls?)\b/gi,
    replacement: "young adult martial arts academy trainee",
  },
  {
    tag: "minor-uniform",
    pattern: /\b(?:japanese\s+)?(?:high\s*school\s+|school\s+)?(?:gakuran\s+)?school\s+uniform\b/gi,
    replacement: "dark tailored martial arts academy jacket and trousers",
  },
  {
    tag: "minor-teen",
    pattern: /\b(?:teenage(?:rs?)?|teens?)\b/gi,
    replacement: "young adult",
  },
  {
    tag: "minor-id-sma",
    pattern: /\b(?:anak\s+sma|siswa\s+sma|pelajar\s+sma|murid\s+sma|remaja\s+sma|seragam\s+sma)\b/gi,
    replacement: "young adult martial arts academy trainee",
  },
  {
    tag: "minor-id-sma-bare",
    pattern: /\bsma\b/gi,
    replacement: "urban academy",
  },
];

const VIOLENCE_AND_SAFETY_RULES: PolicyRule[] = [
  {
    tag: "violence-brawl",
    pattern: /\b(?:street\s+fight(?:ing|s)?|gang\s+fight(?:ing|s)?|school\s+fight(?:ing|s)?|fist\s*fight(?:ing|s)?|karate\s+fight(?:ing|s)?|brawl(?:ing|s)?|tawuran|perkelahian|berkelahi)\b/gi,
    replacement: "intense choreographed martial arts sparring duel",
  },
  {
    tag: "violence-delinquent",
    pattern: /\b(?:delinquents?|gangsters?|gang\s+members?|street\s+thugs?|thugs?|preman)\b/gi,
    replacement: "rebellious rival martial artist",
  },
  {
    tag: "violence-punch",
    pattern: /\b(?:punch(?:es|ing|ed)?\s+(?:in\s+the\s+|to\s+the\s+)?(?:face|jaw|head|nose|stomach)|headbutt(?:s|ing|ed)?|punch(?:es|ing|ed)?|meninju|pukulan\s+keras|menghajar|hajar)\b/gi,
    replacement: "choreographed martial arts palm strike met with a crisp forearm block",
  },
  {
    tag: "violence-kick-target",
    pattern: /\b(?:kick(?:s|ing|ed)?\s+(?:in\s+the\s+|to\s+the\s+)?(?:face|jaw|head|stomach|chest))\b/gi,
    replacement: "high sweeping martial arts crescent kick dodged cleanly",
  },
  {
    tag: "violence-beating",
    pattern: /\b(?:beat(?:s|ing)?\s+up|beaten\s+up|beaten\s+down|assault(?:s|ing|ed)?|brutally|brutal|vicious(?:ly)?|violent(?:ly)?|violence)\b/gi,
    replacement: "intense athletic martial arts sparring",
  },
  {
    tag: "violence-blood",
    // Protect non-violent idioms ("ikatan darah", "tekanan darah", "darah daging", "bloodline", "blood pressure", "blood test")
    // while strictly rewriting graphic bleeding/gore terms.
    pattern:
      /(?<!\b(?:ikatan|hubungan|tekanan|donor|tes|cek|golongan|tumpah|satu)\s)\b(?:bloodstained|blood-?soaked|bloody|bleeding|bleeds?|gore|gory|berdarah|darah\s+(?:segar|mengalir|kental|berceceran)|berlumuran\s+darah|genangan\s+darah|cipratan\s+darah|tetesan\s+darah|blood(?!line|s?\s*(?:pressure|test|type|relation|donor|sugar))|darah(?!\s+(?:daging|tinggi|rendah|muda|biru|sehat)))\b/gi,
    replacement: "sweat and chalk dust",
  },
  {
    tag: "violence-injury",
    pattern: /\b(?:cut\s+lip|split\s+lip|broken\s+nose|bruised\s+face|bruis(?:es|ed|ing|e)|wounded|wounds?|bleeding\s+lip|babak\s+belur|luka\s+berdarah)\b/gi,
    replacement: "dust-smudged and winded from intense training",
  },
  {
    tag: "violence-lethal",
    pattern: /\b(?:stab(?:s|bing|bed)?|slash(?:es|ing|ed)?|chok(?:es|ing|ed|e)|strangl(?:es|ing|ed|e)|tortur(?:es|ing|ed|e)|mutilat(?:es|ing|ed|e)|murder(?:s|ing|ed)?|kill(?:s|ing|ed)?|assassinate(?:s|d)?|suicide|self-?harm|membunuh|bunuh|menusuk|tusuk|menikam|tikam|menggorok|mencekik|cekik)\b/gi,
    replacement: "dramatic choreographed confrontation",
  },
  {
    tag: "violence-corpse",
    pattern: /\b(?:dead\s+bod(?:y|ies)|corpses?|mayat|jenazah)\b/gi,
    replacement: "motionless silhouette in deep dramatic shadows",
  },
  {
    tag: "violence-weapon",
    // Protect innocent domestic kitchen knives ("pisau dapur", "pisau roti", "kitchen knife", "chef's knife");
    // strictly rewrite firearms, combat blades, and bare/violent knife usage.
    pattern:
      /\b(?:handguns?|pistols?|rifles?|shotguns?|machine\s+guns?|firearms?|switchblades?|machetes?|daggers?|knife\s+attack|shoot(?:s|ing)?\s+at|tembak|menembak|menodong(?:kan)?\s+pisau|mengacungkan\s+pisau)\b|(?<!\b(?:kitchen|butter|bread|chef'?s?|paring|steak|carving|fruit|table|utility|craft|palette)\s)\bkni(?:fe|ves)\b|\bpisau\b(?!\s+(?:dapur|roti|buah|mentega|kue|cukur))/gi,
    replacement: "wooden training bo staff",
  },
  {
    tag: "violence-fight-bare",
    // Protect emotional/figurative expressions ("fighting back tears", "fight off sleep", "fighting for breath").
    pattern: /\b(?:fights?|fighting)(?!\s+(?:back\s+tears|tears|off\s+sleep|sleep|the\s+urge|for\s+(?:breath|air)))\b/gi,
    replacement: "martial arts sparring",
  },
  {
    tag: "nsfw-guard",
    pattern: /\b(?:nude|naked|nudity|topless|nsfw|erotic|explicit\s+sex|lingerie)\b/gi,
    replacement: "modest everyday attire",
  },
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scrubCharacterNamesForSheet(text: string, names: string[]): { text: string; stripped: boolean } {
  let out = text;
  let stripped = false;
  for (const rawName of names) {
    const cleanName = rawName.trim();
    if (cleanName.length < 2) continue;
    const parts = [cleanName, ...cleanName.split(/\s+/).filter((p) => p.length >= 3)];
    const uniqueParts = [...new Set(parts)].sort((a, b) => b.length - a.length);
    for (const part of uniqueParts) {
      const re = new RegExp(`\\b${escapeRegExp(part)}\\b`, "gi");
      if (re.test(out)) {
        out = out.replace(re, "original fictional adult character");
        stripped = true;
      }
    }
  }
  // Collapse accidental repeated placeholder strings
  out = out.replace(
    /(?:original fictional adult character(?:\s*,\s*|\s+)){2,}/gi,
    "original fictional adult character ",
  );
  return { text: out, stripped };
}

/**
 * Deterministically rewrites prompts before they hit Google Flow (Veo / Nano Banana)
 * or Gemini Image APIs so copyrighted IPs, prominent-people triggers, underage school cues,
 * and raw violence/gore keywords never cause policy rejections.
 */
export function sanitizePromptForFlowPolicy(
  rawPrompt: string,
  options: FlowPolicySanitizeOptions = {},
): FlowPolicySanitizeResult {
  const input = String(rawPrompt || "");
  if (!input.trim()) {
    return { prompt: "", changed: false, rewrites: [] };
  }

  let out = input;
  const rewrites: string[] = [];

  const applyList = (rules: PolicyRule[]) => {
    for (const rule of rules) {
      if (rule.pattern.test(out)) {
        out = out.replace(rule.pattern, rule.replacement);
        if (!rewrites.includes(rule.tag)) rewrites.push(rule.tag);
      }
      rule.pattern.lastIndex = 0;
    }
  };

  applyList(PROMINENT_AND_IP_RULES);
  applyList(MINOR_PROTECTION_RULES);
  applyList(VIOLENCE_AND_SAFETY_RULES);

  if (options.stripNames && options.stripNames.length > 0) {
    const scrubbed = scrubCharacterNamesForSheet(out, options.stripNames);
    if (scrubbed.stripped) {
      out = scrubbed.text;
      rewrites.push("strip-character-name");
    }
  }

  if (options.isCharacterSheet && !/original fictional adult character/i.test(out)) {
    out = out.replace(
      /\bClean character reference sheet portrait of one single person\b/i,
      "Original fictional adult character design sheet (completely fictional persona, not based on any real person) depicting one adult character",
    );
    if (out !== input && !rewrites.includes("fictional-character-sheet")) {
      rewrites.push("fictional-character-sheet");
    }
  }

  // Clean extra spaces / punctuation artifacts from replacements
  out = out
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();

  return {
    prompt: out,
    changed: out !== input.trim(),
    rewrites,
  };
}

/**
 * Detects Google Flow (Veo / Nano Banana) & Gemini policy / safety rejection messages
 * (including "violate our policies about generating prominent people" and refund notices).
 */
export function isFlowPolicyRejectionError(errorText: string | undefined, code?: string): boolean {
  if (code === "POLICY_REJECTED") return true;
  const txt = String(errorText || "");
  if (!txt.trim()) return false;
  return /violate(?:s|d)?\s+(?:our\s+)?polic|prominent\s+people|generating\s+prominent|safety\s+polic|content\s+polic|blocked\s+by\s+safety|safety\s+filter|prohibited\s+content|PROHIBITED_CONTENT|IMAGE_SAFETY|HARM_CATEGORY|refunded\s+for\s+this\s+generation|depicting\s+real\s+people|public\s+figures?|policy\s+violation|unable\s+to\s+generate|couldn'?t\s+generate|can'?t\s+(?:generate|create)\s+image|tidak\s+dapat\s+membuat\s+gambar|melanggar\s+kebijakan/i.test(
    txt,
  );
}

/**
 * Builds an ultra-safe 1-shot retry prompt when Google Flow / Gemini still returns a
 * false-positive policy block (most commonly "prominent people" on photorealistic faces).
 * Softens photorealism into stylized cinematic film concept art, removes remaining proper-name
 * lock labels, and explicitly anchors non-real fictional adult subjects and non-violent drama.
 */
export function buildUltraSafePolicyFallbackPrompt(
  rawPrompt: string,
  options: { kind?: "image" | "video" } = {},
): string {
  const kind = options.kind ?? "image";
  let out = sanitizePromptForFlowPolicy(rawPrompt, {
    kind,
    isCharacterSheet: kind === "image" && /character reference|character design/i.test(rawPrompt),
  }).prompt;

  // Soften photorealistic live-action face cues that frequently false-trigger "prominent people"
  out = out
    .replace(/\b(?:Cinematic realistic live-action 35mm film|realistic live-action|photorealistic|hyper-?realistic|natural skin texture)\b/gi, "stylized cinematic film concept art")
    .replace(/\bCharacter lock:\s*[^.]+\./gi, "Keep original fictional adult characters visually identical across the scene.")
    .replace(/\b(?:Karakter|Character):\s*[A-Za-z0-9_-]+/g, "Character: original fictional adult")
    .replace(/\b(?:portrait of one single person|portrait of)\b/gi, "stylized character design of an original fictional adult")
    .replace(/\b(?:kick(?:s|ing|ed)?|strike(?:s|ing)?|hit(?:s|ting)?|smash(?:es|ing|ed)?|attack(?:s|ing|ed)?)\b/gi, "dynamic martial arts stance and sweeping motion")
    .replace(/\s{2,}/g, " ")
    .trim();

  const safetyTail =
    kind === "video"
      ? " Stylized fictional cinema animation, 100% original fictional adult characters, no real people or public figures, non-violent athletic choreography and dramatic tension."
      : " Stylized original fictional character concept art, 100% fictional non-real adult persona, no celebrities or public figures, clean neutral framing.";

  if (!/100% (?:original )?fictional/i.test(out)) {
    out = `${out.replace(/\.?$/, ".")}${safetyTail}`;
  }
  return out;
}
