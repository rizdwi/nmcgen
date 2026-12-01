"use client";
import React, { useEffect, useMemo, useState } from "react";
import type { AspectRatio, ProviderProfile, StoryAsset, StoryboardData, StoryGenre, StorySegment } from "@/lib/types";
import { matchVisualStylePreset, uid, VISUAL_STYLE_PRESETS } from "@/lib/presets";
import { getGenreRulebook, STORY_GENRE_LIST } from "@/lib/genreRules";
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
  buildFreshIdeaSparkPrompt,
  buildGenerateScriptPrompt,
  buildReviseScriptPrompt,
  buildStoryBlueprintPrompt,
  clampTargetPanels,
  extractStorySpineFromScript,
  formatSegmentsToScript,
  getSelectedAssetImage,
  isScriptIncompleteOrTruncated,
  parseFreshIdeaSparkResponse,
  parseScriptIntoSegments,
} from "@/lib/storyboard";
import { isSameLocation } from "@/lib/flowContinuity";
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

const STRENGTHEN_SPINE_INSTRUCTION =
  "Rombak total naskah ini menjadi film pendek 5 babak yang RUNUT, MENYATU 1 BENANG MERAH, ANTI-LONCAT, dan BER-ABSOLUT PLOT TWIST VISUAL: (1) Kunci cerita di 1 LOKASI UTAMA (atau maks 2 lokasi bersebelahan) dalam 1 garis waktu real-time dengan teks header lokasi PERSIS IDENTIK untuk segmen satu tempat agar Estafet Frame Akhir aktif penuh, (2) Pertahankan 2–3 tokoh inti + 1 benda benang merah fisik yang tampil terus dari SEGMEN 1 sampai SEGMEN 5, (3) Pastikan kalimat pertama SEGMEN 2–5 melanjutkan LANGSUNG dari posisi tubuh & akibat aksi akhir segmen sebelumnya (tanpa time-skip acak), (4) Padatkan ucapan maksimal 12–15 kata per segmen agar pas di klip Veo 8 detik, dan (5) Hadirkan KLIMAKS fisik di SEGMEN 4 serta ABSOLUT PLOT TWIST 180 derajat yang terlihat jelas di SEGMEN 5 tanpa klise basi!";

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
  const genreRule = getGenreRulebook(activeGenre);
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
      }),
    [sb.scriptText, segments, sb.storySpine, sb.frames, activeGenre, sb.assets],
  );

  const handleSelectGenre = (nextGenre: StoryGenre) => {
    const rule = getGenreRulebook(nextGenre);
    const recPreset = VISUAL_STYLE_PRESETS.find((p) => p.id === rule.recommendedVisualStyleId);
    const curIsPreset = selectedPresetId !== "custom";
    onPatchSb({
      genre: nextGenre,
      ...(curIsPreset && recPreset ? { visualStyle: recPreset.prompt } : {}),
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

    const check = isScriptIncompleteOrTruncated(firstSegs);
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

    setBusy("Melengkapi klimaks & absolut plot twist agar selesai utuh (5 babak)...");
    try {
      const fixBuilt = buildCompleteScriptEndingPrompt({
        projectName: projectName.trim() || "Proyek Storyboard",
        idea: params.idea,
        genre: activeGenre,
        storySpine: first.storySpine || sb.storySpine,
        incompleteScript: params.rawText.trim(),
        lockedCharacters,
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
        const secondCheck = isScriptIncompleteOrTruncated(secondSegs);
        const improved =
          (!secondCheck.incomplete && secondSegs.length >= 4) ||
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
          ? `Menulis naskah 5 babak beruntun & benang merah di Gemini Web (${genreRule.label} · 1 chat)...`
          : `Tahap 2/2 · Menulis naskah 5 babak beruntun real-time & anti-loncat (${genreRule.label})...`,
      );
      const built = buildGenerateScriptPrompt({
        projectName: projectName.trim() || "Proyek Storyboard",
        idea,
        genre: activeGenre,
        visualStyle: sb.visualStyle,
        aspectRatio: sb.aspectRatio,
        lockedCharacters,
        storyBlueprint: blueprint || undefined,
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
          "AI tidak mengembalikan format SEGMEN 1–5 (kemungkinan prompt terpotong di tab Gemini Web). Pastikan ekstensi nmcGen Bridge sudah v2.9.1 atau refresh halaman lalu klik Generate sekali lagi.",
        );
        return;
      }
      setLastBlueprint(blueprint);
      onPatchSb({
        storySpine: finalized.storySpine || sb.storySpine || "",
        ...(finalized.continuityNotes ? { continuityNotes: finalized.continuityNotes } : {}),
        scriptText: finalized.cleanScript,
        segments: finalized.segments,
        scriptApproved: false,
      });
      if (finalized.segments.length > 0) setEditorMode("segments");
      setNotice(
        `Naskah runut 5 babak + benang merah selesai (${finalized.segments.length || 1} segmen${blueprint ? " · Cetak Biru Continuity" : ""}${finalized.autoCompleted ? " · Ending otomatis dilengkapi" : ""}${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}).`,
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
    const isFullTwistDoctor = instructionOverride === STRENGTHEN_SPINE_INSTRUCTION;
    setError("");
    setNotice("");
    try {
      let blueprint = "";
      if (isFullTwistDoctor && !usesWebExtText) {
        setBusy("Tahap 1/2 · Merancang ulang benang merah, lokasi tunggal & rantai estafet anti-loncat...");
        try {
          const bpBuilt = buildStoryBlueprintPrompt({
            projectName: projectName.trim() || "Proyek Storyboard",
            idea: sb.idea.trim() || projectName.trim(),
            genre: activeGenre,
            lockedCharacters,
            existingScript: sb.scriptText,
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
            ? "Merangkai ulang naskah 5 babak + benang merah di Gemini Web (1 chat)..."
            : "Tahap 2/2 · Merangkai ulang naskah 5 babak beruntun real-time & plot twist visual..."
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
          "AI tidak mengembalikan format SEGMEN 1–5. Pastikan tab Gemini Web bersih & ekstensi sudah v2.9.1 lalu ulangi.",
        );
        return;
      }
      if (blueprint) setLastBlueprint(blueprint);
      onPatchSb({
        storySpine: finalized.storySpine || sb.storySpine || "",
        ...(finalized.continuityNotes ? { continuityNotes: finalized.continuityNotes } : {}),
        scriptText: finalized.cleanScript,
        segments: finalized.segments,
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
            Susun <strong>5 segmen</strong> cerita utuh ber-plot twist. Tiap segmen otomatis menjadi{" "}
            <strong>1 klip Video Google Flow Ingredients (8 detik)</strong> tanpa perlu gambar panel storyboard.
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
                Alur wajib: <strong>{genreRule.actTitles.join(" -> ")}</strong>. {genreRule.summary}
              </p>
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
              placeholder="Tulis premis singkat/bebas Anda — atau klik 'Ide Segar + Twist (AI)' untuk langsung dapat konsep spektakuler & absolut plot twist!"
            />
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
                onClick={() => void handleReviseScript(STRENGTHEN_SPINE_INSTRUCTION)}
                title="Rangkai ulang naskah jadi 5 babak beruntun real-time di 1–2 lokasi dengan benang merah kuat & plot twist visual"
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
                          SEGMEN {String(seg.index).padStart(2, "0")}
                        </span>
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
                onClick={() => void handleReviseScript(STRENGTHEN_SPINE_INSTRUCTION)}
                title="Rangkai ulang seluruh 5 babak agar 1 benang merah, 1–2 lokasi real-time, anti-loncat, dan ber-absolut plot twist"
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
