// Genre-specific narrative, storyboard, visual, and audio rulebooks for nmcGen.
// Pure functions and data (no TS enums) so Node type-stripping tests run natively.

import type { AnimaticAtmosphere, AnimaticScorePreset } from "./animaticAudio.ts";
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
  story3dMood: "horror" | "cinema" | "action" | "studio";
  story3dWeather: "auto" | "rain" | "mist" | "embers" | "snow" | "none";
  story3dNarratorVoice: "id-ID-ArdiNeural" | "id-ID-GadisNeural";
  motionLook: "showcase" | "cinema" | "horror" | "clean";
  motionScore: AnimaticScorePreset;
  motionAtmosphere: AnimaticAtmosphere;
  requireDialogueQuotes: boolean;
  requireEraContext?: boolean;
}

export const STORY_GENRES: Record<StoryGenre, GenreRulebook> = {
  science: {
    id: "science",
    label: "Science / Edukasi",
    badge: "Sains",
    summary: "Hook paradoks spektakuler, analogi skala memukau, eksperimen nyata, klimaks fakta mengguncang, lalu plot twist ilmiah yang membalik cara pandang penonton.",
    recommendedVisualStyleId: "stylized-3d",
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
      "Kamu adalah kreator dokumenter sains pendek kelas dunia berbahasa Indonesia (gaya Kurzgesagt / Veritasium / cinema science shorts, 35-45 detik). Gaya ceritamu SPEKTAKULER, memukau secara visual, segar tanpa klise buku teks, menggelora membangun rasa takjub, dan selalu diakhiri PLOT TWIST ILMIAH yang membalik total cara pandang penonton.",
    scriptRules: [
      "SEGMEN 1 (Hook Paradoks Spektakuler): Langsung ledakkan rasa penasaran lewat paradoks visual memukau atau rahasia alam mengejutkan dalam kalimat pertama — tanam 1 detail kecil yang nanti meledak maknanya di Segmen 5.",
      "SEGMEN 2 (Mekanisme & Skala Memukau): Tunjukkan cara kerjanya lewat visual kontras skala ekstrem (mikro ke kosmis) atau analogi konkret segar yang belum klise.",
      "SEGMEN 3 (Eksperimen / Pembuktian Nyata): Perlihatkan eksperimen dramatis, simulasi berenergi tinggi, atau momen pembuktian yang bikin penonton terpaku.",
      "SEGMEN 4 (Klimaks Fakta Mengguncang): Ledakkan momen 'AHA!' terbesar — dampak spektakuler atau kebenaran ekstrem yang menghancurkan asumsi awal penonton!",
      "SEGMEN 5 (Plot Twist Ilmiah & Takeaway): Ungkap PLOT TWIST pamungkas yang mengait balik ke detail Segmen 1 — satu kalimat penutup tajam yang bikin penonton merinding takjub dan langsung teringat seumur hidup.",
      "Gunakan format Narator: \"...\" dengan ritme bertenaga & menggugah, dan pakai dialog tokoh hanya untuk reaksi autentik atau peragaan singkat.",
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
    story3dMood: "studio",
    story3dWeather: "none",
    story3dNarratorVoice: "id-ID-GadisNeural",
    motionLook: "showcase",
    motionScore: "studio_showcase",
    motionAtmosphere: "none",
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
      "Kamu adalah penulis sketsa komedi pendek jenius berbahasa Indonesia (durasi 35-45 detik) dengan energi kinetik menggelora, situasi super fresh tak terduga, eskalasi makin gila, punchline meledak, dan ABSOLUT PLOT TWIST pamungkas yang bikin penonton ngakak kaget sambil bilang 'ANJIR GA NYANGKA!'.",
    scriptRules: [
      "SEGMEN 1 (Hook Pede & Benih Jebakan): Langsung masuk ke aksi sok keren/pede ekstrem dengan 1 benda atau kalimat polos (benih jebakan) yang kelak membalik total di Segmen 5.",
      "SEGMEN 2 (Salah Paham Kilat & Aksi): Aksi pede tokoh langsung memicu kekeliruan beruntun super cepat yang disaksikan lawan bicara dengan reaksi kontras tajam.",
      "SEGMEN 3 (Kekacauan Spektakuler): Tokoh nekat menutupi kesalahannya dengan manuver makin absurd dan dramatis ala film aksi sehingga situasi meledak di luar kendali.",
      "SEGMEN 4 (Klimaks Punchline Meledak): Puncak kekacauan paling epik — kebenaran memalukan atau aksi nekat pamungkas meledak di depan semua orang!",
      "SEGMEN 5 (Absolut Plot Twist & Callback): Di detik terakhir saat penonton mengira sudah selesai, ungkap PLOT TWIST 180 derajat yang membalik benda/kalimat Segmen 1 + 1 baris deadpan maut!",
      "Setiap segmen WAJIB berisi 1-2 baris dialog tektokan super tajam (maksimal 12 kata per baris) dengan nama pembicara jelas.",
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
    story3dMood: "cinema",
    story3dWeather: "none",
    story3dNarratorVoice: "id-ID-ArdiNeural",
    motionLook: "clean",
    motionScore: "morning_warm",
    motionAtmosphere: "none",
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
      "Kamu adalah sutradara & penulis film thriller/horor pendek kelas festival berbahasa Indonesia (gaya Black Mirror / Ari Aster / Joko Anwar, durasi 35-45 detik). Karyamu SEGAR, tidak pernah klise, penuh ketegangan menggelora, spektakel visual yang bikin merinding, dan ALWAYS ditutup ABSOLUT PLOT TWIST jenius yang membalik 180 derajat realitas sejak Segmen 1!",
    scriptRules: [
      "SEGMEN 1 (Hook Mencekam & Benih Petunjuk): Langsung buka di detik kejanggalan konkret terjadi — tokoh AKTIF bertindak dan ada 1 detail kecil konkret (benda/angka/kalimat/kebiasaan) yang tampak sepele tetapi menjadi kunci ledakan twist Segmen 5!",
      "SEGMEN 2 (Teror Nyata & Penyelidikan): Tokoh nekat menyelidiki atau melawan kejanggalan itu; gangguan fisik yang tak masuk akal dan mencekam langsung menghantam secara nyata.",
      "SEGMEN 3 (Krisis Terjebak & Eskalasi): Jalan keluar tertutup dramatis; ritme makin liar & menggelora, taruhan nyawa memuncak, dan setengah kebenaran mengerikan terungkap namun masih menipu ekspektasi penonton.",
      "SEGMEN 4 (Klimaks Konfrontasi Memukau): Momen puncak paling spektakuler & brutal secara emosional! Tokoh mengambil keputusan nekat penuh adrenalin berhadapan langsung dengan sumber ancaman hingga seolah berhasil menang/lolos.",
      "SEGMEN 5 (Absolut Plot Twist Pamungkas — WAJIB 180° REVERSAL): Tepat saat penonton menarik napas lega, 1 detail dari Segmen 1 terungkap makna aslinya — MEMBALIK TOTAL siapa pemburu dan siapa mangsa, atau realitas tempat itu, dalam 1 gambar terakhir & 1 kalimat penutup yang bikin penonton ternganga merinding!",
      "Gunakan aksi fisik kinetik & bisikan/teriakan pendek menusuk; buat setiap detik terasa mahal dan sinematik.",
    ],
    forbiddenRules: [
      "DILARANG mengakhiri cerita menggantung, terpotong di tengah ketegangan, atau memakai ending klise hampa seperti 'lampu padam', 'semuanya menjadi gelap', 'bus terus melaju', atau 'ia hanya terdiam menatap bayangan'.",
      "DILARANG KERAS memakai twist basi pasaran AI ('ternyata cuma mimpi', 'terbangun di rumah sakit', atau 'ternyata tokohnya sudah mati/nama di nisan') KECUALI diminta eksplisit oleh pengguna — ciptakan ABSOLUT PLOT TWIST yang benar-benar SEGAR dan tak tertebak!",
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
    story3dMood: "horror",
    story3dWeather: "rain",
    story3dNarratorVoice: "id-ID-ArdiNeural",
    motionLook: "horror",
    motionScore: "horror_drone",
    motionAtmosphere: "rain",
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
      "Kamu adalah sutradara dokumenter epik sejarah pendek berbahasa Indonesia (durasi 35-45 detik) dengan skala sinematik megah, ketegangan politik/manusiawi yang menggelora, bebas anakronisme, dan selalu mengungkap fakta/ironi sejarah tak terduga sebagai plot twist pamungkas yang membekas.",
    scriptRules: [
      "SEGMEN 1 (Hook Epik & Situasi Genting): Sebutkan era/tahun dan tempat nyata secara eksplisit langsung pada momen krisis kolosal yang memukau mata — sisipkan 1 benda/keputusan kecil yang bakal mengubah sejarah.",
      "SEGMEN 2 (Intrik & Pemicu Krisis): Tunjukkan pengkhianatan, surat rahasia, atau keputusan berani yang menyulut badai besar.",
      "SEGMEN 3 (Eskalasi & Taruhan Besar): Perlihatkan tekanan hidup-mati dan skala taruhan dahsyat yang membuat darah berdesir.",
      "SEGMEN 4 (Klimaks Titik Balik Spektakuler): Gambarkan momen paling epik & menentukan secara visual dahsyat (aksi/deklarasi/benturan puncak yang mengubah peta sejarah).",
      "SEGMEN 5 (Plot Twist Sejarah & Warisan): Ungkap ironi sejarah atau fakta tersembunyi yang membalik makna benda/keputusan Segmen 1 sekaligus menutup warisannya secara menggetarkan.",
      "Gunakan narasi dokumenter sinematik berwibawa (`Narator: \"...\"`), dipadukan 1 kutipan tajam tokoh era tersebut bila relevan.",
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
    story3dMood: "cinema",
    story3dWeather: "mist",
    story3dNarratorVoice: "id-ID-ArdiNeural",
    motionLook: "cinema",
    motionScore: "cinematic_pad",
    motionAtmosphere: "golden",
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
      "Kamu adalah penulis skenario film pendek kelas dunia berbahasa Indonesia (gaya Love Death + Robots / Omeleto / Christopher Nolan short films, durasi 35-45 detik). Ceritamu SPEKTAKULER, segar penuh orisinalitas, memompa adrenalin dan emosi secara menggelora, serta selalu memuncak pada ABSOLUT PLOT TWIST yang bikin penonton terpaku dan langsung ingin menonton ulang dari Segmen 1!",
    scriptRules: [
      "SEGMEN 1 (Hook Memukau & Benih Rahasia): Langsung buka dengan adegan visual memikat yang penuh energi — kenalkan tokoh aktif, misi mendesak, dan tanam 1 detail kecil konkret (benda/kalimat/gesture) yang tampak polos padahal kunci twist Segmen 5!",
      "SEGMEN 2 (Taruhan Menggelora & Aksi): Rintangan nyata langsung menghantam; tokoh mengambil langkah berani dengan taruhan besar (waktu, nyawa, rahasia, atau orang tercinta) sehingga ritme makin memanas.",
      "SEGMEN 3 (Krisis Mengguncang & Dilema): Rencana tokoh hancur atau pengkhianatan/dilema brutal muncul di titik paling genting — emosi bergejolak maksimal.",
      "SEGMEN 4 (Klimaks Spektakuler & Penentu): Puncak spektakuler paling memukau! Tokoh melakukan aksi nekat/pengorbanan terbesar yang membuat jantung berdebar kencang.",
      "SEGMEN 5 (Absolut Plot Twist & Resolusi): Ungkap ABSOLUT PLOT TWIST yang membalik total makna benda/kalimat Segmen 1 — menggetarkan jiwa, 100% masuk akal, dan tuntas sampai titik terakhir!",
      "Sertakan minimal 1-2 baris dialog tajam penuh subteks yang menggerakkan konflik & emosi di setiap segmen.",
    ],
    forbiddenRules: [
      "DILARANG mengubah genre/suasana ide pengguna (misal mengubah drama/sci-fi menjadi horor hantu yang tidak diminta).",
      "DILARANG KERAS memakai ending basi/klise ('ternyata semua cuma mimpi', 'terbangun di rumah sakit', atau berhenti menggantung tanpa penyelesaian).",
      "DILARANG menulis cerita datar, pasif, atau klise — setiap segmen wajib terasa hidup, segar, sinematik, dan menggelora!",
    ],
    assetRules: [
      "Hanya ekstrak karakter, lokasi, dan properti yang benar-benar tampil di naskah dengan ciri fisik dan waktu/cuaca konsisten.",
    ],
    storyboardRules: [
      "Jaga perkembangan aksi sebab-akibat di tiap panel, variasi framing dan sudut kamera, serta konsistensi pencahayaan.",
    ],
    story3dMood: "cinema",
    story3dWeather: "auto",
    story3dNarratorVoice: "id-ID-ArdiNeural",
    motionLook: "cinema",
    motionScore: "cinematic_pad",
    motionAtmosphere: "none",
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
