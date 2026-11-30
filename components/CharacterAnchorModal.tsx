"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  CharacterAnchorAccessory,
  CharacterAnchorAge,
  CharacterAnchorBodyBuild,
  CharacterAnchorGender,
  CharacterAnchorHairStyle,
  CharacterAnchorJacket,
  CharacterAnchorModelStyle,
  CharacterAnchorProfile,
  CharacterAnchorProp,
  CharacterAnchorRole,
  CharacterAnchorSkin,
  StoryAsset,
} from "@/lib/types";
import { uid } from "@/lib/presets";
import {
  ANCHOR_ACCESSORY_OPTIONS,
  ANCHOR_BODY_BUILD_OPTIONS,
  ANCHOR_HAIR_OPTIONS,
  ANCHOR_JACKET_OPTIONS,
  ANCHOR_MODEL_STYLE_OPTIONS,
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
import {
  createCharacterPreviewStage,
  type CharacterPreviewController,
} from "@/lib/story3dRuntime";
import { CheckIcon, CloseIcon, RefreshIcon, SparklesIcon, TrashIcon } from "./Icons";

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

const PREVIEW_EMOTIONS = [
  { id: "neutral", label: "Netral" },
  { id: "curious", label: "Penasaran" },
  { id: "shock", label: "Kaget" },
  { id: "fear", label: "Takut" },
  { id: "happy", label: "Senyum" },
  { id: "menace", label: "Tegang" },
] as const;

const VOICE_PITCH_OPTIONS = [
  { value: "-22Hz", label: "Sangat Berat (-22Hz)" },
  { value: "-16Hz", label: "Berat / Sesepuh (-16Hz)" },
  { value: "-8Hz", label: "Rendah Dewasa (-8Hz)" },
  { value: "-2Hz", label: "Natural Pria (-2Hz)" },
  { value: "+0Hz", label: "Natural Standar (0Hz)" },
  { value: "+3Hz", label: "Ringan / Cerah (+3Hz)" },
];

const VOICE_RATE_OPTIONS = [
  { value: "-6%", label: "Pelan (-6%)" },
  { value: "+0%", label: "Normal (0%)" },
  { value: "+4%", label: "Sedikit Cepat (+4%)" },
  { value: "+8%", label: "Lincah (+8%)" },
  { value: "+12%", label: "Tegas Cepat (+12%)" },
];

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
  const [capturedPreview, setCapturedPreview] = useState<string>("");
  const [library, setLibrary] = useState<SavedCharacterAnchor[]>([]);
  const [libraryMsg, setLibraryMsg] = useState<string>("");

  const [previewEmotion, setPreviewEmotion] = useState<string>("neutral");
  const [previewTalking, setPreviewTalking] = useState<boolean>(false);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [manualYaw, setManualYaw] = useState<number>(0.18);
  const [stageError, setStageError] = useState<string>("");
  const [stageReady, setStageReady] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCtrlRef = useRef<CharacterPreviewController | null>(null);
  const draggingRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const previewOptsRef = useRef({
    emotion: previewEmotion,
    prop: profile.signatureProp || "none",
    talking: previewTalking,
    autoRotate,
    manualYaw,
  });
  previewOptsRef.current = {
    emotion: previewEmotion,
    prop: profile.signatureProp || "none",
    talking: previewTalking,
    autoRotate,
    manualYaw,
  };

  // Hydrate editor whenever modal opens or target asset changes
  useEffect(() => {
    if (!open) return;
    setLibrary(loadSavedCharacterAnchors());
    setLibraryMsg("");
    setStageError("");
    setPreviewEmotion("neutral");
    setPreviewTalking(false);
    setAutoRotate(true);
    setManualYaw(0.18);

    if (initialAsset) {
      setAssetId(initialAsset.id);
      setName(initialAsset.name || "");
      setRoleInScript(initialAsset.roleInScript || "");
      setProfile(inferDefaultAnchorProfile(initialAsset));
      setIsPrimaryAnchor(initialAsset.isAnchor !== false);
      // Always preserve the character's unique script visualDesc instead of wiping it with a hardcoded 3D template
      setCustomVisualDesc(initialAsset.visualDesc || "");
      setCapturedPreview("");
    } else {
      const freshId = uid();
      setAssetId(freshId);
      setName("");
      setRoleInScript("");
      setProfile(createBlankAnchorProfile(freshId));
      setIsPrimaryAnchor(true);
      setCustomVisualDesc("");
      setCapturedPreview("");
    }
  }, [open, initialAsset]);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Build Story3D-compatible preview config object
  const previewCharCfg = useMemo(
    () => ({
      id: assetId || "preview_anchor",
      name: name.trim() || "Karakter Anchor",
      role: profile.role,
      gender: profile.gender,
      ageGroup: profile.ageGroup,
      scale: profile.scale,
      skinTone: profile.skinTone,
      hairStyle: profile.hairStyle,
      hairColor: profile.hairColor,
      shirtColor: profile.shirtColor,
      pantsColor: profile.pantsColor,
      jacketStyle: profile.jacketStyle,
      modelStyle: profile.modelStyle || "stylized",
      bodyBuild: profile.bodyBuild || "standard",
      accessory: profile.accessory || "none",
    }),
    [assetId, name, profile],
  );

  // Mount Three.js preview turntable while modal is open
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let rafId = 0;

    const mount = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        const threeMod = await import("three");
        if (disposed || !canvasRef.current) return;
        const ctrl = createCharacterPreviewStage(threeMod, {
          canvas: canvasRef.current,
          charCfg: previewCharCfg,
          emotion: previewOptsRef.current.emotion,
          prop: previewOptsRef.current.prop,
          talking: previewOptsRef.current.talking,
        });
        previewCtrlRef.current = ctrl;
        setStageReady(true);
        setStageError("");

        const t0 = performance.now();
        const loop = (now: number) => {
          if (disposed || !previewCtrlRef.current) return;
          const t = (now - t0) / 1000;
          const opts = previewOptsRef.current;
          const yaw = opts.autoRotate ? Math.sin(t * 0.65) * 0.48 : opts.manualYaw;
          previewCtrlRef.current.renderFrame(t, {
            emotion: opts.emotion,
            prop: opts.prop,
            talking: opts.talking,
            yaw,
          });
          rafId = requestAnimationFrame(loop);
        };
        rafId = requestAnimationFrame(loop);
      } catch (err) {
        if (!disposed) {
          setStageError(`Pratinjau WebGL 3D tidak tersedia (${(err as Error).message}). Pengaturan karakter tetap bisa disimpan.`);
        }
      }
    };

    void mount();

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (previewCtrlRef.current) {
        previewCtrlRef.current.dispose();
        previewCtrlRef.current = null;
      }
      setStageReady(false);
    };
    // Intentionally mounted once per modal open; mesh updates use ctrl.rebuild() below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Rebuild 3D character mesh live whenever appearance settings change
  useEffect(() => {
    if (!open || !previewCtrlRef.current) return;
    previewCtrlRef.current.rebuild(previewCharCfg, profile.signatureProp || "none");
  }, [open, previewCharCfg, profile.signatureProp]);

  const autoVisualDesc = useMemo(
    () => buildAnchorVisualDescription(name.trim() || "Karakter Anchor", profile),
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
    if (item.previewDataUrl) setCapturedPreview(item.previewDataUrl);
    setLibraryMsg(`Memuat "${item.name}" dari Pustaka Anchor.`);
  };

  const handleDeleteFromLibrary = (anchorId: string) => {
    const next = deleteSavedCharacterAnchor(anchorId);
    setLibrary(next);
    setLibraryMsg("Karakter dihapus dari Pustaka Anchor.");
  };

  const handleCapturePortrait = (): string => {
    if (!previewCtrlRef.current) return capturedPreview;
    const dataUrl = previewCtrlRef.current.capturePortraitDataUrl();
    if (dataUrl) {
      setCapturedPreview(dataUrl);
      setLibraryMsg("Foto referensi 3D berhasil ditangkap (0 kredit) dan siap dipasang.");
    }
    return dataUrl;
  };

  const handleSaveToLibrary = () => {
    const cleanName = name.trim() || "Karakter Anchor";
    const next = saveCharacterAnchorToLibrary({
      id: `lib_${Date.now()}`,
      name: cleanName,
      roleInScript: roleInScript.trim() || `${cleanName} (Karakter Anchor)`,
      profile: { ...profile },
      visualDesc: customVisualDesc.trim() || autoVisualDesc,
      previewDataUrl: capturedPreview || undefined,
      updatedAt: Date.now(),
    });
    setLibrary(next);
    setLibraryMsg(`"${cleanName}" tersimpan ke Pustaka Anchor dan bisa dipakai ulang di proyek lain.`);
  };

  const handleRandomizeAppearance = () => {
    setProfile((prev) => randomizeAnchorProfile(prev));
    setCustomVisualDesc("");
    setLibraryMsg("Tampilan 3D diacak secara unik (proporsi, warna, rambut, aksesori, & gaya pakaian).");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim() || "Karakter Anchor";
    onSave({
      id: assetId || uid(),
      name: cleanName,
      roleInScript: roleInScript.trim() || `${cleanName} (Karakter Anchor)`,
      profile: { ...profile },
      isPrimaryAnchor,
      // Only attach 3D mannequin snapshot if the user explicitly captured it — never overwrite AI character portraits!
      previewDataUrl: capturedPreview || undefined,
      visualDesc: customVisualDesc.trim() || autoVisualDesc,
    });
  };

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
              {initialAsset ? `Edit Karakter Anchor: ${initialAsset.name}` : "Buat Karakter Anchor (3D & Storyboard)"}
            </h2>
            <p className="fieldHint" style={{ margin: "2px 0 0" }}>
              Kunci identitas unik, sifat, gaya bicara, pakaian, dan suara tokoh tanpa template kaku agar konsisten di seluruh adegan.
            </p>
          </div>
          <button
            type="button"
            className="btn btnGhost btnSm btnIcon"
            aria-label="Tutup pembuat karakter anchor"
            onClick={onClose}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modalBody anchorModalBody">
            <div className="anchorBuilderGrid">
              {/* LEFT: Live 3D WYSIWYG Preview Stage */}
              <div className="anchorPreviewCol">
                <div className="anchorStageWrap">
                  <canvas
                    ref={canvasRef}
                    width={420}
                    height={560}
                    className="anchorStageCanvas"
                    onPointerDown={(e) => {
                      draggingRef.current = { active: true, lastX: e.clientX };
                      setAutoRotate(false);
                      (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (!draggingRef.current.active) return;
                      const dx = e.clientX - draggingRef.current.lastX;
                      draggingRef.current.lastX = e.clientX;
                      setManualYaw((y) => y + dx * 0.012);
                    }}
                    onPointerUp={(e) => {
                      draggingRef.current.active = false;
                      try {
                        (e.currentTarget as HTMLCanvasElement).releasePointerCapture(e.pointerId);
                      } catch {
                        // ignore
                      }
                    }}
                  />
                  <div className="anchorStageBadge mono">
                    {isPrimaryAnchor ? "ANCHOR" : "TOKOH 3D"} · {(profile.modelStyle || "stylized").toUpperCase()} · {profile.scale.toFixed(2)}x
                  </div>
                  {stageError ? <div className="anchorStageFallback">{stageError}</div> : null}
                </div>

                <div className="anchorStageControls">
                  <div className="actionGroup">
                    <button
                      type="button"
                      className={`btn btnSm ${autoRotate ? "btnPrimary" : ""}`}
                      onClick={() => setAutoRotate((v) => !v)}
                    >
                      {autoRotate ? "Putar Otomatis: Aktif" : "Putar Otomatis: Mati"}
                    </button>
                    <button
                      type="button"
                      className="btn btnSm"
                      onClick={() => {
                        setAutoRotate(false);
                        setManualYaw(0.14);
                      }}
                    >
                      <RefreshIcon size={13} />
                      <span>Hadap Depan</span>
                    </button>
                    <button
                      type="button"
                      className="btn btnSm"
                      onClick={handleRandomizeAppearance}
                      title="Acak kombinasi wajah, proporsi, rambut, baju, warna, dan aksesori 3D agar tidak sama dengan karakter lain"
                    >
                      <SparklesIcon size={13} />
                      <span>Acak Tampilan Unik</span>
                    </button>
                    <button
                      type="button"
                      className={`btn btnSm ${previewTalking ? "btnOk" : ""}`}
                      onClick={() => setPreviewTalking((v) => !v)}
                    >
                      {previewTalking ? "Uji Lip-Sync: Aktif" : "Uji Lip-Sync"}
                    </button>
                  </div>

                  <div className="anchorEmotionRow" role="group" aria-label="Uji ekspresi wajah 3D">
                    {PREVIEW_EMOTIONS.map((em) => (
                      <button
                        key={em.id}
                        type="button"
                        className={`anchorChipBtn ${previewEmotion === em.id ? "isActive" : ""}`}
                        onClick={() => setPreviewEmotion(em.id)}
                      >
                        {em.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="btn btnSm"
                    disabled={!stageReady}
                    onClick={handleCapturePortrait}
                    style={{ width: "100%", justifyContent: "center" }}
                  >
                    <SparklesIcon size={13} />
                    <span>Opsional: Tangkap Foto Pratinjau 3D (0 Kredit)</span>
                  </button>

                  {capturedPreview ? (
                    <div className="anchorCaptureStrip">
                      <img src={capturedPreview} alt="Foto referensi 3D tertangkap" className="anchorCaptureThumb" />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong style={{ fontSize: 12, display: "block" }}>Foto Pratinjau 3D Siap</strong>
                        <span className="fieldHint">Akan dipasang ke kartu aset saat disimpan.</span>
                      </div>
                      <button
                        type="button"
                        className="btn btnGhost btnSm"
                        onClick={() => setCapturedPreview("")}
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <p className="fieldHint" style={{ margin: 0 }}>
                      Biarkan kosong agar potret karakter unik di-generate AI di Tahap 2 sesuai deskripsi naskah (tidak otomatis diganti manekin 3D).
                    </p>
                  )}
                </div>
              </div>

              {/* RIGHT: Anchor Identity & Customization Form */}
              <div className="anchorFormCol">
                {/* Optional Starter Presets (collapsed by default to avoid repetitive clone characters) */}
                <details className="subtleDetails">
                  <summary>Template Dasar Opsional (Buka jika butuh referensi cepat)</summary>
                  <div className="subtleDetailsBody">
                    <div className="anchorPresetGrid">
                      {CHARACTER_ANCHOR_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className="anchorPresetBtn"
                          onClick={() => handleSelectPreset(preset.id)}
                          title={preset.summary}
                        >
                          <strong>{preset.label}</strong>
                          <span>{preset.defaultName}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </details>

                {/* Cross-Project Saved Library */}
                {library.length > 0 ? (
                  <div className="anchorSection">
                    <span className="fieldLabel">Pustaka Karakter Anchor Tersimpan ({library.length})</span>
                    <div className="anchorLibRow">
                      {library.map((item) => (
                        <div key={item.id} className="anchorLibChip">
                          <button
                            type="button"
                            className="anchorLibLoadBtn"
                            onClick={() => handleLoadFromLibrary(item)}
                            title={`Muat karakter ${item.name}`}
                          >
                            {item.previewDataUrl ? (
                              <img src={item.previewDataUrl} alt={item.name} className="anchorLibThumb" />
                            ) : null}
                            <span>{item.name}</span>
                          </button>
                          <button
                            type="button"
                            className="anchorLibDelBtn"
                            aria-label={`Hapus ${item.name} dari pustaka`}
                            onClick={() => handleDeleteFromLibrary(item.id)}
                          >
                            <TrashIcon size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {libraryMsg ? (
                  <div className="alertBox" data-tone="ok" role="status" style={{ padding: "8px 10px", fontSize: 12 }}>
                    {libraryMsg}
                  </div>
                ) : null}

                {/* Core Identity */}
                <div className="anchorSection">
                  <span className="fieldLabel">2. Identitas &amp; Kunci Anchor</span>
                  <div className="anchorFieldGrid2">
                    <label className="anchorField">
                      <span className="fieldHint">Nama Karakter</span>
                      <input
                        className="input inputSm"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Mis. Raka, Sari, Pak Tarno"
                        required
                      />
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Peran di Cerita</span>
                      <select
                        className="select inputSm"
                        value={profile.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as CharacterAnchorRole;
                          if (nextRole === "shadow") {
                            patchProfile({
                              role: "shadow",
                              gender: "entity",
                              skinTone: "shadow",
                              hairStyle: "shadow",
                              jacketStyle: "cloak",
                              shirtColor: "#050608",
                              hairColor: "#050608",
                              voicePitch: "-22Hz",
                            });
                          } else {
                            patchProfile({
                              role: nextRole,
                              gender: profile.gender === "entity" ? "male" : profile.gender,
                              skinTone: profile.skinTone === "shadow" ? "warm" : profile.skinTone,
                              hairStyle: profile.hairStyle === "shadow" ? "swept" : profile.hairStyle,
                              jacketStyle: profile.jacketStyle === "cloak" ? "denim" : profile.jacketStyle,
                            });
                          }
                        }}
                      >
                        <option value="protagonist">Protagonis (Tokoh Utama)</option>
                        <option value="antagonist">Antagonis / Lawan</option>
                        <option value="supporting">Pendukung</option>
                        <option value="shadow">Entitas Bayangan</option>
                      </select>
                    </label>
                  </div>

                  <label className="anchorField">
                    <span className="fieldHint">Ringkasan Peran di Naskah (ID)</span>
                    <input
                      className="input inputSm"
                      value={roleInScript}
                      onChange={(e) => setRoleInScript(e.target.value)}
                      placeholder="Mis. Tokoh utama pemuda berjaket denim yang masuk kios pangkas"
                    />
                  </label>

                  <label className="anchorCheckboxRow">
                    <input
                      type="checkbox"
                      checked={isPrimaryAnchor}
                      onChange={(e) => setIsPrimaryAnchor(e.target.checked)}
                    />
                    <span>
                      <strong>Kunci sebagai Karakter Anchor Utama</strong> (diprioritaskan di slot referensi #1 Storyboard 2D dan jadi pemeran utama Story3D)
                    </span>
                  </label>
                </div>

                {/* Body, Model Style, Skin, Hair, Outfit */}
                <div className="anchorSection">
                  <span className="fieldLabel">3. Gaya Model 3D, Proporsi &amp; Penampilan</span>
                  <div className="anchorField">
                    <span className="fieldHint">Gaya Model 3D (Low-Poly, Voxel, Toon, Clay, Noir, Stylized)</span>
                    <div className="anchorStyleGrid" role="group" aria-label="Pilih gaya model 3D">
                      {ANCHOR_MODEL_STYLE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`anchorStyleBtn ${(profile.modelStyle || "stylized") === opt.value ? "isActive" : ""}`}
                          aria-pressed={(profile.modelStyle || "stylized") === opt.value}
                          onClick={() => patchProfile({ modelStyle: opt.value as CharacterAnchorModelStyle })}
                          title={opt.hint}
                        >
                          <strong>{opt.label}</strong>
                          <span>{opt.hint}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="anchorFieldGrid2">
                    <label className="anchorField">
                      <span className="fieldHint">Proporsi Tubuh</span>
                      <select
                        className="select inputSm"
                        value={profile.bodyBuild || "standard"}
                        onChange={(e) => patchProfile({ bodyBuild: e.target.value as CharacterAnchorBodyBuild })}
                      >
                        {ANCHOR_BODY_BUILD_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Aksesori Kepala / Leher 3D</span>
                      <select
                        className="select inputSm"
                        value={profile.accessory || "none"}
                        onChange={(e) => patchProfile({ accessory: e.target.value as CharacterAnchorAccessory })}
                      >
                        {ANCHOR_ACCESSORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="anchorFieldGrid3">
                    <label className="anchorField">
                      <span className="fieldHint">Gender</span>
                      <select
                        className="select inputSm"
                        value={profile.gender}
                        onChange={(e) => {
                          const g = e.target.value as CharacterAnchorGender;
                          patchProfile({
                            gender: g,
                            voiceId: g === "female" ? "id-ID-GadisNeural" : "id-ID-ArdiNeural",
                            scale: g === "female" ? 0.95 : g === "entity" ? 1.07 : 1.0,
                          });
                        }}
                      >
                        <option value="male">Pria</option>
                        <option value="female">Wanita</option>
                        <option value="entity">Entitas</option>
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Usia</span>
                      <select
                        className="select inputSm"
                        value={profile.ageGroup}
                        onChange={(e) => patchProfile({ ageGroup: e.target.value as CharacterAnchorAge })}
                      >
                        <option value="young">Muda</option>
                        <option value="adult">Dewasa</option>
                        <option value="elder">Berusia / Sesepuh</option>
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Skala Tinggi ({profile.scale.toFixed(2)}x)</span>
                      <input
                        type="range"
                        min={0.88}
                        max={1.14}
                        step={0.01}
                        value={profile.scale}
                        onChange={(e) => patchProfile({ scale: Number(e.target.value) })}
                      />
                    </label>
                  </div>

                  <div className="anchorField">
                    <span className="fieldHint">Warna Kulit</span>
                    <div className="anchorSwatchRow" role="group" aria-label="Pilih warna kulit">
                      {ANCHOR_SKIN_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`anchorSwatchBtn ${profile.skinTone === opt.value ? "isActive" : ""}`}
                          aria-pressed={profile.skinTone === opt.value}
                          onClick={() => patchProfile({ skinTone: opt.value as CharacterAnchorSkin })}
                        >
                          <span className="anchorSwatchDot" style={{ backgroundColor: opt.swatch }} />
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="anchorFieldGrid2">
                    <label className="anchorField">
                      <span className="fieldHint">Gaya Rambut</span>
                      <select
                        className="select inputSm"
                        value={profile.hairStyle}
                        onChange={(e) => patchProfile({ hairStyle: e.target.value as CharacterAnchorHairStyle })}
                      >
                        {ANCHOR_HAIR_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Model Pakaian</span>
                      <select
                        className="select inputSm"
                        value={profile.jacketStyle}
                        onChange={(e) => patchProfile({ jacketStyle: e.target.value as CharacterAnchorJacket })}
                      >
                        {ANCHOR_JACKET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="anchorFieldGrid3">
                    <label className="anchorColorField">
                      <span className="fieldHint">Warna Rambut</span>
                      <div className="anchorColorRow">
                        <input
                          type="color"
                          value={profile.hairColor}
                          onChange={(e) => patchProfile({ hairColor: e.target.value })}
                          aria-label="Warna rambut"
                        />
                        <span className="mono">{profile.hairColor}</span>
                      </div>
                    </label>
                    <label className="anchorColorField">
                      <span className="fieldHint">Warna Baju / Jaket</span>
                      <div className="anchorColorRow">
                        <input
                          type="color"
                          value={profile.shirtColor}
                          onChange={(e) => patchProfile({ shirtColor: e.target.value })}
                          aria-label="Warna baju"
                        />
                        <span className="mono">{profile.shirtColor}</span>
                      </div>
                    </label>
                    <label className="anchorColorField">
                      <span className="fieldHint">Warna Celana</span>
                      <div className="anchorColorRow">
                        <input
                          type="color"
                          value={profile.pantsColor}
                          onChange={(e) => patchProfile({ pantsColor: e.target.value })}
                          aria-label="Warna celana"
                        />
                        <span className="mono">{profile.pantsColor}</span>
                      </div>
                    </label>
                  </div>

                  <div className="anchorFieldGrid2">
                    <label className="anchorField">
                      <span className="fieldHint">Properti Khas (opsional)</span>
                      <select
                        className="select inputSm"
                        value={profile.signatureProp || "none"}
                        onChange={(e) => patchProfile({ signatureProp: e.target.value as CharacterAnchorProp })}
                      >
                        {ANCHOR_PROP_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Ciri Khas Visual Tambahan</span>
                      <input
                        className="input inputSm"
                        value={profile.distinctiveNotes || ""}
                        onChange={(e) => patchProfile({ distinctiveNotes: e.target.value })}
                        placeholder="Mis. bekas luka alis, kacamata tipis"
                      />
                    </label>
                  </div>
                </div>

                {/* Living Character Personality & Acting */}
                <div className="anchorSection">
                  <span className="fieldLabel">4. Sifat &amp; Akting (Biar Karakter Hidup)</span>
                  <div className="anchorFieldGrid2">
                    <label className="anchorField">
                      <span className="fieldHint">Sifat / Pembawaan</span>
                      <input
                        className="input inputSm"
                        value={profile.personality || ""}
                        onChange={(e) => patchProfile({ personality: e.target.value })}
                        placeholder="Mis. penasaran, ekspresif, gampang panik"
                      />
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Gaya Bicara Khas</span>
                      <input
                        className="input inputSm"
                        value={profile.speechStyle || ""}
                        onChange={(e) => patchProfile({ speechStyle: e.target.value })}
                        placeholder="Mis. ceplas-ceplos, lugas pakai analogi"
                      />
                    </label>
                  </div>
                  <label className="anchorField">
                    <span className="fieldHint">Gestur &amp; Ekspresi Khas</span>
                    <input
                      className="input inputSm"
                      value={profile.signatureGestures || ""}
                      onChange={(e) => patchProfile({ signatureGestures: e.target.value })}
                      placeholder="Mis. sering angkat alis, menunjuk objek, tatapan datar saat kaget"
                    />
                  </label>
                </div>

                {/* Indonesian Voice Profile */}
                <div className="anchorSection">
                  <span className="fieldLabel">5. Profil Suara Dialog Indonesia (Story3D Lip-Sync)</span>
                  <div className="anchorFieldGrid3">
                    <label className="anchorField">
                      <span className="fieldHint">Suara Neural ID</span>
                      <select
                        className="select inputSm"
                        value={profile.voiceId}
                        onChange={(e) =>
                          patchProfile({ voiceId: e.target.value as "id-ID-ArdiNeural" | "id-ID-GadisNeural" })
                        }
                      >
                        <option value="id-ID-ArdiNeural">Ardi (Pria ID)</option>
                        <option value="id-ID-GadisNeural">Gadis (Wanita ID)</option>
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Nada / Pitch</span>
                      <select
                        className="select inputSm"
                        value={profile.voicePitch}
                        onChange={(e) => patchProfile({ voicePitch: e.target.value })}
                      >
                        {VOICE_PITCH_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="anchorField">
                      <span className="fieldHint">Kecepatan Bicara</span>
                      <select
                        className="select inputSm"
                        value={profile.voiceRate}
                        onChange={(e) => patchProfile({ voiceRate: e.target.value })}
                      >
                        {VOICE_RATE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                <details className="subtleDetails">
                  <summary>Prompt Deskripsi Visual Storyboard (EN · Otomatis Terkunci)</summary>
                  <div className="subtleDetailsBody">
                    <textarea
                      className="textarea"
                      style={{ minHeight: 62, fontSize: 12 }}
                      value={customVisualDesc || autoVisualDesc}
                      onChange={(e) => setCustomVisualDesc(e.target.value)}
                      placeholder={autoVisualDesc}
                    />
                  </div>
                </details>
              </div>
            </div>
          </div>

          <div className="modalFooter anchorModalFooter">
            <button
              type="button"
              className="btn btnSm"
              onClick={handleSaveToLibrary}
              title="Simpan karakter ini ke browser agar bisa dipakai ulang di proyek lain"
            >
              <span>Simpan ke Pustaka Anchor</span>
            </button>
            <div className="actionGroup">
              <button type="button" className="btn btnGhost btnSm" onClick={onClose}>
                Batal
              </button>
              <button type="submit" className="btn btnPrimary btnSm">
                <CheckIcon size={14} />
                <span>Simpan &amp; Pakai di Proyek Ini</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
