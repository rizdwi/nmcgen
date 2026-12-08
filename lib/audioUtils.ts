// Pure Web-API / Cloudflare Workers compatible TTS helpers & PCM16 -> WAV encoder.
// Zero Node-only dependencies so both vinext/Cloudflare Workers and Node native tests work cleanly.

import type {
  EndCardStyle,
  StoryGenre,
  SubtitleStyle,
  TtsProviderKind,
  VoAudioMode,
} from "./types.ts";

export interface TtsVoiceOption {
  id: string;
  provider: TtsProviderKind;
  label: string;
  tone: string;
  recommendedFor?: StoryGenre[];
}

export const TTS_VOICE_CATALOG: TtsVoiceOption[] = [
  // Gemini 2.5 Flash Native TTS prebuilt voices (excellent natural Indonesian & English!)
  {
    id: "Puck",
    provider: "gemini",
    label: "Puck (Pria · Lincah & Casual)",
    tone: "energetic, crisp, conversational explainer",
    recommendedFor: ["pov-explainer", "science", "komedi"],
  },
  {
    id: "Zephyr",
    provider: "gemini",
    label: "Zephyr (Netral · Cerah & Rapi)",
    tone: "bright, articulate, friendly narrator",
    recommendedFor: ["pov-explainer", "science"],
  },
  {
    id: "Charon",
    provider: "gemini",
    label: "Charon (Pria · Hangat & Sinematik)",
    tone: "deep, calm, cinematic thriller & mystery storyteller",
    recommendedFor: ["pov-series", "horror", "history"],
  },
  {
    id: "Fenrir",
    provider: "gemini",
    label: "Fenrir (Pria · Berat & Intens)",
    tone: "low, gripping, dramatic suspense narrator",
    recommendedFor: ["pov-series", "horror"],
  },
  {
    id: "Kore",
    provider: "gemini",
    label: "Kore (Wanita · Jernih & Tegas)",
    tone: "clear, warm, composed storyteller",
    recommendedFor: ["pov-explainer", "umum", "history"],
  },
  {
    id: "Aoede",
    provider: "gemini",
    label: "Aoede (Wanita · Lembut & Intim)",
    tone: "intimate, expressive, emotional narrative voice",
    recommendedFor: ["pov-series", "umum"],
  },
  // OpenAI TTS voices (gpt-4o-mini-tts / tts-1)
  {
    id: "onyx",
    provider: "openai",
    label: "Onyx (Pria · Sinematik & Dalam)",
    tone: "deep, composed, suspenseful narrator",
    recommendedFor: ["pov-series", "horror", "history"],
  },
  {
    id: "alloy",
    provider: "openai",
    label: "Alloy (Netral · Lugas & Cepat)",
    tone: "crisp, upbeat, modern explainer narrator",
    recommendedFor: ["pov-explainer", "science"],
  },
  {
    id: "nova",
    provider: "openai",
    label: "Nova (Wanita · Hangat & Energik)",
    tone: "warm, engaging, crisp storytelling",
    recommendedFor: ["pov-explainer", "umum"],
  },
  {
    id: "echo",
    provider: "openai",
    label: "Echo (Pria · Tenang & Intim)",
    tone: "calm, steady, thoughtful inner-voice narrator",
    recommendedFor: ["pov-series", "umum"],
  },
  {
    id: "sage",
    provider: "openai",
    label: "Sage (Netral · Tenang & Dokumenter)",
    tone: "measured, articulate documentary voice",
    recommendedFor: ["history", "science", "pov-explainer"],
  },
];

export function defaultTtsVoiceForGenre(
  genre?: StoryGenre | string | null,
  provider: TtsProviderKind = "gemini",
): string {
  const list = TTS_VOICE_CATALOG.filter((v) => v.provider === provider);
  const hit = genre ? list.find((v) => v.recommendedFor?.includes(genre as StoryGenre)) : undefined;
  return hit?.id ?? list[0]?.id ?? (provider === "openai" ? "alloy" : "Puck");
}

export function defaultVoAudioModeForGenre(genre?: StoryGenre | string | null): VoAudioMode {
  if (genre === "pov-explainer" || genre === "pov-series") return "tts-external";
  return "veo-native";
}

export function defaultSubtitleStyleForGenre(genre?: StoryGenre | string | null): SubtitleStyle {
  if (genre === "pov-explainer") return "explainer-bold";
  return "cinema-serif";
}

export function defaultEndCardStyleForGenre(genre?: StoryGenre | string | null): EndCardStyle {
  if (genre === "pov-series") return "smash-cut";
  return "overlay";
}

/** Builds clean delivery instructions for Gemini 2.5 Flash TTS / OpenAI gpt-4o-mini-tts. */
export function buildTtsDeliveryInstruction(opts: {
  genre?: StoryGenre | string | null;
  delivery?: string;
  narratorVoice?: string;
}): string {
  const customDelivery = String(opts.delivery ?? "").trim();
  const base =
    opts.genre === "pov-explainer"
      ? "Speak natural Indonesian at a brisk, engaging, friendly casual explainer pace (~150 WPM) like a smart friend explaining a fascinating chain reaction. Clear diction, punchy inflection on pivot words ('tapi', 'jadi', 'sekarang'), zero robotic stiffness."
      : opts.genre === "pov-series"
        ? "Speak natural Indonesian in a calm, intimate, slightly hushed cinematic storytelling tone (~120 WPM) as a second-person inner-voice narrator. Measured pauses before tense reveals, grounded realism, zero melodramatic shouting."
        : opts.genre === "horror"
          ? "Speak natural Indonesian in a low, tense, atmospheric thriller narration tone with subtle pauses."
          : opts.genre === "history"
            ? "Speak natural Indonesian in an authoritative, dignified cinema documentary narration tone."
            : "Speak natural, expressive, conversational Indonesian with clear studio diction.";
  const extras = [
    customDelivery ? `Specific beat delivery: ${customDelivery}.` : "",
    opts.narratorVoice?.trim() ? `Voice character: ${opts.narratorVoice.trim()}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return extras ? `${base} ${extras}` : base;
}

/** Parses sample rate (Hz) from Gemini PCM MIME strings like "audio/L16;codec=pcm;rate=24000". */
export function parsePcmRateFromMime(mimeType?: string | null): number {
  const raw = String(mimeType ?? "");
  const m = raw.match(/rate=(\d{4,6})/i);
  if (m) {
    const rate = Number(m[1]);
    if (Number.isFinite(rate) && rate >= 8000 && rate <= 96000) return rate;
  }
  return 24000;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(base64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Wraps raw little-endian PCM16 audio bytes (as returned by Gemini 2.5 Flash Native TTS)
 * with a standard 44-byte RIFF/WAVE header so every browser (Chrome, Safari/iOS, Orion) decodes it natively.
 */
export function pcm16ToWavBytes(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16,
): Uint8Array {
  const dataSize = pcmBytes.byteLength;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  wav.set(pcmBytes, 44);
  return wav;
}

export function buildWavDataUrlFromPcmBase64(pcmBase64: string, sampleRate = 24000): string {
  const pcmBytes = base64ToUint8Array(pcmBase64);
  const wavBytes = pcm16ToWavBytes(pcmBytes, sampleRate, 1, 16);
  return `data:audio/wav;base64,${uint8ArrayToBase64(wavBytes)}`;
}

/** Converts a base64 audio data URL into a browser Blob cleanly. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) {
    throw new Error("Format data URL audio tidak valid.");
  }
  const bytes = base64ToUint8Array(m[2]);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: m[1] });
}
