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
import { callAi } from "@/lib/storage";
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
  onApproveAndExtractAssets: () => Promise<void>;
  onGoToAssets: () => void;
  onOpenSettings: () => void;
  externalBusy: string;
}

const PANEL_COUNT_OPTIONS = [1, 2, 3, 4, 5] as const;

const STRENGTHEN_SPINE_INSTRUCTION =
  "Rombak total naskah ini menjadi film pendek 5 babak yang SPEKTAKULER, SEGAR, MENGGELORA, dan BER-ABSOLUT PLOT TWIST: (1) Buang semua klise basi (bukan mimpi, bukan terbangun di rumah sakit, bukan ending gelap/terpotong/menggantung), (2) Tanam 1–2 Benih Petunjuk konkret yang polos di SEGMEN 1–2, (3) Eskalasi konflik makin menggila penuh aksi kinetik & emosi di SEGMEN 2–3, (4) Hadirkan KLIMAKS PUNCAK paling memukau & menggetarkan di SEGMEN 4, dan (5) Ledakkan ABSOLUT PLOT TWIST 180 derajat di SEGMEN 5 yang membalik total arti Benih Petunjuk di Segmen 1 sampai tuntas!";

export default function ScriptStep({
  projectName,
  sb,
  textProfile,
  onRenameProject,
  onPatchSb,
  onSyncDiscoveredModels,
  onApproveAndExtractAssets,
  onGoToAssets,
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
  const totalTargetPanels = segments.reduce((sum, s) => sum + clampTargetPanels(s.targetPanels), 0);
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
    const { storySpine: parsedSpine, cleanScript } = extractStorySpineFromScript(value);
    const parsed = parseScriptIntoSegments(cleanScript, segments, 2);
    onPatchSb({
      scriptText: value,
      ...(parsedSpine ? { storySpine: parsedSpine } : {}),
      segments: parsed,
      scriptApproved: false,
    });
  };

  const handleSparkFreshIdea = async () => {
    setBusy(`Meracik ide cerita segar, spektakuler & absolut plot twist (${genreRule.label})...`);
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
        `Ide segar + benih plot twist siap${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}! Langsung klik Generate Naskah Spektakuler + Twist (AI).`,
      );
    } catch (err) {
      setError(`Gagal meracik ide segar: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  const completeIfTruncated = async (params: {
    rawText: string;
    idea: string;
    existingSegments: StorySegment[];
  }): Promise<{
    storySpine: string;
    cleanScript: string;
    segments: StorySegment[];
    autoCompleted: boolean;
  }> => {
    const first = extractStorySpineFromScript(params.rawText.trim());
    const firstSegs = parseScriptIntoSegments(first.cleanScript, params.existingSegments, 2);
    const check = isScriptIncompleteOrTruncated(firstSegs);
    if (!check.incomplete) {
      return {
        storySpine: first.storySpine,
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
    setBusy(`Tahap 1/2 · Merancang konsep segar, benih petunjuk & absolut plot twist (${genreRule.label})...`);
    setError("");
    setNotice("");
    try {
      let blueprint = "";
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
          temperature: 0.9,
        });
        if (bpRes.discovered) onSyncDiscoveredModels(textProfile.id, bpRes.discovered);
        if (bpRes.ok && bpRes.text?.trim()) {
          blueprint = bpRes.text.trim();
        }
      } catch {
        // Non-fatal: proceed directly to full script generation if blueprint pass fails
      }

      setBusy(`Tahap 2/2 · Menulis naskah 5 babak spektakuler & menggelora (${genreRule.label})...`);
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
        temperature: 0.82,
      });
      if (res.discovered) onSyncDiscoveredModels(textProfile.id, res.discovered);
      if (!res.ok || !res.text?.trim()) {
        setError(res.error || "AI gagal membuat naskah. Periksa koneksi Cloudflare Workers AI / Pengaturan.");
        return;
      }
      const finalized = await completeIfTruncated({
        rawText: res.text,
        idea,
        existingSegments: [],
      });
      setLastBlueprint(blueprint);
      onPatchSb({
        storySpine: finalized.storySpine || sb.storySpine || "",
        scriptText: finalized.cleanScript,
        segments: finalized.segments,
        scriptApproved: false,
      });
      if (finalized.segments.length > 0) setEditorMode("segments");
      setNotice(
        `Naskah spektakuler + absolut plot twist selesai (${finalized.segments.length || 1} segmen${blueprint ? " · Writers' Room 2-Tahap" : ""}${finalized.autoCompleted ? " · Ending otomatis dilengkapi" : ""}${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}).`,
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
      setError("Tulis instruksi revisi terlebih dahulu (misal: tambah klimaks lebih gila dan twist 180 derajat di akhir).");
      return;
    }
    const isFullTwistDoctor = instructionOverride === STRENGTHEN_SPINE_INSTRUCTION;
    setBusy(
      isFullTwistDoctor
        ? "Tahap 1/2 · Membuang klise & merancang absolut plot twist baru yang lebih dahsyat..."
        : "Merevisi naskah per segmen sesuai catatan Anda...",
    );
    setError("");
    setNotice("");
    try {
      let blueprint = "";
      if (isFullTwistDoctor) {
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
            temperature: 0.92,
          });
          if (bpRes.discovered) onSyncDiscoveredModels(textProfile.id, bpRes.discovered);
          if (bpRes.ok && bpRes.text?.trim()) {
            blueprint = bpRes.text.trim();
          }
        } catch {
          // Proceed to revise pass if blueprint pass fails
        }
        setBusy("Tahap 2/2 · Merombak naskah 5 babak dengan gelora emosi & absolut plot twist...");
      }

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
        temperature: isFullTwistDoctor ? 0.85 : 0.78,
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
      if (blueprint) setLastBlueprint(blueprint);
      onPatchSb({
        storySpine: finalized.storySpine || sb.storySpine || "",
        scriptText: finalized.cleanScript,
        segments: finalized.segments,
        scriptApproved: false,
      });
      if (finalized.segments.length > 0) setEditorMode("segments");
      if (!instructionOverride) setReviseNote("");
      setNotice(
        `Naskah dirombak (${finalized.segments.length || 1} segmen${blueprint ? " · Absolut Plot Twist Baru" : ""}${finalized.autoCompleted ? " · Ending otomatis dilengkapi" : ""}${res.usedModel ? ` · ${res.usedModel.split("/").pop()}` : ""}).`,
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
            Naskah dibagi menjadi beberapa <strong>Segmen</strong>. Bisa langsung dibuat video via{" "}
            <strong>Mode Flow Ingredients (0 gambar panel)</strong> atau dipecah menjadi <strong>1–5 panel</strong>{" "}
            (default 2: Awal → Akhir) di Tahap 3.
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
                ? "Generate Ulang Naskah Spektakuler + Twist (AI)"
                : "Generate Naskah Spektakuler + Twist (AI)"}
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
                  {segments.length} segmen · ~{totalTargetPanels} panel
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

          {/* Unified Story Spine (Benang Merah) carried cleanly into every Segment & Storyboard Panel */}
          {sb.scriptText.trim() || sb.storySpine?.trim() ? (
            <div className="fieldGroup" style={{ marginBottom: 4 }}>
              <label className="fieldLabel" htmlFor="sb-story-spine">
                Benang Merah Cerita (Benih Petunjuk → Konflik Menggelora → Klimaks Spektakuler → Absolut Plot Twist)
              </label>
              <input
                id="sb-story-spine"
                className="input inputSm"
                value={sb.storySpine || ""}
                disabled={isBusy}
                onChange={(e) => onPatchSb({ storySpine: e.target.value })}
                placeholder="Ringkasan 1 kalimat utuh termasuk Benih Petunjuk, Klimaks & Absolut Plot Twist..."
              />
            </div>
          ) : null}

          {lastBlueprint ? (
            <details className="subtleDetails" style={{ marginBottom: 4 }}>
              <summary>Lihat Cetak Biru Spektakel, Benih Petunjuk &amp; Absolut Plot Twist (Writers&apos; Room)</summary>
              <div className="subtleDetailsBody">
                <pre style={{ whiteSpace: "pre-wrap", margin: 0, fontSize: 12, lineHeight: 1.5, fontFamily: "inherit" }}>
                  {lastBlueprint}
                </pre>
              </div>
            </details>
          ) : null}

          {sb.scriptText.trim() && !coherence.ok ? (
            <div
              className="alertBox"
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
                <strong>Cek Alur &amp; Ending:</strong> {coherence.warnings[0]}
                {coherence.warnings.length > 1 ? ` (+${coherence.warnings.length - 1} catatan lain)` : ""}
              </div>
              <button
                type="button"
                className="btn btnSm"
                disabled={isBusy}
                onClick={() => void handleReviseScript(STRENGTHEN_SPINE_INSTRUCTION)}
                title="Rombak total naskah jadi film pendek 5 babak yang segar, spektakuler, menggelora, dan ber-absolut plot twist"
              >
                <SparklesIcon size={13} />
                <span>Ledakkan Plot Twist &amp; Gelora (AI)</span>
              </button>
            </div>
          ) : null}

          {editorMode === "segments" ? (
            segments.length === 0 ? (
              <div className="segmentEmptyBox">
                <p>
                  Belum ada segmen naskah. Klik <strong>Generate Naskah Per-Segmen (AI)</strong> di sebelah kiri, atau
                  buat segmen manual untuk mulai menulis.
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
                {segments.map((seg) => {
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
                          SEGMEN {String(seg.index).padStart(2, "0")}
                        </span>
                        {actLabel ? <span className="metaTag">{actLabel}</span> : null}
                      </div>

                      <div className="panelCountPicker" role="group" aria-label={`Target panel Segmen ${seg.index}`}>
                        <span className="panelCountLabel">Target Panel:</span>
                        {PANEL_COUNT_OPTIONS.map((cnt) => (
                          <button
                            key={cnt}
                            type="button"
                            className="panelCountBtn mono"
                            data-active={seg.targetPanels === cnt}
                            disabled={isBusy}
                            onClick={() => handleUpdateSegment(seg.id, { targetPanels: cnt })}
                            title={`Pecah Segmen ${seg.index} menjadi ${cnt} panel storyboard berurutan`}
                          >
                            {cnt}
                          </button>
                        ))}
                      </div>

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
                        placeholder="Lokasi / Waktu (mis. EXT. DERMAGA KAMPUNG - SUBUH)"
                      />
                    </div>

                    <textarea
                      aria-label={`Isi naskah Segmen ${seg.index}`}
                      className="textarea scriptSegTextarea"
                      value={seg.scriptContent}
                      disabled={isBusy}
                      onChange={(e) => handleUpdateSegment(seg.id, { scriptContent: e.target.value })}
                      placeholder="Tulis 3–4 kalimat padat penuh aksi fisik, reaksi emosi, dan dialog natural untuk segmen ini..."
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
                placeholder="Klik 'Generate Naskah Per-Segmen (AI)' di sebelah kiri, atau tempel/tulis langsung naskah cerita Anda di sini..."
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
                placeholder="Revisi cepat via AI (mis. bikin klimaks makin gila, ubah twist jadi lebih tak terduga)..."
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
                title="Rombak total naskah jadi film pendek 5 babak yang spektakuler, segar, menggelora, dan ber-absolut plot twist"
              >
                <SparklesIcon size={13} />
                <span>Ledakkan Plot Twist &amp; Gelora (AI)</span>
              </button>
            </div>
          ) : null}

          <div className="stepFooterBar">
            <p className="fieldHint" style={{ margin: 0 }}>
              Setiap segmen siap dibuat video langsung via Mode Flow Ingredients (0 gambar panel) atau 1–5 panel storyboard setelah Aset &amp; Karakter di-ACC.
            </p>
            <div className="actionGroup">
              {sb.assets.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={isBusy || !sb.scriptText.trim()}
                    onClick={() => void onApproveAndExtractAssets()}
                  >
                    Ekstrak Ulang Aset
                  </button>
                  <button
                    type="button"
                    className="btn btnPrimary"
                    disabled={isBusy || !sb.scriptText.trim()}
                    onClick={() => {
                      onPatchSb({
                        segments,
                        scriptText: sb.scriptText.trim() || formatSegmentsToScript(segments),
                        scriptApproved: true,
                        step: "assets",
                      });
                      onGoToAssets();
                    }}
                  >
                    <span>Lanjut ke Aset ({sb.assets.length})</span>
                    <ArrowRightIcon size={15} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btnPrimary btnLg"
                  disabled={isBusy || !sb.scriptText.trim()}
                  onClick={() => void onApproveAndExtractAssets()}
                >
                  <CheckIcon size={15} />
                  <span>ACC Naskah &amp; Ekstrak Aset</span>
                  <ArrowRightIcon size={15} />
                </button>
              )}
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
