// Genre-specific narrative, VO, asset, and Google Flow Veo directing rulebooks for nmcGen.
// Pure functions and data (no TS enums) so Node type-stripping tests run natively.

import type { StoryEmotion, StoryGenre } from "./types.ts";

export interface GenreRulebook {
  id: StoryGenre;
  label: string;
  badge: string;
  summary: string;
  recommendedVisualStyleId: string;
  voiceBalance: "narrator-heavy" | "dialogue-heavy" | "atmospheric" | "balanced";
  voiceBalanceLabel: string;
  defaultSecPerPanel: number;
  defaultEmotion: StoryEmotion;
  actTitles: [string, string, string, string, string];
  scriptSystemRole: string;
  scriptRules: string[];
  forbiddenRules: string[];
  assetRules: string[];
  storyboardRules: string[];
  flowCameraStyle: string;
  flowLightingStyle: string;
  flowSoundStyle: string;
  flowArcRoles: [string, string, string, string, string];
  requireDialogueQuotes: boolean;
  requireEraContext?: boolean;
}

export const STORY_GENRES: Record<StoryGenre, GenreRulebook> = {
  science: {
    id: "science",
    label: "Science / Edukasi",
    badge: "Sains",
    summary: "Hook paradoks spektakuler, analogi skala memukau, eksperimen nyata, klimaks fakta mengguncang, lalu plot twist ilmiah yang membalik cara pandang penonton.",
    recommendedVisualStyleId: "editorial-explainer",
    voiceBalance: "narrator-heavy",
    voiceBalanceLabel: "Narator / Host dominan, dialog opsional",
    defaultSecPerPanel: 4.0,
    defaultEmotion: "curious",
    actTitles: [
      "Hook Paradoks Spektakuler",
      "Mekanisme & Skala Memukau",
      "Eksperimen / Pembuktian Nyata",
      "Klimaks Fakta Mengguncang",
      "Plot Twist Ilmiah & Takeaway",
    ],
    scriptSystemRole:
      "Kamu adalah kreator dokumenter sains pendek kelas dunia berbahasa Indonesia (gaya Kurzgesagt / Veritasium / cinema science shorts). Gaya ceritamu SPEKTAKULER, memukau secara visual, segar tanpa klise buku teks, mengalir runut tanpa loncat-loncat, dan selalu diakhiri PLOT TWIST ILMIAH yang membalik total cara pandang penonton.",
    scriptRules: [
      "BABAK 1 (Hook Paradoks Spektakuler): Langsung ledakkan rasa penasaran lewat paradoks visual memukau atau rahasia alam mengejutkan dalam kalimat pertama, tanam 1 benda/detail konkret yang nanti meledak maknanya di Babak Penutup.",
      "BABAK 2 (Mekanisme & Skala Memukau): Tunjukkan cara kerjanya lewat visual kontras skala ekstrem (mikro ke kosmis) atau analogi konkret segar yang bisa langsung terlihat kamera.",
      "BABAK 3 (Eksperimen / Pembuktian Nyata): Perlihatkan eksperimen dramatis, simulasi berenergi tinggi, atau momen pembuktian bertahap yang bikin penonton terpaku.",
      "BABAK 4 (Klimaks Fakta Mengguncang): Ledakkan momen 'AHA!' terbesar, dampak spektakuler atau kebenaran ekstrem yang menghancurkan asumsi awal penonton!",
      "BABAK 5 (Plot Twist Ilmiah & Takeaway): Ungkap PLOT TWIST pamungkas yang mengait balik ke detail Babak 1, satu kalimat penutup tajam yang bikin penonton merinding takjub.",
      "Gunakan 1 suara Narator: \"...\" yang konsisten dari awal sampai akhir dengan ritme bertenaga & menggugah (hindari mencampur-campur narator dan dialog secara acak).",
    ],
    forbiddenRules: [
      "DILARANG terdengar seperti buku pelajaran kaku atau ceramah datar tanpa visual spektakuler.",
      "DILARANG mengubah topik sains menjadi drama horor hantu atau percintaan yang tidak relevan.",
      "DILARANG mengakhiri naskah menggantung tanpa plot twist ilmiah / jawaban tuntas yang memukau.",
    ],
    assetRules: [
      "Fokus pada Host/Karakter tetap (jika ada), lokasi laboratorium/ruang observasi/alam terkait, dan 1-2 properti/alat peraga utama yang menjelaskan konsep sainsnya.",
    ],
    storyboardRules: [
      "Gunakan komposisi bersih dan terbaca: perlihatkan host/karakter sedang menunjuk, mengamati, atau memperagakan objek sains dengan ekspresi antusias dan penasaran.",
      "Prioritaskan field `narration` untuk penjelasan ilmiah yang jernih, dan isi `dialogue` hanya saat karakter/host benar-benar berbicara langsung ke kamera atau lawan bicara.",
    ],
    flowCameraStyle:
      "crisp steady dolly and smooth macro-to-medium reveals focused clearly on the host interacting with physical experiment props and visual scale contrasts",
    flowLightingStyle:
      "bright clean studio key light with crisp rim highlights and clear readability on every prop and facial expression",
    flowSoundStyle:
      "clean energetic Indonesian narrator/host audio with crisp physical experiment foley (glass clinks, light switches, water splash, subtle whoosh)",
    flowArcRoles: [
      "Visual Paradox Hook & Curiosity Plant",
      "Concrete Visual Analogy & Mechanism",
      "Live Experiment & Physical Proof",
      "Mind-Blowing Scientific Climax",
      "Scientific Twist & Memorable Takeaway",
    ],
    requireDialogueQuotes: false,
  },

  komedi: {
    id: "komedi",
    label: "Komedi",
    badge: "Komedi",
    summary: "Hook pede & benih jebakan, salah paham kilat, kekacauan spektakuler makin liar, klimaks punchline meledak, lalu absolut plot twist absurd yang membalik Segmen 1.",
    recommendedVisualStyleId: "anime-modern",
    voiceBalance: "dialogue-heavy",
    voiceBalanceLabel: "Dialog tektokan cepat, minim narasi",
    defaultSecPerPanel: 2.8,
    defaultEmotion: "happy",
    actTitles: [
      "Hook Pede & Benih Jebakan",
      "Salah Paham Kilat & Aksi",
      "Kekacauan Spektakuler",
      "Klimaks Punchline Meledak",
      "Absolut Plot Twist & Callback",
    ],
    scriptSystemRole:
      "Kamu adalah penulis microdrama komedi jenius berbahasa Indonesia dengan energi kinetik, situasi super fresh tak terduga, tektokan dialog 2 arah yang rapi tanpa loncat-loncat, eskalasi makin gila, punchline meledak, dan ABSOLUT PLOT TWIST pamungkas.",
    scriptRules: [
      "BABAK 1 (Hook Pede & Benih Jebakan): Langsung masuk ke aksi sok keren/pede ekstrem di depan lawan main dengan 1 benda atau kalimat polos (benih jebakan) yang kelak membalik total di Babak Penutup.",
      "BABAK 2 (Salah Paham Kilat & Aksi): Aksi pede tokoh langsung memicu kekeliruan beruntun super cepat yang disaksikan lawan bicara dengan reaksi kontras tajam.",
      "BABAK 3 (Kekacauan Spektakuler): Tokoh nekat menutupi kesalahannya dengan manuver makin absurd dan dramatis sehingga situasi meledak di luar kendali secara bertahap.",
      "BABAK 4 (Klimaks Punchline Meledak): Puncak kekacauan paling epik, kebenaran memalukan atau aksi nekat pamungkas meledak di depan semua orang!",
      "BABAK 5 (Absolut Plot Twist & Callback): Di segmen akhir saat penonton mengira sudah selesai, ungkap PLOT TWIST 180 derajat yang membalik benda/kalimat Babak 1 + 1 baris deadpan maut!",
      "WAJIB 100% dialog lisan antar tokoh (`NamaTokoh: \"...\"`, maks 12 kata per baris) TANPA menyisipkan baris Narator di tengah adegan agar suara tidak loncat-loncat.",
    ],
    forbiddenRules: [
      "DILARANG pakai lawakan garing, jokes bapak-bapak klise, atau ceramah pesan moral di akhir.",
      "DILARANG menulis paragraf narasi pasif bertele-tele; biarkan aksi fisik gila dan ekspresi wajah meledakkan komedinya.",
      "DILARANG mengakhiri cerita menggantung tanpa punchline & plot twist penutup yang tuntas.",
    ],
    assetRules: [
      "Pastikan karakter punya ciri khas kostum dan properti komedi yang mencolok serta mudah dikenali saat berekspresi heboh atau datar.",
    ],
    storyboardRules: [
      "Manfaatkan kontras framing: pindah cepat dari aksi percaya diri (MS) ke close-up reaksi kaget/panik/deadpan (CU/ECU) untuk membangun comedic timing.",
      "Prioritaskan field `dialogue` + `speakerAssetId` yang tepat agar karakter benar-benar berbicara dengan lip-sync dan emosi ekspresif (`happy`, `shock`, `angry`, `curious`).",
    ],
    flowCameraStyle:
      "snappy comedic blocking with energetic push-ins onto exaggerated shocked, panicked, or deadpan facial reactions and clear physical slapstick motion",
    flowLightingStyle:
      "bright lively natural interior or daylight lighting keeping every expressive brow raise, grimace, and comedy prop crystal clear",
    flowSoundStyle:
      "snappy rapid-fire Indonesian banter with sharp physical comedy foley (clatter, squeak, sudden awkward silence before punchline)",
    flowArcRoles: [
      "Overconfident Setup & Trap Plant",
      "Instant Misunderstanding & Reaction",
      "Absurd Escalating Chaos",
      "Explosive Punchline Climax",
      "180-Degree Callback Twist & Deadpan Tag",
    ],
    requireDialogueQuotes: true,
  },

  horror: {
    id: "horror",
    label: "Horror / Misteri",
    badge: "Horor",
    summary: "Hook mencekam & benih petunjuk tersembunyi, eskalasi teror menggila, krisis terjebak spektakuler, klimaks konfrontasi puncak, lalu absolut plot twist yang membalik realitas Segmen 1.",
    recommendedVisualStyleId: "neo-noir",
    voiceBalance: "atmospheric",
    voiceBalanceLabel: "Atmosfer & bisikan tegang, plot twist maut",
    defaultSecPerPanel: 4.5,
    defaultEmotion: "suspense",
    actTitles: [
      "Hook Mencekam & Benih Petunjuk",
      "Teror Nyata & Penyelidikan",
      "Krisis Terjebak & Eskalasi",
      "Klimaks Konfrontasi Memukau",
      "Absolut Plot Twist Pamungkas",
    ],
    scriptSystemRole:
      "Kamu adalah sutradara & penulis microdrama thriller/horor kelas festival berbahasa Indonesia (gaya Black Mirror / Ari Aster / Joko Anwar). Karyamu SEGAR, mengalir mulus sebab-akibat tanpa loncat-loncat, penuh ketegangan fisik nyata, dan selalu ditutup ABSOLUT PLOT TWIST jenius yang membalik 180 derajat realitas sejak Babak Pembuka!",
    scriptRules: [
      "BABAK 1 (Hook Mencekam & Benih Petunjuk): Langsung buka di detik kejanggalan konkret terjadi, tokoh AKTIF bertindak dan ada 1 detail kecil konkret (benda/angka/kalimat/kebiasaan) yang tampak sepele tetapi menjadi kunci ledakan twist di akhir!",
      "BABAK 2 (Teror Nyata & Penyelidikan): Tokoh nekat menyelidiki atau melawan kejanggalan itu; gangguan fisik yang tak masuk akal dan mencekam langsung menghantam secara nyata.",
      "BABAK 3 (Krisis Terjebak & Eskalasi): Jalan keluar tertutup dramatis; ritme makin tegang, taruhan nyawa memuncak, dan setengah kebenaran mengerikan terungkap namun masih menipu ekspektasi penonton.",
      "BABAK 4 (Klimaks Konfrontasi Memukau): Momen puncak paling intens! Tokoh mengambil keputusan nekat penuh adrenalin berhadapan langsung dengan sumber ancaman hingga seolah berhasil menang/lolos.",
      "BABAK 5 (Absolut Plot Twist Pamungkas, WAJIB 180° REVERSAL): Tepat saat penonton menarik napas lega, 1 detail dari Babak 1 terungkap makna aslinya, MEMBALIK TOTAL siapa pemburu dan siapa mangsa, atau realitas tempat itu, dalam 1 gambar terakhir & 1 kalimat penutup yang bikin merinding!",
      "Gunakan aksi fisik konkret & bisikan/dialog pendek tajam langsung dari tokoh (`NamaTokoh: \"...\"`) TANPA menyisipkan suara Narator acak di tengah adegan.",
    ],
    forbiddenRules: [
      "DILARANG mengakhiri cerita menggantung, terpotong di tengah ketegangan, atau memakai ending klise hampa seperti 'lampu padam', 'semuanya menjadi gelap', 'bus terus melaju', atau 'ia hanya terdiam menatap bayangan'.",
      "DILARANG KERAS memakai twist basi pasaran AI ('ternyata cuma mimpi', 'terbangun di rumah sakit', atau 'ternyata tokohnya sudah mati/nama di nisan') KECUALI diminta eksplisit oleh pengguna.",
      "DILARANG membuat tokoh pasif cuma duduk diam; tokoh WAJIB cerdas, aktif, dan penuh dorongan bertahan hidup.",
      "DILARANG mengubah waktu siang/malam atau cuaca secara acak antar segmen.",
    ],
    assetRules: [
      "Wajib kunci suasana malam/redup dan cuaca (mis. hujan malam atau kabut) di semua aset lokasi, dan pisahkan entitas bayangan/teror sebagai aset karakter tersendiri bila muncul.",
    ],
    storyboardRules: [
      "Gunakan sudut dramatis (Low, Rear 3/4 / over-the-shoulder, ECU mata atau tangan gemetar) dengan pencahayaan kontras gelap dan ruang kosong yang mengancam di latar.",
      "Jaga emosi meningkat bertahap: `curious`/`suspense` di Segmen 1-2 -> `fear` di Segmen 3 -> `shock`/`menace` di Klimaks Segmen 4-5.",
    ],
    flowCameraStyle:
      "creeping suspenseful dolly, uneasy over-the-shoulder framing, ominous negative space in shadowed backgrounds, and tight close-ups on trembling hands or widened eyes",
    flowLightingStyle:
      "low-key moody practical lighting (flickering fluorescent, flashlight cone, warm doorway spill) against deep enveloping night shadows",
    flowSoundStyle:
      "tense hushed whispers, ragged breathing, creaking wood, heavy rain, sudden metallic thud, and unsettling low room tone",
    flowArcRoles: [
      "Eerie Hook & Hidden Clue",
      "Active Investigation & Uncanny Contact",
      "Trapped Escalation & Rising Dread",
      "Adrenaline Confrontation Climax",
      "Chilling 180-Degree Reality Twist",
    ],
    requireDialogueQuotes: false,
  },

  history: {
    id: "history",
    label: "History / Sejarah",
    badge: "Sejarah",
    summary: "Hook epik & situasi genting, intrik tersembunyi, eskalasi taruhan besar, klimaks titik balik spektakuler, lalu plot twist ironi sejarah & warisan yang menggetarkan.",
    recommendedVisualStyleId: "retro-90s",
    voiceBalance: "narrator-heavy",
    voiceBalanceLabel: "Narator dokumenter + kutipan tokoh era terkait",
    defaultSecPerPanel: 4.2,
    defaultEmotion: "neutral",
    actTitles: [
      "Hook Epik & Situasi Genting",
      "Intrik & Pemicu Krisis",
      "Eskalasi & Taruhan Besar",
      "Klimaks Titik Balik Spektakuler",
      "Plot Twist Sejarah & Warisan",
    ],
    scriptSystemRole:
      "Kamu adalah sutradara dokumenter epik sejarah pendek berbahasa Indonesia dengan skala sinematik megah, alur runut yang rapi tanpa loncat-loncat, ketegangan politik/manusiawi yang menggelora, bebas anakronisme, dan selalu mengungkap fakta/ironi sejarah tak terduga sebagai plot twist pamungkas.",
    scriptRules: [
      "BABAK 1 (Hook Epik & Situasi Genting): Sebutkan era/tahun dan tempat nyata secara eksplisit langsung pada momen krisis kolosal yang memukau mata, sisipkan 1 benda/keputusan kecil yang bakal mengubah sejarah.",
      "BABAK 2 (Intrik & Pemicu Krisis): Tunjukkan pengkhianatan, surat rahasia, atau keputusan berani yang menyulut badai besar secara bertahap.",
      "BABAK 3 (Eskalasi & Taruhan Besar): Perlihatkan tekanan hidup-mati dan skala taruhan dahsyat yang membuat darah berdesir.",
      "BABAK 4 (Klimaks Titik Balik Spektakuler): Gambarkan momen paling epik & menentukan secara visual dahsyat (aksi/deklarasi/benturan puncak yang mengubah peta sejarah).",
      "BABAK 5 (Plot Twist Sejarah & Warisan): Ungkap ironi sejarah atau fakta tersembunyi yang membalik makna benda/keputusan Babak 1 sekaligus menutup warisannya secara menggetarkan.",
      "Gunakan 1 suara Narator dokumenter sinematik berwibawa (`Narator: \"...\"`) secara konsisten, dipadukan kutipan tokoh era tersebut hanya saat momen kunci.",
    ],
    forbiddenRules: [
      "ANTI-ANAKRONISME WAJIB: DILARANG memunculkan benda, pakaian, lampu listrik, aspal modern, atau bahasa gaul modern pada cerita era kuno/kolonial/klasik.",
      "DILARANG mengarang fakta sejarah fiktif seolah nyata jika tidak diminta; fokus pada peristiwa, ironi nyata, dan konteks historis yang konsisten.",
      "DILARANG mengakhiri cerita datar atau menggantung tanpa penutup warisan/ironi yang menggetarkan.",
    ],
    assetRules: [
      "SETIAP visualDesc karakter, lokasi, dan properti WAJIB mencantumkan detail era yang akurat (bahan pakaian tradisional/historis, gaya arsitektur zaman itu, pencahayaan obor/lampu minyak/matahari alami tanpa elemen modern).",
    ],
    storyboardRules: [
      "Pertahankan akurasi kostum, arsitektur, dan pencahayaan sesuai zaman di setiap panel (strict anti-anachronism, no modern clothes, phones, cars, or LED lights).",
      "Prioritaskan field `narration` sebagai suara dokumenter utama, dan gunakan `dialogue` + `speakerAssetId` hanya ketika tokoh sejarah benar-benar berucap di adegan.",
    ],
    flowCameraStyle:
      "sweeping dignified historical epic camera tracking, stately medium-wide period staging transitioning into intimate close-ups of aged hands, parchment, or resolute faces",
    flowLightingStyle:
      "strictly period-authentic natural sunlight, oil lamps, or firelight torches with textured dust motes and ZERO modern electric/LED lights or anachronisms",
    flowSoundStyle:
      "authoritative Indonesian documentary narration paired with period-authentic ambience (wooden hull creaks, parchment rustle, distant crowd murmur, wind, hooves)",
    flowArcRoles: [
      "Epic Period Hook & Crucial Artifact",
      "Political Intrigue & Spark of Crisis",
      "High-Stakes Historical Escalation",
      "Decisive Turning Point Climax",
      "Historical Irony Twist & Living Legacy",
    ],
    requireDialogueQuotes: false,
    requireEraContext: true,
  },

  umum: {
    id: "umum",
    label: "Drama / Cerita Umum",
    badge: "Umum",
    summary: "Film pendek 5 babak spektakuler & menggelora: Hook + Benih Rahasia, Taruhan Memanas, Krisis Mengguncang, Klimaks Memukau, lalu Absolut Plot Twist yang bikin merinding.",
    recommendedVisualStyleId: "cinematic-35mm",
    voiceBalance: "balanced",
    voiceBalanceLabel: "Seimbang antara narasi & dialog tokoh",
    defaultSecPerPanel: 3.5,
    defaultEmotion: "neutral",
    actTitles: [
      "Hook Memukau & Benih Rahasia",
      "Taruhan Menggelora & Aksi",
      "Krisis Mengguncang & Dilema",
      "Klimaks Spektakuler & Penentu",
      "Absolut Plot Twist & Resolusi",
    ],
    scriptSystemRole:
      "Kamu adalah penulis skenario microdrama pendek kelas dunia berbahasa Indonesia (gaya vertical microdrama / Omeleto / Christopher Nolan short films). Ceritamu RAPI, MENGALIR MULUS SEBAB-AKIBAT tanpa loncat-loncat, penuh konflik 2 arah antar tokoh nyata dengan gerak fisik yang 100% bisa difilmkan kamera, dan memuncak pada klimaks emosional serta plot twist yang membalik makna Babak Pembuka!",
    scriptRules: [
      "BABAK 1 (Hook Memukau & Benih Rahasia): Langsung buka di tengah konflik nyata antara 2 tokoh (atau krisis mendesak yang sedang terjadi), dan tanam 1 benda/detail konkret yang tampak biasa padahal kunci twist akhir!",
      "BABAK 2 (Taruhan Menggelora & Aksi): Rintangan atau tekanan lawan main langsung menghantam; setiap kalimat memicu reaksi fisik dan jawaban balik sehingga tensi naik alami.",
      "BABAK 3 (Krisis Mengguncang & Dilema): Rencana tokoh goyah atau pengkhianatan/dilema brutal terbongkar bertahap lewat bukti fisik dan ekspresi, bukan lewat monolog batin abstrak.",
      "BABAK 4 (Klimaks Spektakuler & Penentu): Puncak konfrontasi paling memukau! Tokoh melakukan tindakan nyata yang berani dan terlihat jelas oleh kamera di hadapan lawan main/saksi.",
      "BABAK 5 (Absolut Plot Twist & Resolusi): Ungkap pembalikan makna benda/kalimat Babak 1 secara visual dan tuntas sampai titik terakhir, tanpa ceramah motivasi klise!",
      "WAJIB dialog lisan alami langsung dari tokoh (`NamaTokoh: \"...\"`) dengan aksi-reaksi 2 arah; DILARANG menyelipkan suara `Narator:` acak di tengah adegan atau menulis metafora puitis abstrak yang tidak bisa difilmkan (misal 'keraguan meremas dadanya', 'musuh terbesarku diriku sendiri').",
    ],
    forbiddenRules: [
      "DILARANG mengubah genre/suasana ide pengguna (misal mengubah drama/sci-fi menjadi horor hantu yang tidak diminta).",
      "DILARANG KERAS memakai ending basi/klise ('ternyata semua cuma mimpi', 'terbangun di rumah sakit', atau berhenti menggantung tanpa penyelesaian).",
      "DILARANG menulis cerita datar, pasif, atau klise, setiap segmen wajib terasa hidup, segar, sinematik, dan menggelora!",
    ],
    assetRules: [
      "Hanya ekstrak karakter, lokasi, dan properti yang benar-benar tampil di naskah dengan ciri fisik dan waktu/cuaca konsisten.",
    ],
    storyboardRules: [
      "Jaga perkembangan aksi sebab-akibat di tiap panel, variasi framing dan sudut kamera, serta konsistensi pencahayaan.",
    ],
    flowCameraStyle:
      "motivated cinematic camera choreography (fluid tracking two-shots, purposeful push-ins on emotional turns, grounded handheld intensity during crisis)",
    flowLightingStyle:
      "motivated cinematic key lighting consistent with the script's exact time of day, weather, and emotional warmth or tension",
    flowSoundStyle:
      "clear expressive Indonesian dialogue with natural lip-sync, realistic room/outdoor ambience, and grounded physical foley",
    flowArcRoles: [
      "Opening Hook & Hidden Clue",
      "Rising Stakes & Active Pursuit",
      "Breathless Crisis & Visual Spectacle",
      "Peak Dramatic Climax",
      "Final Resolution & Absolute Plot Twist",
    ],
    requireDialogueQuotes: true,
  },
};

export const STORY_GENRE_LIST: GenreRulebook[] = [
  STORY_GENRES.science,
  STORY_GENRES.komedi,
  STORY_GENRES.horror,
  STORY_GENRES.history,
  STORY_GENRES.umum,
];

export const VALID_STORY_GENRES: StoryGenre[] = ["science", "komedi", "horror", "history", "umum"];

export function getGenreRulebook(genre?: StoryGenre | string | null): GenreRulebook {
  if (genre && genre in STORY_GENRES) {
    return STORY_GENRES[genre as StoryGenre];
  }
  return STORY_GENRES.umum;
}

export const STORY_EMOTION_OPTIONS: Array<{ value: StoryEmotion; label: string; enCue: string }> = [
  { value: "neutral", label: "Netral / Tenang", enCue: "calm composed natural facial expression and relaxed posture" },
  { value: "curious", label: "Penasaran / Antusias", enCue: "bright curious attentive eyes, slightly raised eyebrows, engaged forward posture" },
  { value: "happy", label: "Senang / Ceria", enCue: "warm expressive smile, crinkled eyes, lively open body language" },
  { value: "shock", label: "Kaget / Melongo", enCue: "wide-eyed shocked expression, parted mouth, jolted startled posture" },
  { value: "suspense", label: "Waspada / Tegang", enCue: "tense wary gaze, slightly furrowed brow, guarded alert posture" },
  { value: "fear", label: "Takut / Panik", enCue: "fearful wide eyes, tense trembling shoulders, defensive recoiling posture" },
  { value: "angry", label: "Marah / Kesal", enCue: "intense furrowed brows, clenched jaw, assertive leaning body posture" },
  { value: "sad", label: "Sedih / Murung", enCue: "downcast melancholic eyes, softened brow, slouched reflective posture" },
  { value: "menace", label: "Mengancam / Misterius", enCue: "piercing ominous stare, shadowed intense expression, imposing stillness" },
];

export const VALID_STORY_EMOTIONS: StoryEmotion[] = STORY_EMOTION_OPTIONS.map((o) => o.value);

export function getEmotionEnglishCue(emotion?: StoryEmotion | string | null): string {
  const hit = STORY_EMOTION_OPTIONS.find((o) => o.value === emotion);
  return hit ? hit.enCue : STORY_EMOTION_OPTIONS[0].enCue;
}
