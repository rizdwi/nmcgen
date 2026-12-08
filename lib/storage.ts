"use client";
import {
  DEFAULT_CLOUDFLARE_ID,
  DEFAULT_EXTENSION_IMAGE_ID,
  DEFAULT_FLOW_EXTENSION_ID,
  DEFAULT_GEMINI_ID,
  defaultProfiles,
  isStaleBridgeContextError,
  isTrustedExtensionBridgeEvent,
  resolveActiveImageProfileId,
  resolveActiveTextProfileId,
  STALE_BRIDGE_RECOVERY_MESSAGE,
} from "./presets";
import {
  buildUltraSafePolicyFallbackPrompt,
  isFlowPolicyRejectionError,
  sanitizePromptForFlowPolicy,
} from "./policyGuard";
import { dataUrlToBlob } from "./audioUtils";
import type { ImageAspect, NmcProject, NmcSettings, ProviderProfile, TtsProviderKind } from "./types";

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

const PROJECT_BGM_CLIP_ID = "__project_bgm__";
const PROJECT_MASTER_VO_CLIP_ID = "__project_master_vo__";
const VO_SEG_PREFIX = "__vo_seg__:";

function isSpecialMediaKey(clipId: string): boolean {
  return (
    clipId === PROJECT_BGM_CLIP_ID ||
    clipId === PROJECT_MASTER_VO_CLIP_ID ||
    clipId.startsWith(VO_SEG_PREFIX)
  );
}

export const clipVideoDb = {
  key: (projectId: string, clipId: string) => `${projectId}:${clipId}`,
  listByProject: async (projectId: string): Promise<StoredClipVideo[]> => {
    const all = await runTx<StoredClipVideo[]>("readonly", (s) => s.getAll(), CLIP_VIDEO_STORE);
    return all.filter((item) => item.projectId === projectId && !isSpecialMediaKey(item.clipId));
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
  getBgm: (projectId: string) =>
    runTx<StoredClipVideo | undefined>(
      "readonly",
      (s) => s.get(`${projectId}:${PROJECT_BGM_CLIP_ID}`),
      CLIP_VIDEO_STORE,
    ),
  putBgm: (projectId: string, blob: Blob, filename: string) =>
    runTx(
      "readwrite",
      (s) =>
        s.put({
          id: `${projectId}:${PROJECT_BGM_CLIP_ID}`,
          projectId,
          clipId: PROJECT_BGM_CLIP_ID,
          blob,
          filename,
          source: "flow-upload",
          updatedAt: Date.now(),
        } satisfies StoredClipVideo),
      CLIP_VIDEO_STORE,
    ),
  delBgm: (projectId: string) =>
    runTx("readwrite", (s) => s.delete(`${projectId}:${PROJECT_BGM_CLIP_ID}`), CLIP_VIDEO_STORE),
  getVoAudio: (projectId: string, segmentId: string) =>
    runTx<StoredClipVideo | undefined>(
      "readonly",
      (s) => s.get(`${projectId}:${VO_SEG_PREFIX}${segmentId}`),
      CLIP_VIDEO_STORE,
    ),
  putVoAudio: (projectId: string, segmentId: string, blob: Blob, filename: string) =>
    runTx(
      "readwrite",
      (s) =>
        s.put({
          id: `${projectId}:${VO_SEG_PREFIX}${segmentId}`,
          projectId,
          clipId: `${VO_SEG_PREFIX}${segmentId}`,
          blob,
          filename,
          source: "flow-upload",
          updatedAt: Date.now(),
        } satisfies StoredClipVideo),
      CLIP_VIDEO_STORE,
    ),
  delVoAudio: (projectId: string, segmentId: string) =>
    runTx("readwrite", (s) => s.delete(`${projectId}:${VO_SEG_PREFIX}${segmentId}`), CLIP_VIDEO_STORE),
  listVoAudioByProject: async (
    projectId: string,
  ): Promise<Array<{ segmentId: string; record: StoredClipVideo }>> => {
    const all = await runTx<StoredClipVideo[]>("readonly", (s) => s.getAll(), CLIP_VIDEO_STORE);
    return all
      .filter((item) => item.projectId === projectId && item.clipId.startsWith(VO_SEG_PREFIX))
      .map((record) => ({
        segmentId: record.clipId.slice(VO_SEG_PREFIX.length),
        record,
      }));
  },
  getMasterVo: (projectId: string) =>
    runTx<StoredClipVideo | undefined>(
      "readonly",
      (s) => s.get(`${projectId}:${PROJECT_MASTER_VO_CLIP_ID}`),
      CLIP_VIDEO_STORE,
    ),
  putMasterVo: (projectId: string, blob: Blob, filename: string) =>
    runTx(
      "readwrite",
      (s) =>
        s.put({
          id: `${projectId}:${PROJECT_MASTER_VO_CLIP_ID}`,
          projectId,
          clipId: PROJECT_MASTER_VO_CLIP_ID,
          blob,
          filename,
          source: "flow-upload",
          updatedAt: Date.now(),
        } satisfies StoredClipVideo),
      CLIP_VIDEO_STORE,
    ),
  delMasterVo: (projectId: string) =>
    runTx("readwrite", (s) => s.delete(`${projectId}:${PROJECT_MASTER_VO_CLIP_ID}`), CLIP_VIDEO_STORE),
  delByProject: async (projectId: string): Promise<void> => {
    const all = await runTx<StoredClipVideo[]>("readonly", (s) => s.getAll(), CLIP_VIDEO_STORE);
    for (const item of all) {
      if (item.projectId === projectId) {
        await runTx("readwrite", (s) => s.delete(item.id), CLIP_VIDEO_STORE);
      }
    }
  },
};

export function loadSettings(): NmcSettings {
  const hasLocalGeminiKey = typeof window !== "undefined" && Boolean(getApiKey(DEFAULT_GEMINI_ID));
  const preferredGeminiTextId = hasLocalGeminiKey ? DEFAULT_GEMINI_ID : DEFAULT_EXTENSION_IMAGE_ID;
  const fallback: NmcSettings = {
    profiles: defaultProfiles(),
    textProfileId: preferredGeminiTextId,
    imageProfileId: DEFAULT_FLOW_EXTENSION_ID,
    lastProjectId: "",
    flowDefaultMigrated: true,
    geminiTextDefaultMigrated: true,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const merged: NmcSettings = { ...fallback, ...raw };
    const existingIds = new Set(merged.profiles.map((p) => p.id));
    const missing = defaultProfiles().filter((def) => !existingIds.has(def.id));
    if (missing.length > 0) {
      merged.profiles = [...missing, ...merged.profiles];
    }
    // Upgrade legacy default Flow & Gemini Web Extension labels/models.
    merged.profiles = merged.profiles.map((p) => {
      if (p.id === DEFAULT_FLOW_EXTENSION_ID && (!p.imageModel || p.imageModel === "google-flow")) {
        return { ...p, name: "Google Flow Extension (Nano Banana)", imageModel: "nano-banana-2-lite" };
      }
      if (p.id === DEFAULT_EXTENSION_IMAGE_ID && !p.textModel) {
        return {
          ...p,
          name: "Gemini Web Extension (Teks & Gambar · Tanpa API Key)",
          textModel: "gemini-web",
          imageModel: p.imageModel || "gemini-web",
        };
      }
      return p;
    });
    let didMigrate = false;
    // One-time migration from legacy Cloudflare text default to Gemini (Gemini API if key exists, else Gemini Web Extension)
    if (!raw.geminiTextDefaultMigrated) {
      if (!merged.textProfileId || merged.textProfileId === DEFAULT_CLOUDFLARE_ID) {
        merged.textProfileId = preferredGeminiTextId;
      }
      merged.geminiTextDefaultMigrated = true;
      didMigrate = true;
    }
    if (!merged.textProfileId) merged.textProfileId = preferredGeminiTextId;
    // One-time migration from Gemini Web Extension to Google Flow Extension (Nano Banana) for images.
    if (!raw.flowDefaultMigrated) {
      if (!merged.imageProfileId || merged.imageProfileId === DEFAULT_EXTENSION_IMAGE_ID) {
        merged.imageProfileId = DEFAULT_FLOW_EXTENSION_ID;
      }
      merged.flowDefaultMigrated = true;
      didMigrate = true;
    }
    merged.textProfileId = resolveActiveTextProfileId({
      profiles: merged.profiles,
      textProfileId: merged.textProfileId,
      hasBrowserKey: (id) => Boolean(getApiKey(id)),
    });
    // Migrate legacy Cloudflare/Anthropic or missing image profiles to Google Flow Extension;
    // API profiles that may use server env keys are reconciled after /api/runtime loads.
    merged.imageProfileId = resolveActiveImageProfileId({
      profiles: merged.profiles,
      imageProfileId: merged.imageProfileId,
      hasBrowserKey: (id) => Boolean(getApiKey(id)),
    });
    if (didMigrate) {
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
  audio?: string;
  mimeType?: string;
  error?: string;
  code?: string;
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
export { isStaleBridgeContextError, STALE_BRIDGE_RECOVERY_MESSAGE };

function sendExtensionBridgeRequest<T>(
  action:
    | "PING_BRIDGE"
    | "GENERATE_IMAGE_JOB"
    | "GENERATE_VIDEO_JOB"
    | "GENERATE_TEXT_JOB"
    | "START_TEXT_JOB"
    | "POLL_TEXT_JOB"
    | "FINISH_TEXT_JOB"
    | "START_VIDEO_JOB"
    | "POLL_VIDEO_JOB"
    | "READ_VIDEO_JOB_CHUNK"
    | "FINISH_VIDEO_JOB",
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
    let staleTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      clearTimeout(timer);
      if (staleTimer) {
        clearTimeout(staleTimer);
        staleTimer = null;
      }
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

      const resp = msg.response as { ok?: boolean; error?: string; code?: string } | null | undefined;
      // On Orion iOS / Chrome, an older orphaned content script from before an extension update may reply immediately
      // with `ext.runtime.sendMessage` TypeError while a newly injected bridge script answers ~50ms later.
      // Wait briefly so any healthy listener wins; otherwise return a clean recovery instruction.
      if (resp && resp.ok === false && isStaleBridgeContextError(resp.error, resp.code)) {
        if (!staleTimer) {
          staleTimer = setTimeout(() => {
            finish({
              ok: false,
              code: "CONTEXT_INVALIDATED",
              error: STALE_BRIDGE_RECOVERY_MESSAGE,
            } as T);
          }, 650);
        }
        return;
      }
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
  code?: string;
}

export async function probeGeminiExtensionBridge(): Promise<ExtensionBridgePing> {
  const marker =
    typeof document !== "undefined"
      ? document.documentElement?.getAttribute("data-gemini-image-bridge") || ""
      : "";
  const timeoutMsg = marker
    ? `Script ekstensi v${marker} aktif di halaman ini, tetapi background ekstensi tidak membalas dalam 7,5 detik. Refresh tab nmcGen ini (atau reload ekstensi) lalu ulangi.`
    : `Script ekstensi belum aktif di ${typeof window !== "undefined" ? window.location.origin : "halaman ini"}. Pasang/aktifkan ekstensi nmcGen Bridge v2.9.5 di Orion/Chrome lalu refresh halaman ini.`;
  try {
    return await sendExtensionBridgeRequest<ExtensionBridgePing>(
      "PING_BRIDGE",
      {},
      7500,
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
      error: isStaleBridgeContextError(ping.error, ping.code)
        ? ping.error || STALE_BRIDGE_RECOVERY_MESSAGE
        : `${ping.error} Pasang ekstensi nmcGen Bridge (v2.9.5) di Orion/Chrome lalu refresh halaman ini.`,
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

  const safePrompt = sanitizePromptForFlowPolicy(payload.prompt, { kind: "image" }).prompt || payload.prompt;
  const dispatchOnce = async (promptToSend: string): Promise<AiCallResponse> => {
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
        prompt: promptToSend,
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
        code: res?.code,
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
  };

  try {
    const first = await dispatchOnce(safePrompt);
    if (!first.ok && isFlowPolicyRejectionError(first.error, first.code)) {
      const ultraSafePrompt = buildUltraSafePolicyFallbackPrompt(safePrompt, { kind: "image" });
      if (ultraSafePrompt && ultraSafePrompt !== safePrompt) {
        const retried = await dispatchOnce(ultraSafePrompt);
        if (retried.ok) {
          return {
            ...retried,
            fallbackNotes: [
              ...(retried.fallbackNotes ?? []),
              "Prompt otomatis disesuaikan ulang (Policy Guard) setelah filter kebijakan Google Flow.",
            ],
          };
        }
        return retried;
      }
    }
    return first;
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
  onProgress?: (text: string) => void;
  /** Internal flag preventing recursive retries on policy rejection. */
  _policyRetried?: boolean;
}): Promise<FlowExtensionVideoResponse> {
  const ping = await probeGeminiExtensionBridge();
  if (!ping.ok) {
    return {
      ok: false,
      error: isStaleBridgeContextError(ping.error, ping.code)
        ? ping.error || STALE_BRIDGE_RECOVERY_MESSAGE
        : `${ping.error} Pasang ekstensi nmcGen Bridge (v2.9.5) di Orion/Chrome lalu refresh halaman ini.`,
    };
  }
  if (!ping.flowTabConnected) {
    return {
      ok: false,
      error: `${ping.flowReason || "Tab Google Flow belum terbuka."} Buka https://labs.google/fx/tools/flow, login, lalu ulangi.`,
    };
  }

  const jobTimeoutMs = Math.max(60_000, Math.min(540_000, payload.timeoutMs || 420_000));
  const safePrompt = payload._policyRetried
    ? payload.prompt
    : sanitizePromptForFlowPolicy(payload.prompt, { kind: "video" }).prompt || payload.prompt;
  const requestPayload = {
    target: "flow",
    prompt: safePrompt,
    frames: payload.frames || [],
    videoMode: payload.videoMode || "frames",
    reuseAttachedRefs: Boolean(payload.reuseAttachedRefs),
    projectId: payload.projectId || "",
    aspectRatio: payload.aspectRatio || "9:16",
    durationSec: payload.durationSec || 8,
    outputCount: Math.max(1, Math.min(4, payload.outputCount || 1)),
    timeoutMs: jobTimeoutMs,
  };

  const maybePolicyRetry = async (res: FlowExtensionVideoResponse): Promise<FlowExtensionVideoResponse> => {
    if (res.ok || payload._policyRetried || !isFlowPolicyRejectionError(res.error, res.code)) {
      return res;
    }
    const ultraSafe = buildUltraSafePolicyFallbackPrompt(safePrompt, { kind: "video" });
    if (!ultraSafe || ultraSafe === safePrompt) return res;
    payload.onProgress?.("Prompt terkena filter kebijakan Google Flow — otomatis menyesuaikan versi aman TOS & mencoba ulang...");
    return callFlowExtensionVideo({
      ...payload,
      prompt: ultraSafe,
      _policyRetried: true,
    });
  };

  // v2.9.0+: Resilient async pull-based chunked transfer (survives iOS Orion tab suspension & avoids multi-MB IPC drops)
  if (isBridgeVersionAtLeast(ping.version, 2, 9)) {
    let jobId = "";
    try {
      const startRes = await sendExtensionBridgeRequest<{ ok: boolean; jobId?: string; error?: string }>(
        "START_VIDEO_JOB",
        requestPayload,
        20_000,
        "Ekstensi gagal memulai job video Google Flow dalam 20 detik.",
      );
      if (!startRes?.ok || !startRes.jobId) {
        return { ok: false, error: startRes?.error || "Ekstensi gagal memulai job video di Google Flow." };
      }
      jobId = startRes.jobId;

      const deadline = Date.now() + jobTimeoutMs + 90_000;
      let consecutivePollErrors = 0;

      const waitNextTickOrWake = (ms: number) =>
        new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (typeof document !== "undefined") {
              document.removeEventListener("visibilitychange", onWake);
            }
            if (typeof window !== "undefined") {
              window.removeEventListener("focus", onWake);
            }
            resolve();
          };
          const onWake = () => {
            if (typeof document === "undefined" || !document.hidden) finish();
          };
          const timer = setTimeout(finish, ms);
          if (typeof document !== "undefined") {
            document.addEventListener("visibilitychange", onWake);
          }
          if (typeof window !== "undefined") {
            window.addEventListener("focus", onWake);
          }
        });

      while (Date.now() < deadline) {
        await waitNextTickOrWake(2000);
        let poll: {
          ok: boolean;
          status?: "running" | "ready" | "error";
          progressText?: string;
          error?: string;
          code?: string;
          chunkCount?: number;
          mimeType?: string;
          meta?: Partial<FlowExtensionVideoResponse>;
        };
        try {
          poll = await sendExtensionBridgeRequest(
            "POLL_VIDEO_JOB",
            { jobId },
            15_000,
            "Timeout cek status video.",
          );
          consecutivePollErrors = 0;
        } catch {
          consecutivePollErrors += 1;
          if (consecutivePollErrors >= 8) {
            return { ok: false, error: "Koneksi ke background ekstensi terputus saat menunggu hasil video." };
          }
          continue;
        }

        if (!poll?.ok) {
          return { ok: false, code: poll?.code, error: poll?.error || "Job video di ekstensi tidak ditemukan." };
        }
        if (poll.progressText) {
          payload.onProgress?.(poll.progressText);
        }
        if (poll.status === "error") {
          void sendExtensionBridgeRequest("FINISH_VIDEO_JOB", { jobId }, 5000, "").catch(() => {});
          return maybePolicyRetry({
            ok: false,
            code: poll.code,
            error: poll.error || "Render video di Google Flow gagal.",
          });
        }
        if (poll.status === "ready") {
          const totalChunks = Math.max(0, Number(poll.chunkCount) || 0);
          if (totalChunks === 0) {
            void sendExtensionBridgeRequest("FINISH_VIDEO_JOB", { jobId }, 5000, "").catch(() => {});
            return { ok: false, error: "Ekstensi melaporkan selesai tetapi data MP4 kosong." };
          }
          const parts: string[] = [];
          for (let i = 0; i < totalChunks; i++) {
            payload.onProgress?.(`Memasang MP4 ke nmcGen (${i + 1}/${totalChunks})...`);
            const chunkRes = await sendExtensionBridgeRequest<{
              ok: boolean;
              chunk?: string;
              error?: string;
            }>(
              "READ_VIDEO_JOB_CHUNK",
              { jobId, index: i },
              20_000,
              `Gagal mengambil potongan MP4 ${i + 1}/${totalChunks}.`,
            );
            if (!chunkRes?.ok || typeof chunkRes.chunk !== "string") {
              void sendExtensionBridgeRequest("FINISH_VIDEO_JOB", { jobId }, 5000, "").catch(() => {});
              return { ok: false, error: chunkRes?.error || `Potongan video ${i + 1}/${totalChunks} gagal dibaca.` };
            }
            parts.push(chunkRes.chunk);
          }
          void sendExtensionBridgeRequest("FINISH_VIDEO_JOB", { jobId }, 5000, "").catch(() => {});
          const videoDataUrl = parts.join("");
          return {
            ...(poll.meta || {}),
            ok: true,
            videoDataUrl,
            mimeType: poll.mimeType || "video/mp4",
            usedModel: poll.meta?.usedModel || "google-flow-extension",
          };
        }
      }

      void sendExtensionBridgeRequest("FINISH_VIDEO_JOB", { jobId }, 5000, "").catch(() => {});
      return {
        ok: false,
        code: "TIMEOUT",
        error: `Render video Google Flow melewati batas waktu (${Math.round(jobTimeoutMs / 1000)} detik).`,
      };
    } catch (err) {
      if (jobId) {
        void sendExtensionBridgeRequest("FINISH_VIDEO_JOB", { jobId }, 5000, "").catch(() => {});
      }
      return { ok: false, error: (err as Error).message };
    }
  }

  // Legacy fallback for extensions < v2.9.0
  try {
    const res = await sendExtensionBridgeRequest<FlowExtensionVideoResponse>(
      "GENERATE_VIDEO_JOB",
      requestPayload,
      jobTimeoutMs + 60_000,
      `Ekstensi Google Flow v${ping.version || "lama"} tidak membalas. Update ekstensi ke v2.9.5 di Pengaturan AI agar hasil MP4 otomatis terpasang dan antrean berlanjut.`,
    );
    if (!res?.ok || !res.videoDataUrl) {
      return maybePolicyRetry({
        ok: false,
        code: res?.code,
        error: res?.error || "Ekstensi gagal mengambil berkas video MP4 dari Google Flow. Update ke v2.9.5 di Pengaturan AI.",
      });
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

function isBridgeVersionAtLeast(
  version: string | undefined,
  minMajor: number,
  minMinor: number,
  minPatch = 0,
): boolean {
  const m = String(version || "").match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return false;
  const maj = Number(m[1]);
  const min = Number(m[2]);
  const pat = Number(m[3] || 0);
  if (maj !== minMajor) return maj > minMajor;
  if (min !== minMinor) return min > minMinor;
  return pat >= minPatch;
}

/**
 * Flattens system + prompt into a single-line zero-newline prompt for legacy extension bridges (< v2.9.1).
 * On iOS WebKit / Orion, Quill's contenteditable treats `\n` inside execCommand('insertText') as Enter-to-Submit,
 * truncating multiline prompts right after line 1. Sending zero `\n` with empty `system` bypasses that bug cleanly.
 */
export function flattenPromptForLegacyWebKit(system: string | undefined, prompt: string): string {
  const flat = (s: string) =>
    String(s || "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((ln) => ln.trim())
      .filter(Boolean)
      .join(" | ");
  const sys = flat(system || "");
  const prm = flat(prompt || "");
  if (!sys) return prm;
  return `PERAN & ATURAN SISTEM: ${sys} || TUGAS (BALAS LANGSUNG DENGAN FORMAT BARIS/JSON YANG DIMINTA TANPA KATA PENGANTAR): ${prm}`;
}

export async function callGeminiExtensionText(payload: {
  system?: string;
  prompt: string;
  timeoutMs?: number;
}): Promise<AiCallResponse> {
  const ping = await probeGeminiExtensionBridge();
  if (!ping.ok) {
    return {
      ok: false,
      error: isStaleBridgeContextError(ping.error, ping.code)
        ? ping.error || STALE_BRIDGE_RECOVERY_MESSAGE
        : `${ping.error} Pasang ekstensi nmcGen Bridge v2.9.5 di Orion/Chrome lalu buka https://gemini.google.com/app (atau isi Gemini API Key di Pengaturan AI).`,
    };
  }
  if (!isBridgeVersionAtLeast(ping.version, 2, 8)) {
    return {
      ok: false,
      error: `Ekstensi Bridge masih versi v${ping.version || "lama"}. Unduh & update ke v2.9.5 di Pengaturan AI agar Gemini Web bisa generate teks/cerita otomatis (atau isi Gemini API Key).`,
    };
  }
  if (!ping.tabConnected) {
    return {
      ok: false,
      error: `${ping.reason || "Tab https://gemini.google.com/app belum terbuka."} Buka dan login di tab Gemini Web, lalu ulangi (atau isi Gemini API Key di Pengaturan AI).`,
    };
  }

  const timeoutMs = Math.max(45_000, Math.min(200_000, Number(payload.timeoutMs) || 150_000));

  try {
    // v2.9.1+: async pull-based START_TEXT_JOB / POLL_TEXT_JOB (immune to iOS Orion background tab suspension + Quill-safe multiline!)
    if (isBridgeVersionAtLeast(ping.version, 2, 9, 1)) {
      const started = await sendExtensionBridgeRequest<{
        ok: boolean;
        jobId?: string;
        error?: string;
      }>(
        "START_TEXT_JOB",
        {
          system: payload.system || "",
          prompt: payload.prompt || "",
          timeoutMs,
        },
        20_000,
        "Ekstensi Gemini Web tidak merespons saat memulai job teks.",
      );
      if (started?.ok && started.jobId) {
        const jobId = started.jobId;
        const deadline = Date.now() + timeoutMs + 40_000;
        try {
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 1200));
            let poll:
              | {
                  ok: boolean;
                  status?: "running" | "ready" | "error";
                  text?: string;
                  usedModel?: string;
                  error?: string;
                }
              | null = null;
            try {
              poll = await sendExtensionBridgeRequest(
                "POLL_TEXT_JOB",
                { jobId },
                12_000,
                "Timeout memeriksa status Gemini Web.",
              );
            } catch {
              continue;
            }
            if (!poll) continue;
            if (poll.status === "error" || !poll.ok) {
              return {
                ok: false,
                error: poll.error || "Gagal mengambil respons teks dari Gemini Web.",
              };
            }
            if (poll.status === "ready") {
              const outText = String(poll.text || "").trim();
              if (!outText) {
                return { ok: false, error: "Respons teks dari Gemini Web kosong." };
              }
              return {
                ok: true,
                text: outText,
                usedModel: poll.usedModel || "gemini-web-extension",
              };
            }
          }
          return {
            ok: false,
            error: "Ekstensi Gemini Web tidak mengembalikan teks dalam batas waktu. Cek tab gemini.google.com/app.",
          };
        } finally {
          void sendExtensionBridgeRequest(
            "FINISH_TEXT_JOB",
            { jobId },
            5_000,
            "Timeout membersihkan job teks Gemini.",
          ).catch(() => {});
        }
      }
    }

    // Legacy bridge (< v2.9.1, e.g. v2.9.0 / v2.8.0): flatten into zero-newline single line with empty `system`
    // so iOS WebKit's execCommand('insertText') NEVER splits/submits on line 1 (`[PERAN & ATURAN SISTEM]`)!
    const safeSingleLinePrompt = flattenPromptForLegacyWebKit(payload.system, payload.prompt || "");
    const res = await sendExtensionBridgeRequest<{
      ok: boolean;
      text?: string;
      usedModel?: string;
      error?: string;
      code?: string;
    }>(
      "GENERATE_TEXT_JOB",
      {
        system: "",
        prompt: safeSingleLinePrompt,
        timeoutMs,
      },
      220_000,
      "Ekstensi Gemini Web tidak membalas teks dalam 220 detik. Pastikan tab gemini.google.com/app tetap terbuka lalu ulangi.",
    );
    if (!res?.ok || !res.text?.trim()) {
      return {
        ok: false,
        error: res?.error || "Ekstensi gagal membaca respons teks dari Gemini Web.",
      };
    }
    return {
      ok: true,
      text: res.text.trim(),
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
    reuseAttachedRefs?: boolean;
    projectId?: string;
    temperature?: number;
    creativeMode?: boolean;
  } = {},
): Promise<AiCallResponse> {
  if (profile.kind === "GeminiWebExtension" || profile.kind === "FlowWebExtension") {
    const isFlow = profile.kind === "FlowWebExtension";
    if (op === "text" && !isFlow) {
      return callGeminiExtensionText({
        system: payload.system,
        prompt: payload.prompt || "",
        timeoutMs: Math.max(60_000, (profile.timeoutSecs || 180) * 1000),
      });
    }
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
      const supportsText = isBridgeVersionAtLeast(ping.version, 2, 8);
      return {
        ok: true,
        text: ping.tabConnected
          ? supportsText
            ? `Ekstensi Gemini Web Bridge v${ping.version} aktif — tab gemini.google.com siap untuk TEKS & GAMBAR tanpa API key.`
            : `Tab gemini.google.com terhubung (v${ping.version || "lama"}), tetapi perlu update ke v2.8.0 agar bisa generate TEKS/cerita otomatis.`
          : `Ekstensi aktif, tetapi tab Gemini belum siap: ${ping.reason || "buka https://gemini.google.com/app"}.`,
        discovered: {
          textModels: ["gemini-web"],
          imageModels: ["gemini-web"],
          totalCount: 2,
          fetchedAt: Date.now(),
        },
      };
    }
    return {
      ok: false,
      error: "Google Flow Extension (Nano Banana) khusus untuk gambar & video. Untuk teks/cerita, gunakan Gemini Web Extension (tanpa API key) atau Gemini API.",
    };
  }

  if (op === "image" && profile.kind === "CloudflareAI") {
    return {
      ok: false,
      error: "Generate gambar via Cloudflare Workers AI telah dihapus. Pilih Google Flow Extension (Nano Banana) di Pengaturan AI.",
    };
  }

  const key = payload.key !== undefined ? payload.key : getApiKey(profile.id);
  const effectivePrompt =
    op === "image" && payload.prompt
      ? sanitizePromptForFlowPolicy(payload.prompt, { kind: "image" }).prompt || payload.prompt
      : payload.prompt;
  const postAi = async (promptText: string | undefined): Promise<AiCallResponse> => {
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
        prompt: promptText,
        aspectRatio: payload.aspectRatio,
        referenceImages: payload.referenceImages,
        temperature: payload.temperature,
        creativeMode: payload.creativeMode,
      }),
    });
    return (await res.json()) as AiCallResponse;
  };
  const data = await postAi(effectivePrompt);
  if (!data.ok && op === "image" && effectivePrompt && isFlowPolicyRejectionError(data.error)) {
    const ultraSafe = buildUltraSafePolicyFallbackPrompt(effectivePrompt, { kind: "image" });
    if (ultraSafe && ultraSafe !== effectivePrompt) {
      return postAi(ultraSafe);
    }
  }
  // Seamless dual-Gemini safety net: if Gemini API has no key configured yet and Gemini Web Extension v2.8+ is connected, use Gemini Web automatically!
  if (!data.ok && op === "text" && profile.kind === "Gemini" && !key) {
    const ping = await probeGeminiExtensionBridge();
    if (ping.ok && ping.tabConnected && isBridgeVersionAtLeast(ping.version, 2, 8)) {
      return callGeminiExtensionText({
        system: payload.system,
        prompt: payload.prompt || "",
        timeoutMs: Math.max(60_000, (profile.timeoutSecs || 180) * 1000),
      });
    }
  }
  return data;
}

export interface TtsCallResult {
  ok: boolean;
  blob?: Blob;
  mimeType?: string;
  usedModel?: string;
  error?: string;
}

/**
 * Generates narrator TTS audio via /api/ai (op: "tts") using either Gemini 2.5 Flash Native TTS
 * or OpenAI TTS, returning a ready-to-play & IndexedDB-storable Blob.
 */
export async function callTts(params: {
  profiles: ProviderProfile[];
  provider: TtsProviderKind;
  text: string;
  voice: string;
  styleInstruction?: string;
  model?: string;
}): Promise<TtsCallResult> {
  const targetKind = params.provider === "openai" ? "OpenAI" : "Gemini";
  const matchedProfile: ProviderProfile =
    params.profiles.find((p) => p.kind === targetKind) ?? {
      id: targetKind === "Gemini" ? DEFAULT_GEMINI_ID : "openai-tts",
      name: targetKind === "Gemini" ? "Gemini API" : "OpenAI API",
      kind: targetKind,
      baseUrl:
        targetKind === "Gemini"
          ? "https://generativelanguage.googleapis.com"
          : "https://api.openai.com/v1",
      textModel: "",
      imageModel: "",
      timeoutSecs: 120,
    };
  const key = getApiKey(matchedProfile.id);
  try {
    const timeoutSignal =
      typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(120_000) : undefined;
    const res = await fetch("/api/ai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: timeoutSignal,
      body: JSON.stringify({
        profile: matchedProfile,
        key: key || undefined,
        op: "tts",
        prompt: params.text,
        ttsVoice: params.voice,
        ttsStyle: params.styleInstruction ?? "",
        ttsModel: params.model,
      }),
    });
    const data = (await res.json()) as AiCallResponse;
    if (!data.ok || !data.audio) {
      return { ok: false, error: data.error || "Gagal membuat audio TTS." };
    }
    const blob = dataUrlToBlob(data.audio);
    return {
      ok: true,
      blob,
      mimeType: data.mimeType || blob.type || "audio/wav",
      usedModel: data.usedModel,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Gagal memanggil layanan TTS." };
  }
}

/** Measures exact decoded duration (seconds, rounded to 0.1s) of an audio Blob in browser. */
export async function measureAudioBlobDuration(blob: Blob): Promise<number | null> {
  if (typeof window === "undefined") return null;
  try {
    if (typeof AudioContext !== "undefined") {
      const ctx = new AudioContext();
      try {
        const arr = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
          return Math.round(decoded.duration * 10) / 10;
        }
      } finally {
        void ctx.close().catch(() => {});
      }
    }
  } catch {
    // fall back to HTMLAudioElement metadata probing below
  }
  return new Promise<number | null>((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    let done = false;
    const finish = (sec: number | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(sec);
    };
    const timer = window.setTimeout(() => finish(null), 4000);
    audio.onloadedmetadata = () => {
      const d = audio.duration;
      finish(Number.isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null);
    };
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}
