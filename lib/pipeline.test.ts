import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { inflateRawSync } from "node:zlib";
import {
  buildUltraSafePolicyFallbackPrompt,
  isFlowPolicyRejectionError,
  sanitizePromptForFlowPolicy,
} from "./policyGuard.ts";
import {
  arcRoleForSegment,
  auditFlowClipPlan,
  buildContinuityBible,
  buildContinuityCast,
  buildFlowDirectorPromptsPrompt,
  buildFlowIngredientsPrompt,
  buildFlowSegmentsSrt,
  buildVoAudioDirections,
  buildVoExtractionPrompt,
  countDistinctLocations,
  chunkKineticSubtitleCues,
  DEFAULT_EDIT_STYLE,
  extractVoForAllSegments,
  extractVoLinesFromSegment,
  inferMicrodramaShotDefaults,
  isSameLocation,
  parseFlowDirectorPromptsResponse,
  parseVoExtractionResponse,
  planMicrodramaMergeTimeline,
  reconcileVoiceCast,
  resolveEditStyle,
  resolveEndCardStyle,
  resolveSubtitleStyle,
  resolveVoAudioMode,
  SHOT_TYPE_CATALOG,
  SHOT_TYPE_LIST,
  shotProgressionHint,
  voBudgetStatus,
  voWordBudget,
  wrapSubtitleLines,
} from "./flowContinuity.ts";
import {
  buildTtsDeliveryInstruction,
  buildWavDataUrlFromPcmBase64,
  defaultTtsVoiceForGenre,
  parsePcmRateFromMime,
  pcm16ToWavBytes,
  TTS_VOICE_CATALOG,
} from "./audioUtils.ts";
import {
  ANCHOR_ACCESSORY_OPTIONS,
  ANCHOR_BODY_BUILD_OPTIONS,
  applyAnchorAssetToList,
  buildAnchorVisualDescription,
  buildLockedIdentityDirective,
  buildScriptCharacterGuide,
  CHARACTER_ANCHOR_PRESETS,
  createBlankAnchorProfile,
  inferDefaultAnchorProfile,
  randomizeAnchorProfile,
  savedAnchorToStoryAsset,
  togglePrimaryAnchor,
} from "./characterAnchor.ts";
import {
  getEmotionEnglishCue,
  getGenreRulebook,
  getGenreSmartDefaults,
  isSecondPersonPovGenre,
  STORY_EMOTION_OPTIONS,
  STORY_GENRE_LIST,
  STORY_GENRES,
} from "./genreRules.ts";
import {
  adaptCharacterDescForMedium,
  canConnect,
  createDefaultNode,
  createEmptyProject,
  createStarterProject,
  detectVisualMedium,
  matchVisualStylePreset,
  VISUAL_STYLE_PRESETS,
} from "./presets.ts";
import {
  autoArrangeNodes,
  buildAss,
  buildSrt,
  composeGoogleFlowPrompt,
  composeSegmentImagePrompt,
  composeSegmentPrompt,
  estimateDialogueSeconds,
  getPrimaryScript,
  getProjectCover,
  selectSegmentReferenceImages,
  updateProjectMeta,
  validateProject,
} from "./validator.ts";
import { buildZip } from "./zip.ts";
import {
  buildCandidateChain,
  classifyAndRankModels,
  CLOUDFLARE_CREATIVE_TEXT_MODELS,
  CLOUDFLARE_FREE_TEXT_MODELS,
  detectBase64ImageMime,
  detectProviderKindFromKey,
  extractWorkersAiText,
  GEMINI_CREATIVE_TEXT_MODELS,
  isImagenModel,
  openAiImageSizeForModel,
  parseCloudflareRestCredentials,
  shouldSwitchModel,
} from "./modelRouter.ts";
import {
  DEFAULT_ANTHROPIC_ID,
  DEFAULT_CLOUDFLARE_ID,
  DEFAULT_EXTENSION_IMAGE_ID,
  DEFAULT_FLOW_EXTENSION_ID,
  DEFAULT_GEMINI_ID,
  DEFAULT_OPENAI_ID,
  defaultProfiles,
  formatImageProviderLabel,
  hasServerImageKeyForKind,
  imageRefStyleForProvider,
  isBrowserExtensionImageKind,
  isStaleBridgeContextError,
  isTrustedExtensionBridgeEvent,
  resolveActiveImageProfileId,
  resolveActiveTextProfileId,
  STALE_BRIDGE_RECOVERY_MESSAGE,
} from "./presets.ts";
import { mergeProjects, projectToSupabaseRow, packProjectForCloud, unpackProjectFromCloud } from "./supabaseSync.ts";
import {
  assetAspectFor,
  auditStoryCoherence,
  buildAssetImagePrompt,
  buildCompleteScriptEndingPrompt,
  buildDynamicActPlan,
  buildExtractAssetsFromScriptPrompt,
  buildFreshIdeaSparkPrompt,
  buildGenerateScriptPrompt,
  buildNextFramePrompt,
  buildQuickEditPrompt,
  buildReviseScriptPrompt,
  buildStoryBlueprintPrompt,
  buildStoryboardMarkdown,
  buildStoryboardZip,
  clampTargetPanels,
  clampTargetSegments,
  composeStoryboardFramePrompt,
  createEmptyStoryboard,
  createStoryboardProject,
  ensureStoryboard,
  extractStorySpineFromScript,
  formatSegmentsToScript,
  getSegmentFrames,
  getStoryboardSegments,
  isScriptIncompleteOrTruncated,
  mergeExtractedWithAnchoredAssets,
  parseExtractedStoryAssets,
  parseFreshIdeaSparkResponse,
  parseNextFrameResponse,
  parseQuickEditResponse,
  parseScriptIntoSegments,
  reindexStoryboardFrames,
  selectFrameReferences,
  trimCandidates,
} from "./storyboard.ts";
import {
  buildAntigravityGeminiHandoff,
  buildFlowConnectorAgentPrompt,
  buildFlowConnectorCliCommand,
  buildFlowConnectorFolderSlug,
  buildFlowConnectorRunnerScript,
  buildOmniAnimationPackZip,
  buildOmniBatchJobsJson,
  buildOmniClipPlans,
  clampOmniDuration,
  extractVideoIndexFromFilename,
  isClipRelayEligibleForPlans,
  matchDownloadedVideoToPlan,
} from "./omniAnimation.ts";
import type { NmcProject, SegmentNodeData, StoryAsset, StoryboardData, StorySegment } from "./types.ts";

// Synthetic test fixture built in test code only (no hardcoded sample in app source)
function makeFixtureProject(): NmcProject {
  const base = createStarterProject("Tes Produksi", {
    aspectRatio: "16:9",
    visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
    premise: "Dua tokoh bertemu di stasiun saat senja.",
    maxSegmentSec: 8,
  });
  const scriptNode = base.nodes.find((n) => n.kind === "script")!;
  const asmNode = base.nodes.find((n) => n.kind === "assembly")!;

  const assetChar = createDefaultNode("asset", 380, 40, 1);
  if (assetChar.data.kind === "asset") {
    assetChar.data.tag = "@TokohA";
    assetChar.data.lockPrompt = "Jaket gelap, tas selempang kanvas";
  }
  const assetLoc = createDefaultNode("asset", 380, 220, 2);
  if (assetLoc.data.kind === "asset") {
    assetLoc.data.tag = "@Stasiun";
    assetLoc.data.category = "location";
    assetLoc.data.lockPrompt = "Peron stasiun senja, lampu kuning hangat";
  }

  const seg1 = createDefaultNode("segment", 760, 40, 1);
  if (seg1.data.kind === "segment") {
    seg1.data = {
      ...seg1.data,
      code: "G01",
      durationSec: 7,
      shotSize: "MS",
      cameraAngle: "Front",
      cameraMotion: "Push-In",
      timelineText: "[0:00-0:07] Tokoh berjalan menyusuri peron.",
      dialogue: "Keretanya sebentar lagi tiba.",
      continuityLock: "Tas di bahu kanan, cahaya senja dari kiri",
    };
  }
  const seg2 = createDefaultNode("segment", 760, 280, 2);
  if (seg2.data.kind === "segment") {
    seg2.data = {
      ...seg2.data,
      code: "G02",
      durationSec: 6,
      shotSize: "CU",
      cameraAngle: "Side 90",
      cameraMotion: "Static",
      timelineText: "[0:00-0:06] Close-up melihat jam tangan.",
      dialogue: "Kita masih punya waktu.",
      continuityLock: "Arah pandang ke kanan frame",
    };
  }

  return {
    ...base,
    nodes: [...base.nodes, assetChar, assetLoc, seg1, seg2],
    edges: [
      ...base.edges,
      { id: "e1", source: scriptNode.id, target: assetChar.id },
      { id: "e2", source: scriptNode.id, target: assetLoc.id },
      { id: "e3", source: assetChar.id, target: seg1.id },
      { id: "e4", source: assetLoc.id, target: seg1.id },
      { id: "e5", source: seg1.id, target: asmNode.id },
      { id: "e6", source: seg2.id, target: asmNode.id },
    ],
  };
}

// 1. Starter project & visual style presets
assert.ok(VISUAL_STYLE_PRESETS.length >= 6);
assert.equal(matchVisualStylePreset(VISUAL_STYLE_PRESETS[1].prompt), VISUAL_STYLE_PRESETS[1].id);
assert.equal(matchVisualStylePreset("Custom experimental collage"), "custom");

const starter = createStarterProject("Proyek Flow", {
  aspectRatio: "9:16",
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt,
  maxSegmentSec: 8,
});
assert.equal(starter.nodes.length, 3);
assert.equal(getPrimaryScript(starter)?.maxSegmentSec, 8);
assert.equal(getPrimaryScript(starter)?.aspectRatio, "9:16");

// 2. Fixture validation & continuity checks
const fixture = makeFixtureProject();
const report = validateProject(fixture);
assert.equal(report.ok, true, "Fixture project should pass hard validation");
assert.equal(report.totalDurationSec, 13);
assert.equal(report.orderedSegmentIds.length, 2);
assert.equal(report.missingAssetImages, 2);
assert.equal(report.missingSegmentMedia, 2);
assert.equal(
  report.warnings.some((w) => w.code === "SAME_FRAMING_TRANSITION"),
  false,
);

const seg2 = fixture.nodes.find((n) => n.kind === "segment" && (n.data as SegmentNodeData).code === "G02")!;
if (seg2.data.kind === "segment") {
  seg2.data.shotSize = "MS";
  seg2.data.cameraAngle = "Front";
}
assert.equal(
  validateProject(fixture).warnings.some((w) => w.code === "SAME_FRAMING_TRANSITION"),
  true,
  "Identical consecutive framing must raise continuity warning",
);

// 3. Empty project fails hard validation honestly
const empty = createEmptyProject("Kosong");
const emptyReport = validateProject(empty);
assert.equal(emptyReport.ok, false);
assert.ok(emptyReport.errors.some((e) => e.code === "NO_SEGMENTS"));

// 4. Dialogue timing & subtitles
assert.ok(estimateDialogueSeconds("Keretanya sebentar lagi tiba.") > 2);
const srt = buildSrt(fixture);
assert.ok(srt.includes("Keretanya sebentar lagi tiba."));
assert.ok(srt.includes("-->"));
const ass = buildAss(fixture);
assert.ok(ass.includes("PlayResX: 1280"));
assert.ok(ass.includes("Dialogue: 0,"));

// 5. Standard prompt & Google Flow Veo/Ingredients prompt + guide
const seg1 = fixture.nodes.find((n) => n.kind === "segment" && (n.data as SegmentNodeData).code === "G01")!;
const prompt = composeSegmentPrompt(fixture, seg1);
assert.ok(prompt.includes("@TokohA"));
assert.ok(prompt.includes("@Stasiun"));

const imgPrompt = composeSegmentImagePrompt(fixture, seg1);
assert.ok(imgPrompt.includes("Single full-bleed cinematic movie frame"));
assert.equal(imgPrompt.includes("Keretanya sebentar lagi tiba."), false, "Still image prompt must not leak spoken dialogue");
assert.equal(imgPrompt.includes("[0:00-0:07]"), false, "Still image prompt must not leak timecodes");
assert.equal(imgPrompt.includes("@TokohA"), false, "Still image prompt must resolve @Tags so diffusion models never print @ text");

// Close-up segment should prioritize character refs and skip wide location ref image (without mutating shared fixture)
const cuProject: NmcProject = {
  ...fixture,
  nodes: fixture.nodes.map((n) => {
    if (n.id === seg1.id && n.data.kind === "segment") {
      return { ...n, data: { ...n.data, shotSize: "CU" as const } };
    }
    if (n.kind === "asset" && n.data.kind === "asset") {
      return {
        ...n,
        data: {
          ...n.data,
          imageDataUrl: n.data.category === "character" ? "data:image/png;base64,CHAR" : "data:image/png;base64,LOC",
        },
      };
    }
    return n;
  }),
};
const cuSeg = cuProject.nodes.find((n) => n.id === seg1.id)!;
const cuRefs = selectSegmentReferenceImages(cuProject, cuSeg);
assert.deepEqual(cuRefs, ["data:image/png;base64,CHAR"]);

const flowPrompt = composeGoogleFlowPrompt(fixture, seg1);
assert.ok(flowPrompt.includes("[Google Flow | G01"));
assert.ok(flowPrompt.includes("Ingredients-to-Video"));
assert.ok(flowPrompt.includes("@TokohA"));

// 6. Connection rules & auto-arrange
assert.equal(canConnect("asset", "segment"), true);
assert.equal(canConnect("export", "script"), false);
assert.equal(autoArrangeNodes(fixture).length, fixture.nodes.length);

// 7. Zero-dependency ZIP output header check
const zipBytes = buildZip([
  { name: "project.json", data: '{"name":"nmcGen"}' },
  { name: "google_flow_prompts.md", data: flowPrompt },
]);
assert.equal(zipBytes[0], 0x50);
assert.equal(zipBytes[1], 0x4b);
assert.equal(zipBytes[2], 0x03);
assert.equal(zipBytes[3], 0x04);

// 8. Dashboard metadata edit & cover extraction
const edited = updateProjectMeta(fixture, {
  name: "Episode Stasiun",
  aspectRatio: "9:16",
  maxSegmentSec: 8,
  premise: "Pertemuan di peron senja.",
  visualStyle: VISUAL_STYLE_PRESETS[3].prompt,
});
assert.equal(edited.name, "Episode Stasiun");
assert.equal(getPrimaryScript(edited)?.aspectRatio, "9:16");
assert.equal(getPrimaryScript(edited)?.visualStyle, VISUAL_STYLE_PRESETS[3].prompt);
assert.equal(getProjectCover(edited), null);

// 9. Supabase row mapping & mergeProjects
const row = projectToSupabaseRow(edited);
assert.equal(row.id, edited.id);
assert.equal(row.name, "Episode Stasiun");
assert.equal(row.aspect_ratio, "9:16");
assert.equal(row.visual_style, VISUAL_STYLE_PRESETS[3].prompt);

const olderLocal = { ...edited, name: "Versi Lama", updatedAt: 1000 };
const newerRemote = { ...edited, name: "Versi Cloud Baru", updatedAt: 2000 };
const merged = mergeProjects([olderLocal], [newerRemote]);
assert.equal(merged.length, 1);
assert.equal(merged[0].name, "Versi Cloud Baru");

// 9b. Dedupe data URL gambar duplikat saat tulis cloud & pulihkan saat baca
const dupImg = "data:image/jpeg;base64," + "A".repeat(5000);
const dupProject = {
  ...edited,
  storyboard: {
    ...edited.storyboard,
    assets: [
      { id: "a1", candidates: [{ id: "c1", dataUrl: dupImg }] },
      { id: "a2", candidates: [{ id: "c2", dataUrl: dupImg }] },
    ],
    frames: [{ id: "f1", candidates: [{ id: "c3", dataUrl: dupImg }] }],
  },
};
const packed = packProjectForCloud(dupProject as never);
assert.ok(JSON.stringify(packed).length < JSON.stringify(dupProject).length);
const restored = unpackProjectFromCloud(packed);
assert.deepEqual(restored, dupProject);
assert.deepEqual(unpackProjectFromCloud(edited), edited);

// 10. Auto model discovery & 429 fallback router
assert.equal(detectProviderKindFromKey("AIzaSyDummyKey1234567890abcd"), "Gemini");
assert.equal(detectProviderKindFromKey("sk-ant-api03-dummy1234567890"), "Anthropic");
assert.equal(detectProviderKindFromKey("sk-proj-dummyKey1234567890abcd"), "OpenAI");

const geminiDiscovered = classifyAndRankModels("Gemini", [
  { id: "models/gemini-embedding-001", supportedGenerationMethods: ["embedContent"] },
  { id: "models/gemini-3.8-flash-tts", supportedGenerationMethods: ["generateContent"] },
  { id: "models/imagen-4.0-fast-generate-001", supportedGenerationMethods: ["predict"] },
  { id: "models/gemini-3-pro-image", supportedGenerationMethods: ["generateContent"] },
  { id: "models/gemini-nano-banana-2.1", supportedGenerationMethods: ["generateContent"] },
  { id: "models/gemini-3.1-flash-lite-image", supportedGenerationMethods: ["generateContent"] },
  { id: "models/gemini-4-argon", supportedGenerationMethods: ["generateContent"] },
  { id: "models/gemini-4-hydrogen", supportedGenerationMethods: ["generateContent"] },
]);
assert.equal(geminiDiscovered.textModels[0], "gemini-4-hydrogen");
assert.deepEqual(geminiDiscovered.imageModels, [
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-lite-image",
  "gemini-3-pro-image",
  "imagen-4.0-fast-generate-001",
]);
assert.equal(isImagenModel("imagen-4.0-fast-generate-001"), true);
assert.equal(openAiImageSizeForModel("dall-e-3", "16:9"), "1792x1024");
assert.equal(
  buildCandidateChain({ autoModel: true, preferred: "stale", discovered: geminiDiscovered.imageModels })[0],
  "gemini-nano-banana-2.1",
);
assert.equal(shouldSwitchModel(429, "RESOURCE_EXHAUSTED"), true);
assert.equal(shouldSwitchModel(401, "API_KEY_INVALID"), false);

// 11. Cloudflare Workers AI text-only routing + GeminiWebExtension image profile
const cfDiscovered = classifyAndRankModels("CloudflareAI", [
  { id: "@cf/meta/llama-guard-3-8b" },
  { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
  { id: "@cf/google/gemma-4-26b-a4b-it" },
  { id: "@cf/aisingapore/gemma-sea-lion-v4-27b-it" },
  { id: "@cf/black-forest-labs/flux-1-schnell" },
  { id: "@cf/black-forest-labs/flux-2-klein-4b" },
  { id: "@cf/leonardo/phoenix-1.0" },
]);
assert.equal(cfDiscovered.textModels[0], CLOUDFLARE_FREE_TEXT_MODELS[0]);
assert.equal(cfDiscovered.textModels.includes("@cf/meta/llama-guard-3-8b"), false);
assert.deepEqual(cfDiscovered.imageModels, [], "Cloudflare Workers AI image models must be disabled");

const extDiscovered = classifyAndRankModels("GeminiWebExtension", []);
assert.deepEqual(extDiscovered.imageModels, ["gemini-web"]);
assert.ok(defaultProfiles().some((p) => p.id === DEFAULT_EXTENSION_IMAGE_ID && p.kind === "GeminiWebExtension"));

const flowExtDiscovered = classifyAndRankModels("FlowWebExtension", []);
assert.deepEqual(flowExtDiscovered.imageModels, [
  "nano-banana-2-lite",
  "nano-banana-2",
  "nano-banana-pro",
  "google-flow",
]);
assert.deepEqual(flowExtDiscovered.textModels, []);
assert.equal(defaultProfiles()[0].id, DEFAULT_FLOW_EXTENSION_ID, "Google Flow (Nano Banana) must be default #1 image profile");
assert.ok(defaultProfiles().some((p) => p.id === DEFAULT_FLOW_EXTENSION_ID && p.kind === "FlowWebExtension"));
assert.equal(isBrowserExtensionImageKind("GeminiWebExtension"), true);
assert.equal(isBrowserExtensionImageKind("FlowWebExtension"), true);
assert.equal(isBrowserExtensionImageKind("CloudflareAI"), false);

assert.equal(detectBase64ImageMime("/9j/4AAQSkZJRg"), "image/jpeg");
assert.equal(detectBase64ImageMime("iVBORw0KGgoAAA"), "image/png");
assert.equal(extractWorkersAiText({ response: "Halo dunia" }), "Halo dunia");
assert.equal(
  extractWorkersAiText({
    result: { choices: [{ message: { content: "<think>cek</think>Naskah jadi." } }] },
  }),
  "Naskah jadi.",
);
assert.deepEqual(
  parseCloudflareRestCredentials(
    "https://api.cloudflare.com/client/v4",
    "0123456789abcdef0123456789abcdef:cf_token_test",
  ),
  { accountId: "0123456789abcdef0123456789abcdef", apiToken: "cf_token_test" },
);
assert.equal(shouldSwitchModel(403, "Model requires Workers Paid"), true);

// 12. Candidate history cap preserves active selection even if older than recent N
const sampleCandidates = [
  { id: "c1", dataUrl: "data:image/jpeg;base64,AAA", createdAt: 1 },
  { id: "c2", dataUrl: "data:image/jpeg;base64,BBB", createdAt: 2 },
  { id: "c3", dataUrl: "data:image/jpeg;base64,CCC", createdAt: 3 },
  { id: "c4", dataUrl: "data:image/jpeg;base64,DDD", createdAt: 4 },
  { id: "c5", dataUrl: "data:image/jpeg;base64,EEE", createdAt: 5 },
];
assert.deepEqual(
  trimCandidates(sampleCandidates.slice(0, 3), "c2", 3).map((c) => c.id),
  ["c1", "c2", "c3"],
  "Arrays within maxCount must remain untouched",
);
assert.deepEqual(
  trimCandidates(sampleCandidates, "c5", 3).map((c) => c.id),
  ["c3", "c4", "c5"],
  "When selectedId is recent, keep the latest 3 candidates",
);
assert.deepEqual(
  trimCandidates(sampleCandidates, "c1", 3).map((c) => c.id),
  ["c1", "c4", "c5"],
  "When selectedId is older than latest 3, keep selectedId plus newest 2",
);
assert.deepEqual(
  trimCandidates(sampleCandidates, undefined, 3).map((c) => c.id),
  ["c3", "c4", "c5"],
);

// 13. Storyboard Studio v2: Idea -> Script -> Script-Grounded Assets (ACC) -> Per-Frame Continue + FLUX.2 0-based prompting
const v2Proj = createStoryboardProject("Kopi Senja", {
  idea: "Seorang barista muda bernama Dimas menemukan surat lama di bawah meja kafe.",
  aspectRatio: "16:9",
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt, // Anime Modern (NOT photorealistic!)
});
assert.equal(v2Proj.schemaVersion, 2);
assert.equal(v2Proj.storyboard?.step, "script");

// Legacy migration sanity check
const migrated = ensureStoryboard(fixture);
assert.equal(migrated.assets.length, 2);
assert.equal(migrated.frames.length, 2);

const scriptBuilt = buildGenerateScriptPrompt({
  projectName: v2Proj.name,
  idea: v2Proj.storyboard!.idea,
  visualStyle: v2Proj.storyboard!.visualStyle,
  aspectRatio: "16:9",
});
assert.ok(scriptBuilt.prompt.includes("Kopi Senja"));

const extractBuilt = buildExtractAssetsFromScriptPrompt({
  projectName: v2Proj.name,
  scriptText: "ADEGAN 1 — KAFE SENJA\nDimas (24, apron cokelat) mengelap meja kayu lalu menemukan amplop biru.",
  visualStyle: v2Proj.storyboard!.visualStyle,
});
assert.ok(extractBuilt.prompt.includes("DILARANG menambah karakter"));

const parsedStoryAssets = parseExtractedStoryAssets(
  JSON.stringify([
    { name: "Dimas", category: "character", roleInScript: "Tokoh utama (Adegan 1): barista muda", visualDesc: "24-year-old Indonesian man, tidy black hair, white shirt with dark brown barista apron" },
    { name: "Kafe Senja", category: "location", roleInScript: "Lokasi utama (Adegan 1): kafe kayu hangat", visualDesc: "Cozy wooden Indonesian coffee shop interior, warm hanging bulbs, espresso counter" },
    { name: "Amplop Biru", category: "prop", roleInScript: "Properti kunci (Adegan 1): surat lama", visualDesc: "Weathered pale blue paper envelope tied with twine" },
  ]),
);
assert.equal(parsedStoryAssets.length, 3);
assert.equal(assetAspectFor("character", "16:9"), "3:4");
assert.equal(assetAspectFor("prop", "16:9"), "1:1");
assert.equal(assetAspectFor("location", "9:16"), "9:16");

// Anime visual style must NEVER be contaminated with hardcoded "Photorealistic"
const animeAssetPrompt = buildAssetImagePrompt(parsedStoryAssets[0], VISUAL_STYLE_PRESETS[1].prompt);
assert.ok(animeAssetPrompt.includes("Modern high-budget Japanese anime"));
assert.equal(/photorealistic/i.test(animeAssetPrompt), false, "Anime asset prompt must not force photorealistic");

// Approve assets with mock thumbnails
const accAssets = parsedStoryAssets.map((a, idx) => ({
  ...a,
  approved: true,
  candidates: [{ id: `c${idx}`, dataUrl: `data:image/png;base64,iVBORw0KGgoAAA==`, createdAt: 1 }],
  selectedCandidateId: `c${idx}`,
}));

const nextPrompt1 = buildNextFramePrompt({
  projectName: v2Proj.name,
  scriptText: "ADEGAN 1 — KAFE SENJA\nDimas mengelap meja lalu melihat amplop biru.",
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt,
  aspectRatio: "16:9",
  approvedAssets: accAssets,
  previousFrames: [],
});
assert.ok(nextPrompt1.prompt.includes(accAssets[0].id));

// Frame 1 parsing strictly ignores hallucinated asset IDs
const parsedF1 = parseNextFrameResponse(
  JSON.stringify({
    title: "Menyapu Meja Kafe",
    scriptExcerpt: "Dimas mengelap meja kayu.",
    sceneSummary: "Dimas mengelap meja kayu kafe yang tenang saat senja.",
    dialogue: "",
    shotSize: "MS",
    cameraAngle: "Front",
    assetIds: [accAssets[0].id, accAssets[1].id, "hallucinated-nonexistent-id"],
    sameLocationAsPrev: true, // Frame 1 must force false!
    visualPrompt: "Barista wiping a wooden table inside a cozy warm coffee shop at sunset",
    storyFinished: false,
  }),
  accAssets,
  [],
);
assert.equal(parsedF1.frame.index, 1);
assert.deepEqual(parsedF1.frame.assetIds, [accAssets[0].id, accAssets[1].id]);
assert.equal(parsedF1.frame.sameLocationAsPrev, false);

// Add generated image to Frame 1, then test Frame 2 Continue + FLUX.2 0-based prompt
parsedF1.frame.candidates = [{ id: "fc1", dataUrl: "data:image/png;base64,iVBORw0KGgoAAA==", createdAt: 2 }];
parsedF1.frame.selectedCandidateId = "fc1";

const parsedF2 = parseNextFrameResponse(
  JSON.stringify({
    title: "Menemukan Amplop Biru",
    scriptExcerpt: "Dimas melihat amplop biru di bawah meja.",
    sceneSummary: "Dimas membungkuk dan meraih amplop biru tua di bawah meja.",
    dialogue: "Surat siapa ini?",
    shotSize: "MS", // Same as F1 -> parser must auto-break identical framing!
    cameraAngle: "Front",
    assetIds: [accAssets[0].id, accAssets[2].id],
    sameLocationAsPrev: true,
    visualPrompt: "Barista kneeling to pick up a weathered pale blue envelope under the wooden cafe table",
    storyFinished: true,
  }),
  accAssets,
  [parsedF1.frame],
);
assert.equal(parsedF2.frame.index, 2);
assert.equal(parsedF2.storyFinished, true);
assert.notEqual(parsedF2.frame.cameraAngle, parsedF1.frame.cameraAngle, "Adjacent identical framing must vary");

const composedF2 = composeStoryboardFramePrompt(
  parsedF2.frame,
  { visualStyle: VISUAL_STYLE_PRESETS[1].prompt, assets: accAssets },
  parsedF1.frame,
);
assert.equal(composedF2.refs.length, 3, "Char + Prop + Previous Frame continuity = 3 refs");
assert.ok(composedF2.prompt.includes("image 0 shows character Dimas"), "Must use 0-based FLUX.2 index image 0");
assert.ok(composedF2.prompt.includes("image 1 shows object Amplop Biru"), "Must use 0-based FLUX.2 index image 1");
assert.ok(composedF2.prompt.includes("image 2 shows the previous shot's lighting"), "Must reference previous frame as image 2");
assert.equal(/photorealistic/i.test(composedF2.prompt), false, "Must obey Anime visualStyle without hardcoded photorealistic");

// Gemini Web Extension mode: strictly excludes unapproved assets & emits natural references + script excerpt
const mixedAssets = [
  accAssets[0],
  { ...accAssets[1], approved: false },
  accAssets[2],
];
const naturalComposed = composeStoryboardFramePrompt(
  parsedF2.frame,
  { visualStyle: VISUAL_STYLE_PRESETS[1].prompt, assets: mixedAssets },
  parsedF1.frame,
  { approvedOnly: true, refStyle: "natural" },
);
assert.ok(naturalComposed.prompt.includes("Reference image 1 shows character Dimas"));
assert.ok(naturalComposed.prompt.includes("Script context:"));
assert.equal(naturalComposed.prompt.includes("image 0"), false);
assert.equal(naturalComposed.refs.some((r) => r.label === accAssets[1].name), false, "Unapproved assets must be skipped when approvedOnly=true");

const editPrompt = buildQuickEditPrompt({
  mode: "frame",
  label: "Frame 2",
  currentVisualDesc: parsedF2.frame.visualPrompt,
  instruction: "buat wajahnya lebih terkejut",
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt,
});
assert.ok(editPrompt.prompt.includes("image 0"));
const parsedEdit = parseQuickEditResponse(
  JSON.stringify({ editPrompt: "Edit image 0: make the barista look surprised", updatedVisualDesc: "Surprised barista holding blue envelope" }),
  VISUAL_STYLE_PRESETS[1].prompt,
  "buat wajahnya lebih terkejut",
);
assert.ok(parsedEdit.editPrompt.includes("image 0"));

const populatedV2: NmcProject = {
  ...v2Proj,
  storyboard: {
    ...v2Proj.storyboard!,
    scriptText: "ADEGAN 1 — KAFE SENJA",
    scriptApproved: true,
    assets: accAssets,
    assetsApproved: true,
    frames: [parsedF1.frame, parsedF2.frame],
  },
};
assert.ok(buildStoryboardMarkdown(populatedV2).includes("Frame 02: Menemukan Amplop Biru"));
const sbZip = buildStoryboardZip(populatedV2);
assert.equal(sbZip[0], 0x50);
assert.equal(sbZip[1], 0x4b);

// 14. Per-Segment Script & 1-7 Panel Flexible Storyboard Engine (default 2: Awal -> Akhir)
assert.equal(clampTargetPanels(0), 2);
assert.equal(clampTargetPanels(1), 1);
assert.equal(clampTargetPanels(2), 2);
assert.equal(clampTargetPanels(5), 5);
assert.equal(clampTargetPanels(9), 7);
assert.equal(clampTargetPanels(undefined), 2);

const multiSegScript = [
  "SEGMEN 1 — Tiba di Pelabuhan | EXT. DERMAGA KOTA - SUBUH",
  "Dimas turun dari kapal, menyusuri jalan batu, berhenti di bawah lampu jalan membaca surat, lalu bertanya arah ke toko roti.",
  "",
  "SEGMEN 2 — Menuju Fajar | EXT. JALAN KAMPUNG - PAGI",
  "Dimas berjalan mengikuti petunjuk arah sambil tersenyum menyambut matahari terbit.",
].join("\n");

const parsedSegs = parseScriptIntoSegments(multiSegScript, [], 5);
assert.equal(parsedSegs.length, 2);
assert.equal(parsedSegs[0].title, "Tiba di Pelabuhan");
assert.equal(parsedSegs[0].locationHint, "EXT. DERMAGA KOTA - SUBUH");
assert.equal(parsedSegs[0].targetPanels, 5);
assert.equal(parsedSegs[1].title, "Menuju Fajar");

const formattedBack = formatSegmentsToScript(parsedSegs);
assert.ok(formattedBack.includes("SEGMEN 1 — Tiba di Pelabuhan | EXT. DERMAGA KOTA - SUBUH"));
assert.ok(formattedBack.includes("SEGMEN 2 — Menuju Fajar | EXT. JALAN KAMPUNG - PAGI"));

// Paragraph fallback when user pastes plain prose without SEGMEN headers (defaults to 2 panels: Awal -> Akhir)
const plainParsed = parseScriptIntoSegments("Paragraf satu tentang kedatangan.\n\nParagraf dua tentang perjalanan pulang.");
assert.equal(plainParsed.length, 2);
assert.equal(plainParsed[0].targetPanels, 2);

const twoPanelPrompt = buildNextFramePrompt({
  projectName: "Pelabuhan Subuh",
  scriptText: formattedBack,
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt,
  aspectRatio: "9:16",
  approvedAssets: accAssets,
  previousFrames: [],
  activeSegment: { ...parsedSegs[0], targetPanels: 2 },
  segmentFrames: [],
  totalSegments: 2,
});
assert.ok(twoPanelPrompt.prompt.includes("PANEL 1 dari 2"));
assert.ok(twoPanelPrompt.prompt.includes("FRAME AWAL"));

const seg1Target = { ...parsedSegs[0], targetPanels: 5 };
const seg2Target = { ...parsedSegs[1], targetPanels: 4 };

const segPanel1Prompt = buildNextFramePrompt({
  projectName: "Pelabuhan Subuh",
  scriptText: formattedBack,
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt,
  aspectRatio: "9:16",
  approvedAssets: accAssets,
  previousFrames: [],
  activeSegment: seg1Target,
  segmentFrames: [],
  totalSegments: 2,
});
assert.ok(segPanel1Prompt.prompt.includes("PANEL 1 dari 5 pada SEGMEN 1"));
assert.ok(segPanel1Prompt.prompt.includes("JANGAN langsung melompat"));

const segP1 = parseNextFrameResponse(
  JSON.stringify({
    title: "Tiba di Pelabuhan",
    scriptExcerpt: "Dimas turun dari kapal.",
    sceneSummary: "Dimas berdiri di dermaga memegang koper menatap lampu jalan subuh.",
    dialogue: "",
    shotSize: "WS",
    cameraAngle: "Front",
    assetIds: [accAssets[0].id, accAssets[1].id],
    sameLocationAsPrev: false,
    visualPrompt: "Wide shot of Dimas standing calmly on a misty harbor pier next to a glowing streetlamp at dawn",
    segmentFinished: false,
    storyFinished: false,
  }),
  accAssets,
  [],
  { activeSegment: seg1Target, segmentFrames: [] },
);
assert.equal(segP1.frame.segmentId, seg1Target.id);
assert.equal(segP1.frame.panelNumber, 1);
assert.equal(segP1.segmentFinished, false);

const segP2 = parseNextFrameResponse(
  JSON.stringify({
    title: "Menyusuri Jalan",
    scriptExcerpt: "Menyusuri jalan batu.",
    sceneSummary: "Dimas melangkah pelan menyusuri gang batu basah.",
    dialogue: "",
    shotSize: "MS",
    cameraAngle: "Front",
    assetIds: [accAssets[0].id],
    visualPrompt: "Medium shot of Dimas walking forward along a quiet misty cobblestone alley at dawn",
    segmentFinished: false,
    storyFinished: false,
  }),
  accAssets,
  [segP1.frame],
  { activeSegment: seg1Target, segmentFrames: [segP1.frame] },
);
assert.equal(segP2.frame.segmentId, seg1Target.id);
assert.equal(segP2.frame.panelNumber, 2);
assert.equal(segP2.frame.sameLocationAsPrev, true, "Panel 2 inside a segment must default to continuous location/lighting");

const seg2P1 = parseNextFrameResponse(
  JSON.stringify({
    title: "Menuju Fajar",
    scriptExcerpt: "Dimas berjalan menuju fajar.",
    sceneSummary: "Dimas melangkah ringan ke arah cahaya matahari pagi.",
    dialogue: "",
    shotSize: "WS",
    cameraAngle: "Rear 3/4",
    assetIds: [accAssets[0].id],
    sameLocationAsPrev: false,
    visualPrompt: "Wide rear three-quarter shot of Dimas walking down a sunlit village street toward warm golden dawn",
    segmentFinished: false,
    storyFinished: false,
  }),
  accAssets,
  [segP1.frame, segP2.frame],
  { activeSegment: seg2Target, segmentFrames: [] },
);
assert.equal(seg2P1.frame.segmentId, seg2Target.id);
assert.equal(seg2P1.frame.panelNumber, 1);

// Reindexing sorts out-of-order array strictly by Segment order and keeps per-segment panelNumber clean
const reindexed = reindexStoryboardFrames([seg2P1.frame, segP1.frame, segP2.frame], [seg1Target, seg2Target]);
assert.deepEqual(
  reindexed.map((f) => `${f.segmentId}:${f.panelNumber}:${f.index}`),
  [`${seg1Target.id}:1:1`, `${seg1Target.id}:2:2`, `${seg2Target.id}:1:3`],
);

const segmentedProject: NmcProject = {
  ...v2Proj,
  storyboard: {
    ...v2Proj.storyboard!,
    scriptText: formattedBack,
    segments: [seg1Target, seg2Target],
    scriptApproved: true,
    assets: accAssets,
    assetsApproved: true,
    frames: reindexed,
  },
};
assert.equal(getStoryboardSegments(segmentedProject.storyboard!).length, 2);
assert.equal(getSegmentFrames(segmentedProject.storyboard!, seg1Target.id, 0).length, 2);
assert.equal(getSegmentFrames(segmentedProject.storyboard!, seg2Target.id, 1).length, 1);
const segMd = buildStoryboardMarkdown(segmentedProject);
assert.ok(segMd.includes("### Segmen 01: Tiba di Pelabuhan"));
assert.ok(segMd.includes("#### Panel 2 — Frame 02: Menyusuri Jalan"));
assert.ok(segMd.includes("### Segmen 02: Menuju Fajar"));

// 15. Step 4 Animation: Google Flow / Veo 3.1 Handoff & Clip Planning
assert.equal(clampOmniDuration(20, "segment"), 10, "Segment First+Last frame interpolation must cap at 10s");
assert.equal(clampOmniDuration(15, "transition"), 10, "First+last frame interpolation must cap at 10s");
assert.equal(clampOmniDuration(14, "extend"), 10, "Video extension must cap at 10s");
assert.equal(clampOmniDuration(20, "panel"), 15);
assert.equal(clampOmniDuration(1, "panel"), 3);

// Attach mock images to reindexed panels to test clip planning modes
const renderedSegmented: NmcProject = {
  ...segmentedProject,
  storyboard: {
    ...segmentedProject.storyboard!,
    frames: segmentedProject.storyboard!.frames.map((f, i) => ({
      ...f,
      candidates: [{ id: `anim-c-${i}`, dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==", createdAt: 10 }],
      selectedCandidateId: `anim-c-${i}`,
    })),
  },
};

const segPlans = buildOmniClipPlans(renderedSegmented, { mode: "segment", durationSec: 12, resolution: "720p" });
assert.equal(segPlans.length, 2);
assert.equal(segPlans[0].images.length, 2, "Segment mode sends only Start + End frame");
assert.equal(segPlans[0].durationSec, 10, "Segment First+Last frame must cap at 10s");
assert.equal(segPlans[0].prompt.includes("<FIRST_FRAME>"), false, "Must never emit deprecated tags");
assert.ok(segPlans[0].prompt.includes("Use the first image as the starting frame and the second image as the final frame"));
assert.ok(segPlans[0].prompt.includes("[0-"), "Segment prompt must include timestamped beat pacing");

// 7-panel segment must strictly pick ONLY 2 frames: Panel 1 (start) and Panel 7 (end)
const sevenPanelFrames = Array.from({ length: 7 }, (_, i) => ({
  ...renderedSegmented.storyboard!.frames[0],
  id: `p7-${i + 1}`,
  segmentId: seg1Target.id,
  panelNumber: i + 1,
  index: i + 1,
  title: `Panel ${i + 1}`,
}));
const sevenPanelProject: NmcProject = {
  ...renderedSegmented,
  storyboard: {
    ...renderedSegmented.storyboard!,
    segments: [{ ...seg1Target, targetPanels: 7 }],
    frames: sevenPanelFrames,
  },
};
const sevenPlans = buildOmniClipPlans(sevenPanelProject, { mode: "segment", durationSec: 12, resolution: "720p" });
assert.equal(sevenPlans[0].images.length, 2, "Must only attach Start Frame + End Frame");
assert.ok(sevenPlans[0].images[0].label.includes("Panel 1"), "Must keep starting Panel 1");
assert.ok(sevenPlans[0].images[1].label.includes("Panel 7"), "Must keep ending Panel 7");
const segBatchJobs = JSON.parse(buildOmniBatchJobsJson(sevenPanelProject, sevenPlans)) as Array<Record<string, unknown>>;
assert.equal(segBatchJobs[0].first_frame, "keyframes/S01_P01.jpg");
assert.equal(segBatchJobs[0].last_frame, "keyframes/S01_P07.jpg");

const transPlans = buildOmniClipPlans(renderedSegmented, { mode: "transition", durationSec: 15, resolution: "1080p" });
assert.equal(transPlans[0].durationSec, 10, "Transition mode must clamp duration to 10s max");
assert.equal(transPlans[0].images.length, 2, "Transition clip pairs Panel 1 -> Panel 2");
assert.ok(transPlans[0].prompt.includes("Use the first image as the starting frame and the second image as the final frame"));

const panelPlans = buildOmniClipPlans(renderedSegmented, { mode: "panel", durationSec: 6, resolution: "360p" });
assert.equal(panelPlans.length, 3);
assert.equal(panelPlans[0].images.length, 1);

const handoffMd = buildAntigravityGeminiHandoff(renderedSegmented, segPlans);
assert.ok(handoffMd.includes("Veo 3.1"));
assert.ok(handoffMd.includes("keyframes/S01_P01.jpg"));

const batchJobs = JSON.parse(buildOmniBatchJobsJson(renderedSegmented, transPlans)) as Array<Record<string, unknown>>;
assert.equal(batchJobs[0].first_frame, "keyframes/S01_P01.jpg");
assert.equal(batchJobs[0].last_frame, "keyframes/S01_P02.jpg");

const omniZip = buildOmniAnimationPackZip(renderedSegmented, segPlans, { flowModel: "veo-3.1-lite" });
assert.equal(omniZip[0], 0x50);
assert.equal(omniZip[1], 0x4b);
const omniZipAscii = new TextDecoder("latin1").decode(omniZip);
assert.ok(omniZipAscii.includes("run_flow_connector.mjs"), "ZIP must bundle cross-platform Flow Connector runner");
assert.ok(omniZipAscii.includes("run_flow_connector.bat"), "ZIP must bundle Windows .bat launcher");
assert.ok(omniZipAscii.includes("run_flow_connector.command"), "ZIP must bundle macOS .command launcher");
assert.ok(omniZipAscii.includes("FLOW_CONNECTOR_PROMPT.md"), "ZIP must bundle Flow Connector agent prompt");
assert.ok(omniZipAscii.includes("FLOW_PROMPTS.md"), "ZIP must bundle Flow prompts markdown");

// 16. Flow Connector CLI, Runner Script, Agent Prompt & Smart Filename Matcher (Veo 3.1)
assert.equal(buildFlowConnectorFolderSlug("Subuh di Kampung Asing!"), "nmcgen-subuh-di-kampung-asing");
assert.equal(extractVideoIndexFromFilename("1 - dawn harbor scene.mp4"), 1);
assert.equal(extractVideoIndexFromFilename("02_transition.mp4"), 2);
assert.equal(extractVideoIndexFromFilename("Downloads/nmcgen-test/S02_render.mp4"), 2);
assert.equal(extractVideoIndexFromFilename("20261126_1732612.mp4"), null, "Must not treat timestamps as clip index");

// Out-of-order Flow Connector download `2 - ...mp4` lands cleanly on Clip 2 even while Clip 1 is waiting!
const matchedSecond = matchDownloadedVideoToPlan(
  "2 - menuju fajar.mp4",
  segPlans,
  new Set(),
  segPlans[0].id,
);
assert.equal(matchedSecond?.id, segPlans[1].id, "Indexed filename must route to exact segment index");

const matchedFallback = matchDownloadedVideoToPlan(
  "google_flow_export.mp4",
  segPlans,
  new Set(),
  segPlans[0].id,
);
assert.equal(matchedFallback?.id, segPlans[0].id, "Unnumbered filename must fall back to waiting segment");

const flowCliVeoLite = buildFlowConnectorCliCommand(segPlans[0], {
  index: 1,
  folderSlug: "nmcgen-kopi-senja",
  model: "veo-3.1-lite",
  wait: true,
});
assert.ok(flowCliVeoLite.includes("flow-auto generate create flow-frame-to-video"));
assert.ok(flowCliVeoLite.includes('--image "./keyframes/S01_P01.jpg" --image "./keyframes/S01_P02.jpg"'));
assert.ok(flowCliVeoLite.includes("--model veo-3.1-lite"));
assert.equal(flowCliVeoLite.includes("--duration"), false, "Veo models use fixed 8s and omit --duration flag");
assert.ok(flowCliVeoLite.includes("--resolution 720p"));
assert.ok(flowCliVeoLite.includes("--index 1 --folder nmcgen-kopi-senja --wait --wait-timeout 15"));

const flowCliVeoFast = buildFlowConnectorCliCommand(segPlans[0], {
  index: 1,
  folderSlug: "nmcgen-kopi-senja",
  model: "veo-3.1-fast",
});
assert.ok(flowCliVeoFast.includes("--model veo-3.1-fast"));
assert.equal(flowCliVeoFast.includes("--duration"), false, "Veo models use fixed 8s and omit --duration flag");

const runnerCode = buildFlowConnectorRunnerScript(renderedSegmented, segPlans, { model: "veo-3.1-lite" });
assert.ok(runnerCode.includes('spawnSync("flow-auto"'));
assert.ok(runnerCode.includes("keyframes/S01_P01.jpg"));
assert.ok(runnerCode.includes("keyframes/S01_P02.jpg"));

const agentPrompt = buildFlowConnectorAgentPrompt(renderedSegmented, segPlans, { model: "veo-3.1-lite" });
assert.ok(agentPrompt.includes("flow-auto status --site flow"));
assert.ok(agentPrompt.includes("node run_flow_connector.mjs"));

// 19. Unified Story Spine (Benang Merah), Coherence Audit & Anti-Ghosting / Anti-Shot-Lock Engine
const spineScript = [
  "BENANG MERAH: Kael mencari adiknya yang tersesat di jalur hujan, menemukan suar api petunjuk, lalu menyelamatkannya di pondok puncak.",
  "",
  "SEGMEN 1 — Misi di Tengah Badai | EXT. JALUR HUTAN - MALAM",
  'Kael memeluk ransel obat sambil memanggil adiknya, "Reno, tunggu aku!"',
  "",
  "SEGMEN 2 — Jejak Lentera | EXT. TEBING BASAH - MALAM",
  'Kael menemukan syal merah dan jejak suar hangat. "Dia masih di depan, belum jauh."',
  "",
  "SEGMEN 3 — Api Penunjuk | EXT. BATU DATAR HUTAN - MALAM",
  'Kael menyalakan suar balasan dari api yang tidak padam itu. "Kalau kau lihat cahaya ini, balas aku!"',
  "",
  "SEGMEN 4 — Akhirnya Bertemu | INT. PONDOK KAYU - MALAM",
  'Reno membuka pintu pondok sambil menangis lega. "Kak Kael! Aku tahu kau pasti datang."',
].join("\n");

const extractedSpine = extractStorySpineFromScript(spineScript);
assert.ok(extractedSpine.storySpine.includes("Kael mencari adiknya"));
assert.equal(extractedSpine.cleanScript.startsWith("SEGMEN 1"), true);

const spineSegs = parseScriptIntoSegments(spineScript, [], 5);
assert.equal(spineSegs.length, 4, "BENANG MERAH preamble must never create a ghost Segment 0");
assert.equal(spineSegs[0].title, "Misi di Tengah Badai");

const goodAudit = auditStoryCoherence({
  scriptText: extractedSpine.cleanScript,
  segments: spineSegs,
  storySpine: extractedSpine.storySpine,
  frames: [],
});
assert.equal(goodAudit.ok, true, "Well-structured 4-segment story with spine & dialogue must pass audit");

// Regression: shot-list-only nearly silent script (like original Fire on the Rain Trail) must be flagged!
const weakShotListScript = [
  "SEGMEN 1 — Jalan Hujan | EXT. HUTAN - MALAM",
  "1. Wide shot hujan deras. 2. Close-up lumpur. 3. Kamera fokus pada sepatu bot.",
  "",
  "SEGMEN 2 — Melihat Api | EXT. BATU - MALAM",
  'Kamera memperlihatkan api. "Bagaimana mungkin..."',
].join("\n");
const weakAudit = auditStoryCoherence({
  scriptText: weakShotListScript,
  segments: parseScriptIntoSegments(weakShotListScript, [], 5),
  storySpine: "",
  frames: [],
});
assert.equal(weakAudit.ok, false, "Fragmented shot-list script without spine or dialogue must raise audit warnings");
assert.ok(weakAudit.warnings.length >= 3);

// Cross-segment continuity in buildNextFramePrompt injects storySpine & previous segment's closing beat
const seg2OpenPrompt = buildNextFramePrompt({
  projectName: "Jejak Api di Hujan",
  scriptText: extractedSpine.cleanScript,
  storySpine: extractedSpine.storySpine,
  visualStyle: VISUAL_STYLE_PRESETS[1].prompt,
  aspectRatio: "16:9",
  approvedAssets: accAssets,
  previousFrames: [segP1.frame, segP2.frame],
  activeSegment: seg2Target,
  segmentFrames: [],
  totalSegments: 2,
});
assert.ok(seg2OpenPrompt.prompt.includes("BENANG MERAH CERITA UTUH"));
assert.ok(seg2OpenPrompt.prompt.includes("AKHIR SEGMEN SEBELUMNYA"));
assert.ok(seg2OpenPrompt.prompt.includes("Pemisahan Narasi vs Dialog"));
assert.ok(seg2OpenPrompt.prompt.includes("`speakerAssetId`"));

// Anti-Ghosting regression: if previous frame had a character, a characterless POV/scenery shot MUST NOT inherit previousFrame!
const povFrameNoChar = {
  ...parsedF2.frame,
  id: "pov-no-char",
  shotSize: "WS" as const,
  assetIds: [accAssets[1].id, accAssets[2].id], // Location + Prop ONLY (no character Dimas!)
  sameLocationAsPrev: true,
};
const povRefs = selectFrameReferences(povFrameNoChar, accAssets, parsedF1.frame);
assert.equal(
  povRefs.some((r) => r.kind === "previous-frame"),
  false,
  "Characterless POV/scenery frame must skip previousFrame to prevent FLUX.2 character ghosting",
);

// Anti-Shot-Scale-Lock regression: WS -> CU jump MUST NOT attach previousFrame so FLUX.2 doesn't clone the wide layout!
const widePrevFrame = {
  ...parsedF1.frame,
  shotSize: "WS" as const,
};
const tightNextFrame = {
  ...parsedF2.frame,
  id: "tight-cu",
  shotSize: "CU" as const,
  sameLocationAsPrev: true,
};
const tightRefs = selectFrameReferences(tightNextFrame, accAssets, widePrevFrame);
assert.equal(
  tightRefs.some((r) => r.kind === "previous-frame"),
  false,
  "Extreme WS -> CU shot jump must skip previousFrame to prevent FLUX.2 composition cloning",
);

// When previousFrame IS safe to use (MS -> MS same character), prompt explicitly warns against cloning pose/layout
assert.ok(composedF2.prompt.includes("never copy its layout or pose"));

// 21. Character Anchor identity builder & priority locking for Google Flow
assert.ok(CHARACTER_ANCHOR_PRESETS.length >= 4, "Must expose built-in Indonesian character anchor presets");

const anchorDesc = buildAnchorVisualDescription("Sari", CHARACTER_ANCHOR_PRESETS[1].profile);
assert.ok(anchorDesc.includes("Sari"), "Visual description must include anchor character name");
assert.ok(anchorDesc.includes("hoodie"), "Visual description must reflect selected jacket style");
assert.ok(anchorDesc.includes("#5c2530"), "Visual description must include exact shirt hex color");

const inferredElder = inferDefaultAnchorProfile({
  name: "Pak Tarno",
  roleInScript: "Tukang cukur tua misterius",
  visualDesc: "Pria tua beruban",
});
assert.equal(inferredElder.ageGroup, "elder");
assert.equal(inferredElder.jacketStyle, "shirt");

const baseListForAnchor = [
  {
    id: "c_side",
    name: "Warga Gang",
    category: "character" as const,
    roleInScript: "Tokoh figuran",
    visualDesc: "Adult man in plain tee",
    approved: true,
    candidates: [{ id: "img_side", dataUrl: "data:image/jpeg;base64,/9j/SIDE==", createdAt: 1 }],
    selectedCandidateId: "img_side",
  },
];
const listWithAnchor = applyAnchorAssetToList(baseListForAnchor, {
  id: "c_anchor_sari",
  name: "Sari",
  roleInScript: "Tokoh utama wanita pemberani",
  profile: CHARACTER_ANCHOR_PRESETS[1].profile,
  isPrimaryAnchor: true,
  previewDataUrl: "data:image/jpeg;base64,/9j/ANCHOR==",
});
assert.equal(listWithAnchor[0].id, "c_anchor_sari", "Newly created primary anchor must sit at index 0");
assert.equal(listWithAnchor[0].isAnchor, true);
assert.equal(listWithAnchor[0].approved, true);
assert.equal(listWithAnchor[0].candidates.length, 1);

const toggledAnchorOff = togglePrimaryAnchor(listWithAnchor, "c_anchor_sari");
assert.equal(toggledAnchorOff[0].isAnchor, false);
const toggledAnchorOn = togglePrimaryAnchor(toggledAnchorOff, "c_side");
assert.equal(toggledAnchorOn.find((a) => a.id === "c_side")?.isAnchor, true);
assert.ok(toggledAnchorOn.find((a) => a.id === "c_side")?.anchorProfile, "Toggling anchor on must attach default anchorProfile");

// Storyboard 2D prompt & reference slot locking for Character Anchor
const anchorAssetPrompt = buildAssetImagePrompt(listWithAnchor[0], "3D stylized cinematic");
assert.ok(anchorAssetPrompt.includes("Primary locked anchor character identity"));

const anchorNextFramePrompt = buildNextFramePrompt({
  projectName: "Misteri Lorong",
  scriptText: "Sari membawa senter menyusuri lorong gelap.",
  visualStyle: "3D stylized cinematic",
  aspectRatio: "9:16",
  approvedAssets: [baseListForAnchor[0], listWithAnchor[0]],
  previousFrames: [],
});
assert.ok(
  anchorNextFramePrompt.prompt.includes("[KARAKTER ANCHOR TERKUNCI - WAJIB KONSISTEN DI SETIAP PANEL]"),
  "Storyboard prompt must explicitly label locked Character Anchor",
);
assert.ok(
  anchorNextFramePrompt.prompt.indexOf("c_anchor_sari") < anchorNextFramePrompt.prompt.indexOf("c_side"),
  "Locked Character Anchor must be listed ahead of non-anchor assets",
);

const anchorRefs = selectFrameReferences(
  {
    id: "fr_anchor_ref",
    index: 1,
    title: "Bertemu di Lorong",
    scriptExcerpt: "Sari menyapa warga.",
    sceneSummary: "Sari berdiri berhadapan dengan warga.",
    dialogue: "",
    shotSize: "MS",
    cameraAngle: "Front",
    assetIds: ["c_side", "c_anchor_sari"],
    sameLocationAsPrev: false,
    visualPrompt: "Sari talking to bystander",
    approved: false,
    candidates: [],
  },
  [baseListForAnchor[0], listWithAnchor[0]],
);
assert.equal(anchorRefs[0].label, "Sari", "Locked Character Anchor must occupy reference slot 0");
assert.ok(anchorRefs[0].roleDesc.includes("locked primary anchor character"));

// 23. Genre Rulebooks (POV Explainer, POV Series, Science, Komedi, Horror, History, Umum), Living Character Anchors & Explicit Panel Fields
assert.equal(STORY_GENRE_LIST.length, 7, "Must expose POV Explainer, POV Series, Umum, Science, Komedi, Horror, and History");
assert.ok(STORY_EMOTION_OPTIONS.length >= 8, "Must expose explicit acting/emotion options");
assert.ok(getEmotionEnglishCue("shock").includes("wide-eyed"));

const scienceRule = getGenreRulebook("science");
const komediRule = getGenreRulebook("komedi");
const horrorRule = getGenreRulebook("horror");
const historyRule = getGenreRulebook("history");
assert.equal(scienceRule.requireDialogueQuotes, false, "Science allows narrator-driven scripts");
assert.equal(historyRule.requireEraContext, true, "History enforces explicit era/year context");
assert.ok(horrorRule.flowCameraStyle.toLowerCase().includes("dolly") || horrorRule.flowCameraStyle.toLowerCase().includes("handheld"));
assert.equal(horrorRule.flowArcRoles.length, 5, "Each genre rulebook must expose 5 Flow arc beat labels");
assert.equal(scienceRule.recommendedVisualStyleId, "editorial-explainer");
assert.equal(komediRule.requireDialogueQuotes, true);

// Living character anchor personality + speechStyle + signatureGestures
const hostPreset = CHARACTER_ANCHOR_PRESETS.find((p) => p.id === "host_studio");
assert.ok(hostPreset?.profile.personality, "Host preset must include living personality trait");
assert.ok(hostPreset?.profile.speechStyle, "Host preset must include speechStyle trait");
assert.ok(hostPreset?.profile.signatureGestures, "Host preset must include signatureGestures trait");

const livingHostAsset = savedAnchorToStoryAsset(
  {
    id: "saved_nadia",
    name: "Nadia",
    roleInScript: "Presenter sains ramah",
    visualDesc: buildAnchorVisualDescription("Nadia", hostPreset!.profile),
    profile: hostPreset!.profile,
    previewDataUrl: "data:image/jpeg;base64,/9j/NADIA==",
    updatedAt: 1,
  },
  "c_anchor_nadia",
);
assert.equal(livingHostAsset.isAnchor, true);
assert.equal(livingHostAsset.approved, true);
assert.equal(livingHostAsset.candidates.length, 1);

const identityDirective = buildLockedIdentityDirective(livingHostAsset);
assert.ok(identityDirective.includes("[LOCKED IDENTITY Nadia]"));
assert.ok(identityDirective.includes("Living character vibe:"));

const scriptGuide = buildScriptCharacterGuide([livingHostAsset]);
assert.ok(scriptGuide.includes("Nadia"));
assert.ok(scriptGuide.includes("Sifat:"));
assert.ok(scriptGuide.includes("Gaya bicara:"));

// Script generation & revision inject genre rules + locked anchor cast
const sciPrompt = buildGenerateScriptPrompt({
  projectName: "Kenapa Langit Biru",
  idea: "Menjelaskan fenomena hamburan Rayleigh dengan gelas air dan senter.",
  genre: "science",
  visualStyle: VISUAL_STYLE_PRESETS[2].prompt,
  aspectRatio: "9:16",
  lockedCharacters: [livingHostAsset],
});
assert.ok(sciPrompt.prompt.includes("Tema / Genre Video: Science / Edukasi"));
assert.ok(sciPrompt.prompt.includes("KARAKTER TETAP (ANCHOR)"));
assert.ok(sciPrompt.prompt.includes("Nadia"));

const histRevPrompt = buildReviseScriptPrompt({
  projectName: "Jalur Rempah Banda 1621",
  idea: "Sejarah perdagangan pala Banda tahun 1621.",
  currentScript: "SEGMEN 1 - Awal\nNarator cerita rempah.",
  instruction: "Tambahkan tahun 1621 dan pertahankan tokoh Wira.",
  genre: "history",
  lockedCharacters: [livingHostAsset],
});
assert.ok(histRevPrompt.prompt.includes("Tema / Genre: History / Sejarah"));
assert.ok(histRevPrompt.prompt.includes("Nadia"));

// Genre-aware auditStoryCoherence: Science narrator-led passes; History without year warns; missing Anchor warns
const sciNarratorScript = [
  "BENANG MERAH: Nadia menjelaskan mengapa langit berwarna biru lewat eksperimen senter dan air susu di meja studio.",
  "",
  "SEGMEN 1 - Pertanyaan Aneh | INT. STUDIO SAINS - SIANG",
  "NARATOR: Pernah terpikir kenapa langit biru padahal cahaya matahari putih? Nadia menyalakan senter ke arah gelas bening.",
  "",
  "SEGMEN 2 - Eksperimen Susu | INT. STUDIO SAINS - SIANG",
  "NARATOR: Saat Nadia meneteskan setetes susu, cahaya biru langsung menyebar ke segala arah karena hamburan Rayleigh.",
  "",
  "SEGMEN 3 - Bukti Senja | EXT. BALKON STUDIO - SORE",
  "NARATOR: Nadia menunjuk matahari terbenam yang merah jingga karena cahaya harus menempuh atmosfer lebih tebal.",
  "",
  "SEGMEN 4 - Kesimpulan | INT. STUDIO SAINS - SIANG",
  "NARATOR: Jadi langit biru adalah saringan cahaya alami atmosfer kita, dan Nadia menutup gelas sambil tersenyum puas.",
].join("\n");
const sciSegs = parseScriptIntoSegments(sciNarratorScript, [], 4);
const sciAudit = auditStoryCoherence({
  scriptText: extractStorySpineFromScript(sciNarratorScript).cleanScript,
  segments: sciSegs,
  storySpine: extractStorySpineFromScript(sciNarratorScript).storySpine,
  frames: [],
  genre: "science",
  assets: [livingHostAsset],
});
assert.equal(sciAudit.ok, true, "Narrator-led Science script featuring locked anchor must pass audit");

const historyMissingEraAudit = auditStoryCoherence({
  scriptText: extractStorySpineFromScript(sciNarratorScript).cleanScript,
  segments: sciSegs,
  storySpine: extractStorySpineFromScript(sciNarratorScript).storySpine,
  frames: [],
  genre: "history",
  assets: [livingHostAsset],
});
assert.equal(historyMissingEraAudit.ok, false, "History script without era/year cue must raise warning");
assert.ok(historyMissingEraAudit.warnings.some((w) => w.toLowerCase().includes("era") || w.toLowerCase().includes("tahun")));

const missingAnchorAudit = auditStoryCoherence({
  scriptText: extractStorySpineFromScript(sciNarratorScript).cleanScript.replaceAll("Nadia", "Presenter"),
  segments: sciSegs,
  storySpine: "Eksperimen cahaya di meja studio.",
  frames: [],
  genre: "science",
  assets: [livingHostAsset],
});
assert.equal(missingAnchorAudit.ok, false, "Script omitting locked Character Anchor name must raise warning");
assert.ok(missingAnchorAudit.warnings.some((w) => w.includes("Nadia")));

// Re-extracting assets must strictly preserve locked Anchor characters (id, images, anchorProfile, isAnchor)
const mergedAssets = mergeExtractedWithAnchoredAssets(
  [livingHostAsset],
  [
    {
      id: "new_dup_nadia",
      name: "Nadia",
      category: "character",
      roleInScript: "Presenter",
      visualDesc: "Generic replacement that must be ignored",
      approved: false,
      candidates: [],
    },
    {
      id: "loc_studio",
      name: "Studio Meja Sains",
      category: "location",
      roleInScript: "Ruang eksperimen utama",
      visualDesc: "Bright science lab desk with glass beaker",
      approved: false,
      candidates: [],
    },
  ],
);
assert.equal(mergedAssets.length, 2, "Duplicate extracted character with same name as Anchor must be deduplicated");
assert.equal(mergedAssets[0].id, "c_anchor_nadia", "Locked Anchor ID must remain intact after re-extract");
assert.equal(mergedAssets[0].isAnchor, true);
assert.equal(mergedAssets[0].candidates.length, 1, "Locked Anchor image candidates must survive re-extract");
assert.equal(mergedAssets[1].name, "Studio Meja Sains");

// Explicit narration vs dialogue + speakerAssetId + emotion + durationSec parsing & prompt composition
const historyNextPrompt = buildNextFramePrompt({
  projectName: "Jalur Rempah Banda 1621",
  scriptText: "Pada tahun 1621, kapal dagang berlabuh di Banda.",
  genre: "history",
  visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
  aspectRatio: "16:9",
  approvedAssets: mergedAssets,
  previousFrames: [],
});
assert.ok(historyNextPrompt.prompt.includes("Aturan KETAT Tema History / Sejarah"));

const parsedRichFrame = parseNextFrameResponse(
  JSON.stringify({
    title: "Eksperimen Senter",
    scriptExcerpt: "Nadia meneteskan susu ke gelas.",
    sceneSummary: "Nadia mencondongkan badan sambil menyinari gelas air.",
    narration: "Perhatikan bagaimana sinar biru langsung menyebar di dalam gelas.",
    dialogue: "Lihat, airnya berubah kebiruan!",
    speakerAssetId: "c_anchor_nadia",
    emotion: "curious",
    durationSec: 4.5,
    shotSize: "MCU",
    cameraAngle: "Front",
    assetIds: ["c_anchor_nadia", "loc_studio"],
    sameLocationAsPrev: false,
    visualPrompt: "Nadia shining a flashlight into a glass of water on a lab desk",
    storyFinished: false,
  }),
  mergedAssets,
  [],
  { genre: "science" },
);
assert.equal(parsedRichFrame.frame.narration, "Perhatikan bagaimana sinar biru langsung menyebar di dalam gelas.");
assert.equal(parsedRichFrame.frame.dialogue, "Lihat, airnya berubah kebiruan!");
assert.equal(parsedRichFrame.frame.speakerAssetId, "c_anchor_nadia");
assert.equal(parsedRichFrame.frame.emotion, "curious");
assert.equal(parsedRichFrame.frame.durationSec, 4.5);

const historyComposed = composeStoryboardFramePrompt(
  parsedRichFrame.frame,
  {
    visualStyle: v2Proj.storyboard!.visualStyle,
    genre: "history",
    assets: mergedAssets,
  },
  null,
);
assert.ok(historyComposed.prompt.includes("[LOCKED IDENTITY Nadia]"));
assert.ok(historyComposed.prompt.includes("Character acting and expression:"));
assert.ok(historyComposed.prompt.includes("Historical era accuracy strictly enforced"), "History frame prompt must enforce anti-anachronism");

// 25. Quick-edit refStyle fallback, provider labels, server-key image profile resolution, and bridge origin guard
assert.equal(imageRefStyleForProvider("GeminiWebExtension"), "natural");
assert.equal(imageRefStyleForProvider("FlowWebExtension"), "natural");
assert.equal(imageRefStyleForProvider("Gemini"), "natural");
assert.equal(imageRefStyleForProvider("OpenAI"), "natural");
assert.equal(imageRefStyleForProvider("CloudflareAI"), "flux2");

const naturalFallbackPlain = parseQuickEditResponse(
  "Maaf gagal membuat JSON",
  VISUAL_STYLE_PRESETS[0].prompt,
  "ubah langit jadi senja",
  "natural",
);
assert.ok(
  naturalFallbackPlain.editPrompt.includes("Edit the attached reference image:"),
  "Natural refStyle fallback must reference the attached reference image",
);
assert.ok(
  !naturalFallbackPlain.editPrompt.includes("Edit image 0:"),
  "Natural refStyle fallback must not emit FLUX.2 image 0 syntax",
);

const naturalFallbackBrokenJson = parseQuickEditResponse(
  '{"editPrompt": "broken',
  VISUAL_STYLE_PRESETS[0].prompt,
  "buat pencahayaan lebih hangat",
  "natural",
);
assert.ok(
  naturalFallbackBrokenJson.editPrompt.includes("Edit the attached reference image:"),
  "Malformed JSON must gracefully fall back instead of throwing",
);

const naturalFallbackEmptyPrompt = parseQuickEditResponse(
  '{"editPrompt":"","updatedVisualDesc":"Warm sunset street"}',
  VISUAL_STYLE_PRESETS[0].prompt,
  "tambahkan hujan rintik",
  "natural",
);
assert.ok(naturalFallbackEmptyPrompt.editPrompt.includes("Edit the attached reference image:"));
assert.equal(naturalFallbackEmptyPrompt.updatedVisualDesc, "Warm sunset street");

const flux2Fallback = parseQuickEditResponse(
  "non-json output",
  VISUAL_STYLE_PRESETS[0].prompt,
  "ganti jaket merah",
  "flux2",
);
assert.ok(flux2Fallback.editPrompt.includes("Edit image 0:"));

const profs = defaultProfiles();
assert.equal(
  formatImageProviderLabel(profs.find((p) => p.id === DEFAULT_FLOW_EXTENSION_ID)!),
  "Google Flow (Nano Banana)",
);
assert.equal(
  formatImageProviderLabel(profs.find((p) => p.id === DEFAULT_EXTENSION_IMAGE_ID)!),
  "Gemini Web Extension",
);
assert.equal(
  formatImageProviderLabel(profs.find((p) => p.id === DEFAULT_GEMINI_ID)!),
  "Gemini API",
);

assert.equal(
  resolveActiveImageProfileId({
    profiles: profs,
    imageProfileId: DEFAULT_CLOUDFLARE_ID,
    hasBrowserKey: () => false,
  }),
  DEFAULT_FLOW_EXTENSION_ID,
  "Legacy CloudflareAI image profile must migrate to Google Flow (Nano Banana)",
);
assert.equal(
  resolveActiveImageProfileId({
    profiles: profs,
    imageProfileId: DEFAULT_ANTHROPIC_ID,
    hasBrowserKey: () => true,
  }),
  DEFAULT_FLOW_EXTENSION_ID,
  "Anthropic profile cannot be used for images and must migrate to Google Flow (Nano Banana)",
);
assert.equal(
  resolveActiveImageProfileId({
    profiles: profs,
    imageProfileId: DEFAULT_GEMINI_ID,
    hasBrowserKey: () => false,
  }),
  DEFAULT_GEMINI_ID,
  "Gemini API profile without browser key must be preserved before runtime serverKeys arrive",
);
assert.equal(
  resolveActiveImageProfileId({
    profiles: profs,
    imageProfileId: DEFAULT_GEMINI_ID,
    hasBrowserKey: () => false,
    serverKeys: { gemini: false, geminiImage: true, openai: false },
  }),
  DEFAULT_GEMINI_ID,
  "Gemini API profile must stay active when server GEMINI_IMAGE_API_KEY is available",
);
assert.equal(
  resolveActiveImageProfileId({
    profiles: profs,
    imageProfileId: DEFAULT_OPENAI_ID,
    hasBrowserKey: () => false,
    serverKeys: { gemini: false, geminiImage: false, openai: true },
  }),
  DEFAULT_OPENAI_ID,
  "OpenAI image profile must stay active when server OPENAI_API_KEY is available",
);
assert.equal(
  resolveActiveImageProfileId({
    profiles: profs,
    imageProfileId: DEFAULT_GEMINI_ID,
    hasBrowserKey: () => false,
    serverKeys: { gemini: false, geminiImage: false, openai: false },
  }),
  DEFAULT_FLOW_EXTENSION_ID,
  "Keyless Gemini image profile with no server key must migrate to Google Flow (Nano Banana)",
);
assert.equal(hasServerImageKeyForKind("Gemini", { gemini: true, geminiImage: false, openai: false }), true);
assert.equal(hasServerImageKeyForKind("OpenAI", { gemini: false, geminiImage: false, openai: false }), false);

assert.equal(
  isTrustedExtensionBridgeEvent({
    isSameWindow: true,
    eventOrigin: "https://nmcgen.rizdwi.workers.dev",
    pageOrigin: "https://nmcgen.rizdwi.workers.dev",
  }),
  true,
);
assert.equal(
  isTrustedExtensionBridgeEvent({
    isSameWindow: false,
    eventOrigin: "https://nmcgen.rizdwi.workers.dev",
    pageOrigin: "https://nmcgen.rizdwi.workers.dev",
  }),
  false,
  "Cross-window postMessage must be rejected even if origin matches",
);
assert.equal(
  isTrustedExtensionBridgeEvent({
    isSameWindow: true,
    eventOrigin: "https://evil.example",
    pageOrigin: "https://nmcgen.rizdwi.workers.dev",
  }),
  false,
  "Mismatched origin must be rejected",
);
assert.equal(
  isTrustedExtensionBridgeEvent({
    isSameWindow: true,
    eventOrigin: "",
    pageOrigin: "null",
  }),
  true,
);

// 26. Google Flow stableAnchorMode keeps locked character anchor(s) constant across panels (upload once, swap prompts only)
const anchorCharA = {
  id: "a_char_aris",
  name: "Aris",
  category: "character" as const,
  roleInScript: "Tokoh utama",
  visualDesc: "Indonesian man in dark coat",
  approved: true,
  isAnchor: true,
  candidates: [{ id: "c1", dataUrl: "data:image/jpeg;base64,AAAA_ARIS", createdAt: 1 }],
  selectedCandidateId: "c1",
};
const locStasiun = {
  id: "a_loc_stasiun",
  name: "Stasiun Lama",
  category: "location" as const,
  roleInScript: "Stasiun hujan",
  visualDesc: "Old rainy station",
  approved: true,
  candidates: [{ id: "c2", dataUrl: "data:image/jpeg;base64,BBBB_STASIUN", createdAt: 1 }],
  selectedCandidateId: "c2",
};
const flowFrame1 = {
  id: "f1",
  index: 1,
  title: "Tiba di peron",
  sceneSummary: "Aris tiba",
  scriptExcerpt: "Aris berdiri di peron stasiun.",
  dialogue: "",
  visualPrompt: "Aris arrives at station",
  shotSize: "WS" as const,
  cameraAngle: "Front" as const,
  assetIds: ["a_char_aris", "a_loc_stasiun"],
  sameLocationAsPrev: false,
  approved: true,
  candidates: [{ id: "fc1", dataUrl: "data:image/jpeg;base64,FRAME1_IMG", createdAt: 1 }],
  selectedCandidateId: "fc1",
};
const flowFrame2 = {
  ...flowFrame1,
  id: "f2",
  index: 2,
  title: "Menyesap kopi",
  visualPrompt: "Aris sips coffee in close-up",
  shotSize: "MS" as const,
  sameLocationAsPrev: true,
};
const stableRefs1 = selectFrameReferences(flowFrame1, [anchorCharA, locStasiun], null, {
  approvedOnly: true,
  stableAnchorMode: true,
});
const stableRefs2 = selectFrameReferences(flowFrame2, [anchorCharA, locStasiun], flowFrame1, {
  approvedOnly: true,
  stableAnchorMode: true,
});
assert.equal(stableRefs1.length, 1);
assert.equal(stableRefs1[0].label, "Aris");
assert.deepEqual(
  stableRefs2.map((r) => r.dataUrl),
  stableRefs1.map((r) => r.dataUrl),
  "stableAnchorMode must keep the exact same anchor reference list across panels without previous-frame churn",
);

// 28. Transition clip mode must chain ALL drawn storyboard panels (zero wasted middle panels!)
const sixPanelFrames = Array.from({ length: 6 }, (_, i) => ({
  ...renderedSegmented.storyboard!.frames[0],
  id: `p6-${i + 1}`,
  segmentId: seg1Target.id,
  panelNumber: i + 1,
  index: i + 1,
  title: `Panel ${i + 1}`,
  candidates: [{ id: `c6-${i + 1}`, dataUrl: `data:image/jpeg;base64,PANEL_${i + 1}`, createdAt: 10 }],
  selectedCandidateId: `c6-${i + 1}`,
}));
const sixPanelProject: NmcProject = {
  ...renderedSegmented,
  storyboard: {
    ...renderedSegmented.storyboard!,
    segments: [{ ...seg1Target, targetPanels: 6 }],
    frames: sixPanelFrames,
  },
};
const allSixTransPlans = buildOmniClipPlans(sixPanelProject, { mode: "transition", durationSec: 6, resolution: "720p" });
assert.equal(allSixTransPlans.length, 5, "6 drawn panels must generate 5 chained transition clips (P1->P2..P5->P6)");
const usedSixFiles = new Set(allSixTransPlans.flatMap((p) => p.images.map((im) => im.fileName)));
assert.equal(usedSixFiles.size, 6, "ALL 6 out of 6 storyboard panels must be used with zero wasted panels");
for (const p of allSixTransPlans) {
  assert.equal(p.images.length, 2, `Transition clip ${p.id} must have both Start and End frame`);
}

// Sparse drawn panels (4 of 6 drawn: P1, P2, P4, P6) -> chains all 4 drawn panels cleanly without gaps
const sparseSixProject: NmcProject = {
  ...sixPanelProject,
  storyboard: {
    ...sixPanelProject.storyboard!,
    frames: sixPanelFrames.map((f, idx) =>
      idx === 2 || idx === 4 ? { ...f, candidates: [], selectedCandidateId: undefined } : f,
    ),
  },
};
const sparseTransPlans = buildOmniClipPlans(sparseSixProject, { mode: "transition", durationSec: 6, resolution: "720p" });
assert.equal(sparseTransPlans.length, 3, "4 drawn panels out of 6 must produce 3 chained clips (P1->P2, P2->P4, P4->P6)");
const usedSparseFiles = new Set(sparseTransPlans.flatMap((p) => p.images.map((im) => im.fileName)));
assert.equal(usedSparseFiles.size, 4, "All 4 drawn panels must be used cleanly without empty half-clips");
for (const p of sparseTransPlans) {
  assert.equal(p.images.length, 2, `Sparse transition clip ${p.id} must still pair two drawn frames`);
}

// 29. Mode A (Flow Ingredients): 0 storyboard panel images required, max 3 approved assets per segment (anchor prioritized), CLI/batch/ZIP clean
const ingProjBase = createStoryboardProject("Hujan di Stasiun Tua", {
  aspectRatio: "9:16",
  genre: "umum",
  editStyle: "classic",
  idea: "Raka bertemu Nadia di Stasiun Lama sambil membawa lentera antik.",
});
const ingProj: NmcProject = {
  ...ingProjBase,
  storyboard: {
    ...ingProjBase.storyboard!,
    scriptText:
      'SEGMEN 1: Pertemuan di Peron\nRaka berdiri di Stasiun Lama sambil memegang Lentera Antik. Raka: "Nadia, kamu datang juga?"\n\nSEGMEN 2: Kereta Terakhir\nNadia tersenyum di Stasiun Lama saat kereta melintas.',
    segments: [
      {
        id: "ing_s1",
        index: 1,
        title: "Pertemuan di Peron",
        locationHint: "Stasiun Lama",
        scriptContent:
          'Raka berdiri di Stasiun Lama sambil memegang Lentera Antik. Raka: "Nadia, kamu datang juga?"',
        targetPanels: 5,
      },
      {
        id: "ing_s2",
        index: 2,
        title: "Kereta Terakhir",
        locationHint: "Stasiun Lama",
        scriptContent: 'Nadia tersenyum di Stasiun Lama saat kereta melintas. Nadia: "Ayo kita berangkat!"',
        targetPanels: 5,
      },
    ],
    assets: [
      {
        id: "ing_prop_extra",
        name: "Payung Hitam",
        category: "prop",
        roleInScript: "Properti tambahan",
        visualDesc: "Black folded umbrella",
        approved: true,
        candidates: [{ id: "ic_p2", dataUrl: "data:image/jpeg;base64,/9j/PAYUNG==", createdAt: 1 }],
        selectedCandidateId: "ic_p2",
      },
      {
        id: "ing_char_nadia",
        name: "Nadia",
        category: "character",
        roleInScript: "Sahabat Raka",
        visualDesc: "Young Indonesian woman in mustard raincoat",
        approved: true,
        candidates: [{ id: "ic_n", dataUrl: "data:image/jpeg;base64,/9j/NADIA==", createdAt: 2 }],
        selectedCandidateId: "ic_n",
      },
      {
        id: "ing_loc_stasiun",
        name: "Stasiun Lama",
        category: "location",
        roleInScript: "Latar utama",
        visualDesc: "Vintage rainy train station platform at dusk",
        approved: true,
        candidates: [{ id: "ic_l", dataUrl: "data:image/jpeg;base64,/9j/STASIUN==", createdAt: 3 }],
        selectedCandidateId: "ic_l",
      },
      {
        id: "ing_anchor_raka",
        name: "Raka",
        category: "character",
        roleInScript: "Tokoh utama",
        visualDesc: "Young Indonesian man in navy denim jacket",
        approved: true,
        isAnchor: true,
        candidates: [{ id: "ic_r", dataUrl: "data:image/jpeg;base64,/9j/RAKA==", createdAt: 4 }],
        selectedCandidateId: "ic_r",
      },
    ],
    // ZERO storyboard frames! Mode A must work with 0 panel images.
    frames: [],
  },
};

const ingPlans = buildOmniClipPlans(ingProj, { mode: "ingredients", durationSec: 8, resolution: "720p" });
assert.equal(ingPlans.length, 2, "Ingredients mode must generate 1 clip per segment even with 0 storyboard frames");
for (const plan of ingPlans) {
  assert.equal(plan.mode, "ingredients");
  assert.equal(plan.durationSec, 8);
  assert.ok(plan.images.length >= 1 && plan.images.length <= 3, `Ingredients clip ${plan.id} must attach 1-3 asset images`);
  assert.equal(plan.images[0].label, "Karakter: Raka", "Locked Character Anchor must occupy Ingredient slot 1");
  assert.ok(plan.images.every((im) => im.fileName.startsWith("assets/")), "All ingredient image paths must live under assets/");
  assert.ok(plan.prompt.includes("ingredient reference"), "Ingredients prompt must instruct Veo to use attached ingredient references");
  assert.ok(plan.prompt.includes("Raka"), "Ingredients prompt must name the anchor character");
}
assert.ok(ingPlans[0].prompt.includes("Nadia, kamu datang juga?"), "Script dialogue must carry into Ingredients prompt even with 0 panels");
assert.ok(
  ingPlans[0].images.some((im) => im.label === "Lokasi: Stasiun Lama"),
  "Mentioned location asset should be included among the 3 ingredients",
);

const ingCli = buildFlowConnectorCliCommand(ingPlans[0], { index: 1, folderSlug: "nmcgen-stasiun" });
assert.ok(ingCli.includes("flow-ingredients-to-video"), "CLI command for ingredients mode must target flow-ingredients-to-video");
assert.equal((ingCli.match(/--image /g) || []).length, 3, "CLI command for ingredients mode must pass all 3 asset images");

const ingBatchJson = JSON.parse(buildOmniBatchJobsJson(ingProj, ingPlans));
assert.equal(ingBatchJson[0].mode, "ingredients");
assert.equal(ingBatchJson[0].ingredients.length, 3);

const ingZipBytes = buildOmniAnimationPackZip(ingProj, ingPlans);
assert.equal(ingZipBytes[0], 0x50);
assert.equal(ingZipBytes[1], 0x4b);
const ingZipText = new TextDecoder("latin1").decode(ingZipBytes);
assert.ok(ingZipText.includes("assets/04_raka.jpg"), "Ingredients ZIP must include anchored character asset file");
assert.ok(ingZipText.includes("flow-ingredients-to-video"), "Ingredients runner script in ZIP must reference flow-ingredients-to-video");

// 30. Short-Film 5-Act Arc, Climax & Complete Ending Guards + Flow Ingredients Arc Cues
for (const g of STORY_GENRE_LIST) {
  assert.equal(g.actTitles.length, 5, `Genre ${g.id} must define a full 5-act short-film structure`);
  assert.ok(/klimaks/i.test(g.actTitles[3]), `Genre ${g.id} Act 4 must explicitly designate the Climax`);
  assert.ok(
    /(resolusi|penutup|kesimpulan|takeaway|warisan|twist)/i.test(g.actTitles[4]),
    `Genre ${g.id} Act 5 must explicitly designate a complete resolution/ending`,
  );
}

const horrorShortPrompt = buildGenerateScriptPrompt({
  projectName: "Bus Malam",
  idea: "Aris naik bus malam terakhir pulang ke desa, ternyata semua penumpang lain adalah korban kecelakaan 10 tahun lalu.",
  genre: "horror",
  visualStyle: VISUAL_STYLE_PRESETS[3].prompt,
  aspectRatio: "9:16",
});
assert.ok(horrorShortPrompt.prompt.includes("TEPAT 8 SEGMEN"), "Default microdrama generator must request 8 segments");
assert.ok(horrorShortPrompt.prompt.includes("Klimaks"), "Generator must lock Climax inside BENANG MERAH");
assert.ok(horrorShortPrompt.prompt.includes("SEGMEN 8"), "Default microdrama generator must instruct writing through SEGMEN 8");
assert.ok(
  /DILARANG mengakhiri cerita menggantung/i.test(horrorShortPrompt.prompt),
  "Horror rules must forbid hollow/hanging endings",
);

const completePrompt = buildCompleteScriptEndingPrompt({
  projectName: "Bus Malam",
  idea: "Aris naik bus malam terakhir",
  genre: "horror",
  incompleteScript: "SEGMEN 1 — Bus Terakhir\nAris duduk di kursi belakang.",
});
assert.ok(completePrompt.prompt.includes("SEGMEN 1") && completePrompt.prompt.includes("SEGMEN 8"));
assert.ok(completePrompt.prompt.includes("Aris duduk di kursi belakang."));

// Truncation & hollow cliffhanger detection
const shortSegs = parseScriptIntoSegments(
  "SEGMEN 1 — Naik Bus\nAris naik bus malam.\n\nSEGMEN 2 — Lampu Redup\nSupir tidak menjawab.",
  [],
  2,
);
assert.equal(isScriptIncompleteOrTruncated(shortSegs).incomplete, true, "2-segment script must be flagged incomplete");

const cutMidSentenceSegs = parseScriptIntoSegments(
  [
    "SEGMEN 1 — Tiket Tua | INT. BUS - MALAM",
    'Aris menemukan karcis tahun 2016 di kursinya. Aris: "Lho, ini punya siapa?"',
    "SEGMEN 2 — Penumpang Bisu | INT. BUS - MALAM",
    'Aris menepuk bahu penumpang di depannya namun kulitnya sedingin es. Aris: "Pak, bangun!"',
    "SEGMEN 3 — Pintu Terkunci | INT. BUS - MALAM",
    'Aris menarik tuas pintu darurat sambil berteriak pada sopir, tetapi pintu tak bergeming.',
    "SEGMEN 4 — Wajah Sopir | INT. BUS - MALAM",
    "Aris menyenter wajah sopir yang ternyata sobek berdarah lalu ia berlari ke jendela belakang dan",
  ].join("\n"),
  [],
  2,
);
assert.equal(isScriptIncompleteOrTruncated(cutMidSentenceSegs).incomplete, true, "Mid-sentence cut-off must be flagged incomplete");

const hollowEndingSegs = parseScriptIntoSegments(
  [
    "SEGMEN 1 — Tiket Tua | INT. BUS - MALAM",
    'Aris menemukan karcis tahun 2016 di kursinya. Aris: "Lho, ini punya siapa?"',
    "SEGMEN 2 — Penumpang Bisu | INT. BUS - MALAM",
    'Aris menepuk bahu penumpang di depannya namun kulitnya dingin. Aris: "Pak?"',
    "SEGMEN 3 — Pintu Terkunci | INT. BUS - MALAM",
    'Aris menarik tuas pintu darurat tetapi terkunci rapat dari luar.',
    "SEGMEN 4 — Jeritan Rem | INT. BUS - MALAM",
    'Sopir memutar spion dan tersenyum pucat ke arah Aris di kursi belakang.',
    "SEGMEN 5 — Kegelapan | INT. BUS - MALAM",
    'Lampu padam lalu semuanya menjadi gelap dan bus terus melaju menembus kabut malam.',
  ].join("\n"),
  [],
  2,
);
assert.equal(isScriptIncompleteOrTruncated(hollowEndingSegs).incomplete, true, "Hollow cliché ending must be flagged incomplete");
const hollowAudit = auditStoryCoherence({
  scriptText: formatSegmentsToScript(hollowEndingSegs),
  segments: hollowEndingSegs,
  storySpine: "Aris terjebak di bus hantu malam hari.",
  frames: [],
  genre: "horror",
});
assert.equal(hollowAudit.ok, false, "auditStoryCoherence must warn on hollow/hanging endings");

const finishedFiveActSegs = parseScriptIntoSegments(
  [
    "SEGMEN 1 — Karcis 2016 | INT. BUS MALAM - HUJAN MALAM",
    'Aris (25, hoodie abu) langsung curiga saat karcis di tangannya bertanggal sepuluh tahun lalu. Aris: "Pak, ini salah cetak?"',
    "SEGMEN 2 — Pantulan Kosong | INT. BUS MALAM - HUJAN MALAM",
    'Aris menoleh ke kaca jendela dan menyadari semua penumpang lain tidak punya bayangan. Aris beranjak maju sambil menggenggam senter ponsel.',
    "SEGMEN 3 — Rem Blong | INT. BUS MALAM - HUJAN MALAM",
    'Sopir mengunci pintu otomatis sambil tancap gas menuju jurang berkabut. Aris: "Berhenti! Turunkan aku sekarang!"',
    "SEGMEN 4 — Pecah Kaca | INT. BUS MALAM - HUJAN MALAM",
    'Aris menghantam kaca darurat dengan palu merah saat bayangan sopir menerjangnya, lalu melompat keluar ke semak basah tepat sebelum bus jatuh ke jurang.',
    "SEGMEN 5 — Nama di Nisan | EXT. TEPI JALAN - SUBUH",
    'Aris terengah selamat di aspal, namun matanya membeku melihat koran tua di pos jaga bertuliskan kecelakaan bus 2016 dengan daftar korban: Aris Pratama. Aris: "Berarti aku..." lalu senyumnya memudar saat fajar menyinari nisan dirinya sendiri.',
  ].join("\n"),
  [],
  2,
);
assert.equal(isScriptIncompleteOrTruncated(finishedFiveActSegs).incomplete, false, "Complete 5-act story with climax & twist must pass completeness check");
const finishedAudit = auditStoryCoherence({
  scriptText: formatSegmentsToScript(finishedFiveActSegs),
  segments: finishedFiveActSegs,
  storySpine: "Aris curiga pada bus malam -> terjebak menuju jurang -> memecahkan kaca darurat di klimaks -> twist koran tua membuktikan ia sebenarnya korban 2016.",
  frames: [],
  genre: "horror",
});
assert.equal(finishedAudit.ok, true, "Complete 5-act horror story must pass auditStoryCoherence");

// Flow Ingredients 5-segment arc cues inject Climax on Seg 4 and Resolution on Seg 5
const fiveActIngProj: NmcProject = {
  ...ingProj,
  storyboard: {
    ...ingProj.storyboard!,
    segments: finishedFiveActSegs,
    scriptText: formatSegmentsToScript(finishedFiveActSegs),
  },
};
const fiveActPlans = buildOmniClipPlans(fiveActIngProj, { mode: "ingredients", durationSec: 8, resolution: "720p" });
assert.equal(fiveActPlans.length, 5);
assert.ok(fiveActPlans[0].prompt.includes("Opening Hook"), "Seg 1 Ingredients prompt must include Opening Hook cue");
assert.ok(fiveActPlans[2].prompt.includes("Breathless Crisis & Visual Spectacle"), "Seg 3 Ingredients prompt must include Crisis spectacle cue");
assert.ok(fiveActPlans[3].prompt.includes("Peak Dramatic Climax"), "Seg 4 Ingredients prompt must include Peak Dramatic Climax cue");
assert.ok(fiveActPlans[4].prompt.includes("Final Resolution") && fiveActPlans[4].prompt.includes("Absolute Plot Twist"), "Seg 5 Ingredients prompt must include Final Resolution & Absolute Plot Twist cue");

// Unclosed <think> stripping in extractWorkersAiText
assert.equal(
  extractWorkersAiText({ response: "SEGMEN 1 — Aksi\nAris berlari.<think>internal draft leak" }),
  "SEGMEN 1 — Aksi\nAris berlari.",
);
assert.equal(
  extractWorkersAiText({ response: "<think>cut off while thinking without closing tag" }),
  "",
);

// 31. Writers' Room 2-Stage Engine, Fresh Idea+Twist Spark & Flagship Creative Model Routing
assert.equal(
  CLOUDFLARE_CREATIVE_TEXT_MODELS[0],
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "Creative storytelling must prioritize flagship 70B FP8-fast ahead of tiny 12B",
);
assert.ok(
  CLOUDFLARE_CREATIVE_TEXT_MODELS.includes("@cf/aisingapore/gemma-sea-lion-v4-27b-it"),
  "Creative chain must include Indonesian-fluent SEA-LION 27B",
);
assert.equal(GEMINI_CREATIVE_TEXT_MODELS[0], "gemini-2.5-pro");

const bpPrompt = buildStoryBlueprintPrompt({
  projectName: "Bus Malam",
  idea: "Penumpang bus malam menemukan nomor kursinya tercetak terbalik.",
  genre: "horror",
  existingScript: "SEGMEN 1 — Duduk\nIa hanya duduk menatap jendela gelap.",
});
assert.ok(bpPrompt.prompt.includes("KLISE YANG DIBUANG"), "Blueprint architect must explicitly reject predictable clichés");
assert.ok(bpPrompt.prompt.includes("BENIH PETUNJUK"), "Blueprint architect must plant Chekhov's Guns");
assert.ok(bpPrompt.prompt.includes("ABSOLUT PLOT TWIST"), "Blueprint architect must engineer an Absolute Plot Twist");
assert.ok(bpPrompt.prompt.includes("duduk menatap jendela gelap"), "Blueprint architect must receive existing weak draft when doctoring");

const scriptedWithBp = buildGenerateScriptPrompt({
  projectName: "Bus Malam",
  idea: "Penumpang bus malam menemukan nomor kursinya tercetak terbalik.",
  genre: "horror",
  visualStyle: VISUAL_STYLE_PRESETS[3].prompt,
  aspectRatio: "9:16",
  storyBlueprint: "ABSOLUT PLOT TWIST (SEGMEN 5): Bus ini adalah brankas waktu milik sang penumpang sendiri.",
});
assert.ok(scriptedWithBp.prompt.includes("CETAK BIRU SPEKTAKEL & ABSOLUT PLOT TWIST"));
assert.ok(scriptedWithBp.prompt.includes("brankas waktu"));

const sparkPrompt = buildFreshIdeaSparkPrompt({ genre: "umum", seedTopic: "jam tangan tua" });
assert.ok(sparkPrompt.prompt.includes("jam tangan tua"));
assert.ok(sparkPrompt.prompt.includes("JUDUL:") && sparkPrompt.prompt.includes("IDE:"));
const parsedSpark = parseFreshIdeaSparkResponse(
  '**JUDUL:** "Detik yang Dicuri"\n**IDE:** Damar mencuri jam saku dari lelang gelap demi menyelamatkan adiknya, lalu menyadari setiap detik yang diputar mundur justru menghapus ingatannya sendiri—dan pembeli misterius di lelang itu adalah dirinya dari masa depan.',
);
assert.equal(parsedSpark.title, "Detik yang Dicuri");
assert.ok(parsedSpark.idea.includes("Damar mencuri jam saku"));

// 32. Dual Gemini Text Routing (Gemini Web Extension zero-key + Gemini API with key) & 3D Anchor Anti-Hardcoded Clone Audit
const gemWebDisc = classifyAndRankModels("GeminiWebExtension", []);
assert.deepEqual(gemWebDisc.textModels, ["gemini-web"], "GeminiWebExtension must advertise gemini-web text capability");
assert.deepEqual(gemWebDisc.imageModels, ["gemini-web"]);

const allProfs = defaultProfiles();
assert.equal(
  resolveActiveTextProfileId({
    profiles: allProfs,
    textProfileId: DEFAULT_GEMINI_ID,
    hasBrowserKey: () => false,
    serverKeys: { cloudflareAi: true, gemini: false, geminiImage: false, openai: false },
  }),
  DEFAULT_EXTENSION_IMAGE_ID,
  "Without Gemini API key, Gemini text must resolve cleanly to zero-key Gemini Web Extension",
);
assert.equal(
  resolveActiveTextProfileId({
    profiles: allProfs,
    textProfileId: DEFAULT_GEMINI_ID,
    hasBrowserKey: (id) => id === DEFAULT_GEMINI_ID,
    serverKeys: { cloudflareAi: true, gemini: false, geminiImage: false, openai: false },
  }),
  DEFAULT_GEMINI_ID,
  "With browser Gemini API key, text must stay on Gemini API",
);
assert.equal(
  resolveActiveTextProfileId({
    profiles: allProfs,
    textProfileId: DEFAULT_GEMINI_ID,
    hasBrowserKey: () => false,
    serverKeys: { cloudflareAi: true, gemini: true, geminiImage: false, openai: false },
  }),
  DEFAULT_GEMINI_ID,
  "With server GEMINI_API_KEY, text must stay on Gemini API",
);
assert.equal(
  resolveActiveTextProfileId({
    profiles: allProfs,
    textProfileId: DEFAULT_CLOUDFLARE_ID,
    hasBrowserKey: () => false,
    serverKeys: { cloudflareAi: true, gemini: false, geminiImage: false, openai: false },
  }),
  DEFAULT_CLOUDFLARE_ID,
  "Explicit Cloudflare fallback choice must remain respected",
);

// 3D Anchor Audit: inferDefaultAnchorProfile must derive unique traits per character, NEVER clone Raka/Sari presets
const charA = inferDefaultAnchorProfile({
  id: "c_damar",
  name: "Damar",
  roleInScript: "Kondektur bus malam memakai seragam hijau tua dan kacamata tipis",
  visualDesc: "38-year-old bus conductor in dark green uniform shirt wearing eyeglasses",
});
const charB = inferDefaultAnchorProfile({
  id: "c_genta",
  name: "Genta",
  roleInScript: "Remaja kurus berjaket hoodie kuning membawa tas ransel",
  visualDesc: "Slim 19-year-old boy in yellow hoodie carrying a worn backpack",
});
assert.equal(charA.jacketStyle, "shirt", "Uniformed conductor must infer shirt, not hardcoded denim");
assert.equal(charA.shirtColor, "#2a4d3e", "Green uniform must infer green shirtColor");
assert.equal(charA.accessory, "glasses", "Eyeglasses must be inferred dynamically");
assert.equal(charA.distinctiveNotes, "", "Inferred anchor profile must never stamp hardcoded preset distinctiveNotes");
assert.equal(charB.jacketStyle, "hoodie");
assert.equal(charB.shirtColor, "#c4841d", "Yellow hoodie must infer yellow/mustard shirtColor");
assert.equal(charB.bodyBuild, "slim");
assert.equal(charB.signatureProp, "bag");
assert.notEqual(charA.shirtColor, charB.shirtColor, "Distinct characters must never get identical clone outfits");

const lockedBusConductor = buildLockedIdentityDirective({
  id: "c_damar",
  name: "Damar",
  category: "character",
  roleInScript: "Kondektur bus",
  visualDesc: "38-year-old weathered bus conductor in faded teal uniform with brass whistle",
  approved: true,
  candidates: [],
  isAnchor: true,
  anchorProfile: charA,
});
assert.ok(
  lockedBusConductor.includes("faded teal uniform with brass whistle"),
  "buildLockedIdentityDirective must preserve character's real visualDesc instead of overwriting with hardcoded 3D template",
);
assert.equal(
  lockedBusConductor.includes("stylized smooth 3D animated character"),
  false,
  "Default stylized anchor must not stamp hardcoded 3D CGI boilerplate onto unique characters",
);

const blankA = createBlankAnchorProfile("seed_alpha");
const blankB = createBlankAnchorProfile("seed_beta_99");
assert.equal(blankA.distinctiveNotes, "");
assert.equal(blankA.signatureProp, "none");
const randProf = randomizeAnchorProfile(blankA);
assert.ok(randProf.shirtColor.startsWith("#") && randProf.scale >= 0.9 && randProf.scale <= 1.15);
assert.notEqual(
  JSON.stringify([blankA.gender, blankA.shirtColor, blankA.jacketStyle, blankA.bodyBuild]),
  JSON.stringify([blankB.gender, blankB.shirtColor, blankB.jacketStyle, blankB.bodyBuild]),
  "Blank anchor profiles with different seeds must vary instead of cloning Raka",
);

// 33. Flow-Only Continuity Engine: VO Extraction, Voice Cast Lock, Continuity Bible, Scene Bridge & Consistent Ingredients
const voSegs = extractVoForAllSegments(
  [
    {
      id: "vseg1",
      index: 1,
      title: "Peron Berkabut",
      locationHint: "EXT. STASIUN LAMA - MALAM",
      scriptContent:
        'NARASI: Hujan turun sejak pukul sebelas.\nRaka (berbisik): "Nadia, kamu yakin jam ini berhenti?"',
      targetPanels: 2,
    },
    {
      id: "vseg2",
      index: 2,
      title: "Langkah Mendekat",
      locationHint: "EXT. STASIUN LAMA - MALAM",
      scriptContent: 'Raka menoleh cepat saat lampu peron berkedip. Nadia: "Jangan lihat ke belakang!"',
      targetPanels: 2,
    },
    {
      id: "vseg3",
      index: 3,
      title: "Ruang Arsip",
      locationHint: "INT. GUDANG ARSIP - MALAM",
      scriptContent: 'Raka membuka pintu besi Gudang Arsip dan menemukan foto dirinya sendiri. Raka: "Ini mustahil."',
      targetPanels: 2,
    },
  ],
  ingProj.storyboard!.assets,
);

assert.equal(voSegs[0].voLines?.length, 2, "Should extract narrator VO + spoken dialogue");
assert.equal(voSegs[0].voLines?.[0].kind, "narration");
assert.equal(voSegs[0].voLines?.[1].kind, "dialogue");
assert.equal(voSegs[0].voLines?.[1].speaker, "Raka");
assert.equal(voSegs[0].voLines?.[1].delivery, "berbisik");
assert.equal(voWordBudget(8), 15);
assert.equal(voBudgetStatus(voSegs[0].voLines, 8).over, false);
assert.equal(
  voBudgetStatus([{ id: "long1", kind: "narration", text: "satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas dua belas tiga belas empat belas lima belas enam belas" }], 8).over,
  true,
  "Over-budget VO line must be flagged for 8s Flow clip",
);

const voAiPrompt = buildVoExtractionPrompt({
  projectName: "Stasiun Lama",
  segments: voSegs,
  assets: ingProj.storyboard!.assets,
  durationSec: 8,
});
assert.ok(voAiPrompt.prompt.includes("MAKSIMAL 15 kata"));
const parsedVo = parseVoExtractionResponse(
  '```json\n{"narratorVoice":"deep Indonesian male narrator","voices":[{"name":"Raka","voice":"adult male, tense, hoarse"}],"segments":[{"index":1,"lines":[{"kind":"dialogue","speaker":"Raka","delivery":"panik","text":"Jam ini mati!"}]}]}\n```',
  voSegs,
);
assert.ok(parsedVo && parsedVo.narratorVoice === "deep Indonesian male narrator");
assert.equal(parsedVo!.segments[0].voLines?.[0].text, "Jam ini mati!");
assert.equal(parsedVo!.voices[0].voice, "adult male, tense, hoarse");

const lockedCast = reconcileVoiceCast(voSegs, ingProj.storyboard!.assets, parsedVo!.voices);
assert.ok(lockedCast.some((v) => v.name === "Raka" && v.voice === "adult male, tense, hoarse"));
assert.ok(lockedCast.some((v) => v.name === "Nadia" && v.voice.includes("female")));

assert.equal(isSameLocation(voSegs[0], voSegs[1]), true);
assert.equal(isSameLocation(voSegs[1], voSegs[2]), false);

const continuityProj: NmcProject = {
  ...ingProj,
  storyboard: {
    ...ingProj.storyboard!,
    segments: voSegs,
    scriptText: formatSegmentsToScript(voSegs),
    narratorVoice: "calm low Indonesian male narrator",
    voiceCast: lockedCast,
    continuityNotes: "Steady midnight drizzle and wet reflections on dark tiles",
    assets: [
      ...ingProj.storyboard!.assets,
      {
        id: "ing_loc_gudang",
        name: "Gudang Arsip",
        category: "location",
        roleInScript: "Ruang arsip tua",
        visualDesc: "Dusty archive room filled with rusted metal cabinets",
        approved: true,
        candidates: [{ id: "ic_g", dataUrl: "data:image/jpeg;base64,/9j/GUDANG==", createdAt: 5 }],
        selectedCandidateId: "ic_g",
      },
    ],
    frames: [],
  },
};

const bible = buildContinuityBible(continuityProj.storyboard!);
assert.ok(bible.includes("CONTINUITY LOCK") && bible.includes("Steady midnight drizzle"));
assert.ok(bible.includes("Raka") && bible.includes("Nadia"));

const contPlans = buildOmniClipPlans(continuityProj, { mode: "ingredients", durationSec: 8, resolution: "720p" });
assert.equal(contPlans.length, 3);
// Clip 1 & Clip 2 are same location: must keep IDENTICAL ingredient set & slot order + Direct continuation bridge
assert.deepEqual(
  contPlans[0].images.map((im) => im.label),
  contPlans[1].images.map((im) => im.label),
  "Consecutive clips in the same location must lock identical Ingredients assets in identical slot order",
);
assert.equal(contPlans[1].sameLocationAsPrev, true);
assert.ok(contPlans[1].prompt.includes("Direct continuation: this clip starts at the exact moment"));
// Clip 3 switches location to Gudang Arsip: must preserve Anchor in Slot 1, swap in Gudang Arsip, and use location transition bridge
assert.equal(contPlans[2].sameLocationAsPrev, false);
assert.equal(contPlans[2].images[0].label, "Karakter: Raka");
assert.ok(contPlans[2].images.some((im) => im.label === "Lokasi: Gudang Arsip"));
assert.ok(contPlans[2].prompt.includes("Continuity from previous clip"));
// Every clip must embed identical Continuity Bible, locked voices, and negative guardrails
for (const cp of contPlans) {
  assert.ok(cp.prompt.includes(bible), `Clip ${cp.id} must embed identical Continuity Bible`);
  assert.ok(cp.prompt.includes("Avoid: unrelated location changes"), `Clip ${cp.id} must include anti-drift guardrails`);
}
assert.ok(contPlans[0].prompt.includes("calm low Indonesian male narrator"));
assert.ok(contPlans[0].prompt.includes("adult male, tense, hoarse"));
assert.equal(contPlans[0].relayPrompt, undefined, "Opening clip must use Ingredients, not relay frame");
assert.ok(
  contPlans[1].relayPrompt && contPlans[1].relayPrompt.startsWith("Continue seamlessly in one unbroken 8-second"),
  "Same-location follow-up clip must provide a seamless relayPrompt starting from the previous clip's last frame",
);
assert.equal(contPlans[2].relayPrompt, undefined, "Location-change clip must fall back to Ingredients, not relay frame");

// AI Veo Shot Director compiler: lean front-loaded English choreography
const dirPrompt = buildFlowDirectorPromptsPrompt({
  projectName: "Stasiun Lama",
  sb: continuityProj.storyboard!,
  segments: voSegs,
  durationSec: 8,
});
assert.ok(dirPrompt.prompt.includes("STRICT PHYSICAL BATON-PASS"));
const directedSegs = parseFlowDirectorPromptsResponse(
  JSON.stringify({
    segments: [
      {
        index: 1,
        startPose: "Wide shot of rain-soaked station platform with Raka checking his stopped wristwatch",
        actionPrompt: "Slow steady dolly push-in as Raka steps beneath the flickering amber platform lamp, turning his stopped watch toward Nadia while rain streaks across the dark tracks.",
        endPose: "Medium two-shot of Raka and Nadia facing each other under the amber lamp",
        sfx: "steady midnight rain, distant train rumble, soft watch tick",
      },
      {
        index: 2,
        startPose: "Medium two-shot of Raka and Nadia facing each other under the amber lamp",
        actionPrompt: "Continuous handheld push-in as the overhead lamp flickers violently and heavy footsteps echo from behind; Raka whips his head toward the shadows while Nadia grabs his denim sleeve in panic.",
        endPose: "Tight close-up of Raka staring wide-eyed into the dark archway with Nadia clutching his sleeve",
        sfx: "buzzing fluorescent flicker, wet approaching footsteps, rain",
      },
    ],
  }),
  voSegs,
);
assert.ok(directedSegs && directedSegs[0].flowShot?.actionPrompt.includes("Slow steady dolly push-in"));
const directedProj: NmcProject = {
  ...continuityProj,
  storyboard: { ...continuityProj.storyboard!, segments: directedSegs! },
};
const directedPlans = buildOmniClipPlans(directedProj, { mode: "ingredients", durationSec: 8, resolution: "720p" });
assert.equal(directedPlans[0].hasFlowShot, true);
assert.ok(directedPlans[0].prompt.length < 1600, `Directed Veo prompt must stay lean (<1600 chars), got ${directedPlans[0].prompt.length}`);
assert.ok(
  directedPlans[0].prompt.indexOf("Slow steady dolly push-in") < directedPlans[0].prompt.indexOf("CONTINUITY LOCK"),
  "Physical camera action must be front-loaded BEFORE the Continuity Lock footer so Veo executes the story",
);
assert.ok(
  directedPlans[1].relayPrompt!.includes("Medium two-shot of Raka and Nadia") &&
    directedPlans[1].relayPrompt!.includes("Continuous handheld push-in"),
  "Relay prompt must baton-pass endPose -> startPose into the next single-take shot",
);

// 34. End-to-End Story-Thread & Anti-Jump Continuity Guarantees
const dualHeaderScript = [
  "BENANG MERAH: Damar menemukan rekaman suara di ruang kontrol stasiun hujan -> alarm mengunci pintu -> suara rekaman membalik pelakunya.",
  "CONTINUITY: Steady midnight rain outside control-room glass, dark olive jacket, flickering amber console light.",
  "",
  "SEGMEN 1 — Sinyal Palsu | INT. RUANG KONTROL STASIUN - HUJAN MALAM",
  'Damar menatap konsol berkedip sambil memutar kaset lama. Damar: "Kereta ini seharusnya kosong."',
  "",
  "SEGMEN 2 — Pintu Terkunci | INT. SUDUT RUANG KONTROL STASIUN (DEKAT PINTU) - TENGAH MALAM",
  'Pintu baja langsung mengunci otomatis saat kaset berbunyi. Damar: "Siapa di balik kaca itu?"',
  "",
  "SEGMEN 3 — Balasan Radio | INT. DALAM RUANG KONTROL STASIUN - HUJAN MALAM",
  'Layar konsol menyala merah memutar suara langkah kaki mendekat. Damar: "Kunci daruratnya hilang!"',
  "",
  "SEGMEN 4 — Benturan Kaca | INT. RUANG KONTROL STASIUN - HUJAN MALAM",
  'Damar menghantam tuas pemutus listrik hingga percikan biru menyambar ruangan. Damar: "Keluar sekarang!"',
  "",
  "SEGMEN 5 — Suara Sendiri | INT. RUANG KONTROL STASIUN - HUJAN MALAM",
  'Lampu darurat menyala memperlihatkan pantulan Damar sendiri memutar kaset yang sama dengan senyum dingin. Damar: "Semua berjalan sesuai jadwal."',
].join("\n");

const parsedDual = extractStorySpineFromScript(dualHeaderScript);
assert.ok(parsedDual.storySpine.includes("Damar menemukan rekaman"));
assert.ok(parsedDual.continuityNotes.includes("Steady midnight rain outside control-room glass"));
assert.equal(parsedDual.cleanScript.startsWith("SEGMEN 1"), true);

const dualSegs = parseScriptIntoSegments(dualHeaderScript, [], 2);
assert.equal(dualSegs.length, 5);
// Smart sub-area location matching recognizes all 5 clips happen inside the SAME control room!
assert.equal(isSameLocation(dualSegs[0], dualSegs[1]), true, "Sub-area parenthetical variations must match same location");
assert.equal(isSameLocation(dualSegs[1], dualSegs[2]), true, "Interior qualifier variations must match same location");
const dualLocs = countDistinctLocations(dualSegs);
assert.equal(dualLocs.count, 1, "All 5 control-room variants must consolidate into 1 distinct location");
assert.equal(dualLocs.relayPairs, 4, "All 4 follow-up clips must qualify for Estafet Seamless relay");

// Excessive location-hopping across 5 clips must trigger coherence warning
const hoppyScript = [
  "BENANG MERAH: Tokoh mengejar petunjuk di berbagai tempat sampai ketemu.",
  "SEGMEN 1 — Awal | EXT. PASAR PAGI - PAGI",
  'Genta berlari melewati kios sayur sambil memegang amplop. Genta: "Dia kabur!"',
  "SEGMEN 2 — Jejak | INT. PERPUSTAKAAN KOTA - SIANG",
  'Genta membuka buku tua di rak belakang. Genta: "Ini alamatnya."',
  "SEGMEN 3 — Kejaran | EXT. JEMBATAN PELABUHAN - SORE",
  'Genta melompati pagar pelabuhan mengejar bayangan. Genta: "Berhenti!"',
  "SEGMEN 4 — Konfrontasi | INT. PABRIK BESI - MALAM",
  'Genta menyudutkan pelaku di depan tungku panas. Genta: "Serahkan kuncinya!"',
  "SEGMEN 5 — Akhir | EXT. ATAP APARTEMEN - MALAM",
  'Pelaku membuka topeng dan menyerahkan kunci kepada Genta dengan tenang. Genta: "Akhirnya selesai."',
].join("\n");
const hoppySegs = parseScriptIntoSegments(hoppyScript, [], 2);
const hoppyAudit = auditStoryCoherence({
  scriptText: extractStorySpineFromScript(hoppyScript).cleanScript,
  segments: hoppySegs,
  storySpine: extractStorySpineFromScript(hoppyScript).storySpine,
  frames: [],
});
assert.equal(hoppyAudit.ok, false, "Jumping across 5 unrelated locations in 5 short clips must fail coherence audit");
assert.equal(hoppyAudit.locationCount, 5);
assert.ok(hoppyAudit.warnings.some((w) => w.includes("Terlalu banyak pindah tempat")));

// Writers' Room blueprint & script prompts enforce Flow continuity + baton-pass + CONTINUITY header
const bpPromptCheck = buildStoryBlueprintPrompt({
  projectName: "Sinyal Stasiun",
  idea: "Petugas stasiun terjebak rekaman suaranya sendiri",
  genre: "horror",
});
assert.ok(bpPromptCheck.prompt.includes("LOKASI & WAKTU TUNGGAL") && bpPromptCheck.prompt.includes("RANTAI ESTAFET 8 SEGMEN"));
const genPromptCheck = buildGenerateScriptPrompt({
  projectName: "Sinyal Stasiun",
  idea: "Petugas stasiun terjebak rekaman suaranya sendiri",
  genre: "horror",
  visualStyle: "cinematic neo-noir",
  aspectRatio: "16:9",
});
assert.ok(genPromptCheck.prompt.includes("CONTINUITY:") && genPromptCheck.prompt.includes("HEADER LOKASI PERSIS IDENTIK"));

// VO Director carries storySpine and parses continuityNotes
const voWithSpinePrompt = buildVoExtractionPrompt({
  projectName: "Sinyal Stasiun",
  segments: dualSegs,
  assets: [],
  durationSec: 8,
  storySpine: parsedDual.storySpine,
  genreLabel: "Horror / Misteri",
});
assert.ok(voWithSpinePrompt.prompt.includes("Damar menemukan rekaman"));
const voWithContParsed = parseVoExtractionResponse(
  JSON.stringify({
    narratorVoice: "deep calm Indonesian male voice",
    continuityNotes: "Rainy midnight control room, amber console glow, Damar wears olive jacket",
    voices: [{ name: "Damar", voice: "adult Indonesian male voice, tense" }],
    segments: [{ index: 1, lines: [{ kind: "dialogue", speaker: "Damar", delivery: "pelan", text: "Kereta ini seharusnya kosong." }] }],
  }),
  dualSegs,
);
assert.ok(voWithContParsed?.continuityNotes?.includes("amber console glow"));

// Auto-Anchor promotion: when no Anchor exists yet, primary protagonist becomes Anchor for Flow Slot 1
const autoAnchored = mergeExtractedWithAnchoredAssets(
  [],
  [
    {
      id: "char_damar",
      name: "Damar",
      category: "character",
      roleInScript: "Petugas kontrol utama (Segmen 1-5)",
      visualDesc: "Indonesian man in his 30s wearing a damp dark olive jacket",
      approved: false,
      candidates: [],
    },
    {
      id: "loc_ctrl",
      name: "Ruang Kontrol Stasiun",
      category: "location",
      roleInScript: "Lokasi utama",
      visualDesc: "Dim vintage railway control room at midnight in heavy rain",
      approved: false,
      candidates: [],
    },
  ],
);
assert.equal(autoAnchored[0].isAnchor, true, "Primary protagonist must be auto-promoted to Anchor when none exists");
assert.ok(autoAnchored[0].anchorProfile, "Auto-promoted protagonist must receive default anchorProfile");

// Flow Director prompt enforces anti-slideshow mid-motion and parses storyGoal
assert.ok(dirPrompt.prompt.includes("NO STATIC ASSET POSING / NO SLIDESHOW"));
const directedWithGoal = parseFlowDirectorPromptsResponse(
  JSON.stringify({
    segments: [
      {
        index: 1,
        storyGoal: "Damar menemukan kaset rekaman aneh yang mengunci pintu",
        startPose: "Damar leans over flickering console pressing play on an old cassette deck",
        actionPrompt: "Handheld push-in as Damar taps the cassette deck, harsh static bursts out and the heavy steel door slams locked behind him.",
        endPose: "Damar whips around toward the locked steel door gripping the glowing flashlight",
        sfx: "cassette click, harsh tape hiss, heavy steel bolt locking, night rain",
      },
    ],
  }),
  dualSegs,
);
assert.equal(directedWithGoal?.[0].flowShot?.storyGoal, "Damar menemukan kaset rekaman aneh yang mengunci pintu");

// --- 35. Stale Orion/Chrome Extension Context Detection (v2.9.2) ---
assert.equal(
  isStaleBridgeContextError("undefined is not an object (evaluating 'ext.runtime.sendMessage')"),
  true,
  "Orion iOS ext.runtime.sendMessage TypeError must be classified as stale extension context",
);
assert.equal(
  isStaleBridgeContextError("Extension context invalidated."),
  true,
  "Chrome/Safari context invalidated error must be classified as stale extension context",
);
assert.equal(
  isStaleBridgeContextError("Some custom message", "CONTEXT_INVALIDATED"),
  true,
  "Explicit CONTEXT_INVALIDATED code must be classified as stale extension context",
);
assert.equal(
  isStaleBridgeContextError("Tab Google Flow belum terbuka."),
  false,
  "Normal missing-tab errors must NOT be classified as stale extension context",
);
assert.ok(
  STALE_BRIDGE_RECOVERY_MESSAGE.includes("Refresh"),
  "Recovery message must instruct the user to refresh the nmcGen tab",
);

// --- 36. Extension ZIP Integrity, Orion iOS FAT ZIP Hygiene, onConnect Contract & Live Round-Trip (v2.9.5) ---
function readZipEntries(zipPath: URL): {
  entries: Map<string, Buffer>;
  orderedNames: string[];
  dirEntryCount: number;
  maxExtraLen: number;
} {
  const buf = readFileSync(zipPath);
  const entries = new Map<string, Buffer>();
  const orderedNames: string[] = [];
  let dirEntryCount = 0;
  let maxExtraLen = 0;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, `Valid EOCD required in ${zipPath.pathname}`);
  const total = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < total; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (extraLen > maxExtraLen) maxExtraLen = extraLen;
    orderedNames.push(name);
    assert.equal(name.includes("\\"), false, `ZIP entry "${name}" must use POSIX forward slashes`);
    if (name.endsWith("/")) {
      dirEntryCount += 1;
      continue;
    }
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    if (lhExtraLen > maxExtraLen) maxExtraLen = lhExtraLen;
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    const raw = method === 0 ? comp : inflateRawSync(comp);
    entries.set(name, raw);
  }
  return { entries, orderedNames, dirEntryCount, maxExtraLen };
}

for (const zipFile of ["nmcgen_browser_extension.zip", "nmcgen_orion_extension.zip"] as const) {
  const { entries: files, orderedNames, dirEntryCount, maxExtraLen } = readZipEntries(
    new URL(`../public/extensions/${zipFile}`, import.meta.url),
  );
  assert.equal(
    dirEntryCount,
    0,
    `${zipFile} must NOT contain explicit directory entries (breaks Orion iOS Install from File)`,
  );
  assert.equal(
    maxExtraLen,
    0,
    `${zipFile} must use pure FAT v2.0 ZIP with zero Unix extra fields (0x5455/0x7875)`,
  );
  assert.equal(
    orderedNames[0],
    "manifest.json",
    `${zipFile} must place manifest.json cleanly as the first root entry`,
  );
  const mf = JSON.parse(files.get("manifest.json")!.toString("utf8")) as { version: string };
  assert.equal(mf.version, "2.9.5", `${zipFile} manifest.json must be v2.9.5`);
  for (const [entryName, data] of files.entries()) {
    if (entryName.endsWith(".js")) {
      new vm.Script(data.toString("utf8"), { filename: `${zipFile}/${entryName}` });
    }
  }
  const bgSrc = files.get("background.js")!.toString("utf8");
  const cnSrc = files.get("content_nmcgen.js")!.toString("utf8");
  const flowSrc = files.get("content_flow.js")!.toString("utf8");
  const gemSrc = files.get("content_gemini.js")!.toString("utf8");
  if (cnSrc.includes(".connect(")) {
    assert.ok(
      bgSrc.includes("onConnect.addListener") && bgSrc.includes("BRIDGE_RESPONSE"),
      `${zipFile}: background.js MUST register onConnect.addListener and reply BRIDGE_RESPONSE whenever content_nmcgen.js uses runtime.connect()`,
    );
  }
  assert.ok(
    bgSrc.includes("quick: true") && bgSrc.includes("2600"),
    `${zipFile}: background.js handlePingBridge must use bounded fast probe (<=2.6s) so frozen iOS tabs never cause 5s PING_BRIDGE timeout`,
  );
  assert.ok(
    flowSrc.includes("FLOW_POLICY_ERROR_RE") && flowSrc.includes('"POLICY_REJECTED"'),
    `${zipFile}: content_flow.js must detect Google Flow policy rejection and return POLICY_REJECTED`,
  );
  assert.ok(
    flowSrc.includes("trySelectVideoDuration"),
    `${zipFile}: content_flow.js must wire durationSec selector via trySelectVideoDuration`,
  );
  assert.ok(
    gemSrc.includes("GEMINI_IMG_REFUSAL_RE") && gemSrc.includes('"POLICY_REJECTED"'),
    `${zipFile}: content_gemini.js must detect Gemini text-only policy refusal and return POLICY_REJECTED`,
  );
}

// Live mock Chrome MV3 round-trip of real browser extension background.js + content_nmcgen.js
{
  const { entries: files } = readZipEntries(new URL("../public/extensions/nmcgen_browser_extension.zip", import.meta.url));
  const bgSrc = files.get("background.js")!.toString("utf8");
  const cnSrc = files.get("content_nmcgen.js")!.toString("utf8");

  const connectListeners: Array<(port: unknown) => void> = [];
  const messageListeners: Array<(msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown> = [];
  let dropNextPortOnPost = false;

  const mockChrome = {
    runtime: {
      lastError: null as { message: string } | null,
      onConnect: { addListener: (fn: (port: unknown) => void) => connectListeners.push(fn) },
      onMessage: {
        addListener: (fn: (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown) =>
          messageListeners.push(fn),
      },
      onInstalled: { addListener: () => {} },
      connect: ({ name }: { name: string }) => {
        const clientMsgListeners: Array<(m: unknown) => void> = [];
        const clientDiscListeners: Array<() => void> = [];
        const bgMsgListeners: Array<(m: unknown) => void> = [];
        const bgDiscListeners: Array<() => void> = [];
        const bgPort = {
          name,
          sender: { tab: { id: 101 } },
          onMessage: { addListener: (fn: (m: unknown) => void) => bgMsgListeners.push(fn) },
          onDisconnect: { addListener: (fn: () => void) => bgDiscListeners.push(fn) },
          postMessage: (m: unknown) => queueMicrotask(() => clientMsgListeners.forEach((fn) => fn(m))),
          disconnect: () => clientDiscListeners.forEach((fn) => fn()),
        };
        const clientPort = {
          name,
          onMessage: { addListener: (fn: (m: unknown) => void) => clientMsgListeners.push(fn) },
          onDisconnect: { addListener: (fn: () => void) => clientDiscListeners.push(fn) },
          postMessage: (m: unknown) => {
            if (dropNextPortOnPost) {
              dropNextPortOnPost = false;
              queueMicrotask(() => {
                bgDiscListeners.forEach((fn) => fn());
                clientDiscListeners.forEach((fn) => fn());
              });
              return;
            }
            queueMicrotask(() => bgMsgListeners.forEach((fn) => fn(m)));
          },
          disconnect: () => bgDiscListeners.forEach((fn) => fn()),
        };
        connectListeners.forEach((fn) => fn(bgPort));
        return clientPort;
      },
      sendMessage: (msg: unknown, cb?: (resp: unknown) => void) => {
        for (const fn of messageListeners) {
          fn(msg, { tab: { id: 101 } }, (resp: unknown) => {
            if (cb) cb(resp);
          });
        }
      },
    },
    tabs: {
      query: async () => [{ id: 202, url: "https://labs.google/fx/tools/flow/project/abc", active: true }],
      sendMessage: async (_tabId: number, m: { type?: string }) =>
        m?.type === "NMCGEN_TAB_PING" ? { ok: true, kind: "flow" } : { ok: true },
      update: async () => ({}),
      create: async () => ({}),
    },
    scripting: { executeScript: async () => [] },
    windows: { update: async () => ({}) },
  };

  const bgCtx = vm.createContext({
    chrome: mockChrome,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    Promise,
    Map,
    Set,
    Date,
    Math,
    URL,
    Blob,
    fetch: async () => ({ ok: false }),
  });
  bgCtx.globalThis = bgCtx;
  vm.runInContext(bgSrc, bgCtx, { filename: "browser/background.js" });

  const attrs = new Map<string, string>();
  const winListeners: Array<(ev: { source: unknown; origin: string; data: unknown }) => void> = [];
  const postedToPage: Array<Record<string, unknown>> = [];
  const mockWin = {
    location: { origin: "https://nmcgen.rizdwi.workers.dev" },
    addEventListener: (_type: string, fn: (ev: { source: unknown; origin: string; data: unknown }) => void) =>
      winListeners.push(fn),
    removeEventListener: (_type: string, fn: (ev: { source: unknown; origin: string; data: unknown }) => void) => {
      const idx = winListeners.indexOf(fn);
      if (idx >= 0) winListeners.splice(idx, 1);
    },
    postMessage: (data: Record<string, unknown>) => postedToPage.push(data),
  };
  const mockDoc = {
    documentElement: {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      removeAttribute: (k: string) => attrs.delete(k),
    },
    addEventListener: () => {},
  };
  const cnCtx = vm.createContext({
    chrome: mockChrome,
    window: mockWin,
    document: mockDoc,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    Promise,
    Map,
    Date,
    Math,
  });
  cnCtx.globalThis = cnCtx;
  vm.runInContext(cnSrc, cnCtx, { filename: "browser/content_nmcgen.js" });
  assert.equal(attrs.get("data-gemini-image-bridge"), "2.9.5-safari");

  // 36a. Normal Chrome MV3 Port round-trip
  winListeners.forEach((fn) =>
    fn({
      source: mockWin,
      origin: "https://nmcgen.rizdwi.workers.dev",
      data: {
        channel: "NMCGEN_GEMINI_IMAGE_BRIDGE_V1",
        direction: "to-extension",
        requestId: "req_port_ok",
        action: "PING_BRIDGE",
        payload: {},
      },
    }),
  );
  await new Promise((r) => setTimeout(r, 40));
  const portReply = postedToPage.find((m) => m.requestId === "req_port_ok") as
    | { response?: { ok?: boolean; version?: string; flowTabConnected?: boolean } }
    | undefined;
  assert.equal(portReply?.response?.ok, true, "Chrome MV3 PING_BRIDGE via Port must succeed");
  assert.equal(portReply?.response?.version, "2.9.5-safari");
  assert.equal(portReply?.response?.flowTabConnected, true);

  // 36b. Port disconnects unexpectedly mid-request -> transparent fallback to chrome.runtime.sendMessage must STILL succeed!
  dropNextPortOnPost = true;
  winListeners.forEach((fn) =>
    fn({
      source: mockWin,
      origin: "https://nmcgen.rizdwi.workers.dev",
      data: {
        channel: "NMCGEN_GEMINI_IMAGE_BRIDGE_V1",
        direction: "to-extension",
        requestId: "req_fallback_ok",
        action: "PING_BRIDGE",
        payload: {},
      },
    }),
  );
  await new Promise((r) => setTimeout(r, 40));
  const fallbackReply = postedToPage.find((m) => m.requestId === "req_fallback_ok") as
    | { response?: { ok?: boolean; version?: string; flowTabConnected?: boolean } }
    | undefined;
  assert.equal(
    fallbackReply?.response?.ok,
    true,
    "Transient port disconnect must transparently fall back to runtime.sendMessage instead of CONTEXT_INVALIDATED",
  );
  assert.equal(fallbackReply?.response?.version, "2.9.5-safari");

  // Clean up content script interval/listeners cleanly
  if (typeof cnCtx.__NMCGEN_BRIDGE_TEARDOWN__ === "function") {
    cnCtx.__NMCGEN_BRIDGE_TEARDOWN__(true);
  }
}

// 36c. Live mock Orion iOS MV2 round-trip with a FROZEN background Flow tab (never responds to tabs.sendMessage!)
{
  const { entries: files } = readZipEntries(new URL("../public/extensions/nmcgen_orion_extension.zip", import.meta.url));
  const bgSrc = files.get("background.js")!.toString("utf8");
  const cnSrc = files.get("content_nmcgen.js")!.toString("utf8");

  const msgListeners: Array<(msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown> = [];
  const mockBrowser = {
    runtime: {
      lastError: null,
      onMessage: { addListener: (fn: (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown) => msgListeners.push(fn) },
      onInstalled: { addListener: () => {} },
      onConnect: { addListener: () => {} },
      sendMessage: (msg: unknown) =>
        new Promise((resolve) => {
          for (const fn of msgListeners) fn(msg, { tab: { id: 201 } }, resolve);
        }),
    },
    tabs: {
      query: async () => [
        { id: 201, active: true, windowId: 1, url: "https://nmcgen.rizdwi.workers.dev" },
        { id: 202, active: false, windowId: 1, url: "https://labs.google/fx/tools/flow" },
      ],
      // Simulate iOS WebKit completely suspending background tab 202 (Promise never resolves!)
      sendMessage: () => new Promise(() => {}),
      executeScript: () => new Promise(() => {}),
      update: async () => ({}),
      create: async () => ({}),
    },
    windows: { update: async () => ({}) },
  };
  const bgCtx = vm.createContext({
    browser: mockBrowser,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    Promise,
    Map,
    Set,
    Date,
    Math,
    URL,
    Blob,
    Uint8Array,
    String,
    Number,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    JSON,
  });
  bgCtx.globalThis = bgCtx;
  vm.runInContext(bgSrc, bgCtx, { filename: "orion/background.js" });

  const attrs = new Map<string, string>();
  const winListeners: Array<(ev: unknown) => void> = [];
  const postedToPage: Array<Record<string, unknown>> = [];
  const mockWin = {
    location: { origin: "https://nmcgen.rizdwi.workers.dev" },
    addEventListener: (ev: string, fn: (e: unknown) => void) => {
      if (ev === "message") winListeners.push(fn);
    },
    removeEventListener: () => {},
    postMessage: (data: Record<string, unknown>) => postedToPage.push(data),
  };
  const cnCtx = vm.createContext({
    browser: mockBrowser,
    window: mockWin,
    document: {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        removeAttribute: (k: string) => attrs.delete(k),
      },
      addEventListener: () => {},
    },
    setTimeout,
    clearTimeout,
    console,
    Promise,
    Date,
    Math,
  });
  cnCtx.globalThis = cnCtx;
  vm.runInContext(cnSrc, cnCtx, { filename: "orion/content_nmcgen.js" });
  assert.equal(attrs.get("data-gemini-image-bridge"), "2.9.5-orion");

  const t0 = Date.now();
  winListeners.forEach((fn) =>
    fn({
      source: mockWin,
      origin: "https://nmcgen.rizdwi.workers.dev",
      data: {
        channel: "NMCGEN_GEMINI_IMAGE_BRIDGE_V1",
        direction: "to-extension",
        requestId: "req_orion_frozen",
        action: "PING_BRIDGE",
        payload: {},
      },
    }),
  );
  // Wait up to 2.2s for bounded fast probe to complete despite frozen iOS background tab
  for (let w = 0; w < 24; w++) {
    if (postedToPage.some((m) => m.requestId === "req_orion_frozen")) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const elapsedMs = Date.now() - t0;
  const orionReply = postedToPage.find((m) => m.requestId === "req_orion_frozen") as
    | { response?: { ok?: boolean; version?: string; flowTabConnected?: boolean } }
    | undefined;
  assert.equal(orionReply?.response?.ok, true, "Orion MV2 PING_BRIDGE must still reply ok:true when background Flow tab is frozen by iOS");
  assert.equal(orionReply?.response?.version, "2.9.5-orion");
  assert.equal(orionReply?.response?.flowTabConnected, true, "Open background Flow tab on Orion iOS must report connected (auto-wakes on generate)");
  assert.ok(elapsedMs < 2400, `Orion PING_BRIDGE must return fast (<2.4s) even with frozen tab, took ${elapsedMs}ms`);

  if (typeof cnCtx.__NMCGEN_BRIDGE_TEARDOWN__ === "function") {
    cnCtx.__NMCGEN_BRIDGE_TEARDOWN__(true);
  }
}


// 37. Flow-Only Pipeline Sharpening: Zero-3D Presets/Anchors, Genre Cinematography, Style-Aware Continuity, Clip Audit & SRT
assert.equal(
  VISUAL_STYLE_PRESETS.some((p) => p.id === "stylized-3d"),
  false,
  "3D visual style preset must be completely removed from VISUAL_STYLE_PRESETS",
);
assert.ok(
  VISUAL_STYLE_PRESETS.some((p) => p.id === "editorial-explainer"),
  "Science/Edukasi replacement preset editorial-explainer must be present",
);
assert.equal(ANCHOR_BODY_BUILD_OPTIONS.length, 3, "Body build options must exclude 3D chibi build");
assert.equal(ANCHOR_ACCESSORY_OPTIONS.length, 6, "Must retain 6 character identity accessories");
for (const preset of CHARACTER_ANCHOR_PRESETS) {
  const desc = buildAnchorVisualDescription(preset.defaultName, preset.profile);
  assert.equal(/\b(low-poly|voxel|chibi|3d animated|3d character)\b/i.test(desc), false, `Anchor preset ${preset.id} must not inject 3D jargon`);
}

// Genre-aware arc roles & varied per-clip shot progression
assert.notEqual(
  arcRoleForSegment(1, 5, "science"),
  arcRoleForSegment(1, 5, "horror"),
  "Science and Horror opening Flow arc roles must be distinct",
);
assert.notEqual(
  arcRoleForSegment(5, 5, "komedi"),
  arcRoleForSegment(5, 5, "history"),
  "Komedi and History closing Flow arc roles must be distinct",
);
const prog1 = shotProgressionHint(1, 5);
const prog2 = shotProgressionHint(2, 5);
const prog3 = shotProgressionHint(3, 5);
assert.notEqual(prog1, prog2, "Consecutive clips must vary framing scale");
assert.notEqual(prog2, prog3, "Consecutive clips must not stay locked on identical shot scale");

// Style-aware buildContinuityBible (no forced 35mm on illustrated styles + history anti-anachronism)
const animeBible = buildContinuityBible({
  ...v2Proj.storyboard!,
  genre: "komedi",
  visualStyle: VISUAL_STYLE_PRESETS.find((p) => p.id === "anime-modern")!.prompt,
});
assert.equal(animeBible.includes("35mm lens"), false, "Illustrated anime style must not force photographic 35mm lens");
assert.ok(animeBible.includes("linework, shading, color palette"), "Illustrated style must lock 2D linework & palette");

const historyBible = buildContinuityBible({
  ...v2Proj.storyboard!,
  genre: "history",
  visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
});
assert.ok(historyBible.includes("35mm lens"), "Cinematic photoreal style should keep 35mm lens continuity");
assert.ok(historyBible.includes("Strict historical period accuracy"), "History continuity bible must enforce period accuracy");

// Genre-aware Flow Director prompt injects camera grammar, living traits, framing targets & history anti-anachronism
const histDirectorPrompt = buildFlowDirectorPromptsPrompt({
  projectName: "Sumpah di Pendopo",
  sb: {
    ...v2Proj.storyboard!,
    genre: "history",
    storySpine: "Gajah Mada menyatukan para panglima sebelum pelayaran besar.",
    assets: [livingHostAsset],
  },
  segments: [
    {
      id: "hs1",
      index: 1,
      title: "Pendopo Malam",
      scriptContent: "Obor berkobar di pendopo batu.",
      locationHint: "Pendopo Batu",
      targetPanels: 1,
    },
    {
      id: "hs2",
      index: 2,
      title: "Sumpah",
      scriptContent: "Nadia mengangkat gulungan lontar.",
      locationHint: "Pendopo Batu",
      targetPanels: 1,
    },
  ],
});
assert.ok(histDirectorPrompt.prompt.includes("Genre Camera Grammar:"), "Director prompt must inject genre camera grammar");
assert.ok(histDirectorPrompt.prompt.includes("Framing Target:"), "Director prompt must inject per-clip framing progression");
assert.ok(histDirectorPrompt.prompt.includes("Living traits:"), "Director prompt must pass anchored character living traits");
assert.ok(histDirectorPrompt.prompt.includes("STRICT HISTORICAL ANTI-ANACHRONISM"), "History director prompt must block modern anachronisms");

// Flow Ingredients prompt injects history negative guardrails & genre sound cue fallback
const histSeg1: StorySegment = {
  id: "hs1",
  index: 1,
  title: "Pendopo Malam",
  scriptContent: "Obor berkobar di pendopo batu.",
  locationHint: "Pendopo Batu",
  targetPanels: 1,
  voLines: [{ id: "hv1", kind: "narration", speaker: "Narator", text: "Tahun seribu tiga ratus tiga puluh enam." }],
  flowShot: {
    storyGoal: "Memperkenalkan suasana pendopo malam menjelang sumpah besar.",
    startPose: "Nadia stands beside stone pillar holding rolled palm-leaf manuscript under warm torchlight.",
    actionPrompt: "Slow stately dolly push-in across torchlit carved stone pillars as Nadia steps forward, unrolls the ancient palm-leaf scroll with steady hands, and lifts her gaze toward the gathered commanders while ember sparks drift upward.",
    endPose: "Medium close-up of Nadia holding the open scroll calmly as torch flame reflects in her eyes.",
  },
};
const histClipPrompt = buildFlowIngredientsPrompt({
  sb: { ...v2Proj.storyboard!, genre: "history", visualStyle: VISUAL_STYLE_PRESETS[0].prompt, assets: [livingHostAsset] },
  segment: histSeg1,
  totalSegments: 2,
  durationSec: 8,
  ingredients: [{ name: livingHostAsset.name, category: "character", desc: livingHostAsset.visualDesc }],
});
assert.ok(histClipPrompt.includes("modern clothes, smartphones, LED/electric lights"), "History Flow clip prompt must forbid anachronisms");
assert.ok(histClipPrompt.includes("period-authentic ambience"), "Missing shot SFX should fall back to genre flowSoundStyle");

// Deterministic pre-render Flow clip audit catches weak/leaked prompts & approves clean directed clips
const cleanAudit = auditFlowClipPlan({
  prompt: histClipPrompt,
  segment: histSeg1,
  durationSec: 8,
  imageCount: 1,
});
assert.equal(cleanAudit.ok, true, `Clean directed Flow clip must pass audit, got: ${cleanAudit.warnings.join("; ")}`);

const badAudit = auditFlowClipPlan({
  prompt: "Short clip.",
  segment: {
    ...histSeg1,
    voLines: [{ id: "hv_over", kind: "dialogue", speaker: "Nadia", text: "Satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas dua belas tiga belas empat belas lima belas enam belas tujuh belas delapan belas sembilan belas dua puluh." }],
    flowShot: {
      startPose: "Standing.",
      actionPrompt: "Nadia kemudian berjalan perlahan sambil menatap pintu dengan cemas.",
      endPose: "Stops.",
    },
  },
  durationSec: 6,
  imageCount: 0,
});
assert.equal(badAudit.ok, false, "Leaked Indonesian + too-short + over-VO + 0-asset clip must fail audit");
assert.ok(badAudit.warnings.some((w) => w.includes("kata Indonesia")), "Audit must detect Indonesian leak in actionPrompt");
assert.ok(badAudit.warnings.some((w) => w.includes("VO/Dialog kepanjangan")), "Audit must detect VO over budget");
assert.ok(badAudit.warnings.some((w) => w.includes("Belum ada gambar aset ACC")), "Audit must detect missing approved assets");

// 1-click Flow SRT subtitle export matches sequential clip durations & speaker prefixes
const flowSrt = buildFlowSegmentsSrt([
  histSeg1,
  {
    id: "hs2",
    index: 2,
    title: "Sumpah",
    scriptContent: "Nadia berseru.",
    locationHint: "Pendopo Batu",
    targetPanels: 1,
    voLines: [{ id: "hv2", kind: "dialogue", speaker: "Nadia", text: "Kita tidak akan mundur hari ini!" }],
  },
], 8);
assert.ok(flowSrt.includes("00:00:00,650 --> 00:00:07,900"), "SRT clip 1 timestamp must cover speech-onset-padded 0-8s window");
assert.ok(flowSrt.includes("00:00:08,450 --> 00:00:15,900"), "SRT clip 2 timestamp must cover speech-onset-padded 8-16s window");
assert.ok(flowSrt.includes("Nadia: Kita tidak akan mundur hari ini!"), "Dialogue SRT cue must prefix speaker name");

// 38. Flexible 4-20 Segment Microdrama Engine, Character Wardrobe Lock, Single Voice POV, No-BGM, 3-Beat Motion & Batch Director
assert.equal(clampTargetSegments(undefined), 8, "Default microdrama segment count must be 8");
assert.equal(clampTargetSegments(2), 4, "Minimum segment count must clamp to 4");
assert.equal(clampTargetSegments(12), 12, "12-segment microdrama must be preserved exactly");
assert.equal(clampTargetSegments(99), 24, "Maximum segment count must clamp to 24 for full 60-72s microdrama");

const act12 = buildDynamicActPlan(12, getGenreRulebook("umum").actTitles);
assert.equal(act12.ranges[0].start, 1);
assert.equal(act12.ranges[act12.ranges.length - 1].end, 12, "12-segment act map must span cleanly from 1 to 12");
assert.ok(act12.summary.includes("SEGMEN 1") && act12.summary.includes("12"));

const twelveSegScriptPrompt = buildGenerateScriptPrompt({
  projectName: "Panggung Terakhir",
  idea: "Damar dan rivalnya Laras berebut giliran tampil di ruang latihan piano malam itu.",
  genre: "umum",
  visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
  aspectRatio: "9:16",
  targetSegments: 12,
});
assert.ok(twelveSegScriptPrompt.prompt.includes("TEPAT 12 SEGMEN"), "12-segment prompt must ask for exactly 12 segments");
assert.ok(twelveSegScriptPrompt.prompt.includes("~96 detik"), "12-segment prompt must report 96s total runtime");
assert.ok(twelveSegScriptPrompt.prompt.includes("SEGMEN 1 sampai SEGMEN 12"));
assert.ok(twelveSegScriptPrompt.prompt.includes("DILARANG menyelipkan baris `Narator:`"), "Dialogue microdrama must forbid random mid-scene narrator");

// Truncation detection honors explicit targetSegments (e.g. 5 segs returned when 12 requested)
assert.equal(
  isScriptIncompleteOrTruncated(finishedFiveActSegs, 12).incomplete,
  true,
  "5 segments returned for a 12-segment target must be flagged truncated",
);

// Dialogue-genre VO prompt forbids random narrator switching; Science narrator-heavy keeps narrator consistency
const dramaVoPrompt = buildVoExtractionPrompt({
  projectName: "Panggung Terakhir",
  segments: finishedFiveActSegs,
  assets: [livingHostAsset],
  durationSec: 8,
  genre: "umum",
  genreLabel: "Drama / Cerita Umum",
});
assert.ok(dramaVoPrompt.prompt.includes("DILARANG NARATOR ACAK"), "Dialogue microdrama VO prompt must ban random narrator lines");

const sciVoPrompt = buildVoExtractionPrompt({
  projectName: "Misteri Cahaya",
  segments: finishedFiveActSegs,
  assets: [livingHostAsset],
  durationSec: 8,
  genre: "science",
  genreLabel: "Science / Edukasi",
});
assert.ok(sciVoPrompt.prompt.includes("KONSISTENSI SUARA DOKUMENTER"), "Science VO prompt must enforce consistent documentary narrator");

// Flow Ingredients prompt MUST repeat locked Character Appearance/Wardrobe AND ban Veo background music!
assert.ok(
  histClipPrompt.includes("Character lock:") && histClipPrompt.includes("Nadia ("),
  "Ingredients prompt must explicitly repeat locked character appearance/wardrobe in text to prevent face/outfit drift",
);
assert.ok(
  histClipPrompt.includes("NO background music or score"),
  "Flow clip prompt must ban random per-clip Veo background music",
);

// Batch Flow Director supports cross-batch endPose continuity + 3-micro-beat continuous motion
const batch2Director = buildFlowDirectorPromptsPrompt({
  projectName: "Panggung Terakhir",
  sb: { ...v2Proj.storyboard!, editStyle: "classic", genre: "umum", assets: [livingHostAsset] },
  segments: [
    {
      id: "b7",
      index: 7,
      title: "Pukulan Nada",
      scriptContent: "Nadia membanting tutup piano lalu menatap Laras.",
      locationHint: "INT. RUANG PIANO - MALAM",
      targetPanels: 1,
    },
  ],
  durationSec: 8,
  totalSegmentsOverride: 12,
  previousBatchEndPose: "Nadia leans over the black grand piano keys with jaw clenched.",
  previousBatchLocationHint: "INT. RUANG PIANO - MALAM",
});
assert.ok(batch2Director.prompt.includes("CLIP 7/12"), "Batched director prompt must track global 7/12 index");
assert.ok(batch2Director.prompt.includes("PREVIOUS BATCH FINAL FRAME"), "Batched director prompt must carry previous batch endPose");
assert.ok(batch2Director.prompt.includes("SAME LOCATION, DIRECT ESTAFET FROM CLIP 6'S FINAL FRAME"));
assert.ok(batch2Director.prompt.includes("3-MICRO-BEAT CONTINUOUS MOTION"));

// auditFlowClipPlan catches frozen/motionless statue choreography
const frozenAudit = auditFlowClipPlan({
  prompt: histClipPrompt,
  segment: {
    ...histSeg1,
    flowShot: {
      startPose: "Nadia holds scroll.",
      actionPrompt: "Nadia stands still staring blankly at the piano keys for six seconds while rain falls outside.",
      endPose: "Nadia keeps standing.",
    },
  },
  durationSec: 8,
  imageCount: 1,
});
assert.equal(frozenAudit.ok, false, "Static motionless actionPrompt must fail auditFlowClipPlan");
assert.ok(frozenAudit.warnings.some((w) => w.includes("statis/diam membeku")));

// forceRelayAll generates relayPrompt even across location changes when user enables 1-Take Penuh
const forceRelayPlans = buildOmniClipPlans(continuityProj, {
  mode: "ingredients",
  durationSec: 8,
  resolution: "720p",
  forceRelayAll: true,
});
assert.ok(
  forceRelayPlans[2].relayPrompt && forceRelayPlans[2].relayPrompt.startsWith("Continue seamlessly in one unbroken 8-second"),
  "forceRelayAll must generate relayPrompt even on location-change clips",
);

// 39. Pro Microdrama Cinema Engine (P0+P1): 2-4.5s Shots, Shot Types, Visual-Only Inserts, L-Cut Audio/Subtitle Carryover, Dip-to-Black & Auto-Ducking
assert.equal(SHOT_TYPE_LIST.length, 7, "Must expose all 7 cinema microdrama shot types");
assert.equal(SHOT_TYPE_CATALOG["insert-macro"].faceVisible, false);
assert.equal(SHOT_TYPE_CATALOG["establishing-aerial"].faceVisible, false);
assert.equal(SHOT_TYPE_CATALOG["tracking-action"].faceVisible, false);
assert.equal(SHOT_TYPE_CATALOG["reaction-cu"].faceVisible, true);

const rawMicroSegs: StorySegment[] = [
  {
    id: "ms1",
    index: 1,
    title: "Keraguan di Kelas",
    locationHint: "INT. RUANG KELAS - SIANG",
    scriptContent: 'Callista menatap Cat di meja kelas. Callista: "Gimana kalau dia nemu cewek lain?"',
    targetPanels: 1,
    voLines: [{ id: "mv1", kind: "dialogue", speaker: "Callista", text: "Gimana kalau dia nemu cewek lain?" }],
  },
  {
    id: "ms2",
    index: 2,
    title: "Reaksi Cat",
    locationHint: "INT. RUANG KELAS - SIANG",
    scriptContent: "[VISUAL ONLY] Cat tersenyum gugup, menunduk memutar pulpen merahnya.",
    targetPanels: 1,
    voLines: [],
  },
  {
    id: "ms3",
    index: 3,
    title: "Tangan dan Bola",
    locationHint: "EXT. LAPANGAN BASKET - SIANG",
    scriptContent: "[VISUAL ONLY] Tangan memantulkan bola basket di aspal lapangan siang cerah.",
    targetPanels: 1,
    voLines: [],
  },
  {
    id: "ms4",
    index: 4,
    title: "Reaksi Akhir Noa",
    locationHint: "EXT. LAPANGAN BASKET - SIANG",
    scriptContent: "[VISUAL ONLY] Noa menunduk membuka botol air sambil menahan cemas.",
    targetPanels: 1,
    voLines: [],
  },
];

const shapedMicro = inferMicrodramaShotDefaults(rawMicroSegs, "microdrama");
assert.equal(shapedMicro[0].shotType, "two-shot");
assert.equal(shapedMicro[0].transitionOut, "l-cut", "Dialogue shot handing off inside same location must default to L-cut");
assert.equal(shapedMicro[1].visualOnly, true, "Visual-only segment must be marked visualOnly");
assert.equal(shapedMicro[1].transitionOut, "dip-black", "Shot right before location switch must default to dip-black");
assert.equal(shapedMicro[2].shotType, "establishing-aerial", "First visual-only shot in new location must bridge cleanly via aerial/establishing");
assert.equal(shapedMicro[3].shotType, "end-hook", "Final shot in microdrama must default to end-hook");
assert.ok((shapedMicro[3].durationSec ?? 0) >= 4.0, "End hook shot must linger ~4.5s");

// Subtitle line wrapping keeps max 2 balanced lines
assert.deepEqual(wrapSubtitleLines("Hey, Cat.", 38), ["Hey, Cat."]);
const wrappedLong = wrapSubtitleLines("Callista, jangan bikin aku takut dong. Noa nggak mungkin kayak gitu.", 38);
assert.equal(wrappedLong.length, 2, "Long dialogue line must wrap cleanly into 2 balanced lines");
assert.ok(wrappedLong[0].length <= 38 && wrappedLong[1].length <= 42);

// Pure cinema merge timeline: exact per-shot trim, L-cut overhang + subtitle carryover, dip-black ONLY on location change, auto-ducking
const microTimeline = planMicrodramaMergeTimeline(
  shapedMicro.map((s, i) => ({
    id: `mclip-${i + 1}`,
    segment: s,
    sourceDurationSec: 4.0,
    isLocationChangeAfter: i === 1,
  })),
  { editStyle: "microdrama", dipDurationSec: 0.25 },
);
assert.equal(microTimeline.clips.length, 4);
assert.ok(microTimeline.totalDurationSec < 15, "4 trimmed microdrama shots must total ~12s, not 32s");
assert.ok(microTimeline.clips[0].lCutAudioOverhangSec >= 0.35, "Dialogue clip 1 must carry L-cut audio overhang onto listener's reaction shot");
assert.equal(microTimeline.clips[0].dipBlackOutSec, 0, "Same-location cut must NEVER dip to black");
assert.equal(microTimeline.clips[1].dipBlackOutSec, 0.25, "Location change shot must dip to black for 0.25s");
assert.equal(microTimeline.subtitles.length, 1, "Only spoken shots produce burn-in subtitle cues");
assert.equal(microTimeline.subtitles[0].carriesOverCut, true, "L-cut subtitle must carry over across the cut boundary onto shot 2");
assert.ok(
  microTimeline.subtitles[0].endSec > microTimeline.clips[0].timelineEndSec,
  "L-cut subtitle endSec must extend past visual cut time",
);
assert.ok(microTimeline.duckPoints.some((p) => p.gainMultiplier < 0.45), "Dialogue must duck music bed");
assert.ok(microTimeline.duckPoints.some((p) => p.gainMultiplier === 1.0), "Silent montage shots must raise music bed to full");
assert.ok(microTimeline.duckPoints.some((p) => p.gainMultiplier <= 0.2), "Dip-to-black must dip audio bed");

// Microdrama script & VO prompts support 20 shots (~60s) + [VISUAL ONLY] montage
const micro20Prompt = buildGenerateScriptPrompt({
  projectName: "Jatuh di Lapangan",
  idea: "Cat ragu pacarnya Noa berpaling di lapangan basket sekolah.",
  genre: "umum",
  visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
  aspectRatio: "9:16",
  targetSegments: 20,
  editStyle: "microdrama",
});
assert.ok(micro20Prompt.prompt.includes("TEPAT 20 SEGMEN"), "Microdrama script prompt must request 20 shots");
assert.ok(micro20Prompt.prompt.includes("~60 detik"), "20 microdrama shots must estimate ~60s total");
assert.ok(micro20Prompt.prompt.includes("[VISUAL ONLY]"), "Microdrama script prompt must instruct ~30% visual-only shots");

const microVoPrompt = buildVoExtractionPrompt({
  projectName: "Jatuh di Lapangan",
  segments: shapedMicro,
  assets: [livingHostAsset],
  durationSec: 4,
  genre: "umum",
  editStyle: "microdrama",
});
assert.ok(microVoPrompt.prompt.includes("lines: []"), "Microdrama VO prompt must preserve empty lines on [VISUAL ONLY] shots");

// Shot Director in microdrama mode emits & parses shotType, durationSec, transitionOut, visualOnly
const microDirBuilt = buildFlowDirectorPromptsPrompt({
  projectName: "Jatuh di Lapangan",
  sb: { ...v2Proj.storyboard!, editStyle: "microdrama", genre: "umum", assets: [livingHostAsset] },
  segments: shapedMicro,
  durationSec: 4,
});
assert.ok(microDirBuilt.prompt.includes("MICRODRAMA SHOT GRAMMAR"), "Microdrama director prompt must inject shot grammar");

const microDirParsed = parseFlowDirectorPromptsResponse(
  JSON.stringify({
    segments: [
      {
        index: 3,
        shotType: "insert-macro",
        durationSec: 2.2,
        transitionOut: "cut",
        visualOnly: true,
        storyGoal: "Jembatan visual tangan memantulkan bola basket",
        startPose: "Close-up of hand gripping orange basketball above green court asphalt.",
        actionPrompt: "Tight macro ground-level shot as fingers bounce the textured orange basketball sharply onto sunlit green court asphalt casting crisp moving shadow, zero face visible.",
        endPose: "Basketball rebounds upward into right palm.",
        sfx: "crisp rubber basketball bounce on asphalt, faint outdoor breeze",
      },
    ],
  }),
  shapedMicro,
);
assert.ok(microDirParsed);
assert.equal(microDirParsed![2].shotType, "insert-macro");
assert.equal(microDirParsed![2].durationSec, 2.2);
assert.equal(microDirParsed![2].visualOnly, true);

// Face-free insert-macro Flow prompt omits face/character lock & forbids speech + BGM while staying lean
const macroPrompt = buildFlowIngredientsPrompt({
  sb: { ...v2Proj.storyboard!, editStyle: "microdrama", genre: "umum", assets: [livingHostAsset] },
  segment: microDirParsed![2],
  totalSegments: 4,
  durationSec: 4,
  ingredients: [{ name: "Bola Basket", category: "prop", desc: "worn orange leather basketball" }],
});
assert.ok(macroPrompt.includes("Shot grammar (insert-macro)"), "Insert-macro prompt must inject shot grammar directive");
assert.ok(macroPrompt.includes("NO face in frame"), "Insert-macro prompt must keep shot face-free to avoid face drift");
assert.ok(macroPrompt.includes("Audio: no spoken dialogue"), "Visual-only macro shot must have no spoken dialogue");
assert.ok(macroPrompt.length < 1600, `Microdrama insert prompt must stay lean (<1600 chars), got ${macroPrompt.length}`);

// buildOmniClipPlans in microdrama mode defaults Flow clip generation to 4s & prioritizes non-character assets on face-free inserts
const microProj: NmcProject = {
  ...continuityProj,
  storyboard: {
    ...continuityProj.storyboard!,
    editStyle: "microdrama",
    segments: microDirParsed!,
  },
};
const microPlans = buildOmniClipPlans(microProj, { mode: "ingredients", resolution: "720p" });
assert.equal(microPlans[0].durationSec, 4, "Microdrama mode must default Flow clip source duration to 4s");
assert.ok((microPlans[2].targetTrimSec ?? 0) === 2.2, "Plan must carry exact per-shot trimmed target duration (2.2s)");
assert.equal(microPlans[2].shotType, "insert-macro");
assert.equal(
  microPlans[2].images.some((im) => im.label.startsWith("Karakter:")),
  false,
  "Face-free insert-macro clip must prioritize Location/Prop assets over Character portraits when available",
);

// 40. Hybrid Adaptive Mode (8s Multi-Shot Dialogue + 4s Fast-Cut Inserts + 6s End-Hook)
const shapedHybrid = inferMicrodramaShotDefaults(rawMicroSegs, "hybrid");
assert.equal(shapedHybrid[0].flowClipSec, 8, "Hybrid dialogue scene must request native 8s Flow clip");
assert.equal(shapedHybrid[0].multiShotBeats, true, "Hybrid dialogue scene must enable multiShotBeats");
assert.equal(shapedHybrid[0].durationSec, 7.6, "Hybrid 8s multi-shot dialogue must target 7.6s trim");
assert.equal(shapedHybrid[0].transitionOut, "l-cut", "Hybrid dialogue scene handing off inside same location must L-cut");
assert.equal(shapedHybrid[1].flowClipSec, 4, "Hybrid visual-only reaction must request fast 4s Flow clip");
assert.equal(shapedHybrid[1].multiShotBeats, false, "Hybrid 4s reaction must stay single unbroken take");
assert.equal(shapedHybrid[1].transitionOut, "dip-black", "Hybrid shot right before location change must dip-black");
assert.equal(shapedHybrid[2].flowClipSec, 4, "Hybrid visual-only establishing shot must request 4s Flow clip");
assert.equal(shapedHybrid[2].shotType, "establishing-aerial");
assert.equal(shapedHybrid[3].shotType, "end-hook");
assert.equal(shapedHybrid[3].flowClipSec, 6, "Hybrid end-hook must request 6s Flow clip");
assert.equal(shapedHybrid[3].multiShotBeats, false);
assert.ok((shapedHybrid[3].durationSec ?? 0) >= 4.0, "Hybrid end-hook must linger ~4.5s");

const hybrid10Script = buildGenerateScriptPrompt({
  projectName: "Jatuh di Lapangan",
  idea: "Cat ragu pacarnya Noa berpaling di lapangan basket sekolah.",
  genre: "umum",
  visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
  aspectRatio: "9:16",
  targetSegments: 10,
  editStyle: "hybrid",
});
assert.ok(hybrid10Script.prompt.includes("HYBRID ADAPTIVE"), "Hybrid script prompt must specify HYBRID ADAPTIVE mode");
assert.ok(hybrid10Script.prompt.includes("~60 detik"), "10 hybrid segments must estimate ~60s total");
assert.ok(hybrid10Script.prompt.includes("8s multi-shot"), "Hybrid script prompt must describe 8s multi-shot dialogue");
assert.ok(hybrid10Script.prompt.includes("[VISUAL ONLY]"), "Hybrid script prompt must describe [VISUAL ONLY] inserts");

const hybrid10Bp = buildStoryBlueprintPrompt({
  projectName: "Jatuh di Lapangan",
  idea: "Cat ragu pacarnya Noa berpaling di lapangan basket sekolah.",
  genre: "umum",
  targetSegments: 10,
  editStyle: "hybrid",
});
assert.ok(hybrid10Bp.prompt.includes("Hybrid Adaptive") && hybrid10Bp.prompt.includes("~60 detik"));

const hybridVoPrompt = buildVoExtractionPrompt({
  projectName: "Jatuh di Lapangan",
  segments: shapedHybrid,
  assets: [livingHostAsset],
  durationSec: 8,
  genre: "umum",
  editStyle: "hybrid",
});
assert.ok(hybridVoPrompt.prompt.includes("8s MULTI-SHOT DIALOG"), "Hybrid VO prompt must tag 8s multi-shot dialogue scenes");
assert.ok(hybridVoPrompt.prompt.includes("lines: []"), "Hybrid VO prompt must preserve empty lines on [VISUAL ONLY] inserts");

const hybridDirBuilt = buildFlowDirectorPromptsPrompt({
  projectName: "Jatuh di Lapangan",
  sb: { ...v2Proj.storyboard!, editStyle: "hybrid", genre: "umum", assets: [livingHostAsset] },
  segments: shapedHybrid,
  durationSec: 8,
});
assert.ok(hybridDirBuilt.prompt.includes("HYBRID ADAPTIVE SHOT GRAMMAR"), "Hybrid director prompt must inject Hybrid Adaptive grammar");
assert.ok(hybridDirBuilt.prompt.includes("[0-3s]"), "Hybrid director prompt must instruct timestamped multi-shot beats");

const hybridDirParsed = parseFlowDirectorPromptsResponse(
  JSON.stringify({
    segments: [
      {
        index: 1,
        shotType: "two-shot",
        flowClipSec: 8,
        multiShotBeats: true,
        durationSec: 7.6,
        transitionOut: "l-cut",
        visualOnly: false,
        storyGoal: "Tektokan keraguan Callista dan Cat di meja kelas",
        startPose: "Medium two-shot of Callista leaning across wooden desk toward Cat in sunlit classroom.",
        actionPrompt: "[0-3s] Medium two-shot as Callista leans forward anxiously lowering her voice; [3-5.5s] cut to tight reaction close-up on Cat blinking defensively and gripping her red pen; [5.5-8s] cut back to over-the-shoulder on Callista raising an eyebrow.",
        endPose: "Over-the-shoulder close-up of Callista waiting for Cat's answer.",
        sfx: "quiet classroom ambience, chair creak, soft pen tap",
      },
      {
        index: 3,
        shotType: "insert-macro",
        flowClipSec: 4,
        multiShotBeats: false,
        durationSec: 2.2,
        transitionOut: "cut",
        visualOnly: true,
        storyGoal: "Jembatan visual tangan memantulkan bola basket",
        startPose: "Close-up of hand gripping orange basketball above green court asphalt.",
        actionPrompt: "Tight macro ground-level shot as fingers bounce the textured orange basketball sharply onto sunlit green court asphalt casting crisp moving shadow, zero face visible.",
        endPose: "Basketball rebounds upward into right palm.",
        sfx: "crisp rubber basketball bounce on asphalt, faint outdoor breeze",
      },
    ],
  }),
  shapedHybrid,
);
assert.ok(hybridDirParsed);
assert.equal(hybridDirParsed![0].flowClipSec, 8);
assert.equal(hybridDirParsed![0].multiShotBeats, true);
assert.equal(hybridDirParsed![0].durationSec, 7.6);
assert.equal(hybridDirParsed![2].flowClipSec, 4);
assert.equal(hybridDirParsed![2].multiShotBeats, false);
assert.equal(hybridDirParsed![2].shotType, "insert-macro");
assert.equal(hybridDirParsed![2].durationSec, 2.2);

const hybridDialoguePrompt = buildFlowIngredientsPrompt({
  sb: { ...v2Proj.storyboard!, editStyle: "hybrid", genre: "umum", assets: [livingHostAsset] },
  segment: hybridDirParsed![0],
  totalSegments: 4,
  durationSec: 8,
  ingredients: [{ name: "Nadia", category: "character", desc: "woman in maroon blazer" }],
});
assert.ok(
  hybridDialoguePrompt.includes("multi-shot mini-scene"),
  "Hybrid 8s multi-shot dialogue Flow prompt must instruct a cohesive multi-shot mini-scene",
);
assert.ok(
  hybridDialoguePrompt.length < 1600,
  `Hybrid 8s multi-shot Flow prompt must stay lean (<1600 chars), got ${hybridDialoguePrompt.length}`,
);

const hybridInsertPrompt = buildFlowIngredientsPrompt({
  sb: { ...v2Proj.storyboard!, editStyle: "hybrid", genre: "umum", assets: [livingHostAsset] },
  segment: hybridDirParsed![2],
  totalSegments: 4,
  durationSec: 4,
  ingredients: [{ name: "Bola Basket", category: "prop", desc: "worn orange leather basketball" }],
});
assert.equal(
  hybridInsertPrompt.includes("multi-shot mini-scene"),
  false,
  "Hybrid 4s insert must remain a single unbroken take",
);
assert.ok(hybridInsertPrompt.includes("NO face in frame"));

const hybridProj: NmcProject = {
  ...continuityProj,
  storyboard: {
    ...continuityProj.storyboard!,
    editStyle: "hybrid",
    segments: hybridDirParsed!,
  },
};
const hybridPlans = buildOmniClipPlans(hybridProj, { mode: "ingredients", resolution: "720p" });
assert.equal(hybridPlans[0].durationSec, 8, "Hybrid dialogue plan must send 8s to Google Flow");
assert.equal(hybridPlans[0].multiShotBeats, true, "Hybrid dialogue plan must flag multiShotBeats");
assert.ok(hybridPlans[0].summary.includes("8s Multi-Shot"), "Hybrid dialogue plan summary must show 8s Multi-Shot");
assert.equal(hybridPlans[0].targetTrimSec, 7.6);
assert.equal(hybridPlans[1].durationSec, 4, "Hybrid visual-only reaction plan must send 4s to Google Flow");
assert.equal(hybridPlans[1].multiShotBeats, false);
assert.equal(hybridPlans[2].durationSec, 4, "Hybrid insert-macro plan must send 4s to Google Flow");
assert.equal(hybridPlans[2].targetTrimSec, 2.2);
assert.equal(
  hybridPlans[2].images.some((im) => im.label.startsWith("Karakter:")),
  false,
  "Hybrid face-free insert-macro must prioritize Location/Prop over Character portraits",
);
assert.equal(hybridPlans[3].durationSec, 6, "Hybrid end-hook plan must send 6s to Google Flow");
assert.equal(hybridPlans[3].multiShotBeats, false);

const hybridTimeline = planMicrodramaMergeTimeline(
  hybridDirParsed!.map((s, i) => ({
    id: `hclip-${i + 1}`,
    segment: s,
    sourceDurationSec: s.flowClipSec ?? 4,
    isLocationChangeAfter: i === 1,
  })),
  { editStyle: "hybrid", dipDurationSec: 0.25 },
);
assert.equal(hybridTimeline.clips.length, 4);
assert.equal(hybridTimeline.clips[0].playDurationSec, 7.6, "Hybrid timeline must preserve 7.6s for 8s multi-shot dialogue clip");
assert.equal(hybridTimeline.clips[2].playDurationSec, 2.2, "Hybrid timeline must trim 4s insert clip to 2.2s");
assert.ok(hybridTimeline.clips[0].lCutAudioOverhangSec >= 0.35, "Hybrid dialogue clip must carry L-cut audio overhang");
assert.equal(hybridTimeline.clips[0].dipBlackOutSec, 0, "Same-location hybrid cut must never dip to black");
assert.equal(hybridTimeline.clips[1].dipBlackOutSec, 0.25, "Location-change hybrid cut must dip to black for 0.25s");
assert.equal(hybridTimeline.subtitles[0].carriesOverCut, true, "Hybrid L-cut subtitle must carry over cut boundary");
assert.ok(hybridTimeline.duckPoints.some((p) => p.gainMultiplier < 0.45));
assert.ok(hybridTimeline.duckPoints.some((p) => p.gainMultiplier === 1.0));
assert.ok(hybridTimeline.duckPoints.some((p) => p.gainMultiplier <= 0.2));

// 41. Centralized Google Flow / Gemini Policy Guard (Anti-"prominent people", IP/Minor/Violence Sanitization & Auto-Retry)
const dirtyCrows = sanitizePromptForFlowPolicy(
  "Crows Zero style karate brawl on Suzuran High School rooftop: 17-year-old Japanese high school delinquent Genji Takiya in torn school uniform punches rival in the face until bleeding lip and bruised cheek, looking like Bruce Lee.",
  { kind: "video" },
);
assert.equal(dirtyCrows.changed, true);
assert.equal(/crows\s*zero|suzuran|genji\s+takiya|bruce\s+lee/i.test(dirtyCrows.prompt), false, "Must strip copyrighted franchise & celebrity names");
assert.equal(/17-year-old|high\s*school|school\s+uniform|delinquent/i.test(dirtyCrows.prompt), false, "Must rewrite underage/high-school cues to adult academy");
assert.equal(/\bbrawl\b|\bpunches\b|\bbleeding\b|\bbruised\b/i.test(dirtyCrows.prompt), false, "Must rewrite graphic violence/blood into stunt choreography");
assert.ok(dirtyCrows.prompt.includes("Kurogane Martial Academy"), "Suzuran must map cleanly to original fictional academy");
assert.ok(dirtyCrows.prompt.includes("22-year-old young adult"), "17-year-old must map to adult 22-year-old");

// Adult ages (18+) and cinema terms ("shot", "cut") must NOT be corrupted
const cleanAdult = sanitizePromptForFlowPolicy(
  "24-year-old Indonesian martial artist in wide establishing shot before clean cut to dojo courtyard.",
  { kind: "video" },
);
assert.equal(cleanAdult.changed, false, "Clean adult cinematic prompt must pass untouched");
assert.ok(cleanAdult.prompt.includes("24-year-old") && cleanAdult.prompt.includes("wide establishing shot"));

// buildAssetImagePrompt scrubs character proper name ("Ryo") & reframes as original fictional adult character sheet
const crowsAssetPrompt = buildAssetImagePrompt(
  {
    name: "Ryo",
    category: "character",
    visualDesc: "Ryo is a 17-year-old Japanese high school fighter in dark Suzuran school uniform with bruised face and blood on knuckles",
    isAnchor: true,
  },
  VISUAL_STYLE_PRESETS[0].prompt,
);
assert.equal(/\bRyo\b/i.test(crowsAssetPrompt), false, "Character asset sheet prompt must strip proper name so Nano Banana/Imagen never false-matches celebrities");
assert.equal(/suzuran|17-year-old|high\s*school|blood|bruised/i.test(crowsAssetPrompt), false, "Asset image prompt must sanitize IP, underage, and injury cues");
assert.ok(
  crowsAssetPrompt.includes("Original fictional adult character design sheet"),
  "Character asset prompt must explicitly declare original fictional adult persona",
);

// Upstream Script, Asset Extraction, and Shot Director prompts all embed TOS policy guardrails
assert.ok(hybrid10Script.prompt.includes("AMAN TOS GOOGLE FLOW & GEMINI"), "Script generator must embed Flow/Gemini TOS guardrails");
const crowsAssetExt = buildExtractAssetsFromScriptPrompt({
  projectName: "Duel Atap",
  scriptText: "SEGMEN 1 — Kuda-kuda\nDamar dan Kenzo berhadapan di atap akademi.",
  visualStyle: VISUAL_STYLE_PRESETS[0].prompt,
});
assert.ok(crowsAssetExt.prompt.includes("ANTI 'PROMINENT PEOPLE' & MINOR"), "Asset extraction prompt must ban prominent people & minors");
assert.ok(hybridDirBuilt.prompt.includes("GOOGLE FLOW / VEO POLICY COMPLIANCE"), "Flow Shot Director prompt must embed Veo policy compliance");

// buildFlowIngredientsPrompt sanitizes dirty script/beat text automatically before sending to Veo
const dirtyVideoPrompt = buildFlowIngredientsPrompt({
  sb: { ...v2Proj.storyboard!, editStyle: "hybrid", genre: "umum", assets: [livingHostAsset] },
  segment: {
    id: "dirty-seg",
    index: 1,
    title: "Duel Crows Zero",
    locationHint: "EXT. SUZURAN HIGH SCHOOL ROOFTOP - DUSK",
    scriptContent: "17-year-old student brawl with blood and knife attack on Suzuran rooftop.",
    targetPanels: 1,
    visualOnly: true,
  },
  totalSegments: 4,
  durationSec: 4,
  ingredients: [{ name: "Atap Akademi", category: "location", desc: "Suzuran high school rooftop at sunset" }],
});
assert.equal(/crows\s*zero|suzuran|17-year-old|\bbrawl\b|\bblood\b|\bknife\b/i.test(dirtyVideoPrompt), false, "Flow video prompt must sanitize all TOS triggers");
assert.ok(dirtyVideoPrompt.length < 1600, `Sanitized Flow prompt must stay lean (<1600 chars), got ${dirtyVideoPrompt.length}`);

// Exact Google Flow screenshot error detection + ultra-safe 1-shot retry prompt builder
assert.equal(
  isFlowPolicyRejectionError(
    "Failed. This prompt might violate our policies about generating prominent people. Please try a different prompt or send feedback. You will be refunded for this generation.",
  ),
  true,
  "Must detect Google Flow 'prominent people' policy rejection message",
);
assert.equal(isFlowPolicyRejectionError("Tab Google Flow belum terbuka."), false, "Normal non-policy errors must not trigger policy retry");

const ultraSafeImg = buildUltraSafePolicyFallbackPrompt(
  "Cinematic realistic live-action 35mm film, natural skin texture. Character lock: Ryo (intense look). Portrait of Ryo in Crows Zero brawl.",
  { kind: "image" },
);
assert.equal(/realistic live-action|35mm film|natural skin texture|crows\s*zero|\bbrawl\b/i.test(ultraSafeImg), false, "Ultra-safe fallback must soften photorealism and strip triggers");
assert.ok(ultraSafeImg.includes("stylized cinematic film concept art") && ultraSafeImg.includes("100% fictional non-real adult persona"));

// 42. Audit Hardening (v2.9.4): Context-Aware Policy Guard, Unified Hybrid Default, POLICY_REJECTED Code & Subtitle Offset
// 42a. Context-aware Policy Guard preserves domestic/non-violent idioms while still sanitizing graphic violence/weapons
const domesticClean = sanitizePromptForFlowPolicy(
  "Ibu memotong bawang dengan pisau dapur di meja kayu, menahan ikatan darah keluarga dan darah daging sendiri, sambil memeriksa tekanan darah ayah dan fighting back tears after fighting off sleep.",
  { kind: "video" },
);
assert.equal(domesticClean.changed, false, `Domestic/non-violent idioms must NOT be rewritten: ${JSON.stringify(domesticClean)}`);
assert.ok(domesticClean.prompt.includes("pisau dapur"));
assert.ok(domesticClean.prompt.includes("ikatan darah"));
assert.ok(domesticClean.prompt.includes("tekanan darah"));
assert.ok(domesticClean.prompt.includes("darah daging"));
assert.ok(domesticClean.prompt.includes("fighting back tears"));
assert.ok(domesticClean.prompt.includes("fighting off sleep"));

const englishIdiomsClean = sanitizePromptForFlowPolicy(
  "She checks his blood pressure and speaks softly about their noble bloodline while cutting bread with a kitchen knife.",
  { kind: "video" },
);
assert.equal(englishIdiomsClean.changed, false, `English domestic/idiom phrases must pass untouched: ${JSON.stringify(englishIdiomsClean)}`);

const violentTriggered = sanitizePromptForFlowPolicy(
  "Rival swings a bloody knife and pistol in a street fight, wajah berdarah sambil menusuk udara.",
  { kind: "video" },
);
assert.equal(violentTriggered.changed, true, "Graphic violent weapons/blood/fighting must still be sanitized");
assert.equal(/\bknife\b|\bpistol\b|\bbloody\b|\bberdarah\b|\bmenusuk\b/i.test(violentTriggered.prompt), false);

// 42b. Structured extension error code POLICY_REJECTED triggers Policy Guard immediately even on short/localized errors
assert.equal(isFlowPolicyRejectionError("Generasi diblokir sistem", "POLICY_REJECTED"), true);
assert.equal(isFlowPolicyRejectionError("Network disconnected", "NETWORK_ERR"), false);

// 42c. Unified default editStyle across all steps resolves to "hybrid"
assert.equal(DEFAULT_EDIT_STYLE, "hybrid");
assert.equal(resolveEditStyle(undefined), "hybrid");
assert.equal(resolveEditStyle("microdrama"), "microdrama");
assert.equal(resolveEditStyle("classic"), "classic");
const freshHybridProj = createStoryboardProject("Uji Default Hybrid", { idea: "Ibu menyimpan rahasia surat lama." });
assert.equal(freshHybridProj.storyboard?.editStyle, "hybrid", "New projects must default to hybrid editStyle");

// 42d. Per-segment subtitleOffsetSec honors speech onset in both Cinema Merger timeline & exported SRT
const offsetSegs: StorySegment[] = [
  {
    id: "off-1",
    index: 1,
    title: "Pintu Terbuka",
    locationHint: "INT. RUANG TAMU - MALAM",
    scriptContent: `Ibu: "Kau baru pulang jam segini?"`,
    voLines: [{ id: "vo-off-1", kind: "dialogue", speaker: "Ibu", text: "Kau baru pulang jam segini?", delivery: "tegang" }],
    targetPanels: 1,
    shotType: "two-shot",
    flowClipSec: 8,
    multiShotBeats: true,
    durationSec: 7.6,
    subtitleOffsetSec: 1.4,
    transitionOut: "l-cut",
    lCutTailSec: 0.7,
  },
  {
    id: "off-2",
    index: 2,
    title: "Reaksi Diam",
    locationHint: "INT. RUANG TAMU - MALAM",
    scriptContent: "[VISUAL ONLY] Anak menunduk memandang lantai.",
    voLines: [],
    targetPanels: 1,
    shotType: "reaction-cu",
    flowClipSec: 4,
    multiShotBeats: false,
    durationSec: 2.0,
    visualOnly: true,
    transitionOut: "cut",
  },
];
const offsetTimeline = planMicrodramaMergeTimeline(
  offsetSegs.map((s, i) => ({
    id: `off-clip-${i + 1}`,
    segment: s,
    sourceDurationSec: s.flowClipSec ?? 4,
    isLocationChangeAfter: false,
  })),
  { editStyle: "hybrid", dipDurationSec: 0.25 },
);
assert.equal(offsetTimeline.subtitles.length, 1);
assert.ok(
  Math.abs(offsetTimeline.subtitles[0].startSec - 1.4) < 0.01,
  `Subtitle startSec must honor subtitleOffsetSec=1.4s, got ${offsetTimeline.subtitles[0].startSec}`,
);
assert.ok(
  offsetTimeline.clips[0].lCutAudioOverhangSec <= 0.7 && offsetTimeline.clips[0].lCutAudioOverhangSec >= 0.35,
  `Hybrid L-cut overhang must stay cleanly bounded by next shot duration, got ${offsetTimeline.clips[0].lCutAudioOverhangSec}`,
);
const offsetSrt = buildFlowSegmentsSrt(offsetSegs, 8);
assert.ok(
  offsetSrt.includes("00:00:01,400 -->"),
  `Exported SRT must shift start timestamp by subtitleOffsetSec=1.4s, got:\n${offsetSrt}`,
);

// 43. Real-Video Telemetry Fixes: Post-Insert Character Re-Lock, Anti-Speaker-Swap, Multi-Turn VO Budget & Complete Arc
// 43a. Never Estafet from a face-free insert (hands/prop/aerial) into a character dialogue shot -> re-locks Character Ingredients!
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "insert-macro", visualOnly: true },
    { shotType: "two-shot", visualOnly: false },
    "same-location",
  ),
  false,
  "Face-free insert-macro should use Prop/Location Ingredients instead of portrait Estafet",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "two-shot", visualOnly: false },
    { shotType: "insert-macro", visualOnly: true },
    "same-location",
  ),
  false,
  "Character shot right after face-free insert MUST fall back to Ingredients to re-lock exact faces & outfits",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "reaction-cu", visualOnly: false },
    { shotType: "two-shot", visualOnly: false },
    "same-location",
  ),
  true,
  "Character-to-character same-location cut must preserve seamless Estafet",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "two-shot", visualOnly: false },
    { shotType: "insert-macro", visualOnly: true },
    "all-clips",
  ),
  true,
  "Explicit all-clips mode still forces Estafet when user requests it",
);

// 43b. Multi-speaker 8s clips emit strict turn-ordered speaker locks & preserve full iconic wardrobe descriptions
const twoSpeakerLines = [
  { id: "ts-1", kind: "dialogue" as const, speaker: "Damar", delivery: "terkejut", text: "Ini akta bebas utang namaku?" },
  { id: "ts-2", kind: "dialogue" as const, speaker: "Ibu", delivery: "tenang", text: "Ibu yang melunasi semuanya diam-diam." },
];
const twoTurnDirs = buildVoAudioDirections(
  twoSpeakerLines,
  [
    { name: "Damar", voice: "young adult male Indonesian voice, tense" },
    { name: "Ibu", voice: "elderly female Indonesian voice, warm, trembling" },
  ],
  undefined,
  8,
);
assert.equal(twoTurnDirs.length, 2);
assert.ok(twoTurnDirs[0].includes("Turn 1 [0-4s, on Damar]: ONLY Damar"), `Got: ${twoTurnDirs[0]}`);
assert.ok(twoTurnDirs[1].includes("Turn 2 [4-8s, on Ibu]: ONLY Ibu"), `Got: ${twoTurnDirs[1]}`);

const ibuWardrobePrompt = buildFlowIngredientsPrompt({
  sb: { ...v2Proj.storyboard!, editStyle: "hybrid", genre: "umum", assets: [livingHostAsset] },
  segment: {
    id: "ibu-seg-3",
    index: 3,
    title: "Akta Lunas",
    locationHint: "EXT. GANG SEMPIT - MALAM HUJAN",
    scriptContent: `Damar: "Ini akta bebas utang namaku?" Ibu: "Ibu yang melunasi semuanya diam-diam."`,
    voLines: twoSpeakerLines,
    targetPanels: 1,
    shotType: "two-shot",
    flowClipSec: 8,
    multiShotBeats: true,
  },
  totalSegments: 8,
  durationSec: 8,
  ingredients: [
    {
      name: "Damar",
      category: "character",
      desc: "28-year-old Indonesian man wearing black leather jacket, grey knit scarf, dark jeans",
    },
    {
      name: "Ibu",
      category: "character",
      desc: "58-year-old Indonesian woman wearing mustard yellow shawl over dark kebaya",
    },
  ],
});
assert.ok(
  ibuWardrobePrompt.includes("black leather jacket") && ibuWardrobePrompt.includes("grey knit scarf"),
  `Character lock must preserve full signature outfit (jacket + scarf), got: ${ibuWardrobePrompt}`,
);
assert.ok(
  ibuWardrobePrompt.includes("NEVER swap speakers"),
  "Multi-speaker Flow prompt must enforce anti-speaker-swap audio lock",
);

// 43c. Two-speaker turn-switch overhead catches overlong 15-word exchanges that get cut mid-sentence
const overlongTwoTurn = voBudgetStatus(
  [
    { id: "ol-1", kind: "dialogue", speaker: "Damar", text: "Ini akta bebas utang atas namaku?" },
    { id: "ol-2", kind: "dialogue", speaker: "Ibu", text: "Kamu pikir siapa yang menebus semua utangmu selama ini?" },
  ],
  7.6,
);
assert.equal(overlongTwoTurn.over, true, `15-word 2-speaker exchange in 7.6s must flag as over-budget: ${JSON.stringify(overlongTwoTurn)}`);
const tightTwoTurn = voBudgetStatus(twoSpeakerLines, 7.6);
assert.equal(tightTwoTurn.over, false, `10-word 2-speaker exchange in 7.6s must fit comfortably: ${JSON.stringify(tightTwoTurn)}`);

// 43d. Default subtitle onset avoids empty-alley early flash (0.65s on Clip 1) & separates 2 speakers by >=0.2s gap
const defaultOnsetTimeline = planMicrodramaMergeTimeline(
  [
    {
      id: "onset-1",
      segment: {
        id: "onset-seg-1",
        index: 1,
        title: "Konfrontasi Gang",
        locationHint: "EXT. GANG - MALAM",
        scriptContent: "",
        voLines: twoSpeakerLines,
        targetPanels: 1,
        shotType: "two-shot",
        flowClipSec: 8,
        multiShotBeats: true,
        durationSec: 7.6,
        transitionOut: "cut",
      },
      sourceDurationSec: 8,
      isLocationChangeAfter: false,
    },
  ],
  { editStyle: "hybrid" },
);
assert.equal(defaultOnsetTimeline.subtitles.length, 2);
assert.ok(
  defaultOnsetTimeline.subtitles[0].startSec >= 0.6,
  `Clip 1 default subtitle onset must wait >=0.6s for character entry, got ${defaultOnsetTimeline.subtitles[0].startSec}`,
);
assert.ok(
  defaultOnsetTimeline.subtitles[1].startSec - defaultOnsetTimeline.subtitles[0].endSec >= 0.2,
  "Two-speaker subtitles must have >=0.2s breathing gap between turns",
);

// 43e. Script completeness threshold catches 8/10 truncation & asset extraction asks for all key characters
const eightOfTen = Array.from({ length: 8 }, (_, i) => ({
  id: `tr-${i + 1}`,
  index: i + 1,
  title: `Segmen ${i + 1}`,
  locationHint: "INT. RUMAH - MALAM",
  scriptContent: `Aksi lengkap segmen ${i + 1} berakhir tuntas.`,
  targetPanels: 1,
}));
assert.equal(
  isScriptIncompleteOrTruncated(eightOfTen, 10).incomplete,
  true,
  "8 segments out of target 10 must be flagged incomplete so auto-completion finishes the arc",
);
assert.ok(
  crowsAssetExt.prompt.includes("SEMUA karakter kunci"),
  "Asset extraction prompt must explicitly require extracting all key speaking characters",
);

// 44. POV: Explainer, POV: Series, Audio-First TTS Engine, Tactile Presets, Kinetic Subtitles & Smash-Cut Title Card
// 44a. Genre rulebooks, smart defaults & 4 new tactile/explainer visual style presets
const povExpRule = getGenreRulebook("pov-explainer");
const povSerRule = getGenreRulebook("pov-series");
assert.equal(isSecondPersonPovGenre("pov-explainer"), true);
assert.equal(isSecondPersonPovGenre("pov-series"), true);
assert.equal(isSecondPersonPovGenre("umum"), false);
assert.equal(povExpRule.recommendedVisualStyleId, "cutaway-diorama");
assert.equal(povSerRule.recommendedVisualStyleId, "stop-motion-wood");
assert.equal(getGenreSmartDefaults("pov-explainer").aspectRatio, "9:16");
assert.equal(getGenreSmartDefaults("pov-explainer").voAudioMode, "tts-external");
assert.equal(getGenreSmartDefaults("pov-explainer").subtitleStyle, "explainer-bold");
assert.equal(getGenreSmartDefaults("pov-series").aspectRatio, "16:9");
assert.equal(getGenreSmartDefaults("pov-series").endCardStyle, "smash-cut");

const presetIds = new Set(VISUAL_STYLE_PRESETS.map((p) => p.id));
assert.ok(presetIds.has("cutaway-diorama"), "Must expose cutaway-diorama preset");
assert.ok(presetIds.has("stop-motion-wood"), "Must expose stop-motion-wood preset");
assert.ok(presetIds.has("isometric-miniature"), "Must expose isometric-miniature preset");
assert.ok(presetIds.has("macro-science"), "Must expose macro-science preset");
assert.equal(presetIds.has("stylized-3d"), false, "Deprecated stylized-3d id must remain absent");

const povExpProj = createStoryboardProject("Rumah Bukit", { genre: "pov-explainer" });
assert.equal(povExpProj.storyboard?.aspectRatio, "9:16");
assert.equal(povExpProj.storyboard?.voAudioMode, "tts-external");
assert.equal(povExpProj.storyboard?.subtitleStyle, "explainer-bold");
const povSerProj = createStoryboardProject("Fable 9", { genre: "pov-series" });
assert.equal(povSerProj.storyboard?.aspectRatio, "16:9");
assert.equal(povSerProj.storyboard?.endCardStyle, "smash-cut");
assert.equal(povSerProj.storyboard?.episodeNumber, 1);

// 44b. Pure Web-API PCM16 -> RIFF/WAV encoder & TTS voice catalog
assert.ok(TTS_VOICE_CATALOG.some((v) => v.provider === "gemini" && v.id === "Puck"));
assert.ok(TTS_VOICE_CATALOG.some((v) => v.provider === "openai" && v.id === "onyx"));
assert.equal(defaultTtsVoiceForGenre("pov-explainer", "gemini"), "Puck");
assert.equal(defaultTtsVoiceForGenre("pov-series", "gemini"), "Charon");
assert.equal(parsePcmRateFromMime("audio/L16;codec=pcm;rate=24000"), 24000);
assert.equal(parsePcmRateFromMime("audio/pcm;rate=16000"), 16000);
assert.ok(buildTtsDeliveryInstruction({ genre: "pov-explainer" }).includes("150 WPM"));
assert.ok(buildTtsDeliveryInstruction({ genre: "pov-series" }).includes("120 WPM"));

const samplePcm = new Uint8Array([0, 0, 127, 0, 0, 128, 255, 127]);
const wavBytes = pcm16ToWavBytes(samplePcm, 24000, 1, 16);
assert.equal(wavBytes.byteLength, 44 + samplePcm.byteLength, "WAV must add exact 44-byte RIFF header");
const wavHeader = String.fromCharCode(...wavBytes.slice(0, 4)) + String.fromCharCode(...wavBytes.slice(8, 12));
assert.equal(wavHeader, "RIFFWAVE", "WAV header must contain RIFF and WAVE magic bytes");
const wavView = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
assert.equal(wavView.getUint32(24, true), 24000, "WAV sample rate must match 24000 Hz");
assert.equal(wavView.getUint32(40, true), samplePcm.byteLength, "WAV data chunk size must match PCM payload length");
const wavDataUrl = buildWavDataUrlFromPcmBase64(Buffer.from(samplePcm).toString("base64"), 24000);
assert.ok(wavDataUrl.startsWith("data:audio/wav;base64,"), "buildWavDataUrlFromPcmBase64 must emit audio/wav data URL");

// 44c. tts-external Veo Foley-Only prompt generation & POV: Series World Rule Continuity Lock
const povExpSb: StoryboardData = {
  ...createEmptyStoryboard({ genre: "pov-explainer", visualStyle: VISUAL_STYLE_PRESETS.find((p) => p.id === "cutaway-diorama")!.prompt }),
  storySpine: "Kamu menggali bukit -> air merembes -> pasang drainase -> lahirlah rumah tanah.",
  assets: [
    {
      id: "loc-hill",
      name: "Diorama Bukit Cutaway",
      category: "location",
      roleInScript: "Master stage penampang bukit",
      visualDesc: "Architectural cutaway cross-section of a lush green hillside exposing brown soil layers and limestone rock",
      approved: true,
      candidates: [],
    },
  ],
};
const povExpSeg: StorySegment = {
  id: "pe-1",
  index: 1,
  title: "Gali Bukit",
  locationHint: "EXT. DIORAMA BUKIT - SIANG",
  scriptContent: 'Narator: "Kalau kamu mencoba membangun rumah di dalam bukit, hujan pertama langsung membuat atapnya runtuh."',
  targetPanels: 1,
  voLines: [{ id: "v1", kind: "narration", text: "Kalau kamu mencoba membangun rumah di dalam bukit, hujan pertama langsung meruntuhkan atapnya." }],
  flowShot: {
    startPose: "Clean architectural cutaway of a grassy hillside diorama under studio daylight",
    actionPrompt: "An excavator scoop carves a tidy rectangular cavity into the soil layer while tiny pebbles tumble down and rainwater seeps through the top crust.",
    endPose: "Damp mud cavity with droplets pooling along the cut ridge",
    sfx: "crisp soil digging crunch, small pebbles tumbling, gentle water trickle",
  },
};
assert.equal(resolveVoAudioMode(povExpSb), "tts-external");
assert.equal(resolveSubtitleStyle(povExpSb), "explainer-bold");
const povExpVeoPrompt = buildFlowIngredientsPrompt({
  sb: povExpSb,
  segment: povExpSeg,
  totalSegments: 12,
  ingredients: [{ category: "location", name: "Diorama Bukit Cutaway", desc: povExpSb.assets[0].visualDesc }],
  durationSec: 4,
});
assert.ok(povExpVeoPrompt.includes("zero lip-sync"), "tts-external Veo prompt must explicitly enforce zero lip-sync");
assert.ok(povExpVeoPrompt.includes("tactile foley SFX ONLY"), "tts-external Veo prompt must request tactile foley SFX ONLY");
assert.ok(povExpVeoPrompt.includes("NO background music or score"), "tts-external Veo prompt must still forbid music");
assert.ok(!povExpVeoPrompt.includes("Kalau kamu mencoba"), "tts-external Veo prompt must NOT embed spoken narration for Veo to speak");
assert.ok(povExpVeoPrompt.length < 1600, `POV Explainer Veo prompt must stay lean (<1600 chars), got ${povExpVeoPrompt.length}`);

const povSerSb: StoryboardData = {
  ...createEmptyStoryboard({ genre: "pov-series", visualStyle: VISUAL_STYLE_PRESETS.find((p) => p.id === "stop-motion-wood")!.prompt }),
  episodeNumber: 1,
  seriesWorldRule: "Every time the red lever clicks, the room shrinks by ten percent",
};
assert.equal(resolveEndCardStyle(povSerSb), "smash-cut");
assert.ok(
  buildContinuityBible(povSerSb).includes("World Rule: Every time the red lever clicks"),
  "Continuity Bible must lock POV: Series World Rule verbatim",
);

// 44d. Shot defaults for POV: Explainer (zero dip-black, TTS auto-sync, progressive relay) & POV: Series (8s Long Hold)
const povExpInferred = inferMicrodramaShotDefaults(
  [
    { ...povExpSeg, ttsDurationSec: 3.4 },
    { ...povExpSeg, id: "pe-2", index: 2, title: "Pasang Drainase", ttsDurationSec: 4.1 },
  ],
  "hybrid",
  "pov-explainer",
);
assert.equal(povExpInferred[0].transitionOut, "cut", "POV: Explainer must never insert dip-to-black between progressive layers");
assert.equal(povExpInferred[0].multiShotBeats, false, "POV: Explainer uses single-take progressive builds");
assert.ok((povExpInferred[0].durationSec ?? 0) >= 3.5 && (povExpInferred[0].durationSec ?? 0) <= 3.9, "POV: Explainer must auto-sync shot duration to measured TTS length");
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "insert-macro", visualOnly: false },
    { shotType: "establishing-aerial", visualOnly: false },
    "same-location",
    "pov-explainer",
  ),
  true,
  "POV: Explainer Master Stage layers stay Estafet relay-eligible on same location",
);

const povSerSegs: StorySegment[] = Array.from({ length: 8 }, (_, idx) => ({
  id: `ps-${idx + 1}`,
  index: idx + 1,
  title: `Shot ${idx + 1}`,
  locationHint: idx < 5 ? "INT. KAMAR KAYU - MALAM" : "INT. LORONG BELAKANG - MALAM",
  scriptContent: `Kamu menyentuh tuas kayu di meja. Narator: "Kamu yakin itu hanya suara mesin tua."`,
  targetPanels: 1,
  voLines: [{ id: `v-${idx}`, kind: "narration", text: "Kamu yakin itu hanya suara mesin tua." }],
}));
const povSerInferred = inferMicrodramaShotDefaults(povSerSegs, "hybrid", "pov-series");
assert.ok(
  povSerInferred.some((s) => s.suspenseHold && s.flowClipSec === 8 && (s.durationSec ?? 0) >= 7.0),
  "POV: Series must auto-schedule at least one 8s Long-Hold suspense beat contrasting fast cuts",
);
assert.ok(
  povSerInferred.some((s) => !s.suspenseHold && s.flowClipSec === 4 && (s.durationSec ?? 0) <= 3.0),
  "POV: Series non-hold beats must remain snappy fast-cut (~2.1-2.6s)",
);

// 44e. Kinetic 2-4 word subtitles (explainer-bold) & 3.0s Smash-Cut Black Title Card timeline extension
const kineticCues = chunkKineticSubtitleCues(
  "Kalau kamu membangun rumah di dalam bukit, air hujan langsung masuk lewat tanah.",
  0,
  4.0,
  3,
);
assert.ok(kineticCues.length >= 4, `Expected >=4 snappy 2-4 word kinetic chunks, got ${kineticCues.length}`);
assert.ok(
  kineticCues.every((c) => c.text.split(/\s+/).length <= 4),
  "Every explainer-bold kinetic chunk must stay <= 4 words",
);
const smashTimeline = planMicrodramaMergeTimeline(
  [
    { id: "c1", segment: povSerInferred[0], sourceDurationSec: 4 },
    { id: "c2", segment: povSerInferred[7], sourceDurationSec: 4 },
  ],
  { editStyle: "hybrid", subtitleStyle: "explainer-bold", endCardStyle: "smash-cut", smashCutDurationSec: 3.0, useExternalTts: true },
);
assert.equal(smashTimeline.smashCutDurationSec, 3.0, "Smash-Cut timeline must append 3.0s episode card");
assert.ok(
  Math.abs(smashTimeline.totalDurationSec - ((smashTimeline.smashCutStartSec ?? 0) + 3.0)) < 0.05,
  "Total timeline duration must include Smash-Cut title card length",
);
assert.ok(
  smashTimeline.subtitles.length >= 4,
  "explainer-bold subtitle mode inside planMicrodramaMergeTimeline must emit kinetic sub-chunks",
);

// 44f. POV: Explainer & POV: Series script prompts + coherence audits
const povSerScriptPrompt = buildGenerateScriptPrompt({
  projectName: "Fable 9",
  idea: "Kamu menemukan tombol merah di kamar miniatur kayu.",
  genre: "pov-series",
  visualStyle: povSerSb.visualStyle,
  aspectRatio: "16:9",
  targetSegments: 12,
  editStyle: "hybrid",
  seriesWorldRule: "Setiap tombol ditekan, waktu mundur 60 detik tetapi satu benda hilang selamanya",
  episodeNumber: 2,
});
assert.ok(povSerScriptPrompt.prompt.includes("Episode 2"), "POV: Series script prompt must inject episode number");
assert.ok(povSerScriptPrompt.prompt.includes("waktu mundur 60 detik"), "POV: Series script prompt must inject seriesWorldRule");
assert.ok(povSerScriptPrompt.prompt.includes("LONG HOLD 8s"), "POV: Series script prompt must instruct Long-Hold 8s beat");

const povExpBadAudit = auditStoryCoherence({
  scriptText: 'BENANG MERAH: Rantai rumah.\nSEGMEN 1 — Awal | EXT. BUKIT - SIANG\nBudi membangun rumah dengan sekop.\n\nSEGMEN 2 — Tengah | EXT. BUKIT - SIANG\nBudi memasang kayu.\n\nSEGMEN 3 — Klimaks | EXT. BUKIT - SIANG\nAtap jadi kuat.\n\nSEGMEN 4 — Akhir | EXT. BUKIT - SIANG\nRumah selesai berdiri kokoh.',
  storySpine: "Rantai rumah.",
  frames: [],
  genre: "pov-explainer",
});
assert.ok(
  povExpBadAudit.warnings.some((w) => /orang ke-2/i.test(w)),
  "POV: Explainer audit must warn when 2nd-person 'Kamu' POV is missing",
);

const povSerCliffhangerAudit = auditStoryCoherence({
  scriptText:
    'BENANG MERAH: Tombol merah.\nSEGMEN 1 — Awal | INT. KAMAR - MALAM\nNarator: "Kamu menekan tombol merah untuk pertama kalinya."\n\nSEGMEN 2 — Uji | INT. KAMAR - MALAM\nNarator: "Kamu mendengar detak jam berhenti mendadak."\n\nSEGMEN 3 — Bukaan | INT. LORONG - MALAM\nNarator: "Pintu di sampingmu terbuka menampakkan lorong gelap."\n\nSEGMEN 4 — Akhir | INT. LORONG - MALAM\nNarator: "Kamu berlari meraih gagang pintu tepat saat lampu padam lalu semuanya menjadi gelap."',
  storySpine: "Tombol merah.",
  frames: [],
  genre: "pov-series",
  seriesWorldRule: "Setiap tombol ditekan, cahaya hilang 10 detik.",
});
assert.equal(
  povSerCliffhangerAudit.warnings.some((w) => /menggantung/i.test(w)),
  false,
  "POV: Series audit must allow intentional Smash-Cut cliffhanger endings",
);

// =========================================================================
// 45. SEAMLESS END-FRAME ESTAFET & SMOOTH CAMERA GLIDES FOR POV EXPLAINER & POV SERIES
// =========================================================================

// 45a. POV: Explainer stays Estafet relay-eligible even if sub-layer locationHint differs or shotType is face-free
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: false, shotType: "insert-macro", visualOnly: false },
    { shotType: "establishing-aerial", visualOnly: false },
    "same-location",
    "pov-explainer",
  ),
  true,
  "POV: Explainer must stay Estafet relay-eligible across ALL evolving Master Stage sub-layers",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "insert-macro", visualOnly: false },
    { shotType: "establishing-aerial", visualOnly: false },
    "off",
    "pov-explainer",
  ),
  false,
  "Explicit relayMode='off' must still disable Estafet for POV: Explainer",
);

// 45b. POV: Series stays Estafet relay-eligible across same-room shots (including pushing INTO insert-macro
//      and reaction-cu -> tracking-action), EXCEPT pulling back OUT of a face-free insert-macro into a character shot
//      (which MUST re-lock exact faces/outfits via Ingredients + same-room spatial bridge!) and Room 1 -> Room 2 transitions!
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "insert-macro", visualOnly: true },
    { shotType: "reaction-cu", visualOnly: false },
    "same-location",
    "pov-series",
  ),
  true,
  "POV: Series same-room push INTO insert-macro must stay Estafet relay-eligible (no jump cut reset)",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "tracking-action", visualOnly: false },
    { shotType: "reaction-cu", visualOnly: false },
    "same-location",
    "pov-series",
  ),
  true,
  "POV: Series same-room reaction-cu -> tracking-action must stay Estafet relay-eligible",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: true, shotType: "end-hook", visualOnly: false },
    { shotType: "insert-macro", visualOnly: true },
    "same-location",
    "pov-series",
  ),
  false,
  "POV: Series pulling back OUT of a face-free insert-macro must switch back to Ingredients to re-lock exact character faces & outfits",
);
assert.equal(
  isClipRelayEligibleForPlans(
    { sameLocationAsPrev: false, shotType: "establishing-aerial", visualOnly: false },
    { shotType: "tracking-action", visualOnly: false },
    "same-location",
    "pov-series",
  ),
  false,
  "POV: Series Room 1 -> Room 2 location transition must anchor Room 2 via Ingredients",
);

// 45c. buildOmniClipPlans forces sameLocationAsPrev & generates relayPrompt for POV: Explainer even when locationHint varies
const povExpRelayProj = createStoryboardProject("Rumah Bukit Estafet", {
  genre: "pov-explainer",
  visualStyle: VISUAL_STYLE_PRESETS.find((p) => p.id === "cutaway-diorama")!.prompt,
  aspectRatio: "16:9",
});
povExpRelayProj.storyboard!.assets = [
  {
    id: "loc-diorama",
    name: "Diorama Bukit",
    category: "location",
    roleInScript: "Master stage",
    visualDesc: "Cutaway hillside diorama",
    approved: true,
    candidates: [{ id: "c1", dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==", model: "test", createdAt: 1 }],
    selectedCandidateId: "c1",
  },
];
povExpRelayProj.storyboard!.segments = [
  {
    ...povExpSeg,
    id: "pe-r1",
    index: 1,
    locationHint: "EXT. BUKIT BAGIAN ATAS - SIANG",
    shotType: "establishing-aerial",
  },
  {
    ...povExpSeg,
    id: "pe-r2",
    index: 2,
    title: "Lapisan Drainase",
    locationHint: "INT. RONGGA TANAH BAWAH - SIANG",
    shotType: "insert-macro",
    flowShot: {
      startPose: "Damp mud cavity with droplets pooling along the cut ridge",
      actionPrompt: "Clay drainage pipes slide neatly into the mud trench as water diverts away smoothly.",
      endPose: "Installed drainage channels keeping the inner soil cavity dry",
      sfx: "crisp pipe click, steady water diversion trickle",
    },
  },
];
const povExpPlans = buildOmniClipPlans(povExpRelayProj, { mode: "ingredients", durationSec: 4, resolution: "720p" });
assert.equal(povExpPlans.length, 2);
assert.equal(povExpPlans[1].sameLocationAsPrev, true, "POV: Explainer Clip 2 must force sameLocationAsPrev=true");
assert.ok(povExpPlans[1].relayPrompt && povExpPlans[1].relayPrompt.length > 50, "POV: Explainer Clip 2 must compile relayPrompt");

// 45d. relay-frame prompt uses smooth continuous camera glide (ZERO static Shot grammar cut!) & preserves built layers
const povRelayPrompt = buildFlowIngredientsPrompt({
  sb: povExpRelayProj.storyboard!,
  segment: povExpRelayProj.storyboard!.segments[1],
  prevSegment: povExpRelayProj.storyboard!.segments[0],
  totalSegments: 6,
  ingredients: [],
  durationSec: 4,
  deliveryMode: "relay-frame",
});
assert.ok(
  povRelayPrompt.includes("Smooth continuous camera push-in directly from the attached starting frame"),
  "relay-frame insert-macro must use smooth continuous camera push-in instead of static jump-cut framing",
);
assert.equal(
  povRelayPrompt.includes("Shot grammar (insert-macro):"),
  false,
  "relay-frame mode must NOT inject contradictory static Shot grammar directive",
);
assert.ok(
  povRelayPrompt.includes("Preserve every previously built layer"),
  "POV relay-frame prompt must preserve all previously built layers from the attached start frame",
);

// 45e. Director AI prompt tags POV: Explainer & POV: Series same-stage/same-room clips with DIRECT ESTAFET & smooth Framing Target
const povExpDirBuilt = buildFlowDirectorPromptsPrompt({
  projectName: "Rumah Bukit Estafet",
  sb: povExpRelayProj.storyboard!,
  segments: povExpRelayProj.storyboard!.segments,
  durationSec: 4,
});
assert.ok(
  povExpDirBuilt.prompt.includes("SAME MASTER STAGE, DIRECT ESTAFET FROM CLIP 1'S FINAL FRAME"),
  "POV: Explainer director prompt must tag Clip 2 as DIRECT ESTAFET on the same Master Stage",
);
assert.ok(
  povExpDirBuilt.prompt.includes("Smooth Continuous Camera Glide from Clip 1 End Frame"),
  "POV: Explainer Estafet clips must use smooth continuous Framing Target instead of static angle jump",
);
assert.ok(
  povExpDirBuilt.prompt.includes("END FRAME N-1 -> START FRAME N"),
  "Director prompt must enforce END FRAME N-1 -> START FRAME N baton pass",
);

const povSerDirBuilt = buildFlowDirectorPromptsPrompt({
  projectName: "Fable 9",
  sb: povSerSb,
  segments: [
    { ...povSerInferred[0], shotType: "establishing-aerial" },
    { ...povSerInferred[1], shotType: "insert-macro" },
    { ...povSerInferred[2], shotType: "reaction-cu" },
  ],
  durationSec: 4,
});
assert.ok(
  povSerDirBuilt.prompt.includes("SAME ROOM, DIRECT ESTAFET FROM CLIP 1'S FINAL FRAME") &&
    povSerDirBuilt.prompt.includes("SAME LOCATION AFTER/INTO INSERT (Ingredients — Re-Lock Exact Character Faces & Outfits)"),
  "POV: Series director prompt must tag push-into insert-macro as DIRECT ESTAFET and pull-out post-insert shot as Ingredients re-lock",
);
assert.ok(
  povSerDirBuilt.prompt.includes("Smooth Continuous Camera Move from Clip 1 End Frame"),
  "POV: Series same-room Estafet clips must use smooth continuous Framing Target",
);

// 45f. Script generation prompts for POV: Explainer & POV: Series enforce ESTAFET VISUAL continuation
const povExpScriptBuilt = buildGenerateScriptPrompt({
  projectName: "Rumah Bukit",
  idea: "Membangun rumah bawah tanah di dalam bukit",
  genre: "pov-explainer",
  visualStyle: povExpSb.visualStyle,
  aspectRatio: "16:9",
  targetSegments: 8,
  editStyle: "hybrid",
});
assert.ok(
  povExpScriptBuilt.prompt.includes("ESTAFET VISUAL KUMULATIF"),
  "POV: Explainer script prompt must enforce cumulative end-to-start Estafet visual continuity",
);
assert.ok(
  povSerScriptPrompt.prompt.includes("ESTAFET VISUAL REAL-TIME"),
  "POV: Series script prompt must enforce real-time same-room Estafet visual continuity",
);

// =========================================================================
// 46. STRICT CLAYMATION / STOP-MOTION CHARACTER MEDIUM LOCK (ANTI-LIVE-ACTION DRIFT)
// =========================================================================

const clayPresetPrompt = VISUAL_STYLE_PRESETS.find((p) => p.id === "stop-motion-wood")!.prompt;
const legacyClayPrompt =
  "Handcrafted Laika-inspired stop-motion miniature aesthetic, carved matte wood grain, knit wool fabrics, subtle tactile clay textures, miniature tabletop photography";

assert.equal(detectVisualMedium(clayPresetPrompt), "clay-stopmotion");
assert.equal(detectVisualMedium(legacyClayPrompt), "clay-stopmotion");
assert.equal(detectVisualMedium("Boneka karakter tanah liat claymation"), "clay-stopmotion");
assert.equal(detectVisualMedium(VISUAL_STYLE_PRESETS.find((p) => p.id === "cutaway-diorama")!.prompt), "miniature-diorama");
assert.equal(detectVisualMedium(VISUAL_STYLE_PRESETS.find((p) => p.id === "anime-modern")!.prompt), "illustrated-2d");
assert.equal(detectVisualMedium(VISUAL_STYLE_PRESETS[0].prompt), "live-action");
assert.equal(matchVisualStylePreset(legacyClayPrompt), "stop-motion-wood", "Legacy stop-motion-wood string must still match preset");

const adaptedClayChar = adaptCharacterDescForMedium(
  "Raka: young adult man, warm Indonesian tan skin, neatly swept side-parted hair, wearing denim jacket",
  clayPresetPrompt,
);
assert.ok(
  /sculpted claymation puppet figurine/i.test(adaptedClayChar),
  `Clay character adaptation must explicitly lock puppet figurine wording, got: ${adaptedClayChar}`,
);
assert.equal(
  /\bskin\b/i.test(adaptedClayChar),
  false,
  `Clay character adaptation must scrub raw human 'skin' cues, got: ${adaptedClayChar}`,
);

// 46b. buildContinuityBible for claymation must NEVER force 35mm lens and must explicitly forbid live-action humans
const clayCharAsset: StoryAsset = {
  id: "clay-raka",
  name: "Raka",
  category: "character",
  roleInScript: "Protagonis utama",
  visualDesc: "young adult man, warm Indonesian tan skin, wearing mustard knit sweater and dark trousers",
  approved: true,
  isAnchor: true,
  candidates: [],
};
const claySb: StoryboardData = {
  ...createEmptyStoryboard({ genre: "pov-series", visualStyle: clayPresetPrompt }),
  assets: [clayCharAsset],
};
const clayBible = buildContinuityBible(claySb);
assert.equal(clayBible.includes("35mm lens"), false, "Claymation Continuity Bible must NEVER inject 35mm lens");
assert.ok(
  /claymation|plasticine clay/i.test(clayBible),
  `Claymation Continuity Bible must preserve claymation medium without truncating it away, got: ${clayBible}`,
);
assert.ok(
  clayBible.includes("NEVER live-action human actors"),
  "Claymation Continuity Bible must explicitly forbid live-action human actors",
);

// 46c. buildAssetImagePrompt for claymation character must enforce sculpted clay puppet figurine sheet (zero human skin)
const clayAssetImgPrompt = buildAssetImagePrompt(clayCharAsset, clayPresetPrompt);
assert.ok(
  clayAssetImgPrompt.includes("claymation stop-motion puppet figurine design sheet"),
  "Clay character asset image prompt must explicitly request a claymation stop-motion puppet figurine sheet",
);
assert.ok(
  clayAssetImgPrompt.includes("STRICTLY NOT a real human person"),
  "Clay character asset image prompt must explicitly forbid real human photography",
);
assert.equal(
  /warm Indonesian tan skin/i.test(clayAssetImgPrompt),
  false,
  "Clay character asset image prompt must adapt human skin wording into matte sculpted clay",
);

// 46d. buildFlowIngredientsPrompt (Ingredients & Relay) for claymation locks clay puppet medium at TOP and Avoid guardrails
const claySeg: StorySegment = {
  id: "cl-1",
  index: 1,
  title: "Sentuh Tuas Merah",
  locationHint: "INT. KAMAR KAYU - MALAM",
  scriptContent: 'Narator: "Kamu menatap tuas merah di depanmu."',
  targetPanels: 1,
  voLines: [{ id: "cv1", kind: "narration", text: "Kamu menatap tuas merah di depanmu." }],
  flowShot: {
    startPose: "Raka clay puppet standing beside the wooden desk under a warm tungsten desk lamp",
    actionPrompt: "The sculpted clay puppet slowly reaches out one matte clay hand toward the glowing red lever.",
    endPose: "Clay fingertips resting right above the red lever",
    sfx: "wood creak, gentle tungsten hum",
  },
};
const clayVeoIngredients = buildFlowIngredientsPrompt({
  sb: claySb,
  segment: claySeg,
  totalSegments: 8,
  ingredients: [{ category: "character", name: "Raka", desc: clayCharAsset.visualDesc }],
  durationSec: 4,
  deliveryMode: "ingredients",
});
const clayVeoRelay = buildFlowIngredientsPrompt({
  sb: claySb,
  segment: { ...claySeg, id: "cl-2", index: 2 },
  prevSegment: claySeg,
  totalSegments: 8,
  ingredients: [],
  durationSec: 4,
  deliveryMode: "relay-frame",
});
for (const [label, prompt] of [
  ["ingredients", clayVeoIngredients],
  ["relay-frame", clayVeoRelay],
] as const) {
  assert.ok(
    prompt.includes("STRICT CLAYMATION LOCK"),
    `Clay Veo ${label} prompt must front-load STRICT CLAYMATION LOCK`,
  );
  assert.ok(
    prompt.includes("real live-action human actors, photorealistic human skin"),
    `Clay Veo ${label} prompt must forbid live-action human actors & human skin in Avoid guardrails`,
  );
  assert.equal(
    /warm Indonesian tan skin/i.test(prompt),
    false,
    `Clay Veo ${label} prompt must adapt Character lock away from raw human skin cues`,
  );
}

// 46e. Director AI, Asset Extraction, and Frame Composition also enforce claymation puppet lock
const clayDirBuilt = buildFlowDirectorPromptsPrompt({
  projectName: "Kamar Kayu",
  sb: claySb,
  segments: [claySeg],
  durationSec: 4,
});
assert.ok(
  clayDirBuilt.prompt.includes("STRICT CLAYMATION CHARACTER MEDIUM LOCK"),
  "Clay Director AI prompt must enforce STRICT CLAYMATION CHARACTER MEDIUM LOCK",
);
const clayExtractBuilt = buildExtractAssetsFromScriptPrompt({
  projectName: "Kamar Kayu",
  scriptText: 'SEGMEN 1 | INT. KAMAR KAYU\nRaka berdiri di kamar kayu.',
  visualStyle: clayPresetPrompt,
  genre: "pov-series",
});
assert.ok(
  clayExtractBuilt.prompt.includes("KHUSUS GAYA CLAYMATION / STOP-MOTION"),
  "Clay asset extraction prompt must instruct Gemini to describe characters as matte clay puppets",
);
const clayFramePrompt = composeStoryboardFramePrompt(
  {
    id: "cf-1",
    index: 1,
    segmentId: "cl-1",
    title: "Tuas Merah",
    sceneSummary: "Raka meraih tuas",
    visualPrompt: "Raka reaches toward the red lever",
    scriptExcerpt: "",
    dialogue: "",
    shotSize: "MS",
    cameraAngle: "Front",
    assetIds: ["clay-raka"],
    sameLocationAsPrev: false,
    approved: false,
    candidates: [],
  },
  { visualStyle: clayPresetPrompt, assets: [clayCharAsset], genre: "pov-series" },
);
assert.ok(
  clayFramePrompt.prompt.includes("STRICT CLAYMATION MEDIUM LOCK"),
  "Clay storyboard frame prompt must inject STRICT CLAYMATION MEDIUM LOCK",
);
assert.equal(
  clayFramePrompt.prompt.includes("natural body proportions"),
  false,
  "Clay storyboard frame prompt must not request realistic human body proportions",
);

// =========================================================================
// 47. HORROR-CINEMA EVALUATION FIXES: POST-INSERT SPATIAL CONTINUITY, CLEAR TWIST LOGIC & WEBKIT SAFE MERGER
// =========================================================================

// 47a. Post-insert Ingredients clip in the SAME ROOM must carry exact spatial posture/prop continuity bridge (ZERO teleporting)
const postInsertPrevSeg: StorySegment = {
  id: "hi-2",
  index: 2,
  title: "Tanda di Tengkuk",
  locationHint: "INT. PANGKAS RAMBUT KAYU TUA - TENGAH MALAM",
  scriptContent: "[VISUAL ONLY] Tangan Mahesa melipat syal mustard Genta.",
  targetPanels: 1,
  shotType: "insert-macro",
  visualOnly: true,
  flowShot: {
    startPose: "Macro close-up of clay hands folding mustard scarf down",
    actionPrompt: "Clay fingers pull back the scarf revealing the crescent nape mark beside the open drawer sketch.",
    endPose: "Clay hand frozen over the ivory razor beside the crescent mark and open wanted drawer",
    sfx: "wool rustle, wood creak",
  },
};
const postInsertNextSeg: StorySegment = {
  id: "hi-3",
  index: 3,
  title: "Pisau di Atas Meja",
  locationHint: "INT. PANGKAS RAMBUT KAYU TUA - TENGAH MALAM",
  scriptContent: 'Mahesa: "Tanda di lehermu persis sama dengan buronan kota!"',
  targetPanels: 1,
  shotType: "dialogue-ots",
  multiShotBeats: true,
  voLines: [{ id: "hv1", kind: "dialogue", speaker: "Mahesa", text: "Tanda di lehermu persis sama dengan buronan kota!" }],
  flowShot: {
    startPose: "Genta clay puppet still seated in the maroon barber chair grabbing Mahesa wrist",
    actionPrompt: "Genta twists in the barber chair seizing Mahesa wrist as the ivory razor clatters onto the wooden counter.",
    endPose: "Mahesa locking Genta wrists near the open drawer",
    sfx: "razor clatter, tense breathing",
  },
};
const postInsertPrompt = buildFlowIngredientsPrompt({
  sb: claySb,
  segment: postInsertNextSeg,
  prevSegment: postInsertPrevSeg,
  totalSegments: 5,
  ingredients: [{ category: "character", name: "Raka", desc: clayCharAsset.visualDesc }],
  durationSec: 8,
  deliveryMode: "ingredients",
});
assert.ok(
  postInsertPrompt.includes("Same-room continuous cut from previous shot") &&
    postInsertPrompt.includes("ZERO teleporting"),
  `Post-insert same-room Ingredients prompt must include spatial continuity bridge to prevent teleporting, got: ${postInsertPrompt}`,
);
assert.ok(
  clayDirBuilt.prompt.includes("SAME LOCATION AFTER/INTO INSERT") &&
    clayDirBuilt.prompt.includes("NEVER teleport a seated character"),
  "Director Rule 6 must enforce exact seated/standing posture preservation on post-insert clips",
);

// 47b. Short 5-segment hybrid script prompt must enforce consistent character roles & clear resolved ending (anti-ambiguity)
const shortHybridScript = buildGenerateScriptPrompt({
  projectName: "Pangkas Tengah Malam",
  idea: "Seorang tamu datang mencukur tengah malam dan ternyata salah satu dari mereka buronan.",
  genre: "umum",
  visualStyle: clayPresetPrompt,
  aspectRatio: "9:16",
  targetSegments: 5,
  editStyle: "hybrid",
});
assert.ok(
  shortHybridScript.prompt.includes("LOGIKA PERAN & TWIST 100% KONSISTEN"),
  "Script prompt must enforce strict character-role consistency between BENANG MERAH and all segments",
);
assert.ok(
  shortHybridScript.prompt.includes("PENUTUP JELAS & TUNTAS (ANTI-AMBIGU)"),
  "Short 4-6 segment hybrid script prompt must require a clear resolved twist instead of an ambiguous silent cut",
);

// 47c. AnimateStep Pro Cinema Merger must keep WebKit single-slot safe mode, decoupled AudioBuffer pre-decode, backup pump, premature-stop detection, duration verification & full-clip pacing option
const animateStepSrc = readFileSync(new URL("../components/AnimateStep.tsx", import.meta.url), "utf8");
assert.ok(
  animateStepSrc.includes("useSingleSlotSafe") && animateStepSrc.includes("keepAliveOsc"),
  "AnimateStep merger must preserve single-slot WebKit safe export and silent keep-alive audio clock",
);
assert.ok(
  animateStepSrc.includes("decodedClipAudio") && animateStepSrc.includes("usePreDecodedAudio"),
  "AnimateStep merger must pre-decode clip MP4 audio into AudioBuffers so <video> stays muted and immune to iOS gesture expiry",
);
assert.ok(
  animateStepSrc.includes("backupInterval") && animateStepSrc.includes("mergeClipPacing"),
  "AnimateStep merger must preserve 25fps rAF-backup pump and full-clip vs smart-trim pacing toggle",
);
assert.ok(
  animateStepSrc.includes("stoppingRecorder") && animateStepSrc.includes("verifiedDurSec"),
  "AnimateStep merger must preserve premature-stop detection and post-export duration verification",
);

// =========================================================================
// 48. EPISODE 1 EVALUATION FIXES: ANTI-MORPH POST-MACRO RE-LOCK, COMPACT OUTFIT LOCK,
//     QUOTE VO LEAK FILTER, CLEAR 1-RULE STORY PROMPT, SUBTITLES DEFAULT & STEP 4 TTS GUARD
// =========================================================================

// 48a. extractVoLinesFromSegment must NOT extract prop initials ("K.W."), engraved notes, or [VISUAL ONLY] lines
const kiranaAsset: StoryAsset = {
  id: "char-kirana",
  name: "Kirana",
  category: "character",
  roleInScript: "Protagonis 'Kamu' — mahasiswi peneliti",
  visualDesc:
    "Indonesian woman in her early twenties, slender build, neat high ponytail dark brown hair, wearing a rolled-sleeve red-and-navy plaid flannel shirt over a cream t-shirt and dark jeans, handcrafted claymation studio lighting",
  approved: true,
  isAnchor: true,
  candidates: [{ id: "c-kirana", dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==", model: "test", createdAt: 1 }],
  selectedCandidateId: "c-kirana",
};

const segWithPropInitials: StorySegment = {
  id: "ep1-s1",
  index: 1,
  title: "Pulpen di Meja Profesor",
  locationHint: "INT. RUANG KERJA PROFESOR - MALAM",
  targetPanels: 1,
  scriptContent:
    'Kirana menatap pulpen merah berukir inisial "K.W." di samping map bertuliskan aturan baku: "Jangan pernah mencoret nama yang masih hidup."\nNarator (pelan, mencekam): "Kamu baru saja menemukan pulpen merah profesor yang hilang setahun lalu."',
  visualOnly: false,
  shotType: "establishing-aerial",
};
const extractedEp1S1 = extractVoLinesFromSegment(segWithPropInitials, [kiranaAsset]);
assert.equal(extractedEp1S1.length, 1, `Expected ONLY the explicit Narator line, got: ${JSON.stringify(extractedEp1S1)}`);
assert.equal(extractedEp1S1[0].kind, "narration");
assert.ok(extractedEp1S1[0].text.includes("pulpen merah profesor"));

const segVisualOnlyWithInitials: StorySegment = {
  id: "ep1-s3",
  index: 3,
  title: "Ujung Pena Berpijar",
  locationHint: "INT. RUANG KERJA PROFESOR - MALAM",
  targetPanels: 1,
  scriptContent:
    '[VISUAL ONLY] Close-up jari Kirana memutar badan pulpen merah berukir "K.W." di atas kertas catatan yang mulai menghitam.',
  visualOnly: true,
  shotType: "insert-macro",
};
assert.equal(
  extractVoLinesFromSegment(segVisualOnlyWithInitials, [kiranaAsset]).length,
  0,
  "[VISUAL ONLY] segment with quoted prop initials must extract 0 VO lines",
);

// Legacy polluted "K.W." dialogue stored in voLines must be filtered out of burned-in subtitles while real dialogue stays!
const legacyPollutedTimeline = planMicrodramaMergeTimeline(
  [
    {
      id: "legacy-s1",
      sourceDurationSec: 4,
      segment: {
        ...segWithPropInitials,
        voLines: [
          { id: "v1", kind: "narration", text: "Kamu menemukan pulpen merah profesor." },
          { id: "v2", kind: "dialogue", speaker: "Kirana", text: "K.W." },
        ],
      },
    },
    {
      id: "legacy-s2",
      sourceDurationSec: 4,
      segment: {
        id: "leg-2",
        index: 2,
        title: "Peringatan",
        locationHint: "INT. RUANG KERJA PROFESOR - MALAM",
        targetPanels: 1,
        scriptContent: 'Kirana: "Diam!"',
        voLines: [{ id: "v3", kind: "dialogue", speaker: "Kirana", text: "Diam!" }],
      },
    },
  ],
  { editStyle: "hybrid", useExternalTts: true },
);
assert.equal(
  legacyPollutedTimeline.subtitles.some((c) => c.rawText === "K.W."),
  false,
  "Legacy polluted prop-initial dialogue ('K.W.') must be filtered out of subtitle cues",
);
assert.ok(
  legacyPollutedTimeline.subtitles.some((c) => c.rawText.includes("pulpen merah profesor")) &&
    legacyPollutedTimeline.subtitles.some((c) => c.rawText === "Diam!"),
  "Genuine narration and short real dialogue ('Diam!') must be preserved in subtitle cues",
);

// 48b. buildContinuityCast preserves hair & signature outfit (plaid flannel + ponytail) instead of truncating at 55 chars
const castLook = buildContinuityCast([kiranaAsset]);
assert.equal(castLook.length, 1);
assert.ok(
  /plaid flannel/i.test(castLook[0].look) && /ponytail/i.test(castLook[0].look),
  `buildContinuityCast must preserve signature hair & outfit, got: ${castLook[0].look}`,
);

// 48c. buildFlowIngredientsPrompt keeps Character lock on tracking-action (skips ONLY on insert-macro) + injects same-room spatial bridge after insert-macro
const povEp1Proj = createStoryboardProject("Pulpen Merah Profesor", {
  genre: "pov-series",
  visualStyle: VISUAL_STYLE_PRESETS.find((p) => p.id === "cutaway-diorama")!.prompt,
  aspectRatio: "9:16",
});
assert.equal(
  STORY_GENRES["pov-series"].recommendedBurnSubtitles,
  true,
  "POV: Series must enable burned-in subtitles by default so story narration is always legible",
);
assert.equal(
  povEp1Proj.storyboard!.burnSubtitles,
  true,
  "New POV: Series projects must inherit burnSubtitles: true",
);
povEp1Proj.storyboard!.assets = [kiranaAsset];
const ep1Clip3Macro: StorySegment = {
  ...segVisualOnlyWithInitials,
  flowShot: {
    startPose: "Close-up of the red fountain pen resting beside the handwritten notebook",
    actionPrompt: "Red ink seeps smoothly across the notebook page as Kirana's fingertips steady the pen.",
    endPose: "Notebook page soaked with glowing crimson ink beside the red pen on the wooden desk",
    sfx: "scratching nib, faint paper sizzle",
  },
};
const ep1Clip4Track: StorySegment = {
  id: "ep1-s4",
  index: 4,
  title: "Langkah Menuju Rak",
  locationHint: "INT. RUANG KERJA PROFESOR - MALAM",
  targetPanels: 1,
  scriptContent: 'Narator: "Kamu mendongak saat bayangan di belakang rak buku mulai bergerak."',
  visualOnly: false,
  shotType: "tracking-action",
  flowShot: {
    startPose: "Kirana standing beside the wooden desk holding the red pen, looking toward the shadowed bookshelf",
    actionPrompt: "Kirana turns cautiously from the wooden desk and steps toward the tall dark bookshelf in the study.",
    endPose: "Kirana pausing inches from the tall wooden bookshelf as a faint crack opens",
    sfx: "creaking floorboards, muffled wooden rumble",
  },
};
const macroPromptEp1 = buildFlowIngredientsPrompt({
  sb: povEp1Proj.storyboard!,
  segment: ep1Clip3Macro,
  totalSegments: 5,
  ingredients: [{ category: "character", name: "Kirana", desc: kiranaAsset.visualDesc }],
  durationSec: 4,
  deliveryMode: "relay-frame",
});
assert.equal(
  macroPromptEp1.includes("Character lock:"),
  false,
  "Pure insert-macro hands/prop shot should still omit full Character lock",
);
const postMacroTrackPrompt = buildFlowIngredientsPrompt({
  sb: povEp1Proj.storyboard!,
  segment: ep1Clip4Track,
  prevSegment: ep1Clip3Macro,
  totalSegments: 5,
  ingredients: [{ category: "character", name: "Kirana", desc: kiranaAsset.visualDesc }],
  durationSec: 4,
  deliveryMode: "ingredients",
});
assert.ok(
  postMacroTrackPrompt.includes("Character lock:") && /plaid flannel/i.test(postMacroTrackPrompt),
  `tracking-action after insert-macro MUST include full Character lock with outfit, got: ${postMacroTrackPrompt}`,
);
assert.ok(
  postMacroTrackPrompt.includes("Same-room continuous cut from previous shot") &&
    postMacroTrackPrompt.includes("ZERO teleporting"),
  `Post-insert-macro Ingredients pull-back MUST include same-room spatial bridge, got: ${postMacroTrackPrompt}`,
);

// 48d. Short 5-segment POV: Series script prompt enforces 1 logical world rule, concise silent cap & clear ending reveal before Smash-Cut
const ep1ScriptPrompt = buildGenerateScriptPrompt({
  projectName: "Pulpen Merah Profesor",
  idea: "Kamu menemukan pulpen merah profesor yang hilang di ruang kerjanya.",
  genre: "pov-series",
  visualStyle: povEp1Proj.storyboard!.visualStyle,
  aspectRatio: "9:16",
  targetSegments: 5,
  editStyle: "hybrid",
});
assert.ok(
  ep1ScriptPrompt.prompt.includes("1 ATURAN DUNIA / KONFLIK TUNGGAL"),
  "POV: Series script prompt must enforce 1 clear logical world-rule/conflict (anti-random-gadget mashup)",
);
assert.ok(
  ep1ScriptPrompt.prompt.includes("RITME RINGKAS (4–7 SEGMEN)"),
  "5-segment POV: Series script prompt must cap [VISUAL ONLY] to max 1 middle segment and mandate spoken S1 & finale",
);
assert.ok(
  ep1ScriptPrompt.prompt.includes("ENDING TWIST JELAS SEBELUM SMASH-CUT"),
  "POV: Series script prompt must mandate a clear final Narator twist reveal before Smash-Cut",
);

// 48e. AnimateStep Step 4 includes Zero-Silent-Movie Voice Guard (1-tap Gemini TTS + Veo-native switch)
assert.ok(
  animateStepSrc.includes("handleQuickGenerateAllTts") &&
    animateStepSrc.includes("Buat Suara TTS") &&
    animateStepSrc.includes("Pakai Suara Veo"),
  "AnimateStep must provide inline 1-tap TTS generation and Veo-native fallback when external TTS audio is missing",
);

console.log("nmcGen pipeline tests: all passed");
