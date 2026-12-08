"use client";
import React, { useEffect, useMemo, useState } from "react";
import type { AspectRatio, EditStyle, ProviderProfile, StoryAsset, StoryboardData, StoryGenre, StorySegment } from "@/lib/types";
import { matchVisualStylePreset, uid, VISUAL_STYLE_PRESETS } from "@/lib/presets";
import { getGenreRulebook, getGenreSmartDefaults, isSecondPersonPovGenre, STORY_GENRE_LIST } from "@/lib/genreRules";
import {
  applyAnchorAssetToList,
  loadSavedCharacterAnchors,
  savedAnchorToStoryAsset,
  type SavedCharacterAnchor,
} from "@/lib/characterAnchor";
import { callAi, getApiKey } from "@/lib/storage";
import {
  auditStoryCoherence,
  buildCompleteScriptEndingPrompt,
  buildDynamicActPlan,
  buildFreshIdeaSparkPrompt,
  buildGenerateScriptPrompt,
  buildReviseScriptPrompt,
  buildStoryBlueprintPrompt,
  clampTargetPanels,
  clampTargetSegments,
  extractStorySpineFromScript,
  formatSegmentsToScript,
  getSelectedAssetImage,
  isScriptIncompleteOrTruncated,
  parseFreshIdeaSparkResponse,
  parseScriptIntoSegments,
} from "@/lib/storyboard";
import {
  inferMicrodramaShotDefaults,
  isSameLocation,
  resolveEditStyle,
  SHOT_TYPE_CATALOG,
} from "@/lib/flowContinuity";
import CharacterAnchorModal, { type CharacterAnchorSaveDraft } from "./CharacterAnchorModal";
import { ArrowRightIcon, CheckIcon, PlusIcon, SparklesIcon, TrashIcon } from "./Icons";

interface ScriptStepProps {
  projectName: string;
  sb: StoryboardData;
  textProfile: ProviderProfile;
  onRenameProject: (name: string) => void;
  onPatchSb: (patch: Partial<StoryboardData>) => void;
  onSyncDiscoveredModels: (
    profileId: string,
    discovered: { textModels: string[]; imageModels: string[]; fetchedAt: number },
  ) => void;
  onApproveAndGoVo: () => void;
  onOpenSettings: () => void;
  externalBusy: string;
}

const CLASSIC_SEGMENT_OPTIONS = [
  { value: 5, label: "5 Segmen (~40 dtk · Cepat)" },
  { value: 6, label: "6 Segmen (~48 dtk · Singkat)" },
  { value: 8, label: "8 Segmen (~64 dtk · Standar)" },
  { value: 10, label: "10 Segmen (~80 dtk · Drama Rapi)" },
  { value: 12, label: "12 Segmen (~96 dtk · Episodik)" },
];

const HYBRID_SEGMENT_OPTIONS = [
  { value: 8, label: "8 Segmen (~48 dtk · Hybrid Ringkas)" },
  { value: 10, label: "10 Segmen (~60 dtk · Hybrid Rekomendasi · ~20 Shot)" },
  { value: 12, label: "12 Segmen (~72 dtk · Hybrid Drama Penuh)" },
  { value: 16, label: "16 Segmen (~96 dtk · Hybrid Episodik)" },
];

const MICRODRAMA_SEGMENT_OPTIONS = [
  { value: 12, label: "12 Shot (~36 dtk · Fast-Cut Singkat)" },
  { value: 16, label: "16 Shot (~48 dtk · Fast-Cut Ideal)" },
  { value: 20, label: "20 Shot (~60 dtk · Fast-Cut Standar)" },
  { value: 24, label: "24 Shot (~72 dtk · Fast-Cut Penuh)" },
];

function buildStrengthenSpineInstruction(segCount: number, editStyle: EditStyle): string {
  const isMicrodrama = editStyle === "microdrama";
  const isHybrid = editStyle === "hybrid";
  const maxLocs = isMicrodrama || isHybrid ? "1–2 lokasi" : segCount >= 10 ? "1–3 lokasi" : "1–2 lokasi";
  if (isHybrid) {
    return `Rombak total naskah ini menjadi microdrama HYBRID ADAPTIVE TEPAT ${segCount} SEGMEN (~${segCount * 6} detik) yang RAPI, RUNUT, dan BERCERITA: (1) Kunci di ${maxLocs} dengan 1 pencahayaan seragam dan header lokasi PERSIS IDENTIK, (2) Selang-selingkan ~50–60% segmen dialog 2 arah tektokan (12–16 kata per segmen untuk klip 8 dtk multi-shot Veo sehingga wajah & suara 100% terkunci) dengan ~35–45% segmen bertanda [VISUAL ONLY] (insert tangan/benda tanpa wajah, aerial jembatan lokasi, atau reaksi diam 2–3 dtk), (3) Gunakan 2–3 tokoh inti ber-1 kostum ikonik (2 warna aksen) tanpa Narator acak di tengah adegan, dan (4) Tutup dengan kalimat hook tajam lalu segmen terakhir [VISUAL ONLY] reaksi wajah diam ~4,5 detik!`;
  }
  if (isMicrodrama) {
    return `Rombak total naskah ini menjadi microdrama fast-cut TEPAT ${segCount} SHOT (~${segCount * 3} detik, 2–4,5 detik/shot) yang RAPI, RUNUT, dan BERCERITA: (1) Kunci di ${maxLocs} dengan 1 pencahayaan seragam dan header lokasi PERSIS IDENTIK, (2) 1 segmen = 1 aksi atau 1 reaksi tunggal dengan ~30% shot bertanda [VISUAL ONLY] (insert tangan/benda tanpa wajah, aerial jembatan lokasi, atau reaksi diam), (3) Gunakan 2–3 tokoh inti dengan 1 kostum ikonik ber-2 warna aksen dan 100% dialog tokoh konsisten tanpa Narator acak (maks 6–12 kata per shot berdialog), (4) Pecah percakapan jadi shot-reverse-shot + reaksi wajah pendengar, dan (5) Tutup dengan pertanyaan/kalimat pemancing lalu shot terakhir [VISUAL ONLY] reaksi wajah diam 4,5 detik!`;
  }
  return `Rombak total naskah ini menjadi microdrama TEPAT ${segCount} SEGMEN (~${segCount * 8} detik) yang RAPI, RUNUT, MENYATU 1 BENANG MERAH, ANTI-LONCAT, dan BER-ABSOLUT PLOT TWIST VISUAL: (1) Kunci cerita di ${maxLocs} bersebelahan dalam 1 alur real-time dengan teks header lokasi PERSIS IDENTIK untuk segmen satu tempat agar Estafet Frame Akhir aktif penuh, (2) Pertahankan 2–3 tokoh inti yang benar-benar berkonflik dua arah + 1 benda benang merah fisik dari SEGMEN 1 sampai SEGMEN ${segCount} (hindari monolog motivasi abstrak sendirian), (3) Pastikan kalimat pertama tiap segmen melanjutkan LANGSUNG dari posisi tubuh & reaksi akhir segmen sebelumnya (tanpa time-skip acak), (4) Gunakan 1 POV suara konsisten (jangan menyelipkan Narator acak di tengah dialog tokoh) dan padatkan ucapan maksimal 12–15 kata per segmen agar pas di klip Veo 8 detik, dan (5) Hadirkan klimaks konfrontasi fisik nyata serta absolut plot twist 180 derajat yang terlihat jelas di babak akhir!`;
}

export default function ScriptStep({
  projectName,
  sb,
  textProfile,
  onRenameProject,
  onPatchSb,
  onSyncDiscoveredModels,
  onApproveAndGoVo,
  onOpenSettings,
  externalBusy,
}: ScriptStepProps) {
  const segments = useMemo<StorySegment[]>(() => {
    if (sb.segments && sb.segments.length > 0) {
      return sb.segments.map((s, idx) => ({
        ...s,
        index: idx + 1,
        targetPanels: clampTargetPanels(s.targetPanels),
      }));
    }
    return parseScriptIntoSegments(sb.scriptText, [], 2);
  }, [sb.segments, sb.scriptText]);

  const [editorMode, setEditorMode] = useState<"segments" | "raw">(() =>
    segments.length > 0 ? "segments" : "raw",
  );
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviseNote, setReviseNote] = useState("");
  const [lastBlueprint, setLastBlueprint] = useState("");
  const [anchorModalOpen, setAnchorModalOpen] = useState(false);
  const [editingAnchor, setEditingAnchor] = useState<StoryAsset | null>(null);
  const [savedLibrary, setSavedLibrary] = useState<SavedCharacterAnchor[]>([]);

  useEffect(() => {
    setSavedLibrary(loadSavedCharacterAnchors());
  }, [anchorModalOpen]);

  const activeGenre: StoryGenre = sb.genre ?? "umum";
  const editStyle: EditStyle = resolveEditStyle(sb.editStyle);
  const isHybrid = editStyle === "hybrid";
  const isMicrodrama = editStyle === "microdrama";
  const genreRule = getGenreRulebook(activeGenre);
  const targetSegments = clampTargetSegments(
    sb.targetSegments ?? (isHybrid ? 10 : isMicrodrama ? 16 : 8),
  );
  const segCountOptions = isHybrid
    ? HYBRID_SEGMENT_OPTIONS
    : isMicrodrama
      ? MICRODRAMA_SEGMENT_OPTIONS
      : CLASSIC_SEGMENT_OPTIONS;
  const estTotalSec = targetSegments * (isHybrid ? 6 : isMicrodrama ? 3 : 8);
  const targetActPlan = useMemo(
    () => buildDynamicActPlan(targetSegments, genreRule.actTitles),
    [targetSegments, genreRule.actTitles],
  );
  const strengthenSpineInstruction = useMemo(
    () => buildStrengthenSpineInstruction(targetSegments, editStyle),
    [targetSegments, editStyle],
  );
  const lockedCharacters = useMemo(
    () => sb.assets.filter((a) => a.category === "character" && (a.isAnchor || Boolean(a.anchorProfile))),
    [sb.assets],
  );

  const isBusy = Boolean(busy || externalBusy);
  const selectedPresetId = matchVisualStylePreset(sb.visualStyle);
  const selectedPreset = VISUAL_STYLE_PRESETS.find((p) => p.id === selectedPresetId);
  const wordCount = sb.scriptText.trim() ? sb.scriptText.trim().split(/\s+/).length : 0;
  const coherence = useMemo(
    () =>
      auditStoryCoherence({
        scriptText: sb.scriptText,
        segments,
        storySpine: sb.storySpine,
        frames: sb.frames,
        genre: activeGenre,
        assets: sb.assets,
        editStyle,
        seriesWorldRule: sb.seriesWorldRule,
      }),
    [sb.scriptText, segments, sb.storySpine, sb.frames, activeGenre, sb.assets, editStyle, sb.seriesWorldRule],
  );

  const handleSelectGenre = (nextGenre: StoryGenre) => {
    const defaults = getGenreSmartDefaults(nextGenre);
    const recPreset = VISUAL_STYLE_PRESETS.find((p) => p.id === defaults.recommendedVisualStyleId);
    const curIsPreset = selectedPresetId !== "custom";
    const isPovNext = isSecondPersonPovGenre(nextGenre);
    onPatchSb({
      genre: nextGenre,
      voAudioMode: defaults.voAudioMode,
      subtitleStyle: defaults.subtitleStyle,
      endCardStyle: defaults.endCardStyle,
      ...(curIsPreset && recPreset ? { visualStyle: recPreset.prompt } : {}),
      ...(isPovNext && defaults.aspectRatio ? { aspectRatio: defaults.aspectRatio } : {}),
      ...(isPovNext && defaults.targetSegments ? { targetSegments: defaults.targetSegments } : {}),
      ...(isPovNext && typeof defaults.burnSubtitles === "boolean"
        ? { burnSubtitles: defaults.burnSubtitles }
        : {}),
      ...(nextGenre === "pov-series"
        ? {
            episodeNumber: sb.episodeNumber ?? 1,
            episodeBadge: sb.episodeBadge?.trim() || `EPISODE ${sb.episodeNumber ?? 1}`,
          }
        : {}),
    });
  };

  const handleSaveAnchorFromModal = (draft: CharacterAnchorSaveDraft) => {
    const nextAssets = applyAnchorAssetToList(sb.assets, draft);
    onPatchSb({ assets: nextAssets });
    setAnchorModalOpen(false);
    setEditingAnchor(null);
    setSavedLibrary(loadSavedCharacterAnchors());
    setNotice(`Karakter tetap "${draft.name}" dikunci di proyek ini. AI naskah akan langsung memakainya.`);
  };

  const handleAttachSavedAnchor = (saved: SavedCharacterAnchor) => {
    const exists = sb.assets.some(
      (a) => a.category === "character" && a.name.trim().toLowerCase() === saved.name.trim().toLowerCase(),
    );
    if (exists) {
      setNotice(`Karakter "${saved.name}" sudah terpasang di proyek ini.`);
      return;
    }
    const asset = savedAnchorToStoryAsset(saved, uid());
    onPatchSb({ assets: [asset, ...sb.assets] });
    setNotice(`Karakter tetap "${saved.name}" diambil dari pustaka dan dikunci untuk naskah ini.`);
  };

  const handleRemoveLockedAnchor = (assetId: string) => {
    onPatchSb({ assets: sb.assets.filter((a) => a.id !== assetId) });
  };

  const commitSegments = (nextList: StorySegment[]) => {
    const normalized = nextList.map((s, idx) => ({
      ...s,
      index: idx + 1,
      targetPanels: clampTargetPanels(s.targetPanels),
    }));
    onPatchSb({
      editStyle,
      segments: normalized,
      scriptText: formatSegmentsToScript(normalized),
      scriptApproved: false,
    });
  };

  const handleUpdateSegment = (segId: string, patch: Partial<StorySegment>) => {
    const next = segments.map((s) => (s.id === segId ? { ...s, ...patch } : s));
    commitSegments(next);
  };

  const handleAddSegment = () => {
    const nextIdx = segments.length + 1;
    const fresh: StorySegment = {
      id: uid(),
      index: nextIdx,
      title: `Segmen ${nextIdx}`,
      locationHint: "",
      scriptContent: "",
      targetPanels: 2,
    };
    commitSegments([...segments, fresh]);
    setEditorMode("segments");
  };

  const handleDeleteSegment = (segId: string) => {
    if (segments.length <= 1) return;
    commitSegments(segments.filter((s) => s.id !== segId));
  };

  const handleRawScriptChange = (value: string) => {
    const { storySpine: parsedSpine, continuityNotes: parsedContinuity, cleanScript } = extractStorySpineFromScript(value);
    const parsed = parseScriptIntoSegments(cleanScript, segments, 2);
    onPatchSb({
      editStyle,
      scriptText: value,
      ...(parsedSpine ? { storySpine: parsedSpine } : {}),
      ...(parsedContinuity ? { continuityNotes: parsedContinuity } : {}),
      segments: parsed,
      scriptApproved: false,
    });
  };

  const handleSparkFreshIdea = async () => {
    setBusy(`Meracik ide cerita segar, runut & ber-plot twist (${genreRule.label})...`);
    setError("");
    setNotice("");
    try {
      const built = buildFreshIdeaSparkPrompt({
        genre: activeGenre,
        seedTopic: sb.idea.trim() || projectName.trim(),
        lockedCharacters,
        targetSegments,
        editStyle,
        seriesWorldRule: sb.seriesWorldRule,
        episodeNumber: sb.episodeNumber,
      });
      const res = await callAi(textProfile, "text", {
        ...built,
        creativeMode: true,
        temperature: 0.95,
      });
      if (res.discovered) onSyncDiscoveredModels(textProfile.id, res.discovered);
      if (!res.ok || !res.text?.trim()) {
        setError(res.error || "AI gagal meracik ide segar. Periksa Pengaturan AI.");
        return;
      }
      const sparked = parseFreshIdeaSparkResponse(res.text);
      if (sparked.title) onRenameProject(sparked.title);
      if (sparked.idea) onPatchSb({ idea: sparked.idea });
      setNotice(
        `Ide segar + benih plot twist siap${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}! Langsung klik Generate Naskah Runut + Twist (AI).`,
      );
    } catch (err) {
      setError(`Gagal meracik ide segar: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const usesWebExtText =
    textProfile.kind === "GeminiWebExtension" ||
    (textProfile.kind === "Gemini" && !getApiKey(textProfile.id));

  const completeIfTruncated = async (params: {
    rawText: string;
    idea: string;
    existingSegments: StorySegment[];
  }): Promise<{
    storySpine: string;
    continuityNotes: string;
    cleanScript: string;
    segments: StorySegment[];
    autoCompleted: boolean;
    notAScript?: boolean;
  }> => {
    const first = extractStorySpineFromScript(params.rawText.trim());
    const firstSegs = parseScriptIntoSegments(first.cleanScript, params.existingSegments, 2);
    const hasExplicitSegHeading = /^\s*(?:#{1,3}\s*)?(?:\*{0,2})(?:SEGMEN|SEGMENT|ADEGAN|SCENE|BABAK)\s*1\b/im.test(
      first.cleanScript,
    );
    // ANTI-SPAM GUARD: If AI replied conversationally (no SEGMEN heading & < 2 segments), DO NOT fire another chat!
    if (!hasExplicitSegHeading && firstSegs.length < 2) {
      return {
        storySpine: first.storySpine,
        continuityNotes: first.continuityNotes,
        cleanScript: first.cleanScript,
        segments: firstSegs,
        autoCompleted: false,
        notAScript: true,
      };
    }

    const check = isScriptIncompleteOrTruncated(firstSegs, targetSegments, activeGenre);
    if (!check.incomplete) {
      return {
        storySpine: first.storySpine,
        continuityNotes: first.continuityNotes,
        cleanScript: first.cleanScript,
        segments: firstSegs,
        autoCompleted: false,
      };
    }

    // On Gemini Web Extension, avoid firing an extra chat unless a genuine multi-segment draft got cut off mid-way
    if (usesWebExtText && firstSegs.length < 3) {
      return {
        storySpine: first.storySpine,
        continuityNotes: first.continuityNotes,
        cleanScript: first.cleanScript,
        segments: firstSegs,
        autoCompleted: false,
      };
    }

    setBusy(`Melengkapi naskah hingga ${targetSegments} segmen agar klimaks & plot twist selesai utuh...`);
    try {
      const fixBuilt = buildCompleteScriptEndingPrompt({
        projectName: projectName.trim() || "Proyek Storyboard",
        idea: params.idea,
        genre: activeGenre,
        storySpine: first.storySpine || sb.storySpine,
        incompleteScript: params.rawText.trim(),
        lockedCharacters,
        targetSegments,
        editStyle,
        seriesWorldRule: sb.seriesWorldRule,
        episodeNumber: sb.episodeNumber,
      });
      const fixRes = await callAi(textProfile, "text", {
        ...fixBuilt,
        creativeMode: true,
        temperature: 0.78,
      });
      if (fixRes.discovered) onSyncDiscoveredModels(textProfile.id, fixRes.discovered);
      if (fixRes.ok && fixRes.text?.trim()) {
        const second = extractStorySpineFromScript(fixRes.text.trim());
        const secondSegs = parseScriptIntoSegments(second.cleanScript, params.existingSegments, 2);
        const secondCheck = isScriptIncompleteOrTruncated(secondSegs, targetSegments, activeGenre);
        const improved =
          (!secondCheck.incomplete && secondSegs.length >= Math.min(4, targetSegments)) ||
          secondSegs.length > firstSegs.length ||
          (secondSegs.length === firstSegs.length &&
            second.cleanScript.length > first.cleanScript.length + 40);
        if (improved && secondSegs.length > 0) {
          return {
            storySpine: second.storySpine || first.storySpine,
            continuityNotes: second.continuityNotes || first.continuityNotes,
            cleanScript: second.cleanScript,
            segments: secondSegs,
            autoCompleted: true,
          };
        }
      }
    } catch {
      // Fall back gracefully to initial draft if auto-completion fails
    }

    return {
      storySpine: first.storySpine,
      continuityNotes: first.continuityNotes,
      cleanScript: first.cleanScript,
      segments: firstSegs,
      autoCompleted: false,
    };
  };

  const handleGenerateScript = async () => {
    const idea = sb.idea.trim() || projectName.trim();
    if (!idea) {
      setError("Tulis ide cerita terlebih dahulu (atau klik 'Ide Segar + Twist (AI)') sebelum generate naskah.");
      return;
    }
    setError("");
    setNotice("");
    try {
      let blueprint = "";
      // On Gemini Web Extension, run ONE single clean chat (no 2-3 chat spam across browser tabs!)
      if (!usesWebExtText) {
        setBusy(`Tahap 1/2 · Mengunci lokasi tunggal, benang merah, benda kunci & plot twist (${genreRule.label})...`);
        try {
          const bpBuilt = buildStoryBlueprintPrompt({
            projectName: projectName.trim() || "Proyek Storyboard",
            idea,
            genre: activeGenre,
            lockedCharacters,
            targetSegments,
            editStyle,
            seriesWorldRule: sb.seriesWorldRule,
            episodeNumber: sb.episodeNumber,
          });
          const bpRes = await callAi(textProfile, "text", {
            ...bpBuilt,
            creativeMode: true,
            temperature: 0.88,
          });
          if (bpRes.discovered) onSyncDiscoveredModels(textProfile.id, bpRes.discovered);
          if (bpRes.ok && bpRes.text?.trim()) {
            blueprint = bpRes.text.trim();
          }
        } catch {
          // Non-fatal: proceed directly to full script generation if blueprint pass fails
        }
      }

      setBusy(
        usesWebExtText
          ? `Menulis naskah ${isMicrodrama ? "microdrama fast-cut" : "sinematik"} ${targetSegments} ${isMicrodrama ? "shot" : "segmen"} di Gemini Web (${genreRule.label} · 1 chat)...`
          : `Tahap 2/2 · Menulis naskah ${targetSegments} ${isMicrodrama ? "shot cepat (2–4,5 dtk)" : "segmen"} anti-loncat (${genreRule.label})...`,
      );
      const built = buildGenerateScriptPrompt({
        projectName: projectName.trim() || "Proyek Storyboard",
        idea,
        genre: activeGenre,
        visualStyle: sb.visualStyle,
        aspectRatio: sb.aspectRatio,
        lockedCharacters,
        storyBlueprint: blueprint || undefined,
        targetSegments,
        editStyle,
        seriesWorldRule: sb.seriesWorldRule,
        episodeNumber: sb.episodeNumber,
      });
      const res = await callAi(textProfile, "text", {
        ...built,
        creativeMode: true,
        temperature: 0.8,
      });
      if (res.discovered) onSyncDiscoveredModels(textProfile.id, res.discovered);
      if (!res.ok || !res.text?.trim()) {
        setError(res.error || "AI gagal membuat naskah. Periksa koneksi AI / Pengaturan.");
        return;
      }
      const finalized = await completeIfTruncated({
        rawText: res.text,
        idea,
        existingSegments: [],
      });
      if (finalized.notAScript) {
        setError(
          `AI tidak mengembalikan format SEGMEN 1–${targetSegments} (kemungkinan prompt terpotong di tab Gemini Web). Pastikan ekstensi nmcGen Bridge sudah v2.9.5 atau refresh halaman lalu klik Generate sekali lagi.`,
        );
        return;
      }
      const shapedSegments =
        isMicrodrama || isHybrid || isSecondPersonPovGenre(activeGenre)
          ? inferMicrodramaShotDefaults(finalized.segments, editStyle, activeGenre)
          : finalized.segments;
      setLastBlueprint(blueprint);
      onPatchSb({
        editStyle,
        storySpine: finalized.storySpine || sb.storySpine || "",
        ...(finalized.continuityNotes ? { continuityNotes: finalized.continuityNotes } : {}),
        scriptText: finalized.cleanScript,
        segments: shapedSegments,
        scriptApproved: false,
      });
      if (shapedSegments.length > 0) setEditorMode("segments");
      setNotice(
        `Naskah ${genreRule.badge} selesai (${shapedSegments.length || 1} ${isMicrodrama ? "shot" : "segmen"}${blueprint ? " · Cetak Biru Continuity" : ""}${finalized.autoCompleted ? " · Otomatis dilengkapi" : ""}${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}).`,
      );
    } catch (err) {
      setError(`Gagal generate naskah: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const handleReviseScript = async (instructionOverride?: string) => {
    if (!sb.scriptText.trim()) {
      setError("Belum ada naskah untuk direvisi.");
      return;
    }
    const instruction = (instructionOverride ?? reviseNote).trim();
    if (!instruction) {
      setError("Tulis instruksi revisi terlebih dahulu (misal: kunci di 1 lokasi saja dan perkuat twist akhir).");
      return;
    }
    const isFullTwistDoctor = instructionOverride === strengthenSpineInstruction;
    setError("");
    setNotice("");
    try {
      let blueprint = "";
      if (isFullTwistDoctor && !usesWebExtText) {
        setBusy(`Tahap 1/2 · Merancang ulang benang merah & rantai estafet ${targetSegments} segmen anti-loncat...`);
        try {
          const bpBuilt = buildStoryBlueprintPrompt({
            projectName: projectName.trim() || "Proyek Storyboard",
            idea: sb.idea.trim() || projectName.trim(),
            genre: activeGenre,
            lockedCharacters,
            existingScript: sb.scriptText,
            targetSegments,
            editStyle,
            seriesWorldRule: sb.seriesWorldRule,
            episodeNumber: sb.episodeNumber,
          });
          const bpRes = await callAi(textProfile, "text", {
            ...bpBuilt,
            creativeMode: true,
            temperature: 0.88,
          });
          if (bpRes.discovered) onSyncDiscoveredModels(textProfile.id, bpRes.discovered);
          if (bpRes.ok && bpRes.text?.trim()) {
            blueprint = bpRes.text.trim();
          }
        } catch {
          // Proceed to revise pass if blueprint pass fails
        }
      }
      setBusy(
        isFullTwistDoctor
          ? usesWebExtText
            ? `Merangkai ulang naskah ${targetSegments} ${isMicrodrama ? "shot" : "segmen"} di Gemini Web (1 chat)...`
            : `Tahap 2/2 · Merangkai ulang naskah ${targetSegments} ${isMicrodrama ? "shot cepat" : "segmen"} anti-loncat...`
          : "Merevisi naskah per segmen sesuai catatan Anda...",
      );

      const built = buildReviseScriptPrompt({
        projectName: projectName.trim() || "Proyek Storyboard",
        idea: sb.idea,
        genre: activeGenre,
        storySpine: sb.storySpine,
        currentScript: sb.scriptText,
        instruction,
        lockedCharacters,
        storyBlueprint: blueprint || undefined,
        targetSegments,
        editStyle,
        seriesWorldRule: sb.seriesWorldRule,
        episodeNumber: sb.episodeNumber,
      });
      const res = await callAi(textProfile, "text", {
        ...built,
        creativeMode: true,
        temperature: isFullTwistDoctor ? 0.8 : 0.75,
      });
      if (res.discovered) onSyncDiscoveredModels(textProfile.id, res.discovered);
      if (!res.ok || !res.text?.trim()) {
        setError(res.error || "AI gagal merevisi naskah.");
        return;
      }
      const finalized = await completeIfTruncated({
        rawText: res.text,
        idea: sb.idea.trim() || projectName.trim(),
        existingSegments: segments,
      });
      if (finalized.notAScript) {
        setError(
          `AI tidak mengembalikan format SEGMEN 1–${targetSegments}. Pastikan tab Gemini Web bersih & ekstensi sudah v2.9.5 lalu ulangi.`,
        );
        return;
      }
      const shapedSegments =
        isMicrodrama || isHybrid || isSecondPersonPovGenre(activeGenre)
          ? inferMicrodramaShotDefaults(finalized.segments, editStyle, activeGenre)
          : finalized.segments;
      if (blueprint) setLastBlueprint(blueprint);
      onPatchSb({
        editStyle,
        storySpine: finalized.storySpine || sb.storySpine || "",
        ...(finalized.continuityNotes ? { continuityNotes: finalized.continuityNotes } : {}),
        scriptText: finalized.cleanScript,
        segments: shapedSegments,
        scriptApproved: false,
      });
      if (finalized.segments.length > 0) setEditorMode("segments");
      if (!instructionOverride) setReviseNote("");
      setNotice(
        `Naskah berhasil dirangkai ulang (${finalized.segments.length || 1} segmen${blueprint ? " · Benang Merah & Estafet Baru" : ""}${finalized.autoCompleted ? " · Ending otomatis dilengkapi" : ""}${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}).`,
      );
    } catch (err) {
      setError(`Gagal merevisi naskah: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="stepContainer">
      <div className="compactHeaderRow">
        <div className="metaInline">
          <h2 className="compactStepTitle">Naskah</h2>
          <span className="metaTag mono">
            {genreRule.badge} · {targetSegments} {isMicrodrama ? "shot" : "segmen"} (~{estTotalSec}s)
          </span>
        </div>
        {sb.scriptApproved ? (
          <span className="statusBadge" data-tone="ok">
            <CheckIcon size={12} />
            <span>ACC</span>
          </span>
        ) : null}
      </div>

      {busy || externalBusy ? (
        <div className="alertBox" role="status">
          {busy || externalBusy}
        </div>
      ) : null}
      {error ? (
        <div className="alertBox alertBoxRow" data-tone="error" role="alert">
          <span>
            {error}{" "}
            <button type="button" className="btn btnSm" style={{ marginLeft: 6 }} onClick={onOpenSettings}>
              Pengaturan AI
            </button>
          </span>
          <button type="button" className="alertDismissBtn" onClick={() => setError("")} aria-label="Tutup">
            ×
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="alertBox alertBoxRow" data-tone="ok" role="status">
          <span>{notice}</span>
          <button type="button" className="alertDismissBtn" onClick={() => setNotice("")} aria-label="Tutup">
            ×
          </button>
        </div>
      ) : null}

      <div className="scriptLayout">
        {/* Left column: Compact All-in-One Story Setup */}
        <section className="panelCard" aria-label="Pengaturan cerita dan gaya video">
          {/* 1. Ide / Premis FIRST */}
          <div className="fieldGroup">
            <div className="metaInline" style={{ justifyContent: "space-between", width: "100%" }}>
              <label className="fieldLabel" htmlFor="sb-idea">
                Ide Cerita / Premis
              </label>
              <button
                type="button"
                className="btn btnSm"
                disabled={isBusy}
                onClick={() => void handleSparkFreshIdea()}
                title="Buat premis baru otomatis via AI"
              >
                <SparklesIcon size={12} />
                <span>Ide AI</span>
              </button>
            </div>
            <textarea
              id="sb-idea"
              className="textarea"
              style={{ minHeight: 86 }}
              value={sb.idea}
              disabled={isBusy}
              onChange={(e) => onPatchSb({ idea: e.target.value })}
              placeholder={
                activeGenre === "pov-explainer"
                  ? "Mis. Kalau kamu membangun rumah di dalam bukit / mencetak uang 1 triliun sendiri..."
                  : activeGenre === "pov-series"
                    ? "Mis. Kamu bangun di ruangan miniatur kayu dengan kotak surat dari masa depan..."
                    : "Tulis ide singkat 1–3 kalimat, atau klik Ide AI..."
              }
            />
          </div>

          {/* 2. All Video Choices together in a compact 2-column grid */}
          <div className="compactFormGrid">
            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-genre">
                Tema Video
              </label>
              <select
                id="sb-genre"
                className="select inputSm"
                value={activeGenre}
                disabled={isBusy}
                onChange={(e) => handleSelectGenre(e.target.value as StoryGenre)}
              >
                {STORY_GENRE_LIST.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-style-preset">
                Gaya Visual
              </label>
              <select
                id="sb-style-preset"
                className="select inputSm"
                value={selectedPresetId}
                disabled={isBusy}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "custom") return;
                  const preset = VISUAL_STYLE_PRESETS.find((p) => p.id === val);
                  if (preset) onPatchSb({ visualStyle: preset.prompt });
                }}
              >
                {VISUAL_STYLE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
                <option value="custom">Kustom</option>
              </select>
            </div>

            <div className="fieldGroup">
              <span className="fieldLabel">Rasio</span>
              <div className="compactSegBar" role="radiogroup" aria-label="Rasio Frame">
                {(["9:16", "16:9"] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    role="radio"
                    aria-checked={sb.aspectRatio === ratio}
                    className="compactSegOption mono"
                    data-active={sb.aspectRatio === ratio}
                    disabled={isBusy}
                    onClick={() => onPatchSb({ aspectRatio: ratio })}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-target-segments">
                Jumlah {isMicrodrama ? "Shot" : "Segmen"}
              </label>
              <div className="stepperInputGroup">
                <button
                  type="button"
                  className="btn btnSm btnIcon"
                  style={{ minWidth: 30, padding: 0 }}
                  disabled={isBusy || targetSegments <= 4}
                  aria-label="Kurangi segmen"
                  onClick={() => onPatchSb({ targetSegments: clampTargetSegments(targetSegments - 1) })}
                >
                  −
                </button>
                <select
                  id="sb-target-segments"
                  className="select inputSm mono"
                  value={segCountOptions.some((o) => o.value === targetSegments) ? targetSegments : "custom"}
                  disabled={isBusy}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) onPatchSb({ targetSegments: clampTargetSegments(val) });
                  }}
                >
                  {segCountOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.value} (~{opt.value * (isHybrid ? 6 : isMicrodrama ? 3 : 8)}s)
                    </option>
                  ))}
                  {!segCountOptions.some((o) => o.value === targetSegments) ? (
                    <option value="custom">
                      {targetSegments} (~{estTotalSec}s)
                    </option>
                  ) : null}
                </select>
                <button
                  type="button"
                  className="btn btnSm btnIcon"
                  style={{ minWidth: 30, padding: 0 }}
                  disabled={isBusy || targetSegments >= 24}
                  aria-label="Tambah segmen"
                  onClick={() => onPatchSb({ targetSegments: clampTargetSegments(targetSegments + 1) })}
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* 3. Compact 1-row Ritme Segmented Control */}
          <div className="fieldGroup">
            <span className="fieldLabel">Ritme Cutting</span>
            <div className="compactSegBar" role="radiogroup" aria-label="Mode Ritme dan Cutting">
              <button
                type="button"
                role="radio"
                aria-checked={isHybrid}
                className="compactSegOption"
                data-active={isHybrid}
                disabled={isBusy}
                title="Dialog 8s multi-shot + insert/aksi 4s fast-cut"
                onClick={() =>
                  onPatchSb({
                    editStyle: "hybrid",
                    targetSegments: targetSegments < 8 || targetSegments > 16 ? 10 : targetSegments,
                    segments: segments.length > 0 ? inferMicrodramaShotDefaults(segments, "hybrid", activeGenre) : sb.segments,
                  })
                }
              >
                Hybrid (Rekom.)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={isMicrodrama}
                className="compactSegOption"
                data-active={isMicrodrama}
                disabled={isBusy}
                title="Fast-cut 4s/shot"
                onClick={() =>
                  onPatchSb({
                    editStyle: "microdrama",
                    targetSegments: targetSegments < 12 ? 16 : targetSegments,
                    segments: segments.length > 0 ? inferMicrodramaShotDefaults(segments, "microdrama", activeGenre) : sb.segments,
                  })
                }
              >
                Fast-Cut (4s)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!isHybrid && !isMicrodrama}
                className="compactSegOption"
                data-active={!isHybrid && !isMicrodrama}
                disabled={isBusy}
                title="Klasik 8s/klip"
                onClick={() =>
                  onPatchSb({
                    editStyle: "classic",
                    targetSegments: targetSegments > 12 ? 8 : targetSegments,
                  })
                }
              >
                Klasik (8s)
              </button>
            </div>
          </div>

          {/* Conditional POV: Series compact row */}
          {activeGenre === "pov-series" ? (
            <div className="fieldRow" style={{ gridTemplateColumns: "84px 1fr", gap: 8 }}>
              <div className="fieldGroup">
                <label className="fieldLabel" htmlFor="sb-episode-num">
                  Episode
                </label>
                <input
                  id="sb-episode-num"
                  type="number"
                  min={1}
                  max={999}
                  className="input inputSm mono"
                  value={sb.episodeNumber ?? 1}
                  disabled={isBusy}
                  onChange={(e) => {
                    const ep = Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1)));
                    onPatchSb({
                      episodeNumber: ep,
                      episodeBadge: `EPISODE ${ep}`,
                    });
                  }}
                />
              </div>
              <div className="fieldGroup">
                <label className="fieldLabel" htmlFor="sb-world-rule">
                  Aturan Dunia (World Rule)
                </label>
                <input
                  id="sb-world-rule"
                  className="input inputSm"
                  value={sb.seriesWorldRule ?? ""}
                  disabled={isBusy}
                  onChange={(e) => onPatchSb({ seriesWorldRule: e.target.value })}
                  placeholder="Kunci aturan konsisten serial..."
                />
              </div>
            </div>
          ) : null}

          {/* Show locked characters inline ONLY when at least 1 is locked */}
          {lockedCharacters.length > 0 ? (
            <div className="lockedCastRow">
              {lockedCharacters.map((c) => {
                const thumb = getSelectedAssetImage(c);
                return (
                  <div key={c.id} className="lockedCastPill">
                    {thumb ? <img src={thumb} alt={c.name} width={28} height={28} className="lockedCastThumb" /> : null}
                    <div className="lockedCastInfo">
                      <strong>{c.name}</strong>
                      <span>{c.anchorProfile?.personality || c.roleInScript}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btnGhost btnSm"
                      onClick={() => {
                        setEditingAnchor(c);
                        setAnchorModalOpen(true);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btnGhost btnSm btnIcon"
                      aria-label={`Lepas karakter ${c.name}`}
                      onClick={() => handleRemoveLockedAnchor(c.id)}
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Primary CTA directly reachable without scrolling */}
          <button
            type="button"
            className="btn btnPrimary btnLg"
            disabled={isBusy}
            onClick={() => void handleGenerateScript()}
          >
            <SparklesIcon size={15} />
            <span>
              {sb.scriptText.trim() ? "Generate Ulang Naskah (AI)" : "Generate Naskah (AI)"}
            </span>
          </button>

          {/* Optional & Advanced Settings neatly collapsed */}
          <details className="subtleDetails">
            <summary>
              Opsi Lanjutan · Judul, Karakter Tetap ({lockedCharacters.length}), Gaya EN &amp; Aturan
            </summary>
            <div className="subtleDetailsBody">
              <div className="fieldGroup">
                <label className="fieldLabel" htmlFor="sb-project-name">
                  Judul Proyek
                </label>
                <input
                  id="sb-project-name"
                  className="input inputSm"
                  value={projectName}
                  disabled={isBusy}
                  onChange={(e) => onRenameProject(e.target.value)}
                  placeholder="Nama proyek..."
                />
              </div>

              <div className="fieldGroup">
                <div className="metaInline" style={{ justifyContent: "space-between", width: "100%" }}>
                  <span className="fieldLabel">Karakter Tetap / Anchor (Opsional)</span>
                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={isBusy}
                    onClick={() => {
                      setEditingAnchor(null);
                      setAnchorModalOpen(true);
                    }}
                  >
                    <PlusIcon size={12} />
                    <span>Buat Karakter</span>
                  </button>
                </div>
                {savedLibrary.length > 0 ? (
                  <div className="savedAnchorQuickRow">
                    {savedLibrary.slice(0, 6).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="btn btnGhost btnSm"
                        disabled={isBusy}
                        onClick={() => handleAttachSavedAnchor(item)}
                      >
                        + {item.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="fieldGroup">
                <label className="fieldLabel" htmlFor="sb-visual-en">
                  Prompt Gaya Visual (EN){selectedPreset ? ` · ${selectedPreset.summary}` : ""}
                </label>
                <input
                  id="sb-visual-en"
                  className="input inputSm"
                  value={sb.visualStyle}
                  disabled={isBusy}
                  onChange={(e) => onPatchSb({ visualStyle: e.target.value })}
                  placeholder="Gaya visual dalam bahasa Inggris..."
                />
              </div>

              <div className="genreRuleBox">
                <div className="metaInline" style={{ justifyContent: "space-between", width: "100%" }}>
                  <strong style={{ fontSize: 12 }}>{genreRule.label}</strong>
                  <span className="metaTag mono">{genreRule.voiceBalanceLabel}</span>
                </div>
                <p className="fieldHint" style={{ margin: 0 }}>
                  {targetActPlan.summary}
                </p>
                <ul className="genreRuleList">
                  {genreRule.scriptRules.map((r, i) => (
                    <li key={`sr-${i}`}>{r}</li>
                  ))}
                  {genreRule.forbiddenRules.map((f, i) => (
                    <li key={`fr-${i}`} className="genreForbidItem">
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </details>
        </section>

        {/* Right column: Clean Segmented Script Editor */}
        <section className="panelCard scriptEditorCard" aria-label="Editor naskah per segmen">
          <div className="panelHead">
            <div className="metaInline">
              <h3>Naskah</h3>
              {segments.length > 0 ? (
                <span className="metaTag mono">{segments.length} klip</span>
              ) : null}
              <span className="metaTag mono">{wordCount} kata</span>
            </div>

            <div className="segToggle" role="tablist" aria-label="Tampilan editor naskah">
              <button
                type="button"
                role="tab"
                className="segBtn"
                aria-selected={editorMode === "segments"}
                onClick={() => setEditorMode("segments")}
              >
                Segmen ({segments.length})
              </button>
              <button
                type="button"
                role="tab"
                className="segBtn"
                aria-selected={editorMode === "raw"}
                onClick={() => setEditorMode("raw")}
              >
                Teks Utuh
              </button>
            </div>
          </div>

          {sb.scriptText.trim() && !coherence.ok ? (
            <div className="alertBox alertBoxRow" data-tone="warn" role="status">
              <span>{coherence.warnings[0]}</span>
              <button
                type="button"
                className="btn btnSm"
                disabled={isBusy}
                onClick={() => void handleReviseScript(strengthenSpineInstruction)}
              >
                <SparklesIcon size={12} />
                <span>Rapikan AI</span>
              </button>
            </div>
          ) : null}

          {editorMode === "segments" ? (
            segments.length === 0 ? (
              <div className="segmentEmptyBox">
                <p>Belum ada naskah. Klik Generate Naskah (AI) atau tambah segmen manual.</p>
                <div className="actionGroup" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={isBusy}
                    onClick={handleAddSegment}
                  >
                    <PlusIcon size={13} />
                    <span>Tambah Segmen</span>
                  </button>
                  <button
                    type="button"
                    className="btn btnGhost btnSm"
                    disabled={isBusy}
                    onClick={() => setEditorMode("raw")}
                  >
                    Tempel Teks
                  </button>
                </div>
              </div>
            ) : (
              <div className="scriptSegmentList">
                {segments.map((seg, idx) => {
                  const prevSeg = idx > 0 ? segments[idx - 1] : undefined;
                  const sameLoc = isSameLocation(prevSeg, seg);
                  return (
                    <article key={seg.id} className="scriptSegmentCard">
                      <div className="scriptSegmentHead">
                        <div className="metaInline" style={{ gap: 5 }}>
                          <span className="frameIndexPill mono">
                            {String(seg.index).padStart(2, "0")}
                          </span>
                          {seg.flowClipSec ? (
                            <span className="metaTag mono">{seg.flowClipSec}s</span>
                          ) : null}
                          {seg.shotType && SHOT_TYPE_CATALOG[seg.shotType] ? (
                            <span className="metaTag">{SHOT_TYPE_CATALOG[seg.shotType].shortLabel}</span>
                          ) : null}
                          {prevSeg ? (
                            <span className="metaTag mono" data-tone={sameLoc ? "ok" : "warn"}>
                              {sameLoc ? "Estafet" : "Pindah"}
                            </span>
                          ) : null}
                        </div>

                        <div className="actionGroup">
                          {prevSeg && !sameLoc && prevSeg.locationHint.trim() ? (
                            <button
                              type="button"
                              className="btn btnGhost btnSm"
                              disabled={isBusy}
                              onClick={() => handleUpdateSegment(seg.id, { locationHint: prevSeg.locationHint })}
                              title={`Samakan lokasi dengan Segmen ${prevSeg.index}`}
                            >
                              Samakan Lokasi
                            </button>
                          ) : null}
                          {segments.length > 1 ? (
                            <button
                              type="button"
                              className="btn btnGhost btnSm btnIcon"
                              disabled={isBusy}
                              title={`Hapus Segmen ${seg.index}`}
                              aria-label={`Hapus Segmen ${seg.index}`}
                              onClick={() => handleDeleteSegment(seg.id)}
                            >
                              <TrashIcon size={13} />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="fieldRow">
                        <input
                          aria-label={`Judul Segmen ${seg.index}`}
                          className="input inputSm"
                          value={seg.title}
                          disabled={isBusy}
                          onChange={(e) => handleUpdateSegment(seg.id, { title: e.target.value })}
                          placeholder={`Judul Segmen ${seg.index}`}
                        />
                        <input
                          aria-label={`Lokasi Segmen ${seg.index}`}
                          className="input inputSm"
                          value={seg.locationHint}
                          disabled={isBusy}
                          onChange={(e) => handleUpdateSegment(seg.id, { locationHint: e.target.value })}
                          placeholder="Lokasi (mis. INT. KAMAR - MALAM)"
                        />
                      </div>

                      <textarea
                        aria-label={`Isi naskah Segmen ${seg.index}`}
                        className="textarea scriptSegTextarea"
                        value={seg.scriptContent}
                        disabled={isBusy}
                        onChange={(e) => handleUpdateSegment(seg.id, { scriptContent: e.target.value })}
                        placeholder="Aksi & dialog segmen..."
                      />
                    </article>
                  );
                })}

                <button
                  type="button"
                  className="btn btnSm addSegmentBtn"
                  disabled={isBusy}
                  onClick={handleAddSegment}
                >
                  <PlusIcon size={13} />
                  <span>Tambah Segmen {segments.length + 1}</span>
                </button>
              </div>
            )
          ) : (
            <textarea
              id="sb-script-text"
              aria-label="Isi naskah cerita utuh"
              className="textarea scriptTextarea"
              value={sb.scriptText}
              disabled={isBusy}
              onChange={(e) => handleRawScriptChange(e.target.value)}
              placeholder={"Tempel/tulis naskah di sini...\nFormat opsional: SEGMEN 1 — Judul | EXT. LOKASI - WAKTU"}
            />
          )}

          {sb.scriptText.trim() ? (
            <>
              <div className="quickReviseRow">
                <input
                  aria-label="Instruksi revisi naskah"
                  className="input inputSm"
                  value={reviseNote}
                  disabled={isBusy}
                  onChange={(e) => setReviseNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleReviseScript();
                    }
                  }}
                  placeholder="Instruksi revisi AI (mis. perkuat twist akhir)..."
                />
                <button
                  type="button"
                  className="btn btnSm"
                  disabled={isBusy || !reviseNote.trim()}
                  onClick={() => void handleReviseScript()}
                >
                  Revisi
                </button>
                <button
                  type="button"
                  className="btn btnSm"
                  disabled={isBusy}
                  onClick={() => void handleReviseScript(strengthenSpineInstruction)}
                  title="Rangkai ulang seluruh segmen agar alur & twist lebih tajam"
                >
                  <SparklesIcon size={12} />
                  <span>Rapikan Alur</span>
                </button>
              </div>

              {(sb.storySpine?.trim() || lastBlueprint || segments.length >= 2) ? (
                <details className="subtleDetails">
                  <summary>
                    Benang Merah{segments.length >= 2 && coherence.locationCount > 0 ? ` · ${coherence.locationCount} lokasi · ${coherence.relayPairs}/${segments.length - 1} estafet` : ""}
                  </summary>
                  <div className="subtleDetailsBody">
                    <input
                      id="sb-story-spine"
                      aria-label="Benang Merah Cerita"
                      className="input inputSm"
                      value={sb.storySpine || ""}
                      disabled={isBusy}
                      onChange={(e) => onPatchSb({ storySpine: e.target.value })}
                      placeholder="Ringkasan 1 kalimat alur utama..."
                    />
                    {lastBlueprint ? (
                      <pre style={{ whiteSpace: "pre-wrap", margin: 0, fontSize: 11.5, lineHeight: 1.45, fontFamily: "inherit", color: "var(--ink-muted)" }}>
                        {lastBlueprint}
                      </pre>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </>
          ) : null}

          <div className="stepFooterBar" style={{ justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn btnPrimary btnLg"
              disabled={isBusy || !sb.scriptText.trim()}
              onClick={onApproveAndGoVo}
            >
              <span>Lanjut ke VO</span>
              <ArrowRightIcon size={15} />
            </button>
          </div>
        </section>
      </div>

      <CharacterAnchorModal
        open={anchorModalOpen}
        initialAsset={editingAnchor}
        onClose={() => {
          setAnchorModalOpen(false);
          setEditingAnchor(null);
        }}
        onSave={handleSaveAnchorFromModal}
      />
    </div>
  );
}
