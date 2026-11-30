"use client";
import {
  DEFAULT_CLOUDFLARE_ID,
  DEFAULT_EXTENSION_IMAGE_ID,
  DEFAULT_FLOW_EXTENSION_ID,
  defaultProfiles,
  isTrustedExtensionBridgeEvent,
  resolveActiveImageProfileId,
} from "./presets";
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
  source: "flow-upload" | "flow-extension";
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
    imageProfileId: DEFAULT_FLOW_EXTENSION_ID,
    lastProjectId: "",
    flowDefaultMigrated: true,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const merged: NmcSettings = { ...fallback, ...raw };
    const existingIds = new Set(merged.profiles.map((p) => p.id));
    const missing = defaultProfiles().filter((def) => !existingIds.has(def.id));
    if (missing.length > 0) {
      merged.profiles = [...missing, ...merged.profiles];
    }
    // Upgrade legacy default Flow profile label/model to Nano Banana 2 Lite.
    merged.profiles = merged.profiles.map((p) =>
      p.id === DEFAULT_FLOW_EXTENSION_ID && (!p.imageModel || p.imageModel === "google-flow")
        ? { ...p, name: "Google Flow Extension (Nano Banana)", imageModel: "nano-banana-2-lite" }
        : p,
    );
    if (!merged.textProfileId) merged.textProfileId = DEFAULT_CLOUDFLARE_ID;
    // One-time migration from Gemini Web Extension to Google Flow Extension (Nano Banana) to avoid Gemini Web rate limits.
    let didMigrateFlowDefault = false;
    if (!raw.flowDefaultMigrated) {
      if (!merged.imageProfileId || merged.imageProfileId === DEFAULT_EXTENSION_IMAGE_ID) {
        merged.imageProfileId = DEFAULT_FLOW_EXTENSION_ID;
      }
      merged.flowDefaultMigrated = true;
      didMigrateFlowDefault = true;
    }
    // Migrate legacy Cloudflare/Anthropic or missing image profiles to Google Flow Extension;
    // API profiles that may use server env keys are reconciled after /api/runtime loads.
    merged.imageProfileId = resolveActiveImageProfileId({
      profiles: merged.profiles,
      imageProfileId: merged.imageProfileId,
      hasBrowserKey: (id) => Boolean(getApiKey(id)),
    });
    if (didMigrateFlowDefault) {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
      } catch {
        // ignore quota errors
      }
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
  action: "PING_BRIDGE" | "GENERATE_IMAGE_JOB" | "GENERATE_VIDEO_JOB",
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

    const pageOrigin = window.location.origin || "";
    const targetOrigin = pageOrigin && pageOrigin !== "null" ? pageOrigin : "*";

    function onMessage(event: MessageEvent) {
      if (
        !isTrustedExtensionBridgeEvent({
          isSameWindow: event.source === window,
          eventOrigin: event.origin || "",
          pageOrigin,
        })
      ) {
        return;
      }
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
      targetOrigin,
    );
  });
}

export interface ExtensionBridgePing {
  ok: boolean;
  version?: string;
  tabConnected?: boolean;
  reason?: string;
  flowTabConnected?: boolean;
  flowReason?: string;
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
    return { ok: false, tabConnected: false, flowTabConnected: false, error: (err as Error).message };
  }
}

export async function callGeminiExtensionImage(payload: {
  prompt: string;
  target?: "gemini" | "flow";
  modelPreference?: string;
  aspectRatio?: ImageAspect;
  outputCount?: number;
  referenceImages?: string[];
  reuseAttachedRefs?: boolean;
  projectId?: string;
  timeoutMs?: number;
}): Promise<AiCallResponse> {
  const target = payload.target === "flow" ? "flow" : "gemini";
  const ping = await probeGeminiExtensionBridge();
  if (!ping.ok) {
    return {
      ok: false,
      error: `${ping.error} Pasang ekstensi nmcGen Bridge di Orion/Chrome lalu refresh halaman ini.`,
    };
  }
  if (target === "flow") {
    if (!ping.flowTabConnected) {
      return {
        ok: false,
        error: `${ping.flowReason || "Tab Google Flow belum terbuka."} Buka https://labs.google/fx/tools/flow atau https://flow.google.com dan login, lalu ulangi.`,
      };
    }
  } else if (!ping.tabConnected) {
    return {
      ok: false,
      error: `${ping.reason || "Tab https://gemini.google.com belum terbuka."} Buka dan login di tab Gemini Web, lalu ulangi.`,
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
        target,
        modelPreference: target === "flow" ? payload.modelPreference || "nano-banana-2-lite" : undefined,
        prompt: payload.prompt,
        aspectRatio: payload.aspectRatio || (target === "flow" ? "9:16" : ""),
        outputCount: target === "flow" ? Math.max(1, Math.min(4, payload.outputCount || 1)) : undefined,
        referenceImages: payload.referenceImages || [],
        reuseAttachedRefs: Boolean(payload.reuseAttachedRefs),
        projectId: payload.projectId || "",
        timeoutMs: payload.timeoutMs || 150000,
      },
      240_000,
      target === "flow"
        ? "Ekstensi Google Flow tidak merespons dalam 240 detik."
        : "Ekstensi Gemini Web tidak merespons dalam 240 detik.",
    );
    if (!res?.ok || !res.image) {
      return {
        ok: false,
        error:
          res?.error ||
          (target === "flow"
            ? "Ekstensi gagal mengambil gambar dari Google Flow."
            : "Ekstensi gagal mengambil gambar dari Gemini Web."),
      };
    }
    return {
      ok: true,
      image: res.image,
      usedModel: res.usedModel || (target === "flow" ? "nano-banana-2-lite" : "gemini-web-extension"),
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export interface FlowExtensionVideoResponse {
  ok: boolean;
  videoDataUrl?: string;
  src?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  usedModel?: string;
  videoMode?: string;
  refAttachMethod?: string;
  refReused?: boolean;
  error?: string;
  code?: string;
}

export async function callFlowExtensionVideo(payload: {
  prompt: string;
  frames?: string[];
  videoMode?: "ingredients" | "frames";
  reuseAttachedRefs?: boolean;
  projectId?: string;
  aspectRatio?: "9:16" | "16:9";
  durationSec?: number;
  outputCount?: number;
  timeoutMs?: number;
}): Promise<FlowExtensionVideoResponse> {
  const ping = await probeGeminiExtensionBridge();
  if (!ping.ok) {
    return {
      ok: false,
      error: `${ping.error} Pasang ekstensi nmcGen Bridge (v2.7.0) di Orion/Chrome lalu refresh halaman ini.`,
    };
  }
  if (!ping.flowTabConnected) {
    return {
      ok: false,
      error: `${ping.flowReason || "Tab Google Flow belum terbuka."} Buka https://labs.google/fx/tools/flow, login, lalu ulangi.`,
    };
  }

  const jobTimeoutMs = Math.max(60_000, Math.min(540_000, payload.timeoutMs || 420_000));
  try {
    const res = await sendExtensionBridgeRequest<FlowExtensionVideoResponse>(
      "GENERATE_VIDEO_JOB",
      {
        target: "flow",
        prompt: payload.prompt,
        frames: payload.frames || [],
        videoMode: payload.videoMode || "frames",
        reuseAttachedRefs: Boolean(payload.reuseAttachedRefs),
        projectId: payload.projectId || "",
        aspectRatio: payload.aspectRatio || "9:16",
        durationSec: payload.durationSec || 8,
        outputCount: Math.max(1, Math.min(4, payload.outputCount || 1)),
        timeoutMs: jobTimeoutMs,
      },
      jobTimeoutMs + 60_000,
      `Ekstensi Google Flow tidak membalas dalam ${Math.round((jobTimeoutMs + 60_000) / 1000)} detik.`,
    );
    if (!res?.ok || !res.videoDataUrl) {
      return {
        ok: false,
        code: res?.code,
        error: res?.error || "Ekstensi gagal mengambil berkas video MP4 dari Google Flow.",
      };
    }
    return {
      ...res,
      ok: true,
      usedModel: res.usedModel || "google-flow-extension",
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
    reuseAttachedRefs?: boolean;
    projectId?: string;
  } = {},
): Promise<AiCallResponse> {
  if (profile.kind === "GeminiWebExtension" || profile.kind === "FlowWebExtension") {
    const isFlow = profile.kind === "FlowWebExtension";
    if (op === "image") {
      return callGeminiExtensionImage({
        target: isFlow ? "flow" : "gemini",
        modelPreference: isFlow ? profile.imageModel || "nano-banana-2-lite" : undefined,
        prompt: payload.prompt || "",
        aspectRatio: payload.aspectRatio,
        referenceImages: payload.referenceImages,
        reuseAttachedRefs: payload.reuseAttachedRefs,
        projectId: payload.projectId,
        timeoutMs: Math.max(60_000, (profile.timeoutSecs || 180) * 1000),
      });
    }
    if (op === "test" || op === "discover") {
      const ping = await probeGeminiExtensionBridge();
      if (!ping.ok) {
        return { ok: false, error: ping.error };
      }
      if (isFlow) {
        return {
          ok: true,
          text: ping.flowTabConnected
            ? "Ekstensi Google Flow Bridge aktif dan tab Google Flow siap (Nano Banana 0 kredit untuk gambar & Veo untuk video)."
            : `Ekstensi aktif, tetapi tab Google Flow belum siap: ${ping.flowReason || "buka https://labs.google/fx/tools/flow"}.`,
          discovered: {
            textModels: [],
            imageModels: ["nano-banana-2-lite", "nano-banana-2", "nano-banana-pro", "google-flow"],
            totalCount: 4,
            fetchedAt: Date.now(),
          },
        };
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
      error: `${isFlow ? "Google Flow Extension (Nano Banana)" : "Gemini Web Extension"} khusus untuk generate gambar/video. Gunakan provider teks (mis. Cloudflare Workers AI) untuk naskah & beat.`,
    };
  }

  if (op === "image" && profile.kind === "CloudflareAI") {
    return {
      ok: false,
      error: "Generate gambar via Cloudflare Workers AI telah dihapus. Pilih Google Flow Extension (Nano Banana) di Pengaturan AI.",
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
