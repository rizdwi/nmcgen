"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  NmcProject,
  OmniAnimationMode,
  OmniResolution,
  RuntimeStatus,
  StoryAnimationClip,
  StoryAsset,
  StoryboardData,
} from "@/lib/types";
import { getGenreRulebook } from "@/lib/genreRules";
import { compressImageForStorage } from "@/lib/imageUtils";
import {
  callFlowExtensionVideo,
  clipVideoDb,
  downloadBlob,
  probeGeminiExtensionBridge,
  type ExtensionBridgePing,
} from "@/lib/storage";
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
  matchDownloadedVideoToPlan,
  OMNI_RESOLUTIONS,
  type FlowConnectorVideoModel,
  type OmniClipPlan,
} from "@/lib/omniAnimation";
import {
  ANIMATIC_ATMOSPHERES,
  ANIMATIC_SCORES,
  drawAnimaticAtmosphere,
  startBuiltInAnimaticScore,
  type AnimaticAtmosphere,
  type AnimaticScorePreset,
  type BuiltInScoreController,
} from "@/lib/animaticAudio";
import { getSelectedFrameImage, getStoryboardSegments, reindexStoryboardFrames } from "@/lib/storyboard";
import {
  buildLocalCdpStoryboardSpec,
  buildLocalMotionRenderPackZip,
  buildMotionTimeline,
  CINEMA_LOOK_OPTIONS,
  drawMotionFrame,
  MOTION_PRESET_OPTIONS,
  pickBrowserVideoMime,
  sampleMotionTimeline,
  TRANSITION_PRESET_OPTIONS,
  WebGL2ParallaxRenderer,
  type CinemaLook,
  type MotionFitMode,
  type MotionPreset,
  type TransitionPreset,
} from "@/lib/motionEngine";
import {
  buildStory3DRenderPackZip,
  compileProjectToStory3DSpec,
  STORY3D_MOOD_OPTIONS,
  STORY3D_NARRATOR_OPTIONS,
  STORY3D_WEATHER_OPTIONS,
  type Story3DMood,
  type Story3DNarratorVoice,
  type Story3DSpeechOverride,
  type Story3DWeather,
} from "@/lib/story3dCompiler";
import { createStory3DStage, type Story3DStageController } from "@/lib/story3dRuntime";
import { applyAnchorAssetToList } from "@/lib/characterAnchor";
import CharacterAnchorModal, { type CharacterAnchorSaveDraft } from "./CharacterAnchorModal";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  ExternalLinkIcon,
  FilmIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
  UploadIcon,
} from "./Icons";

interface AnimateStepProps {
  project: NmcProject;
  sb: StoryboardData;
  runtime: RuntimeStatus | null;
  preferredMode?: OmniAnimationMode | null;
  onConsumePreferredMode?: () => void;
  autoAnimateSegmentId?: string | null;
  autoStartFlowVideo?: boolean;
  onConsumeAutoAnimate?: () => void;
  onPatchSb: (patch: Partial<StoryboardData>) => void;
  onBackToStoryboard: () => void;
}

type EngineTab = "handoff" | "animatic";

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

const ANIM_ENGINE_STORAGE_KEY = "nmcgen.animEngine";
const FLOW_CONNECTOR_MODEL_STORAGE_KEY = "nmcgen.flowConnectorModel";
const FLOW_CLI_INSTALL_CMD = "npm install -g flow-connector-cli";
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;
const DURATION_OPTIONS_FULL = [4, 5, 6, 8, 10, 12, 15];
const DURATION_OPTIONS_TRANSITION = [4, 5, 6, 8, 10];

function base64DataUrlToBlob(dataUrl: string): Blob {
  const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) return new Blob([], { type: "video/mp4" });
  const mime = m[1] || "video/mp4";
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function loadPreferredEngineTab(): EngineTab {
  if (typeof window === "undefined") return "animatic";
  try {
    const saved = window.localStorage.getItem(ANIM_ENGINE_STORAGE_KEY);
    if (saved === "handoff" || saved === "animatic") return saved;
  } catch {
    // ignore storage errors
  }
  return "animatic";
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
  runtime,
  preferredMode,
  onConsumePreferredMode,
  autoAnimateSegmentId,
  autoStartFlowVideo,
  onConsumeAutoAnimate,
  onPatchSb,
  onBackToStoryboard,
}: AnimateStepProps) {
  const genreRule = getGenreRulebook(sb.genre);
  const [engineTab, setEngineTab] = useState<EngineTab>(() =>
    preferredMode === "ingredients" ? "handoff" : loadPreferredEngineTab(),
  );
  const [flowModel, setFlowModel] = useState<FlowConnectorVideoModel>(() => loadPreferredFlowModel());
  const [mode, setMode] = useState<OmniAnimationMode>(() => preferredMode ?? "ingredients");
  const [durationSec, setDurationSec] = useState<number>(() =>
    clampOmniDuration(preferredMode === "transition" ? 6 : 8, preferredMode ?? "ingredients"),
  );
  const [resolution, setResolution] = useState<OmniResolution>("720p");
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
  clipStatesRef.current = clipStates;

  // Browser Cinema Animatic + Local Motion MP4 state (auto-seeded from active Genre Rulebook)
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offFromRef = useRef<HTMLCanvasElement | null>(null);
  const offToRef = useRef<HTMLCanvasElement | null>(null);
  const bgmInputRef = useRef<HTMLInputElement>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmFileRef = useRef<File | null>(null);
  const scoreCtrlRef = useRef<BuiltInScoreController | null>(null);
  const animAudioCtxRef = useRef<AudioContext | null>(null);
  const lastSpokenPanelIdxRef = useRef<number>(-1);
  const [animPlaying, setAnimPlaying] = useState(false);
  const [animRecording, setAnimRecording] = useState(false);
  const [motionSegmentId, setMotionSegmentId] = useState<string>("all");
  const [secPerPanel, setSecPerPanel] = useState(() => genreRule.defaultSecPerPanel);
  const [motionPreset, setMotionPreset] = useState<MotionPreset>("auto");
  const [transitionPreset, setTransitionPreset] = useState<TransitionPreset>("auto");
  const [fitMode, setFitMode] = useState<MotionFitMode>("auto");
  const [animElapsedSec, setAnimElapsedSec] = useState(0);
  const [animProgress, setAnimProgress] = useState(0);
  const [localMp4Busy, setLocalMp4Busy] = useState(false);
  const [localMp4Url, setLocalMp4Url] = useState("");
  const [localMp4Blob, setLocalMp4Blob] = useState<Blob | null>(null);
  const [localMp4Meta, setLocalMp4Meta] = useState("");
  const [localPackBusy, setLocalPackBusy] = useState(false);
  const [localRenderMode, setLocalRenderMode] = useState<"story3d" | "panel-motion">("story3d");
  const [story3dMood, setStory3dMood] = useState<Story3DMood | "auto">("auto");
  const [story3dWeather, setStory3dWeather] = useState<Story3DWeather>("auto");
  const [story3dNarrator, setStory3dNarrator] = useState<Story3DNarratorVoice>(() => genreRule.story3dNarratorVoice);
  const [story3dSpeechOverrides, setStory3dSpeechOverrides] = useState<Record<string, Story3DSpeechOverride>>({});
  const [anchorModalOpen, setAnchorModalOpen] = useState(false);
  const [editingAnchorAsset, setEditingAnchorAsset] = useState<StoryAsset | null>(null);
  const [cinemaLook, setCinemaLook] = useState<CinemaLook>(() => genreRule.motionLook);
  const [animAtmosphere, setAnimAtmosphere] = useState<AnimaticAtmosphere>(() => genreRule.motionAtmosphere);
  const [depthParallax, setDepthParallax] = useState(() => genreRule.motionLook !== "showcase");
  const [animScore, setAnimScore] = useState<AnimaticScorePreset>(() => genreRule.motionScore);
  const [showHeader, setShowHeader] = useState(true);
  const [showPins, setShowPins] = useState(true);
  const [showTitleCard, setShowTitleCard] = useState(false);
  const [showPanelBadge, setShowPanelBadge] = useState(false);
  const [showProgressBar, setShowProgressBar] = useState(true);
  const [speakDialogue, setSpeakDialogue] = useState(false);
  const [bgmUrl, setBgmUrl] = useState("");
  const [bgmName, setBgmName] = useState("");
  const [bgmVolume, setBgmVolume] = useState(0.55);
  const animRafRef = useRef<number | null>(null);
  const animImageMapRef = useRef<Map<string, HTMLImageElement | null>>(new Map());
  const parallaxRef = useRef<WebGL2ParallaxRenderer | null>(null);
  const story3dStageRef = useRef<Story3DStageController | null>(null);
  const story3dGlRef = useRef<HTMLCanvasElement | null>(null);
  const story3dHudRef = useRef<HTMLCanvasElement | null>(null);
  const story3dSpecKeyRef = useRef<string>("");
  const localRenderModeRef = useRef<"story3d" | "panel-motion">(localRenderMode);
  localRenderModeRef.current = localRenderMode;

  const animAtmosphereRef = useRef<AnimaticAtmosphere>(animAtmosphere);
  animAtmosphereRef.current = animAtmosphere;
  const cinemaLookRef = useRef<CinemaLook>(cinemaLook);
  cinemaLookRef.current = cinemaLook;
  const depthParallaxRef = useRef<boolean>(depthParallax);
  depthParallaxRef.current = depthParallax;
  const showHeaderRef = useRef<boolean>(showHeader);
  showHeaderRef.current = showHeader;
  const showPinsRef = useRef<boolean>(showPins);
  showPinsRef.current = showPins;
  const showTitleCardRef = useRef<boolean>(showTitleCard);
  showTitleCardRef.current = showTitleCard;
  const showPanelBadgeRef = useRef<boolean>(showPanelBadge);
  showPanelBadgeRef.current = showPanelBadge;
  const showProgressBarRef = useRef<boolean>(showProgressBar);
  showProgressBarRef.current = showProgressBar;
  const speakDialogueRef = useRef<boolean>(speakDialogue);
  speakDialogueRef.current = speakDialogue;

  const segments = useMemo(() => getStoryboardSegments(sb), [sb]);
  const orderedFrames = useMemo(() => reindexStoryboardFrames(sb.frames, segments), [sb.frames, segments]);
  const renderedFrames = useMemo(
    () => orderedFrames.filter((f) => Boolean(getSelectedFrameImage(f))),
    [orderedFrames],
  );

  const safeDuration = clampOmniDuration(durationSec, mode);
  const plans = useMemo<OmniClipPlan[]>(() => {
    const raw = buildOmniClipPlans(
      { ...project, storyboard: { ...sb, segments, frames: orderedFrames } },
      { mode, durationSec: safeDuration, resolution },
    );
    return raw.map((p) => ({
      ...p,
      prompt: promptOverrides[p.id] ?? p.prompt,
    }));
  }, [project, sb, segments, orderedFrames, mode, safeDuration, resolution, promptOverrides]);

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

  // Revoke object URLs and clean up Cinema Animatic audio on unmount
  useEffect(() => {
    return () => {
      flowBridgeCancelRef.current = true;
      for (const u of blobUrlsRef.current) URL.revokeObjectURL(u);
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
      if (scoreCtrlRef.current) {
        scoreCtrlRef.current.stop();
        scoreCtrlRef.current = null;
      }
      if (animAudioCtxRef.current) {
        void animAudioCtxRef.current.close().catch(() => {});
        animAudioCtxRef.current = null;
      }
      if (parallaxRef.current) {
        parallaxRef.current.dispose();
        parallaxRef.current = null;
      }
      if (story3dStageRef.current) {
        story3dStageRef.current.dispose();
        story3dStageRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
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
  const selectEngineTab = (tab: EngineTab) => {
    setEngineTab(tab);
    try {
      window.localStorage.setItem(ANIM_ENGINE_STORAGE_KEY, tab);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    setFolderWatchSupported(typeof window !== "undefined" && "showDirectoryPicker" in window);
  }, []);

  // Automatically restore all previously attached Flow MP4s & Omni renders from IndexedDB
  useEffect(() => {
    let active = true;
    setClipsHydrated(false);
    void clipVideoDb
      .listByProject(project.id)
      .then((items) => {
        if (!active || items.length === 0) return;
        setClipStates((prev) => {
          const next = { ...prev };
          for (const item of items) {
            if (next[item.clipId]?.blobUrl) continue;
            const blobUrl = URL.createObjectURL(item.blob);
            blobUrlsRef.current.push(blobUrl);
            next[item.clipId] = {
              ...(next[item.clipId] ?? { status: "ready" }),
              status: "ready",
              blob: item.blob,
              blobUrl,
              filename: item.filename,
              source: item.source === "flow-extension" ? "flow-extension" : "flow-upload",
              error: undefined,
              progressText: undefined,
            };
          }
          return next;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setClipsHydrated(true);
      });
    return () => {
      active = false;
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
    if (engineTab !== "handoff") return;
    void handleCheckFlowBridge({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineTab]);

  const runFlowExtensionClipJob = async (plan: OmniClipPlan): Promise<boolean> => {
    setGlobalError("");
    const isIngredients = plan.mode === "ingredients";
    const maxImages = isIngredients ? 3 : 2;
    const pickedImages = plan.images.slice(0, maxImages);

    setClipState(plan.id, {
      status: "processing",
      error: undefined,
      progressText:
        pickedImages.length > 0
          ? isIngredients
            ? `Mengirim ${pickedImages.length} aset Ingredients + prompt ke tab Google Flow...`
            : `Mengirim ${pickedImages.length} frame keyframe + prompt ke tab Google Flow...`
          : "Mengirim prompt video ke tab Google Flow...",
    });

    try {
      const preparedFrames = await Promise.all(
        pickedImages.map((im) => compressImageForStorage(im.dataUrl, { maxSide: 1024, quality: 0.86 })),
      );

      setClipState(plan.id, {
        status: "processing",
        error: undefined,
        progressText: isIngredients
          ? "Merender video Ingredients di Google Flow (menunggu hasil otomatis dari ekstensi)..."
          : "Merender video di Google Flow (menunggu hasil otomatis dari ekstensi)...",
      });

      const res = await callFlowExtensionVideo({
        prompt: plan.prompt,
        frames: preparedFrames,
        videoMode: isIngredients ? "ingredients" : "frames",
        reuseAttachedRefs: isIngredients,
        projectId: project.id,
        aspectRatio: plan.aspectRatio,
        durationSec: plan.durationSec,
        timeoutMs: 420_000,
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
        `Video Google Flow${isIngredients ? " (Ingredients)" : ""} untuk ${plan.label} selesai dirender dan otomatis terpasang!`,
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
    if (plans.length === 0) return;
    const ping = await handleCheckFlowBridge({ silent: false });
    if (!ping?.ok || !ping.flowTabConnected) return;

    const pending = plans.filter((p) => !clipStatesRef.current[p.id]?.blobUrl);
    const targets = pending.length > 0 ? pending : plans;

    flowBridgeCancelRef.current = false;
    setFlowBridgeQueueRunning(true);
    setGlobalError("");
    setGlobalNotice(`Memulai render otomatis ${targets.length} klip berurutan langsung di tab Google Flow...`);

    for (const plan of targets) {
      if (flowBridgeCancelRef.current) break;
      setClipState(plan.id, { status: "queued", error: undefined });
    }

    let okCount = 0;
    let firstError = "";
    for (const plan of targets) {
      if (flowBridgeCancelRef.current) break;
      const ok = await runFlowExtensionClipJob(plan);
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

  // 1-Tap Flow Express Launch: copy prompt + save Start & End frames + arm return watcher + open Google Flow!
  const handleLaunchFlowForClip = async (plan: OmniClipPlan) => {
    setGlobalError("");
    let copied = false;
    try {
      await navigator.clipboard.writeText(plan.prompt);
      copied = true;
      setCopyFeedback(plan.id);
      setTimeout(() => setCopyFeedback(""), 2400);
    } catch {
      copied = false;
    }

    if (plan.images.length > 0) {
      downloadFramesForPlan(plan);
    }

    setWaitingFlowPlanId(plan.id);
    setReturnedFromFlow(false);
    watchStartedAtRef.current = Math.min(watchStartedAtRef.current || Date.now(), Date.now());

    window.open(ANIMATION_APP_LINKS.googleFlow, "_blank", "noopener,noreferrer");

    const frameHint =
      plan.images.length >= 2
        ? "Frame AWAL & AKHIR sudah diunduh"
        : plan.images.length === 1
          ? "Frame AWAL sudah diunduh"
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
    if (engineTab !== "handoff") return;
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
  }, [engineTab]);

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

  // Capture explicit preferredMode handoff (e.g. Step 2 -> Step 4 "Langsung Video Ingredients")
  useEffect(() => {
    if (!preferredMode) return;
    setMode(preferredMode);
    setDurationSec((d) => clampOmniDuration(d, preferredMode));
    if (preferredMode === "ingredients") {
      selectEngineTab("handoff");
    }
    onConsumePreferredMode?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredMode]);

  // Capture 1-tap "Animasikan Segmen X" or "Nano Banana → Auto Video Flow" handoff coming from Step 3 Storyboard
  useEffect(() => {
    if (!autoAnimateSegmentId && !autoStartFlowVideo) return;
    if (autoStartFlowVideo) {
      selectEngineTab("handoff");
      if (renderedFrames.length > 0 && !preferredMode) {
        setMode("transition");
        setDurationSec((d) => clampOmniDuration(d, "transition"));
      }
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
    if (!clipsHydrated || engineTab !== "handoff" || plans.length === 0) return;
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
          `Panel Nano Banana selesai — langsung merender ${segPlans.length} klip video berurutan otomatis di tab Google Flow...`,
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
  }, [clipsHydrated, engineTab, mode, plans, flowBridgeQueueRunning]);

  // Focus target segment across active tab (Local Motion Engine, Google Flow, or Omni API)
  useEffect(() => {
    if (!pendingSegmentId) return;

    if (engineTab === "animatic") {
      setMotionSegmentId(pendingSegmentId);
      setPendingSegmentId(null);
      const segObj = segments.find((s) => s.id === pendingSegmentId);
      setGlobalNotice(
        segObj
          ? `Segmen ${String(segObj.index).padStart(2, "0")} (${segObj.title}) dipilih di Mesin Render Lokal. Klik Putar atau Render MP4 1080p.`
          : "Segmen dipilih di Mesin Render Lokal.",
      );
      return;
    }

    if (mode !== "segment") return;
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
      `${targetPlan.label} siap. Klik "Render via Ekstensi" atau "Buka Google Flow" untuk membuat video, lalu pasang MP4 hasilnya.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSegmentId, mode, engineTab, plans]);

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

  // Merge all ready Omni 1.2 clips sequentially into 1 unified WebM video (with original audio!)
  const handleMergeReadyClips = async () => {
    if (readyClips.length < 2) return;
    if (typeof MediaRecorder === "undefined") {
      setGlobalError("Browser ini tidak mendukung penggabungan video (MediaRecorder tidak tersedia).");
      return;
    }

    setMergingClips(true);
    setGlobalError("");
    setGlobalNotice(`Menggabungkan ${readyClips.length} klip video menjadi 1 film utuh...`);

    const mergeW = sb.aspectRatio === "9:16" ? 720 : 1280;
    const mergeH = sb.aspectRatio === "9:16" ? 1280 : 720;
    const canvas = document.createElement("canvas");
    canvas.width = mergeW;
    canvas.height = mergeH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setMergingClips(false);
      setGlobalError("Canvas 2D tidak tersedia untuk penggabungan.");
      return;
    }

    const audioCtx = new AudioContext();
    const audioDest = audioCtx.createMediaStreamDestination();
    const videoStream = canvas.captureStream(30);
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioDest.stream.getAudioTracks(),
    ]);

    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : "video/webm";
    const recorder = new MediaRecorder(combinedStream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
    });

    recorder.start();

    try {
      for (let i = 0; i < readyClips.length; i++) {
        const clipUrl = readyClips[i].state.blobUrl!;
        setGlobalNotice(`Menggabungkan klip ${i + 1}/${readyClips.length}...`);

        await new Promise<void>((resolve, reject) => {
          const video = document.createElement("video");
          video.src = clipUrl;
          video.playsInline = true;
          video.crossOrigin = "anonymous";
          const source = audioCtx.createMediaElementSource(video);
          source.connect(audioDest);

          let raf = 0;
          const drawLoop = () => {
            if (video.paused || video.ended) return;
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, mergeW, mergeH);
            const vw = video.videoWidth || mergeW;
            const vh = video.videoHeight || mergeH;
            const scale = Math.min(mergeW / vw, mergeH / vh);
            const dw = vw * scale;
            const dh = vh * scale;
            ctx.drawImage(video, (mergeW - dw) / 2, (mergeH - dh) / 2, dw, dh);
            raf = requestAnimationFrame(drawLoop);
          };

          video.onended = () => {
            cancelAnimationFrame(raf);
            source.disconnect();
            resolve();
          };
          video.onerror = () => {
            cancelAnimationFrame(raf);
            source.disconnect();
            reject(new Error(`Gagal membaca Klip ${i + 1} saat penggabungan.`));
          };
          video.onplay = () => {
            raf = requestAnimationFrame(drawLoop);
          };
          void video.play().catch(reject);
        });
      }

      if (recorder.state !== "inactive") recorder.stop();
      const mergedBlob = await donePromise;
      const slug =
        (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen") +
        "-omni-1.2-lengkap.webm";
      downloadBlob(mergedBlob, slug);
      setGlobalNotice(`Video gabungan (${readyClips.length} klip) berhasil diunduh!`);
    } catch (err) {
      if (recorder.state !== "inactive") recorder.stop();
      setGlobalError(`Penggabungan klip gagal: ${(err as Error).message}`);
    } finally {
      void audioCtx.close().catch(() => {});
      setMergingClips(false);
    }
  };

  // =========================================================================
  // CINEMA ANIMATIC + LOCAL CHROME CDP/FFMPEG MP4 ENGINE (ZERO VEO / FLOW)
  // =========================================================================
  const motionOptions = useMemo(
    () => ({
      segmentId: motionSegmentId === "all" ? null : motionSegmentId,
      secPerPanel,
      transitionSec: Math.min(0.55, secPerPanel * 0.24),
      motionPreset,
      motionAmount: 0.11,
      transitionPreset,
      fitMode,
      showBadge: showPanelBadge,
      showSubtitles: true,
      showProgress: showProgressBar,
      showHeader,
      showPins,
      showTitleCard,
      headerEyebrow: "NMCGEN STUDIO · MOTION STORYBOARD",
      headerTitle: project.name || "nmcGen",
      cinemaLook,
      depthParallax,
      atmosphere: animAtmosphere,
      scorePreset: animScore,
      fps: 30,
      audioMode: bgmName ? ("bgm" as const) : animScore === "none" ? ("none" as const) : ("synth" as const),
      audioVolume: bgmVolume,
    }),
    [
      motionSegmentId,
      secPerPanel,
      motionPreset,
      transitionPreset,
      fitMode,
      showPanelBadge,
      showProgressBar,
      showHeader,
      showPins,
      showTitleCard,
      project.name,
      cinemaLook,
      depthParallax,
      animAtmosphere,
      animScore,
      bgmName,
      bgmVolume,
    ],
  );

  const motionTimeline = useMemo(
    () =>
      buildMotionTimeline(
        { ...project, storyboard: { ...sb, segments, frames: orderedFrames } },
        motionOptions,
      ),
    [project, sb, segments, orderedFrames, motionOptions],
  );

  const story3dSpec = useMemo(
    () =>
      compileProjectToStory3DSpec(
        project,
        { ...sb, segments, frames: orderedFrames },
        {
          segmentId: motionSegmentId === "all" ? null : motionSegmentId,
          secPerShot: secPerPanel,
          mood: story3dMood,
          weather: story3dWeather,
          narratorVoice: story3dNarrator,
          showHeader,
          showPins,
          showProgress: showProgressBar,
          showSubtitles: true,
          audioVolume: bgmVolume,
          customAudioFile: bgmName ? "bgm.mp3" : null,
          speechOverrides: story3dSpeechOverrides,
        },
      ),
    [
      project,
      sb,
      segments,
      orderedFrames,
      motionSegmentId,
      secPerPanel,
      story3dMood,
      story3dWeather,
      story3dNarrator,
      showHeader,
      showPins,
      showProgressBar,
      bgmVolume,
      bgmName,
      story3dSpeechOverrides,
    ],
  );
  const story3dSpecKey = useMemo(() => JSON.stringify(story3dSpec), [story3dSpec]);
  const lockedAnchorAssets = useMemo(
    () => (sb.assets ?? []).filter((a) => a.category === "character" && a.isAnchor),
    [sb.assets],
  );
  const primaryCharAsset = useMemo(
    () => lockedAnchorAssets[0] ?? (sb.assets ?? []).find((a) => a.category === "character") ?? null,
    [lockedAnchorAssets, sb.assets],
  );

  const handleSaveAnchorFromAnimate = (draft: CharacterAnchorSaveDraft) => {
    const nextAssets = applyAnchorAssetToList(latestSbRef.current.assets ?? [], draft);
    const allAcc = nextAssets.length > 0 && nextAssets.every((a) => a.approved);
    onPatchSb({ assets: nextAssets, assetsApproved: allAcc });
    setAnchorModalOpen(false);
    setEditingAnchorAsset(null);
    setGlobalError("");
    setGlobalNotice(
      `Karakter Anchor 3D "${draft.name}" diperbarui. Pratinjau 3D langsung menyesuaikan profil baru.`,
    );
  };
  const activeTotalDuration =
    localRenderMode === "story3d" ? story3dSpec.duration : motionTimeline.totalDuration;
  const activeCanRender =
    localRenderMode === "story3d" ? story3dSpec.shots.length > 0 : motionTimeline.slides.length > 0;

  const localCdpReady = Boolean(runtime?.mode === "local-hybrid" && runtime?.localChrome);

  const ensureStory3DStage = async (): Promise<Story3DStageController | null> => {
    if (typeof document === "undefined") return null;
    if (story3dStageRef.current && story3dSpecKeyRef.current === story3dSpecKey) {
      return story3dStageRef.current;
    }
    if (story3dStageRef.current) {
      story3dStageRef.current.dispose();
      story3dStageRef.current = null;
    }
    const THREE = await import("three");
    if (!story3dGlRef.current) story3dGlRef.current = document.createElement("canvas");
    if (!story3dHudRef.current) story3dHudRef.current = document.createElement("canvas");
    story3dGlRef.current.width = story3dSpec.width;
    story3dGlRef.current.height = story3dSpec.height;
    story3dHudRef.current.width = story3dSpec.width;
    story3dHudRef.current.height = story3dSpec.height;
    const ctrl = createStory3DStage(THREE, {
      glCanvas: story3dGlRef.current,
      hudCanvas: story3dHudRef.current,
      spec: story3dSpec,
      voiceEnv: null,
    });
    story3dStageRef.current = ctrl;
    story3dSpecKeyRef.current = story3dSpecKey;
    return ctrl;
  };

  const drawStory3DFrameToCtx = (ctx: CanvasRenderingContext2D, elapsedSec: number) => {
    const stage = story3dStageRef.current;
    const gl = story3dGlRef.current;
    const hud = story3dHudRef.current;
    if (!stage || !gl || !hud) return;
    stage.setTime(elapsedSec);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(gl, 0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(hud, 0, 0, ctx.canvas.width, ctx.canvas.height);
  };

  const ensureOffscreenCanvases = () => {
    if (!offFromRef.current) offFromRef.current = document.createElement("canvas");
    if (!offToRef.current) offToRef.current = document.createElement("canvas");
    return { offFrom: offFromRef.current, offTo: offToRef.current };
  };

  const ensureParallaxRenderer = () => {
    if (!parallaxRef.current && typeof document !== "undefined") {
      parallaxRef.current = new WebGL2ParallaxRenderer();
    }
    return parallaxRef.current;
  };

  const handleUploadBgm = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (bgmUrl) URL.revokeObjectURL(bgmUrl);
    const url = URL.createObjectURL(file);
    blobUrlsRef.current.push(url);
    bgmFileRef.current = file;
    setBgmUrl(url);
    setBgmName(file.name);
    setGlobalNotice(`Musik latar "${file.name}" dipasang untuk Mesin Render Lokal.`);
    e.target.value = "";
  };

  const handleClearBgm = () => {
    if (bgmAudioRef.current) {
      bgmAudioRef.current.pause();
      bgmAudioRef.current = null;
    }
    bgmFileRef.current = null;
    setBgmUrl("");
    setBgmName("");
  };

  const loadAnimaticImages = async () => {
    const entries = await Promise.all(
      motionTimeline.slides.map(
        (slide) =>
          new Promise<[string, HTMLImageElement | null]>((resolve) => {
            if (!slide.imageUrl) return resolve([slide.frameId, null]);
            const img = new Image();
            img.onload = () => resolve([slide.frameId, img]);
            img.onerror = () => resolve([slide.frameId, null]);
            img.src = slide.imageUrl;
          }),
      ),
    );
    const map = new Map<string, HTMLImageElement | null>(entries);
    animImageMapRef.current = map;
    return map;
  };

  const drawAnimaticFrame = (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    elapsedSec: number,
    imgMap: Map<string, HTMLImageElement | null>,
  ) => {
    if (motionTimeline.slides.length === 0) {
      ctx.fillStyle = "#080a0f";
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const { offFrom, offTo } = ensureOffscreenCanvases();
    drawMotionFrame({
      ctx,
      offFrom,
      offTo,
      imageMap: imgMap,
      timeline: motionTimeline,
      elapsedSec,
      showBadge: showPanelBadgeRef.current,
      showSubtitles: true,
      showProgress: showProgressBarRef.current,
      showHeader: showHeaderRef.current,
      showPins: showPinsRef.current,
      header: showHeaderRef.current
        ? { eyebrow: "NMCGEN STUDIO · MOTION STORYBOARD", title: project.name || "nmcGen" }
        : null,
      cinemaLook: cinemaLookRef.current,
      depthParallax: depthParallaxRef.current,
      parallaxRenderer: cinemaLookRef.current === "showcase" ? null : ensureParallaxRenderer(),
    });

    const totalDur = motionTimeline.totalDuration;
    const t = Math.max(0, Math.min(elapsedSec, Math.max(0, totalDur - 0.001)));
    const smoothStep = (p: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, p)));

    // Live animated atmosphere particles (rain / golden bokeh / twilight mist / snow)
    drawAnimaticAtmosphere(ctx, w, h, t, animAtmosphereRef.current);

    // Optional Cinema Opening Title Card (first 3.2s)
    if (showTitleCardRef.current && totalDur >= 3.2 && t < 3.2) {
      let cardAlpha = 1;
      if (t < 0.8) cardAlpha = smoothStep(Math.max(0, (t - 0.12) / 0.68));
      else if (t > 2.4) cardAlpha = 1 - smoothStep((t - 2.4) / 0.8);
      if (cardAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = cardAlpha;
        const bandGrad = ctx.createLinearGradient(0, h * 0.28, 0, h * 0.68);
        bandGrad.addColorStop(0, "rgba(7, 10, 18, 0)");
        bandGrad.addColorStop(0.5, "rgba(7, 10, 18, 0.65)");
        bandGrad.addColorStop(1, "rgba(7, 10, 18, 0)");
        ctx.fillStyle = bandGrad;
        ctx.fillRect(0, h * 0.28, w, h * 0.4);

        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const kickerSize = Math.max(14, Math.round(Math.min(w, h) * 0.022));
        ctx.font = `700 ${kickerSize}px "Bahnschrift", "Segoe UI", sans-serif`;
        ctx.fillStyle = "#f2be6b";
        ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
        ctx.shadowBlur = 12;
        ctx.fillText("NMCGEN CINEMA STORYBOARD", w / 2, h * 0.43);

        const titleSize = Math.max(28, Math.round(Math.min(w, h) * 0.064));
        ctx.font = `700 ${titleSize}px Georgia, "Times New Roman", serif`;
        ctx.fillStyle = "#ffffff";
        const titleWords = (project.name || "Proyek nmcGen").trim().split(/\s+/);
        const titleLines: string[] = [];
        let tLine = "";
        for (const wd of titleWords) {
          const cand = tLine ? `${tLine} ${wd}` : wd;
          if (ctx.measureText(cand).width > w * 0.82 && tLine) {
            titleLines.push(tLine);
            tLine = wd;
          } else {
            tLine = cand;
          }
        }
        if (tLine) titleLines.push(tLine);
        const lineStep = Math.round(titleSize * 1.18);
        titleLines.slice(0, 2).forEach((ln, li) => {
          ctx.fillText(ln, w / 2, h * 0.51 + li * lineStep);
        });
        ctx.restore();
      }
    }

    // Smooth film fade-in / fade-out (skipped in crisp Showcase mode to match demo_generated.mp4)
    if (cinemaLookRef.current !== "showcase") {
      const fadeInDur = Math.min(0.6, totalDur * 0.14);
      const fadeOutDur = Math.min(0.85, totalDur * 0.18);
      let blackAlpha = 0;
      if (t < fadeInDur) blackAlpha = 1 - t / fadeInDur;
      else if (totalDur - t < fadeOutDur) blackAlpha = 1 - (totalDur - t) / fadeOutDur;
      if (blackAlpha > 0.005) {
        ctx.fillStyle = `rgba(4, 6, 10, ${Math.max(0, Math.min(1, blackAlpha)).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }
    }
  };

  // Draw static preview whenever entering tab or tweaking settings (supports both Story3D and Panel Motion)
  useEffect(() => {
    if (engineTab !== "animatic" || !activeCanRender || animPlaying || animRecording) return;
    let active = true;
    if (localRenderMode === "story3d") {
      void ensureStory3DStage().then((stage) => {
        if (!active || !stage || !canvasRef.current) return;
        const ctx = canvasRef.current.getContext("2d");
        if (!ctx) return;
        const previewSec =
          animElapsedSec > 0
            ? Math.min(animElapsedSec, Math.max(0, story3dSpec.duration - 0.01))
            : Math.min(story3dSpec.duration * 0.2, 1.4);
        drawStory3DFrameToCtx(ctx, previewSec);
      });
      return () => {
        active = false;
      };
    }
    void loadAnimaticImages().then((imgMap) => {
      if (!active || !canvasRef.current) return;
      const ctx = canvasRef.current.getContext("2d");
      if (!ctx) return;
      const previewSec =
        animElapsedSec > 0
          ? Math.min(animElapsedSec, Math.max(0, motionTimeline.totalDuration - 0.01))
          : Math.min(motionTimeline.totalDuration * 0.35, 1.15);
      drawAnimaticFrame(ctx, canvasRef.current.width, canvasRef.current.height, previewSec, imgMap);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineTab, localRenderMode, story3dSpecKey, motionTimeline, sb.aspectRatio, animAtmosphere, cinemaLook, depthParallax, showHeader, showPins, showTitleCard, showPanelBadge, showProgressBar]);

  const stopAnimatic = () => {
    if (animRafRef.current) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    if (bgmAudioRef.current) {
      bgmAudioRef.current.pause();
      bgmAudioRef.current.currentTime = 0;
    }
    if (scoreCtrlRef.current) {
      scoreCtrlRef.current.stop();
      scoreCtrlRef.current = null;
    }
    if (animAudioCtxRef.current) {
      void animAudioCtxRef.current.close().catch(() => {});
      animAudioCtxRef.current = null;
    }
    lastSpokenPanelIdxRef.current = -1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setAnimPlaying(false);
  };

  const handleScrubPreview = (nextSec: number) => {
    if (animPlaying || animRecording) stopAnimatic();
    setAnimElapsedSec(nextSec);
    setAnimProgress(activeTotalDuration > 0 ? (nextSec / activeTotalDuration) * 100 : 0);
    if (!canvasRef.current) return;
    const ctx = canvasRef.current.getContext("2d");
    if (!ctx) return;
    if (localRenderMode === "story3d") {
      drawStory3DFrameToCtx(ctx, nextSec);
    } else {
      drawAnimaticFrame(ctx, canvasRef.current.width, canvasRef.current.height, nextSec, animImageMapRef.current);
    }
  };

  const runAnimaticPlayback = async (recordVideo: boolean) => {
    if (!canvasRef.current || !activeCanRender) return;
    stopAnimatic();
    setGlobalError("");
    const is3d = localRenderModeRef.current === "story3d";
    const imgMap = is3d ? new Map<string, HTMLImageElement | null>() : await loadAnimaticImages();
    if (is3d) {
      const stage = await ensureStory3DStage();
      if (!stage) {
        setGlobalError("Gagal menginisialisasi WebGL Three.js untuk pratinjau 3D.");
        return;
      }
    }
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const totalDur = is3d ? story3dSpec.duration : motionTimeline.totalDuration;
    const activeScore: AnimaticScorePreset = is3d
      ? story3dSpec.mood === "horror"
        ? "horror_drone"
        : story3dSpec.mood === "studio"
          ? "studio_showcase"
          : "cinematic_pad"
      : animScore;
    let recorder: MediaRecorder | null = null;
    let audioCtx: AudioContext | null = null;
    const chunks: BlobPart[] = [];
    const { mimeType, ext } = pickBrowserVideoMime();

    let audioEl: HTMLAudioElement | null = null;
    if (bgmUrl) {
      audioEl = new Audio(bgmUrl);
      audioEl.loop = true;
      audioEl.volume = bgmVolume;
      bgmAudioRef.current = audioEl;
    }

    const useBuiltInScore = !audioEl && activeScore !== "none";
    let mediaAudioDest: MediaStreamAudioDestinationNode | null = null;

    if (recordVideo) {
      if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
        setGlobalError("Browser ini tidak mendukung perekaman video langsung.");
        return;
      }
      const videoStream = canvas.captureStream(30);
      let combinedStream: MediaStream = videoStream;

      if (audioEl || useBuiltInScore) {
        audioCtx = new AudioContext();
        await audioCtx.resume().catch(() => {});
        animAudioCtxRef.current = audioCtx;
        mediaAudioDest = audioCtx.createMediaStreamDestination();

        if (audioEl) {
          const src = audioCtx.createMediaElementSource(audioEl);
          const gain = audioCtx.createGain();
          gain.gain.value = bgmVolume;
          src.connect(gain);
          gain.connect(mediaAudioDest);
          gain.connect(audioCtx.destination);
        } else if (useBuiltInScore) {
          scoreCtrlRef.current = startBuiltInAnimaticScore(
            audioCtx,
            [mediaAudioDest, audioCtx.destination],
            activeScore,
            totalDur,
            bgmVolume,
          );
        }

        combinedStream = new MediaStream([
          ...videoStream.getVideoTracks(),
          ...mediaAudioDest.stream.getAudioTracks(),
        ]);
      }

      recorder = new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 8_000_000 });
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      const scoreMeta = ANIMATIC_SCORES.find((s) => s.value === activeScore);
      const audioLabel = bgmName ? " + Musik" : useBuiltInScore ? ` + ${scoreMeta?.label.split(" (")[0] || "Musik"}` : "";
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: ext === "mp4" ? "video/mp4" : "video/webm" });
        const safeName =
          (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen") +
          `-${is3d ? "3d" : "cinema"}-1080p.${ext}`;
        downloadBlob(blob, safeName);
        setAnimRecording(false);
        if (scoreCtrlRef.current) {
          scoreCtrlRef.current.stop();
          scoreCtrlRef.current = null;
        }
        if (audioCtx) {
          void audioCtx.close().catch(() => {});
          if (animAudioCtxRef.current === audioCtx) animAudioCtxRef.current = null;
        }
        setGlobalNotice(
          `Video ${is3d ? "3D " : ""}1080p (${ext.toUpperCase()}, ${totalDur.toFixed(1)} dtk${audioLabel}) berhasil diunduh tanpa Veo/Flow!`,
        );
      };
      setAnimRecording(true);
      recorder.start();
    } else if (useBuiltInScore) {
      audioCtx = new AudioContext();
      await audioCtx.resume().catch(() => {});
      animAudioCtxRef.current = audioCtx;
      scoreCtrlRef.current = startBuiltInAnimaticScore(
        audioCtx,
        [audioCtx.destination],
        activeScore,
        totalDur,
        bgmVolume,
      );
    }

    if (audioEl) {
      void audioEl.play().catch(() => {});
    }

    lastSpokenPanelIdxRef.current = -1;
    setAnimPlaying(true);
    const startTs = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - startTs) / 1000;
      const clamped = Math.min(totalDur, elapsed);
      setAnimElapsedSec(clamped);
      setAnimProgress(totalDur > 0 ? Math.min(100, (clamped / totalDur) * 100) : 0);
      if (is3d) {
        drawStory3DFrameToCtx(ctx, clamped);
      } else {
        drawAnimaticFrame(ctx, canvas.width, canvas.height, clamped, imgMap);
      }

      if (!recordVideo && speakDialogueRef.current && typeof window !== "undefined" && "speechSynthesis" in window) {
        let curIdx = -1;
        let dlg = "";
        if (is3d) {
          const sh = story3dSpec.shots.find((s) => clamped >= s.start && clamped < s.end) ?? story3dSpec.shots[story3dSpec.shots.length - 1];
          curIdx = sh ? sh.index : -1;
          dlg = sh?.speech.spokenText || "";
        } else {
          const sampled = sampleMotionTimeline(motionTimeline, clamped);
          curIdx = sampled?.primary.index ?? 0;
          dlg = sampled?.primary.caption || "";
        }
        if (curIdx !== lastSpokenPanelIdxRef.current) {
          lastSpokenPanelIdxRef.current = curIdx;
          try {
            window.speechSynthesis.cancel();
            if (dlg) {
              const utter = new SpeechSynthesisUtterance(dlg);
              utter.lang = "id-ID";
              utter.rate = 0.96;
              window.speechSynthesis.speak(utter);
            }
          } catch {
            // ignore SpeechSynthesis errors
          }
        }
      }

      if (elapsed >= totalDur) {
        setAnimPlaying(false);
        animRafRef.current = null;
        if (audioEl) {
          audioEl.pause();
          audioEl.currentTime = 0;
        }
        if (recorder && recorder.state !== "inactive") {
          recorder.stop();
        } else {
          if (scoreCtrlRef.current) {
            scoreCtrlRef.current.stop();
            scoreCtrlRef.current = null;
          }
          if (audioCtx) {
            void audioCtx.close().catch(() => {});
            if (animAudioCtxRef.current === audioCtx) animAudioCtxRef.current = null;
          }
        }
        return;
      }
      animRafRef.current = requestAnimationFrame(tick);
    };
    animRafRef.current = requestAnimationFrame(tick);
  };

  // Render deterministic 1080p H.264/AAC MP4 via local Chrome Headless CDP + FFmpeg API route (Story3D or Panel Motion)
  const handleRenderLocalCdpMp4 = async () => {
    if (!activeCanRender) return;
    stopAnimatic();
    setLocalMp4Busy(true);
    setGlobalError("");
    const is3d = localRenderMode === "story3d";
    const targetW = is3d ? story3dSpec.width : motionTimeline.width;
    const targetH = is3d ? story3dSpec.height : motionTimeline.height;
    const targetDur = is3d ? story3dSpec.duration : motionTimeline.totalDuration;
    setGlobalNotice(
      is3d
        ? `Merender film animasi 3D (${story3dSpec.shots.length} babak · ${targetDur.toFixed(1)} dtk @ 30fps, ${targetW}x${targetH}) + narasi Indonesia + Foley via Three.js Chrome D3D11 + FFmpeg...`
        : `Merender ${motionTimeline.slides.length} panel (${targetDur.toFixed(1)} dtk @ 30fps, ${targetW}x${targetH}) memakai Chrome D3D11 + FFmpeg lokal...`,
    );

    try {
      let audioDataUrl: string | undefined;
      let audioExt: string | undefined;
      if (bgmFileRef.current) {
        const f = bgmFileRef.current;
        audioExt = f.name.split(".").pop() || "mp3";
        audioDataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Gagal membaca file audio kustom."));
          reader.readAsDataURL(f);
        });
      }

      const payload = is3d
        ? {
            engine: "story3d" as const,
            spec: {
              ...story3dSpec,
              customAudioFile: audioDataUrl ? `bgm.${audioExt || "mp3"}` : null,
            },
            audioDataUrl,
            audioExt,
            enableTts: story3dNarrator !== "none" || story3dSpec.shots.some((s) => s.speech.kind === "dialogue"),
          }
        : {
            engine: "motion" as const,
            spec: buildLocalCdpStoryboardSpec(
              project,
              motionTimeline,
              motionOptions,
              audioDataUrl ? `bgm.${audioExt || "mp3"}` : null,
            ),
            images: motionTimeline.slides.map((s) => ({ fileName: s.fileName, dataUrl: s.imageUrl })),
            audioDataUrl,
            audioExt,
          };

      const res = await fetch("/api/render/local", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errJson.error || `Render MP4 lokal gagal (${res.status}).`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      blobUrlsRef.current.push(url);
      setLocalMp4Blob(blob);
      setLocalMp4Url(url);

      const metaHeader = res.headers.get("X-Nmcgen-Render-Meta");
      let metaText = `${targetW}x${targetH} · ${targetDur.toFixed(1)} dtk`;
      if (metaHeader) {
        try {
          const m = JSON.parse(metaHeader) as {
            width?: number;
            height?: number;
            fps?: number;
            durationSec?: number;
            renderSec?: number;
          };
          metaText = `${m.width || targetW}x${m.height || targetH} @ ${m.fps || 30}fps · ${m.durationSec ?? targetDur.toFixed(1)} dtk (selesai ${m.renderSec ?? "?"} dtk)`;
        } catch {
          // ignore
        }
      }
      setLocalMp4Meta(metaText);
      setGlobalNotice(`Render MP4 ${is3d ? "3D " : ""}1080p lokal selesai! (${metaText}).`);
    } catch (err) {
      setGlobalError(`Render MP4 lokal gagal: ${(err as Error).message}`);
    } finally {
      setLocalMp4Busy(false);
    }
  };

  // Download self-contained local Chrome CDP + FFmpeg render pack (.zip) usable even from Cloudflare Web deploy
  const handleDownloadLocalRenderPackZip = async () => {
    if (!activeCanRender) return;
    setLocalPackBusy(true);
    setGlobalError("");
    try {
      const slugBase =
        project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen";
      if (localRenderMode === "story3d") {
        const [pyRes, rtRes, coreRes, modRes] = await Promise.all([
          fetch("/scripts/render_story3d_cdp.py"),
          fetch("/scripts/story3d_runtime.mjs"),
          fetch("/vendor/three/three.core.js"),
          fetch("/vendor/three/three.module.js"),
        ]);
        if (!pyRes.ok || !rtRes.ok || !coreRes.ok || !modRes.ok) {
          throw new Error("Gagal mengambil aset runtime Story3D (skrip / Three.js offline).");
        }
        const [renderPyText, runtimeJsText, coreBuf, modBuf] = await Promise.all([
          pyRes.text(),
          rtRes.text(),
          coreRes.arrayBuffer(),
          modRes.arrayBuffer(),
        ]);
        const bytes = buildStory3DRenderPackZip({
          spec: story3dSpec,
          renderPyText,
          runtimeJsText,
          threeCoreBytes: new Uint8Array(coreBuf),
          threeModuleBytes: new Uint8Array(modBuf),
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        downloadBlob(new Blob([copy], { type: "application/zip" }), `${slugBase}-story3d-pack.zip`);
        setGlobalNotice(
          `Paket Render 3D Lokal (${story3dSpec.shots.length} babak + Three.js offline + Neural TTS Indonesia + render_3d_mp4.bat) berhasil diunduh.`,
        );
      } else {
        const scriptRes = await fetch("/scripts/render_motion_cdp.py");
        if (!scriptRes.ok) {
          throw new Error("Gagal mengambil skrip render_motion_cdp.py.");
        }
        const renderScriptText = await scriptRes.text();
        const bytes = buildLocalMotionRenderPackZip({
          project,
          timeline: motionTimeline,
          options: motionOptions,
          renderScriptText,
        });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        downloadBlob(new Blob([copy], { type: "application/zip" }), `${slugBase}-render-mp4-pack.zip`);
        setGlobalNotice(
          `Paket Render MP4 Lokal (${motionTimeline.slides.length} panel + render_motion_cdp.py + render_mp4.bat) berhasil diunduh.`,
        );
      }
    } catch (err) {
      setGlobalError(`Gagal membuat paket ZIP render lokal: ${(err as Error).message}`);
    } finally {
      setLocalPackBusy(false);
    }
  };

  const canvasW = localRenderMode === "story3d" ? story3dSpec.width : motionTimeline.width;
  const canvasH = localRenderMode === "story3d" ? story3dSpec.height : motionTimeline.height;

  return (
    <div className="stepContainer">
      <div className="stepIntroRow">
        <div>
          <span className="stepKicker mono">TAHAP 4 DARI 4</span>
          <h2 className="stepTitle">Buat Video</h2>
          <p className="stepSubtitle">
            {mode === "ingredients" ? (
              <>
                Mode <strong>Flow Ingredients</strong> aktif: ubah <strong>{plans.length} segmen</strong> langsung
                menjadi video memakai <strong>{usedRenderedPanelCount} gambar aset ACC</strong> (0 gambar panel
                dibutuhkan).
              </>
            ) : (
              <>
                Pilih cara paling nyaman untuk mengubah <strong>{plans.length} klip</strong> ({renderedFrames.length}{" "}
                panel bergambar) menjadi video.
              </>
            )}
          </p>
        </div>

        <div className="actionGroup">
          <button type="button" className="btn btnSm" onClick={onBackToStoryboard}>
            Kembali ke Storyboard
          </button>
        </div>
      </div>

      {globalError ? (
        <div className="alertBox" data-tone="error" role="alert">
          {globalError}
        </div>
      ) : null}
      {globalNotice ? (
        <div className="alertBox" data-tone="ok" role="status">
          {globalNotice}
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

      {orderedFrames.length === 0 && segments.length === 0 && !sb.idea.trim() ? (
        <div className="emptyPanel">
          <h3>Belum ada naskah atau panel storyboard untuk dibuat video</h3>
          <p>Buat minimal 1 segmen cerita atau panel di Tahap 1 sampai 3 terlebih dahulu.</p>
          <button type="button" className="btn btnPrimary btnLg" onClick={onBackToStoryboard}>
            Buka Tahap 3: Storyboard
          </button>
        </div>
      ) : (
        <>
          {/* Engine Mode Tabs: Local Cinema Motion Renderer first (zero Veo/Flow) */}
          <div className="animateEngineBar" role="tablist" aria-label="Pilih cara pembuatan video">
            <button
              type="button"
              role="tab"
              aria-selected={engineTab === "animatic"}
              className="animateEngineTab"
              data-active={engineTab === "animatic"}
              onClick={() => selectEngineTab("animatic")}
            >
              <div className="animateEngineTop">
                <strong>Mesin Render 3D &amp; Lokal (0 Kredit)</strong>
                <span className="metaTag mono" data-tone="ok">
                  {localCdpReady ? "3D + Narasi ID Siap" : "Tanpa Veo/Flow"}
                </span>
              </div>
              <span>Render animasi 3D penuh (Three.js + Narasi ID + Lip-Sync Dialog + Foley) atau mode Panel Gambar.</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={engineTab === "handoff"}
              className="animateEngineTab"
              data-active={engineTab === "handoff"}
              onClick={() => selectEngineTab("handoff")}
            >
              <div className="animateEngineTop">
                <strong>Google Flow</strong>
                <span
                  className="metaTag mono"
                  data-tone={flowBridgePing?.flowTabConnected || watchFolderName ? "ok" : undefined}
                >
                  {flowBridgePing?.flowTabConnected
                    ? "Bridge Aktif"
                    : watchFolderName
                      ? "Pantau Aktif"
                      : `${readyClips.length}/${plans.length} video`}
                </span>
              </div>
              <span>Render video AI otomatis lewat ekstensi Google Flow (tanpa API key) atau pasang MP4 manual.</span>
            </button>
          </div>

          {/* Visible Video Clip Mode & Asset/Panel Usage Bar */}
          {engineTab !== "animatic" ? (
            <section className="panelCard animateConfigBar" aria-label="Pola klip dan pengaturan video">
              <div className="animateConfigGroup">
                <span className="fieldLabel">Pola Klip:</span>
                <div className="segToggle" role="group" aria-label="Pola klip video">
                  <button
                    type="button"
                    className="segBtn"
                    aria-selected={mode === "ingredients"}
                    disabled={flowBridgeQueueRunning}
                    title="Paling hemat gambar! Pakai 1–3 gambar aset ACC langsung ke Google Flow Ingredients to Video (0 gambar panel dibutuhkan)"
                    onClick={() => {
                      setMode("ingredients");
                      setDurationSec((d) => clampOmniDuration(d, "ingredients"));
                    }}
                  >
                    Flow Ingredients (Aset Saja · Hemat)
                  </button>
                  <button
                    type="button"
                    className="segBtn"
                    aria-selected={mode === "transition"}
                    disabled={flowBridgeQueueRunning}
                    title="Merangkai semua panel secara berurutan (P1→P2, P2→P3, dst.) agar tidak ada gambar yang terbuang"
                    onClick={() => {
                      setMode("transition");
                      setDurationSec((d) => clampOmniDuration(d, "transition"));
                    }}
                  >
                    Rantai Semua Panel (P1→P2→…)
                  </button>
                  <button
                    type="button"
                    className="segBtn"
                    aria-selected={mode === "panel"}
                    disabled={flowBridgeQueueRunning}
                    title="Setiap 1 gambar panel storyboard dijadikan 1 klip video tersendiri"
                    onClick={() => {
                      setMode("panel");
                      setDurationSec((d) => clampOmniDuration(d, "panel"));
                    }}
                  >
                    Tiap Panel 1 Klip ({renderedFrames.length || orderedFrames.length})
                  </button>
                  <button
                    type="button"
                    className="segBtn"
                    aria-selected={mode === "segment"}
                    disabled={flowBridgeQueueRunning}
                    title="Mode hemat kredit: hanya memakai Panel Awal & Akhir tiap segmen"
                    onClick={() => {
                      setMode("segment");
                      setDurationSec((d) => clampOmniDuration(d, "segment"));
                    }}
                  >
                    Hemat 1 Klip/Segmen ({segments.length})
                  </button>
                </div>
                <span
                  className="statusBadge"
                  data-tone={
                    mode === "ingredients"
                      ? usedRenderedPanelCount > 0
                        ? "ok"
                        : "warn"
                      : renderedFrames.length > 0 && usedRenderedPanelCount >= renderedFrames.length
                        ? "ok"
                        : renderedFrames.length > 0
                          ? "warn"
                          : undefined
                  }
                >
                  {mode === "ingredients"
                    ? `Mode Ingredients · ${usedRenderedPanelCount} aset ACC · ${plans.length} klip (0 panel)`
                    : renderedFrames.length > 0
                      ? `Memakai ${usedRenderedPanelCount}/${renderedFrames.length} gambar · ${plans.length} klip`
                      : `${plans.length} klip rencana`}
                </span>
              </div>

              <div className="actionGroup">
                <label className="inlineControl">
                  <span className="fieldLabel">Durasi/Klip:</span>
                  <select
                    className="select inputSm"
                    value={safeDuration}
                    disabled={flowBridgeQueueRunning}
                    onChange={(e) => setDurationSec(Number(e.target.value))}
                  >
                    {(mode === "panel" ? DURATION_OPTIONS_FULL : DURATION_OPTIONS_TRANSITION).map((sec) => (
                      <option key={sec} value={sec}>
                        {sec} detik
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inlineControl">
                  <span className="fieldLabel">Resolusi:</span>
                  <select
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
                </label>
              </div>
            </section>
          ) : null}

          {/* Shared Combined Movie Player when >= 1 clip video is attached or rendered */}
          {engineTab !== "animatic" && readyClips.length > 0 ? (
            <section className="panelCard omniReelCard">
              <div className="panelHead">
                <div className="metaInline">
                  <FilmIcon size={16} />
                  <h3>
                    Film Gabungan ({readyClips.length}/{plans.length} Klip Siap)
                  </h3>
                </div>
                <div className="actionGroup">
                  <span className="metaTag mono">
                    Klip {Math.min(playlistIdx + 1, readyClips.length)} / {readyClips.length}
                  </span>
                  {readyClips.length >= 2 ? (
                    <button
                      type="button"
                      className="btn btnPrimary btnSm"
                      disabled={mergingClips}
                      onClick={() => void handleMergeReadyClips()}
                      title="Gabungkan semua klip siap beserta suaranya jadi 1 berkas video WebM"
                    >
                      <DownloadIcon size={13} />
                      <span>
                        {mergingClips ? "Menggabungkan..." : `Gabung & Unduh 1 Video (${readyClips.length} Klip)`}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="omniReelStage">
                <video
                  key={readyClips[Math.min(playlistIdx, readyClips.length - 1)]?.state.blobUrl}
                  src={readyClips[Math.min(playlistIdx, readyClips.length - 1)]?.state.blobUrl}
                  controls
                  playsInline
                  className="omniVideoPlayer"
                  onEnded={() => {
                    if (playlistIdx + 1 < readyClips.length) {
                      setPlaylistIdx(playlistIdx + 1);
                    }
                  }}
                />
              </div>

              <div className="actionGroup">
                {readyClips.map((item, i) => (
                  <button
                    key={item.plan.id}
                    type="button"
                    className={i === Math.min(playlistIdx, readyClips.length - 1) ? "btn btnPrimary btnSm" : "btn btnSm"}
                    onClick={() => setPlaylistIdx(i)}
                  >
                    Klip {i + 1}: {item.plan.label.slice(0, 28)}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {/* =============================================================== */}
          {/* TAB 1: GOOGLE FLOW (SIMPLE MAIN VIEW + COLLAPSIBLE ADVANCED)    */}
          {/* =============================================================== */}
          {engineTab === "handoff" ? (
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
                  <div>
                    <strong>Kembali dari Google Flow: Pasang MP4 untuk {waitingFlowPlan.label}</strong>
                    <p className="fieldHint" style={{ margin: "3px 0 0" }}>
                      Klik tombol di kanan untuk memilih MP4 hasil unduhan (atau seret file / tekan Ctrl+V).
                    </p>
                  </div>
                  <div className="actionGroup">
                    <button
                      type="button"
                      className="btn btnOk"
                      onClick={() => triggerSingleVideoPicker(waitingFlowPlan.id)}
                    >
                      <UploadIcon size={14} />
                      <span>Pasang MP4 {waitingFlowPlan.label.split(":")[0]}</span>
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

              {/* Direct Automatic Google Flow Chrome Extension Bridge Card */}
              <section className="panelCard omniKeyCard">
                <div className="panelHead">
                  <div className="metaInline">
                    <h3>Render Otomatis via Ekstensi Google Flow</h3>
                    <span
                      className="statusBadge"
                      data-tone={
                        flowBridgePing?.ok && flowBridgePing.flowTabConnected
                          ? "ok"
                          : flowBridgePing
                            ? "warn"
                            : undefined
                      }
                    >
                      {checkingFlowBridge
                        ? "Memeriksa..."
                        : flowBridgePing?.ok && flowBridgePing.flowTabConnected
                          ? "Tab Flow Siap (Tanpa API Key)"
                          : flowBridgePing?.ok
                            ? "Tab Flow Belum Terbuka"
                            : "Ekstensi Belum Terhubung"}
                    </span>
                  </div>

                  <div className="actionGroup">
                    <button
                      type="button"
                      className="btn btnSm"
                      disabled={checkingFlowBridge || flowBridgeQueueRunning}
                      onClick={() => void handleCheckFlowBridge({ silent: false })}
                    >
                      <RefreshIcon size={13} />
                      <span>Cek Tab Flow</span>
                    </button>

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
                        <span>Render Semua di Flow ({plans.length})</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btnSm"
                      onClick={() => batchVideoInputRef.current?.click()}
                      title="Pilih beberapa berkas MP4 hasil Google Flow sekaligus untuk dipasang berurutan"
                    >
                      <UploadIcon size={13} />
                      <span>Unggah Banyak MP4</span>
                    </button>
                  </div>
                </div>
                <p className="fieldHint" style={{ margin: 0 }}>
                  {mode === "ingredients" ? (
                    <>
                      Otomatis beralih ke mode <strong>Video (Veo · Ingredients to Video · 1–3 Aset · x1)</strong>,
                      upload aset 1x lalu ganti prompt per segmen, fokus ke tab{" "}
                      <code>https://labs.google/fx/tools/flow</code> 1x lewat ekstensi <strong>v2.7.0</strong>, lalu
                      menarik MP4 hasilnya langsung ke nmcGen.
                    </>
                  ) : (
                    <>
                      Otomatis beralih ke mode <strong>Video (Veo · Frames to Video · x1)</strong>, fokus ke tab{" "}
                      <code>https://labs.google/fx/tools/flow</code> 1x tanpa bolak-balik tab lewat ekstensi{" "}
                      <strong>v2.7.0</strong>, lalu menarik MP4 hasilnya langsung ke nmcGen.
                    </>
                  )}
                </p>
              </section>

              {/* Clean Per-Clip Cards (2 primary buttons per card) */}
              <div className="omniClipGrid">
                {plans.map((plan, idx) => {
                  const st = clipStates[plan.id];
                  const isWaiting = waitingFlowPlanId === plan.id && !st?.blobUrl;
                  const isBusyFlowClip = st?.status === "processing" || st?.status === "queued";
                  const cliCmd = buildFlowConnectorCliCommand(plan, {
                    index: idx + 1,
                    folderSlug: flowFolderSlug,
                    model: flowModel,
                    wait: true,
                  });
                  const cliCopyKey = `cli-${plan.id}`;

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
                        <div className="metaInline">
                          <span className="frameIndexPill mono">KLIP {String(idx + 1).padStart(2, "0")}</span>
                          <strong>{plan.label}</strong>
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
                              ? "Mengantre"
                              : st?.blobUrl
                                ? "Terpasang"
                                : st?.status === "error"
                                  ? "Gagal"
                                  : isWaiting
                                    ? "Menunggu MP4..."
                                    : `${plan.durationSec} dtk`}
                        </span>
                      </div>

                      {plan.images.length > 0 ? (
                        <div className="omniThumbRow">
                          {plan.images.map((im, i) => (
                            <div key={`${plan.id}-im-${i}`} className="omniThumbItem" title={im.label}>
                              <img src={im.dataUrl} alt={im.label} width={78} height={48} />
                              <span className="mono">
                                {plan.mode === "ingredients"
                                  ? `ASET ${i + 1}`
                                  : plan.images.length === 2
                                    ? i === 0
                                      ? "AWAL"
                                      : "AKHIR"
                                    : `#${i + 1}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="fieldHint" style={{ margin: 0 }}>
                          {plan.mode === "ingredients"
                            ? "Belum ada gambar aset ACC. Generate atau unggah 1–3 gambar karakter/lokasi di Tahap 2 terlebih dahulu."
                            : "Belum ada gambar panel di klip ini. Buat gambar di Tahap 3 terlebih dahulu."}
                        </p>
                      )}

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

                      {/* Primary Automatic Flow Bridge Action + Manual Fallback */}
                      <div className="actionGroup">
                        <button
                          type="button"
                          className={st?.blobUrl ? "btn btnSm" : "btn btnPrimary btnSm"}
                          disabled={isBusyFlowClip || flowBridgeQueueRunning}
                          onClick={() => void runFlowExtensionClipJob(plan)}
                          title={
                            plan.mode === "ingredients"
                              ? "Kirim otomatis 1–3 gambar aset (Ingredients to Video) + prompt ke tab Google Flow via ekstensi dan pasang MP4 hasilnya"
                              : "Kirim otomatis Frame Awal & Akhir + prompt ke tab Google Flow via ekstensi dan pasang MP4 hasilnya"
                          }
                        >
                          {st?.blobUrl ? <RefreshIcon size={13} /> : <PlayIcon size={13} />}
                          <span>{st?.blobUrl ? "Render Ulang (Flow)" : "Render Otomatis (Flow)"}</span>
                        </button>

                        <button
                          type="button"
                          className="btn btnSm"
                          onClick={() => void handleLaunchFlowForClip(plan)}
                          title={
                            plan.mode === "ingredients"
                              ? "Mode manual: salin prompt, unduh gambar aset Ingredients, lalu buka Google Flow"
                              : "Mode manual: salin prompt, unduh Frame Awal & Akhir, lalu buka Google Flow"
                          }
                        >
                          <ExternalLinkIcon size={13} />
                          <span>Buka Flow Manual</span>
                        </button>

                        <button
                          type="button"
                          className={isWaiting ? "btn btnOk btnSm" : "btn btnSm"}
                          onClick={() => triggerSingleVideoPicker(plan.id)}
                          title="Pilih berkas MP4 hasil unduhan untuk ditempel ke klip ini"
                        >
                          <UploadIcon size={13} />
                          <span>{st?.blobUrl ? "Ganti MP4" : "Pasang MP4"}</span>
                        </button>
                      </div>

                      {/* Embedded Video Player when MP4 is attached */}
                      {st?.blobUrl ? (
                        <div className="omniClipVideoBox">
                          <video src={st.blobUrl} controls playsInline className="omniVideoPlayer" />
                          <div className="actionGroup" style={{ justifyContent: "space-between" }}>
                            <span className="fieldHint mono">
                              {st.filename || `${plan.id}.mp4`} · Tersimpan lokal
                            </span>
                            <div className="actionGroup">
                              <button
                                type="button"
                                className="btn btnSm"
                                onClick={() => {
                                  if (!st.blob) return;
                                  const slug =
                                    project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
                                    "nmcgen";
                                  downloadBlob(st.blob, `${slug}-klip-${String(idx + 1).padStart(2, "0")}.mp4`);
                                }}
                              >
                                <DownloadIcon size={13} />
                                <span>Unduh</span>
                              </button>
                              <button
                                type="button"
                                className="btn btnGhost btnSm"
                                aria-label={`Lepas video ${plan.label}`}
                                onClick={() => void handleRemoveClipVideo(plan)}
                                title="Lepas video dari klip ini"
                              >
                                <TrashIcon size={13} />
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}

                      {/* Collapsible Secondary Tools per Clip */}
                      <details className="subtleDetails">
                        <summary>Lainnya (Prompt, Frame, CLI)</summary>
                        <div className="subtleDetailsBody">
                          <div className="actionGroup">
                            {plan.images.length > 0 ? (
                              <button
                                type="button"
                                className="btn btnSm"
                                onClick={() => void handleSaveFramesForPlan(plan)}
                              >
                                <DownloadIcon size={13} />
                                <span>Unduh Frame</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btnSm"
                              onClick={() => void handleCopyText(plan.prompt, plan.id)}
                            >
                              {copyFeedback === plan.id ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                              <span>{copyFeedback === plan.id ? "Tersalin" : "Salin Prompt"}</span>
                            </button>
                            <button
                              type="button"
                              className="btn btnGhost btnSm"
                              onClick={() => void handleCopyText(cliCmd, cliCopyKey)}
                              title={`Salin perintah Flow Connector CLI untuk Klip ${idx + 1}`}
                            >
                              {copyFeedback === cliCopyKey ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                              <span>{copyFeedback === cliCopyKey ? "CLI Tersalin" : "Salin CLI Flow"}</span>
                            </button>
                          </div>

                          <textarea
                            aria-label={`Prompt video untuk ${plan.label}`}
                            className="textarea omniPromptBox"
                            value={plan.prompt}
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

              {/* Collapsed Advanced Automation & Power Tools (100% preserved, hidden by default) */}
              <details className="subtleDetails animateAdvancedDetails">
                <summary className="animateDetailsSummary">
                  <span>Opsi Lanjutan: Otomatisasi Flow Connector, Pantau Downloads &amp; Tautan</span>
                  {watchFolderName ? (
                    <span className="statusBadge mono" data-tone="ok">
                      Pantau Aktif: {watchFolderName}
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
          ) : null}

          {/* =============================================================== */}
          {/* TAB 1: CINEMA ANIMATIC + LOCAL CHROME CDP/FFMPEG MP4 ENGINE     */}
          {/* =============================================================== */}
          {engineTab === "animatic" ? (
            <section className="panelCard animaticCard">
              <div className="panelHead">
                <div>
                  <h3>
                    {localRenderMode === "story3d"
                      ? `Mesin Animasi 3D Penuh (${story3dSpec.shots.length} Adegan · ${story3dSpec.duration.toFixed(1)} dtk · ${canvasW}×${canvasH})`
                      : `Mesin Render Panel Gambar (${motionTimeline.slides.length} Panel · ${motionTimeline.totalDuration.toFixed(1)} dtk · ${canvasW}×${canvasH})`}
                  </h3>
                  <p className="fieldHint">
                    {localRenderMode === "story3d"
                      ? "Animasi 3D Three.js dinamis menyesuaikan genre, lokasi, latar, pencahayaan, dan alur cerita proyek ini (studio, ruangan, kafe/toko, aula sejarah, jalan siang, hutan, hingga malam) + narasi ID & lip-sync."
                      : `Render langsung dari SEMUA ${motionTimeline.slides.length} panel gambar storyboard bergaya Showcase Motion atau Sinematik 2.5D tanpa membuang satu panel pun.`}
                  </p>
                </div>

                <div className="actionGroup">
                  <div className="segToggle" role="group" aria-label="Pilih jenis mesin render lokal">
                    <button
                      type="button"
                      className="segBtn"
                      aria-selected={localRenderMode === "story3d"}
                      disabled={animPlaying || animRecording || localMp4Busy}
                      onClick={() => {
                        setLocalRenderMode("story3d");
                        setAnimElapsedSec(0);
                        setAnimProgress(0);
                      }}
                    >
                      Animasi 3D Penuh (Sesuai Tema)
                    </button>
                    <button
                      type="button"
                      className="segBtn"
                      aria-selected={localRenderMode === "panel-motion"}
                      disabled={animPlaying || animRecording || localMp4Busy}
                      onClick={() => {
                        setLocalRenderMode("panel-motion");
                        setAnimElapsedSec(0);
                        setAnimProgress(0);
                      }}
                    >
                      Panel Storyboard (Semua {motionTimeline.slides.length} Gambar)
                    </button>
                  </div>

                  <label className="inlineControl">
                    <span className="fieldLabel">Durasi/Adegan:</span>
                    <select
                      className="select inputSm"
                      value={secPerPanel}
                      disabled={animPlaying || animRecording || localMp4Busy}
                      onChange={(e) => setSecPerPanel(Number(e.target.value))}
                    >
                      <option value={2.5}>2,5 dtk (Cepat)</option>
                      <option value={3.5}>3,5 dtk (Standar)</option>
                      <option value={4.5}>4,5 dtk (Sinematik)</option>
                      <option value={6}>6,0 dtk (Santai)</option>
                    </select>
                  </label>
                </div>
              </div>

              {localRenderMode === "story3d" ? (
                <>
                  <div className="anchorSummaryBar" style={{ marginBottom: 10 }}>
                    <div style={{ minWidth: 200, flex: "1 1 260px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span className="statusBadge mono" data-tone={lockedAnchorAssets.length > 0 ? "ok" : "warn"}>
                          {lockedAnchorAssets.length > 0 ? "KARAKTER ANCHOR 3D" : "TOKOH 3D OTOMATIS"}
                        </span>
                        <strong>
                          {lockedAnchorAssets.length > 0
                            ? lockedAnchorAssets.map((a) => a.name).join(", ")
                            : story3dSpec.cast[0]?.name || "Tokoh Utama"}
                        </strong>
                      </div>
                      <p className="fieldHint" style={{ margin: "3px 0 0" }}>
                        {lockedAnchorAssets.length > 0
                          ? "Model 3D, warna pakaian, properti khas, dan suara dialog mengunci persis ke Karakter Anchor di atas."
                          : "Belum ada Karakter Anchor terkunci. Buat atau edit sekarang agar model 3D utama mengikuti desain pilihan Anda."}
                      </p>
                    </div>
                    <div className="actionGroup">
                      {primaryCharAsset ? (
                        <button
                          type="button"
                          className="btn btnSm"
                          disabled={animPlaying || animRecording || localMp4Busy}
                          onClick={() => {
                            setEditingAnchorAsset(primaryCharAsset);
                            setAnchorModalOpen(true);
                          }}
                        >
                          <EditIcon size={13} />
                          <span>Edit Anchor 3D</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn btnOk btnSm"
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onClick={() => {
                          setEditingAnchorAsset(null);
                          setAnchorModalOpen(true);
                        }}
                      >
                        <PlusIcon size={13} />
                        <span>Buat Karakter Anchor</span>
                      </button>
                    </div>
                  </div>

                  <div className="animaticControlGrid">
                    <label className="inlineControl">
                      <span className="fieldLabel">Cakupan:</span>
                      <select
                        className="select inputSm"
                        value={motionSegmentId}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => {
                          setMotionSegmentId(e.target.value);
                          setAnimElapsedSec(0);
                          setAnimProgress(0);
                        }}
                      >
                        <option value="all">Semua Babak ({story3dSpec.shots.length} adegan)</option>
                        {segments.map((seg) => (
                          <option key={seg.id} value={seg.id}>
                            Babak {String(seg.index).padStart(2, "0")}: {seg.title}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Suasana 3D:</span>
                      <select
                        className="select inputSm"
                        value={story3dMood}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => setStory3dMood(e.target.value as Story3DMood | "auto")}
                      >
                        {STORY3D_MOOD_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Cuaca 3D:</span>
                      <select
                        className="select inputSm"
                        value={story3dWeather}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => setStory3dWeather(e.target.value as Story3DWeather)}
                      >
                        {STORY3D_WEATHER_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Suara Narator:</span>
                      <select
                        className="select inputSm"
                        value={story3dNarrator}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => setStory3dNarrator(e.target.value as Story3DNarratorVoice)}
                      >
                        {STORY3D_NARRATOR_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Per-shot Narration vs Character Dialogue Lip-Sync control */}
                  <details className="subtleDetails animateCompactDetails">
                    <summary className="animateDetailsSummary">
                      <span>Atur Narasi vs Dialog Lip-Sync Karakter ({story3dSpec.shots.length} Adegan · {story3dSpec.cast.length} Tokoh 3D)</span>
                      <span className="metaTag mono">
                        {story3dSpec.shots.filter((s) => s.speech.kind === "narration").length} Narasi ·{" "}
                        {story3dSpec.shots.filter((s) => s.speech.kind === "dialogue").length} Dialog
                      </span>
                    </summary>
                    <div className="subtleDetailsBody" style={{ display: "grid", gap: 8 }}>
                      <p className="fieldHint" style={{ margin: 0 }}>
                        Baris <strong>Narasi</strong> hanya dibacakan narator dengan mulut karakter diam. Baris{" "}
                        <strong>Dialog</strong> diucapkan tokoh terkait dan menggerakkan lip-sync mulut 3D-nya.
                      </p>
                      {story3dSpec.shots.map((sh) => (
                        <div
                          key={sh.id}
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: "6px 10px",
                            borderRadius: 8,
                            background: "rgba(255,255,255,0.03)",
                            border: "1px solid rgba(255,255,255,0.08)",
                          }}
                        >
                          <div style={{ minWidth: 200, flex: "1 1 260px" }}>
                            <strong style={{ fontSize: 12 }}>
                              #{String(sh.index + 1).padStart(2, "0")} · {sh.title}
                            </strong>
                            <div className="fieldHint" style={{ margin: "2px 0 0", fontSize: 11.5 }}>
                              {sh.speech.text ? sh.speech.text.slice(0, 88) : "(Tanpa teks)"}
                            </div>
                          </div>
                          <select
                            className="select inputSm"
                            aria-label={`Mode suara adegan ${sh.index + 1}`}
                            disabled={animRecording || localMp4Busy}
                            value={
                              sh.speech.kind === "dialogue"
                                ? `dialogue:${sh.speech.speakerId}`
                                : sh.speech.kind
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              setStory3dSpeechOverrides((prev) => {
                                if (val === "narration" || val === "none") {
                                  return { ...prev, [sh.frameId]: { kind: val } };
                                }
                                const spkId = val.replace(/^dialogue:/, "");
                                return { ...prev, [sh.frameId]: { kind: "dialogue", speakerId: spkId } };
                              });
                            }}
                          >
                            <option value="narration">Narasi (Mulut Diam)</option>
                            {story3dSpec.cast.map((ch) => (
                              <option key={ch.id} value={`dialogue:${ch.id}`}>
                                Dialog: {ch.name} (Lip-Sync)
                              </option>
                            ))}
                            <option value="none">Hening (Tanpa Suara)</option>
                          </select>
                        </div>
                      ))}
                    </div>
                  </details>
                </>
              ) : (
                <>
                  <div className="animaticControlGrid">
                    <label className="inlineControl">
                      <span className="fieldLabel">Musik Bawaan:</span>
                      <select
                        className="select inputSm"
                        value={bgmName ? "none" : animScore}
                        disabled={animPlaying || animRecording || localMp4Busy || Boolean(bgmName)}
                        onChange={(e) => setAnimScore(e.target.value as AnimaticScorePreset)}
                        aria-label="Pilih musik latar bawaan 0 kredit"
                      >
                        {ANIMATIC_SCORES.map((sc) => (
                          <option key={sc.value} value={sc.value}>
                            {sc.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Cakupan:</span>
                      <select
                        className="select inputSm"
                        value={motionSegmentId}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => {
                          setMotionSegmentId(e.target.value);
                          setAnimElapsedSec(0);
                          setAnimProgress(0);
                        }}
                      >
                        <option value="all">Semua Segmen ({renderedFrames.length} panel)</option>
                        {segments.map((seg) => (
                          <option key={seg.id} value={seg.id}>
                            Segmen {String(seg.index).padStart(2, "0")}: {seg.title}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Gerak Kamera:</span>
                      <select
                        className="select inputSm"
                        value={motionPreset}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => setMotionPreset(e.target.value as MotionPreset)}
                      >
                        {MOTION_PRESET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Transisi:</span>
                      <select
                        className="select inputSm"
                        value={transitionPreset}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => setTransitionPreset(e.target.value as TransitionPreset)}
                      >
                        {TRANSITION_PRESET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Gaya Video:</span>
                      <select
                        className="select inputSm"
                        value={cinemaLook}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => {
                          const next = e.target.value as CinemaLook;
                          setCinemaLook(next);
                          if (next === "showcase") {
                            setShowHeader(true);
                            setShowPins(true);
                            setShowProgressBar(true);
                            setShowTitleCard(false);
                            setDepthParallax(false);
                            setAnimAtmosphere("none");
                            setAnimScore("studio_showcase");
                          } else {
                            setShowHeader(false);
                            setShowPins(false);
                            setShowProgressBar(false);
                            setShowTitleCard(true);
                            setDepthParallax(true);
                            if (next === "horror") setAnimScore("horror_drone");
                          }
                        }}
                      >
                        {CINEMA_LOOK_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="inlineControl">
                      <span className="fieldLabel">Bingkai:</span>
                      <select
                        className="select inputSm"
                        value={fitMode}
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onChange={(e) => setFitMode(e.target.value as MotionFitMode)}
                      >
                        <option value="auto">Otomatis (Cover + Kartu Blur)</option>
                        <option value="cover">Penuh (Cover)</option>
                        <option value="contain-blur">Utuh + Blur Latar</option>
                      </select>
                    </label>
                  </div>

                  {/* Atmosphere quick pills */}
                  <div className="animaticOptionRow">
                    <span className="fieldLabel">Atmosfer:</span>
                    <div className="segToggle" role="group" aria-label="Pilih efek atmosfer animatic">
                      {ANIMATIC_ATMOSPHERES.map((atm) => (
                        <button
                          key={atm.value}
                          type="button"
                          className="segBtn"
                          aria-selected={animAtmosphere === atm.value}
                          disabled={animRecording || localMp4Busy}
                          onClick={() => setAnimAtmosphere(atm.value)}
                        >
                          {atm.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <input
                ref={bgmInputRef}
                type="file"
                accept="audio/*"
                className="srOnly"
                onChange={handleUploadBgm}
              />

              {bgmName ? (
                <div className="toolbarCard" style={{ padding: "8px 12px" }}>
                  <div className="metaInline">
                    <span className="metaTag mono" data-tone="ok">Audio Kustom</span>
                    <strong style={{ fontSize: 12.5 }}>{bgmName}</strong>
                  </div>
                  <div className="actionGroup">
                    <button
                      type="button"
                      className="btn btnGhost btnSm"
                      disabled={animPlaying || animRecording || localMp4Busy}
                      onClick={handleClearBgm}
                    >
                      Pakai Musik Bawaan
                    </button>
                  </div>
                </div>
              ) : null}

              {!activeCanRender ? (
                <div className="emptyPanel">
                  <p>
                    {localRenderMode === "story3d"
                      ? "Buat minimal 1 babak cerita atau panel untuk memutar dan merender film animasi 3D."
                      : "Buat minimal 1 gambar panel di Tahap 3 untuk memutar dan merender video panel gambar."}
                  </p>
                </div>
              ) : (
                <>
                  <div className="animaticStageWrap" data-ratio={sb.aspectRatio}>
                    <canvas
                      ref={canvasRef}
                      width={canvasW}
                      height={canvasH}
                      className="animaticCanvas"
                    />
                  </div>

                  <div className="animaticScrubRow">
                    <span className="fieldHint mono">{animElapsedSec.toFixed(1)}s</span>
                    <input
                      type="range"
                      aria-label="Geser posisi waktu preview video"
                      className="animaticScrubber"
                      min={0}
                      max={Math.max(0.1, activeTotalDuration)}
                      step={0.05}
                      value={Math.min(animElapsedSec, activeTotalDuration)}
                      disabled={animRecording || localMp4Busy}
                      onChange={(e) => handleScrubPreview(Number(e.target.value))}
                    />
                    <span className="fieldHint mono">{activeTotalDuration.toFixed(1)}s</span>
                  </div>

                  <div className="animaticProgressTrack" aria-label="Progres animatic">
                    <div className="animaticProgressFill" style={{ width: `${animProgress}%` }} />
                  </div>

                  <div className="actionGroup">
                    {animPlaying ? (
                      <button type="button" className="btn btnDanger" onClick={stopAnimatic}>
                        Berhenti
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        disabled={animRecording || localMp4Busy}
                        onClick={() => void runAnimaticPlayback(false)}
                      >
                        <PlayIcon size={14} />
                        <span>Putar Preview ({activeTotalDuration.toFixed(1)} dtk)</span>
                      </button>
                    )}

                    {localCdpReady ? (
                      <button
                        type="button"
                        className="btn btnPrimary"
                        disabled={animPlaying || animRecording || localMp4Busy}
                        onClick={() => void handleRenderLocalCdpMp4()}
                        title="Render MP4 1080p deterministik (0 drop frame) memakai Chrome D3D11 + FFmpeg di komputer ini"
                      >
                        <FilmIcon size={14} />
                        <span>
                          {localMp4Busy
                            ? localRenderMode === "story3d"
                              ? "Merender 3D + Narasi ID..."
                              : "Merender MP4 1080p..."
                            : localRenderMode === "story3d"
                              ? "Render MP4 3D + Narasi ID (Chrome + FFmpeg)"
                              : "Render MP4 1080p (Chrome + FFmpeg)"}
                        </span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      className={localCdpReady ? "btn" : "btn btnPrimary"}
                      disabled={animPlaying || animRecording || localMp4Busy}
                      onClick={() => void runAnimaticPlayback(true)}
                    >
                      <DownloadIcon size={14} />
                      <span>
                        {animRecording
                          ? "Merekam 1080p..."
                          : `Rekam & Unduh ${localRenderMode === "story3d" ? "3D " : ""}1080p`}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="btn btnGhost"
                      disabled={animPlaying || animRecording || localMp4Busy || localPackBusy}
                      onClick={() => void handleDownloadLocalRenderPackZip()}
                      title={
                        localRenderMode === "story3d"
                          ? "Unduh paket ZIP 3D mandiri berisi story3d.json, Three.js offline, render_story3d_cdp.py, dan render_3d_mp4.bat"
                          : "Unduh paket ZIP berisi gambar, storyboard.json, render_motion_cdp.py, dan render_mp4.bat"
                      }
                    >
                      <DownloadIcon size={13} />
                      <span>
                        {localPackBusy
                          ? "Menyiapkan ZIP..."
                          : localRenderMode === "story3d"
                            ? "Unduh Paket Render 3D MP4 (.zip)"
                            : "Unduh Paket Render MP4 (.zip)"}
                      </span>
                    </button>
                  </div>

                  {localMp4Url ? (
                    <div className="panelCard omniReelCard" style={{ marginTop: 4 }}>
                      <div className="panelHead">
                        <div className="metaInline">
                          <FilmIcon size={15} />
                          <strong>Hasil Render MP4 Lokal</strong>
                          {localMp4Meta ? <span className="metaTag mono">{localMp4Meta}</span> : null}
                        </div>
                        <button
                          type="button"
                          className="btn btnPrimary btnSm"
                          onClick={() => {
                            if (!localMp4Blob) return;
                            const slug =
                              project.name
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, "-")
                                .replace(/^-|-$/g, "") || "nmcgen";
                            downloadBlob(localMp4Blob, `${slug}-1080p.mp4`);
                          }}
                        >
                          <DownloadIcon size={13} />
                          <span>Unduh MP4</span>
                        </button>
                      </div>
                      <div className="omniReelStage">
                        <video src={localMp4Url} controls playsInline className="omniVideoPlayer" />
                      </div>
                    </div>
                  ) : null}

                  {/* Collapsible Cinema details: Title card, panel badge, volume, voiceover & custom MP3 */}
                  <details className="subtleDetails animateCompactDetails">
                    <summary className="animateDetailsSummary">
                      <span>Opsi Cinema: Judul Pembuka, Volume Audio, Suara Dialog &amp; MP3 Kustom</span>
                      <span className="metaTag mono">Volume {Math.round(bgmVolume * 100)}%</span>
                    </summary>

                    <div className="subtleDetailsBody animaticAdvancedBody">
                      <div className="animaticToggleRow">
                        <label className="inlineControl" style={{ cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={showHeader}
                            disabled={animRecording || localMp4Busy}
                            onChange={(e) => setShowHeader(e.target.checked)}
                          />
                          <span>Header Editorial Atas</span>
                        </label>

                        <label className="inlineControl" style={{ cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={showPins}
                            disabled={animRecording || localMp4Busy}
                            onChange={(e) => setShowPins(e.target.checked)}
                          />
                          <span>Pin Callout Otomatis</span>
                        </label>

                        <label className="inlineControl" style={{ cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={depthParallax}
                            disabled={animRecording || localMp4Busy || cinemaLook === "showcase"}
                            onChange={(e) => setDepthParallax(e.target.checked)}
                          />
                          <span>2.5D Depth Parallax</span>
                        </label>

                        <label className="inlineControl" style={{ cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={showTitleCard}
                            disabled={animRecording || localMp4Busy}
                            onChange={(e) => setShowTitleCard(e.target.checked)}
                          />
                          <span>Kartu Judul Pembuka</span>
                        </label>

                        <label className="inlineControl" style={{ cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={showProgressBar}
                            disabled={animRecording || localMp4Busy}
                            onChange={(e) => setShowProgressBar(e.target.checked)}
                          />
                          <span>Bar Progres</span>
                        </label>

                        <label
                          className="inlineControl"
                          style={{ cursor: "pointer" }}
                          title="Bacakan dialog Indonesia lewat suara browser saat Putar Preview"
                        >
                          <input
                            type="checkbox"
                            checked={speakDialogue}
                            onChange={(e) => setSpeakDialogue(e.target.checked)}
                          />
                          <span>Suara Dialog ID (Pratinjau Live)</span>
                        </label>
                      </div>

                      <div className="animaticOptionRow">
                        <label className="inlineControl">
                          <span className="fieldLabel">Volume Musik ({Math.round(bgmVolume * 100)}%):</span>
                          <input
                            type="range"
                            min={0.05}
                            max={1}
                            step={0.05}
                            value={bgmVolume}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setBgmVolume(v);
                              if (bgmAudioRef.current) bgmAudioRef.current.volume = v;
                              if (scoreCtrlRef.current) scoreCtrlRef.current.setVolume(v);
                            }}
                          />
                        </label>

                        <button
                          type="button"
                          className="btn btnSm"
                          disabled={animPlaying || animRecording || localMp4Busy}
                          onClick={() => bgmInputRef.current?.click()}
                        >
                          <UploadIcon size={13} />
                          <span>{bgmName ? "Ganti MP3/WAV Kustom" : "+ Unggah MP3/WAV Sendiri"}</span>
                        </button>
                      </div>
                    </div>
                  </details>
                </>
              )}
            </section>
          ) : null}
        </>
      )}
      <CharacterAnchorModal
        open={anchorModalOpen}
        initialAsset={editingAnchorAsset}
        onClose={() => {
          setAnchorModalOpen(false);
          setEditingAnchorAsset(null);
        }}
        onSave={handleSaveAnchorFromAnimate}
      />
    </div>
  );
}
