"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  NmcProject,
  NmcSettings,
  OmniAnimationMode,
  RuntimeStatus,
  StoryboardData,
  StoryboardStep as StepKey,
} from "@/lib/types";
import { resolveActiveImageProfileId, resolveActiveTextProfileId, uid } from "@/lib/presets";
import { callAi, clipVideoDb, downloadBlob, getApiKey, loadSettings, projectDb, saveSettings } from "@/lib/storage";
import { cloudDb, mergeProjects } from "@/lib/supabaseSync";
import { updateProjectMeta } from "@/lib/validator";
import {
  buildExtractAssetsFromScriptPrompt,
  countApprovedAssets,
  createStoryboardProject,
  ensureStoryboard,
  formatSegmentsToScript,
  getSelectedAssetImage,
  mergeExtractedWithAnchoredAssets,
  parseExtractedStoryAssets,
  parseScriptIntoSegments,
} from "@/lib/storyboard";
import {
  DEFAULT_NARRATOR_VOICE,
  extractVoForAllSegments,
  reconcileVoiceCast,
} from "@/lib/flowContinuity";
import AnimateStep from "./AnimateStep";
import AssetsStep from "./AssetsStep";
import ProjectDashboard, { type ProjectMetaDraft } from "./ProjectDashboard";
import ScriptStep from "./ScriptStep";
import SettingsModal from "./SettingsModal";
import VoStep from "./VoStep";
import { CheckIcon, SlidersIcon } from "./Icons";

export default function NmcStudio() {
  const [screen, setScreen] = useState<"dashboard" | "studio">("dashboard");
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [supabaseConnected, setSupabaseConnected] = useState(false);
  const [settings, setSettings] = useState<NmcSettings | null>(null);
  const [projects, setProjects] = useState<NmcProject[]>([]);
  const [project, setProject] = useState<NmcProject | null>(null);
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [stepNotice, setStepNotice] = useState("");
  const [globalBusy, setGlobalBusy] = useState("");
  const [autoAnimateSegmentId, setAutoAnimateSegmentId] = useState<string | null>(null);
  const [autoStartFlowVideo, setAutoStartFlowVideo] = useState(false);
  const [preferredAnimateMode, setPreferredAnimateMode] = useState<OmniAnimationMode | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestProjectRef = useRef<NmcProject | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const userTouchedImageProfileRef = useRef(false);
  const runtimeReconciledRef = useRef(false);

  useEffect(() => {
    latestProjectRef.current = project;
  }, [project]);

  const currentStepKey = project?.storyboard?.step;
  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [currentStepKey, project?.id]);

  const refreshRuntime = useCallback(async () => {
    try {
      const res = await fetch("/api/runtime");
      const data = await res.json();
      if (data?.runtime) {
        const nextRuntime = data.runtime as RuntimeStatus;
        setRuntime(nextRuntime);
        if (!runtimeReconciledRef.current && !userTouchedImageProfileRef.current) {
          runtimeReconciledRef.current = true;
          setSettings((prev) => {
            if (!prev) return prev;
            const resolvedId = resolveActiveImageProfileId({
              profiles: prev.profiles,
              imageProfileId: prev.imageProfileId,
              hasBrowserKey: (id) => Boolean(getApiKey(id)),
              serverKeys: nextRuntime.serverKeys,
            });
            const resolvedTextId = resolveActiveTextProfileId({
              profiles: prev.profiles,
              textProfileId: prev.textProfileId,
              hasBrowserKey: (id) => Boolean(getApiKey(id)),
              serverKeys: nextRuntime.serverKeys,
            });
            if (resolvedId === prev.imageProfileId && resolvedTextId === prev.textProfileId) return prev;
            const next = { ...prev, imageProfileId: resolvedId, textProfileId: resolvedTextId };
            saveSettings(next);
            return next;
          });
        }
      }
    } catch {
      setRuntime({
        mode: "web-serverless",
        isServerless: true,
        serverKeys: { cloudflareAi: false, gemini: false, geminiImage: false, openai: false },
      });
    }
  }, []);

  useEffect(() => {
    const loadedSettings = loadSettings();
    setSettings(loadedSettings);
    void refreshRuntime();

    (async () => {
      try {
        const [localList, remoteRes] = await Promise.all([
          projectDb.list().catch(() => [] as NmcProject[]),
          cloudDb.list(),
        ]);

        setSupabaseConnected(remoteRes.connected);
        if (remoteRes.error) {
          setLoadError(`Sinkronisasi cloud terkendala (${remoteRes.error}). Menampilkan data lokal.`);
        }

        const merged = mergeProjects(localList, remoteRes.projects);
        const localMap = new Map(localList.map((p) => [p.id, p]));
        for (const remote of remoteRes.projects) {
          const cur = localMap.get(remote.id);
          if (!cur || remote.updatedAt > cur.updatedAt) {
            void projectDb.put(remote).catch(() => {});
          }
        }

        const chosen = merged.find((x) => x.id === loadedSettings.lastProjectId) ?? merged[0] ?? null;
        setProjects(merged);
        setProject(chosen);
      } catch (err) {
        setLoadError(`Gagal memuat daftar proyek: ${(err as Error).message}`);
        setProjects([]);
        setProject(null);
      } finally {
        setLoadingProjects(false);
      }
    })();
  }, [refreshRuntime]);

  const updateSettings = useCallback((fn: (prev: NmcSettings) => NmcSettings) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      if (next.imageProfileId !== prev.imageProfileId) {
        userTouchedImageProfileRef.current = true;
      }
      saveSettings(next);
      return next;
    });
  }, []);

  const persistProject = useCallback(async (next: NmcProject) => {
    await projectDb.put(next);
    const cloud = await cloudDb.put(next);
    if (cloud.connected) {
      setSupabaseConnected(true);
      if (!cloud.ok) throw new Error(cloud.error || "Gagal menyimpan ke Supabase");
    }
  }, []);

  const commitProject = useCallback(
    (updater: (prev: NmcProject) => NmcProject) => {
      setProject((prev) => {
        if (!prev) return prev;
        const next: NmcProject = { ...updater(prev), updatedAt: Date.now() };
        latestProjectRef.current = next;
        setProjects((list) => {
          const idx = list.findIndex((p) => p.id === next.id);
          if (idx === -1) return [next, ...list];
          const copy = [...list];
          copy[idx] = next;
          return copy;
        });
        setSaveState("saving");
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          persistProject(next)
            .then(() => {
              setSaveError("");
              setSaveState("saved");
            })
            .catch((err) => {
              setSaveError((err as Error).message || "Gagal menyimpan ke Supabase");
              setSaveState("error");
            });
        }, 320);
        return next;
      });
    },
    [persistProject],
  );

  const patchStoryboard = useCallback(
    (patch: Partial<StoryboardData>) => {
      commitProject((prev) => {
        const currentSb = ensureStoryboard(prev);
        return {
          ...prev,
          schemaVersion: 2,
          storyboard: { ...currentSb, ...patch },
        };
      });
    },
    [commitProject],
  );

  const flushPendingSave = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const latest = latestProjectRef.current;
      if (latest) {
        persistProject(latest)
          .then(() => {
            setSaveError("");
            setSaveState("saved");
          })
          .catch((err) => {
            setSaveError((err as Error).message || "Gagal menyimpan ke Supabase");
            setSaveState("error");
          });
      }
    }
  }, [persistProject]);

  const handleOpenProjectFromDashboard = (id: string) => {
    const found = projects.find((p) => p.id === id);
    if (!found) return;
    // Normalize into schema v2 storyboard cleanly on open
    const normalized: NmcProject = found.storyboard
      ? found
      : { ...found, schemaVersion: 2, storyboard: ensureStoryboard(found) };
    setProject(normalized);
    setStepNotice("");
    setScreen("studio");
    updateSettings((s) => ({ ...s, lastProjectId: normalized.id }));
  };

  const handleBackToDashboard = () => {
    flushPendingSave();
    setStepNotice("");
    setProjects((prev) => [...prev].sort((a, b) => b.updatedAt - a.updatedAt));
    setScreen("dashboard");
  };

  const handleSwitchProject = (id: string) => {
    flushPendingSave();
    const found = projects.find((p) => p.id === id);
    if (!found) return;
    const normalized: NmcProject = found.storyboard
      ? found
      : { ...found, schemaVersion: 2, storyboard: ensureStoryboard(found) };
    setProject(normalized);
    setStepNotice("");
    updateSettings((s) => ({ ...s, lastProjectId: normalized.id }));
  };

  const handleCreateProjectFromDashboard = async (meta: ProjectMetaDraft) => {
    const fresh = createStoryboardProject(meta.name.trim() || `Storyboard ${projects.length + 1}`, {
      genre: meta.genre,
      aspectRatio: meta.aspectRatio,
      visualStyle: meta.visualStyle,
      idea: meta.premise,
    });
    await persistProject(fresh);
    setProjects((prev) => [fresh, ...prev]);
    setProject(fresh);
    setStepNotice("");
    setScreen("studio");
    updateSettings((s) => ({ ...s, lastProjectId: fresh.id }));
  };

  const handleUpdateProjectMeta = async (projectId: string, meta: ProjectMetaDraft) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    const baseUpdated = updateProjectMeta(target, meta);
    const updated: NmcProject =
      baseUpdated.storyboard && meta.genre
        ? { ...baseUpdated, storyboard: { ...baseUpdated.storyboard, genre: meta.genre } }
        : baseUpdated;
    await persistProject(updated);
    setProjects((prev) =>
      prev.map((p) => (p.id === projectId ? updated : p)).sort((a, b) => b.updatedAt - a.updatedAt),
    );
    if (project?.id === projectId) {
      setProject(updated);
    }
  };

  const handleDeleteProjectById = async (projectId: string) => {
    if (project?.id === projectId && saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    await Promise.all([
      projectDb.del(projectId).catch(() => {}),
      clipVideoDb.delByProject(projectId).catch(() => {}),
      cloudDb.del(projectId).catch(() => {}),
    ]);
    const remaining = projects.filter((p) => p.id !== projectId);
    setProjects(remaining);
    if (project?.id === projectId) {
      const nextProj = remaining[0] ?? null;
      setProject(nextProj);
      if (!nextProj) setScreen("dashboard");
    }
  };

  const handleExportJson = () => {
    if (!project) return;
    const safeName =
      (project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nmcgen") +
      ".nmcgen.json";
    downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), safeName);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as NmcProject;
      if (!parsed || (!Array.isArray(parsed.nodes) && !parsed.storyboard)) {
        throw new Error("Format JSON tidak sesuai proyek nmcGen.");
      }
      const importedBase: NmcProject = {
        ...parsed,
        id: uid(),
        name: parsed.name || file.name.replace(/\.json$/i, ""),
        updatedAt: Date.now(),
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        viewport: parsed.viewport || { x: 0, y: 0, zoom: 1 },
      };
      const imported: NmcProject = {
        ...importedBase,
        schemaVersion: 2,
        storyboard: ensureStoryboard(importedBase),
      };
      await persistProject(imported).catch(() => {});
      setProjects((prev) => [imported, ...prev]);
      setProject(imported);
      setLoadError("");
    } catch (err) {
      setLoadError(`Gagal mengimpor proyek: ${(err as Error).message}`);
    } finally {
      e.target.value = "";
    }
  };

  const handleSyncDiscoveredModels = useCallback(
    (profileId: string, discovered: { textModels: string[]; imageModels: string[]; fetchedAt: number }) => {
      updateSettings((prev) => ({
        ...prev,
        profiles: prev.profiles.map((p) =>
          p.id === profileId
            ? {
                ...p,
                discoveredTextModels: discovered.textModels,
                discoveredImageModels: discovered.imageModels,
                modelsSyncedAt: discovered.fetchedAt,
              }
            : p,
        ),
      }));
    },
    [updateSettings],
  );

  if (!settings) {
    return (
      <main className="studioShell" style={{ placeItems: "center" }}>
        <p style={{ color: "var(--ink-muted)" }}>Memuat nmcGen Storyboard Studio...</p>
      </main>
    );
  }

  if (screen === "dashboard" || !project) {
    return (
      <>
        <ProjectDashboard
          projects={projects}
          loading={loadingProjects}
          loadError={loadError}
          runtime={runtime}
          supabaseConnected={supabaseConnected}
          onOpenProject={handleOpenProjectFromDashboard}
          onCreateProject={handleCreateProjectFromDashboard}
          onUpdateProjectMeta={handleUpdateProjectMeta}
          onDeleteProject={handleDeleteProjectById}
          onImportJson={handleImportJson}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          runtime={runtime}
          onUpdateSettings={updateSettings}
          onRefreshRuntime={refreshRuntime}
          onClose={() => setSettingsOpen(false)}
        />
      </>
    );
  }

  const sb = ensureStoryboard(project);
  const textProfile =
    settings.profiles.find((p) => p.id === settings.textProfileId) ?? settings.profiles[0];
  const imageProfile =
    settings.profiles.find((p) => p.id === settings.imageProfileId) ?? settings.profiles[0];
  const assetCounts = countApprovedAssets(sb);

  const hasScriptSegments =
    Boolean(sb.scriptText.trim()) ||
    Boolean(sb.segments && sb.segments.length > 0) ||
    Boolean(sb.idea.trim());
  const canOpenAnimate = assetCounts.withImages > 0 && hasScriptSegments;
  const activeStep: StepKey =
    sb.step === "storyboard" ? (canOpenAnimate ? "animate" : "assets") : sb.step;
  const totalVoLines = (sb.segments ?? []).reduce((sum, s) => sum + (s.voLines?.length ?? 0), 0);

  // Step 1 -> Step 2 (VO & Pengunci Suara): auto-extract initial offline VO lines if empty
  const handleApproveScriptAndGoVo = () => {
    const curProj = latestProjectRef.current ?? project;
    const curSb = ensureStoryboard(curProj);
    const syncedSegments =
      curSb.segments && curSb.segments.length > 0
        ? curSb.segments
        : parseScriptIntoSegments(curSb.scriptText, [], 2);
    const fullScript = curSb.scriptText.trim() || formatSegmentsToScript(syncedSegments);
    if (!fullScript) {
      setStepNotice("Tulis atau generate naskah terlebih dahulu di Tahap 1.");
      return;
    }
    const hasExistingVo = syncedSegments.some((s) => (s.voLines?.length ?? 0) > 0);
    const segmentsWithVo = hasExistingVo
      ? syncedSegments
      : extractVoForAllSegments(syncedSegments, curSb.assets);
    const nextCast = reconcileVoiceCast(segmentsWithVo, curSb.assets, curSb.voiceCast ?? []);
    setStepNotice("");
    patchStoryboard({
      scriptText: fullScript,
      segments: segmentsWithVo,
      voiceCast: nextCast,
      narratorVoice: curSb.narratorVoice || DEFAULT_NARRATOR_VOICE,
      scriptApproved: true,
      step: "vo",
    });
  };

  // Step 2 -> Step 3 (Aset ACC): extracts ONLY assets physically present in the entire script
  const handleExtractAssetsFromScript = async () => {
    const curProj = latestProjectRef.current ?? project;
    const curSb = ensureStoryboard(curProj);
    const syncedSegments =
      curSb.segments && curSb.segments.length > 0
        ? curSb.segments
        : parseScriptIntoSegments(curSb.scriptText, [], 2);
    const fullScript = curSb.scriptText.trim() || formatSegmentsToScript(syncedSegments);
    if (!fullScript) {
      setStepNotice("Tulis atau generate naskah terlebih dahulu di Tahap 1.");
      return;
    }
    setStepNotice("");
    setGlobalBusy("Membaca seluruh naskah per-segmen & mengekstrak karakter, lokasi, dan properti yang dibutuhkan...");
    patchStoryboard({
      scriptText: fullScript,
      segments: syncedSegments,
      scriptApproved: true,
      voApproved: true,
      step: "assets",
    });
    try {
      const built = buildExtractAssetsFromScriptPrompt({
        projectName: curProj.name,
        scriptText: fullScript,
        visualStyle: curSb.visualStyle,
        genre: curSb.genre,
        existingAnchors: curSb.assets,
      });
      const res = await callAi(textProfile, "text", built);
      if (res.discovered) handleSyncDiscoveredModels(textProfile.id, res.discovered);
      if (!res.ok || !res.text) {
        throw new Error(res.error || "Gagal mengekstrak aset dari naskah.");
      }
      const extracted = parseExtractedStoryAssets(res.text);
      const mergedAssets = mergeExtractedWithAnchoredAssets(curSb.assets, extracted);
      const nextCast = reconcileVoiceCast(syncedSegments, mergedAssets, curSb.voiceCast ?? []);
      patchStoryboard({
        scriptText: fullScript,
        segments: syncedSegments,
        voiceCast: nextCast,
        scriptApproved: true,
        voApproved: true,
        assets: mergedAssets,
        assetsApproved: mergedAssets.length > 0 && mergedAssets.every((a) => a.approved),
        step: "assets",
      });
    } catch (err) {
      setStepNotice(`Ekstraksi aset gagal: ${(err as Error).message}`);
    } finally {
      setGlobalBusy("");
    }
  };

  // Step 3 -> Step 4 (Video Flow Ingredients)
  const handleApproveAllAndGoAnimateIngredients = () => {
    const curSb = ensureStoryboard(latestProjectRef.current ?? project);
    const updatedAssets = curSb.assets.map((a) =>
      getSelectedAssetImage(a) ? { ...a, approved: true } : a,
    );
    const anyApproved = updatedAssets.some((a) => a.approved);
    if (!anyApproved) {
      setStepNotice("Generate atau unggah minimal 1 gambar aset terlebih dahulu untuk Mode Video Flow Ingredients.");
      return;
    }
    const syncedSegments =
      curSb.segments && curSb.segments.length > 0
        ? curSb.segments
        : parseScriptIntoSegments(curSb.scriptText || curSb.idea, [], 2);
    setStepNotice("");
    setAutoAnimateSegmentId(null);
    setAutoStartFlowVideo(false);
    setPreferredAnimateMode("ingredients");
    patchStoryboard({
      assets: updatedAssets,
      assetsApproved: updatedAssets.every((a) => a.approved),
      segments: syncedSegments,
      step: "animate",
    });
  };

  const handleNavigateStep = (target: StepKey) => {
    setStepNotice("");
    if ((target === "vo" || target === "assets") && !sb.scriptText.trim()) {
      setStepNotice("Tulis atau generate naskah dulu di Tahap 1 sebelum melanjutkan.");
      return;
    }
    if (target === "vo") {
      handleApproveScriptAndGoVo();
      return;
    }
    if (target === "animate" && !canOpenAnimate) {
      setStepNotice(
        "Generate atau unggah minimal 1 gambar aset ACC di Tahap 3 sebelum masuk ke Tahap 4 Video Flow Ingredients.",
      );
      return;
    }
    if (target === "animate") {
      setPreferredAnimateMode("ingredients");
    }
    patchStoryboard({ step: target });
  };

  return (
    <div className="studioShell storyboardShell">
      <header className="topBar">
        <div className="topLeft">
          <button
            type="button"
            className="brandBtn"
            onClick={handleBackToDashboard}
            title="Kembali ke Daftar Proyek"
            aria-label="Daftar Proyek"
          >
            <span className="brandGlyph mono" aria-hidden="true">
              nG
            </span>
            <h1 className="brandTitle">nmcGen</h1>
          </button>

          <select
            aria-label="Pilih proyek"
            className="projectSelect"
            value={project.id}
            onChange={(e) => handleSwitchProject(e.target.value)}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {/* Center: Compact 4-Step Stepper (all 4 steps fit cleanly on mobile) */}
        <nav className="stepperNav" aria-label="Tahapan Produksi Video Flow">
          <button
            type="button"
            className="stepperBtn"
            data-active={activeStep === "script"}
            data-done={sb.scriptApproved && Boolean(sb.scriptText.trim())}
            onClick={() => handleNavigateStep("script")}
          >
            <span className="stepperNum mono">
              {sb.scriptApproved && sb.scriptText.trim() ? <CheckIcon size={11} /> : "1"}
            </span>
            <span>Naskah</span>
          </button>

          <span className="stepperArrow" aria-hidden="true">
            →
          </span>

          <button
            type="button"
            className="stepperBtn"
            data-active={activeStep === "vo"}
            data-done={Boolean(sb.voApproved)}
            data-locked={!sb.scriptText.trim()}
            onClick={() => handleNavigateStep("vo")}
          >
            <span className="stepperNum mono">{sb.voApproved ? <CheckIcon size={11} /> : "2"}</span>
            <span>VO{totalVoLines > 0 ? ` (${totalVoLines})` : ""}</span>
          </button>

          <span className="stepperArrow" aria-hidden="true">
            →
          </span>

          <button
            type="button"
            className="stepperBtn"
            data-active={activeStep === "assets"}
            data-done={assetCounts.total > 0 && assetCounts.approved === assetCounts.total}
            data-locked={!sb.scriptText.trim()}
            onClick={() => handleNavigateStep("assets")}
          >
            <span className="stepperNum mono">
              {assetCounts.total > 0 && assetCounts.approved === assetCounts.total ? (
                <CheckIcon size={11} />
              ) : (
                "3"
              )}
            </span>
            <span>
              Aset
              {assetCounts.total > 0 ? ` (${assetCounts.approved}/${assetCounts.total})` : ""}
            </span>
          </button>

          <span className="stepperArrow" aria-hidden="true">
            →
          </span>

          <button
            type="button"
            className="stepperBtn"
            data-active={activeStep === "animate"}
            data-done={Boolean(sb.animationClips?.some((c) => c.status === "ready"))}
            data-locked={!canOpenAnimate}
            onClick={() => handleNavigateStep("animate")}
          >
            <span className="stepperNum mono">4</span>
            <span>Video</span>
          </button>
        </nav>

        <div className="topRight">
          <span
            className="metaInline"
            aria-live="polite"
            title={
              saveError ||
              (saveState === "saving"
                ? "Menyimpan..."
                : supabaseConnected
                  ? "Tersimpan di Cloud"
                  : "Tersimpan lokal")
            }
            style={{ gap: 5 }}
          >
            <span className="saveDot" data-state={saveState} aria-hidden="true" />
            <span className="saveStateText topBarHideMobile">
              {saveState === "saving"
                ? "Menyimpan..."
                : saveState === "error"
                  ? "Gagal sinkron"
                  : supabaseConnected
                    ? "Tersimpan"
                    : "Lokal"}
            </span>
          </span>
          <button
            type="button"
            className="btn btnGhost btnSm topBarHideMobile"
            onClick={handleExportJson}
            title="Backup JSON proyek"
          >
            JSON
          </button>
          <button
            type="button"
            className="btn btnSm"
            onClick={() => setSettingsOpen(true)}
            aria-label="Pengaturan AI"
            title="Pengaturan AI & Ekstensi"
          >
            <SlidersIcon size={14} />
            <span className="topBarHideMobile">
              {imageProfile.kind === "FlowWebExtension"
                ? "Flow · Nano Banana"
                : imageProfile.kind === "GeminiWebExtension"
                  ? "Gemini Web Ext"
                  : imageProfile.kind === "CloudflareAI"
                    ? "Cloudflare AI"
                    : imageProfile.name}
            </span>
          </button>
        </div>
      </header>

      <main ref={mainScrollRef} className="studioMainScroll">
        {loadError ? (
          <div className="stepNoticeWrap">
            <div className="alertBox alertBoxRow" data-tone="error" role="alert">
              <span>{loadError}</span>
              <button type="button" className="alertDismissBtn" onClick={() => setLoadError("")} aria-label="Tutup">
                ×
              </button>
            </div>
          </div>
        ) : null}

        {saveState === "error" && saveError ? (
          <div className="stepNoticeWrap">
            <div className="alertBox alertBoxRow" data-tone="error" role="alert">
              <span>Gagal sinkron: {saveError}</span>
              <button type="button" className="alertDismissBtn" onClick={() => setSaveError("")} aria-label="Tutup">
                ×
              </button>
            </div>
          </div>
        ) : null}

        {stepNotice ? (
          <div className="stepNoticeWrap">
            <div className="alertBox alertBoxRow" data-tone="warn" role="alert">
              <span>{stepNotice}</span>
              <button type="button" className="alertDismissBtn" onClick={() => setStepNotice("")} aria-label="Tutup">
                ×
              </button>
            </div>
          </div>
        ) : null}

        {activeStep === "script" ? (
          <ScriptStep
            projectName={project.name}
            sb={sb}
            textProfile={textProfile}
            onRenameProject={(name) => commitProject((prev) => ({ ...prev, name }))}
            onPatchSb={patchStoryboard}
            onSyncDiscoveredModels={handleSyncDiscoveredModels}
            onApproveAndGoVo={handleApproveScriptAndGoVo}
            onOpenSettings={() => setSettingsOpen(true)}
            externalBusy={globalBusy}
          />
        ) : null}

        {activeStep === "vo" ? (
          <VoStep
            projectId={project.id}
            projectName={project.name}
            sb={sb}
            textProfile={textProfile}
            profiles={settings.profiles}
            runtime={runtime}
            onPatchSb={patchStoryboard}
            onSyncDiscoveredModels={handleSyncDiscoveredModels}
            onApproveVoAndExtractAssets={handleExtractAssetsFromScript}
            onGoToAssets={() => patchStoryboard({ voApproved: true, step: "assets" })}
            onBackToScript={() => patchStoryboard({ step: "script" })}
            onOpenSettings={() => setSettingsOpen(true)}
            externalBusy={globalBusy}
          />
        ) : null}

        {activeStep === "assets" ? (
          <AssetsStep
            projectName={project.name}
            sb={sb}
            textProfile={textProfile}
            imageProfile={imageProfile}
            onPatchSb={patchStoryboard}
            onSyncDiscoveredModels={handleSyncDiscoveredModels}
            onReExtractAssets={handleExtractAssetsFromScript}
            onApproveAllAndGoAnimateIngredients={handleApproveAllAndGoAnimateIngredients}
            onBackToVo={() => patchStoryboard({ step: "vo" })}
            onOpenSettings={() => setSettingsOpen(true)}
            externalBusy={globalBusy}
          />
        ) : null}

        {activeStep === "animate" ? (
          <AnimateStep
            project={project}
            sb={sb}
            textProfile={textProfile}
            profiles={settings.profiles}
            runtime={runtime}
            onSyncDiscoveredModels={handleSyncDiscoveredModels}
            preferredMode={preferredAnimateMode}
            onConsumePreferredMode={() => setPreferredAnimateMode(null)}
            autoAnimateSegmentId={autoAnimateSegmentId}
            autoStartFlowVideo={autoStartFlowVideo}
            onConsumeAutoAnimate={() => {
              setAutoAnimateSegmentId(null);
              setAutoStartFlowVideo(false);
            }}
            onPatchSb={patchStoryboard}
            onBackToAssets={() => {
              setAutoAnimateSegmentId(null);
              setAutoStartFlowVideo(false);
              patchStoryboard({ step: "assets" });
            }}
            onBackToVo={() => {
              setAutoAnimateSegmentId(null);
              setAutoStartFlowVideo(false);
              patchStoryboard({ step: "vo" });
            }}
          />
        ) : null}
      </main>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        runtime={runtime}
        onUpdateSettings={updateSettings}
        onRefreshRuntime={refreshRuntime}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
