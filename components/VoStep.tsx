"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  ProviderProfile,
  RuntimeStatus,
  SegmentVoLine,
  StoryboardData,
  StorySegment,
  TtsProviderKind,
  VoAudioMode,
  VoiceCastEntry,
  VoLineKind,
} from "@/lib/types";
import { uid } from "@/lib/presets";
import {
  callAi,
  callTts,
  clipVideoDb,
  getApiKey,
  measureAudioBlobDuration,
} from "@/lib/storage";
import { getGenreRulebook, isSecondPersonPovGenre } from "@/lib/genreRules";
import { getStoryboardSegments } from "@/lib/storyboard";
import {
  buildTtsDeliveryInstruction,
  defaultTtsVoiceForGenre,
  TTS_VOICE_CATALOG,
} from "@/lib/audioUtils";
import {
  buildVoExtractionPrompt,
  clampShotDuration,
  DEFAULT_NARRATOR_VOICE,
  extractVoForAllSegments,
  isSameLocation,
  parseVoExtractionResponse,
  reconcileVoiceCast,
  resolveEditStyle,
  resolveVoAudioMode,
  voBudgetStatus,
} from "@/lib/flowContinuity";
import {
  ArrowRightIcon,
  CheckIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  TrashIcon,
  UploadIcon,
} from "./Icons";

interface VoStepProps {
  projectId: string;
  projectName: string;
  sb: StoryboardData;
  textProfile: ProviderProfile;
  profiles: ProviderProfile[];
  runtime: RuntimeStatus | null;
  onPatchSb: (patch: Partial<StoryboardData>) => void;
  onSyncDiscoveredModels: (
    profileId: string,
    discovered: { textModels: string[]; imageModels: string[]; fetchedAt: number },
  ) => void;
  onApproveVoAndExtractAssets: () => Promise<void>;
  onGoToAssets: () => void;
  onBackToScript: () => void;
  onOpenSettings: () => void;
  externalBusy: string;
}

interface StoredVoPreview {
  blobUrl: string;
  filename: string;
  durationSec?: number;
}

const TARGET_FLOW_CLIP_SEC = 8;

export default function VoStep({
  projectId,
  projectName,
  sb,
  textProfile,
  profiles,
  runtime,
  onPatchSb,
  onSyncDiscoveredModels,
  onApproveVoAndExtractAssets,
  onGoToAssets,
  onBackToScript,
  onOpenSettings,
  externalBusy,
}: VoStepProps) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showScriptSnippet, setShowScriptSnippet] = useState(true);
  const [ttsBusySegId, setTtsBusySegId] = useState<string | null>(null);
  const [segAudioMap, setSegAudioMap] = useState<Record<string, StoredVoPreview>>({});
  const [masterVo, setMasterVo] = useState<StoredVoPreview | null>(null);
  const segUploadTargetRef = useRef<string | null>(null);
  const segAudioInputRef = useRef<HTMLInputElement | null>(null);
  const masterVoInputRef = useRef<HTMLInputElement | null>(null);
  const createdUrlsRef = useRef<string[]>([]);

  const segments = useMemo(() => getStoryboardSegments(sb), [sb]);
  const editStyle = resolveEditStyle(sb.editStyle);
  const isHybrid = editStyle === "hybrid";
  const isMicrodrama = editStyle === "microdrama";
  const defaultClipBudgetSec = isMicrodrama ? 4 : TARGET_FLOW_CLIP_SEC;
  const genreRule = getGenreRulebook(sb.genre);
  const isPovGenre = isSecondPersonPovGenre(sb.genre);
  const voAudioMode: VoAudioMode = resolveVoAudioMode(sb);
  const isExternalTts = voAudioMode === "tts-external";

  const hasGeminiKey = useMemo(() => {
    const prof = profiles.find((p) => p.kind === "Gemini");
    return Boolean((prof && getApiKey(prof.id)) || runtime?.serverKeys?.gemini);
  }, [profiles, runtime]);

  const hasOpenAiKey = useMemo(() => {
    const prof = profiles.find((p) => p.kind === "OpenAI");
    return Boolean((prof && getApiKey(prof.id)) || runtime?.serverKeys?.openai);
  }, [profiles, runtime]);

  const ttsProvider: TtsProviderKind =
    sb.ttsProvider ?? (!hasGeminiKey && hasOpenAiKey ? "openai" : "gemini");
  const providerVoices = useMemo(
    () => TTS_VOICE_CATALOG.filter((v) => v.provider === ttsProvider),
    [ttsProvider],
  );
  const activeTtsVoice = useMemo(() => {
    if (sb.ttsVoice && providerVoices.some((v) => v.id === sb.ttsVoice)) {
      return sb.ttsVoice;
    }
    return defaultTtsVoiceForGenre(sb.genre, ttsProvider);
  }, [sb.ttsVoice, sb.genre, ttsProvider, providerVoices]);

  const voiceCast = useMemo(
    () => reconcileVoiceCast(segments, sb.assets, sb.voiceCast ?? []),
    [segments, sb.assets, sb.voiceCast],
  );

  const speakerSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const a of sb.assets) {
      if (a.category === "character" && a.name.trim()) names.add(a.name.trim());
    }
    for (const v of voiceCast) {
      if (v.name.trim()) names.add(v.name.trim());
    }
    return Array.from(names);
  }, [sb.assets, voiceCast]);

  const totalVoLines = segments.reduce((sum, s) => sum + (s.voLines?.length ?? 0), 0);
  const overBudgetCount = segments.filter(
    (s) => !s.visualOnly && voBudgetStatus(s.voLines, s.flowClipSec ?? s.durationSec ?? defaultClipBudgetSec).over,
  ).length;
  const visualOnlyCount = segments.filter((s) => Boolean(s.visualOnly)).length;
  const readyTtsCount = segments.filter((s) => Boolean(segAudioMap[s.id])).length;

  const isBusy = Boolean(busy || externalBusy || ttsBusySegId);

  // Hydrate persisted per-segment TTS & Master VO audio blobs from IndexedDB
  useEffect(() => {
    let active = true;
    void clipVideoDb
      .listVoAudioByProject(projectId)
      .then((rows) => {
        if (!active) return;
        const map: Record<string, StoredVoPreview> = {};
        for (const row of rows) {
          const url = URL.createObjectURL(row.record.blob);
          createdUrlsRef.current.push(url);
          const matchedSeg = segments.find((s) => s.id === row.segmentId);
          map[row.segmentId] = {
            blobUrl: url,
            filename: row.record.filename,
            durationSec: matchedSeg?.ttsDurationSec,
          };
        }
        setSegAudioMap(map);
      })
      .catch(() => {});

    void clipVideoDb
      .getMasterVo(projectId)
      .then(async (rec) => {
        if (!active || !rec?.blob) return;
        const url = URL.createObjectURL(rec.blob);
        createdUrlsRef.current.push(url);
        const dur = await measureAudioBlobDuration(rec.blob).catch(() => null);
        if (!active) return;
        setMasterVo({
          blobUrl: url,
          filename: rec.filename,
          durationSec: dur ?? undefined,
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      for (const u of createdUrlsRef.current) URL.revokeObjectURL(u);
      createdUrlsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const commitSegments = (nextSegments: StorySegment[], extra?: Partial<StoryboardData>) => {
    const nextCast = reconcileVoiceCast(nextSegments, sb.assets, extra?.voiceCast ?? sb.voiceCast ?? []);
    onPatchSb({
      segments: nextSegments,
      voiceCast: nextCast,
      ...extra,
    });
  };

  const getSpokenTextForSegment = (seg: StorySegment): { text: string; delivery: string } => {
    const lines = (seg.voLines ?? []).filter((l) => l.text.trim());
    if (lines.length > 0) {
      return {
        text: lines.map((l) => l.text.trim()).join(" "),
        delivery: lines.map((l) => l.delivery?.trim()).filter(Boolean).join(", "),
      };
    }
    return { text: "", delivery: "" };
  };

  const persistSegmentAudioBlob = async (
    seg: StorySegment,
    blob: Blob,
    filename: string,
    currentSegments: StorySegment[],
  ): Promise<{ nextSegments: StorySegment[]; durationSec: number | null }> => {
    await clipVideoDb.putVoAudio(projectId, seg.id, blob, filename);
    const measuredSec = await measureAudioBlobDuration(blob).catch(() => null);
    const blobUrl = URL.createObjectURL(blob);
    createdUrlsRef.current.push(blobUrl);
    setSegAudioMap((prev) => ({
      ...prev,
      [seg.id]: { blobUrl, filename, durationSec: measuredSec ?? undefined },
    }));
    if (measuredSec && measuredSec >= 0.8) {
      const syncedDur = clampShotDuration(
        measuredSec + (sb.genre === "pov-explainer" ? 0.25 : 0.35),
        "hybrid",
        seg.durationSec ?? 4.0,
      );
      const syncedFlowClipSec: 4 | 6 | 8 = syncedDur > 6.1 ? 8 : syncedDur > 4.1 ? 6 : 4;
      const nextSegments = currentSegments.map((s) =>
        s.id === seg.id
          ? {
              ...s,
              ttsDurationSec: measuredSec,
              durationSec: syncedDur,
              flowClipSec: syncedFlowClipSec,
            }
          : s,
      );
      return { nextSegments, durationSec: measuredSec };
    }
    return { nextSegments: currentSegments, durationSec: measuredSec };
  };

  const handleGenerateTtsForSegment = async (seg: StorySegment) => {
    const { text, delivery } = getSpokenTextForSegment(seg);
    if (!text) {
      setError(`Segmen ${seg.index} belum memiliki teks VO/Narasi. Klik "Susun & Padatkan VO (AI)" atau tambah baris Narasi terlebih dahulu.`);
      return;
    }
    setError("");
    setNotice("");
    setTtsBusySegId(seg.id);
    try {
      const styleInstruction = buildTtsDeliveryInstruction({
        genre: sb.genre,
        delivery,
        narratorVoice: sb.narratorVoice,
      });
      const res = await callTts({
        profiles,
        provider: ttsProvider,
        text,
        voice: activeTtsVoice,
        styleInstruction,
      });
      if (!res.ok || !res.blob) {
        throw new Error(res.error || "Gagal membuat audio TTS.");
      }
      const ext = res.mimeType?.includes("mpeg") ? "mp3" : "wav";
      const fname = `vo-seg-${String(seg.index).padStart(2, "0")}-${activeTtsVoice.toLowerCase()}.${ext}`;
      const { nextSegments, durationSec } = await persistSegmentAudioBlob(seg, res.blob, fname, segments);
      onPatchSb({
        voAudioMode: "tts-external",
        ttsProvider,
        ttsVoice: activeTtsVoice,
        segments: nextSegments,
      });
      setNotice(
        `TTS Segmen ${seg.index} selesai (${activeTtsVoice}${res.usedModel ? ` · ${res.usedModel}` : ""}${durationSec ? ` · ${durationSec.toFixed(1)}s auto-sync durasi shot` : ""}).`,
      );
    } catch (err) {
      setError(`Gagal generate TTS Segmen ${seg.index}: ${(err as Error).message}`);
    } finally {
      setTtsBusySegId(null);
    }
  };

  const handleGenerateAllTts = async () => {
    const targets = segments.filter((s) => !s.visualOnly && Boolean(getSpokenTextForSegment(s).text));
    if (targets.length === 0) {
      setError('Belum ada segmen yang memiliki teks VO. Klik "Susun & Padatkan VO (AI)" atau "Ambil Cepat dari Naskah" dulu.');
      return;
    }
    setError("");
    setNotice("");
    let workingSegments = [...segments];
    let doneCount = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        const seg = targets[i];
        const { text, delivery } = getSpokenTextForSegment(seg);
        setBusy(
          `Membuat TTS Narator ${i + 1}/${targets.length} (Segmen ${seg.index} · suara ${activeTtsVoice})...`,
        );
        setTtsBusySegId(seg.id);
        const styleInstruction = buildTtsDeliveryInstruction({
          genre: sb.genre,
          delivery,
          narratorVoice: sb.narratorVoice,
        });
        const res = await callTts({
          profiles,
          provider: ttsProvider,
          text,
          voice: activeTtsVoice,
          styleInstruction,
        });
        if (!res.ok || !res.blob) {
          throw new Error(`Segmen ${seg.index}: ${res.error || "Gagal membuat audio TTS."}`);
        }
        const ext = res.mimeType?.includes("mpeg") ? "mp3" : "wav";
        const fname = `vo-seg-${String(seg.index).padStart(2, "0")}-${activeTtsVoice.toLowerCase()}.${ext}`;
        const saved = await persistSegmentAudioBlob(seg, res.blob, fname, workingSegments);
        workingSegments = saved.nextSegments;
        doneCount += 1;
        onPatchSb({
          voAudioMode: "tts-external",
          ttsProvider,
          ttsVoice: activeTtsVoice,
          segments: workingSegments,
        });
      }
      setNotice(
        `Selesai! ${doneCount}/${targets.length} segmen TTS Narator (${activeTtsVoice}) tersimpan di browser + durasi tiap shot otomatis disinkronkan (Audio-First). Prompt Google Flow Veo kini 100% Foley SFX Only!`,
      );
    } catch (err) {
      setError(
        `${doneCount > 0 ? `${doneCount} segmen berhasil disimpan, namun terhenti di ` : "Gagal generate TTS: "}${(err as Error).message}`,
      );
    } finally {
      setTtsBusySegId(null);
      setBusy("");
    }
  };

  const handleUploadSegAudio = async (file: File | null) => {
    const segId = segUploadTargetRef.current;
    segUploadTargetRef.current = null;
    if (!file || !segId) return;
    const seg = segments.find((s) => s.id === segId);
    if (!seg) return;
    setError("");
    try {
      const { nextSegments, durationSec } = await persistSegmentAudioBlob(seg, file, file.name, segments);
      onPatchSb({
        voAudioMode: "tts-external",
        segments: nextSegments,
      });
      setNotice(
        `Audio VO "${file.name}" terpasang di Segmen ${seg.index}${durationSec ? ` (${durationSec.toFixed(1)}s · auto-sync durasi shot)` : ""}.`,
      );
    } catch (err) {
      setError(`Gagal memasang file audio: ${(err as Error).message}`);
    }
  };

  const handleDeleteSegAudio = async (segId: string) => {
    await clipVideoDb.delVoAudio(projectId, segId).catch(() => {});
    setSegAudioMap((prev) => {
      const copy = { ...prev };
      delete copy[segId];
      return copy;
    });
    onPatchSb({
      segments: segments.map((s) => (s.id === segId ? { ...s, ttsDurationSec: undefined } : s)),
    });
  };

  const handleUploadMasterVo = async (file: File | null) => {
    if (!file) return;
    setError("");
    try {
      await clipVideoDb.putMasterVo(projectId, file, file.name);
      const dur = await measureAudioBlobDuration(file).catch(() => null);
      const url = URL.createObjectURL(file);
      createdUrlsRef.current.push(url);
      setMasterVo({ blobUrl: url, filename: file.name, durationSec: dur ?? undefined });
      onPatchSb({ voAudioMode: "tts-external" });
      setNotice(
        `Track Master VO Utuh "${file.name}"${dur ? ` (${dur.toFixed(1)}s)` : ""} tersimpan lokal! Pro Cinema Merger di Tahap 4 akan otomatis mencampurnya dengan foley Veo (auto-ducking).`,
      );
    } catch (err) {
      setError(`Gagal menyimpan Master VO: ${(err as Error).message}`);
    }
  };

  const handleDeleteMasterVo = async () => {
    await clipVideoDb.delMasterVo(projectId).catch(() => {});
    setMasterVo(null);
    setNotice("Track Master VO Utuh dihapus.");
  };

  const handleQuickExtractFromScript = () => {
    setError("");
    const extracted = extractVoForAllSegments(segments, sb.assets);
    const nextCast = reconcileVoiceCast(extracted, sb.assets, sb.voiceCast ?? []);
    const lineCount = extracted.reduce((sum, s) => sum + (s.voLines?.length ?? 0), 0);
    onPatchSb({
      segments: extracted,
      voiceCast: nextCast,
      narratorVoice: sb.narratorVoice || DEFAULT_NARRATOR_VOICE,
    });
    setNotice(
      lineCount > 0
        ? `Berhasil mengambil ${lineCount} baris dialog/VO langsung dari naskah (${nextCast.length} suara tokoh dikunci).`
        : "Belum ada kutipan dialog di naskah — klik 'Susun & Padatkan VO (AI)' atau tambah baris manual di bawah.",
    );
  };

  const handleAiBuildVo = async () => {
    if (segments.length === 0) return;
    setError("");
    setNotice("");
    setBusy(
      isPovGenre
        ? `Menyusun 100% narasi orang ke-2 ("Kamu...") untuk ${genreRule.label} agar pas di TTS Narator & Veo Foley...`
        : "Menyusun & memadatkan VO/dialog agar 1 benang merah (maks ~15 kata/klip 8 dtk) serta mengunci suara & continuity...",
    );
    try {
      const built = buildVoExtractionPrompt({
        projectName,
        segments,
        assets: sb.assets,
        durationSec: defaultClipBudgetSec,
        storySpine: sb.storySpine,
        genre: sb.genre,
        genreLabel: genreRule.label,
        editStyle,
      });
      const res = await callAi(textProfile, "text", built);
      if (res.discovered) onSyncDiscoveredModels(textProfile.id, res.discovered);
      if (!res.ok || !res.text) {
        throw new Error(res.error || "Gagal menyusun VO via AI.");
      }
      const parsed = parseVoExtractionResponse(res.text, segments);
      if (!parsed) {
        throw new Error("Respons AI tidak berbentuk JSON VO yang valid. Coba klik lagi atau gunakan 'Ambil Cepat dari Naskah'.");
      }
      const mergedCast = reconcileVoiceCast(
        parsed.segments,
        sb.assets,
        parsed.voices.length > 0 ? parsed.voices : sb.voiceCast ?? [],
      );
      onPatchSb({
        segments: parsed.segments,
        voiceCast: mergedCast,
        narratorVoice: parsed.narratorVoice || sb.narratorVoice || DEFAULT_NARRATOR_VOICE,
        ...(!sb.continuityNotes?.trim() && parsed.continuityNotes
          ? { continuityNotes: parsed.continuityNotes }
          : {}),
      });
      const count = parsed.segments.reduce((sum, s) => sum + (s.voLines?.length ?? 0), 0);
      setNotice(
        `VO & Narasi 1 benang merah selesai (${count} baris di ${parsed.segments.length} segmen${isExternalTts ? " · siap Generate TTS Narator" : `, ${mergedCast.length} suara karakter terkunci`}${parsed.continuityNotes && !sb.continuityNotes?.trim() ? " + aturan continuity otomatis terisi" : ""}).`,
      );
    } catch (err) {
      setError(`Gagal menyusun VO: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const handleAddLine = (segId: string, kind: VoLineKind) => {
    const defaultSpeaker = kind === "dialogue" ? speakerSuggestions[0] || "" : undefined;
    const newLine: SegmentVoLine = {
      id: uid(),
      kind,
      speaker: defaultSpeaker,
      delivery: "",
      text: "",
    };
    commitSegments(
      segments.map((s) => (s.id === segId ? { ...s, voLines: [...(s.voLines ?? []), newLine] } : s)),
    );
  };

  const handleUpdateLine = (segId: string, lineId: string, patch: Partial<SegmentVoLine>) => {
    commitSegments(
      segments.map((s) =>
        s.id === segId
          ? {
              ...s,
              voLines: (s.voLines ?? []).map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
            }
          : s,
      ),
    );
  };

  const handleDeleteLine = (segId: string, lineId: string) => {
    commitSegments(
      segments.map((s) =>
        s.id === segId ? { ...s, voLines: (s.voLines ?? []).filter((l) => l.id !== lineId) } : s,
      ),
    );
  };

  const handleUpdateVoice = (idx: number, patch: Partial<VoiceCastEntry>) => {
    const next = voiceCast.map((v, i) => (i === idx ? { ...v, ...patch } : v));
    onPatchSb({ voiceCast: next });
  };

  const handleAddVoice = () => {
    onPatchSb({
      voiceCast: [
        ...voiceCast,
        { name: "", voice: "adult Indonesian voice, natural, expressive" },
      ],
    });
  };

  const handleDeleteVoice = (idx: number) => {
    onPatchSb({ voiceCast: voiceCast.filter((_, i) => i !== idx) });
  };

  const handleContinueAssets = async () => {
    onPatchSb({
      segments,
      voiceCast,
      voAudioMode,
      ttsProvider,
      ttsVoice: activeTtsVoice,
      narratorVoice: sb.narratorVoice || DEFAULT_NARRATOR_VOICE,
      voApproved: true,
    });
    if (sb.assets.length > 0) {
      onGoToAssets();
    } else {
      await onApproveVoAndExtractAssets();
    }
  };

  return (
    <div className="stepContainer">
      <input
        ref={segAudioInputRef}
        type="file"
        accept="audio/*"
        style={{ display: "none" }}
        onChange={(e) => {
          void handleUploadSegAudio(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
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

      <div className="stepIntroRow">
        <div>
          <span className="stepKicker mono">TAHAP 2 DARI 4 · VO, STUDIO TTS &amp; PENGUNCI SUARA</span>
          <h2 className="stepTitle">Voice-Over, Studio TTS Narator &amp; Continuity Lock</h2>
          <p className="stepSubtitle">
            {isExternalTts
              ? "Mode Audio-First TTS aktif: suara Narator dibuat lewat TTS (Gemini/OpenAI) atau upload MP3/WAV sendiri, sedangkan Google Flow Veo fokus 100% animasi + tactile foley SFX (0% lip-sync glitch!)."
              : "Atur dialog & narasi per segmen agar pas untuk klip Google Flow (ideal ≤15 kata/klip), lalu kunci warna suara tokoh & catatan visual agar tidak berubah antar-scene."}
          </p>
        </div>

        <div className="actionGroup">
          <span className="statusBadge" data-tone={overBudgetCount > 0 ? "warn" : totalVoLines > 0 ? "ok" : undefined}>
            <CheckIcon size={13} />
            <span>
              {totalVoLines} baris VO
              {isExternalTts ? ` · ${masterVo ? "Master VO siap" : `${readyTtsCount}/${segments.length} audio TTS`}` : ""}
              {overBudgetCount > 0 ? ` · ${overBudgetCount} segmen kepanjangan` : ""}
            </span>
          </span>
          <button type="button" className="btn btnSm" onClick={onBackToScript} disabled={isBusy}>
            Kembali ke Naskah
          </button>
        </div>
      </div>

      {/* Action toolbar */}
      <div className="toolbarCard">
        <div className="actionGroup">
          <button
            type="button"
            className="btn btnPrimary btnSm"
            disabled={isBusy || segments.length === 0}
            onClick={() => void handleAiBuildVo()}
            title="AI menyusun narasi/dialog padat yang pas di tiap klip sekaligus mengunci suara & continuity"
          >
            <SparklesIcon size={14} />
            <span>Susun &amp; Padatkan VO (AI)</span>
          </button>
          <button
            type="button"
            className="btn btnSm"
            disabled={isBusy || segments.length === 0}
            onClick={handleQuickExtractFromScript}
            title="Ekstrak langsung kutipan dialog & baris NARASI dari naskah tanpa memanggil AI"
          >
            <RefreshIcon size={14} />
            <span>Ambil Cepat dari Naskah</span>
          </button>
          <button
            type="button"
            className="btn btnGhost btnSm"
            onClick={() => setShowScriptSnippet((v) => !v)}
          >
            {showScriptSnippet ? "Sembunyikan Cuplikan Naskah" : "Tampilkan Cuplikan Naskah"}
          </button>
        </div>

        <div className="actionGroup">
          <button
            type="button"
            className="btn btnOk btnSm"
            disabled={isBusy}
            onClick={() => void handleContinueAssets()}
          >
            <CheckIcon size={14} />
            <span>
              {sb.assets.length > 0 ? `Lanjut ke Aset ACC (${sb.assets.length})` : "ACC VO & Ekstrak Aset"}
            </span>
            <ArrowRightIcon size={14} />
          </button>
        </div>
      </div>

      {busy || externalBusy ? (
        <div className="alertBox" role="status">
          {busy || externalBusy}
        </div>
      ) : null}
      {error ? (
        <div className="alertBox" data-tone="error" role="alert">
          <span>{error}</span>{" "}
          <button type="button" className="btn btnSm" style={{ marginLeft: 8 }} onClick={onOpenSettings}>
            Pengaturan AI
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="alertBox" data-tone="ok" role="status">
          {notice}
        </div>
      ) : null}

      <datalist id="nmcgen-vo-speakers">
        {speakerSuggestions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {/* Studio Audio-First TTS Narrator Engine Panel */}
      <section className="panelCard" aria-label="Mode Sumber Audio dan Studio TTS Narator">
        <div className="panelHead">
          <h3>1. Sumber Suara &amp; Studio TTS Narator (Audio-First Engine)</h3>
          <span className="metaTag mono" data-tone={isExternalTts ? "ok" : undefined}>
            {isExternalTts ? "Veo = 100% Foley SFX Only (0% Lip-Sync)" : "Veo Native Speech + Lip-Sync"}
          </span>
        </div>

        <div className="fieldRow" style={{ flexWrap: "wrap", gap: 8 }}>
          <button
            type="button"
            className={`btn btnSm ${isExternalTts ? "btnPrimary" : ""}`}
            style={{ flex: "1 1 240px" }}
            disabled={isBusy}
            onClick={() =>
              onPatchSb({
                voAudioMode: "tts-external",
                ttsProvider,
                ttsVoice: activeTtsVoice,
              })
            }
          >
            TTS Narator + Veo Foley Only {isPovGenre ? "(Rekomendasi Utama)" : "(Suara 100% Konsisten)"}
          </button>
          <button
            type="button"
            className={`btn btnSm ${!isExternalTts ? "btnPrimary" : ""}`}
            style={{ flex: "1 1 200px" }}
            disabled={isBusy}
            onClick={() => onPatchSb({ voAudioMode: "veo-native" })}
          >
            Suara Bawaan Veo {!isPovGenre ? "(Dialog Lip-Sync)" : "(Cadangan Tanpa TTS)"}
          </button>
        </div>

        {isExternalTts ? (
          <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
            <div className="fieldRow" style={{ flexWrap: "wrap", alignItems: "flex-end", gap: 10 }}>
              <div className="fieldGroup" style={{ flex: "1 1 180px", margin: 0 }}>
                <label className="fieldLabel" htmlFor="vo-tts-provider">
                  Mesin TTS AI
                </label>
                <select
                  id="vo-tts-provider"
                  className="select inputSm"
                  value={ttsProvider}
                  disabled={isBusy}
                  onChange={(e) => {
                    const nextProv = e.target.value as TtsProviderKind;
                    onPatchSb({
                      ttsProvider: nextProv,
                      ttsVoice: defaultTtsVoiceForGenre(sb.genre, nextProv),
                    });
                  }}
                >
                  <option value="gemini">
                    Gemini 2.5 Flash TTS {hasGeminiKey ? "✓ Siap" : "(Perlu Gemini API Key)"}
                  </option>
                  <option value="openai">
                    OpenAI TTS (gpt-4o-mini-tts) {hasOpenAiKey ? "✓ Siap" : "(Perlu OpenAI API Key)"}
                  </option>
                </select>
              </div>

              <div className="fieldGroup" style={{ flex: "2 1 240px", margin: 0 }}>
                <label className="fieldLabel" htmlFor="vo-tts-voice">
                  Karakter Suara Narator ({genreRule.badge})
                </label>
                <select
                  id="vo-tts-voice"
                  className="select inputSm"
                  value={activeTtsVoice}
                  disabled={isBusy}
                  onChange={(e) => onPatchSb({ ttsVoice: e.target.value })}
                >
                  {providerVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="actionGroup" style={{ flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btnPrimary btnSm"
                  disabled={isBusy || totalVoLines === 0}
                  onClick={() => void handleGenerateAllTts()}
                  title="Generate audio TTS untuk semua segmen bernarasi sekaligus auto-sync durasi shot!"
                >
                  <SparklesIcon size={13} />
                  <span>Generate TTS Semua Segmen ({readyTtsCount}/{segments.length})</span>
                </button>
                <button
                  type="button"
                  className="btn btnSm"
                  disabled={isBusy}
                  onClick={() => masterVoInputRef.current?.click()}
                  title="Atau upload 1 file audio narasi utuh dari ElevenLabs / CapCut / rekaman sendiri"
                >
                  <UploadIcon size={13} />
                  <span>{masterVo ? "Ganti Master VO Utuh" : "Upload 1 File VO Utuh"}</span>
                </button>
              </div>
            </div>

            {masterVo ? (
              <div
                className="fieldRow"
                style={{
                  alignItems: "center",
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2, rgba(255,255,255,0.03))",
                }}
              >
                <span className="metaTag mono" data-tone="ok">
                  Master VO Utuh Aktif
                </span>
                <span className="fieldHint" style={{ margin: 0, flex: 1 }}>
                  {masterVo.filename}
                  {masterVo.durationSec ? ` (${masterVo.durationSec.toFixed(1)}s)` : ""}
                </span>
                <audio controls src={masterVo.blobUrl} style={{ height: 30, maxWidth: 220 }} />
                <button
                  type="button"
                  className="btn btnDanger btnSm"
                  disabled={isBusy}
                  onClick={() => void handleDeleteMasterVo()}
                >
                  <TrashIcon size={12} />
                  <span>Hapus</span>
                </button>
              </div>
            ) : (
              <p className="fieldHint" style={{ margin: 0 }}>
                Tip Studio: Klik <strong>Generate TTS Semua Segmen</strong> agar setiap segmen punya suara narator
                100% konsisten + durasi tiap shot otomatis sinkron ke panjang suara (Audio-First). Atau upload 1 file
                MP3/WAV utuh (ElevenLabs / CapCut / rekaman sendiri) yang otomatis dicampur di Pro Cinema Merger Tahap 4!
              </p>
            )}
          </div>
        ) : null}
      </section>

      {/* Global Voice Lock & Continuity Rules */}
      <section className="panelCard" aria-label="Pengunci suara dan aturan continuity global">
        <div className="panelHead">
          <h3>2. Pengunci Suara &amp; Continuity Global (Terkunci di Semua Klip)</h3>
          {!isPovGenre ? (
            <button type="button" className="btn btnSm" disabled={isBusy} onClick={handleAddVoice}>
              <PlusIcon size={13} />
              <span>Tambah Suara Karakter</span>
            </button>
          ) : null}
        </div>

        <div className="fieldRow" style={{ alignItems: "flex-start" }}>
          <div className="fieldGroup" style={{ flex: "1 1 280px" }}>
            <label className="fieldLabel" htmlFor="vo-narrator-voice">
              Arahan Nada Narator (VO Off-Screen)
            </label>
            <input
              id="vo-narrator-voice"
              className="input inputSm"
              value={sb.narratorVoice ?? DEFAULT_NARRATOR_VOICE}
              disabled={isBusy}
              onChange={(e) => onPatchSb({ narratorVoice: e.target.value })}
              placeholder={DEFAULT_NARRATOR_VOICE}
            />
          </div>

          <div className="fieldGroup" style={{ flex: "1 1 320px" }}>
            <label className="fieldLabel" htmlFor="vo-continuity-notes">
              Aturan Continuity Visual Tambahan (Opsional)
            </label>
            <input
              id="vo-continuity-notes"
              className="input inputSm"
              value={sb.continuityNotes ?? ""}
              disabled={isBusy}
              onChange={(e) => onPatchSb({ continuityNotes: e.target.value })}
              placeholder="Mis. Diorama potongan tanah hangat, cahaya studio cerah konsisten, tanpa teks layar..."
            />
          </div>
        </div>

        {!isPovGenre && voiceCast.length > 0 ? (
          <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
            <span className="fieldLabel">Suara Karakter (konsisten dari Klip 1 sampai Klip Akhir):</span>
            {voiceCast.map((entry, idx) => (
              <div key={`${entry.name}_${idx}`} className="fieldRow" style={{ alignItems: "center" }}>
                <input
                  aria-label={`Nama tokoh suara ${idx + 1}`}
                  className="input inputSm"
                  style={{ maxWidth: 180 }}
                  value={entry.name}
                  disabled={isBusy}
                  onChange={(e) => handleUpdateVoice(idx, { name: e.target.value })}
                  placeholder="Nama Karakter"
                />
                <input
                  aria-label={`Deskripsi suara ${entry.name || idx + 1}`}
                  className="input inputSm"
                  style={{ flex: 1 }}
                  value={entry.voice}
                  disabled={isBusy}
                  onChange={(e) => handleUpdateVoice(idx, { voice: e.target.value })}
                  placeholder="adult male Indonesian voice, slightly hoarse, calm"
                />
                <button
                  type="button"
                  className="btn btnDanger btnSm btnIcon"
                  disabled={isBusy}
                  onClick={() => handleDeleteVoice(idx)}
                  aria-label={`Hapus suara ${entry.name || idx + 1}`}
                  title="Hapus entri suara"
                >
                  <TrashIcon size={13} />
                </button>
              </div>
            ))}
          </div>
        ) : !isPovGenre ? (
          <p className="fieldHint" style={{ marginTop: 8, marginBottom: 0 }}>
            Suara karakter otomatis muncul saat dialog ditambahkan atau diekstrak dari naskah.
          </p>
        ) : null}
      </section>

      {/* Per-Segment VO Editor */}
      <section className="panelCard" aria-label="Daftar VO dan dialog per segmen">
        <div className="panelHead">
          <h3>3. Daftar VO &amp; Narasi Per-Segmen ({segments.length} {isMicrodrama || isPovGenre ? "Shot" : "Klip"} Flow)</h3>
          <span className="fieldHint" style={{ margin: 0 }}>
            {isExternalTts
              ? `Audio-First TTS · ${readyTtsCount}/${segments.length} segmen punya audio · Veo fokus animasi & tactile foley`
              : isHybrid
                ? `Mode Hybrid Adaptive · dialog 8s multi-shot (maks ~16 kata) + ${visualOnlyCount}/${segments.length} shot Visual Only (4s fast-cut)`
                : isMicrodrama
                  ? `Mode Microdrama · ${visualOnlyCount}/${segments.length} shot Visual Only (montase/reaksi diam agar cerita bernapas)`
                  : "1 Segmen = 1 Klip Flow Ingredients (8 detik · maksimal ideal ~15 kata)"}
          </span>
        </div>

        <div style={{ display: "grid", gap: 12 }}>
          {segments.map((seg, idx) => {
            const prevSeg = idx > 0 ? segments[idx - 1] : undefined;
            const sameLoc = isSameLocation(prevSeg, seg);
            const lines = seg.visualOnly ? [] : seg.voLines ?? [];
            const clipBudgetSec = seg.flowClipSec ?? seg.durationSec ?? defaultClipBudgetSec;
            const stats = voBudgetStatus(lines, clipBudgetSec);
            const segAudio = segAudioMap[seg.id];
            const hasSpokenText = lines.some((l) => Boolean(l.text.trim()));
            const actLabel =
              seg.index === 1
                ? genreRule.actTitles[0]
                : segments.length >= 4 && seg.index === segments.length
                  ? genreRule.actTitles[4]
                  : segments.length >= 4 && seg.index === segments.length - 1
                    ? genreRule.actTitles[3]
                    : genreRule.actTitles[Math.min(seg.index - 1, genreRule.actTitles.length - 1)];

            return (
              <article key={seg.id} className="scriptSegmentCard">
                <div className="scriptSegmentHead">
                  <div className="metaInline">
                    <span className="frameIndexPill mono">
                      KLIP {String(seg.index).padStart(2, "0")}
                    </span>
                    <strong>{seg.title || `Segmen ${seg.index}`}</strong>
                    {actLabel ? <span className="metaTag">{actLabel}</span> : null}
                    {seg.suspenseHold ? (
                      <span className="metaTag mono" data-tone="warn">
                        LONG HOLD 8s
                      </span>
                    ) : null}
                    {prevSeg ? (
                      <span className="metaTag mono" data-tone={sameLoc ? "ok" : undefined}>
                        {sameLoc ? "Sambung Lokasi Sama" : "Transisi Lokasi"}
                      </span>
                    ) : (
                      <span className="metaTag mono">Klip Pembuka</span>
                    )}
                  </div>

                  <div className="actionGroup">
                    <button
                      type="button"
                      className={`btn btnSm ${seg.visualOnly ? "btnOk" : "btnGhost"}`}
                      disabled={isBusy}
                      onClick={() => {
                        const nextVisualOnly = !seg.visualOnly;
                        commitSegments(
                          segments.map((s) =>
                            s.id === seg.id
                              ? { ...s, visualOnly: nextVisualOnly, ...(nextVisualOnly ? { voLines: [] } : {}) }
                              : s,
                          ),
                        );
                      }}
                      title="Tandai shot ini sebagai Visual Only (montase, insert benda, atau reaksi diam tanpa dialog)"
                    >
                      {seg.visualOnly ? "Visual Only (Aktif)" : "Jadikan Visual Only"}
                    </button>
                    <span
                      className="statusBadge mono"
                      data-tone={seg.visualOnly ? "ok" : stats.over ? "warn" : stats.words > 0 ? "ok" : undefined}
                      title={`Perkiraan durasi baca ~${stats.estSeconds} detik dari budget ${clipBudgetSec} detik`}
                    >
                      {seg.visualOnly
                        ? `Visual Only (${clipBudgetSec}s)`
                        : `${stats.words}/${stats.budget} kata ${stats.words > 0 ? `(~${stats.estSeconds}s)` : "(Hening/Visual)"}`}
                    </span>
                  </div>
                </div>

                {seg.locationHint ? (
                  <div className="fieldHint mono" style={{ margin: "2px 0 4px" }}>
                    Lokasi: {seg.locationHint}
                  </div>
                ) : null}

                {showScriptSnippet && seg.scriptContent.trim() ? (
                  <div
                    className="fieldHint"
                    style={{
                      margin: "0 0 8px",
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "var(--surface-2, rgba(255,255,255,0.03))",
                      border: "1px solid var(--border)",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {seg.scriptContent.trim()}
                  </div>
                ) : null}

                {lines.length > 0 ? (
                  <div style={{ display: "grid", gap: 8 }}>
                    {lines.map((line) => (
                      <div
                        key={line.id}
                        style={{
                          display: "grid",
                          gap: 6,
                          padding: 8,
                          borderRadius: 8,
                          border: "1px solid var(--border)",
                          background: "var(--surface, transparent)",
                        }}
                      >
                        <div className="fieldRow" style={{ alignItems: "center" }}>
                          <select
                            aria-label="Jenis suara"
                            className="select inputSm"
                            style={{ maxWidth: 135 }}
                            value={line.kind}
                            disabled={isBusy}
                            onChange={(e) =>
                              handleUpdateLine(seg.id, line.id, {
                                kind: e.target.value as VoLineKind,
                                speaker: e.target.value === "narration" ? undefined : line.speaker || speakerSuggestions[0] || "",
                              })
                            }
                          >
                            <option value="narration">Narasi (VO)</option>
                            <option value="dialogue">Dialog Tokoh</option>
                          </select>

                          {line.kind === "dialogue" ? (
                            <input
                              aria-label="Nama pembicara"
                              list="nmcgen-vo-speakers"
                              className="input inputSm"
                              style={{ maxWidth: 165 }}
                              value={line.speaker ?? ""}
                              disabled={isBusy}
                              onChange={(e) => handleUpdateLine(seg.id, line.id, { speaker: e.target.value })}
                              placeholder="Nama Tokoh"
                            />
                          ) : null}

                          <input
                            aria-label="Nada atau emosi bicara"
                            className="input inputSm"
                            style={{ flex: 1, minWidth: 130 }}
                            value={line.delivery ?? ""}
                            disabled={isBusy}
                            onChange={(e) => handleUpdateLine(seg.id, line.id, { delivery: e.target.value })}
                            placeholder={
                              isPovGenre
                                ? "Nada narator (mis. santai penasaran, tenang mencekam, jeda tajam)"
                                : "Nada bicara (mis. berbisik panik, tegas, pelan)"
                            }
                          />

                          <button
                            type="button"
                            className="btn btnDanger btnSm btnIcon"
                            disabled={isBusy}
                            onClick={() => handleDeleteLine(seg.id, line.id)}
                            aria-label="Hapus baris VO"
                            title="Hapus baris"
                          >
                            <TrashIcon size={13} />
                          </button>
                        </div>

                        <input
                          aria-label="Kalimat yang diucapkan"
                          className="input inputSm"
                          value={line.text}
                          disabled={isBusy}
                          onChange={(e) => handleUpdateLine(seg.id, line.id, { text: e.target.value })}
                          placeholder={
                            line.kind === "narration"
                              ? "Tulis kalimat narasi VO singkat (Bahasa Indonesia)..."
                              : "Tulis dialog lisan karakter (Bahasa Indonesia)..."
                          }
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="fieldHint" style={{ margin: "4px 0 8px" }}>
                    Klip ini hening (hanya suara ambien + tactile foley). Tambah Narasi VO atau Dialog jika perlu.
                  </p>
                )}

                {/* Per-segment TTS Generate / Upload / Preview bar when External TTS mode is active */}
                {isExternalTts && !seg.visualOnly ? (
                  <div
                    className="fieldRow"
                    style={{
                      marginTop: 8,
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px dashed var(--border)",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="btn btnSm"
                      disabled={isBusy || !hasSpokenText}
                      onClick={() => void handleGenerateTtsForSegment(seg)}
                    >
                      <SparklesIcon size={12} />
                      <span>
                        {ttsBusySegId === seg.id
                          ? "Membuat TTS..."
                          : segAudio
                            ? "Buat Ulang TTS"
                            : "Generate TTS"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn btnGhost btnSm"
                      disabled={isBusy}
                      onClick={() => {
                        segUploadTargetRef.current = seg.id;
                        segAudioInputRef.current?.click();
                      }}
                    >
                      <UploadIcon size={12} />
                      <span>Upload MP3/WAV</span>
                    </button>
                    {segAudio ? (
                      <>
                        <audio controls src={segAudio.blobUrl} style={{ height: 28, maxWidth: 210 }} />
                        {segAudio.durationSec || seg.ttsDurationSec ? (
                          <span className="metaTag mono" data-tone="ok">
                            {(segAudio.durationSec ?? seg.ttsDurationSec)?.toFixed(1)}s · Auto-Sync
                          </span>
                        ) : null}
                        <button
                          type="button"
                          className="btn btnGhost btnSm btnIcon"
                          disabled={isBusy}
                          onClick={() => void handleDeleteSegAudio(seg.id)}
                          aria-label={`Hapus audio TTS Segmen ${seg.index}`}
                          title="Hapus audio segmen"
                        >
                          <TrashIcon size={12} />
                        </button>
                      </>
                    ) : (
                      <span className="fieldHint" style={{ margin: 0 }}>
                        {masterVo ? "Memakai Master VO Utuh" : "Belum ada audio TTS segmen ini"}
                      </span>
                    )}
                  </div>
                ) : null}

                {stats.over ? (
                  <p className="fieldHint" style={{ color: "var(--warn, #e0a83b)", margin: "6px 0 0" }}>
                    Catatan: Total {stats.words} kata melebihi batas nyaman {stats.budget} kata untuk klip {clipBudgetSec} detik —
                    padatkan sedikit agar ritme tetap tajam.
                  </p>
                ) : null}

                <div className="actionGroup" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={isBusy}
                    onClick={() => handleAddLine(seg.id, "narration")}
                  >
                    <PlusIcon size={13} />
                    <span>Tambah Narasi VO</span>
                  </button>
                  {!isPovGenre ? (
                    <button
                      type="button"
                      className="btn btnSm"
                      disabled={isBusy}
                      onClick={() => handleAddLine(seg.id, "dialogue")}
                    >
                      <PlusIcon size={13} />
                      <span>Tambah Dialog</span>
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>

        <div className="stepFooterBar">
          <p className="fieldHint" style={{ margin: 0 }}>
            {isExternalTts
              ? "Mode Audio-First TTS aktif: prompt Google Flow Veo otomatis memakai Foley SFX ONLY (0% lip-sync), dan audio TTS otomatis dicampur + auto-ducking di Pro Cinema Merger Tahap 4."
              : "Semua baris VO & pengunci suara di atas otomatis masuk ke prompt Google Flow Ingredients (Veo native audio + lip-sync)."}
          </p>
          <div className="actionGroup">
            {sb.assets.length > 0 ? (
              <button
                type="button"
                className="btn"
                disabled={isBusy}
                onClick={() => void onApproveVoAndExtractAssets()}
              >
                Ekstrak Ulang Aset
              </button>
            ) : null}
            <button
              type="button"
              className="btn btnPrimary btnLg"
              disabled={isBusy}
              onClick={() => void handleContinueAssets()}
            >
              <CheckIcon size={15} />
              <span>
                {sb.assets.length > 0
                  ? `ACC VO & Lanjut ke Aset ACC (${sb.assets.length})`
                  : "ACC VO & Ekstrak Aset ACC"}
              </span>
              <ArrowRightIcon size={15} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
