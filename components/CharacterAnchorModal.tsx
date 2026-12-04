"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  CharacterAnchorAccessory,
  CharacterAnchorAge,
  CharacterAnchorBodyBuild,
  CharacterAnchorGender,
  CharacterAnchorHairStyle,
  CharacterAnchorJacket,
  CharacterAnchorProfile,
  CharacterAnchorProp,
  CharacterAnchorRole,
  CharacterAnchorSkin,
  StoryAsset,
} from "@/lib/types";
import { uid } from "@/lib/presets";
import { compressImageForStorage } from "@/lib/imageUtils";
import { fileToDataUrl } from "@/lib/storage";
import { getSelectedAssetImage } from "@/lib/storyboard";
import {
  ANCHOR_ACCESSORY_OPTIONS,
  ANCHOR_BODY_BUILD_OPTIONS,
  ANCHOR_HAIR_OPTIONS,
  ANCHOR_JACKET_OPTIONS,
  ANCHOR_PROP_OPTIONS,
  ANCHOR_SKIN_OPTIONS,
  buildAnchorVisualDescription,
  CHARACTER_ANCHOR_PRESETS,
  createBlankAnchorProfile,
  deleteSavedCharacterAnchor,
  inferDefaultAnchorProfile,
  loadSavedCharacterAnchors,
  randomizeAnchorProfile,
  saveCharacterAnchorToLibrary,
  type SavedCharacterAnchor,
} from "@/lib/characterAnchor";
import { CheckIcon, CloseIcon, RefreshIcon, SparklesIcon, TrashIcon, UploadIcon } from "./Icons";

export interface CharacterAnchorSaveDraft {
  id: string;
  name: string;
  roleInScript: string;
  profile: CharacterAnchorProfile;
  isPrimaryAnchor: boolean;
  previewDataUrl?: string;
  visualDesc: string;
}

interface CharacterAnchorModalProps {
  open: boolean;
  initialAsset?: StoryAsset | null;
  onClose: () => void;
  onSave: (draft: CharacterAnchorSaveDraft) => void;
}

const PRESET_DEFAULT_NAMES = new Set(CHARACTER_ANCHOR_PRESETS.map((p) => p.defaultName.toLowerCase()));

export default function CharacterAnchorModal({
  open,
  initialAsset,
  onClose,
  onSave,
}: CharacterAnchorModalProps) {
  const [assetId, setAssetId] = useState<string>("");
  const [name, setName] = useState<string>("");
  const [roleInScript, setRoleInScript] = useState<string>("");
  const [profile, setProfile] = useState<CharacterAnchorProfile>(() => createBlankAnchorProfile("init"));
  const [isPrimaryAnchor, setIsPrimaryAnchor] = useState<boolean>(true);
  const [customVisualDesc, setCustomVisualDesc] = useState<string>("");
  const [refPhotoDataUrl, setRefPhotoDataUrl] = useState<string>("");
  const [library, setLibrary] = useState<SavedCharacterAnchor[]>([]);
  const [libraryMsg, setLibraryMsg] = useState<string>("");
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setLibrary(loadSavedCharacterAnchors());
    setLibraryMsg("");

    if (initialAsset) {
      setAssetId(initialAsset.id);
      setName(initialAsset.name || "");
      setRoleInScript(initialAsset.roleInScript || "");
      setProfile(inferDefaultAnchorProfile(initialAsset));
      setIsPrimaryAnchor(initialAsset.isAnchor !== false);
      setCustomVisualDesc(initialAsset.visualDesc || "");
      setRefPhotoDataUrl(getSelectedAssetImage(initialAsset) || "");
    } else {
      const freshId = uid();
      setAssetId(freshId);
      setName("");
      setRoleInScript("");
      setProfile(createBlankAnchorProfile(freshId));
      setIsPrimaryAnchor(true);
      setCustomVisualDesc("");
      setRefPhotoDataUrl("");
    }
  }, [open, initialAsset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const autoVisualDesc = useMemo(
    () => buildAnchorVisualDescription(name.trim() || "Karakter Tetap", profile),
    [name, profile],
  );

  if (!open) return null;

  const patchProfile = (patch: Partial<CharacterAnchorProfile>) => {
    setProfile((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = CHARACTER_ANCHOR_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setProfile({ ...preset.profile });
    if (!name.trim() || PRESET_DEFAULT_NAMES.has(name.trim().toLowerCase())) {
      setName(preset.defaultName);
      setRoleInScript(preset.defaultRoleText);
    }
    setCustomVisualDesc("");
  };

  const handleLoadFromLibrary = (item: SavedCharacterAnchor) => {
    setName(item.name);
    setRoleInScript(item.roleInScript);
    setProfile({ ...item.profile });
    setCustomVisualDesc(item.visualDesc || "");
    if (item.previewDataUrl) setRefPhotoDataUrl(item.previewDataUrl);
    setLibraryMsg(`Memuat "${item.name}" dari Pustaka Karakter Tetap.`);
  };

  const handleDeleteFromLibrary = (anchorId: string) => {
    const next = deleteSavedCharacterAnchor(anchorId);
    setLibrary(next);
    setLibraryMsg("Karakter dihapus dari Pustaka Karakter Tetap.");
  };

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const raw = await fileToDataUrl(file);
      const compressed = await compressImageForStorage(raw, { maxSide: 1024, quality: 0.86 });
      setRefPhotoDataUrl(compressed);
      setLibraryMsg("Foto referensi wajah & kostum terpasang untuk Google Flow Ingredients.");
    } catch (err) {
      setLibraryMsg(`Gagal membaca gambar: ${(err as Error).message}`);
    }
  };

  const handleSaveToLibrary = () => {
    const cleanName = name.trim() || "Karakter Tetap";
    const next = saveCharacterAnchorToLibrary({
      id: `lib_${Date.now()}`,
      name: cleanName,
      roleInScript: roleInScript.trim() || `${cleanName} (Karakter Tetap)`,
      profile: { ...profile },
      visualDesc: customVisualDesc.trim() || autoVisualDesc,
      previewDataUrl: refPhotoDataUrl || undefined,
      updatedAt: Date.now(),
    });
    setLibrary(next);
    setLibraryMsg(`"${cleanName}" tersimpan ke Pustaka Karakter Tetap dan siap dipakai lintas episode.`);
  };

  const handleRandomizeAppearance = () => {
    setProfile((prev) => randomizeAnchorProfile(prev));
    setCustomVisualDesc("");
    setLibraryMsg("Detail penampilan diacak (usia, warna pakaian, rambut, aksesori, properti).");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim() || "Karakter Tetap";
    onSave({
      id: assetId || uid(),
      name: cleanName,
      roleInScript: roleInScript.trim() || `${cleanName} (Karakter Tetap)`,
      profile: { ...profile },
      isPrimaryAnchor,
      previewDataUrl: refPhotoDataUrl || undefined,
      visualDesc: customVisualDesc.trim() || autoVisualDesc,
    });
  };

  const isShadow = profile.role === "shadow" || profile.skinTone === "shadow";
  const effectiveVisualDesc = customVisualDesc.trim() || autoVisualDesc;

  return (
    <div
      className="modalBackdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="anchorModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modalDialog anchorModalDialog">
        <div className="modalHeader">
          <div>
            <h2 id="anchorModalTitle">
              {initialAsset ? `Edit Karakter Tetap: ${initialAsset.name}` : "Buat Karakter Tetap (Google Flow)"}
            </h2>
            <p className="fieldHint" style={{ margin: "2px 0 0" }}>
              Kunci identitas wajah, kostum, sifat, dan gestur tokoh agar tetap konsisten di semua segmen Google Flow.
            </p>
          </div>
          <button
            type="button"
            className="btn btnGhost btnSm btnIcon"
            aria-label="Tutup lembar karakter tetap"
            onClick={onClose}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          className="srOnly"
          onChange={(e) => void handleUploadPhoto(e)}
        />

        <form onSubmit={handleSubmit}>
          <div className="modalBody anchorModalBody">
            <div className="anchorBuilderGrid">
              {/* LEFT: Reference Portrait & Live Flow Visual Lock Summary */}
              <div className="anchorPreviewCol">
                <div className="anchorStageWrap" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                  {refPhotoDataUrl ? (
                    <img
                      src={refPhotoDataUrl}
                      alt={`Referensi ${name || "Karakter Tetap"}`}
                      style={{
                        width: "100%",
                        aspectRatio: "3 / 4",
                        objectFit: "cover",
                        borderRadius: 10,
                        border: "1px solid var(--border)",
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        aspectRatio: "3 / 4",
                        borderRadius: 10,
                        border: "1px dashed var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        textAlign: "center",
                        padding: 18,
                        gap: 8,
                        color: "var(--ink-muted)",
                        background: "rgba(255,255,255,0.02)",
                      }}
                    >
                      <SparklesIcon size={22} />
                      <strong style={{ color: "var(--ink)", fontSize: 13 }}>Belum ada foto referensi</strong>
                      <span style={{ fontSize: 12 }}>
                        Unggah potret referensi wajah di sini, atau generate langsung lewat Google Flow (Nano Banana) di Tahap 3 Aset ACC.
                      </span>
                    </div>
                  )}

                  <div className="actionGroup">
                    <button
                      type="button"
                      className="btn btnSm"
                      onClick={() => photoInputRef.current?.click()}
                    >
                      <UploadIcon size={13} />
                      <span>{refPhotoDataUrl ? "Ganti Foto Referensi" : "Unggah Foto Referensi"}</span>
                    </button>
                    {refPhotoDataUrl ? (
                      <button
                        type="button"
                        className="btn btnGhost btnSm"
                        onClick={() => setRefPhotoDataUrl("")}
                      >
                        <TrashIcon size={12} />
                        <span>Lepas</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="anchorDescPreview">
                  <span className="fieldLabel">Kunci Identitas untuk Prompt Flow (EN)</span>
                  <p className="fieldHint mono" style={{ margin: "4px 0 0", fontSize: 11 }}>
                    {effectiveVisualDesc}
                  </p>
                </div>

                <div className="actionGroup" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btnGhost btnSm"
                    onClick={handleRandomizeAppearance}
                    title="Acak kombinasi warna kostum, rambut, aksesori, dan properti"
                  >
                    <RefreshIcon size={13} />
                    <span>Acak Ciri Visual</span>
                  </button>
                  <button type="button" className="btn btnSm" onClick={handleSaveToLibrary}>
                    <SparklesIcon size={13} />
                    <span>Simpan ke Pustaka</span>
                  </button>
                </div>

                {libraryMsg ? (
                  <p className="fieldHint" style={{ margin: "6px 0 0", color: "var(--ok)" }}>
                    {libraryMsg}
                  </p>
                ) : null}
              </div>

              {/* RIGHT: Identity, Living Traits, Wardrobe & Saved Library */}
              <div className="anchorControlsCol">
                {library.length > 0 ? (
                  <div className="anchorSection">
                    <div className="anchorSectionHead">
                      <span className="fieldLabel">Pustaka Karakter Tetap ({library.length})</span>
                      <span className="fieldHint" style={{ margin: 0 }}>
                        Klik untuk pakai ulang lintas episode
                      </span>
                    </div>
                    <div className="anchorLibStrip">
                      {library.map((item) => (
                        <div key={item.id} className="anchorLibChip">
                          <button
                            type="button"
                            className="anchorLibLoadBtn"
                            onClick={() => handleLoadFromLibrary(item)}
                            title={item.roleInScript}
                          >
                            {item.previewDataUrl ? (
                              <img src={item.previewDataUrl} alt={item.name} className="anchorLibThumb" />
                            ) : (
                              <span
                                className="anchorLibSwatch"
                                style={{ background: item.profile.shirtColor || "#3b82f6" }}
                              />
                            )}
                            <span>{item.name}</span>
                          </button>
                          <button
                            type="button"
                            className="anchorLibDelBtn"
                            aria-label={`Hapus ${item.name} dari pustaka`}
                            onClick={() => handleDeleteFromLibrary(item.id)}
                          >
                            <TrashIcon size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="anchorSection">
                  <span className="fieldLabel">1. Arketipe Cepat (Opsional)</span>
                  <div className="anchorPresetGrid">
                    {CHARACTER_ANCHOR_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="anchorPresetBtn"
                        onClick={() => handleSelectPreset(preset.id)}
                        title={preset.summary}
                      >
                        <span
                          className="anchorSwatchDot"
                          style={{ background: preset.profile.shirtColor }}
                          aria-hidden="true"
                        />
                        <span>{preset.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="anchorSection">
                  <span className="fieldLabel">2. Identitas &amp; Peran Cerita</span>
                  <div className="anchorFieldGrid2">
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-name">
                        Nama Karakter
                      </label>
                      <input
                        id="anchor-name"
                        className="input inputSm"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Mis. Raka, Nadia, Budi, Wira..."
                        required
                      />
                    </div>
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-role">
                        Peran di Cerita
                      </label>
                      <select
                        id="anchor-role"
                        className="select inputSm"
                        value={profile.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as CharacterAnchorRole;
                          patchProfile(
                            nextRole === "shadow"
                              ? { role: "shadow", gender: "entity", skinTone: "shadow", hairStyle: "shadow", jacketStyle: "cloak" }
                              : { role: nextRole, gender: profile.gender === "entity" ? "male" : profile.gender, skinTone: profile.skinTone === "shadow" ? "warm" : profile.skinTone, hairStyle: profile.hairStyle === "shadow" ? "swept" : profile.hairStyle },
                          );
                        }}
                      >
                        <option value="protagonist">Tokoh Utama (Protagonis)</option>
                        <option value="supporting">Pendamping / Host / Narasumber</option>
                        <option value="antagonist">Antagonis / Lawan</option>
                        <option value="shadow">Entitas Bayangan / Horor</option>
                      </select>
                    </div>
                  </div>

                  <div className="fieldGroup">
                    <label className="fieldLabel" htmlFor="anchor-role-desc">
                      Ringkasan Peran di Naskah
                    </label>
                    <input
                      id="anchor-role-desc"
                      className="input inputSm"
                      value={roleInScript}
                      onChange={(e) => setRoleInScript(e.target.value)}
                      placeholder="Mis. Host sains antusias yang menjelaskan eksperimen di laboratorium"
                    />
                  </div>
                </div>

                <div className="anchorSection">
                  <span className="fieldLabel">3. Ciri Fisik &amp; Kostum Terkunci</span>
                  <div className="anchorFieldGrid3">
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-gender">
                        Gender
                      </label>
                      <select
                        id="anchor-gender"
                        className="select inputSm"
                        value={profile.gender}
                        disabled={isShadow}
                        onChange={(e) => {
                          const g = e.target.value as CharacterAnchorGender;
                          patchProfile({
                            gender: g,
                            voiceId: g === "female" ? "id-ID-GadisNeural" : "id-ID-ArdiNeural",
                          });
                        }}
                      >
                        <option value="male">Pria</option>
                        <option value="female">Wanita</option>
                        <option value="entity">Entitas</option>
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-age">
                        Kelompok Usia
                      </label>
                      <select
                        id="anchor-age"
                        className="select inputSm"
                        value={profile.ageGroup}
                        disabled={isShadow}
                        onChange={(e) => patchProfile({ ageGroup: e.target.value as CharacterAnchorAge })}
                      >
                        <option value="young">Muda (18-27)</option>
                        <option value="adult">Dewasa (28-45)</option>
                        <option value="elder">Tua / Sesepuh (55+)</option>
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-build">
                        Postur Tubuh
                      </label>
                      <select
                        id="anchor-build"
                        className="select inputSm"
                        value={profile.bodyBuild || "standard"}
                        onChange={(e) => patchProfile({ bodyBuild: e.target.value as CharacterAnchorBodyBuild })}
                      >
                        {ANCHOR_BODY_BUILD_OPTIONS.map((b) => (
                          <option key={b.value} value={b.value}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="anchorFieldGrid3">
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-skin">
                        Warna Kulit
                      </label>
                      <select
                        id="anchor-skin"
                        className="select inputSm"
                        value={profile.skinTone}
                        onChange={(e) => patchProfile({ skinTone: e.target.value as CharacterAnchorSkin })}
                      >
                        {ANCHOR_SKIN_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-hair">
                        Gaya Rambut
                      </label>
                      <select
                        id="anchor-hair"
                        className="select inputSm"
                        value={profile.hairStyle}
                        disabled={isShadow}
                        onChange={(e) => patchProfile({ hairStyle: e.target.value as CharacterAnchorHairStyle })}
                      >
                        {ANCHOR_HAIR_OPTIONS.map((h) => (
                          <option key={h.value} value={h.value}>
                            {h.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-jacket">
                        Model Pakaian
                      </label>
                      <select
                        id="anchor-jacket"
                        className="select inputSm"
                        value={profile.jacketStyle}
                        onChange={(e) => patchProfile({ jacketStyle: e.target.value as CharacterAnchorJacket })}
                      >
                        {ANCHOR_JACKET_OPTIONS.map((j) => (
                          <option key={j.value} value={j.value}>
                            {j.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="anchorFieldGrid3">
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-acc">
                        Aksesori
                      </label>
                      <select
                        id="anchor-acc"
                        className="select inputSm"
                        value={profile.accessory || "none"}
                        onChange={(e) => patchProfile({ accessory: e.target.value as CharacterAnchorAccessory })}
                      >
                        {ANCHOR_ACCESSORY_OPTIONS.map((a) => (
                          <option key={a.value} value={a.value}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-prop">
                        Properti Khas
                      </label>
                      <select
                        id="anchor-prop"
                        className="select inputSm"
                        value={profile.signatureProp || "none"}
                        onChange={(e) => patchProfile({ signatureProp: e.target.value as CharacterAnchorProp })}
                      >
                        {ANCHOR_PROP_OPTIONS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-shirt-col">
                        Warna Baju / Rambut
                      </label>
                      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <input
                          id="anchor-shirt-col"
                          type="color"
                          value={profile.shirtColor}
                          onChange={(e) => patchProfile({ shirtColor: e.target.value })}
                          title="Warna baju / jaket"
                          style={{ width: 34, height: 30, padding: 2, borderRadius: 6 }}
                        />
                        <input
                          type="color"
                          value={profile.pantsColor}
                          onChange={(e) => patchProfile({ pantsColor: e.target.value })}
                          title="Warna celana"
                          style={{ width: 34, height: 30, padding: 2, borderRadius: 6 }}
                        />
                        <input
                          type="color"
                          value={profile.hairColor}
                          onChange={(e) => patchProfile({ hairColor: e.target.value })}
                          title="Warna rambut"
                          style={{ width: 34, height: 30, padding: 2, borderRadius: 6 }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="anchorSection">
                  <span className="fieldLabel">4. Sifat &amp; Akting Hidup (Masuk ke Naskah &amp; Sutradara Veo)</span>
                  <div className="anchorFieldGrid2">
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-personality">
                        Sifat / Kepribadian
                      </label>
                      <input
                        id="anchor-personality"
                        className="input inputSm"
                        value={profile.personality || ""}
                        onChange={(e) => patchProfile({ personality: e.target.value })}
                        placeholder="Mis. penasaran, analitis, gampang kaget, tegas"
                      />
                    </div>
                    <div className="fieldGroup">
                      <label className="fieldLabel" htmlFor="anchor-speech">
                        Gaya Bicara
                      </label>
                      <input
                        id="anchor-speech"
                        className="input inputSm"
                        value={profile.speechStyle || ""}
                        onChange={(e) => patchProfile({ speechStyle: e.target.value })}
                        placeholder="Mis. cepat ceplas-ceplos, tenang berwibawa"
                      />
                    </div>
                  </div>

                  <div className="fieldGroup">
                    <label className="fieldLabel" htmlFor="anchor-gestures">
                      Gestur &amp; Bahasa Tubuh Khas
                    </label>
                    <input
                      id="anchor-gestures"
                      className="input inputSm"
                      value={profile.signatureGestures || ""}
                      onChange={(e) => patchProfile({ signatureGestures: e.target.value })}
                      placeholder="Mis. mengangkat satu alis saat menjelaskan, merapikan kacamata saat gugup"
                    />
                  </div>

                  <div className="fieldGroup">
                    <label className="fieldLabel" htmlFor="anchor-notes">
                      Ciri Visual Pembeda (Opsional, Bahasa Inggris)
                    </label>
                    <input
                      id="anchor-notes"
                      className="input inputSm"
                      value={profile.distinctiveNotes || ""}
                      onChange={(e) => patchProfile({ distinctiveNotes: e.target.value })}
                      placeholder="Mis. small scar above left eyebrow, silver wristwatch, rolled-up sleeves"
                    />
                  </div>

                  <div className="fieldGroup">
                    <label className="fieldLabel" htmlFor="anchor-custom-visual">
                      Override Deskripsi Visual Lengkap (Opsional, Kosongkan untuk Otomatis)
                    </label>
                    <textarea
                      id="anchor-custom-visual"
                      className="textarea"
                      rows={2}
                      value={customVisualDesc}
                      onChange={(e) => setCustomVisualDesc(e.target.value)}
                      placeholder={autoVisualDesc}
                    />
                  </div>

                  <label className="inlineControl" style={{ cursor: "pointer", marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={isPrimaryAnchor}
                      onChange={(e) => setIsPrimaryAnchor(e.target.checked)}
                    />
                    <span className="fieldLabel">
                      Kunci sebagai Karakter Anchor Utama (selalu di slot referensi #1 Google Flow)
                    </span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="modalFooter">
            <button type="button" className="btn btnGhost btnSm" onClick={onClose}>
              Batal
            </button>
            <button type="submit" className="btn btnPrimary btnSm">
              <CheckIcon size={14} />
              <span>Simpan Karakter Tetap</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
