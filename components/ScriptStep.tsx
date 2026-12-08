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
      <div className="stepIntroRow">
        <div>
          <span className="stepKicker mono">TAHAP 1 DARI 4 · NASKAH PER-SEGMEN</span>
          <h2 className="stepTitle">Ide Cerita &amp; Naskah Per-Segmen</h2>
          <p className="stepSubtitle">
            Susun <strong>{targetSegments} {isMicrodrama ? "shot" : "segmen"}</strong> (~{estTotalSec} detik) yang rapi
            dan mengalir mulus.{" "}
            {isHybrid
              ? "Mode Hybrid Adaptive: dialog 2 arah dirender 8 dtk multi-shot (2–3 cut internal dalam 1 klip Veo), sedangkan insert/aksi/reaksi dirender 4 dtk lalu dipotong 2–3 dtk."
              : isMicrodrama
                ? "Mode Fast-Cut Murni: 1 segmen = 1 shot tajam 2–4,5 detik (L-cut, reaksi wajah & insert bebas drift)."
                : "Mode Sinematik Klasik: 1 segmen = 1 klip utuh 8 detik di Google Flow."}
          </p>
        </div>
        {sb.scriptApproved ? (
          <span className="statusBadge" data-tone="ok">
            <CheckIcon size={13} />
            <span>Naskah ACC</span>
          </span>
        ) : null}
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

      <div className="scriptLayout">
        {/* Left column: Story Setup */}
        <section className="panelCard" aria-label="Pengaturan ide dan gaya visual">
          <div className="panelHead">
            <h3>1. Bahan Cerita &amp; Gaya</h3>
          </div>

          <div className="fieldGroup">
            <label className="fieldLabel" htmlFor="sb-project-name">
              Judul Proyek
            </label>
            <input
              id="sb-project-name"
              className="input"
              value={projectName}
              disabled={isBusy}
              onChange={(e) => onRenameProject(e.target.value)}
              placeholder="Contoh: Kenapa Langit Berwarna Biru?"
            />
          </div>

          {/* Theme / Genre Rulebook Selector */}
          <div className="fieldGroup">
            <span className="fieldLabel">Jenis Tema Video (Aturan Narasi Otomatis)</span>
            <div className="genrePickerGrid" role="radiogroup" aria-label="Pilih tema video">
              {STORY_GENRE_LIST.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="radio"
                  aria-checked={activeGenre === g.id}
                  className="genreChipBtn"
                  data-active={activeGenre === g.id}
                  disabled={isBusy}
                  onClick={() => handleSelectGenre(g.id)}
                >
                  <strong>{g.badge}</strong>
                  <span>{g.label}</span>
                </button>
              ))}
            </div>
            <div className="genreRuleBox">
              <div className="metaInline" style={{ justifyContent: "space-between", width: "100%" }}>
                <strong>Aturan {genreRule.label}</strong>
                <span className="metaTag mono">{genreRule.voiceBalanceLabel}</span>
              </div>
              <p className="fieldHint" style={{ margin: 0 }}>
                Peta alur ({targetSegments} segmen): <strong>{targetActPlan.summary}</strong>. {genreRule.summary}
              </p>
              {activeGenre === "pov-series" ? (
                <div
                  className="fieldRow"
                  style={{
                    marginTop: 8,
                    paddingTop: 8,
                    borderTop: "1px dashed var(--border)",
                    alignItems: "flex-end",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <div className="fieldGroup" style={{ flex: "0 0 110px", margin: 0 }}>
                    <label className="fieldLabel" htmlFor="sb-episode-num">
                      Episode #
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
                  <div className="fieldGroup" style={{ flex: "1 1 260px", margin: 0 }}>
                    <label className="fieldLabel" htmlFor="sb-world-rule">
                      Aturan Dunia (World Rule — Kunci Konsistensi Serial)
                    </label>
                    <input
                      id="sb-world-rule"
                      className="input inputSm"
                      value={sb.seriesWorldRule ?? ""}
                      disabled={isBusy}
                      onChange={(e) => onPatchSb({ seriesWorldRule: e.target.value })}
                      placeholder="Mis. Setiap kali tombol merah ditekan, 1 benda di ruangan berubah ukuran 2x lipat..."
                    />
                  </div>
                </div>
              ) : null}
              {activeGenre === "pov-explainer" ? (
                <p className="fieldHint" style={{ margin: "6px 0 0", color: "var(--ok, #4ade80)" }}>
                  Auto-Preset Aktif: 9:16 Vertikal · 12 Langkah Tangga Domino · TTS Narator (Veo 100% Foley SFX Only) ·
                  Subtitle Bold 2–4 Kata · Tanpa BGM Default.
                </p>
              ) : null}
              <details className="subtleDetails" style={{ marginTop: 4 }}>
                <summary>Lihat aturan lengkap &amp; larangan tema {genreRule.badge}</summary>
                <div className="subtleDetailsBody">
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
              </details>
            </div>
          </div>

          {/* Reusable Locked Character Anchors right in Step 1 */}
          <div className="fieldGroup">
            <div className="metaInline" style={{ justifyContent: "space-between", width: "100%" }}>
              <span className="fieldLabel">Karakter Tetap / Anchor ({lockedCharacters.length} terkunci)</span>
              <button
                type="button"
                className="btn btnSm"
                disabled={isBusy}
                onClick={() => {
                  setEditingAnchor(null);
                  setAnchorModalOpen(true);
                }}
              >
                <PlusIcon size={13} />
                <span>Buat / Kelola Karakter</span>
              </button>
            </div>

            {lockedCharacters.length > 0 ? (
              <div className="lockedCastRow">
                {lockedCharacters.map((c) => {
                  const thumb = getSelectedAssetImage(c);
                  return (
                    <div key={c.id} className="lockedCastPill">
                      {thumb ? <img src={thumb} alt={c.name} width={34} height={34} className="lockedCastThumb" /> : null}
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
                        className="btn btnGhost btnSm"
                        aria-label={`Lepas karakter ${c.name}`}
                        onClick={() => handleRemoveLockedAnchor(c.id)}
                      >
                        <TrashIcon size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="fieldHint" style={{ margin: 0 }}>
                Opsional: kunci karakter/host tetap sejak awal agar wajah, kostum, sifat, dan suaranya tidak berubah di
                semua adegan maupun episode lain.
              </p>
            )}

            {savedLibrary.length > 0 ? (
              <div className="savedAnchorQuickRow">
                <span className="fieldHint">Ambil dari Pustaka:</span>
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
            <div className="metaInline" style={{ justifyContent: "space-between", width: "100%" }}>
              <label className="fieldLabel" htmlFor="sb-idea">
                Ide Cerita / Premis
              </label>
              <button
                type="button"
                className="btn btnSm"
                disabled={isBusy}
                onClick={() => void handleSparkFreshIdea()}
                title="Racik premis baru yang super segar, spektakuler, dan punya absolut plot twist (boleh kosong atau isi kata kunci bebas)"
              >
                <SparklesIcon size={13} />
                <span>Ide Segar + Twist (AI)</span>
              </button>
            </div>
            <textarea
              id="sb-idea"
              className="textarea"
              style={{ minHeight: 118 }}
              value={sb.idea}
              disabled={isBusy}
              onChange={(e) => onPatchSb({ idea: e.target.value })}
              placeholder={
                activeGenre === "pov-explainer"
                  ? "Contoh: Kalau kamu membangun rumah di dalam bukit / Kalau kamu mencetak uang 1 triliun sendiri / Kalau kamu menelan baterai kancing..."
                  : activeGenre === "pov-series"
                    ? "Contoh: Kamu terbangun di apartemen miniatur kayu dengan kotak surat yang menerima surat dari 10 menit di masa depan..."
                    : "Tulis premis singkat/bebas Anda — atau klik 'Ide Segar + Twist (AI)' untuk langsung dapat konsep spektakuler & absolut plot twist!"
              }
            />
          </div>

          <div className="fieldGroup">
            <span className="fieldLabel">Mode Ritme &amp; Cutting</span>
            <div className="fieldRow" style={{ flexWrap: "wrap" }}>
              <button
                type="button"
                className={`btn ${isHybrid ? "btnPrimary" : ""}`}
                style={{ flex: "1 1 200px" }}
                disabled={isBusy}
                onClick={() =>
                  onPatchSb({
                    editStyle: "hybrid",
                    targetSegments: targetSegments < 8 || targetSegments > 16 ? 10 : targetSegments,
                    segments: segments.length > 0 ? inferMicrodramaShotDefaults(segments, "hybrid", activeGenre) : sb.segments,
                  })
                }
              >
                Hybrid Adaptive (8s Dialog + 4s Insert · Rekomendasi)
              </button>
              <button
                type="button"
                className={`btn ${isMicrodrama ? "btnPrimary" : ""}`}
                style={{ flex: "1 1 160px" }}
                disabled={isBusy}
                onClick={() =>
                  onPatchSb({
                    editStyle: "microdrama",
                    targetSegments: targetSegments < 12 ? 16 : targetSegments,
                    segments: segments.length > 0 ? inferMicrodramaShotDefaults(segments, "microdrama", activeGenre) : sb.segments,
                  })
                }
              >
                Fast-Cut Murni (4s/shot)
              </button>
              <button
                type="button"
                className={`btn ${!isHybrid && !isMicrodrama ? "btnPrimary" : ""}`}
                style={{ flex: "1 1 130px" }}
                disabled={isBusy}
                onClick={() =>
                  onPatchSb({
                    editStyle: "classic",
                    targetSegments: targetSegments > 12 ? 8 : targetSegments,
                  })
                }
              >
                Klasik (8s/klip)
              </button>
            </div>
            <p className="fieldHint" style={{ margin: 0 }}>
              {isHybrid
                ? "Titik manis microdrama: dialog 2 arah memakai 8 dtk native multi-shot (2–3 cut shot-reverse-shot dalam 1 klip Veo, wajah & suara 100% terkunci), sementara insert/aksi/reaksi memakai 4 dtk fast-cut. Film 60 dtk hanya butuh ~10 render Flow!"
                : isMicrodrama
                  ? "Meniru ritme fast-cut ~20 shot/menit: tiap segmen 1 shot pendek (klip sumber 4 dtk dipotong ke 2–4,5 dtk) dengan L-cut, insert bebas wajah, musik bed, dan subtitle burn-in."
                  : "Setiap segmen dirender penuh sebagai 1 klip 8 detik berurutan."}
            </p>
          </div>

          <div className="fieldRow">
            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-target-segments">
                Jumlah {isMicrodrama ? "Shot" : "Segmen"} / Panjang Cerita
              </label>
              <select
                id="sb-target-segments"
                className="select"
                value={segCountOptions.some((o) => o.value === targetSegments) ? targetSegments : "custom"}
                disabled={isBusy}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) onPatchSb({ targetSegments: clampTargetSegments(val) });
                }}
              >
                {segCountOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {!segCountOptions.some((o) => o.value === targetSegments) ? (
                  <option value="custom">
                    {targetSegments} {isMicrodrama ? "Shot" : "Segmen"} (~{estTotalSec} dtk · Kustom)
                  </option>
                ) : null}
              </select>
            </div>

            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-target-segments-num">
                Atau Isi Manual (4–24)
              </label>
              <input
                id="sb-target-segments-num"
                type="number"
                min={4}
                max={24}
                className="input mono"
                value={targetSegments}
                disabled={isBusy}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  if (Number.isFinite(parsed)) onPatchSb({ targetSegments: clampTargetSegments(parsed) });
                }}
              />
            </div>
          </div>

          <div className="fieldRow">
            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-ratio">
                Rasio Frame
              </label>
              <select
                id="sb-ratio"
                className="select"
                value={sb.aspectRatio}
                disabled={isBusy}
                onChange={(e) => onPatchSb({ aspectRatio: e.target.value as AspectRatio })}
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="9:16">9:16 Vertikal</option>
              </select>
            </div>

            <div className="fieldGroup">
              <label className="fieldLabel" htmlFor="sb-style-preset">
                Gaya Visual
              </label>
              <select
                id="sb-style-preset"
                className="select"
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
                <option value="custom">Kustom (Tulis Sendiri)</option>
              </select>
            </div>
          </div>

          {selectedPreset ? <p className="fieldHint">{selectedPreset.summary}</p> : null}

          <details className="subtleDetails">
            <summary>Detail Prompt Gaya Visual (EN)</summary>
            <div className="subtleDetailsBody">
              <input
                aria-label="Detail Prompt Gaya Visual"
                className="input"
                value={sb.visualStyle}
                disabled={isBusy}
                onChange={(e) => onPatchSb({ visualStyle: e.target.value })}
                placeholder="Gaya visual dalam bahasa Inggris..."
              />
            </div>
          </details>

          <button
            type="button"
            className="btn btnPrimary btnLg"
            disabled={isBusy}
            onClick={() => void handleGenerateScript()}
          >
            <SparklesIcon size={15} />
            <span>
              {sb.scriptText.trim()
                ? "Generate Ulang Naskah Runut + Twist (AI)"
                : "Generate Naskah Runut + Twist (AI)"}
            </span>
          </button>
        </section>

        {/* Right column: Segmented Script Editor & ACC Gate */}
        <section className="panelCard scriptEditorCard" aria-label="Editor naskah per segmen">
          <div className="panelHead">
            <div className="metaInline">
              <h3>2. Naskah Per-Segmen</h3>
              {segments.length > 0 ? (
                <span className="metaTag mono">
                  {segments.length} klip Flow · ~{segments.length * 8} dtk
                </span>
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
                Per Segmen ({segments.length})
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

          {/* Unified Story Spine (Benang Merah) + Flow Location Chain Status */}
          {sb.scriptText.trim() || sb.storySpine?.trim() ? (
            <div className="fieldGroup" style={{ marginBottom: 4 }}>
              <div className="metaInline" style={{ justifyContent: "space-between", width: "100%", flexWrap: "wrap", gap: 6 }}>
                <label className="fieldLabel" htmlFor="sb-story-spine" style={{ margin: 0 }}>
                  Benang Merah Cerita (Benda Kunci → Eskalasi → Klimaks → Plot Twist)
                </label>
                {segments.length >= 2 ? (
                  <span
                    className="metaTag mono"
                    data-tone={coherence.locationCount > 0 && coherence.locationCount <= 2 ? "ok" : "warn"}
                    title="Semakin sedikit lokasi (ideal 1–2 lokasi), semakin mulus Estafet Frame Akhir antar klip Flow"
                  >
                    {coherence.locationCount > 0
                      ? `${coherence.locationCount} Lokasi · ${coherence.relayPairs}/${segments.length - 1} Sambung Estafet`
                      : "Lokasi belum diisi"}
                  </span>
                ) : null}
              </div>
              <input
                id="sb-story-spine"
                className="input inputSm"
                value={sb.storySpine || ""}
                disabled={isBusy}
                onChange={(e) => onPatchSb({ storySpine: e.target.value })}
                placeholder="Ringkasan 1 kalimat utuh: Tokoh & benda kunci → konflik beruntun → klimaks → plot twist tuntas..."
              />
            </div>
          ) : null}

          {lastBlueprint ? (
            <details className="subtleDetails" style={{ marginBottom: 4 }}>
              <summary>Lihat Cetak Biru Benang Merah, Lokasi Tunggal &amp; Plot Twist (Writers&apos; Room)</summary>
              <div className="subtleDetailsBody">
                <pre style={{ whiteSpace: "pre-wrap", margin: 0, fontSize: 12, lineHeight: 1.5, fontFamily: "inherit" }}>
                  {lastBlueprint}
                </pre>
              </div>
            </details>
          ) : null}

          {sb.scriptText.trim() && (!coherence.ok || coherence.tips.length > 0) ? (
            <div
              className="alertBox"
              data-tone={!coherence.ok ? "warn" : undefined}
              role="status"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div style={{ flex: "1 1 240px" }}>
                <strong>{!coherence.ok ? "Cek Benang Merah & Alur:" : "Tips Continuity Flow:"}</strong>{" "}
                {!coherence.ok ? coherence.warnings[0] : coherence.tips[0]}
                {!coherence.ok && coherence.warnings.length > 1
                  ? ` (+${coherence.warnings.length - 1} catatan lain)`
                  : ""}
              </div>
              <button
                type="button"
                className="btn btnSm"
                disabled={isBusy}
                onClick={() => void handleReviseScript(strengthenSpineInstruction)}
                title={`Rangkai ulang naskah jadi ${targetSegments} segmen beruntun real-time dengan benang merah kuat & plot twist visual`}
              >
                <SparklesIcon size={13} />
                <span>Perkuat Benang Merah &amp; Rantai Cerita (AI)</span>
              </button>
            </div>
          ) : null}

          {editorMode === "segments" ? (
            segments.length === 0 ? (
              <div className="segmentEmptyBox">
                <p>
                  Belum ada segmen naskah. Klik <strong>Generate Naskah Runut + Twist (AI)</strong> di sebelah kiri,
                  atau buat segmen manual untuk mulai menulis.
                </p>
                <div className="actionGroup" style={{ justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={isBusy}
                    onClick={handleAddSegment}
                  >
                    <PlusIcon size={14} />
                    <span>Buat Segmen 1 Manual</span>
                  </button>
                  <button
                    type="button"
                    className="btn btnGhost btnSm"
                    disabled={isBusy}
                    onClick={() => setEditorMode("raw")}
                  >
                    Tempel Teks Utuh
                  </button>
                </div>
              </div>
            ) : (
              <div className="scriptSegmentList">
                {segments.map((seg, idx) => {
                  const prevSeg = idx > 0 ? segments[idx - 1] : undefined;
                  const sameLoc = isSameLocation(prevSeg, seg);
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
                      <div className="metaInline" style={{ flexWrap: "wrap", gap: 6 }}>
                        <span className="frameIndexPill mono">
                          {isMicrodrama ? "SHOT" : "SEGMEN"} {String(seg.index).padStart(2, "0")}
                        </span>
                        {seg.multiShotBeats ? (
                          <span className="metaTag mono" data-tone="ok">
                            8s Multi-Shot
                          </span>
                        ) : seg.flowClipSec ? (
                          <span className="metaTag mono">{seg.flowClipSec}s Flow</span>
                        ) : null}
                        {seg.shotType && SHOT_TYPE_CATALOG[seg.shotType] ? (
                          <span className="metaTag mono">{SHOT_TYPE_CATALOG[seg.shotType].shortLabel}</span>
                        ) : null}
                        {seg.durationSec ? (
                          <span className="metaTag mono">{seg.durationSec}s</span>
                        ) : null}
                        {seg.visualOnly ? (
                          <span className="metaTag mono" data-tone="ok">
                            Visual Only
                          </span>
                        ) : null}
                        {actLabel ? <span className="metaTag">{actLabel}</span> : null}
                        {prevSeg ? (
                          <span className="metaTag mono" data-tone={sameLoc ? "ok" : "warn"}>
                            {sameLoc ? "Sambung Estafet" : "Pindah Lokasi"}
                          </span>
                        ) : (
                          <span className="metaTag mono" data-tone="ok">
                            Pembuka
                          </span>
                        )}
                      </div>

                      <div className="actionGroup">
                        {prevSeg && !sameLoc && prevSeg.locationHint.trim() ? (
                          <button
                            type="button"
                            className="btn btnGhost btnSm"
                            disabled={isBusy}
                            onClick={() => handleUpdateSegment(seg.id, { locationHint: prevSeg.locationHint })}
                            title={`Samakan lokasi dengan Segmen ${prevSeg.index} agar Estafet Frame Akhir aktif`}
                          >
                            Samakan Lokasi
                          </button>
                        ) : null}
                        {segments.length > 1 ? (
                          <button
                            type="button"
                            className="btn btnDanger btnSm btnIcon"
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
                        placeholder={`Judul Segmen ${seg.index} (mis. Tiba di Pelabuhan)`}
                      />
                      <input
                        aria-label={`Lokasi dan waktu Segmen ${seg.index}`}
                        className="input inputSm"
                        value={seg.locationHint}
                        disabled={isBusy}
                        onChange={(e) => handleUpdateSegment(seg.id, { locationHint: e.target.value })}
                        placeholder="Lokasi / Waktu (mis. INT. GUDANG TUA - HUJAN MALAM)"
                      />
                    </div>

                    <textarea
                      aria-label={`Isi naskah Segmen ${seg.index}`}
                      className="textarea scriptSegTextarea"
                      value={seg.scriptContent}
                      disabled={isBusy}
                      onChange={(e) => handleUpdateSegment(seg.id, { scriptContent: e.target.value })}
                      placeholder="Tulis 2–3 kalimat padat aksi fisik yang langsung menyambung dari segmen sebelumnya + dialog singkat ≤15 kata..."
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
                  <PlusIcon size={14} />
                  <span>Tambah Segmen {segments.length + 1}</span>
                </button>
              </div>
            )
          ) : (
            <>
              <p className="fieldHint">
                Gunakan header <code className="mono">SEGMEN 1 — Judul | EXT. LOKASI - WAKTU</code> (atau pisahkan
                dengan baris kosong) agar otomatis terbagi menjadi segmen.
              </p>
              <textarea
                id="sb-script-text"
                aria-label="Isi naskah cerita utuh"
                className="textarea scriptTextarea"
                value={sb.scriptText}
                disabled={isBusy}
                onChange={(e) => handleRawScriptChange(e.target.value)}
                placeholder="Klik 'Generate Naskah Runut + Twist (AI)' di sebelah kiri, atau tempel/tulis langsung naskah cerita Anda di sini..."
              />
            </>
          )}

          {sb.scriptText.trim() ? (
            <div className="quickReviseRow">
              <input
                aria-label="Instruksi revisi naskah"
                className="input"
                value={reviseNote}
                disabled={isBusy}
                onChange={(e) => setReviseNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleReviseScript();
                  }
                }}
                placeholder="Revisi cepat via AI (mis. kunci semua adegan di 1 lokasi, perkuat sambungan & twist akhir)..."
              />
              <button
                type="button"
                className="btn"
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
                title={`Rangkai ulang seluruh ${targetSegments} segmen agar 1 benang merah, real-time anti-loncat, dan ber-absolut plot twist`}
              >
                <SparklesIcon size={13} />
                <span>Perkuat Benang Merah &amp; Rantai Cerita (AI)</span>
              </button>
            </div>
          ) : null}

          <div className="stepFooterBar">
            <p className="fieldHint" style={{ margin: 0 }}>
              Alur Hemat Flow: <strong>Naskah</strong> → <strong>VO &amp; Pengunci Suara</strong> → <strong>Aset ACC (1–3 gambar)</strong> → <strong>Video Flow Ingredients</strong>.
            </p>
            <div className="actionGroup">
              <button
                type="button"
                className="btn btnPrimary btnLg"
                disabled={isBusy || !sb.scriptText.trim()}
                onClick={onApproveAndGoVo}
              >
                <CheckIcon size={15} />
                <span>ACC Naskah &amp; Lanjut ke VO</span>
                <ArrowRightIcon size={15} />
              </button>
            </div>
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
