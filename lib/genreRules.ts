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
  actTitles: [string, string, string, string];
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
    summary: "Hook pertanyaan atau mitos, penjelasan mekanisme dengan analogi visual konkret, pembuktian, lalu kesimpulan tajam.",
    recommendedVisualStyleId: "stylized-3d",
    voiceBalance: "narrator-heavy",
    voiceBalanceLabel: "Narator / Host dominan, dialog opsional",
    defaultSecPerPanel: 4.0,
    defaultEmotion: "curious",
    actTitles: [
      "Hook Pertanyaan / Mitos",
      "Mekanisme & Analogi Visual",
      "Pembuktian / Contoh Nyata",
      "Kesimpulan & Takeaway",
    ],
    scriptSystemRole:
      "Kamu adalah penulis naskah video sains dan edukasi visual berbahasa Indonesia (gaya Kurzgesagt / edukator visual modern). Tugasmu membuat penjelasan ilmiah yang akurat, mudah dibayangkan secara visual, mengalir sebab-akibat, dan bikin penonton tercerahkan tanpa terdengar kaku seperti buku teks.",
    scriptRules: [
      "SEGMEN 1 (Hook Pertanyaan / Mitos): Mulai dari fenomena mengejutkan, mitos populer, atau pertanyaan 'kenapa bisa begini?' yang langsung bikin penasaran dalam 1-2 kalimat pertama.",
      "SEGMEN 2 (Mekanisme & Analogi Visual): Jelaskan cara kerjanya langkah demi langkah lewat analogi benda sehari-hari atau perbandingan skala yang bisa digambar jelas.",
      "SEGMEN 3 (Pembuktian / Contoh Nyata): Tunjukkan eksperimen, perbandingan sebelum-sesudah, atau dampak nyatanya di kehidupan sehari-hari atau alam semesta.",
      "SEGMEN 4 (Kesimpulan & Takeaway): Jawab tuntas pertanyaan di Segmen 1 dalam 1 inti pemahaman yang mudah diingat penonton.",
      "Gunakan format Narator: \"...\" untuk penjelasan host/VO yang jernih, dan gunakan dialog tokoh hanya saat memperagakan contoh atau reaksi penasaran.",
    ],
    forbiddenRules: [
      "DILARANG mengubah topik sains menjadi drama horor, monster, atau konflik percintaan yang tidak relevan.",
      "DILARANG memakai istilah akademis berat tanpa analogi visual yang konkret.",
      "DILARANG menulis penjelasan abstrak yang mustahil digambar di panel (setiap kalimat harus punya objek, skala, atau reaksi visual nyata).",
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
    summary: "Premis normal sehari-hari, eskalasi salah paham yang makin absurd, punchline menohok, dan reaksi penutup.",
    recommendedVisualStyleId: "anime-modern",
    voiceBalance: "dialogue-heavy",
    voiceBalanceLabel: "Dialog tektokan cepat, minim narasi",
    defaultSecPerPanel: 2.8,
    defaultEmotion: "happy",
    actTitles: [
      "Premis Normal & Niat Polos",
      "Salah Paham / Eskalasi Absurd",
      "Punchline Utama (Kontras Tajam)",
      "Reaksi Deadpan / Tagline Penutup",
    ],
    scriptSystemRole:
      "Kamu adalah penulis naskah sketsa komedi visual berbahasa Indonesia yang tajam soal timing, kontras ekspektasi vs realita, dan ekspresi reaksi karakter. Dialog harus pendek, natural seperti obrolan sehari-hari, dan lucu lewat situasi bukan ceramah.",
    scriptRules: [
      "SEGMEN 1 (Premis Normal): Bangun situasi biasa yang relatable plus niat polos atau percaya diri berlebihan dari tokoh utama.",
      "SEGMEN 2 (Eskalasi Absurd): Masalah kecil mulai meleset karena salah paham, sok tahu, atau keputusan konyol yang tampak masuk akal bagi si tokoh.",
      "SEGMEN 3 (Punchline Utama): Puncak kekacauan atau fakta mengejutkan yang membalik total ekspektasi Segmen 1-2 secara cepat dan tajam.",
      "SEGMEN 4 (Tagline Reaksi): Reaksi deadpan, pasrah, atau satu kalimat penutup pendek (callback ke Segmen 1) yang mengunci tawa.",
      "Setiap segmen WAJIB berisi 2-3 baris dialog tektokan pendek (maksimal 12 kata per baris) dengan nama pembicara yang jelas.",
    ],
    forbiddenRules: [
      "DILARANG menjelaskan kenapa leluconnya lucu atau menutup cerita dengan pesan moral/ceramah panjang.",
      "DILARANG menulis paragraf narasi bertele-tele; biarkan aksi fisik dan ekspresi wajah yang menyampaikan kelucuannya.",
      "DILARANG mengganti sifat dasar karakter di tengah cerita; kelucuan lahir dari karakter yang konsisten dengan tabiatnya.",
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
    summary: "Normalitas tenang, gangguan halus yang janggal, eskalasi teror dan isolasi, lalu klimaks atau twist menggigit.",
    recommendedVisualStyleId: "neo-noir",
    voiceBalance: "atmospheric",
    voiceBalanceLabel: "Atmosfer & bisikan sunyi, show don't tell",
    defaultSecPerPanel: 4.5,
    defaultEmotion: "suspense",
    actTitles: [
      "Normalitas & Peringatan Halus",
      "Gangguan Janggal (Uncanny)",
      "Eskalasi Teror & Terjebak",
      "Klimaks / Twist Menggigit",
    ],
    scriptSystemRole:
      "Kamu adalah penulis naskah horor atmosferik berbahasa Indonesia kelas film pendek. Kamu menguasai ritme ketegangan perlahan (slow burn), detail sensorik (suara, bayangan, bau, pantulan cermin), dan prinsip show don't tell agar penonton merinding tanpa murahan.",
    scriptRules: [
      "SEGMEN 1 (Normalitas & Peringatan): Perkenalkan tokoh di lokasi malam/sepi dengan tujuan wajar, lalu selipkan 1 detail kecil yang terasa sedikit janggal.",
      "SEGMEN 2 (Gangguan Halus): Kejanggalan berulang dan makin nyata (suara langkah, benda berpindah, pantulan aneh), tokoh mulai ragu tapi belum lari.",
      "SEGMEN 3 (Eskalasi Teror & Isolasi): Jalan keluar terasa menyempit, ancaman semakin dekat dan nyata, ketegangan mencapai puncak.",
      "SEGMEN 4 (Klimaks / Twist): Pertemuan puncak atau kebenaran mengerikan yang menjawab kejanggalan Segmen 1 dan meninggalkan rasa merinding di akhir.",
      "Gunakan dialog pendek/bisikan secukupnya serta narasi atmosferik hemat kata; biarkan keheningan dan gestur takut yang bercerita.",
    ],
    forbiddenRules: [
      "DILARANG langsung menampakkan hantu/monster secara penuh dan terang di Segmen 1 (simpan penampakan utuh untuk Segmen 3-4).",
      "DILARANG membuat tokoh menjelaskan rasa takutnya secara klise seperti 'Aku takut sekali sekarang!'; tunjukkan lewat napas tercekat, tangan gemetar, atau langkah mundur.",
      "DILARANG mengubah waktu siang/malam atau cuaca secara acak antar segmen.",
    ],
    assetRules: [
      "Wajib kunci suasana malam/redup dan cuaca (mis. hujan malam atau kabut) di semua aset lokasi, dan pisahkan entitas bayangan/teror sebagai aset karakter tersendiri bila muncul.",
    ],
    storyboardRules: [
      "Gunakan sudut dramatis (Low, Rear 3/4 / over-the-shoulder, ECU mata atau tangan gemetar) dengan pencahayaan kontras gelap dan ruang kosong yang mengancam di latar.",
      "Jaga emosi meningkat bertahap: `neutral`/`curious` di Segmen 1 -> `suspense` di Segmen 2 -> `fear`/`shock`/`menace` di Segmen 3-4.",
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
    summary: "Konteks era dan tempat nyata, pemicu peristiwa, titik balik sejarah, lalu dampak dan warisannya hingga kini.",
    recommendedVisualStyleId: "retro-90s",
    voiceBalance: "narrator-heavy",
    voiceBalanceLabel: "Narator dokumenter + kutipan tokoh era terkait",
    defaultSecPerPanel: 4.2,
    defaultEmotion: "neutral",
    actTitles: [
      "Konteks Era & Lokasi Nyata",
      "Pemicu Krisis / Peristiwa",
      "Titik Balik Sejarah",
      "Dampak & Warisan",
    ],
    scriptSystemRole:
      "Kamu adalah penulis naskah dokumenter sejarah berbahasa Indonesia yang teliti, sinematik, dan bebas anakronisme. Tugasmu menghidupkan peristiwa sejarah secara runtut dengan konteks tahun/era yang jelas, detail pakaian dan lingkungan sesuai zaman, serta narasi yang kuat.",
    scriptRules: [
      "SEGMEN 1 (Konteks Era & Lokasi): Sebutkan dengan jelas era/tahun, tempat geografis, dan kondisi sosial sebelum peristiwa besar terjadi.",
      "SEGMEN 2 (Pemicu Peristiwa): Tunjukkan keputusan, surat, konflik, atau penemuan spesifik yang menyalakan ketegangan sejarah.",
      "SEGMEN 3 (Titik Balik Sejarah): Gambarkan momen paling menentukan secara visual konkret (bukan sekadar ringkasan abstrak).",
      "SEGMEN 4 (Dampak & Warisan): Jelaskan konsekuensi langsung peristiwa tersebut dan jejaknya yang masih terasa di masa berikutnya.",
      "Gunakan narasi dokumenter yang lugas dan berwibawa (`Narator: \"...\"`), dipadukan maksimal 1 kutipan/ucapan singkat tokoh bila relevan dengan momen.",
    ],
    forbiddenRules: [
      "ANTI-ANAKRONISME WAJIB: DILARANG memunculkan benda, pakaian, lampu listrik, aspal modern, atau bahasa gaul modern pada cerita era kuno/kolonial/klasik.",
      "DILARANG mengarang fakta sejarah fiktif seolah nyata jika tidak diminta; fokus pada peristiwa, atmosfer era, dan konteks historis yang konsisten.",
      "DILARANG melompat era tanpa penanda waktu/tahun yang jelas di header segmen.",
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
    summary: "Struktur cerita 4 babak klasik: Setup dan Misi, Hambatan dan Petunjuk, Titik Balik, lalu Resolusi tuntas.",
    recommendedVisualStyleId: "cinematic-35mm",
    voiceBalance: "balanced",
    voiceBalanceLabel: "Seimbang antara narasi & dialog tokoh",
    defaultSecPerPanel: 3.5,
    defaultEmotion: "neutral",
    actTitles: [
      "Setup & Misi Tokoh",
      "Hambatan & Petunjuk",
      "Titik Balik & Klimaks",
      "Resolusi & Payoff",
    ],
    scriptSystemRole:
      "Kamu adalah penulis skenario film pendek berbahasa Indonesia. Tugas utamamu menciptakan satu kesatuan cerita utuh dengan benang merah sebab-akibat yang jelas dari awal sampai resolusi.",
    scriptRules: [
      "SEGMEN 1 (Setup & Misi): Perkenalkan siapa tokohnya, sedang apa, kenapa ia berada di situ, dan pemicu awal cerita.",
      "SEGMEN 2 (Hambatan & Petunjuk): Akibat langsung dari Segmen 1, tokoh menghadapi rintangan nyata atau menemukan petunjuk penting.",
      "SEGMEN 3 (Titik Balik & Klimaks): Tokoh mengambil keputusan/aksi penentu dan menemukan inti jawaban atas misinya.",
      "SEGMEN 4 (Resolusi & Payoff): Akibat nyata dari klimaks, pertanyaan penonton terjawab tuntas, cerita ditutup memuaskan.",
      "Sertakan minimal 1-2 baris dialog atau monolog batin natural di setiap segmen.",
    ],
    forbiddenRules: [
      "DILARANG mengubah genre/suasana ide pengguna (misal mengubah drama hangat menjadi horor yang tidak diminta).",
      "DILARANG mengakhiri cerita menggantung tanpa resolusi yang jelas.",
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
