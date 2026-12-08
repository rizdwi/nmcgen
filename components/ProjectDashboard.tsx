"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AspectRatio, NmcProject, RuntimeStatus, StoryGenre } from "@/lib/types";
import {
  DEFAULT_VISUAL_STYLE,
  matchVisualStylePreset,
  VISUAL_STYLE_PRESETS,
} from "@/lib/presets";
import { countApprovedAssets, ensureStoryboard, getStoryboardCover } from "@/lib/storyboard";
import { getProjectCover } from "@/lib/validator";
import { CheckIcon, CloseIcon, EditIcon, PlusIcon, SlidersIcon, TrashIcon } from "./Icons";

export interface ProjectMetaDraft {
  name: string;
  genre?: StoryGenre;
  aspectRatio: AspectRatio;
  premise: string;
  visualStyle: string;
}

interface ProjectDashboardProps {
  projects: NmcProject[];
  loading: boolean;
  loadError: string;
  runtime: RuntimeStatus | null;
  supabaseConnected: boolean;
  onOpenProject: (projectId: string) => void;
  onCreateProject: (meta: ProjectMetaDraft) => Promise<void>;
  onUpdateProjectMeta: (projectId: string, meta: ProjectMetaDraft) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onImportJson: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenSettings: () => void;
}

function formatUpdatedAt(ts: number): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

function styleLabelFor(styleText: string | undefined): string {
  if (!styleText?.trim()) return "";
  const id = matchVisualStylePreset(styleText);
  const found = VISUAL_STYLE_PRESETS.find((p) => p.id === id);
  return found ? found.label : "Gaya Kustom";
}

export default function ProjectDashboard({
  projects,
  loading,
  loadError,
  runtime,
  supabaseConnected,
  onOpenProject,
  onCreateProject,
  onUpdateProjectMeta,
  onDeleteProject,
  onImportJson,
  onOpenSettings,
}: ProjectDashboardProps) {
  const [query, setQuery] = useState("");
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProjectMetaDraft>({
    name: "",
    genre: "umum",
    aspectRatio: "16:9",
    premise: "",
    visualStyle: DEFAULT_VISUAL_STYLE,
  });
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingProject, setDeletingProject] = useState<NmcProject | null>(null);

  const importRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const summaries = useMemo(() => {
    return projects.map((p) => {
      const sb = ensureStoryboard(p);
      const cover = getStoryboardCover(p) ?? getProjectCover(p);
      const assetCounts = countApprovedAssets(sb);
      return {
        project: p,
        sb,
        cover,
        assetCounts,
      };
    });
  }, [projects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return summaries;
    return summaries.filter(({ project, sb }) => {
      return (
        project.name.toLowerCase().includes(q) ||
        sb.idea.toLowerCase().includes(q) ||
        sb.visualStyle.toLowerCase().includes(q)
      );
    });
  }, [summaries, query]);

  useEffect(() => {
    if (!formMode && !deletingProject) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFormMode(null);
        setEditingId(null);
        setDeletingProject(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [formMode, deletingProject]);

  useEffect(() => {
    if (formMode) {
      setTimeout(() => nameInputRef.current?.focus(), 20);
    }
  }, [formMode]);

  const openCreateModal = () => {
    setFormMode("create");
    setEditingId(null);
    setFormError("");
    setDraft({
      name: `Storyboard ${projects.length + 1}`,
      genre: "umum",
      aspectRatio: "16:9",
      premise: "",
      visualStyle: DEFAULT_VISUAL_STYLE,
    });
  };

  const openEditModal = (project: NmcProject) => {
    const sb = ensureStoryboard(project);
    setFormMode("edit");
    setEditingId(project.id);
    setFormError("");
    setDraft({
      name: project.name,
      genre: sb.genre ?? "umum",
      aspectRatio: sb.aspectRatio,
      premise: sb.idea,
      visualStyle: sb.visualStyle,
    });
  };

  const closeFormModal = () => {
    setFormMode(null);
    setEditingId(null);
    setFormError("");
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setFormError("Nama proyek tidak boleh kosong.");
      nameInputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      if (formMode === "create") {
        await onCreateProject(draft);
      } else if (formMode === "edit" && editingId) {
        await onUpdateProjectMeta(editingId, draft);
      }
      closeFormModal();
    } catch (err) {
      setFormError(`Gagal menyimpan proyek: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingProject) return;
    setSubmitting(true);
    try {
      await onDeleteProject(deletingProject.id);
      setDeletingProject(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="dashboardShell">
      <header className="topBar">
        <div className="topLeft">
          <div className="brandMark" style={{ borderRight: 0, paddingRight: 0 }}>
            <span className="brandGlyph mono" aria-hidden="true">
              nG
            </span>
            <span className="brandTitle">nmcGen</span>
          </div>
          <span
            className="runtimePill"
            data-ready={Boolean(runtime?.workersAiBinding || runtime?.serverKeys.cloudflareAi)}
            title="Teks: Cloudflare Workers AI · Gambar: Gemini Web Extension (Chrome)"
          >
            {runtime === null
              ? "Mengecek AI..."
              : runtime.workersAiBinding || runtime.serverKeys.cloudflareAi
                ? "Teks: Cloudflare · Gambar: Ekstensi"
                : "Gambar: Gemini Web Ext"}
          </span>
          <span
            className="runtimePill"
            data-ready={supabaseConnected}
            title="Status penyimpanan cloud Supabase"
          >
            {supabaseConnected ? "Cloud Sync" : "Lokal"}
          </span>
        </div>

        <div className="topRight">
          <button
            type="button"
            className="btn btnSm"
            onClick={() => importRef.current?.click()}
            title="Impor file JSON proyek nmcGen"
          >
            Impor JSON
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            className="srOnly"
            onChange={onImportJson}
          />
          <button
            type="button"
            className="btn btnSm"
            onClick={onOpenSettings}
            aria-label="Pengaturan AI"
          >
            <SlidersIcon size={14} />
            <span>Pengaturan AI</span>
          </button>
          <button type="button" className="btn btnPrimary btnSm" onClick={openCreateModal}>
            <PlusIcon size={14} />
            <span>Proyek Baru</span>
          </button>
        </div>
      </header>

      <main className="dashboardMain">
        <div className="dashboardContainer">
          <section className="dashboardHero" aria-labelledby="dashboard-heading">
            <div className="dashboardHeroCopy">
              <h1 id="dashboard-heading" className="dashboardHeading">
                Proyek Studio
              </h1>
              <p className="dashboardSub">
                Naskah → VO → Aset → Video Flow
              </p>
            </div>

            {projects.length > 0 ? (
              <div className="dashboardControls">
                <div className="dashboardSearchWrap">
                  <label htmlFor="project-search" className="srOnly">
                    Cari proyek
                  </label>
                  <input
                    id="project-search"
                    type="search"
                    className="input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cari proyek..."
                  />
                </div>
              </div>
            ) : null}
          </section>

          {loadError ? (
            <div className="alertBox" data-tone="error" role="alert">
              {loadError}
            </div>
          ) : null}

          {loading ? (
            <section className="dashboardEmpty" aria-live="polite">
              <div className="emptyCard">
                <h2>Memuat proyek...</h2>
                <p>Menyinkronkan proyek Storyboard dari penyimpanan cloud dan lokal.</p>
              </div>
            </section>
          ) : projects.length === 0 ? (
            <section className="dashboardEmpty" aria-label="Workspace kosong">
              <div className="emptyCard">
                <h2>Belum Ada Proyek</h2>
                <p>Buat proyek baru untuk mulai menulis naskah, VO, aset, dan render video Google Flow.</p>
                <div className="emptyActions">
                  <button type="button" className="btn btnPrimary" onClick={openCreateModal}>
                    <PlusIcon size={14} />
                    <span>Buat Proyek Baru</span>
                  </button>
                  <button type="button" className="btn" onClick={() => importRef.current?.click()}>
                    Impor JSON
                  </button>
                </div>
              </div>
            </section>
          ) : filtered.length === 0 ? (
            <section className="dashboardEmpty" aria-label="Hasil pencarian kosong">
              <div className="emptyCard">
                <h2>Tidak ada proyek yang cocok</h2>
                <p>Pencarian &ldquo;{query.trim()}&rdquo; tidak menemukan proyek.</p>
                <div className="emptyActions">
                  <button type="button" className="btn" onClick={() => setQuery("")}>
                    Reset Pencarian
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <div className="projectGrid">
              {filtered.map(({ project, sb, cover, assetCounts }) => {
                const styleBadge = styleLabelFor(sb.visualStyle);
                const readyClipCount = (sb.animationClips ?? []).filter((c) => c.status === "ready").length;
                const stageLabel =
                  readyClipCount > 0
                    ? `${readyClipCount} Klip Flow`
                    : assetCounts.total > 0
                      ? `Aset ${assetCounts.approved}/${assetCounts.total} ACC`
                      : sb.voApproved
                        ? "VO Siap"
                        : sb.scriptText.trim()
                          ? "Naskah Siap"
                          : "Draft Awal";

                return (
                  <article key={project.id} className="projectCard">
                    <button
                      type="button"
                      className="projectPreviewBtn"
                      onClick={() => onOpenProject(project.id)}
                      aria-label={`Buka studio untuk ${project.name}`}
                    >
                      {cover ? (
                        <img
                          src={cover}
                          alt={`Pratinjau ${project.name}`}
                          className="projectThumbImg"
                        />
                      ) : (
                        <div className="projectSlate">
                          <div className="projectSlateTop">
                            <span className="metaTag mono">{sb.aspectRatio}</span>
                            <span className="mono projectSlateCount">{stageLabel}</span>
                          </div>
                          <div className="projectStagePips" aria-hidden="true">
                            <span className="stagePip" data-filled={Boolean(sb.scriptText.trim())}>
                              1. Naskah
                            </span>
                            <span className="stagePip" data-filled={Boolean(sb.voApproved)}>
                              2. VO
                            </span>
                            <span className="stagePip" data-filled={assetCounts.approved > 0}>
                              3. Aset ACC
                            </span>
                            <span className="stagePip" data-filled={readyClipCount > 0}>
                              4. Video Flow
                            </span>
                          </div>
                        </div>
                      )}
                    </button>

                    <div className="projectCardBody">
                      <div className="projectCardHead">
                        <h2 className="projectCardTitle">{project.name}</h2>
                        <span
                          className="metaTag"
                          data-tone={readyClipCount > 0 ? "ok" : assetCounts.approved > 0 ? "warn" : undefined}
                        >
                          {readyClipCount > 0 ? <CheckIcon size={11} /> : null}
                          <span>{stageLabel}</span>
                        </span>
                      </div>

                      <p className="projectCardPremise">
                        {sb.idea.trim() || sb.scriptText.trim().slice(0, 120) || "Belum ada ide cerita."}
                      </p>

                      <div className="projectCardMeta">
                        <span className="metaTag mono">{sb.aspectRatio}</span>
                        {styleBadge ? <span className="metaTag">{styleBadge}</span> : null}
                        <span className="metaTag mono">{assetCounts.approved}/{assetCounts.total} aset</span>
                      </div>

                      <p className="projectCardDate">Diubah {formatUpdatedAt(project.updatedAt)}</p>
                    </div>

                    <div className="projectCardFooter">
                      <button
                        type="button"
                        className="btn btnPrimary btnSm projectOpenBtn"
                        onClick={() => onOpenProject(project.id)}
                      >
                        Buka Studio
                      </button>
                      <button
                        type="button"
                        className="btn btnSm"
                        onClick={() => openEditModal(project)}
                        aria-label={`Edit proyek ${project.name}`}
                      >
                        <EditIcon size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn btnDanger btnSm"
                        onClick={() => setDeletingProject(project)}
                        aria-label={`Hapus proyek ${project.name}`}
                      >
                        <TrashIcon size={14} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {formMode ? (
        <div
          className="modalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-form-title"
          onClick={closeFormModal}
        >
          <div className="modalDialog modalDialogCompact" onClick={(e) => e.stopPropagation()}>
            <div className="modalHeader">
              <h2 id="project-form-title">
                {formMode === "create" ? "Proyek Baru" : "Ubah Judul Proyek"}
              </h2>
              <button
                type="button"
                className="btn btnGhost btnIcon"
                aria-label="Tutup modal"
                onClick={closeFormModal}
              >
                <CloseIcon size={16} />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveForm(e)}>
              <div className="modalBody">
                {formError ? (
                  <div className="alertBox" data-tone="error" role="alert">
                    {formError}
                  </div>
                ) : null}

                <div className="fieldGroup">
                  <label className="fieldLabel" htmlFor="dash-project-name">
                    Judul Proyek
                  </label>
                  <input
                    ref={nameInputRef}
                    id="dash-project-name"
                    className="input"
                    value={draft.name}
                    onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                    placeholder="Contoh: Lolipop Tengah Malam"
                  />
                </div>
              </div>

              <div className="modalFooter">
                <button type="button" className="btn" onClick={closeFormModal} disabled={submitting}>
                  Batal
                </button>
                <button type="submit" className="btn btnPrimary" disabled={submitting}>
                  {formMode === "create" ? "Buat & Masuk Tahap 1" : "Simpan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {deletingProject ? (
        <div
          className="modalBackdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-project-title"
          onClick={() => setDeletingProject(null)}
        >
          <div className="modalDialog modalDialogCompact" onClick={(e) => e.stopPropagation()}>
            <div className="modalHeader">
              <h2 id="delete-project-title">Hapus Proyek?</h2>
              <button
                type="button"
                className="btn btnGhost btnIcon"
                aria-label="Tutup konfirmasi"
                onClick={() => setDeletingProject(null)}
              >
                <CloseIcon size={16} />
              </button>
            </div>
            <div className="modalBody">
              <p style={{ margin: 0 }}>
                Hapus permanen proyek <strong>{deletingProject.name}</strong>?
              </p>
            </div>
            <div className="modalFooter">
              <button
                type="button"
                className="btn"
                onClick={() => setDeletingProject(null)}
                disabled={submitting}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn btnDanger"
                onClick={() => void handleConfirmDelete()}
                disabled={submitting}
              >
                <TrashIcon size={14} />
                <span>Ya, Hapus</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
