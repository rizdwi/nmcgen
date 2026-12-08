"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  EditStyle,
  EndCardStyle,
  NmcProject,
  OmniAnimationMode,
  OmniResolution,
  ProviderProfile,
  RuntimeStatus,
  ShotTransition,
  ShotType,
  StoryAnimationClip,
  StoryboardData,
  StorySegment,
  SubtitleStyle,
} from "@/lib/types";
import { getGenreRulebook } from "@/lib/genreRules";
import { buildTtsDeliveryInstruction, defaultTtsVoiceForGenre } from "@/lib/audioUtils";
import {
  callAi,
  callFlowExtensionVideo,
  callTts,
  clipVideoDb,
  downloadBlob,
  measureAudioBlobDuration,
  probeGeminiExtensionBridge,
  type ExtensionBridgePing,
} from "@/lib/storage";
import { compressImageForStorage } from "@/lib/imageUtils";
import {
  ANIMATION_APP_LINKS,
  buildAntigravityGeminiHandoff,
  buildFlowConnectorAgentPrompt,
  buildFlowConnectorCliCommand,
  buildFlowConnectorFolderSlug,
  buildOmniAnimationPackZip,
  buildOmniClipPlans,
  clampOmniDuration,
  FLOW_CONNECTOR_MODELS,
  isClipRelayEligibleForPlans,
  isFaceFreeShotType,
  matchDownloadedVideoToPlan,
  OMNI_RESOLUTIONS,
  type FlowConnectorVideoModel,
  type OmniClipPlan,
} from "@/lib/omniAnimation";
import { getStoryboardSegments, reindexStoryboardFrames } from "@/lib/storyboard";
import {
  auditFlowClipPlan,
  buildContinuityBible,
  buildContinuityCast,
  buildFlowDirectorPromptsPrompt,
  buildFlowSegmentsSrt,
  clampShotDuration,
  extractVoLinesFromSegment,
  parseFlowDirectorPromptsResponse,
  planMicrodramaMergeTimeline,
  resolveEditStyle,
  resolveEndCardStyle,
  resolveSubtitleStyle,
  resolveVoAudioMode,
  SHOT_TYPE_CATALOG,
  SHOT_TYPE_LIST,
} from "@/lib/flowContinuity";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilmIcon,
  PlayIcon,
  RefreshIcon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
} from "./Icons";

interface AnimateStepProps {
  project: NmcProject;
  sb: StoryboardData;
  textProfile?: ProviderProfile;
  profiles?: ProviderProfile[];
  runtime: RuntimeStatus | null;
  onSyncDiscoveredModels?: (
    profileId: string,
    discovered: { textModels: string[]; imageModels: string[]; fetchedAt: number },
  ) => void;
  preferredMode?: OmniAnimationMode | null;
  onConsumePreferredMode?: () => void;
  autoAnimateSegmentId?: string | null;
  autoStartFlowVideo?: boolean;
  onConsumeAutoAnimate?: () => void;
  onPatchSb: (patch: Partial<StoryboardData>) => void;
  onBackToAssets: () => void;
  onBackToVo: () => void;
}

interface RuntimeClipState {
  status: StoryAnimationClip["status"];
  blobUrl?: string;
  blob?: Blob;
  filename?: string;
  source?: "flow-upload" | "flow-extension";
  error?: string;
  progressText?: string;
}

interface FsFileHandleLike {
  kind: "file";
  name: string;
  getFile: () => Promise<File>;
}

interface FsDirHandleLike {
  kind?: "directory";
  name: string;
  values: () => AsyncIterable<FsFileHandleLike | FsDirHandleLike | { kind: string; name: string }>;
}

type WindowWithDirPicker = Window & {
  showDirectoryPicker?: (opts?: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: string;
  }) => Promise<FsDirHandleLike>;
};

const FLOW_CONNECTOR_MODEL_STORAGE_KEY = "nmcgen.flowConnectorModel";
const FLOW_CLI_INSTALL_CMD = "npm install -g flow-connector-cli";
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;
const DURATION_OPTIONS_INGREDIENTS = [4, 5, 6, 8, 10];

function base64DataUrlToBlob(dataUrl: string): Blob {
  const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) return new Blob([], { type: "video/mp4" });
  const mime = m[1] || "video/mp4";
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Computes the exact timestamp (in seconds) where Estafet Frame Akhir should capture
 * the handoff frame so it matches the real edited cut point (`trimStartSec + playDurationSec - 0.08`)
 * in Microdrama/Hybrid mode instead of grabbing a discarded raw tail frame at 8.0s.
 */
function computePlanRelayExtractTimeSec(
  plan: OmniClipPlan | undefined,
  seg: StorySegment | undefined,
  editStyle: EditStyle,
): number | undefined {
  const trimStart = Math.max(0, Number(seg?.trimStartSec ?? plan?.trimStartSec) || 0);
  const explicitDur = Number(seg?.durationSec);
  const targetDur =
    editStyle === "microdrama" || editStyle === "hybrid"
      ? clampShotDuration(
          Number.isFinite(explicitDur) && explicitDur > 0 ? explicitDur : plan?.targetTrimSec,
          editStyle,
          plan?.targetTrimSec ?? plan?.durationSec ?? 3.2,
        )
      : Number.isFinite(explicitDur) && explicitDur > 0
        ? explicitDur
        : undefined;
  if (targetDur === undefined && trimStart <= 0.05) return undefined;
  const playDur = targetDur ?? plan?.durationSec ?? 8;
  return Math.max(0.12, trimStart + playDur - 0.08);
}

/** Extracts a crisp, non-blank JPEG at the clip's exact cut-point (`targetTimeSec`) or final visible frame (~0.14s before end) for seamless clip-to-clip relay (including iOS WebKit / Orion & background tabs). */
async function extractVideoLastFrameDataUrl(blob: Blob, targetTimeSec?: number): Promise<string | null> {
  if (typeof document === "undefined") return null;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    let settled = false;
    let seekTriggered = false;
    let retryCount = 0;
    let lastDesired = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), 12000);
    video.onerror = () => finish(null);

    const isLikelyBlankFrame = (ctx: CanvasRenderingContext2D, cw: number, ch: number): boolean => {
      try {
        let sumLuma = 0;
        let maxChannel = 0;
        let samples = 0;
        for (let gy = 0; gy < 4; gy++) {
          for (let gx = 0; gx < 4; gx++) {
            const x = Math.min(cw - 1, Math.max(0, Math.round(((gx + 0.5) / 4) * cw)));
            const y = Math.min(ch - 1, Math.max(0, Math.round(((gy + 0.5) / 4) * ch)));
            const px = ctx.getImageData(x, y, 1, 1).data;
            const r = px[0] ?? 0;
            const g = px[1] ?? 0;
            const b = px[2] ?? 0;
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;
            sumLuma += luma;
            if (r > maxChannel) maxChannel = r;
            if (g > maxChannel) maxChannel = g;
            if (b > maxChannel) maxChannel = b;
            samples += 1;
          }
        }
        return samples > 0 && maxChannel <= 4 && sumLuma / samples < 2.5;
      } catch {
        return false;
      }
    };

    const startInitialSeek = () => {
      if (settled || seekTriggered) return;
      seekTriggered = true;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      const desired =
        typeof targetTimeSec === "number" && Number.isFinite(targetTimeSec) && targetTimeSec > 0
          ? Math.max(0, Math.min(Math.max(0, dur - 0.08), targetTimeSec))
          : Math.max(0, dur - 0.14);
      lastDesired = desired;
      try {
        video.currentTime = desired;
      } catch {
        finish(null);
      }
    };

    const captureCurrentFrame = (allowRetry: boolean) => {
      if (settled) return;
      try {
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        if ((vw === 0 || vh === 0 || video.readyState < 2) && allowRetry && retryCount < 2) {
          retryCount += 1;
          retryTimer = setTimeout(() => captureCurrentFrame(retryCount < 2), 120);
          return;
        }
        const safeW = vw || 1280;
        const safeH = vh || 720;
        const scale = Math.min(1, 1024 / Math.max(safeW, safeH));
        const cw = Math.max(16, Math.round(safeW * scale));
        const ch = Math.max(16, Math.round(safeH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, cw, ch);
        if (allowRetry && retryCount < 2 && isLikelyBlankFrame(ctx, cw, ch)) {
          retryCount += 1;
          const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
          const fallbackTarget =
            lastDesired > 0.25
              ? Math.max(0.05, lastDesired - 0.18)
              : Math.min(Math.max(0, dur - 0.05), lastDesired + 0.08);
          if (Math.abs(fallbackTarget - lastDesired) > 0.01) {
            lastDesired = fallbackTarget;
            retryTimer = setTimeout(() => {
              if (settled) return;
              try {
                video.currentTime = fallbackTarget;
              } catch {
                captureCurrentFrame(false);
              }
            }, 90);
            return;
          }
          retryTimer = setTimeout(() => captureCurrentFrame(false), 140);
          return;
        }
        const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
        finish(dataUrl && dataUrl.length > 500 ? dataUrl : null);
      } catch {
        finish(null);
      }
    };

    video.onloadedmetadata = startInitialSeek;
    video.onloadeddata = startInitialSeek;
    video.onseeked = () => {
      if (settled) return;
      // Use a short timer (not requestAnimationFrame) so frame decode completes even when nmcgen is backgrounded during Flow batch renders.
      retryTimer = setTimeout(() => captureCurrentFrame(true), 45);
    };
    video.src = url;
    video.load();
  });
}

function loadPreferredFlowModel(): FlowConnectorVideoModel {
  if (typeof window === "undefined") return "veo-3.1-lite";
  try {
    const saved = window.localStorage.getItem(FLOW_CONNECTOR_MODEL_STORAGE_KEY);
    if (saved === "veo-3.1-lite" || saved === "veo-3.1-fast") return saved;
  } catch {
    // ignore storage errors
  }
  return "veo-3.1-lite";
}

export default function AnimateStep({
  project,
  sb,
  textProfile,
  profiles = [],
  onSyncDiscoveredModels,
  preferredMode,
  onConsumePreferredMode,
  autoAnimateSegmentId,
  autoStartFlowVideo,
  onConsumeAutoAnimate,
  onPatchSb,
  onBackToAssets,
  onBackToVo,
}: AnimateStepProps) {
  const genreRule = getGenreRulebook(sb.genre);
  const editStyle = resolveEditStyle(sb.editStyle);
  const isHybrid = editStyle === "hybrid";
  const isMicrodrama = editStyle === "microdrama";
  const [flowModel, setFlowModel] = useState<FlowConnectorVideoModel>(() => loadPreferredFlowModel());
  const mode: OmniAnimationMode = "ingredients";
  const [relayMode, setRelayMode] = useState<"same-location" | "all-clips" | "off">("same-location");
  const isClipRelayEligible = (plan: OmniClipPlan, prevPlan: OmniClipPlan | null | undefined) =>
    isClipRelayEligibleForPlans(plan, prevPlan, relayMode, sb.genre);
  const [directingBusy, setDirectingBusy] = useState(false);
  const [ttsGeneratingBusy, setTtsGeneratingBusy] = useState(false);
  const [clipLastFrames, setClipLastFrames] = useState<Record<string, string>>({});
  const clipLastFramesRef = useRef<Record<string, string>>({});
  const setClipLastFrameEntry = (clipId: string, frameUrl: string) => {
    clipLastFramesRef.current = { ...clipLastFramesRef.current, [clipId]: frameUrl };
    setClipLastFrames((prev) => ({ ...prev, [clipId]: frameUrl }));
  };
  const removeClipLastFrameEntry = (clipId: string) => {
    const nextFrames = { ...clipLastFramesRef.current };
    delete nextFrames[clipId];
    clipLastFramesRef.current = nextFrames;
    setClipLastFrames(nextFrames);
  };
  const resetClipLastFrames = () => {
    clipLastFramesRef.current = {};
    setClipLastFrames({});
  };
  const [durationSec, setDurationSec] = useState<number>(() =>
    clampOmniDuration(editStyle === "microdrama" ? 4 : 8, "ingredients"),
  );
  const [resolution, setResolution] = useState<OmniResolution>("720p");

  // Pro Cinema Post-Production & Live Preview controls (Single Music Bed + Auto-Ducking + TTS Mixing + Subtitles + Smash-Cut)
  const voAudioMode = resolveVoAudioMode(sb);
  const useExternalTts = voAudioMode === "tts-external";
  const subtitleStyle: SubtitleStyle = resolveSubtitleStyle(sb);
  const endCardStyle: EndCardStyle = resolveEndCardStyle(sb);
  const [bgmMode, setBgmMode] = useState<"ambient-pad" | "upload" | "none">(() =>
    sb.genre === "pov-explainer"
      ? "none"
      : sb.genre === "pov-series" || editStyle === "microdrama" || editStyle === "hybrid"
        ? "ambient-pad"
        : "none",
  );
  const [bgmFileName, setBgmFileName] = useState("");
  const bgmArrayBufferRef = useRef<ArrayBuffer | null>(null);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const [bgmVolume, setBgmVolume] = useState(0.32);
  const segVoBuffersRef = useRef<Record<string, ArrayBuffer>>({});
  const [segVoCount, setSegVoCount] = useState(0);
  const masterVoBufferRef = useRef<ArrayBuffer | null>(null);
  const [masterVoName, setMasterVoName] = useState("");
  const masterVoInputRef = useRef<HTMLInputElement | null>(null);
  const [enableLCut, setEnableLCut] = useState(() => !useExternalTts);
  const [enableDipBlack, setEnableDipBlack] = useState(() => sb.genre !== "pov-explainer");
  const [exportQuality, setExportQuality] = useState<"auto" | "720p" | "1080p">("auto");
  const [mergeClipPacing, setMergeClipPacing] = useState<"full" | "smart-trim">(() =>
    sb.genre === "pov-explainer" || sb.genre === "pov-series" || editStyle === "microdrama"
      ? "smart-trim"
      : "full",
  );
  const burnSubtitles =
    sb.burnSubtitles ??
    (sb.genre === "pov-explainer" || sb.genre === "pov-series" ? true : isMicrodrama || isHybrid);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewStatus, setPreviewStatus] = useState("");
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewStopRef = useRef<(() => void) | null>(null);
  const [clipsHydrated, setClipsHydrated] = useState(false);
  const pendingAutoFlowRunRef = useRef<{ segmentId: string | null } | null>(null);

  const [promptOverrides, setPromptOverrides] = useState<Record<string, string>>({});
  const [clipStates, setClipStates] = useState<Record<string, RuntimeClipState>>(() => {
    const initial: Record<string, RuntimeClipState> = {};
    for (const c of sb.animationClips ?? []) {
      initial[c.id] = {
        status: c.status === "processing" || c.status === "queued" ? "idle" : c.status,
        error: c.error,
      };
    }
    return initial;
  });

  const [mergingClips, setMergingClips] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState("");
  const [globalError, setGlobalError] = useState("");
  const [globalNotice, setGlobalNotice] = useState("");
  const [playlistIdx, setPlaylistIdx] = useState(0);
  const [pendingSegmentId, setPendingSegmentId] = useState<string | null>(null);

  // Google Flow Express automation state (Auto-Watch Downloads + Auto-Return + Drag/Drop/Paste + Direct Extension Bridge)
  const [flowBridgePing, setFlowBridgePing] = useState<ExtensionBridgePing | null>(null);
  const [checkingFlowBridge, setCheckingFlowBridge] = useState(false);
  const [flowBridgeQueueRunning, setFlowBridgeQueueRunning] = useState(false);
  const flowBridgeCancelRef = useRef(false);
  const [waitingFlowPlanId, setWaitingFlowPlanId] = useState<string | null>(null);
  const [returnedFromFlow, setReturnedFromFlow] = useState(false);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [watchFolderName, setWatchFolderName] = useState<string>("");
  const [folderWatchSupported, setFolderWatchSupported] = useState(false);
  const watchDirHandleRef = useRef<FsDirHandleLike | null>(null);
  const seenFilesRef = useRef<Set<string>>(new Set());
  const pendingFileSizesRef = useRef<Map<string, number>>(new Map());
  const watchStartedAtRef = useRef<number>(0);
  const waitingFlowPlanIdRef = useRef<string | null>(null);
  waitingFlowPlanIdRef.current = waitingFlowPlanId;
  const uploadTargetPlanIdRef = useRef<string | null>(null);
  const singleVideoInputRef = useRef<HTMLInputElement>(null);
  const batchVideoInputRef = useRef<HTMLInputElement>(null);

  const blobUrlsRef = useRef<string[]>([]);
  const latestSbRef = useRef<StoryboardData>(sb);
  latestSbRef.current = sb;
  const clipStatesRef = useRef<Record<string, RuntimeClipState>>(clipStates);

  const segments = useMemo(() => getStoryboardSegments(sb), [sb]);
  const orderedFrames = useMemo(() => reindexStoryboardFrames(sb.frames, segments), [sb.frames, segments]);

  const safeDuration = clampOmniDuration(durationSec, mode);
  const plans = useMemo<OmniClipPlan[]>(() => {
    const raw = buildOmniClipPlans(
      { ...project, storyboard: { ...sb, segments, frames: orderedFrames } },
      { mode, durationSec: safeDuration, resolution, forceRelayAll: relayMode === "all-clips" },
    );
    return raw.map((p) => ({
      ...p,
      prompt: promptOverrides[p.id] ?? p.prompt,
    }));
  }, [project, sb, segments, orderedFrames, mode, safeDuration, resolution, relayMode, promptOverrides]);

  const usedRenderedPanelCount = useMemo(() => {
    const usedFiles = new Set<string>();
    for (const plan of plans) {
      for (const img of plan.images) {
        usedFiles.add(img.fileName);
      }
    }
    return usedFiles.size;
  }, [plans]);

  const flowFolderSlug = useMemo(() => buildFlowConnectorFolderSlug(project.name), [project.name]);

  const flowConnectorAgentPrompt = useMemo(
    () =>
      buildFlowConnectorAgentPrompt(
        { ...project, storyboard: { ...sb, segments, frames: orderedFrames } },
        plans,
        { model: flowModel },
      ),
    [project, sb, segments, orderedFrames, plans, flowModel],
  );

  const masterHandoffPrompt = useMemo(
    () => buildAntigravityGeminiHandoff({ ...project, storyboard: { ...sb, segments, frames: orderedFrames } }, plans),
    [project, sb, segments, orderedFrames, plans],
  );

  const selectFlowModel = (nextModel: FlowConnectorVideoModel) => {
    setFlowModel(nextModel);
    try {
      window.localStorage.setItem(FLOW_CONNECTOR_MODEL_STORAGE_KEY, nextModel);
    } catch {
      // ignore storage errors
    }
  };

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      flowBridgeCancelRef.current = true;
      for (const u of blobUrlsRef.current) URL.revokeObjectURL(u);
    };
  }, []);

  const persistClipRecord = (plan: OmniClipPlan, state: RuntimeClipState) => {
    const existing = latestSbRef.current.animationClips ?? [];
    const nextRecord: StoryAnimationClip = {
      id: plan.id,
      label: plan.label,
      mode: plan.mode,
      segmentId: plan.segmentId,
      frameIds: plan.frameIds,
      durationSec: plan.durationSec,
      resolution: plan.resolution,
      prompt: plan.prompt,
      status: state.status,
      error: state.error,
      updatedAt: Date.now(),
    };
    const idx = existing.findIndex((c) => c.id === plan.id);
    const updated =
      idx === -1 ? [...existing, nextRecord] : existing.map((c, i) => (i === idx ? nextRecord : c));
    latestSbRef.current = { ...latestSbRef.current, animationClips: updated };
    onPatchSb({ animationClips: updated });
  };

  const setClipState = (planId: string, patch: Partial<RuntimeClipState>) => {
    const merged: RuntimeClipState = { ...(clipStatesRef.current[planId] ?? { status: "idle" }), ...patch };
    clipStatesRef.current = { ...clipStatesRef.current, [planId]: merged };
    setClipStates((prev) => ({
      ...prev,
      [planId]: { ...(prev[planId] ?? { status: "idle" }), ...patch },
    }));
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(label);
      setTimeout(() => setCopyFeedback(""), 2200);
    } catch {
      setGlobalError("Gagal menyalin ke clipboard. Salin manual dari kotak teks.");
    }
  };

  const handleDownloadOmniPackZip = () => {
    const bytes = buildOmniAnimationPackZip(
      { ...project, storyboard: { ...sb, segments, frames: orderedFrames } },
      plans,
      { flowModel },
    );
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const safeName =
      (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen") +
      "-flow-connector-pack.zip";
    downloadBlob(new Blob([copy], { type: "application/zip" }), safeName);
    setGlobalNotice(
      `Paket Flow Connector (${plans.length} klip + keyframe Awal/Akhir + run_flow_connector.mjs/.bat/.command) berhasil diunduh. Ekstrak lalu jalankan skripnya saat tab Google Flow terbuka.`,
    );
  };

  // =========================================================================
  // GOOGLE FLOW EXPRESS: PERSISTENT MP4 CACHE + AUTO-WATCH DOWNLOADS + RETURN
  // =========================================================================
  useEffect(() => {
    setFolderWatchSupported(typeof window !== "undefined" && "showDirectoryPicker" in window);
  }, []);

  // Automatically restore all previously attached Flow MP4s & Omni renders from IndexedDB
  useEffect(() => {
    let active = true;
    setClipsHydrated(false);
    resetClipLastFrames();
    void clipVideoDb
      .listByProject(project.id)
      .then((items) => {
        if (!active || items.length === 0) return;
        const hydratedEntries: Record<string, RuntimeClipState> = {};
        for (const item of items) {
          if (clipStatesRef.current[item.clipId]?.blobUrl) continue;
          const blobUrl = URL.createObjectURL(item.blob);
          blobUrlsRef.current.push(blobUrl);
          hydratedEntries[item.clipId] = {
            ...(clipStatesRef.current[item.clipId] ?? { status: "ready" }),
            status: "ready",
            blob: item.blob,
            blobUrl,
            filename: item.filename,
            source: item.source === "flow-extension" ? "flow-extension" : "flow-upload",
            error: undefined,
            progressText: undefined,
          };
        }
        if (Object.keys(hydratedEntries).length > 0) {
          clipStatesRef.current = { ...clipStatesRef.current, ...hydratedEntries };
          setClipStates((prev) => ({ ...prev, ...hydratedEntries }));
        }
        // Pre-extract cut-point frames in background so Estafet Seamless matches trimmed shots even after reload
        const curStyle = resolveEditStyle(latestSbRef.current.editStyle);
        const curSegs = getStoryboardSegments(latestSbRef.current);
        for (const item of items) {
          const matchedPlan = plansRef.current.find((p) => p.id === item.clipId);
          const matchedSeg = matchedPlan?.segmentId
            ? curSegs.find((s) => s.id === matchedPlan.segmentId)
            : undefined;
          const cutSec = computePlanRelayExtractTimeSec(matchedPlan, matchedSeg, curStyle);
          void extractVideoLastFrameDataUrl(item.blob, cutSec).then((frameUrl) => {
            if (!active || !frameUrl) return;
            setClipLastFrameEntry(item.clipId, frameUrl);
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setClipsHydrated(true);
      });

    // Hydrate persisted custom BGM audio from IndexedDB so it survives page reloads on mobile/Orion
    clipVideoDb
      .getBgm(project.id)
      .then(async (bgmRecord) => {
        if (!active || !bgmRecord?.blob) return;
        const buf = await bgmRecord.blob.arrayBuffer();
        if (!active || buf.byteLength === 0) return;
        bgmArrayBufferRef.current = buf;
        setBgmFileName(bgmRecord.filename || "bgm-tersimpan.mp3");
        setBgmMode("upload");
      })
      .catch(() => {});

    // Hydrate per-segment TTS audio & Master VO audio from IndexedDB for Pro Cinema Merger mixing
    segVoBuffersRef.current = {};
    setSegVoCount(0);
    masterVoBufferRef.current = null;
    setMasterVoName("");
    clipVideoDb
      .listVoAudioByProject(project.id)
      .then(async (rows) => {
        if (!active || rows.length === 0) return;
        const map: Record<string, ArrayBuffer> = {};
        for (const row of rows) {
          const arr = await row.record.blob.arrayBuffer();
          if (!active) return;
          if (arr.byteLength > 0) map[row.segmentId] = arr;
        }
        segVoBuffersRef.current = map;
        setSegVoCount(Object.keys(map).length);
      })
      .catch(() => {});

    clipVideoDb
      .getMasterVo(project.id)
      .then(async (rec) => {
        if (!active || !rec?.blob) return;
        const arr = await rec.blob.arrayBuffer();
        if (!active || arr.byteLength === 0) return;
        masterVoBufferRef.current = arr;
        setMasterVoName(rec.filename || "master-vo.mp3");
      })
      .catch(() => {});

    return () => {
      active = false;
      previewStopRef.current?.();
    };
  }, [project.id]);

  const plansRef = useRef<OmniClipPlan[]>(plans);
  plansRef.current = plans;

  const attachVideoBlobToPlan = async (
    plan: OmniClipPlan,
    blob: Blob,
    filename: string,
    source: "flow-upload" | "flow-extension" = "flow-upload",
    autoMessage?: string,
  ) => {
    const blobUrl = URL.createObjectURL(blob);
    blobUrlsRef.current.push(blobUrl);
    const nextState: RuntimeClipState = {
      ...(clipStatesRef.current[plan.id] ?? { status: "ready" }),
      status: "ready",
      blob,
      blobUrl,
      filename,
      source,
      error: undefined,
      progressText: undefined,
    };
    setClipState(plan.id, nextState);
    persistClipRecord(plan, nextState);

    // Extract exact cut-point frame right away so the next clip in Estafet Seamless starts pixel-exact
    const curStyle = resolveEditStyle(latestSbRef.current.editStyle);
    const matchedSeg = plan.segmentId
      ? getStoryboardSegments(latestSbRef.current).find((s) => s.id === plan.segmentId)
      : undefined;
    const cutSec = computePlanRelayExtractTimeSec(plan, matchedSeg, curStyle);
    const lastFrameUrl = await extractVideoLastFrameDataUrl(blob, cutSec).catch(() => null);
    if (lastFrameUrl) {
      setClipLastFrameEntry(plan.id, lastFrameUrl);
    }

    await clipVideoDb
      .put({
        id: clipVideoDb.key(project.id, plan.id),
        projectId: project.id,
        clipId: plan.id,
        blob,
        filename,
        source,
        updatedAt: Date.now(),
      })
      .catch(() => {});

    // Automatically advance waitingFlowPlanId to the next unfinished clip
    if (waitingFlowPlanIdRef.current === plan.id) {
      const nextUnfinished = plansRef.current.find(
        (p) => p.id !== plan.id && !clipStatesRef.current[p.id]?.blobUrl,
      );
      setWaitingFlowPlanId(nextUnfinished ? nextUnfinished.id : null);
      setReturnedFromFlow(false);
    }

    setGlobalError("");
    setGlobalNotice(
      autoMessage ||
        `Video "${filename}" otomatis menempel di ${plan.label} dan tersimpan lokal di browser!`,
    );
  };

  const handleRemoveClipVideo = async (plan: OmniClipPlan) => {
    setClipState(plan.id, {
      status: "idle",
      blob: undefined,
      blobUrl: undefined,
      filename: undefined,
      source: undefined,
      error: undefined,
      progressText: undefined,
    });
    removeClipLastFrameEntry(plan.id);
    persistClipRecord(plan, { status: "idle" });
    await clipVideoDb.del(project.id, plan.id).catch(() => {});
    setGlobalNotice(`Video pada ${plan.label} dilepas.`);
  };

  // Download reference images cleanly for 1 clip without requiring a ZIP unzip
  const downloadFramesForPlan = (plan: OmniClipPlan) => {
    const segTag = `S${String(plan.segmentIndex).padStart(2, "0")}`;
    plan.images.forEach((im, idx) => {
      const blob = base64DataUrlToBlob(im.dataUrl);
      const role =
        plan.mode === "ingredients"
          ? `ASET_${idx + 1}`
          : plan.images.length === 2
            ? idx === 0
              ? "AWAL"
              : "AKHIR"
            : `P${idx + 1}`;
      const ext = im.fileName.split(".").pop() || "jpg";
      setTimeout(() => {
        downloadBlob(blob, `${segTag}_${role}.${ext}`);
      }, idx * 280);
    });
  };

  // Mobile/iOS-safe image save (uses native Share Sheet when supported so all frames/ingredients save to Photos)
  const handleSaveFramesForPlan = async (plan: OmniClipPlan) => {
    if (plan.images.length === 0) return;
    const segTag = `S${String(plan.segmentIndex).padStart(2, "0")}`;
    const files = plan.images.map((im, idx) => {
      const blob = base64DataUrlToBlob(im.dataUrl);
      const role =
        plan.mode === "ingredients"
          ? `ASET_${idx + 1}`
          : plan.images.length === 2
            ? idx === 0
              ? "AWAL"
              : "AKHIR"
            : `P${idx + 1}`;
      const ext = im.fileName.split(".").pop() || "jpg";
      return new File([blob], `${segTag}_${role}.${ext}`, { type: blob.type || "image/jpeg" });
    });

    const nav = typeof navigator !== "undefined" ? navigator : null;
    if (nav && typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files })) {
      try {
        await nav.share({ files, title: `${plan.mode === "ingredients" ? "Aset" : "Frame"} ${plan.label}` });
        setGlobalNotice(`${plan.mode === "ingredients" ? "Aset" : "Frame"} ${plan.label} siap disimpan ke Galeri/Foto.`);
        return;
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
      }
    }
    downloadFramesForPlan(plan);
    setGlobalNotice(
      `Mengunduh ${files.length} ${plan.mode === "ingredients" ? "aset" : "frame"} (${files.map((f) => f.name).join(" & ")}).`,
    );
  };

  // Direct automatic video render via Gemini & Flow Chrome Extension (zero API key, zero manual upload)
  const handleCheckFlowBridge = async ({ silent = false } = {}) => {
    setCheckingFlowBridge(true);
    if (!silent) setGlobalError("");
    try {
      const ping = await probeGeminiExtensionBridge();
      setFlowBridgePing(ping);
      if (!silent) {
        if (!ping.ok) {
          setGlobalError(ping.error || "Ekstensi Chrome belum terhubung di halaman ini.");
        } else if (!ping.flowTabConnected) {
          setGlobalNotice(
            `Ekstensi v${ping.version || "2.7.0"} aktif, tetapi tab Google Flow belum siap: ${ping.flowReason || "buka https://labs.google/fx/tools/flow lalu login."}`,
          );
        } else {
          setGlobalNotice("Ekstensi & tab Google Flow siap. Klik Render Otomatis pada klip atau Render Semua Klip.");
        }
      }
      return ping;
    } finally {
      setCheckingFlowBridge(false);
    }
  };

  useEffect(() => {
    void handleCheckFlowBridge({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCompileFlowDirectorShots = async (): Promise<OmniClipPlan[] | null> => {
    if (!textProfile) {
      setGlobalError("Profil AI Teks (Gemini) belum tersedia. Cek Pengaturan AI terlebih dahulu.");
      return null;
    }
    const curSegs = getStoryboardSegments(latestSbRef.current);
    if (curSegs.length === 0) return null;
    setDirectingBusy(true);
    setGlobalError("");

    const batchSize = curSegs.length > 8 ? 6 : curSegs.length;
    const totalBatches = Math.ceil(curSegs.length / batchSize);
    setGlobalNotice(
      totalBatches > 1
        ? `Sutradara Veo AI merangkai ${curSegs.length} klip dalam ${totalBatches} batch berantai agar JSON tidak terpotong...`
        : `Sutradara Veo AI sedang merangkai seluruh ${curSegs.length} klip jadi koreografi 3-beat bahasa Inggris yang menyambung 1 benang merah...`,
    );

    try {
      let mergedSegments = [...curSegs];
      let prevBatchEndPose: string | undefined;
      let prevBatchLocationHint: string | undefined;

      for (let b = 0; b < totalBatches; b++) {
        const start = b * batchSize;
        const batchSegs = mergedSegments.slice(start, start + batchSize);
        if (totalBatches > 1) {
          setGlobalNotice(
            `Sutradara Veo AI · Batch ${b + 1}/${totalBatches} (Klip ${batchSegs[0].index}–${batchSegs[batchSegs.length - 1].index} dari ${curSegs.length})...`,
          );
        }
        const built = buildFlowDirectorPromptsPrompt({
          projectName: project.name,
          sb: latestSbRef.current,
          segments: batchSegs,
          durationSec: safeDuration,
          totalSegmentsOverride: curSegs.length,
          previousBatchEndPose: prevBatchEndPose,
          previousBatchLocationHint: prevBatchLocationHint,
        });
        const res = await callAi(textProfile, "text", built);
        if (res.discovered) onSyncDiscoveredModels?.(textProfile.id, res.discovered);
        if (!res.ok || !res.text) {
          throw new Error(res.error || `Gagal menyusun prompt sutradara Veo pada batch ${b + 1}/${totalBatches}.`);
        }
        const parsedBatch = parseFlowDirectorPromptsResponse(res.text, batchSegs);
        if (!parsedBatch) {
          throw new Error(
            `Respons AI pada batch ${b + 1}/${totalBatches} tidak berbentuk JSON sutradara yang valid. Coba klik lagi.`,
          );
        }
        const byIndex = new Map(parsedBatch.map((s) => [s.index, s]));
        mergedSegments = mergedSegments.map((s) => byIndex.get(s.index) ?? s);
        const lastInBatch = parsedBatch[parsedBatch.length - 1];
        prevBatchEndPose = lastInBatch?.flowShot?.endPose || undefined;
        prevBatchLocationHint = lastInBatch?.locationHint || undefined;
      }

      const nextSb: StoryboardData = { ...latestSbRef.current, segments: mergedSegments };
      latestSbRef.current = nextSb;
      const freshPlans = buildOmniClipPlans(
        { ...project, storyboard: { ...nextSb, frames: orderedFrames } },
        { mode, durationSec: safeDuration, resolution, forceRelayAll: relayMode === "all-clips" },
      );
      plansRef.current = freshPlans;
      setPromptOverrides({});
      onPatchSb({ segments: mergedSegments });
      setGlobalNotice(
        `Sutradara Veo AI selesai! Seluruh ${mergedSegments.length} klip kini memakai koreografi 3-beat aktif (Inggris) tanpa musik latar acak.`,
      );
      return freshPlans;
    } catch (err) {
      setGlobalError(`Gagal menyusun Prompt Sutradara Veo: ${(err as Error).message}`);
      setGlobalNotice("");
      return null;
    } finally {
      setDirectingBusy(false);
    }
  };

  const runFlowExtensionClipJob = async (
    planInput: OmniClipPlan,
    opts?: { skipAutoDirect?: boolean },
  ): Promise<boolean> => {
    setGlobalError("");
    let plan = planInput;
    if (!opts?.skipAutoDirect && !plan.hasFlowShot && textProfile) {
      setClipState(plan.id, {
        status: "processing",
        error: undefined,
        progressText: "Menyusun Rantai Cerita & Prompt Sutradara Veo (AI) otomatis sebelum render...",
      });
      const compiledPlans = await handleCompileFlowDirectorShots();
      const updated = compiledPlans?.find((p) => p.id === plan.id);
      if (updated) plan = updated;
    }

    const planIdx = plansRef.current.findIndex((p) => p.id === plan.id);
    const prevPlan = planIdx > 0 ? plansRef.current[planIdx - 1] : null;

    // Estafet Seamless: Clip 2..N start from the pixel-exact cut-point frame of Clip N-1 (skipping face-free inserts so character faces/outfits stay locked via Ingredients!)
    let relayStartFrame: string | null = null;
    if (isClipRelayEligible(plan, prevPlan) && prevPlan) {
      relayStartFrame = clipLastFramesRef.current[prevPlan.id] ?? null;
      if (!relayStartFrame && clipStatesRef.current[prevPlan.id]?.blob) {
        const prevSeg = prevPlan.segmentId
          ? getStoryboardSegments(latestSbRef.current).find((s) => s.id === prevPlan.segmentId)
          : undefined;
        const cutSec = computePlanRelayExtractTimeSec(prevPlan, prevSeg, editStyle);
        relayStartFrame = await extractVideoLastFrameDataUrl(clipStatesRef.current[prevPlan.id].blob!, cutSec).catch(
          () => null,
        );
        if (relayStartFrame) {
          setClipLastFrameEntry(prevPlan.id, relayStartFrame);
        }
      }
    }

    const useRelayFrame = Boolean(relayStartFrame);
    const pickedImages = useRelayFrame ? [] : plan.images.slice(0, 3);
    const activePrompt =
      promptOverrides[plan.id]?.trim() || (useRelayFrame && plan.relayPrompt ? plan.relayPrompt : plan.prompt);

    setClipState(plan.id, {
      status: "processing",
      error: undefined,
      progressText: useRelayFrame && prevPlan
        ? `Estafet Seamless: mengambil Frame Akhir Klip ${String(planIdx).padStart(2, "0")} → Start Frame Google Flow...`
        : pickedImages.length > 0
          ? `Mengirim ${pickedImages.length} aset Ingredients + prompt ke tab Google Flow...`
          : "Mengirim prompt video ke tab Google Flow...",
    });

    try {
      const preparedFrames = useRelayFrame && relayStartFrame
        ? [await compressImageForStorage(relayStartFrame, { maxSide: 1024, quality: 0.88 })]
        : await Promise.all(
            pickedImages.map((im) => compressImageForStorage(im.dataUrl, { maxSide: 1024, quality: 0.86 })),
          );

      setClipState(plan.id, {
        status: "processing",
        error: undefined,
        progressText: useRelayFrame
          ? "Merender Estafet Frame Awal (Frames to Video) di Google Flow..."
          : "Merender video Ingredients di Google Flow (menunggu hasil otomatis dari ekstensi)...",
      });

      const res = await callFlowExtensionVideo({
        prompt: activePrompt,
        frames: preparedFrames,
        videoMode: useRelayFrame ? "frames" : "ingredients",
        reuseAttachedRefs: !useRelayFrame,
        projectId: project.id,
        aspectRatio: plan.aspectRatio,
        durationSec: plan.durationSec,
        timeoutMs: 420_000,
        onProgress: (progressText) => {
          setClipState(plan.id, {
            status: "processing",
            error: undefined,
            progressText,
          });
        },
      });

      if (!res.ok || !res.videoDataUrl) {
        throw new Error(res.error || "Render video via ekstensi Google Flow gagal.");
      }

      const blob = base64DataUrlToBlob(res.videoDataUrl);
      const ext = res.mimeType?.includes("webm") ? "webm" : "mp4";
      await attachVideoBlobToPlan(
        plan,
        blob,
        `${plan.id}.${ext}`,
        "flow-extension",
        `Video Google Flow${useRelayFrame ? " (Estafet Frame Akhir)" : " (Ingredients)"} untuk ${plan.label} selesai dirender dan otomatis terpasang!`,
      );
      return true;
    } catch (err) {
      const errState: RuntimeClipState = {
        ...(clipStatesRef.current[plan.id] ?? { status: "error" }),
        status: "error",
        error: (err as Error).message,
        progressText: undefined,
      };
      setClipState(plan.id, errState);
      persistClipRecord(plan, errState);
      return false;
    }
  };

  const handleAnimateAllViaFlowBridge = async () => {
    if (plansRef.current.length === 0) return;
    const ping = await handleCheckFlowBridge({ silent: false });
    if (!ping?.ok || !ping.flowTabConnected) return;

    flowBridgeCancelRef.current = false;
    setFlowBridgeQueueRunning(true);
    setGlobalError("");

    // Auto-compile chained English single-take Sutradara Veo prompts ONCE for the whole batch if missing!
    let activePlans = plansRef.current;
    if (textProfile && activePlans.some((p) => !p.hasFlowShot)) {
      setGlobalNotice(
        `Menyusun Rantai Cerita & Prompt Sutradara Veo (AI) untuk seluruh ${activePlans.length} klip sebelum mulai merender...`,
      );
      const compiled = await handleCompileFlowDirectorShots();
      if (compiled && compiled.length > 0) {
        activePlans = compiled;
      }
      if (flowBridgeCancelRef.current) {
        setFlowBridgeQueueRunning(false);
        return;
      }
    }

    const pending = activePlans.filter((p) => !clipStatesRef.current[p.id]?.blobUrl);
    const targets = pending.length > 0 ? pending : activePlans;

    setGlobalNotice(`Memulai render otomatis ${targets.length} klip berurutan langsung di tab Google Flow...`);

    for (const plan of targets) {
      if (flowBridgeCancelRef.current) break;
      setClipState(plan.id, { status: "queued", error: undefined });
    }

    let okCount = 0;
    let firstError = "";
    for (const plan of targets) {
      if (flowBridgeCancelRef.current) break;
      const ok = await runFlowExtensionClipJob(plan, { skipAutoDirect: true });
      if (ok) {
        okCount += 1;
      } else if (!firstError) {
        firstError = clipStatesRef.current[plan.id]?.error || `Gagal merender ${plan.label}.`;
      }
    }

    setFlowBridgeQueueRunning(false);
    if (!flowBridgeCancelRef.current) {
      if (okCount === 0 && firstError) {
        setGlobalError(firstError);
        setGlobalNotice("");
      } else if (okCount < targets.length && firstError) {
        setGlobalError(`Sebagian klip gagal (${okCount}/${targets.length} berhasil): ${firstError}`);
        setGlobalNotice(`Antrean Google Flow selesai (${okCount}/${targets.length} klip berhasil terpasang).`);
      } else {
        setGlobalNotice(`Antrean Google Flow selesai (${okCount}/${targets.length} klip berhasil terpasang).`);
      }
    }
  };

  const handleCancelFlowBridgeQueue = () => {
    flowBridgeCancelRef.current = true;
    setFlowBridgeQueueRunning(false);
    setGlobalNotice("Antrean render Google Flow dihentikan.");
  };

  // 1-Tap Flow Express Launch: copy prompt + save Start/Ingredients frames + arm return watcher + open Google Flow!
  const handleLaunchFlowForClip = async (plan: OmniClipPlan) => {
    setGlobalError("");
    const planIdx = plansRef.current.findIndex((p) => p.id === plan.id);
    const prevPlan = planIdx > 0 ? plansRef.current[planIdx - 1] : null;
    let prevLastFrame =
      isClipRelayEligible(plan, prevPlan) && prevPlan ? clipLastFramesRef.current[prevPlan.id] ?? null : null;
    if (!prevLastFrame && isClipRelayEligible(plan, prevPlan) && prevPlan && clipStatesRef.current[prevPlan.id]?.blob) {
      const prevSeg = prevPlan.segmentId
        ? getStoryboardSegments(latestSbRef.current).find((s) => s.id === prevPlan.segmentId)
        : undefined;
      const cutSec = computePlanRelayExtractTimeSec(prevPlan, prevSeg, editStyle);
      prevLastFrame = await extractVideoLastFrameDataUrl(clipStatesRef.current[prevPlan.id].blob!, cutSec).catch(
        () => null,
      );
      if (prevLastFrame) {
        setClipLastFrameEntry(prevPlan.id, prevLastFrame);
      }
    }
    const useRelayFrame = Boolean(prevLastFrame);
    const activePrompt =
      promptOverrides[plan.id]?.trim() || (useRelayFrame && plan.relayPrompt ? plan.relayPrompt : plan.prompt);

    let copied = false;
    try {
      await navigator.clipboard.writeText(activePrompt);
      copied = true;
      setCopyFeedback(plan.id);
      setTimeout(() => setCopyFeedback(""), 2400);
    } catch {
      copied = false;
    }

    if (useRelayFrame && prevLastFrame) {
      downloadBlob(base64DataUrlToBlob(prevLastFrame), `${plan.id}-estafet-start.jpg`);
    } else if (plan.images.length > 0) {
      downloadFramesForPlan(plan);
    }

    setWaitingFlowPlanId(plan.id);
    setReturnedFromFlow(false);
    watchStartedAtRef.current = Math.min(watchStartedAtRef.current || Date.now(), Date.now());

    window.open(ANIMATION_APP_LINKS.googleFlow, "_blank", "noopener,noreferrer");

    const frameHint = useRelayFrame
      ? `Start Frame Estafet (akhir Klip ${String(planIdx).padStart(2, "0")}) sudah diunduh — pilih Frames to Video`
      : plan.images.length >= 2
        ? `${plan.images.length} aset Ingredients sudah diunduh`
        : plan.images.length === 1
          ? "1 gambar aset sudah diunduh"
          : "Tanpa gambar";

    setGlobalNotice(
      watchDirHandleRef.current
        ? `Google Flow dibuka untuk ${plan.label}! ${copied ? "Prompt tersalin + " : ""}${frameHint}. Setelah render selesai & diunduh Flow, nmcGen otomatis menempelkan MP4-nya di belakang layar!`
        : `Google Flow dibuka untuk ${plan.label}! ${copied ? "Prompt tersalin + " : ""}${frameHint}. Setelah download MP4 dari Flow, kembali ke tab ini untuk 1-klik tempel otomatis.`,
    );
  };

  // Collect video files at root + 1-level subfolders (catches Flow Connector's Downloads/<folderSlug>/1 - *.mp4!)
  const collectVideoEntries = async (
    rootDir: FsDirHandleLike,
  ): Promise<Array<{ file: File; folderLabel: string; sigKey: string }>> => {
    const out: Array<{ file: File; folderLabel: string; sigKey: string }> = [];
    const scanOneDir = async (dir: FsDirHandleLike, prefix: string) => {
      for await (const entry of dir.values()) {
        if (entry.kind === "file") {
          const name = entry.name || "";
          if (!VIDEO_EXT_RE.test(name) || name.startsWith(".") || name.endsWith(".crdownload")) continue;
          const file = await (entry as FsFileHandleLike).getFile().catch(() => null);
          if (!file || file.size === 0) continue;
          const folderLabel = prefix ? `${rootDir.name}/${prefix}` : rootDir.name;
          out.push({ file, folderLabel, sigKey: `${prefix}/${file.name}` });
        } else if (entry.kind === "directory" && !prefix) {
          const subName = entry.name || "";
          if (!subName || subName.startsWith(".")) continue;
          try {
            await scanOneDir(entry as FsDirHandleLike, subName);
          } catch {
            // Skip unreadable subfolder
          }
        }
      }
    };
    await scanOneDir(rootDir, "");
    return out;
  };

  // Background Downloads folder scanner (File System Access API on Desktop Chrome / Edge / Opera / Brave)
  const scanWatchedFolder = async () => {
    const dir = watchDirHandleRef.current;
    if (!dir) return;
    try {
      const entries = await collectVideoEntries(dir);
      const freshItems: Array<{ file: File; folderLabel: string }> = [];

      for (const { file, folderLabel, sigKey } of entries) {
        const sig = `${sigKey}:${file.lastModified}:${file.size}`;
        if (seenFilesRef.current.has(sig)) continue;
        if (file.lastModified < watchStartedAtRef.current - 5000) {
          seenFilesRef.current.add(sig);
          continue;
        }

        // Wait until file size is stable across two scans (download fully flushed to disk)
        const prevSize = pendingFileSizesRef.current.get(sigKey);
        if (prevSize !== file.size && Date.now() - file.lastModified < 2000) {
          pendingFileSizesRef.current.set(sigKey, file.size);
          continue;
        }
        pendingFileSizesRef.current.delete(sigKey);
        seenFilesRef.current.add(sig);
        freshItems.push({ file, folderLabel });
      }

      freshItems.sort((a, b) => a.file.lastModified - b.file.lastModified);
      const curPlans = plansRef.current;
      const attachedIds = new Set(
        Object.entries(clipStatesRef.current)
          .filter(([, st]) => Boolean(st?.blobUrl))
          .map(([id]) => id),
      );

      for (const { file, folderLabel } of freshItems) {
        const target = matchDownloadedVideoToPlan(
          file.name,
          curPlans,
          attachedIds,
          waitingFlowPlanIdRef.current,
        );
        if (!target) break;
        attachedIds.add(target.id);
        await attachVideoBlobToPlan(
          target,
          file,
          file.name,
          "flow-upload",
          `Otomatis terpasang dari "${folderLabel}": "${file.name}" → ${target.label}!`,
        );
      }
    } catch {
      // Permission revoked or folder unavailable
    }
  };

  const handleEnableFolderWatch = async () => {
    const picker = (window as WindowWithDirPicker).showDirectoryPicker;
    if (!picker) {
      setGlobalError("Browser ini belum mendukung pantau folder otomatis (tersedia di Chrome/Edge Desktop).");
      return;
    }
    try {
      const dir = await picker({
        id: "nmcgen-flow-downloads",
        mode: "read",
        startIn: "downloads",
      });
      // Snapshot existing videos in root + 1-level subfolders so old downloads are ignored
      const existing = await collectVideoEntries(dir);
      const snapshot = new Set<string>();
      for (const item of existing) {
        snapshot.add(`${item.sigKey}:${item.file.lastModified}:${item.file.size}`);
      }
      seenFilesRef.current = snapshot;
      pendingFileSizesRef.current.clear();
      watchStartedAtRef.current = Date.now();
      watchDirHandleRef.current = dir;
      setWatchFolderName(dir.name || "Downloads");
      setGlobalError("");
      setGlobalNotice(
        `Pantau otomatis folder "${dir.name || "Downloads"}" (+ subfolder "${flowFolderSlug}") aktif! Setiap MP4 baru dari Flow Connector otomatis langsung menempel sesuai nomor segmen.`,
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setGlobalError(`Gagal mengaktifkan pantau folder: ${(err as Error).message}`);
      }
    }
  };

  const handleStopFolderWatch = () => {
    watchDirHandleRef.current = null;
    setWatchFolderName("");
    setGlobalNotice("Pantau folder Downloads otomatis dimatikan.");
  };

  // Run background polling interval while folder watch is active
  useEffect(() => {
    if (!watchFolderName) return;
    const timer = window.setInterval(() => {
      void scanWatchedFolder();
    }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchFolderName]);

  // Detect user returning from Google Flow tab -> trigger immediate folder scan OR surface 1-tap attach banner
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "hidden") return;
      if (watchDirHandleRef.current) {
        void scanWatchedFolder();
      }
      if (waitingFlowPlanIdRef.current && !clipStatesRef.current[waitingFlowPlanIdRef.current]?.blobUrl) {
        setReturnedFromFlow(true);
      }
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Support Ctrl+V / Cmd+V pasting a video file straight into the active Flow clip
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const vidItem = items.find((it) => it.kind === "file" && it.type.startsWith("video/"));
      if (!vidItem) return;
      const file = vidItem.getAsFile();
      if (!file) return;
      const target =
        plansRef.current.find((p) => p.id === waitingFlowPlanIdRef.current) ??
        plansRef.current.find((p) => !clipStatesRef.current[p.id]?.blobUrl) ??
        plansRef.current[0];
      if (!target) return;
      e.preventDefault();
      void attachVideoBlobToPlan(target, file, file.name || `${target.id}.mp4`, "flow-upload");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerSingleVideoPicker = (planId: string) => {
    uploadTargetPlanIdRef.current = planId;
    singleVideoInputRef.current?.click();
  };

  const handleSingleVideoInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const targetId = uploadTargetPlanIdRef.current ?? waitingFlowPlanIdRef.current;
    const target =
      plans.find((p) => p.id === targetId) ??
      plans.find((p) => !clipStates[p.id]?.blobUrl) ??
      plans[0];
    if (!target) return;
    await attachVideoBlobToPlan(target, file, file.name, "flow-upload");
  };

  const handleBatchVideoInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
      .filter((f) => f.type.startsWith("video/") || VIDEO_EXT_RE.test(f.name))
      .sort((a, b) => a.lastModified - b.lastModified);
    e.target.value = "";
    if (files.length === 0) return;

    let assigned = 0;
    const availablePlans = plans.filter((p) => !clipStatesRef.current[p.id]?.blobUrl);
    const pool = availablePlans.length >= files.length ? availablePlans : plans;
    for (let i = 0; i < Math.min(files.length, pool.length); i++) {
      await attachVideoBlobToPlan(pool[i], files[i], files[i].name, "flow-upload");
      assigned += 1;
    }
    if (assigned > 0) {
      setGlobalNotice(`${assigned} video MP4 hasil Google Flow otomatis terpasang berurutan ke segmen!`);
    }
  };

  const handleDropVideoOnPlan = async (e: React.DragEvent, plan: OmniClipPlan) => {
    e.preventDefault();
    setDragOverTarget(null);
    const file = Array.from(e.dataTransfer.files).find(
      (f) => f.type.startsWith("video/") || VIDEO_EXT_RE.test(f.name),
    );
    if (!file) {
      setGlobalError("Seret berkas video (.mp4 / .webm / .mov) hasil unduhan dari Google Flow.");
      return;
    }
    await attachVideoBlobToPlan(plan, file, file.name, "flow-upload");
  };

  // Capture explicit preferredMode handoff (Step 3 -> Step 4 "Video Flow Ingredients")
  useEffect(() => {
    if (!preferredMode) return;
    setDurationSec((d) => clampOmniDuration(d, "ingredients"));
    onConsumePreferredMode?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredMode]);

  // Capture auto-start Flow Video handoff
  useEffect(() => {
    if (!autoAnimateSegmentId && !autoStartFlowVideo) return;
    if (autoStartFlowVideo) {
      pendingAutoFlowRunRef.current = { segmentId: autoAnimateSegmentId ?? null };
      if (autoAnimateSegmentId) setPendingSegmentId(autoAnimateSegmentId);
    } else if (autoAnimateSegmentId) {
      setPendingSegmentId(autoAnimateSegmentId);
    }
    onConsumeAutoAnimate?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAnimateSegmentId, autoStartFlowVideo, onConsumeAutoAnimate]);

  // Execute queued automatic Google Flow Video render right after Step 3 Nano Banana completes
  useEffect(() => {
    const req = pendingAutoFlowRunRef.current;
    if (!req) return;
    if (!clipsHydrated || plans.length === 0) return;
    if (flowBridgeQueueRunning) return;

    pendingAutoFlowRunRef.current = null;
    void (async () => {
      if (req.segmentId) {
        const segPlans = plansRef.current.filter((p) => p.segmentId === req.segmentId);
        if (segPlans.length === 0) return;
        const ping = await handleCheckFlowBridge({ silent: false });
        if (!ping?.ok || !ping.flowTabConnected) return;
        flowBridgeCancelRef.current = false;
        setFlowBridgeQueueRunning(true);
        setGlobalNotice(
          `Aset Nano Banana selesai, langsung merender ${segPlans.length} klip video berurutan otomatis di tab Google Flow...`,
        );
        let okCount = 0;
        let firstError = "";
        try {
          for (const plan of segPlans) {
            if (flowBridgeCancelRef.current) break;
            const ok = await runFlowExtensionClipJob(plan);
            if (ok) okCount += 1;
            else if (!firstError) firstError = clipStatesRef.current[plan.id]?.error || "";
          }
          if (okCount === 0 && firstError) setGlobalError(firstError);
        } finally {
          setFlowBridgeQueueRunning(false);
        }
        return;
      }
      await handleAnimateAllViaFlowBridge();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipsHydrated, mode, plans, flowBridgeQueueRunning]);

  // Focus target segment in Google Flow clip list
  useEffect(() => {
    if (!pendingSegmentId) return;

    const targetPlan = plans.find((p) => p.segmentId === pendingSegmentId);
    if (!targetPlan) return;

    // Scroll target segment card smoothly into view on mobile & desktop
    setTimeout(() => {
      const el = document.querySelector(`[data-segment-id="${pendingSegmentId}"]`);
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 120);

    setPendingSegmentId(null);
    setWaitingFlowPlanId(targetPlan.id);
    setGlobalNotice(
      `${targetPlan.label} siap. Klik "Render Otomatis (Flow)" atau "Buka Flow Manual" untuk membuat video, lalu pasang MP4 hasilnya.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSegmentId, mode, plans]);

  const waitingFlowPlan = useMemo(
    () => plans.find((p) => p.id === waitingFlowPlanId) ?? null,
    [plans, waitingFlowPlanId],
  );

  const readyClips = useMemo(
    () =>
      plans
        .map((plan) => ({ plan, state: clipStates[plan.id] }))
        .filter((x) => x.state?.status === "ready" && Boolean(x.state.blobUrl)),
    [plans, clipStates],
  );

  const handlePatchSegmentMeta = (segmentId: string, patch: Partial<StorySegment>) => {
    const nextSegs = segments.map((s) => (s.id === segmentId ? { ...s, ...patch } : s));
    onPatchSb({ segments: nextSegs });
    if (patch.durationSec !== undefined || patch.trimStartSec !== undefined) {
      const updatedSeg = nextSegs.find((s) => s.id === segmentId);
      const matchedPlan = plansRef.current.find((p) => p.segmentId === segmentId);
      const clipBlob = matchedPlan ? clipStatesRef.current[matchedPlan.id]?.blob : undefined;
      if (matchedPlan && clipBlob) {
        const cutSec = computePlanRelayExtractTimeSec(matchedPlan, updatedSeg, editStyle);
        void extractVideoLastFrameDataUrl(clipBlob, cutSec).then((frameUrl) => {
          if (!frameUrl) return;
          setClipLastFrameEntry(matchedPlan.id, frameUrl);
        });
      }
    }
  };

  const handleUploadBgm = async (file: File | null) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      bgmArrayBufferRef.current = buf;
      setBgmFileName(file.name);
      setBgmMode("upload");
      setGlobalError("");
      await clipVideoDb.putBgm(project.id, file, file.name).catch(() => {});
      setGlobalNotice(
        `Musik bed "${file.name}" terpasang & tersimpan lokal di browser. Auto-ducking otomatis mengecilkan musik saat dialog.`,
      );
    } catch (err) {
      setGlobalError(`Gagal membaca berkas audio: ${(err as Error).message}`);
    }
  };

  const handleClearBgm = async () => {
    bgmArrayBufferRef.current = null;
    setBgmFileName("");
    setBgmMode(sb.genre === "pov-explainer" ? "none" : isMicrodrama || isHybrid || sb.genre === "pov-series" ? "ambient-pad" : "none");
    await clipVideoDb.delBgm(project.id).catch(() => {});
    setGlobalNotice("Musik bed custom dihapus.");
  };

  const handleUploadMasterVo = async (file: File | null) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      masterVoBufferRef.current = buf;
      setMasterVoName(file.name);
      setGlobalError("");
      await clipVideoDb.putMasterVo(project.id, file, file.name).catch(() => {});
      onPatchSb({ voAudioMode: "tts-external" });
      setGlobalNotice(
        `Track Master VO Utuh "${file.name}" terpasang & tersimpan lokal. Pro Cinema Merger otomatis mencampurnya dengan foley Veo (auto-ducking).`,
      );
    } catch (err) {
      setGlobalError(`Gagal membaca file Master VO: ${(err as Error).message}`);
    }
  };

  const handleClearMasterVo = async () => {
    masterVoBufferRef.current = null;
    setMasterVoName("");
    await clipVideoDb.delMasterVo(project.id).catch(() => {});
    setGlobalNotice("Track Master VO Utuh dihapus.");
  };

  const getSegmentSpokenInfo = (seg: StorySegment): { text: string; delivery?: string } => {
    if (seg.visualOnly) return { text: "" };
    const stored = (seg.voLines ?? []).filter((l) => l.text.trim());
    const lines = stored.length > 0 ? stored : extractVoLinesFromSegment(seg, sb.assets ?? []);
    const isPov = sb.genre === "pov-explainer" || sb.genre === "pov-series";
    const preferred = isPov ? lines.filter((l) => l.kind === "narration") : lines;
    const picked = preferred.length > 0 ? preferred : lines;
    return {
      text: picked.map((l) => l.text.trim()).filter(Boolean).join(" "),
      delivery: picked.find((l) => l.delivery?.trim())?.delivery?.trim(),
    };
  };

  const narratedSegments = useMemo(
    () => segments.filter((s) => Boolean(getSegmentSpokenInfo(s).text)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [segments, sb.assets, sb.genre],
  );

  const handleQuickGenerateAllTts = async () => {
    if (ttsGeneratingBusy || narratedSegments.length === 0) return;
    const effectiveProfiles = profiles.length > 0 ? profiles : textProfile ? [textProfile] : [];
    const ttsProvider = sb.ttsProvider || "gemini";
    const activeVoice = sb.ttsVoice?.trim() || defaultTtsVoiceForGenre(sb.genre);
    setTtsGeneratingBusy(true);
    setGlobalError("");
    let workingSegments = [...segments];
    let doneCount = 0;
    try {
      for (let i = 0; i < narratedSegments.length; i++) {
        const seg = narratedSegments[i];
        const { text, delivery } = getSegmentSpokenInfo(seg);
        if (!text) continue;
        setGlobalNotice(
          `Membuat suara Narator TTS ${i + 1}/${narratedSegments.length} (Segmen ${seg.index} · ${activeVoice})...`,
        );
        const styleInstruction = buildTtsDeliveryInstruction({
          genre: sb.genre,
          delivery,
          narratorVoice: sb.narratorVoice,
        });
        const res = await callTts({
          profiles: effectiveProfiles,
          provider: ttsProvider,
          text,
          voice: activeVoice,
          styleInstruction,
        });
        if (!res.ok || !res.blob) {
          throw new Error(`Segmen ${seg.index}: ${res.error || "Gagal membuat suara TTS."}`);
        }
        const ext = res.mimeType?.includes("mpeg") ? "mp3" : "wav";
        const fname = `vo-seg-${String(seg.index).padStart(2, "0")}-${activeVoice.toLowerCase()}.${ext}`;
        await clipVideoDb.putVoAudio(project.id, seg.id, res.blob, fname);
        const arr = await res.blob.arrayBuffer();
        if (arr.byteLength > 0) {
          segVoBuffersRef.current = { ...segVoBuffersRef.current, [seg.id]: arr };
          setSegVoCount(Object.keys(segVoBuffersRef.current).length);
        }
        const measuredSec = await measureAudioBlobDuration(res.blob).catch(() => null);
        if (measuredSec && measuredSec >= 0.8) {
          const syncedDur = clampShotDuration(
            measuredSec + (sb.genre === "pov-explainer" ? 0.25 : 0.35),
            "hybrid",
            seg.durationSec ?? 4.0,
          );
          const syncedFlowClipSec: 4 | 6 | 8 = syncedDur > 6.1 ? 8 : syncedDur > 4.1 ? 6 : 4;
          workingSegments = workingSegments.map((s) =>
            s.id === seg.id
              ? { ...s, ttsDurationSec: measuredSec, durationSec: syncedDur, flowClipSec: syncedFlowClipSec }
              : s,
          );
        }
        doneCount += 1;
        onPatchSb({
          voAudioMode: "tts-external",
          ttsProvider,
          ttsVoice: activeVoice,
          segments: workingSegments,
        });
      }
      setGlobalNotice(
        `Suara Narator TTS (${doneCount}/${narratedSegments.length} segmen · ${activeVoice}) siap! Sekarang tekan Gabung untuk mencampur narasi + foley video.`,
      );
    } catch (err) {
      setGlobalError(
        `Gagal membuat suara TTS: ${(err as Error).message}. Anda bisa cek kunci API di Pengaturan atau klik "Pakai Suara Veo".`,
      );
    } finally {
      setTtsGeneratingBusy(false);
    }
  };

  // Unified Cinema Engine powering BOTH Live Cinema Preview (before export) and Pro Cinema Merger:
  // - 2-slot reusable A/B <video> pool mounted inside viewport (ZERO iOS hardware decoder exhaustion & ZERO off-screen frame freeze!)
  // - Synchronous user-gesture unlock on BOTH slots before any await so Clip 2..20 never lose iOS playback permission
  // - Double-buffered clean rawVideoCanvas so previous clip's burned-in subtitle can NEVER stay stuck on the next shot
  // - Anti-stall clock watchdog + safeSeekVideo timeout + mobile-safe 720p/1080p + MediaRecorder timeslice (500ms) & clean tail flush
  // - External TTS / Master VO audio mixing with automatic Veo foley ducking (45% under speech, 90% in silence)
  // - Cinema Serif vs Explainer Bold 2-4 word kinetic subtitles + 3s Smash-Cut Black Episode Title Card with synthesized bell/sub-hit!
  const runCinemaSession = async (sessionMode: "preview" | "export") => {
    const isExport = sessionMode === "export";
    const sessionClips = [...readyClips];
    if (isExport && sessionClips.length < 2) return;
    if (!isExport && sessionClips.length < 1) return;
    if (isExport && typeof MediaRecorder === "undefined") {
      setGlobalError("Browser ini tidak mendukung penggabungan video (MediaRecorder tidak tersedia).");
      return;
    }

    // Stop any running preview before starting export or restarting preview
    previewStopRef.current?.();
    previewStopRef.current = null;

    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(ua);
    const isSafariWebKit = /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox|FxiOS/i.test(ua);
    const useSingleSlotSafe = isExport && (isMobileDevice || isSafariWebKit);
    const use720pExport = exportQuality === "720p" || (exportQuality === "auto" && isMobileDevice);
    const exportLabel = use720pExport ? "720p Stabil" : "1080p Full HD";

    if (isExport) {
      setMergingClips(true);
      setGlobalError("");
      setGlobalNotice(
        `Menyiapkan ${sessionClips.length}/${plans.length} klip Google Flow (Pro Cinema Merger · ${exportLabel})...`,
      );
    } else {
      setPreviewPlaying(true);
      setPreviewStatus("Memuat preview cinema...");
      setGlobalError("");
    }

    const mergeW = isExport
      ? use720pExport
        ? sb.aspectRatio === "9:16"
          ? 720
          : 1280
        : sb.aspectRatio === "9:16"
          ? 1080
          : 1920
      : sb.aspectRatio === "9:16"
        ? 540
        : 960;
    const mergeH = isExport
      ? use720pExport
        ? sb.aspectRatio === "9:16"
          ? 1280
          : 720
        : sb.aspectRatio === "9:16"
          ? 1920
          : 1080
      : sb.aspectRatio === "9:16"
        ? 960
        : 540;

    const canvas = isExport ? document.createElement("canvas") : previewCanvasRef.current ?? document.createElement("canvas");
    canvas.width = mergeW;
    canvas.height = mergeH;
    const ctx = canvas.getContext("2d");

    // Clean off-screen video-only buffer (never has subtitles burned into it -> zero stuck subtitles across cuts!)
    const rawVideoCanvas = document.createElement("canvas");
    rawVideoCanvas.width = mergeW;
    rawVideoCanvas.height = mergeH;
    const rawCtx = rawVideoCanvas.getContext("2d");

    if (!ctx || !rawCtx) {
      if (isExport) {
        setMergingClips(false);
        setGlobalError("Canvas 2D tidak tersedia untuk penggabungan.");
      } else {
        setPreviewPlaying(false);
        setPreviewStatus("");
      }
      return;
    }

    // 1. SYNCHRONOUSLY inside user click gesture (0ms before any await!):
    //    Unlock AudioContext + mount reusable in-viewport <video> slot(s) kept MUTED!
    //    Keeping <video> muted + playing pre-decoded AudioBuffers via WebAudio eliminates iOS WebKit's
    //    ~15s user-gesture expiry & MediaElementAudioSourceNode src-swap freeze/skip bugs!
    const audioCtx = new AudioContext();
    void audioCtx.resume().catch(() => {});

    const stageHost = document.createElement("div");
    stageHost.style.cssText =
      "position:fixed;bottom:0;right:0;width:16px;height:16px;opacity:0.015;pointer-events:none;overflow:hidden;z-index:0;";
    document.body.appendChild(stageHost);

    const audioDest = isExport ? audioCtx.createMediaStreamDestination() : null;
    const masterComp = audioCtx.createDynamicsCompressor();
    masterComp.threshold.setValueAtTime(-14, audioCtx.currentTime);
    masterComp.knee.setValueAtTime(10, audioCtx.currentTime);
    masterComp.ratio.setValueAtTime(3.5, audioCtx.currentTime);
    masterComp.attack.setValueAtTime(0.005, audioCtx.currentTime);
    masterComp.release.setValueAtTime(0.12, audioCtx.currentTime);
    masterComp.connect(audioDest ? audioDest : audioCtx.destination);

    // Dedicated crisp narration bus for external TTS / Master VO tracks
    const narrationGain = audioCtx.createGain();
    narrationGain.gain.setValueAtTime(1.15, audioCtx.currentTime);
    narrationGain.connect(masterComp);

    const bgmStopCallbacks: Array<() => void> = [];

    // Microscopic -100dB keep-alive audio clock during export so iOS/WebKit MediaRecorder
    // NEVER terminates early during silent transitions or clip swaps!
    if (isExport && audioDest) {
      try {
        const keepAliveOsc = audioCtx.createOscillator();
        const keepAliveGain = audioCtx.createGain();
        keepAliveOsc.type = "sine";
        keepAliveOsc.frequency.setValueAtTime(40, audioCtx.currentTime);
        keepAliveGain.gain.setValueAtTime(0.00001, audioCtx.currentTime);
        keepAliveOsc.connect(keepAliveGain);
        keepAliveGain.connect(masterComp);
        keepAliveOsc.start();
        bgmStopCallbacks.push(() => {
          try {
            keepAliveOsc.stop();
            keepAliveOsc.disconnect();
            keepAliveGain.disconnect();
          } catch {
            // ignore
          }
        });
      } catch {
        // non-fatal
      }
    }

    type VideoSlot = {
      vid: HTMLVideoElement;
      source: MediaElementAudioSourceNode | null;
      gain: GainNode;
    };

    const createVideoSlot = (): VideoSlot => {
      const vid = document.createElement("video");
      vid.preload = "auto";
      vid.muted = true;
      vid.defaultMuted = true;
      vid.playsInline = true;
      vid.setAttribute("muted", "");
      vid.setAttribute("playsinline", "");
      vid.setAttribute("webkit-playsinline", "");
      vid.crossOrigin = "anonymous";
      vid.style.cssText = "width:16px;height:16px;object-fit:cover;position:absolute;top:0;left:0;";
      stageHost.appendChild(vid);
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
      gain.connect(masterComp);
      return { vid, source: null, gain };
    };

    const ensureSlotElementAudio = (sl: VideoSlot) => {
      if (sl.source) return;
      try {
        const src = audioCtx.createMediaElementSource(sl.vid);
        src.connect(sl.gain);
        sl.source = src;
      } catch {
        // ignore if already attached
      }
    };

    const slots: VideoSlot[] = useSingleSlotSafe ? [createVideoSlot()] : [createVideoSlot(), createVideoSlot()];
    const firstClipUrl = sessionClips[0].state.blobUrl!;
    for (const sl of slots) {
      sl.vid.muted = true;
      sl.vid.src = firstClipUrl;
      const p = sl.vid.play();
      if (p) p.catch(() => {});
    }

    let aborted = false;
    let activeAbortClip: (() => void) | null = null;
    if (!isExport) {
      previewStopRef.current = () => {
        aborted = true;
        activeAbortClip?.();
      };
    }

    const activeLCutTimers: number[] = [];
    let recorder: MediaRecorder | null = null;
    let hasCleanFrame = false;

    const captureVideoToBuffer = (video: HTMLVideoElement): boolean => {
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;
      rawCtx.fillStyle = "#000";
      rawCtx.fillRect(0, 0, mergeW, mergeH);
      const scale = Math.min(mergeW / video.videoWidth, mergeH / video.videoHeight);
      const dw = video.videoWidth * scale;
      const dh = video.videoHeight * scale;
      rawCtx.drawImage(video, (mergeW - dw) / 2, (mergeH - dh) / 2, dw, dh);
      hasCleanFrame = true;
      return true;
    };

    const drawCinemaOverlays = (
      timelineSec: number,
      subtitles: ReturnType<typeof planMicrodramaMergeTimeline>["subtitles"],
      dipBlackAlpha: number,
      isLastClip: boolean,
      clipElapsedSec: number,
    ) => {
      if (dipBlackAlpha > 0.01) {
        ctx.save();
        ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, dipBlackAlpha).toFixed(3)})`;
        ctx.fillRect(0, 0, mergeW, mergeH);
        ctx.restore();
      }

      // Optional subtle episode badge in top-left corner (skipped when smash-cut handles full-screen episode card cleanly)
      const epText = (sb.episodeBadge ?? "").trim();
      if (epText && endCardStyle !== "smash-cut") {
        ctx.save();
        const badgeFont = Math.round(mergeW * 0.026);
        ctx.font = `600 ${badgeFont}px ui-sans-serif, system-ui, sans-serif`;
        ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
        ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
        ctx.shadowBlur = 8;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(epText, Math.round(mergeW * 0.045), Math.round(mergeH * 0.032));
        ctx.restore();
      }

      // Burn-in subtitles: Cinema Serif (italic Georgia) OR Explainer Bold (snappy 2-4 word Mildly Elsewhere sans-serif!)
      if (burnSubtitles) {
        const activeSub = subtitles.find((s) => timelineSec >= s.startSec && timelineSec <= s.endSec);
        if (activeSub && activeSub.lines.length > 0) {
          ctx.save();
          if (subtitleStyle === "explainer-bold") {
            const fontSize = Math.round(mergeW * (sb.aspectRatio === "9:16" ? 0.052 : 0.032));
            const lineHeight = Math.round(fontSize * 1.24);
            ctx.font = `800 ${fontSize}px Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
            ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.14));
            ctx.lineJoin = "round";
            ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
            ctx.shadowBlur = 14;
            ctx.shadowOffsetY = 3;
            const baseY = Math.round(mergeH * 0.78);
            const startY = baseY - ((activeSub.lines.length - 1) * lineHeight) / 2;
            activeSub.lines.forEach((line, li) => {
              const y = startY + li * lineHeight;
              ctx.strokeText(line, mergeW / 2, y);
              ctx.fillText(line, mergeW / 2, y);
            });
          } else {
            const fontSize = Math.round(mergeW * (sb.aspectRatio === "9:16" ? 0.036 : 0.024));
            const lineHeight = Math.round(fontSize * 1.32);
            ctx.font = `italic 600 ${fontSize}px Georgia, "Times New Roman", serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
            ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.12));
            ctx.lineJoin = "round";
            ctx.shadowColor = "rgba(0, 0, 0, 0.82)";
            ctx.shadowBlur = 10;
            ctx.shadowOffsetY = 2;
            const baseY = Math.round(mergeH * 0.8);
            const startY = baseY - ((activeSub.lines.length - 1) * lineHeight) / 2;
            activeSub.lines.forEach((line, li) => {
              const y = startY + li * lineHeight;
              ctx.strokeText(line, mergeW / 2, y);
              ctx.fillText(line, mergeW / 2, y);
            });
          }
          ctx.restore();
        }
      }

      // Optional subtle end-card CTA overlay on the final reaction shot (only in "overlay" style; "smash-cut" draws full black episode card!)
      const endCard = (sb.endCardText ?? "").trim();
      if (endCardStyle !== "smash-cut" && isLastClip && endCard && clipElapsedSec >= 0.8) {
        const alpha = Math.min(0.95, (clipElapsedSec - 0.8) / 0.7);
        ctx.save();
        ctx.globalAlpha = alpha;
        const cardFont = Math.round(mergeW * (sb.aspectRatio === "9:16" ? 0.034 : 0.023));
        ctx.font = `600 ${cardFont}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
        ctx.shadowBlur = 14;
        ctx.fillText(endCard, mergeW / 2, Math.round(mergeH * 0.52));
        ctx.restore();
      }
    };

    const drawSmashCutTitleCard = (cardElapsedSec: number, cardTotalSec: number) => {
      ctx.save();
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, mergeW, mergeH);

      const fadeIn = Math.min(1, cardElapsedSec / 0.22);
      const fadeOut =
        cardElapsedSec > cardTotalSec - 0.5
          ? Math.max(0, (cardTotalSec - cardElapsedSec) / 0.5)
          : 1;
      const alpha = Math.max(0, Math.min(1, fadeIn * fadeOut));
      ctx.globalAlpha = alpha;

      const titleMain = (project.name || "POV SERIES").trim().toUpperCase();
      const epTag = (sb.episodeBadge?.trim() || `EPISODE ${sb.episodeNumber ?? 1}`).toUpperCase();
      const combinedTitle = `${titleMain}   |   ${epTag}`;

      // Wide-tracked cinematic uppercase headline
      const tracked = combinedTitle.split("").join("\u200A");
      const titleFont = Math.round(mergeW * (sb.aspectRatio === "9:16" ? 0.044 : 0.03));
      ctx.font = `600 ${titleFont}px Georgia, "Times New Roman", serif`;
      ctx.fillStyle = "#f4f4f0";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(255, 255, 255, 0.16)";
      ctx.shadowBlur = 18;
      ctx.fillText(tracked, mergeW / 2, Math.round(mergeH * 0.48), Math.round(mergeW * 0.88));

      const subLine = (sb.endCardText ?? "").trim();
      if (subLine) {
        const subFont = Math.round(mergeW * (sb.aspectRatio === "9:16" ? 0.028 : 0.017));
        ctx.font = `400 ${subFont}px ui-sans-serif, system-ui, sans-serif`;
        ctx.fillStyle = "rgba(244, 244, 240, 0.68)";
        ctx.shadowBlur = 0;
        ctx.fillText(subLine, mergeW / 2, Math.round(mergeH * 0.56), Math.round(mergeW * 0.82));
      }
      ctx.restore();
    };

    const compositeFrame = (
      video: HTMLVideoElement,
      timelineSec: number,
      subtitles: ReturnType<typeof planMicrodramaMergeTimeline>["subtitles"],
      dipBlackAlpha: number,
      isLastClip: boolean,
      clipElapsedSec: number,
    ) => {
      captureVideoToBuffer(video);
      if (hasCleanFrame) {
        ctx.drawImage(rawVideoCanvas, 0, 0);
      } else {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, mergeW, mergeH);
      }
      drawCinemaOverlays(timelineSec, subtitles, dipBlackAlpha, isLastClip, clipElapsedSec);
    };

    const safeSeekVideo = async (vid: HTMLVideoElement, targetSec: number, timeoutMs = 2500): Promise<void> => {
      const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : targetSec;
      const clamped = Math.max(0, Math.min(targetSec, Math.max(0, maxDur - 0.1)));
      if (Math.abs((vid.currentTime || 0) - clamped) < 0.05) return;
      await new Promise<void>((resolve) => {
        let doneFlag = false;
        const finish = () => {
          if (doneFlag) return;
          doneFlag = true;
          window.clearTimeout(timer);
          vid.removeEventListener("seeked", finish);
          resolve();
        };
        const timer = window.setTimeout(finish, timeoutMs);
        vid.addEventListener("seeked", finish, { once: true });
        try {
          vid.currentTime = clamped;
        } catch {
          finish();
        }
      });
    };

    const probeVideoDuration = async (blobUrl: string, fallbackSec: number): Promise<number> => {
      return new Promise<number>((resolve) => {
        const v = document.createElement("video");
        v.preload = "metadata";
        v.muted = true;
        v.playsInline = true;
        let settled = false;
        const finish = (dur: number) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          v.onloadedmetadata = null;
          v.onerror = null;
          v.removeAttribute("src");
          v.load();
          resolve(Number.isFinite(dur) && dur > 0 ? dur : fallbackSec);
        };
        const timer = window.setTimeout(() => finish(fallbackSec), 2500);
        v.onloadedmetadata = () => finish(v.duration);
        v.onerror = () => finish(fallbackSec);
        v.src = blobUrl;
        v.load();
      });
    };

    let usePreDecodedAudio = false;

    const loadClipIntoSlot = async (
      slot: VideoSlot,
      blobUrl: string,
      seekSec: number,
      clipNum: number,
    ): Promise<void> => {
      const vid = slot.vid;
      vid.onended = null;
      vid.onerror = null;
      vid.pause();
      vid.muted = usePreDecodedAudio;
      vid.src = blobUrl;
      await new Promise<void>((resolve, reject) => {
        let doneFlag = false;
        const finish = () => {
          if (doneFlag) return;
          doneFlag = true;
          window.clearTimeout(softTimer);
          window.clearTimeout(hardTimer);
          vid.removeEventListener("loadeddata", onReady);
          vid.removeEventListener("canplay", onReady);
          vid.removeEventListener("canplaythrough", onReady);
          vid.removeEventListener("error", onErr);
          resolve();
        };
        const onReady = () => {
          if (vid.readyState >= 3 && vid.videoWidth > 0) finish();
        };
        const onErr = () => {
          if (doneFlag) return;
          doneFlag = true;
          window.clearTimeout(softTimer);
          window.clearTimeout(hardTimer);
          vid.removeEventListener("loadeddata", onReady);
          vid.removeEventListener("canplay", onReady);
          vid.removeEventListener("canplaythrough", onReady);
          vid.removeEventListener("error", onErr);
          reject(new Error(`Gagal memuat Klip ${clipNum} ke pemutar video.`));
        };
        // Prefer readyState >= 3 (canplay) for instant frame advance, gracefully accept readyState >= 2 after 1.5s
        const softTimer = window.setTimeout(() => {
          if (vid.readyState >= 2 && vid.videoWidth > 0) finish();
        }, 1500);
        const hardTimer = window.setTimeout(() => {
          if (vid.readyState >= 2) finish();
          else onErr();
        }, 15_000);
        vid.addEventListener("loadeddata", onReady);
        vid.addEventListener("canplay", onReady);
        vid.addEventListener("canplaythrough", onReady);
        vid.addEventListener("error", onErr);
        vid.load();
      });
      await safeSeekVideo(vid, seekSec, 2500);
      if (seekSec <= 0.01 && (vid.currentTime || 0) > 0.05) {
        await safeSeekVideo(vid, 0, 1500);
      }
    };

    try {
      await audioCtx.resume().catch(() => {});
      // Let synchronous gesture prime register briefly, then pause slots (kept muted by default!)
      await new Promise<void>((r) => window.setTimeout(r, 35));
      for (const sl of slots) {
        sl.vid.pause();
        sl.vid.muted = true;
      }

      if (aborted) return;

      // 2. Sequentially probe each clip's exact duration (preload="metadata" only -> 0 hardware decoders held!)
      const probedDurations: number[] = [];
      for (let i = 0; i < sessionClips.length; i++) {
        if (aborted) return;
        const d = await probeVideoDuration(sessionClips[i].state.blobUrl!, sessionClips[i].plan.durationSec);
        probedDurations.push(d);
      }

      // 2b. Pre-decode every clip's native MP4 audio track into sample-accurate AudioBuffers!
      //     This lets <video> stay permanently muted=true so iOS WebKit NEVER hits user-gesture expiry
      //     or MediaElementAudioSourceNode src-swap freezes on Clip 2..N!
      const decodedClipAudio: Array<AudioBuffer | null> = [];
      for (let i = 0; i < sessionClips.length; i++) {
        if (aborted) return;
        if (isExport) {
          setGlobalNotice(`Memproses audio & durasi klip ${i + 1}/${sessionClips.length}...`);
        }
        try {
          const clipBlob = sessionClips[i].state.blob;
          const rawBuf = clipBlob
            ? await clipBlob.arrayBuffer()
            : await fetch(sessionClips[i].state.blobUrl!).then((r) => r.arrayBuffer());
          const decoded = rawBuf.byteLength > 0 ? await audioCtx.decodeAudioData(rawBuf.slice(0)) : null;
          decodedClipAudio.push(decoded);
        } catch {
          decodedClipAudio.push(null);
        }
      }
      usePreDecodedAudio = decodedClipAudio.some((b) => Boolean(b));
      if (!usePreDecodedAudio) {
        for (const sl of slots) {
          ensureSlotElementAudio(sl);
          sl.vid.muted = false;
        }
      }

      const effectiveMergeEditStyle: EditStyle = mergeClipPacing === "full" ? "classic" : editStyle;

      // Plan the exact cinema timeline (full untrimmed clips OR smart-trim/TTS-synced, dip-to-black, L-cut, subtitles)
      const mergeInputs = sessionClips.map(({ plan }, idx) => {
        const segBase = segments.find((s) => s.id === plan.segmentId) ?? {
          id: plan.id,
          index: idx + 1,
          title: plan.label,
          locationHint: "",
          scriptContent: "",
          targetPanels: 1,
        };
        const nextPlan = idx < sessionClips.length - 1 ? sessionClips[idx + 1].plan : undefined;
        const isLocationChangeAfter = Boolean(nextPlan && nextPlan.sameLocationAsPrev === false);
        const effectiveTransition: ShotTransition =
          !enableDipBlack && (segBase.transitionOut === "dip-black" || isLocationChangeAfter)
            ? "cut"
            : !enableLCut && segBase.transitionOut === "l-cut"
              ? "cut"
              : segBase.transitionOut ?? (isLocationChangeAfter && enableDipBlack ? "dip-black" : enableLCut && (plan.voWords ?? 0) > 0 ? "l-cut" : "cut");
        const srcDur = probedDurations[idx] || plan.durationSec;

        return {
          id: plan.id,
          segment: {
            ...segBase,
            shotType: segBase.shotType ?? plan.shotType,
            durationSec: mergeClipPacing === "full" ? srcDur : segBase.durationSec ?? plan.targetTrimSec,
            transitionOut: effectiveTransition,
            lCutTailSec: enableLCut ? segBase.lCutTailSec ?? plan.lCutTailSec : 0,
          },
          sourceDurationSec: srcDur,
          isLocationChangeAfter: enableDipBlack && isLocationChangeAfter,
        };
      });

      const hasMasterVoAudio = Boolean(masterVoBufferRef.current);
      const hasAnySegVoAudio = Object.keys(segVoBuffersRef.current).length > 0;
      const effectiveExternalTts = useExternalTts || hasMasterVoAudio || hasAnySegVoAudio;

      const timeline = planMicrodramaMergeTimeline(mergeInputs, {
        editStyle: effectiveMergeEditStyle,
        dipDurationSec: 0.25,
        subtitleStyle,
        endCardStyle,
        smashCutDurationSec: 3.0,
        useExternalTts: effectiveExternalTts,
      });

      // Decode external TTS per-segment buffers (or single Master VO track) before starting recorder!
      let decodedMasterVo: AudioBuffer | null = null;
      const decodedSegVoMap = new Map<string, AudioBuffer>();
      if (masterVoBufferRef.current) {
        try {
          decodedMasterVo = await audioCtx.decodeAudioData(masterVoBufferRef.current.slice(0));
        } catch {
          decodedMasterVo = null;
        }
      } else if (hasAnySegVoAudio) {
        for (let i = 0; i < sessionClips.length; i++) {
          const segId = sessionClips[i].plan.segmentId;
          const rawBuf = segId ? segVoBuffersRef.current[segId] : undefined;
          if (segId && rawBuf) {
            try {
              const dec = await audioCtx.decodeAudioData(rawBuf.slice(0));
              decodedSegVoMap.set(segId, dec);
            } catch {
              // ignore unplayable audio buffer
            }
          }
        }
      }

      // Preload Clip 0 into Slot 0 (and Clip 1 into Slot 1 if present) before starting recorder!
      await loadClipIntoSlot(slots[0], sessionClips[0].state.blobUrl!, timeline.clips[0]?.trimStartSec ?? 0, 1);
      if (aborted) return;

      const slotTailDone: Promise<void>[] = slots.map(() => Promise.resolve());
      const slotPreloadPromise: Array<Promise<void> | null> = slots.map(() => null);
      if (slots.length >= 2 && timeline.clips.length >= 2) {
        slotPreloadPromise[1] = loadClipIntoSlot(
          slots[1],
          sessionClips[1].state.blobUrl!,
          timeline.clips[1].trimStartSec,
          2,
        );
      }

      // Paint real first frame before starting recorder (zero initial black frame!)
      compositeFrame(slots[0].vid, 0, timeline.subtitles, 0, timeline.clips.length === 1, 0);

      // 3. Optional continuous background music bed + Master VO track scheduled cleanly on mergeAudioStart
      const mergeAudioStart = audioCtx.currentTime + 0.05;
      if (decodedMasterVo) {
        const masterVoSrc = audioCtx.createBufferSource();
        masterVoSrc.buffer = decodedMasterVo;
        masterVoSrc.connect(narrationGain);
        masterVoSrc.start(mergeAudioStart);
        bgmStopCallbacks.push(() => {
          try {
            masterVoSrc.stop();
            masterVoSrc.disconnect();
          } catch {
            // ignore
          }
        });
      }

      if (bgmMode !== "none" && bgmVolume > 0.01) {
        const bgmGain = audioCtx.createGain();
        const baseVol = Math.max(0.01, Math.min(0.85, bgmVolume));
        bgmGain.gain.setValueAtTime(0.001, mergeAudioStart);
        timeline.duckPoints.forEach((pt, idx) => {
          const t = mergeAudioStart + pt.timeSec;
          const target = Math.max(0.001, baseVol * pt.gainMultiplier);
          if (idx === 0) {
            bgmGain.gain.linearRampToValueAtTime(target, t + 0.25);
          } else {
            bgmGain.gain.linearRampToValueAtTime(target, t + 0.18);
          }
        });
        bgmGain.connect(masterComp);

        if (bgmMode === "upload" && bgmArrayBufferRef.current) {
          try {
            const decoded = await audioCtx.decodeAudioData(bgmArrayBufferRef.current.slice(0));
            const bgmSrc = audioCtx.createBufferSource();
            bgmSrc.buffer = decoded;
            bgmSrc.loop = true;
            bgmSrc.connect(bgmGain);
            bgmSrc.start(mergeAudioStart);
            bgmStopCallbacks.push(() => {
              try {
                bgmSrc.stop();
                bgmSrc.disconnect();
                bgmGain.disconnect();
              } catch {
                // ignore
              }
            });
          } catch {
            // Fall back silently if user audio couldn't decode
          }
        } else if (bgmMode === "ambient-pad") {
          const filter = audioCtx.createBiquadFilter();
          filter.type = "lowpass";
          filter.frequency.setValueAtTime(420, mergeAudioStart);
          filter.connect(bgmGain);
          const freqs =
            sb.genre === "horror" || sb.genre === "pov-series"
              ? [110, 155.56]
              : [130.81, 196.0, 246.94];
          const oscs = freqs.map((hz) => {
            const osc = audioCtx.createOscillator();
            osc.type = "sine";
            osc.frequency.setValueAtTime(hz, mergeAudioStart);
            const subGain = audioCtx.createGain();
            subGain.gain.setValueAtTime(0.22 / freqs.length, mergeAudioStart);
            osc.connect(subGain);
            subGain.connect(filter);
            osc.start(mergeAudioStart);
            return osc;
          });
          bgmStopCallbacks.push(() => {
            oscs.forEach((o) => {
              try {
                o.stop();
                o.disconnect();
              } catch {
                // ignore
              }
            });
            try {
              filter.disconnect();
              bgmGain.disconnect();
            } catch {
              // ignore
            }
          });
        }
      }

      let isMp4 = false;
      let donePromise: Promise<Blob> | null = null;
      let recorderErr: Error | null = null;
      let stoppingRecorder = false;
      if (isExport && audioDest) {
        const captureFps = use720pExport ? 25 : 30;
        const videoStream = canvas.captureStream(captureFps);
        const combinedStream = new MediaStream([
          ...videoStream.getVideoTracks(),
          ...audioDest.stream.getAudioTracks(),
        ]);
        const preferredMimes = [
          "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
          "video/mp4",
          "video/webm;codecs=vp9,opus",
          "video/webm",
        ];
        const mime = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
        isMp4 = mime.startsWith("video/mp4");
        recorder = new MediaRecorder(combinedStream, {
          mimeType: mime,
          videoBitsPerSecond: use720pExport ? 2_600_000 : 6_000_000,
        });
        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onerror = () => {
          recorderErr = new Error("Encoder video browser mengalami gangguan saat merekam. Coba pilih kualitas 720p Stabil.");
        };
        donePromise = new Promise<Blob>((resolve) => {
          recorder!.onstop = () => {
            if (!stoppingRecorder && !aborted && !recorderErr) {
              recorderErr = new Error(
                "Rekaman browser berhenti lebih awal sebelum seluruh klip selesai. Jaga layar & tab tetap aktif lalu coba ulang di mode 720p Stabil.",
              );
            }
            resolve(new Blob(chunks, { type: isMp4 ? "video/mp4" : "video/webm" }));
          };
        });
        // Use 1000ms fragments for MP4 (less WebKit AVAssetWriter muxer churn) and 500ms for WebM
        recorder.start(isMp4 ? 1000 : 500);
      }

      // 4. Play clips sequentially through the reusable slot pool with decoupled AudioBuffer sync, TTS mixing & zero-skip clock
      const fadeSec = 0.045;
      let lastGlobalTime = 0;
      let lastClipElapsed = 0;
      for (let i = 0; i < timeline.clips.length; i++) {
        if (aborted || recorderErr) break;
        if (isExport && recorder && recorder.state === "inactive") {
          recorderErr = new Error(
            `Rekaman browser berhenti di Shot ${i}/${timeline.clips.length}. Jaga tab tetap di depan lalu ulangi penggabungan.`,
          );
          break;
        }
        const slotIdx = i % slots.length;
        const nextSlotIdx = (i + 1) % slots.length;
        const activeSlot = slots[slotIdx];
        const nextSlot = slots[nextSlotIdx];
        const tClip = timeline.clips[i];
        const prevClip = i > 0 ? timeline.clips[i - 1] : undefined;
        const isLast = i === timeline.clips.length - 1;
        const clipSegId = sessionClips[i].plan.segmentId;
        const clipTtsBuffer = !decodedMasterVo && clipSegId ? decodedSegVoMap.get(clipSegId) ?? null : null;
        const clipNativeBuffer = usePreDecodedAudio ? decodedClipAudio[i] ?? null : null;
        const canRunLCut = usePreDecodedAudio ? Boolean(clipNativeBuffer) : slots.length >= 2;

        if (isExport) {
          setGlobalNotice(
            `Menggabungkan shot ${i + 1}/${timeline.clips.length} (${tClip.playDurationSec.toFixed(1)}s${clipTtsBuffer ? " · TTS" : ""}${tClip.lCutAudioOverhangSec > 0 && canRunLCut ? " · L-Cut" : ""}${tClip.dipBlackOutSec > 0 ? " · Dip Hitam" : ""})...`,
          );
        } else {
          setPreviewStatus(
            `Preview Shot ${i + 1}/${timeline.clips.length} (${tClip.playDurationSec.toFixed(1)}s${clipTtsBuffer ? " · TTS" : ""}${tClip.lCutAudioOverhangSec > 0 && canRunLCut ? " · L-Cut" : ""})`,
          );
        }

        // Wait for this slot's background preload if started during the previous clip
        if (slotPreloadPromise[slotIdx]) {
          await slotPreloadPromise[slotIdx];
          slotPreloadPromise[slotIdx] = null;
        } else if (i > 0) {
          await slotTailDone[slotIdx];
          await loadClipIntoSlot(activeSlot, sessionClips[i].state.blobUrl!, tClip.trimStartSec, i + 1);
        }
        if (aborted || recorderErr) break;

        // Kick off background preload of Clip i+1 into the OTHER slot ONLY in 2-slot mode (never on single-slot WebKit safe export!)
        if (slots.length >= 2 && i + 1 < timeline.clips.length && !slotPreloadPromise[nextSlotIdx]) {
          const nextIdx = i + 1;
          const nextBlobUrl = sessionClips[nextIdx].state.blobUrl!;
          const nextSeek = timeline.clips[nextIdx].trimStartSec;
          slotPreloadPromise[nextSlotIdx] = slotTailDone[nextSlotIdx].then(() => {
            if (aborted) return;
            return loadClipIntoSlot(nextSlot, nextBlobUrl, nextSeek, nextIdx + 1);
          });
        }

        const video = activeSlot.vid;
        const gain = activeSlot.gain;
        video.muted = usePreDecodedAudio;

        // Paint fresh clean frame of THIS clip into rawVideoCanvas before starting playback (never stale previous clip!)
        hasCleanFrame = false;
        captureVideoToBuffer(video);

        // Compute Veo video clip foley gain (auto-ducked to ~45% under external TTS / Master VO, 90% in silence, 100% Veo-native!)
        const hasExternalVoiceOnClip = Boolean(clipTtsBuffer) || (Boolean(decodedMasterVo) && tClip.hasDialogue);
        const foleyBaseGain = hasExternalVoiceOnClip ? 0.45 : decodedMasterVo || decodedSegVoMap.size > 0 ? 0.9 : 1.0;

        const now = audioCtx.currentTime;
        if (!usePreDecodedAudio) {
          gain.gain.cancelScheduledValues(now);
          if (i > 0) {
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.linearRampToValueAtTime(foleyBaseGain, now + fadeSec);
          } else {
            gain.gain.setValueAtTime(foleyBaseGain, now);
          }
        }

        // Optional pre-Smash-Cut sub-bass tension riser in the last 2.2s of the final shot!
        if (isLast && endCardStyle === "smash-cut" && (timeline.smashCutDurationSec ?? 0) > 0) {
          const riserDur = Math.min(2.2, Math.max(0.8, tClip.playDurationSec * 0.7));
          const riserStart = now + Math.max(0, tClip.playDurationSec - riserDur);
          const riserEnd = now + tClip.playDurationSec;
          const riserOsc = audioCtx.createOscillator();
          const riserGain = audioCtx.createGain();
          riserOsc.type = "sine";
          riserOsc.frequency.setValueAtTime(52, riserStart);
          riserOsc.frequency.exponentialRampToValueAtTime(98, riserEnd);
          riserGain.gain.setValueAtTime(0.001, riserStart);
          riserGain.gain.linearRampToValueAtTime(0.22, riserEnd - 0.04);
          riserGain.gain.linearRampToValueAtTime(0.001, riserEnd + 0.02);
          riserOsc.connect(riserGain);
          riserGain.connect(masterComp);
          riserOsc.start(riserStart);
          riserOsc.stop(riserEnd + 0.05);
          bgmStopCallbacks.push(() => {
            try {
              riserOsc.stop();
              riserOsc.disconnect();
              riserGain.disconnect();
            } catch {
              // ignore
            }
          });
        }

        let activeClipTtsSrc: AudioBufferSourceNode | null = null;
        let activeClipNativeSrc: AudioBufferSourceNode | null = null;
        let activeClipNativeGain: GainNode | null = null;

        await new Promise<void>((resolve, reject) => {
          let raf = 0;
          let backupInterval = 0;
          let finished = false;
          let audioStarted = false;
          let startedPerf = performance.now();
          let lastUiTick = 0;
          let lastPaintPerf = 0;
          let lastMediaElapsed = 0;
          let lastAdvancePerf = performance.now();
          let stallKickCount = 0;
          const dipInHalf = prevClip && prevClip.dipBlackOutSec > 0 ? prevClip.dipBlackOutSec / 2 : 0;
          const dipOutHalf = tClip.dipBlackOutSec > 0 ? tClip.dipBlackOutSec / 2 : 0;

          const startClipAudio = (mediaOffsetSec: number) => {
            if (audioStarted || finished || aborted) return;
            audioStarted = true;
            const tStart = audioCtx.currentTime;

            if (usePreDecodedAudio && clipNativeBuffer) {
              try {
                const nSrc = audioCtx.createBufferSource();
                const nGain = audioCtx.createGain();
                nSrc.buffer = clipNativeBuffer;
                const safeOffset = Math.max(0, Math.min(Math.max(0, clipNativeBuffer.duration - 0.05), mediaOffsetSec));
                const maxRemain = Math.max(0.05, clipNativeBuffer.duration - safeOffset);
                const overhang = !isLast && tClip.lCutAudioOverhangSec > 0.05 ? tClip.lCutAudioOverhangSec : 0;
                const playSpan = Math.min(maxRemain, tClip.playDurationSec + overhang + 0.25);
                if (i > 0) {
                  nGain.gain.setValueAtTime(0.001, tStart);
                  nGain.gain.linearRampToValueAtTime(foleyBaseGain, tStart + fadeSec);
                } else {
                  nGain.gain.setValueAtTime(foleyBaseGain, tStart);
                }
                nSrc.connect(nGain);
                nGain.connect(masterComp);
                nSrc.start(tStart, safeOffset, playSpan);
                activeClipNativeSrc = nSrc;
                activeClipNativeGain = nGain;
                bgmStopCallbacks.push(() => {
                  try {
                    nSrc.stop();
                    nSrc.disconnect();
                    nGain.disconnect();
                  } catch {
                    // ignore
                  }
                });
              } catch {
                // non-fatal
              }
            }

            if (clipTtsBuffer) {
              const ttsSrc = audioCtx.createBufferSource();
              ttsSrc.buffer = clipTtsBuffer;
              ttsSrc.connect(narrationGain);
              ttsSrc.start(tStart);
              activeClipTtsSrc = ttsSrc;
              const targetGain = activeClipNativeGain ?? gain;
              const liftAt = tStart + Math.min(clipTtsBuffer.duration, tClip.playDurationSec);
              if (clipTtsBuffer.duration + 0.15 < tClip.playDurationSec) {
                targetGain.gain.setValueAtTime(0.45, liftAt);
                targetGain.gain.linearRampToValueAtTime(0.9, liftAt + 0.22);
              }
            }
          };

          const stopClipTts = () => {
            if (!activeClipTtsSrc) return;
            try {
              activeClipTtsSrc.stop();
              activeClipTtsSrc.disconnect();
            } catch {
              // ignore
            }
            activeClipTtsSrc = null;
          };

          const finishVisualClip = (keepAudioForLCut: boolean) => {
            if (finished) return;
            finished = true;
            cancelAnimationFrame(raf);
            if (backupInterval) window.clearInterval(backupInterval);
            video.onended = null;
            video.onerror = null;
            stopClipTts();

            if (usePreDecodedAudio) {
              try {
                video.pause();
              } catch {
                // ignore
              }
              slotTailDone[slotIdx] = Promise.resolve();
              if (activeClipNativeSrc && activeClipNativeGain) {
                const srcToStop = activeClipNativeSrc;
                const gainToFade = activeClipNativeGain;
                const tNow = audioCtx.currentTime;
                gainToFade.gain.cancelScheduledValues(tNow);
                if (!aborted && keepAudioForLCut && tClip.lCutAudioOverhangSec > 0.05 && !isLast) {
                  const overhang = tClip.lCutAudioOverhangSec;
                  gainToFade.gain.setValueAtTime(Math.max(0.01, gainToFade.gain.value), tNow);
                  gainToFade.gain.setValueAtTime(
                    Math.max(0.01, gainToFade.gain.value),
                    tNow + Math.max(0.05, overhang - 0.14),
                  );
                  gainToFade.gain.linearRampToValueAtTime(0.001, tNow + overhang);
                  const timer = window.setTimeout(() => {
                    try {
                      srcToStop.stop();
                      srcToStop.disconnect();
                      gainToFade.disconnect();
                    } catch {
                      // ignore
                    }
                  }, Math.round((overhang + 0.08) * 1000));
                  activeLCutTimers.push(timer);
                } else {
                  gainToFade.gain.setValueAtTime(Math.max(0.001, gainToFade.gain.value), tNow);
                  gainToFade.gain.linearRampToValueAtTime(0.001, tNow + 0.035);
                  const timer = window.setTimeout(() => {
                    try {
                      srcToStop.stop();
                      srcToStop.disconnect();
                      gainToFade.disconnect();
                    } catch {
                      // ignore
                    }
                  }, 55);
                  activeLCutTimers.push(timer);
                }
              }
            } else if (!aborted && keepAudioForLCut && slots.length >= 2 && tClip.lCutAudioOverhangSec > 0.05 && !isLast) {
              // REAL L-CUT fallback for MediaElementAudioSourceNode
              const overhang = tClip.lCutAudioOverhangSec;
              const tNow = audioCtx.currentTime;
              gain.gain.cancelScheduledValues(tNow);
              gain.gain.setValueAtTime(Math.max(0.01, gain.gain.value), tNow);
              gain.gain.setValueAtTime(Math.max(0.01, gain.gain.value), tNow + Math.max(0.05, overhang - 0.14));
              gain.gain.linearRampToValueAtTime(0.001, tNow + overhang);
              slotTailDone[slotIdx] = new Promise<void>((doneTail) => {
                const timer = window.setTimeout(() => {
                  try {
                    video.pause();
                  } catch {
                    // ignore
                  }
                  doneTail();
                }, Math.round((overhang + 0.06) * 1000));
                activeLCutTimers.push(timer);
              });
            } else {
              const tNow = audioCtx.currentTime;
              gain.gain.cancelScheduledValues(tNow);
              gain.gain.setValueAtTime(Math.max(0.001, gain.gain.value), tNow);
              gain.gain.linearRampToValueAtTime(0.001, tNow + 0.035);
              try {
                video.pause();
              } catch {
                // ignore
              }
              slotTailDone[slotIdx] = Promise.resolve();
            }
            activeAbortClip = null;
            resolve();
          };

          activeAbortClip = () => finishVisualClip(false);
          let hasAdvancedOnce = false;

          const stepFrame = () => {
            if (finished || aborted || recorderErr) {
              finishVisualClip(false);
              return;
            }
            const perfNow = performance.now();
            if (perfNow - lastPaintPerf < 24) return;
            lastPaintPerf = perfNow;

            const mediaElapsed = Number.isFinite(video.currentTime)
              ? Math.max(0, video.currentTime - tClip.trimStartSec)
              : 0;

            if (mediaElapsed > lastMediaElapsed + 0.01) {
              if (!hasAdvancedOnce) {
                hasAdvancedOnce = true;
                startedPerf = perfNow - mediaElapsed * 1000;
                startClipAudio(video.currentTime);
              }
              lastMediaElapsed = mediaElapsed;
              lastAdvancePerf = perfNow;
            } else {
              const stalledMsNow = perfNow - lastAdvancePerf;
              // If audio hasn't started after 220ms and decoder is warm, start audio right away
              if (!audioStarted && stalledMsNow > 220 && video.readyState >= 2) {
                startClipAudio(tClip.trimStartSec);
              }
              if (stalledMsNow > 900 && stallKickCount < 4 && !video.ended) {
                stallKickCount += 1;
                lastAdvancePerf = perfNow - 400;
                try {
                  if (stallKickCount === 2 && Number.isFinite(video.currentTime)) {
                    video.currentTime = Math.min(
                      Math.max(0, (video.duration || tClip.playDurationSec) - 0.1),
                      video.currentTime + 0.03,
                    );
                  }
                } catch {
                  // ignore
                }
                void video.play().catch(() => {});
              }
            }

            const perfElapsed = (perfNow - startedPerf) / 1000;
            const stalledMs = perfNow - lastAdvancePerf;

            // ZERO-SKIP CLOCK: always lock to actual decoded video.currentTime (mediaElapsed)!
            // Never let startup buffering or brief stutters jump ahead by wall-clock and skip a clip!
            const hardStalled = stalledMs > 6000;
            const elapsed = hardStalled ? Math.max(mediaElapsed, perfElapsed) : mediaElapsed;
            const globalTime = tClip.timelineStartSec + Math.min(elapsed, tClip.playDurationSec);
            lastGlobalTime = globalTime;
            lastClipElapsed = elapsed;

            if (!isExport && perfNow - lastUiTick > 180) {
              lastUiTick = perfNow;
              setPreviewStatus(
                `Shot ${i + 1}/${timeline.clips.length} · ${globalTime.toFixed(1)}s / ${timeline.totalDurationSec.toFixed(1)}s`,
              );
            }

            let dipAlpha = 0;
            if (dipInHalf > 0 && elapsed < dipInHalf) {
              dipAlpha = Math.max(dipAlpha, 1 - elapsed / dipInHalf);
            }
            if (dipOutHalf > 0 && elapsed > tClip.playDurationSec - dipOutHalf) {
              dipAlpha = Math.max(dipAlpha, (elapsed - (tClip.playDurationSec - dipOutHalf)) / dipOutHalf);
            }

            compositeFrame(video, globalTime, timeline.subtitles, dipAlpha, isLast, elapsed);

            const reachedTarget = hasAdvancedOnce && elapsed >= tClip.playDurationSec - 0.02;
            const reachedRealEnd =
              hasAdvancedOnce &&
              video.ended &&
              (mediaElapsed >= Math.min(0.4, tClip.playDurationSec * 0.4) ||
                (Number.isFinite(video.duration) && video.currentTime >= video.duration - 0.15));
            const exceededHardTimeout = hardStalled && perfElapsed >= tClip.playDurationSec + 6.0;

            if (reachedTarget || reachedRealEnd || exceededHardTimeout) {
              finishVisualClip(!video.ended && canRunLCut && tClip.lCutAudioOverhangSec > 0.05);
            }
          };

          const drawLoop = () => {
            if (finished) return;
            stepFrame();
            if (!finished) {
              raf = requestAnimationFrame(drawLoop);
            }
          };

          video.onended = () => {
            // Guard against stale frame-0 ended events on reused video slots!
            const curElapsed = Number.isFinite(video.currentTime)
              ? Math.max(0, video.currentTime - tClip.trimStartSec)
              : 0;
            if (!hasAdvancedOnce && curElapsed < 0.25 && tClip.playDurationSec > 1.0) {
              return;
            }
            compositeFrame(video, tClip.timelineStartSec + tClip.playDurationSec, timeline.subtitles, 0, isLast, tClip.playDurationSec);
            finishVisualClip(false);
          };
          video.onerror = () => {
            finishVisualClip(false);
            reject(new Error(`Gagal membaca Klip ${i + 1} saat ${isExport ? "penggabungan" : "preview"}.`));
          };

          void video
            .play()
            .then(() => {
              if (finished || aborted) return;
              startedPerf = performance.now();
              lastAdvancePerf = startedPerf;
              compositeFrame(video, tClip.timelineStartSec, timeline.subtitles, dipInHalf > 0 ? 1 : 0, isLast, 0);
              if (video.readyState >= 3) {
                startClipAudio(video.currentTime || tClip.trimStartSec);
              }
              raf = requestAnimationFrame(drawLoop);
              // Backup 25fps interval pump during export so brief mobile rAF throttling never skips frames/clips!
              if (isExport) {
                backupInterval = window.setInterval(stepFrame, 40);
              }
            })
            .catch((err) => {
              finishVisualClip(false);
              reject(err);
            });
        });
      }

      // 5. Optional POV: Series SMASH-CUT BLACK EPISODE TITLE CARD (3.0s) with synthesized resonant bell + deep sub-hit!
      if (!aborted && !recorderErr && endCardStyle === "smash-cut" && (timeline.smashCutDurationSec ?? 0) > 0) {
        const cardDur = timeline.smashCutDurationSec ?? 3.0;
        // Silence video slots instantaneously on the smash cut
        const cutNow = audioCtx.currentTime;
        for (const sl of slots) {
          try {
            sl.gain.gain.cancelScheduledValues(cutNow);
            sl.gain.gain.setValueAtTime(0.001, cutNow);
            sl.vid.pause();
          } catch {
            // ignore
          }
        }
        // Synthesize iconic low sub-hit + warm resonant bell decaying cleanly over 2.5s
        try {
          const subOsc = audioCtx.createOscillator();
          const subG = audioCtx.createGain();
          subOsc.type = "sine";
          subOsc.frequency.setValueAtTime(72, cutNow);
          subOsc.frequency.exponentialRampToValueAtTime(34, cutNow + 1.25);
          subG.gain.setValueAtTime(0.42, cutNow);
          subG.gain.exponentialRampToValueAtTime(0.001, cutNow + 1.45);
          subOsc.connect(subG);
          subG.connect(masterComp);
          subOsc.start(cutNow);
          subOsc.stop(cutNow + 1.5);

          const bellFreqs = [440, 880, 1318.5];
          const bellNodes = bellFreqs.map((hz, bi) => {
            const osc = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(hz, cutNow);
            const peak = bi === 0 ? 0.16 : bi === 1 ? 0.08 : 0.035;
            g.gain.setValueAtTime(0.001, cutNow);
            g.gain.linearRampToValueAtTime(peak, cutNow + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0008, cutNow + Math.min(cardDur - 0.15, 2.5));
            osc.connect(g);
            g.connect(masterComp);
            osc.start(cutNow);
            osc.stop(cutNow + cardDur);
            return { osc, g };
          });
          bgmStopCallbacks.push(() => {
            try {
              subOsc.stop();
              subOsc.disconnect();
              subG.disconnect();
            } catch {
              // ignore
            }
            bellNodes.forEach(({ osc, g }) => {
              try {
                osc.stop();
                osc.disconnect();
                g.disconnect();
              } catch {
                // ignore
              }
            });
          });
        } catch {
          // Non-fatal if WebAudio synth fails
        }

        if (isExport) {
          setGlobalNotice(`Merender Smash-Cut Episode Title Card (${cardDur.toFixed(1)}s)...`);
        } else {
          setPreviewStatus(`Smash-Cut Episode Card (${cardDur.toFixed(1)}s)`);
        }

        await new Promise<void>((resolve) => {
          let cardRaf = 0;
          let cardDone = false;
          const cardStartPerf = performance.now();
          const stopCard = () => {
            if (cardDone) return;
            cardDone = true;
            cancelAnimationFrame(cardRaf);
            activeAbortClip = null;
            resolve();
          };
          activeAbortClip = stopCard;
          const tickCard = () => {
            if (cardDone || aborted || recorderErr) {
              stopCard();
              return;
            }
            const el = (performance.now() - cardStartPerf) / 1000;
            drawSmashCutTitleCard(Math.min(el, cardDur), cardDur);
            if (el >= cardDur) {
              stopCard();
              return;
            }
            cardRaf = requestAnimationFrame(tickCard);
          };
          drawSmashCutTitleCard(0, cardDur);
          cardRaf = requestAnimationFrame(tickCard);
        });
      }

      if (recorderErr) throw recorderErr;

      if (isExport && recorder && donePromise && !aborted) {
        // Hold & flush final ~180ms so the closing frames + audio samples encode completely
        if (endCardStyle === "smash-cut" && (timeline.smashCutDurationSec ?? 0) > 0) {
          drawSmashCutTitleCard(timeline.smashCutDurationSec ?? 3.0, timeline.smashCutDurationSec ?? 3.0);
        } else {
          const lastSlot = slots[(timeline.clips.length - 1) % slots.length];
          compositeFrame(lastSlot.vid, lastGlobalTime, timeline.subtitles, 0, true, lastClipElapsed);
        }
        await new Promise<void>((r) => window.setTimeout(r, 180));
        stoppingRecorder = true;
        if (recorder.state !== "inactive") {
          try {
            recorder.requestData();
          } catch {
            // ignore
          }
          recorder.stop();
        }
        const mergedBlob = await donePromise;
        if (recorderErr) throw recorderErr;
        if (!mergedBlob || mergedBlob.size < 1024) {
          throw new Error("Berkas video hasil penggabungan kosong. Coba ulangi dengan kualitas 720p Stabil.");
        }

        // Verify actual recorded duration so mobile WebKit truncations never go unnoticed!
        let verifiedDurSec = 0;
        try {
          const verifyUrl = URL.createObjectURL(mergedBlob);
          verifiedDurSec = await probeVideoDuration(verifyUrl, 0);
          URL.revokeObjectURL(verifyUrl);
        } catch {
          verifiedDurSec = 0;
        }

        const slug =
          (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen") +
          `-cinema.${isMp4 ? "mp4" : "webm"}`;
        downloadBlob(mergedBlob, slug);
        const missingCount = Math.max(0, plans.length - sessionClips.length);
        const isTruncated =
          verifiedDurSec > 0 && timeline.totalDurationSec >= 6 && verifiedDurSec < timeline.totalDurationSec * 0.82;
        if (isTruncated) {
          setGlobalError(
            `Peringatan: Browser memotong rekaman di ${verifiedDurSec.toFixed(1)} dtk dari target ${timeline.totalDurationSec.toFixed(1)} dtk (${timeline.clips.length} klip). Jaga layar & tab tetap aktif di depan, pilih 720p Stabil, lalu tekan Gabung ulang.`,
          );
          setGlobalNotice("");
        } else {
          const durShown = verifiedDurSec > 0 ? verifiedDurSec : timeline.totalDurationSec;
          const silentTtsHint =
            useExternalTts && decodedSegVoMap.size === 0 && !decodedMasterVo && narratedSegments.length > 0
              ? ' (Catatan: Suara Narator TTS belum dibuat — klik "Buat Suara TTS" di atas lalu Gabung ulang agar narasi masuk.)'
              : "";
          setGlobalNotice(
            `Video Pro Cinema ${exportLabel} (${timeline.clips.length}/${plans.length} klip · ${durShown.toFixed(1)} dtk · ${isMp4 ? "MP4" : "WebM"}${decodedMasterVo ? " · Master VO" : decodedSegVoMap.size > 0 ? ` · ${decodedSegVoMap.size} TTS` : ""}${endCardStyle === "smash-cut" ? " · Smash-Cut Card" : ""}) berhasil diunduh!${missingCount > 0 ? ` (Catatan: ${missingCount} klip belum dirender sehingga tidak ikut tergabung.)` : ""}${silentTtsHint}`,
          );
        }
      }
    } catch (err) {
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      setGlobalError(`${isExport ? "Penggabungan klip" : "Preview cinema"} gagal: ${(err as Error).message}`);
    } finally {
      activeLCutTimers.forEach((t) => window.clearTimeout(t));
      bgmStopCallbacks.forEach((fn) => fn());
      try {
        narrationGain.disconnect();
      } catch {
        // ignore
      }
      for (const sl of slots) {
        try {
          sl.vid.pause();
          sl.vid.removeAttribute("src");
          sl.vid.load();
          sl.source?.disconnect();
          sl.gain.disconnect();
        } catch {
          // ignore
        }
      }
      stageHost.remove();
      void audioCtx.close().catch(() => {});
      if (isExport) {
        setMergingClips(false);
      } else {
        setPreviewPlaying(false);
        setPreviewStatus("");
        previewStopRef.current = null;
      }
    }
  };

  const handleToggleCinemaPreview = () => {
    if (previewPlaying) {
      previewStopRef.current?.();
      return;
    }
    void runCinemaSession("preview");
  };

  const handleMergeReadyClips = () => runCinemaSession("export");

  const handleDownloadSrt = () => {
    const srt = buildFlowSegmentsSrt(segments, safeDuration);
    if (!srt.trim()) {
      setGlobalError("Belum ada teks VO/dialog di segmen untuk diekspor menjadi subtitle .srt.");
      return;
    }
    const slug =
      (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen") + "-subtitle.srt";
    downloadBlob(new Blob([srt], { type: "text/plain;charset=utf-8" }), slug);
    setGlobalNotice("Subtitle .srt berhasil diunduh dan siap diimpor ke CapCut/Premiere.");
  };

  const continuityBible = useMemo(() => buildContinuityBible(sb), [sb]);
  const continuityCast = useMemo(() => buildContinuityCast(sb.assets), [sb.assets]);

  const directedCount = plans.filter((p) => p.hasFlowShot).length;
  const relayLabel =
    relayMode === "all-clips"
      ? "Estafet Semua"
      : relayMode === "same-location"
        ? "Estafet Lokasi"
        : "Ingredients";

  return (
    <div className="stepContainer">
      {/* Compact Header + Live Bridge Status */}
      <div className="compactHeaderRow">
        <div className="metaInline">
          <h2 className="compactStepTitle">Video Flow</h2>
          <span
            className="statusBadge mono"
            data-tone={
              flowBridgePing?.ok && flowBridgePing.flowTabConnected
                ? "ok"
                : flowBridgePing
                  ? "warn"
                  : undefined
            }
          >
            {checkingFlowBridge
              ? "Cek..."
              : flowBridgePing?.ok && flowBridgePing.flowTabConnected
                ? "Flow Siap"
                : flowBridgePing?.ok
                  ? "Buka Tab Flow"
                  : "Ext Off"}
          </span>
        </div>

        <button
          type="button"
          className="btn btnSm"
          disabled={checkingFlowBridge || flowBridgeQueueRunning}
          onClick={() => void handleCheckFlowBridge({ silent: false })}
          title="Periksa koneksi ekstensi & tab Google Flow"
        >
          <RefreshIcon size={13} />
          <span>Cek Flow</span>
        </button>
      </div>

      {globalError ? (
        <div className="alertBox alertBoxRow" data-tone="error" role="alert">
          <span>{globalError}</span>
          <button type="button" className="alertDismissBtn" onClick={() => setGlobalError("")} aria-label="Tutup">
            ×
          </button>
        </div>
      ) : null}
      {globalNotice ? (
        <div className="alertBox alertBoxRow" data-tone="ok" role="status">
          <span>{globalNotice}</span>
          <button type="button" className="alertDismissBtn" onClick={() => setGlobalNotice("")} aria-label="Tutup">
            ×
          </button>
        </div>
      ) : null}

      {useExternalTts && segVoCount === 0 && !masterVoName && narratedSegments.length > 0 ? (
        <div className="alertBox alertBoxRow" data-tone="warn" role="status" style={{ flexWrap: "wrap", gap: 8 }}>
          <span>
            Suara Narator TTS belum dibuat ({narratedSegments.length} segmen bernarasi — video akan hening tanpa suara).
          </span>
          <div className="actionGroup" style={{ gap: 6, marginLeft: "auto" }}>
            <button
              type="button"
              className="btn btnPrimary btnSm"
              disabled={ttsGeneratingBusy || mergingClips || flowBridgeQueueRunning}
              onClick={() => void handleQuickGenerateAllTts()}
              title="Buat suara narator Gemini TTS otomatis untuk semua segmen bernarasi"
            >
              {ttsGeneratingBusy ? "Membuat TTS..." : `Buat Suara TTS (${narratedSegments.length})`}
            </button>
            <button
              type="button"
              className="btn btnSm"
              disabled={ttsGeneratingBusy || mergingClips || flowBridgeQueueRunning}
              onClick={() => {
                onPatchSb({ voAudioMode: "veo-native" });
                setGlobalNotice(
                  "Mode suara diubah ke Suara Veo Langsung — klik Prompt AI lalu render ulang agar Google Flow membacakan narasi otomatis.",
                );
              }}
              title="Ganti ke mode Suara Veo Langsung (tanpa TTS terpisah)"
            >
              Pakai Suara Veo
            </button>
            <button type="button" className="btn btnSm" onClick={onBackToVo} title="Buka Tahap 2: Audio & Suara">
              Buka Audio
            </button>
          </div>
        </div>
      ) : null}

      <input
        ref={singleVideoInputRef}
        type="file"
        accept="video/*"
        className="srOnly"
        onChange={(e) => void handleSingleVideoInputChange(e)}
      />
      <input
        ref={batchVideoInputRef}
        type="file"
        accept="video/*"
        multiple
        className="srOnly"
        onChange={(e) => void handleBatchVideoInputChange(e)}
      />

      {segments.length === 0 && !sb.idea.trim() ? (
        <div className="emptyPanel">
          <h3>Belum ada naskah &amp; aset ACC</h3>
          <p>Selesaikan Tahap 1–3 terlebih dahulu sebelum merender video Flow.</p>
          <button type="button" className="btn btnPrimary btnLg" onClick={onBackToAssets}>
            Buka Tahap 3: Aset
          </button>
        </div>
      ) : (
        <>
          {/* Immediate Primary Render Action Bar (Screen #1, Zero Scroll!) */}
          <div className="toolbarCard">
            <div className="actionGroup" style={{ gap: 6 }}>
              {flowBridgeQueueRunning ? (
                <button
                  type="button"
                  className="btn btnDanger btnSm"
                  onClick={handleCancelFlowBridgeQueue}
                >
                  Hentikan Antrean
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btnPrimary btnSm"
                  disabled={plans.length === 0}
                  onClick={() => void handleAnimateAllViaFlowBridge()}
                >
                  <PlayIcon size={13} />
                  <span>Render Semua ({plans.length})</span>
                </button>
              )}

              <button
                type="button"
                className={`btn btnSm ${directedCount === plans.length ? "" : "btnOk"}`}
                disabled={directingBusy || flowBridgeQueueRunning || segments.length === 0 || !textProfile}
                onClick={() => void handleCompileFlowDirectorShots()}
                title="Susun koreografi & prompt bahasa Inggris untuk semua klip via AI"
              >
                <SparklesIcon size={13} />
                <span>
                  {directingBusy ? "Menyusun..." : `Prompt AI (${directedCount}/${plans.length})`}
                </span>
              </button>

              <button
                type="button"
                className="btn btnSm"
                onClick={() => batchVideoInputRef.current?.click()}
                title="Pasang beberapa file MP4 sekaligus berurutan"
              >
                <UploadIcon size={13} />
                <span>Upload MP4</span>
              </button>
            </div>

            <span className="metaTag mono">
              {readyClips.length}/{plans.length} klip · {usedRenderedPanelCount} aset
            </span>
          </div>

          {/* Single Collapsible Config & Continuity Bar (Closed by Default!) */}
          <details className="subtleDetails animateCompactDetails">
            <summary className="animateDetailsSummary">
              <span>
                Pengaturan Flow &amp; Continuity · {relayLabel} · {safeDuration}s · {resolution}
              </span>
              <span className="metaTag mono">{genreRule.badge}</span>
            </summary>

            <div className="subtleDetailsBody" style={{ marginTop: 10 }}>
              <div className="compactSubGrid">
                <div className="fieldGroup">
                  <label className="fieldLabel" htmlFor="flow-relay-mode">
                    Mode Estafet
                  </label>
                  <select
                    id="flow-relay-mode"
                    className="select inputSm"
                    value={relayMode}
                    disabled={flowBridgeQueueRunning}
                    onChange={(e) => setRelayMode(e.target.value as "same-location" | "all-clips" | "off")}
                  >
                    <option value="same-location">Estafet Lokasi Sama</option>
                    <option value="all-clips">Estafet Semua Klip</option>
                    <option value="off">Ingredients Murni</option>
                  </select>
                </div>

                <div className="fieldGroup">
                  <label className="fieldLabel" htmlFor="flow-duration-sec">
                    Durasi / Klip
                  </label>
                  <select
                    id="flow-duration-sec"
                    className="select inputSm"
                    value={safeDuration}
                    disabled={flowBridgeQueueRunning}
                    onChange={(e) => setDurationSec(Number(e.target.value))}
                  >
                    {DURATION_OPTIONS_INGREDIENTS.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec} detik
                      </option>
                    ))}
                  </select>
                </div>

                <div className="fieldGroup">
                  <label className="fieldLabel" htmlFor="flow-resolution">
                    Resolusi
                  </label>
                  <select
                    id="flow-resolution"
                    className="select inputSm"
                    value={resolution}
                    disabled={flowBridgeQueueRunning}
                    onChange={(e) => setResolution(e.target.value as OmniResolution)}
                  >
                    {OMNI_RESOLUTIONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {sb.storySpine?.trim() ? (
                <p
                  className="fieldHint"
                  style={{
                    padding: "6px 8px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "var(--surface)",
                  }}
                >
                  <strong>Benang Merah:</strong> {sb.storySpine.trim()}
                </p>
              ) : null}

              <div className="fieldGroup">
                <label className="fieldLabel" htmlFor="flow-continuity-notes">
                  Aturan Tambahan Continuity ({continuityCast.length} Karakter · {(sb.voiceCast ?? []).length} Suara)
                </label>
                <input
                  id="flow-continuity-notes"
                  className="input inputSm"
                  value={sb.continuityNotes ?? ""}
                  disabled={flowBridgeQueueRunning}
                  onChange={(e) => onPatchSb({ continuityNotes: e.target.value })}
                  placeholder="Mis. Pencahayaan konsisten, kostum & rambut tetap sama..."
                />
              </div>

              <details className="subtleDetails">
                <summary>Teks Continuity Lock Global (EN)</summary>
                <p className="fieldHint mono" style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>
                  {continuityBible}
                </p>
              </details>
            </div>
          </details>

          {/* Compact Combined Movie Player when >= 1 clip is ready */}
          {readyClips.length > 0 ? (
            <section className="panelCard omniReelCard">
              <div className="panelHead">
                <div className="metaInline">
                  <FilmIcon size={15} />
                  <h3>
                    Film Gabungan ({readyClips.length}/{plans.length})
                  </h3>
                </div>
                <div className="actionGroup" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className={`btn btnSm ${previewPlaying ? "btnDanger" : ""}`}
                    disabled={mergingClips}
                    onClick={handleToggleCinemaPreview}
                  >
                    <PlayIcon size={12} />
                    <span>{previewPlaying ? "Stop" : "Preview"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btnSm"
                    onClick={handleDownloadSrt}
                    title="Unduh subtitle .srt"
                  >
                    <DownloadIcon size={12} />
                    <span>.srt</span>
                  </button>
                  {readyClips.length >= 2 ? (
                    <button
                      type="button"
                      className="btn btnPrimary btnSm"
                      disabled={mergingClips}
                      onClick={() => void handleMergeReadyClips()}
                    >
                      <DownloadIcon size={12} />
                      <span>
                        {mergingClips ? "Menggabungkan..." : `Gabung (${readyClips.length})`}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>

              {previewPlaying && previewStatus ? (
                <span className="metaTag mono" data-tone="ok">
                  {previewStatus}
                </span>
              ) : null}

              <div className="omniReelStage">
                <canvas
                  ref={previewCanvasRef}
                  className="omniVideoPlayer"
                  style={{ display: previewPlaying ? "block" : "none" }}
                />
                <video
                  key={readyClips[Math.min(playlistIdx, readyClips.length - 1)]?.state.blobUrl}
                  src={readyClips[Math.min(playlistIdx, readyClips.length - 1)]?.state.blobUrl}
                  controls
                  playsInline
                  className="omniVideoPlayer"
                  style={{ display: previewPlaying ? "none" : "block" }}
                  onEnded={() => {
                    if (playlistIdx + 1 < readyClips.length) {
                      setPlaylistIdx(playlistIdx + 1);
                    }
                  }}
                />
              </div>

              {/* Compact horizontal clip selector pills */}
              <div className="compactClipPillRow">
                {readyClips.map((item, i) => (
                  <button
                    key={item.plan.id}
                    type="button"
                    title={item.plan.label}
                    className={
                      !previewPlaying && i === Math.min(playlistIdx, readyClips.length - 1)
                        ? "btn btnPrimary btnSm mono"
                        : "btn btnSm mono"
                    }
                    onClick={() => {
                      previewStopRef.current?.();
                      setPlaylistIdx(i);
                    }}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </button>
                ))}
              </div>

              {/* Collapsible Pro Cinema Finishing Options (Zero Clutter!) */}
              <details className="subtleDetails">
                <summary>
                  Finishing &amp; Ekspor · {mergeClipPacing === "full" ? "Utuh Penuh" : "Potong Cepat"} ·{" "}
                  {exportQuality === "auto" ? "Auto 720p/1080p" : exportQuality} ·{" "}
                  {bgmMode === "none" ? "Tanpa BGM" : bgmMode === "upload" ? "BGM Kustom" : "Ambient"} ·{" "}
                  {burnSubtitles ? "Sub ON" : "Sub OFF"}
                  {masterVoName || segVoCount > 0 ? " · VO TTS" : ""}
                </summary>

                <div className="subtleDetailsBody" style={{ gap: 10 }}>
                  <div className="compactSubGrid">
                    <div className="fieldGroup">
                      <label className="fieldLabel">Durasi Klip</label>
                      <select
                        className="select inputSm"
                        value={mergeClipPacing}
                        disabled={mergingClips}
                        onChange={(e) => setMergeClipPacing(e.target.value as "full" | "smart-trim")}
                      >
                        <option value="full">Utuh Penuh (Anti-Terpotong)</option>
                        <option value="smart-trim">Potong Ritme Cepat / TTS</option>
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel">Ekspor</label>
                      <select
                        className="select inputSm"
                        value={exportQuality}
                        disabled={mergingClips}
                        onChange={(e) => setExportQuality(e.target.value as "auto" | "720p" | "1080p")}
                      >
                        <option value="auto">Auto (720p HP · 1080p PC)</option>
                        <option value="720p">720p Stabil HP</option>
                        <option value="1080p">1080p Full HD</option>
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel">Musik Bed</label>
                      <select
                        className="select inputSm"
                        value={bgmMode}
                        disabled={mergingClips}
                        onChange={(e) => setBgmMode(e.target.value as "ambient-pad" | "upload" | "none")}
                      >
                        <option value="ambient-pad">Ambient Auto-Duck</option>
                        <option value="upload">{bgmFileName ? `File: ${bgmFileName}` : "Upload Musik"}</option>
                        <option value="none">Tanpa Musik</option>
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel">Penutup</label>
                      <select
                        aria-label="Gaya penutup episode"
                        className="select inputSm"
                        value={endCardStyle}
                        disabled={mergingClips}
                        onChange={(e) => onPatchSb({ endCardStyle: e.target.value as EndCardStyle })}
                      >
                        <option value="overlay">Overlay Halus</option>
                        <option value="smash-cut">Smash-Cut Hitam (3s)</option>
                      </select>
                    </div>

                    {burnSubtitles ? (
                      <div className="fieldGroup">
                        <label className="fieldLabel">Gaya Subtitle</label>
                        <select
                          aria-label="Gaya subtitle"
                          className="select inputSm"
                          value={subtitleStyle}
                          disabled={mergingClips}
                          onChange={(e) => onPatchSb({ subtitleStyle: e.target.value as SubtitleStyle })}
                        >
                          <option value="cinema-serif">Cinema Serif</option>
                          <option value="explainer-bold">Explainer Bold</option>
                        </select>
                      </div>
                    ) : null}
                  </div>

                  <div className="actionGroup" style={{ gap: 10 }}>
                    <input
                      ref={bgmInputRef}
                      type="file"
                      accept="audio/*"
                      style={{ display: "none" }}
                      onChange={(e) => void handleUploadBgm(e.target.files?.[0] ?? null)}
                    />
                    <button
                      type="button"
                      className="btn btnSm"
                      disabled={mergingClips}
                      onClick={() => bgmInputRef.current?.click()}
                    >
                      <UploadIcon size={12} />
                      <span>{bgmFileName ? "Ganti BGM" : "Upload BGM"}</span>
                    </button>
                    {bgmFileName ? (
                      <button
                        type="button"
                        className="btn btnGhost btnSm btnIcon"
                        disabled={mergingClips}
                        onClick={() => void handleClearBgm()}
                        aria-label="Hapus BGM"
                      >
                        <TrashIcon size={12} />
                      </button>
                    ) : null}

                    {bgmMode !== "none" ? (
                      <label className="inlineControl">
                        <span className="fieldLabel mono">Vol {Math.round(bgmVolume * 100)}%</span>
                        <input
                          type="range"
                          min={5}
                          max={75}
                          value={Math.round(bgmVolume * 100)}
                          disabled={mergingClips}
                          onChange={(e) => setBgmVolume(Number(e.target.value) / 100)}
                        />
                      </label>
                    ) : null}
                  </div>

                  <div className="actionGroup" style={{ gap: 12 }}>
                    <label className="checkRow">
                      <input
                        type="checkbox"
                        checked={burnSubtitles}
                        disabled={mergingClips}
                        onChange={(e) => onPatchSb({ burnSubtitles: e.target.checked })}
                      />
                      <span>Subtitle Burn-in</span>
                    </label>
                    <label className="checkRow">
                      <input
                        type="checkbox"
                        checked={enableLCut}
                        disabled={mergingClips}
                        onChange={(e) => setEnableLCut(e.target.checked)}
                      />
                      <span>L-Cut</span>
                    </label>
                    <label className="checkRow">
                      <input
                        type="checkbox"
                        checked={enableDipBlack}
                        disabled={mergingClips}
                        onChange={(e) => setEnableDipBlack(e.target.checked)}
                      />
                      <span>Dip Hitam</span>
                    </label>
                  </div>

                  {/* Master VO Upload Row */}
                  <div className="actionGroup" style={{ gap: 6 }}>
                    <input
                      ref={masterVoInputRef}
                      type="file"
                      accept="audio/*"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        void handleUploadMasterVo(e.target.files?.[0] ?? null);
                        e.target.value = "";
                      }}
                    />
                    <span
                      className="metaTag mono"
                      data-tone={masterVoName || segVoCount > 0 ? "ok" : useExternalTts ? "warn" : undefined}
                    >
                      {masterVoName
                        ? `Master VO: ${masterVoName}`
                        : segVoCount > 0
                          ? `TTS: ${segVoCount}/${segments.length}`
                          : useExternalTts
                            ? "Mode TTS (Belum ada audio)"
                            : "Audio: Veo Native"}
                    </span>
                    <button
                      type="button"
                      className="btn btnSm"
                      disabled={mergingClips}
                      onClick={() => masterVoInputRef.current?.click()}
                    >
                      <UploadIcon size={12} />
                      <span>{masterVoName ? "Ganti VO" : "Upload Master VO"}</span>
                    </button>
                    {masterVoName ? (
                      <button
                        type="button"
                        className="btn btnGhost btnSm btnIcon"
                        disabled={mergingClips}
                        onClick={() => void handleClearMasterVo()}
                        aria-label="Hapus Master VO"
                      >
                        <TrashIcon size={12} />
                      </button>
                    ) : null}
                  </div>

                  <div className="compactFormGrid">
                    <input
                      aria-label="Penanda Episode Opsional"
                      className="input inputSm"
                      value={sb.episodeBadge ?? ""}
                      disabled={mergingClips}
                      onChange={(e) => onPatchSb({ episodeBadge: e.target.value })}
                      placeholder="Badge (mis. EPISODE 1)"
                    />
                    <input
                      aria-label="Teks End-Card Opsional"
                      className="input inputSm"
                      value={sb.endCardText ?? ""}
                      disabled={mergingClips}
                      onChange={(e) => onPatchSb({ endCardText: e.target.value })}
                      placeholder="Teks End-Card opsional..."
                    />
                  </div>
                </div>
              </details>
            </section>
          ) : null}

          {/* GOOGLE FLOW CLIPS */}
          <div className="omniApiWrap">
              {/* Auto-Return Sticky Banner when user comes back from Google Flow */}
              {returnedFromFlow && waitingFlowPlan && !clipStates[waitingFlowPlan.id]?.blobUrl ? (
                <section
                  className="flowReturnBanner"
                  data-drag-over={dragOverTarget === "banner"}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverTarget("banner");
                  }}
                  onDragLeave={() => setDragOverTarget(null)}
                  onDrop={(e) => void handleDropVideoOnPlan(e, waitingFlowPlan)}
                  aria-label="Pasang video hasil Google Flow"
                >
                  <strong>Pasang MP4 untuk {waitingFlowPlan.label}</strong>
                  <div className="actionGroup">
                    <button
                      type="button"
                      className="btn btnOk btnSm"
                      onClick={() => triggerSingleVideoPicker(waitingFlowPlan.id)}
                    >
                      <UploadIcon size={13} />
                      <span>Pilih MP4</span>
                    </button>
                    <button
                      type="button"
                      className="btn btnGhost btnSm"
                      onClick={() => setReturnedFromFlow(false)}
                    >
                      Tutup
                    </button>
                  </div>
                </section>
              ) : null}

              {/* Clean Compact Per-Clip Cards */}
              <div className="omniClipGrid">
                {plans.map((plan, idx) => {
                  const st = clipStates[plan.id];
                  const isWaiting = waitingFlowPlanId === plan.id && !st?.blobUrl;
                  const isBusyFlowClip = st?.status === "processing" || st?.status === "queued";
                  const prevPlan = idx > 0 ? plans[idx - 1] : null;
                  const isRelayTarget = isClipRelayEligible(plan, prevPlan);
                  const isPostInsertRelock = Boolean(
                    !isRelayTarget && prevPlan && plan.sameLocationAsPrev && isFaceFreeShotType(prevPlan.shotType),
                  );
                  const isFaceFreeInsertCard = Boolean(
                    !isRelayTarget && prevPlan && plan.sameLocationAsPrev && isFaceFreeShotType(plan.shotType),
                  );
                  const prevLastFrame = prevPlan ? clipLastFrames[prevPlan.id] : undefined;
                  const displayPrompt =
                    promptOverrides[plan.id] ?? (isRelayTarget && plan.relayPrompt ? plan.relayPrompt : plan.prompt);
                  const segObj = segments.find((s) => s.id === plan.segmentId);
                  const clipAudit = auditFlowClipPlan({
                    prompt: displayPrompt,
                    segment: segObj,
                    durationSec: plan.durationSec,
                    imageCount: plan.images.length,
                    isRelayTarget,
                    hasRelayFrame: Boolean(prevLastFrame),
                  });
                  const promptWords = clipAudit.wordCount;
                  const cliCmd = buildFlowConnectorCliCommand(
                    { ...plan, prompt: displayPrompt },
                    {
                      index: idx + 1,
                      folderSlug: flowFolderSlug,
                      model: flowModel,
                      wait: true,
                    },
                  );
                  const cliCopyKey = `cli-${plan.id}`;
                  const shot = segObj?.flowShot;

                  return (
                    <article
                      key={plan.id}
                      data-segment-id={plan.segmentId}
                      data-status={
                        st?.blobUrl
                          ? "ready"
                          : isBusyFlowClip || isWaiting
                            ? "processing"
                            : st?.status === "error"
                              ? "error"
                              : "idle"
                      }
                      data-drag-over={dragOverTarget === plan.id}
                      className="panelCard omniClipCard"
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverTarget(plan.id);
                      }}
                      onDragLeave={() => setDragOverTarget(null)}
                      onDrop={(e) => void handleDropVideoOnPlan(e, plan)}
                    >
                      <div className="omniClipHead">
                        <div className="metaInline" style={{ gap: 6, minWidth: 0 }}>
                          <span className="frameIndexPill mono">{String(idx + 1).padStart(2, "0")}</span>
                          <strong style={{ fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {plan.label.replace(/^Segmen\s+\d+\s*:\s*/i, "")}
                          </strong>
                        </div>
                        <span
                          className="statusBadge mono"
                          data-tone={
                            st?.blobUrl
                              ? "ok"
                              : isBusyFlowClip || isWaiting
                                ? "warn"
                                : undefined
                          }
                        >
                          {st?.status === "processing"
                            ? "Merender..."
                            : st?.status === "queued"
                              ? "Antre"
                              : st?.blobUrl
                                ? "Siap"
                                : st?.status === "error"
                                  ? "Gagal"
                                  : isWaiting
                                    ? "Menunggu..."
                                    : `${plan.durationSec}s`}
                        </span>
                      </div>

                      {/* Minimal Essential Badges */}
                      <div className="metaInline" style={{ gap: 5 }}>
                        <span
                          className="metaTag mono"
                          data-tone={isRelayTarget || idx === 0 || isPostInsertRelock ? "ok" : undefined}
                        >
                          {isRelayTarget
                            ? prevLastFrame
                              ? `Estafet #${String(idx).padStart(2, "0")}`
                              : "Estafet Auto"
                            : isPostInsertRelock
                              ? `Re-Lock (${plan.images.length})`
                              : isFaceFreeInsertCard
                                ? `Insert (${plan.images.length})`
                                : `Ingredients (${plan.images.length})`}
                        </span>
                        <span className="metaTag mono" data-tone={plan.voOver ? "warn" : undefined}>
                          {(plan.voWords ?? 0) > 0 ? `VO ${plan.voWords}/${plan.voBudget ?? 15}` : "Hening"}
                        </span>
                        {!clipAudit.ok && !st?.blobUrl ? (
                          <span className="metaTag mono" data-tone="warn" title={clipAudit.warnings.join(" | ")}>
                            Cek Prompt
                          </span>
                        ) : null}
                      </div>

                      {/* Show input asset thumbnails when video isn't attached yet */}
                      {!st?.blobUrl ? (
                        isRelayTarget && prevLastFrame ? (
                          <div className="omniThumbRow">
                            <div className="omniThumbItem" title={`Frame akhir Klip ${String(idx).padStart(2, "0")}`}>
                              <img src={prevLastFrame} alt={`Frame Akhir Klip ${idx}`} width={112} height={64} />
                              <span className="mono">ESTAFET</span>
                            </div>
                          </div>
                        ) : plan.images.length > 0 ? (
                          <div className="omniThumbRow">
                            {plan.images.map((im, i) => (
                              <div key={`${plan.id}-im-${i}`} className="omniThumbItem" title={im.label}>
                                <img src={im.dataUrl} alt={im.label} width={78} height={48} />
                                <span className="mono">#{i + 1}</span>
                              </div>
                            ))}
                          </div>
                        ) : null
                      ) : null}

                      {st?.progressText ? (
                        <div className="alertBox" role="status">
                          {st.progressText}
                        </div>
                      ) : null}

                      {st?.error ? (
                        <div className="alertBox" data-tone="error" role="alert">
                          {st.error}
                        </div>
                      ) : null}

                      {/* Embedded Video Player when MP4 is attached */}
                      {st?.blobUrl ? (
                        <div className="omniClipVideoBox">
                          <video src={st.blobUrl} controls playsInline className="omniVideoPlayer" />
                        </div>
                      ) : null}

                      {/* Clean 2-Button Action Row */}
                      <div className="actionGroup" style={{ justifyContent: "space-between", gap: 6 }}>
                        <div className="actionGroup" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className={st?.blobUrl ? "btn btnSm" : "btn btnPrimary btnSm"}
                            disabled={isBusyFlowClip || flowBridgeQueueRunning}
                            onClick={() => void runFlowExtensionClipJob(plan)}
                          >
                            {st?.blobUrl ? <RefreshIcon size={12} /> : <PlayIcon size={12} />}
                            <span>{st?.blobUrl ? "Ulang" : "Render Flow"}</span>
                          </button>

                          <button
                            type="button"
                            className={isWaiting ? "btn btnOk btnSm" : "btn btnSm"}
                            onClick={() => triggerSingleVideoPicker(plan.id)}
                          >
                            <UploadIcon size={12} />
                            <span>{st?.blobUrl ? "Ganti" : "MP4"}</span>
                          </button>
                        </div>

                        {st?.blobUrl ? (
                          <div className="actionGroup" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="btn btnGhost btnSm btnIcon"
                              aria-label={`Unduh klip ${idx + 1}`}
                              title="Unduh MP4"
                              onClick={() => {
                                if (!st.blob) return;
                                const slug =
                                  project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
                                  "nmcgen";
                                downloadBlob(st.blob, `${slug}-klip-${String(idx + 1).padStart(2, "0")}.mp4`);
                              }}
                            >
                              <DownloadIcon size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btnGhost btnSm btnIcon"
                              aria-label={`Lepas video ${plan.label}`}
                              onClick={() => void handleRemoveClipVideo(plan)}
                              title="Hapus video klip"
                            >
                              <TrashIcon size={13} />
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {/* Single Collapsible Drawer for Shot Timing, Director Notes, Manual Flow & Prompt */}
                      <details className="subtleDetails">
                        <summary>
                          Shot, Timing &amp; Prompt ({promptWords} kata)
                        </summary>
                        <div className="subtleDetailsBody">
                          {segObj ? (
                            <div className="compactSubGrid">
                              {isHybrid ? (
                                <select
                                  aria-label={`Durasi Sumber Flow Klip ${idx + 1}`}
                                  className="select inputSm mono"
                                  value={segObj.flowClipSec ?? plan.durationSec}
                                  disabled={flowBridgeQueueRunning}
                                  onChange={(e) => {
                                    const nextFlow = Number(e.target.value) as 4 | 6 | 8;
                                    const isMulti = nextFlow === 8 && !segObj.visualOnly;
                                    const shotMeta = segObj.shotType ? SHOT_TYPE_CATALOG[segObj.shotType] : undefined;
                                    handlePatchSegmentMeta(segObj.id, {
                                      flowClipSec: nextFlow,
                                      multiShotBeats: isMulti,
                                      durationSec: isMulti ? 7.6 : nextFlow === 6 ? 4.5 : shotMeta?.defaultDurationSec ?? 2.6,
                                    });
                                  }}
                                >
                                  <option value={8}>8s Multi-Shot</option>
                                  <option value={6}>6s Hook</option>
                                  <option value={4}>4s Fast-Cut</option>
                                </select>
                              ) : null}

                              <select
                                aria-label={`Tipe Shot Klip ${idx + 1}`}
                                className="select inputSm"
                                value={segObj.shotType ?? plan.shotType ?? "two-shot"}
                                disabled={flowBridgeQueueRunning}
                                onChange={(e) => {
                                  const nextType = e.target.value as ShotType;
                                  const meta = SHOT_TYPE_CATALOG[nextType];
                                  const nextFlow: 4 | 6 | 8 = !meta.faceVisible
                                    ? 4
                                    : nextType === "end-hook"
                                      ? 6
                                      : isHybrid
                                        ? 8
                                        : 4;
                                  const isMulti = isHybrid && nextFlow === 8 && meta.faceVisible;
                                  handlePatchSegmentMeta(segObj.id, {
                                    shotType: nextType,
                                    ...(isHybrid ? { flowClipSec: nextFlow, multiShotBeats: isMulti } : {}),
                                    ...(isMicrodrama || isHybrid
                                      ? { durationSec: isMulti ? 7.6 : meta.defaultDurationSec }
                                      : {}),
                                    ...(!meta.faceVisible ? { visualOnly: true } : {}),
                                  });
                                }}
                              >
                                {SHOT_TYPE_LIST.map((stOpt) => (
                                  <option key={stOpt.id} value={stOpt.id}>
                                    {stOpt.shortLabel}
                                  </option>
                                ))}
                              </select>

                              <select
                                aria-label={`Transisi Keluar Klip ${idx + 1}`}
                                className="select inputSm"
                                value={segObj.transitionOut ?? plan.transitionOut ?? "cut"}
                                disabled={flowBridgeQueueRunning}
                                onChange={(e) =>
                                  handlePatchSegmentMeta(segObj.id, {
                                    transitionOut: e.target.value as ShotTransition,
                                    lCutTailSec: e.target.value === "l-cut" ? segObj.lCutTailSec || 0.65 : 0,
                                  })
                                }
                              >
                                <option value="cut">Hard Cut</option>
                                <option value="l-cut">L-Cut Audio</option>
                                <option value="dip-black">Dip Hitam</option>
                              </select>

                              <div className="actionGroup" style={{ gap: 6 }}>
                                <label className="inlineControl" title="Durasi potong (detik)">
                                  <span className="fieldLabel mono" style={{ fontSize: 11 }}>
                                    Potong
                                  </span>
                                  <input
                                    type="number"
                                    step={0.2}
                                    min={1.3}
                                    max={isMicrodrama ? 5.0 : isHybrid ? 8.0 : 10.0}
                                    className="input inputSm mono"
                                    style={{ width: 60 }}
                                    value={segObj.durationSec ?? plan.targetTrimSec ?? plan.durationSec}
                                    disabled={flowBridgeQueueRunning}
                                    onChange={(e) => {
                                      const v = parseFloat(e.target.value);
                                      if (Number.isFinite(v)) {
                                        handlePatchSegmentMeta(segObj.id, {
                                          durationSec: clampShotDuration(v, editStyle, plan.durationSec),
                                        });
                                      }
                                    }}
                                  />
                                </label>
                                {!segObj.visualOnly && ((plan.voWords ?? 0) > 0 || segObj.subtitleOffsetSec !== undefined) ? (
                                  <label className="inlineControl" title="Offset subtitle (detik)">
                                    <span className="fieldLabel mono" style={{ fontSize: 11 }}>
                                      Sub
                                    </span>
                                    <input
                                      aria-label={`Offset Subtitle Klip ${idx + 1}`}
                                      type="number"
                                      step={0.1}
                                      min={0}
                                      max={4}
                                      className="input inputSm mono"
                                      style={{ width: 54 }}
                                      value={
                                        segObj.subtitleOffsetSec ??
                                        ((plan.targetTrimSec ?? plan.durationSec) >= 5 ? (idx === 0 ? 0.65 : 0.45) : 0.3)
                                      }
                                      disabled={flowBridgeQueueRunning}
                                      onChange={(e) => {
                                        const v = parseFloat(e.target.value);
                                        if (Number.isFinite(v)) {
                                          handlePatchSegmentMeta(segObj.id, {
                                            subtitleOffsetSec: Math.max(0, Math.min(4, Math.round(v * 100) / 100)),
                                          });
                                        }
                                      }}
                                    />
                                  </label>
                                ) : null}
                              </div>
                            </div>
                          ) : null}

                          {shot?.actionPrompt && (shot.storyGoal || shot.startPose || shot.endPose) ? (
                            <div
                              className="fieldHint"
                              style={{
                                padding: "6px 8px",
                                borderRadius: 6,
                                border: "1px solid var(--border)",
                                background: "var(--surface)",
                              }}
                            >
                              {shot.storyGoal ? <div><strong>Alur:</strong> {shot.storyGoal}</div> : null}
                              {shot.startPose || shot.endPose ? (
                                <div style={{ opacity: 0.85, marginTop: 2 }}>
                                  {shot.startPose ? <span>{shot.startPose}</span> : null}
                                  {shot.startPose && shot.endPose ? <span> → </span> : null}
                                  {shot.endPose ? <span>{shot.endPose}</span> : null}
                                </div>
                              ) : null}
                            </div>
                          ) : null}

                          <div className="actionGroup" style={{ gap: 6 }}>
                            <button
                              type="button"
                              className="btn btnSm"
                              onClick={() => void handleLaunchFlowForClip(plan)}
                            >
                              <ExternalLinkIcon size={12} />
                              <span>Flow Manual</span>
                            </button>
                            {isRelayTarget && prevLastFrame ? (
                              <button
                                type="button"
                                className="btn btnSm"
                                onClick={() =>
                                  downloadBlob(base64DataUrlToBlob(prevLastFrame), `${plan.id}-estafet-start.jpg`)
                                }
                              >
                                <DownloadIcon size={12} />
                                <span>Frame</span>
                              </button>
                            ) : plan.images.length > 0 ? (
                              <button
                                type="button"
                                className="btn btnSm"
                                onClick={() => void handleSaveFramesForPlan(plan)}
                              >
                                <DownloadIcon size={12} />
                                <span>Frame</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btnSm"
                              onClick={() => void handleCopyText(displayPrompt, plan.id)}
                            >
                              {copyFeedback === plan.id ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                              <span>{copyFeedback === plan.id ? "Tersalin" : "Prompt"}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btnGhost btnSm"
                              onClick={() => void handleCopyText(cliCmd, cliCopyKey)}
                            >
                              {copyFeedback === cliCopyKey ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                              <span>CLI</span>
                            </button>
                          </div>

                          <textarea
                            aria-label={`Prompt video untuk ${plan.label}`}
                            className="textarea omniPromptBox"
                            value={displayPrompt}
                            onChange={(e) =>
                              setPromptOverrides((prev) => ({ ...prev, [plan.id]: e.target.value }))
                            }
                          />
                        </div>
                      </details>
                    </article>
                  );
                })}
              </div>

              {/* Collapsed Desktop Power Tools */}
              <details className="subtleDetails animateAdvancedDetails">
                <summary className="animateDetailsSummary">
                  <span>Alat Lanjutan Desktop (CLI Flow Connector &amp; Pantau Downloads)</span>
                  {watchFolderName ? (
                    <span className="statusBadge mono" data-tone="ok">
                      Aktif: {watchFolderName}
                    </span>
                  ) : null}
                </summary>

                <div className="subtleDetailsBody animateAdvancedBody">
                  {/* Flow Connector Chrome Extension + CLI Automation */}
                  <div className="flowConnectorCard">
                    <div className="panelHead">
                      <div>
                        <strong>Otomatisasi via Flow Connector (Chrome/Edge Desktop)</strong>
                        <p className="fieldHint" style={{ margin: "2px 0 0" }}>
                          Ekstensi Flow Connector dapat mengirim Frame Awal + Akhir, menekan Generate, dan mengunduh
                          semua MP4 otomatis di PC/Laptop.
                        </p>
                      </div>
                      <span className="statusBadge mono" data-tone="ok">
                        Gratis 30 Video/Hari
                      </span>
                    </div>

                    <label className="inlineControl" style={{ width: "100%", justifyContent: "space-between" }}>
                      <span className="fieldLabel">Model Google Flow:</span>
                      <select
                        className="select inputSm"
                        value={flowModel}
                        onChange={(e) => selectFlowModel(e.target.value as FlowConnectorVideoModel)}
                        aria-label="Model video Google Flow Connector"
                      >
                        {FLOW_CONNECTOR_MODELS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <ol className="flowConnectorSteps">
                      <li>
                        <strong>Pasang sekali di Chrome/Edge Desktop:</strong>{" "}
                        <a
                          href={ANIMATION_APP_LINKS.flowConnectorExtension}
                          target="_blank"
                          rel="noreferrer"
                          className="flowInlineLink"
                        >
                          Ekstensi Flow Connector (Chrome Web Store)
                        </a>{" "}
                        lalu pasang CLI lokal:
                        <div className="flowCodeChip">
                          <code className="mono">{FLOW_CLI_INSTALL_CMD}</code>
                          <button
                            type="button"
                            className="btn btnGhost btnSm"
                            onClick={() => void handleCopyText(FLOW_CLI_INSTALL_CMD, "flow-cli-install")}
                          >
                            {copyFeedback === "flow-cli-install" ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                            <span>{copyFeedback === "flow-cli-install" ? "Tersalin" : "Salin"}</span>
                          </button>
                        </div>
                      </li>
                      <li>
                        <strong>Jalankan otomatis semua segmen:</strong> Unduh paket ZIP, ekstrak, lalu jalankan{" "}
                        <code className="mono">run_flow_connector.bat</code> (Windows),{" "}
                        <code className="mono">run_flow_connector.command</code> (Mac), atau{" "}
                        <code className="mono">node run_flow_connector.mjs</code> saat tab{" "}
                        <strong>flow.google.com</strong> terbuka.
                      </li>
                      <li>
                        <strong>Pasang MP4 otomatis:</strong> Aktifkan Pantau Downloads di bawah. Skrip menyimpan hasil
                        ke <code className="mono">Downloads/{flowFolderSlug}/</code> dan nmcGen otomatis memasangnya ke
                        Klip 01 sampai {String(plans.length).padStart(2, "0")}.
                      </li>
                    </ol>

                    <div className="actionGroup">
                      <button type="button" className="btn btnPrimary btnSm" onClick={handleDownloadOmniPackZip}>
                        <DownloadIcon size={13} />
                        <span>Unduh Paket Flow Connector (.zip)</span>
                      </button>
                      <button
                        type="button"
                        className="btn btnSm"
                        onClick={() => void handleCopyText(flowConnectorAgentPrompt, "flow-agent")}
                        title="Tempel ke Antigravity Desktop, Claude Code, atau Cursor yang terhubung MCP flow-auto-mcp"
                      >
                        {copyFeedback === "flow-agent" ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                        <span>{copyFeedback === "flow-agent" ? "Tersalin" : "Salin Prompt Agent"}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btnGhost btnSm"
                        onClick={() => void handleCopyText(masterHandoffPrompt, "master")}
                      >
                        {copyFeedback === "master" ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                        <span>{copyFeedback === "master" ? "Tersalin" : "Salin Prompt Master"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Background Downloads Auto-Watcher */}
                  <div className="flowWatchBox" data-active={Boolean(watchFolderName)}>
                    <div style={{ flex: "1 1 220px" }}>
                      <strong>
                        {watchFolderName
                          ? `Pantau Otomatis Aktif: "${watchFolderName}" (+ ${flowFolderSlug})`
                          : "Pantau Folder Downloads Otomatis (Chrome/Edge Desktop)"}
                      </strong>
                      <p className="fieldHint" style={{ margin: "3px 0 0" }}>
                        {watchFolderName
                          ? `Memantau "${watchFolderName}/" dan "${watchFolderName}/${flowFolderSlug}/" tiap 2,5 detik. MP4 bernomor 1 sampai ${plans.length} otomatis terpasang.`
                          : folderWatchSupported
                            ? `Pilih folder Downloads sekali saja agar setiap MP4 baru di Downloads/${flowFolderSlug}/ langsung terpasang otomatis.`
                            : "Browser HP tidak mendukung pantau folder otomatis. Gunakan tombol Pasang MP4 atau Unggah Banyak MP4."}
                      </p>
                    </div>
                    <div className="actionGroup">
                      {watchFolderName ? (
                        <>
                          <button
                            type="button"
                            className="btn btnSm"
                            onClick={() => void scanWatchedFolder()}
                          >
                            <RefreshIcon size={13} />
                            <span>Pindai Sekarang</span>
                          </button>
                          <button
                            type="button"
                            className="btn btnGhost btnSm"
                            onClick={handleStopFolderWatch}
                          >
                            Matikan
                          </button>
                        </>
                      ) : folderWatchSupported ? (
                        <button
                          type="button"
                          className="btn btnOk btnSm"
                          onClick={() => void handleEnableFolderWatch()}
                        >
                          <RefreshIcon size={13} />
                          <span>Aktifkan Pantau Downloads</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* External App Links */}
                  <div className="handoffAppRow">
                    <a
                      href={ANIMATION_APP_LINKS.googleFlow}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btnSm"
                    >
                      <ExternalLinkIcon size={13} />
                      <span>Google Flow</span>
                    </a>
                    <a
                      href={ANIMATION_APP_LINKS.googleVids}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btnSm"
                    >
                      <ExternalLinkIcon size={13} />
                      <span>Google Vids</span>
                    </a>
                    <a
                      href={ANIMATION_APP_LINKS.gemini}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btnSm"
                    >
                      <ExternalLinkIcon size={13} />
                      <span>Gemini App</span>
                    </a>
                    <a
                      href={ANIMATION_APP_LINKS.flowConnectorExtension}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btnSm"
                    >
                      <ExternalLinkIcon size={13} />
                      <span>Ekstensi Flow Connector</span>
                    </a>
                  </div>

                  <details className="subtleDetails">
                    <summary>Pratinjau Prompt Agent Flow ({plans.length} Klip)</summary>
                    <div className="subtleDetailsBody">
                      <pre className="scriptPeekPre">{flowConnectorAgentPrompt}</pre>
                    </div>
                  </details>

                  <details className="subtleDetails">
                    <summary>Pratinjau Prompt Master</summary>
                    <div className="subtleDetailsBody">
                      <pre className="scriptPeekPre">{masterHandoffPrompt}</pre>
                    </div>
                  </details>
                </div>
              </details>
            </div>
        </>
      )}
    </div>
  );
}
