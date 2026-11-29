"use client";
import { DEFAULT_CLOUDFLARE_ID, DEFAULT_EXTENSION_IMAGE_ID, defaultProfiles } from "./presets";
import type { ImageAspect, NmcProject, NmcSettings, ProviderProfile } from "./types";

const DB_NAME = "nmcgen-db";
const DB_VERSION = 2;
const STORE_NAME = "projects";
const CLIP_VIDEO_STORE = "clip_videos";
const SETTINGS_KEY = "nmcgen.settings";
const KEYS_KEY = "nmcgen.keys";

export interface StoredClipVideo {
  id: string;
  projectId: string;
  clipId: string;
  blob: Blob;
  filename: string;
  source: "flow-upload" | "omni-api";
  updatedAt: number;
}

const openDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
      if (!req.result.objectStoreNames.contains(CLIP_VIDEO_STORE)) {
        req.result.createObjectStore(CLIP_VIDEO_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function runTx<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  storeName = STORE_NAME,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction(storeName, mode).objectStore(storeName));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const projectDb = {
  list: () => runTx<NmcProject[]>("readonly", (s) => s.getAll()),
  get: (id: string) => runTx<NmcProject | undefined>("readonly", (s) => s.get(id)),
  put: (project: NmcProject) => runTx("readwrite", (s) => s.put(project)),
  del: (id: string) => runTx("readwrite", (s) => s.delete(id)),
};

export const clipVideoDb = {
  key: (projectId: string, clipId: string) => `${projectId}:${clipId}`,
  listByProject: async (projectId: string): Promise<StoredClipVideo[]> => {
    const all = await runTx<StoredClipVideo[]>("readonly", (s) => s.getAll(), CLIP_VIDEO_STORE);
    return all.filter((item) => item.projectId === projectId);
  },
  get: (projectId: string, clipId: string) =>
    runTx<StoredClipVideo | undefined>(
      "readonly",
      (s) => s.get(`${projectId}:${clipId}`),
      CLIP_VIDEO_STORE,
    ),
  put: (entry: StoredClipVideo) => runTx("readwrite", (s) => s.put(entry), CLIP_VIDEO_STORE),
  del: (projectId: string, clipId: string) =>
    runTx("readwrite", (s) => s.delete(`${projectId}:${clipId}`), CLIP_VIDEO_STORE),
  delByProject: async (projectId: string): Promise<void> => {
    const items = await clipVideoDb.listByProject(projectId);
    for (const item of items) {
      await runTx("readwrite", (s) => s.delete(item.id), CLIP_VIDEO_STORE);
    }
  },
};

export function loadSettings(): NmcSettings {
  const fallback: NmcSettings = {
    profiles: defaultProfiles(),
    textProfileId: DEFAULT_CLOUDFLARE_ID,
    imageProfileId: DEFAULT_EXTENSION_IMAGE_ID,
    lastProjectId: "",
  };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const merged: NmcSettings = { ...fallback, ...raw };
    const existingIds = new Set(merged.profiles.map((p) => p.id));
    const missing = defaultProfiles().filter((def) => !existingIds.has(def.id));
    if (missing.length > 0) {
      merged.profiles = [...missing, ...merged.profiles];
    }
    if (!merged.textProfileId) merged.textProfileId = DEFAULT_CLOUDFLARE_ID;
    // Migrate legacy Cloudflare or keyless API image profiles to Gemini Web Extension.
    const activeImgProf = merged.profiles.find((p) => p.id === merged.imageProfileId);
    const needsBrowserKey =
      activeImgProf &&
      activeImgProf.kind !== "GeminiWebExtension" &&
      activeImgProf.kind !== "OpenAICompatible";
    if (
      !activeImgProf ||
      activeImgProf.kind === "CloudflareAI" ||
      (needsBrowserKey && !getApiKey(activeImgProf.id))
    ) {
      merged.imageProfileId = DEFAULT_EXTENSION_IMAGE_ID;
    }
    return merged;
  } catch {
    return fallback;
  }
}

export function saveSettings(settings: NmcSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function loadKeys(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEYS_KEY) || "{}");
  } catch {
    return {};
  }
}

export function getApiKey(profileId: string): string {
  return loadKeys()[profileId] ?? "";
}

export function setApiKey(profileId: string, key: string) {
  const map = loadKeys();
  if (key.trim()) map[profileId] = key.trim();
  else delete map[profileId];
  localStorage.setItem(KEYS_KEY, JSON.stringify(map));
}

export function getKeyHint(profileId: string): string {
  const k = getApiKey(profileId);
  return k ? `••••${k.slice(-4)}` : "";
}

export async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Gagal membaca berkas lokal."));
    reader.readAsDataURL(file);
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export interface AiCallResponse {
  ok: boolean;
  text?: string;
  image?: string;
  error?: string;
  usedModel?: string;
  fallbackNotes?: string[];
  discovered?: {
    textModels: string[];
    imageModels: string[];
    totalCount: number;
    fetchedAt: number;
  };
}

const EXTENSION_BRIDGE_CHANNEL = "NMCGEN_GEMINI_IMAGE_BRIDGE_V1";

function sendExtensionBridgeRequest<T>(
  action: "PING_BRIDGE" | "GENERATE_IMAGE_JOB",
  payload: unknown,
  timeoutMs: number,
  timeoutError: string,
): Promise<T> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Bridge ekstensi hanya berjalan di browser."));
  }
  const requestId = `ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
    const finish = (response: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(timeoutError));
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.origin && event.origin !== window.location.origin && event.source !== window) return;
      const msg = event.data;
      if (!msg || msg.channel !== EXTENSION_BRIDGE_CHANNEL || msg.direction !== "to-page") return;
      if (msg.requestId !== requestId) return;
      finish(msg.response as T);
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        channel: EXTENSION_BRIDGE_CHANNEL,
        direction: "to-extension",
        requestId,
        action,
        payload,
      },
      "*",
    );
  });
}

export interface ExtensionBridgePing {
  ok: boolean;
  version?: string;
  tabConnected?: boolean;
  reason?: string;
  error?: string;
}

export async function probeGeminiExtensionBridge(): Promise<ExtensionBridgePing> {
  const marker =
    typeof document !== "undefined"
      ? document.documentElement?.getAttribute("data-gemini-image-bridge") || ""
      : "";
  const timeoutMsg = marker
    ? `Script ekstensi v${marker} aktif di halaman ini, tetapi background service worker tidak membalas dalam 5 detik. Coba Reload ekstensi di chrome://extensions.`
    : `Script ekstensi belum aktif di ${typeof window !== "undefined" ? window.location.origin : "halaman ini"}. Reload ekstensi di chrome://extensions lalu klik "Sambungkan Tab nmcGen" di Side Panel dan refresh halaman.`;
  try {
    return await sendExtensionBridgeRequest<ExtensionBridgePing>(
      "PING_BRIDGE",
      {},
      5000,
      timeoutMsg,
    );
  } catch (err) {
    return { ok: false, tabConnected: false, error: (err as Error).message };
  }
}

export async function callGeminiExtensionImage(payload: {
  prompt: string;
  aspectRatio?: ImageAspect;
  referenceImages?: string[];
  timeoutMs?: number;
}): Promise<AiCallResponse> {
  const ping = await probeGeminiExtensionBridge();
  if (!ping.ok) {
    return {
      ok: false,
      error: `${ping.error} Pasang folder extension/ dari gemini-image-bridge di chrome://extensions lalu refresh halaman ini.`,
    };
  }
  if (!ping.tabConnected) {
    return {
      ok: false,
      error: `${ping.reason || "Tab https://gemini.google.com belum terbuka."} Buka dan login di tab Gemini Web Chrome, lalu ulangi.`,
    };
  }

  try {
    const res = await sendExtensionBridgeRequest<{
      ok: boolean;
      image?: string;
      usedModel?: string;
      error?: string;
      code?: string;
    }>(
      "GENERATE_IMAGE_JOB",
      {
        prompt: payload.prompt,
        aspectRatio: payload.aspectRatio || "",
        referenceImages: payload.referenceImages || [],
        timeoutMs: payload.timeoutMs || 150000,
      },
      240_000,
      "Ekstensi Gemini Web tidak merespons dalam 240 detik.",
    );
    if (!res?.ok || !res.image) {
      return { ok: false, error: res?.error || "Ekstensi gagal mengambil gambar dari Gemini Web." };
    }
    return {
      ok: true,
      image: res.image,
      usedModel: res.usedModel || "gemini-web-extension",
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function callAi(
  profile: ProviderProfile,
  op: "test" | "discover" | "text" | "image",
  payload: {
    key?: string;
    system?: string;
    prompt?: string;
    aspectRatio?: "9:16" | "16:9" | "3:4" | "1:1";
    referenceImages?: string[];
  } = {},
): Promise<AiCallResponse> {
  if (profile.kind === "GeminiWebExtension") {
    if (op === "image") {
      return callGeminiExtensionImage({
        prompt: payload.prompt || "",
        aspectRatio: payload.aspectRatio,
        referenceImages: payload.referenceImages,
        timeoutMs: Math.max(60_000, (profile.timeoutSecs || 180) * 1000),
      });
    }
    if (op === "test" || op === "discover") {
      const ping = await probeGeminiExtensionBridge();
      if (!ping.ok) {
        return { ok: false, error: ping.error };
      }
      return {
        ok: true,
        text: ping.tabConnected
          ? "Ekstensi Gemini Web Image Bridge aktif dan tab gemini.google.com siap (tanpa API key)."
          : `Ekstensi aktif, tetapi tab Gemini belum siap: ${ping.reason || "buka https://gemini.google.com/app"}.`,
        discovered: {
          textModels: [],
          imageModels: ["gemini-web"],
          totalCount: 1,
          fetchedAt: Date.now(),
        },
      };
    }
    return {
      ok: false,
      error: "Gemini Web Extension khusus untuk generate gambar. Gunakan provider teks (mis. Cloudflare Workers AI) untuk naskah & beat.",
    };
  }

  if (op === "image" && profile.kind === "CloudflareAI") {
    return {
      ok: false,
      error: "Generate gambar via Cloudflare Workers AI telah dihapus. Pilih Gemini Web Extension (Chrome) di Pengaturan AI.",
    };
  }

  const key = payload.key !== undefined ? payload.key : getApiKey(profile.id);
  // Generate tidak boleh menggantung selamanya: batasi 240 detik agar
  // kegagalan tampil sebagai pesan error, bukan spinner tanpa akhir.
  const timeoutSignal =
    typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(240_000) : undefined;
  const res = await fetch("/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: timeoutSignal,
    body: JSON.stringify({
      profile,
      key: key || undefined,
      op,
      system: payload.system,
      prompt: payload.prompt,
      aspectRatio: payload.aspectRatio,
      referenceImages: payload.referenceImages,
    }),
  });
  return res.json();
}
