"use client";
import React, { useMemo, useState } from "react";
import type {
  ProviderProfile,
  SegmentVoLine,
  StoryboardData,
  StorySegment,
  VoiceCastEntry,
  VoLineKind,
} from "@/lib/types";
import { uid } from "@/lib/presets";
import { callAi } from "@/lib/storage";
import { getGenreRulebook } from "@/lib/genreRules";
import { getStoryboardSegments } from "@/lib/storyboard";
import {
  buildVoExtractionPrompt,
  DEFAULT_NARRATOR_VOICE,
  extractVoForAllSegments,
  isSameLocation,
  parseVoExtractionResponse,
  reconcileVoiceCast,
  resolveEditStyle,
  voBudgetStatus,
} from "@/lib/flowContinuity";
import {
  ArrowRightIcon,
  CheckIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  TrashIcon,
} from "./Icons";

interface VoStepProps {
  projectName: string;
  sb: StoryboardData;
  textProfile: ProviderProfile;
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

const TARGET_FLOW_CLIP_SEC = 8;

export default function VoStep({
  projectName,
  sb,
  textProfile,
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

  const segments = useMemo(() => getStoryboardSegments(sb), [sb]);
  const editStyle = resolveEditStyle(sb.editStyle);
  const isHybrid = editStyle === "hybrid";
  const isMicrodrama = editStyle === "microdrama";
  const defaultClipBudgetSec = isMicrodrama ? 4 : TARGET_FLOW_CLIP_SEC;
  const genreRule = getGenreRulebook(sb.genre);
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

  const isBusy = Boolean(busy || externalBusy);

  const commitSegments = (nextSegments: StorySegment[], extra?: Partial<StoryboardData>) => {
    const nextCast = reconcileVoiceCast(nextSegments, sb.assets, extra?.voiceCast ?? sb.voiceCast ?? []);
    onPatchSb({
      segments: nextSegments,
      voiceCast: nextCast,
      ...extra,
    });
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
    setBusy("Menyusun & memadatkan VO/dialog agar 1 benang merah (maks ~15 kata/klip 8 dtk) serta mengunci suara & continuity...");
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
        `VO & Dialog 1 benang merah selesai (${count} baris di ${parsed.segments.length} segmen, ${mergedCast.length} suara karakter terkunci${parsed.continuityNotes && !sb.continuityNotes?.trim() ? " + aturan continuity otomatis terisi" : ""}).`,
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
      <div className="stepIntroRow">
        <div>
          <span className="stepKicker mono">TAHAP 2 DARI 4 · VO &amp; PENGUNCI SUARA</span>
          <h2 className="stepTitle">Voice-Over, Dialog &amp; Continuity Lock</h2>
          <p className="stepSubtitle">
            Atur dialog &amp; narasi per segmen agar pas untuk klip <strong>Google Flow 8 detik</strong> (ideal ≤15
            kata/klip), lalu kunci warna suara tokoh &amp; catatan visual agar tidak berubah antar-scene.
          </p>
        </div>

        <div className="actionGroup">
          <span className="statusBadge" data-tone={overBudgetCount > 0 ? "warn" : totalVoLines > 0 ? "ok" : undefined}>
            <CheckIcon size={13} />
            <span>
              {totalVoLines} baris VO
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
            title="AI menyusun dialog & narasi padat yang pas di klip 8 detik sekaligus mengunci suara tiap tokoh"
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

      {/* Global Voice Lock & Continuity Rules */}
      <section className="panelCard" aria-label="Pengunci suara dan aturan continuity global">
        <div className="panelHead">
          <h3>1. Pengunci Suara &amp; Continuity Global (Terkunci di Semua Klip)</h3>
          <button type="button" className="btn btnSm" disabled={isBusy} onClick={handleAddVoice}>
            <PlusIcon size={13} />
            <span>Tambah Suara Karakter</span>
          </button>
        </div>

        <div className="fieldRow" style={{ alignItems: "flex-start" }}>
          <div className="fieldGroup" style={{ flex: "1 1 280px" }}>
            <label className="fieldLabel" htmlFor="vo-narrator-voice">
              Suara Narator (VO Off-Screen)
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
              placeholder="Mis. Hujan gerimis terus sepanjang film, lampu neon biru-oranye, jaket tetap basah..."
            />
          </div>
        </div>

        {voiceCast.length > 0 ? (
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
        ) : (
          <p className="fieldHint" style={{ marginTop: 8, marginBottom: 0 }}>
            Suara karakter otomatis muncul saat dialog ditambahkan atau diekstrak dari naskah.
          </p>
        )}
      </section>

      {/* Per-Segment VO Editor */}
      <section className="panelCard" aria-label="Daftar VO dan dialog per segmen">
        <div className="panelHead">
          <h3>2. Daftar VO &amp; Dialog Per-Segmen ({segments.length} {isMicrodrama ? "Shot" : "Klip"} Flow)</h3>
          <span className="fieldHint" style={{ margin: 0 }}>
            {isHybrid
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
                            <option value="dialogue">Dialog Tokoh</option>
                            <option value="narration">Narasi (VO)</option>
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
                            placeholder="Nada bicara (mis. berbisik panik, tegas, pelan)"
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
                    Klip ini hening (hanya suara ambien + musik sinematik). Tambah Dialog atau Narasi VO jika perlu.
                  </p>
                )}

                {stats.over ? (
                  <p className="fieldHint" style={{ color: "var(--warn, #e0a83b)", margin: "6px 0 0" }}>
                    Catatan: Total {stats.words} kata melebihi batas nyaman {stats.budget} kata untuk klip 8 detik —
                    padatkan sedikit agar suara Veo tidak terpotong di akhir klip.
                  </p>
                ) : null}

                <div className="actionGroup" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={isBusy}
                    onClick={() => handleAddLine(seg.id, "dialogue")}
                  >
                    <PlusIcon size={13} />
                    <span>Tambah Dialog</span>
                  </button>
                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={isBusy}
                    onClick={() => handleAddLine(seg.id, "narration")}
                  >
                    <PlusIcon size={13} />
                    <span>Tambah Narasi VO</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <div className="stepFooterBar">
          <p className="fieldHint" style={{ margin: 0 }}>
            Semua baris VO &amp; pengunci suara di atas otomatis masuk ke prompt Google Flow Ingredients (Veo native audio + lip-sync).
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
