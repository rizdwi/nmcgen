// Core nmcGen data types. Uses string unions (no TS enums) for native Node type-stripping tests.

export type NodeKind = "script" | "asset" | "segment" | "audio" | "assembly" | "export";
export type AspectRatio = "9:16" | "16:9";
export type ImageAspect = "16:9" | "9:16" | "3:4" | "1:1";
// Flow-only pipeline: Naskah -> VO -> Aset ACC -> Video Flow Ingredients.
// "storyboard" is kept ONLY so legacy saved projects still type-check; it is migrated to "animate" at runtime.
export type StoryboardStep = "script" | "vo" | "assets" | "storyboard" | "animate";
export type StoryGenre =
  | "umum"
  | "science"
  | "komedi"
  | "horror"
  | "history"
  | "pov-explainer"
  | "pov-series";
export type VoAudioMode = "veo-native" | "tts-external";
export type SubtitleStyle = "cinema-serif" | "explainer-bold";
export type EndCardStyle = "overlay" | "smash-cut";
export type TtsProviderKind = "gemini" | "openai";
export type StoryEmotion =
  | "neutral"
  | "curious"
  | "suspense"
  | "fear"
  | "shock"
  | "angry"
  | "sad"
  | "menace"
  | "happy";
export type AssetCategory = "character" | "location" | "prop";
export type ShotSize = "WS" | "MS" | "MCU" | "CU" | "ECU";
export type CameraAngle = "Front" | "Side 90" | "Rear 3/4" | "High" | "Low";
export type CameraMotion = "Static" | "Push-In" | "Pull-Out" | "Pan Right" | "Pan Left";
export type AudioRole = "vo" | "bgm" | "sfx" | "ambient";
export type PlatformPreset = "tiktok" | "reels" | "youtube" | "google-flow" | "custom";
export type OmniResolution = "360p" | "720p" | "1080p" | "4k";
export type OmniAnimationMode = "ingredients" | "segment" | "transition" | "panel";

export interface StoryAnimationClip {
  id: string;
  label: string;
  mode: OmniAnimationMode;
  segmentId?: string;
  frameIds: string[];
  durationSec: number;
  resolution: OmniResolution;
  prompt: string;
  status: "idle" | "queued" | "processing" | "ready" | "error";
  interactionId?: string;
  fileUri?: string;
  videoUrl?: string;
  error?: string;
  updatedAt: number;
}

export interface StoryAssetCandidate {
  id: string;
  dataUrl: string;
  model?: string;
  createdAt: number;
}

export type CharacterAnchorRole = "protagonist" | "antagonist" | "supporting" | "shadow";
export type CharacterAnchorGender = "male" | "female" | "entity";
export type CharacterAnchorAge = "young" | "adult" | "elder";
export type CharacterAnchorSkin = "warm" | "tan" | "pale" | "elder" | "shadow";
export type CharacterAnchorHairStyle = "swept" | "short" | "long" | "elder" | "shadow";
export type CharacterAnchorJacket = "denim" | "shirt" | "hoodie" | "cloak";
export type CharacterAnchorModelStyle = "stylized" | "lowpoly" | "voxel" | "toon" | "clay" | "noir";
export type CharacterAnchorBodyBuild = "standard" | "slim" | "athletic" | "chibi";
export type CharacterAnchorAccessory = "none" | "glasses" | "cap" | "beanie" | "mask" | "scarf";
export type CharacterAnchorProp =
  | "none"
  | "scissors"
  | "phone"
  | "flashlight"
  | "knife"
  | "book"
  | "cup"
  | "lantern"
  | "bag";

export interface CharacterAnchorProfile {
  role: CharacterAnchorRole;
  gender: CharacterAnchorGender;
  ageGroup: CharacterAnchorAge;
  skinTone: CharacterAnchorSkin;
  hairStyle: CharacterAnchorHairStyle;
  hairColor: string;
  shirtColor: string;
  pantsColor: string;
  jacketStyle: CharacterAnchorJacket;
  scale: number;
  voiceId: "id-ID-ArdiNeural" | "id-ID-GadisNeural";
  voicePitch: string;
  voiceRate: string;
  modelStyle?: CharacterAnchorModelStyle;
  bodyBuild?: CharacterAnchorBodyBuild;
  accessory?: CharacterAnchorAccessory;
  signatureProp?: CharacterAnchorProp;
  distinctiveNotes?: string;
  personality?: string;
  speechStyle?: string;
  signatureGestures?: string;
}

export interface StoryAsset {
  id: string;
  name: string;
  category: AssetCategory;
  roleInScript: string;
  visualDesc: string;
  approved: boolean;
  candidates: StoryAssetCandidate[];
  selectedCandidateId?: string;
  isAnchor?: boolean;
  anchorProfile?: CharacterAnchorProfile;
}

export type VoLineKind = "narration" | "dialogue";

export interface SegmentVoLine {
  id: string;
  kind: VoLineKind;
  speaker?: string; // character name for dialogue
  delivery?: string; // e.g. "berbisik panik", "tegas"
  text: string; // spoken Indonesian line
}

export interface VoiceCastEntry {
  name: string;
  voice: string; // e.g. "male, 25, slightly hoarse, nervous Jakarta accent"
}

export interface FlowShotSpec {
  storyGoal?: string; // 1-line Indonesian cause-and-effect narrative beat advancing the story thread
  startPose: string; // Exact visual pose/framing at 0s (matches previous clip's endPose)
  actionPrompt: string; // Concrete cinematic English single-take physical action + camera movement (55-85 words)
  endPose: string; // Held final visual frame at end of clip handing off to the next clip
  sfx?: string; // Concrete ambient & foley sound effects
}

export type ShotType =
  | "dialogue-ots"
  | "reaction-cu"
  | "insert-macro"
  | "establishing-aerial"
  | "tracking-action"
  | "two-shot"
  | "end-hook";

export type ShotTransition = "cut" | "dip-black" | "l-cut";

export type EditStyle = "classic" | "microdrama" | "hybrid";

export interface StorySegment {
  id: string;
  index: number;
  title: string;
  locationHint: string;
  scriptContent: string;
  targetPanels: number; // legacy storyboard field (kept for old projects)
  voLines?: SegmentVoLine[];
  flowShot?: FlowShotSpec;
  shotType?: ShotType; // microdrama editing: camera grammar of this shot
  flowClipSec?: 4 | 6 | 8; // per-segment Google Flow source clip duration (Hybrid Adaptive: 8s dialogue multi-shot, 4s insert/action)
  multiShotBeats?: boolean; // true = 8s clip contains 2-3 internal shot-reverse-shot cuts in ONE Veo pass
  durationSec?: number; // seconds of this shot kept in the final edit (1.3..8.0s; omit = classic full clip)
  trimStartSec?: number; // start offset in seconds when trimming generated Flow clip during merge
  subtitleOffsetSec?: number; // speech onset offset in seconds before burn-in subtitle appears (default ~0.12s)
  lCutTailSec?: number; // audio overhang in seconds carried onto the next shot's reaction face (L-cut)
  transitionOut?: ShotTransition; // how this shot hands off to the next one in the merge
  visualOnly?: boolean; // montage / insert / reaction shot with intentionally zero dialogue
  ttsDurationSec?: number; // measured exact duration of generated/uploaded TTS audio for audio-first sync
  suspenseHold?: boolean; // POV: Series intentional 8s long-hold suspense beat contrasting fast cuts
}

export interface StoryFrameCandidate {
  id: string;
  dataUrl: string;
  model?: string;
  promptUsed?: string;
  createdAt: number;
}

export interface StoryFrame {
  id: string;
  segmentId?: string;
  panelNumber?: number;
  index: number;
  title: string;
  scriptExcerpt: string;
  sceneSummary: string;
  narration?: string;
  dialogue: string;
  speakerAssetId?: string;
  emotion?: StoryEmotion;
  durationSec?: number;
  shotSize: ShotSize;
  cameraAngle: CameraAngle;
  assetIds: string[];
  sameLocationAsPrev: boolean;
  visualPrompt: string;
  approved: boolean;
  candidates: StoryFrameCandidate[];
  selectedCandidateId?: string;
}

export interface StoryboardData {
  step: StoryboardStep;
  genre?: StoryGenre;
  editStyle?: EditStyle; // hybrid = 8s dialogue multi-shot + 4s fast inserts; microdrama = 2-4.8s shots; classic = 8s scenes
  targetSegments?: number; // Flexible story length (4-24 segments)
  burnSubtitles?: boolean; // burn-in bottom-third subtitles on merged export
  subtitleStyle?: SubtitleStyle; // cinema-serif (italic Georgia) vs explainer-bold (snappy 2-4 word sans-serif)
  endCardStyle?: EndCardStyle; // overlay (soft CTA over last shot) vs smash-cut (3s black title card + bell hit)
  episodeBadge?: string; // optional subtle episode stamp (e.g. "EPISODE 1" or "EP 01")
  episodeNumber?: number; // POV: Series episode counter (1, 2, 3...)
  seriesWorldRule?: string; // POV: Series consistent 1-line World Rule governing the episode/season
  endCardText?: string; // optional end-card CTA/brand text overlaid on final hook or smash-cut card
  idea: string;
  storySpine?: string; // Benang merah 1 kesatuan cerita (Tokoh & Tujuan -> Konflik -> Titik Balik -> Resolusi)
  aspectRatio: AspectRatio;
  visualStyle: string;
  scriptText: string;
  segments?: StorySegment[];
  scriptApproved: boolean;
  assets: StoryAsset[];
  assetsApproved: boolean;
  frames: StoryFrame[];
  storyFinished?: boolean;
  animationClips?: StoryAnimationClip[];
  // Step 2 VO: locked voices & audio source mode (Veo Native Speech vs External TTS + Veo Foley Only)
  voAudioMode?: VoAudioMode;
  ttsProvider?: TtsProviderKind;
  ttsVoice?: string;
  narratorVoice?: string;
  voiceCast?: VoiceCastEntry[];
  voApproved?: boolean;
  // Extra user notes appended to the global Continuity Bible (palette, lighting, props, rules)
  continuityNotes?: string;
}

export interface ScriptBeat {
  id: string;
  code: string;
  stage?: string;
  durationSec: number;
  summary: string;
  dialogue: string;
  continuityLock?: string;
  shotSize?: ShotSize;
  cameraAngle?: CameraAngle;
  cameraMotion?: CameraMotion;
  visualPrompt?: string;
  visibleAssets?: string[];
}

export interface MediaCandidate {
  id: string;
  kind: "image" | "video";
  label: string;
  dataUrl: string;
  createdAt: number;
}

export interface ToonflowChapter {
  id: string;
  index: number;
  title: string;
  content: string;
  wordCount: number;
}

export interface ToonflowEventNode {
  id: string;
  code: string;
  stage: string;
  title: string;
  summary: string;
  cause: string;
  effect: string;
  conflict: string;
  emotion: string;
  location: string;
  characters: string[];
  durationSec: number;
}

export interface ToonflowSceneBlock {
  id: string;
  eventId: string;
  code: string;
  stage: string;
  heading: string;
  action: string;
  dialogue: string;
  innerThought?: string;
  directorNote?: string;
  emotion: string;
}

export interface ToonflowSupervisionIssue {
  segmentCode?: string;
  category: "alur" | "karakter" | "kontinuitas" | "visual" | "dialog";
  severity: "high" | "medium";
  problem: string;
  fix: string;
}

export interface ToonflowSupervisionReport {
  checkedAt: number;
  score: number;
  verdict: "siap" | "perlu-revisi";
  summary: string;
  strengths: string[];
  issues: ToonflowSupervisionIssue[];
}

export interface ScriptNodeData {
  kind: "script";
  premise: string;
  scriptText: string;
  aspectRatio: AspectRatio;
  maxSegmentSec: number;
  targetSegments?: number;
  visualStyle: string;
  beats: ScriptBeat[];
  sourceText?: string;
  chapters?: ToonflowChapter[];
  activeChapterId?: string;
  eventGraph?: ToonflowEventNode[];
  structuredScenes?: ToonflowSceneBlock[];
  supervision?: ToonflowSupervisionReport;
}

export interface AssetNodeData {
  kind: "asset";
  tag: string;
  category: AssetCategory;
  lockPrompt: string;
  imageDataUrl?: string;
  imageName?: string;
}

export interface SegmentNodeData {
  kind: "segment";
  code: string;
  storyStage?: string;
  durationSec: number;
  shotSize: ShotSize;
  cameraAngle: CameraAngle;
  cameraMotion: CameraMotion;
  timelineText: string;
  dialogue: string;
  continuityLock: string;
  visualPrompt?: string;
  candidates: MediaCandidate[];
  adoptedId?: string;
}

export interface AudioNodeData {
  kind: "audio";
  role: AudioRole;
  volume: number;
  startSec: number;
  sourceMode: "upload" | "ambient-rain";
  audioDataUrl?: string;
  fileName?: string;
}

export interface AssemblyNodeData {
  kind: "assembly";
  fps: 24 | 30;
  targetLufs: number;
  burnSubtitles: boolean;
  fadeOutSec: number;
}

export interface RenderReceipt {
  engine: "ffmpeg-local" | "capcut-local" | "browser-webm" | "bundle-zip";
  fileUrl?: string;
  fileName?: string;
  draftPath?: string;
  durationSec?: number;
  sizeBytes?: number;
  resolution?: string;
  verifiedAt: number;
  note?: string;
}

export interface ExportNodeData {
  kind: "export";
  platform: PlatformPreset;
  capcutDraftsDir: string;
  lastRender?: RenderReceipt;
}

export type NodeData =
  | ScriptNodeData
  | AssetNodeData
  | SegmentNodeData
  | AudioNodeData
  | AssemblyNodeData
  | ExportNodeData;

export interface CanvasNode {
  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  data: NodeData;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
}

export interface NmcProject {
  schemaVersion: number;
  id: string;
  name: string;
  updatedAt: number;
  viewport: { x: number; y: number; zoom: number };
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  storyboard?: StoryboardData;
}

export type ProviderKind =
  | "GeminiWebExtension"
  | "FlowWebExtension"
  | "CloudflareAI"
  | "Gemini"
  | "OpenAI"
  | "Anthropic"
  | "OpenAICompatible";

export interface ProviderProfile {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  textModel: string;
  imageModel: string;
  timeoutSecs: number;
  autoModel?: boolean;
  discoveredTextModels?: string[];
  discoveredImageModels?: string[];
  modelsSyncedAt?: number;
}

export interface NmcSettings {
  profiles: ProviderProfile[];
  textProfileId: string;
  imageProfileId: string;
  lastProjectId: string;
  flowDefaultMigrated?: boolean;
  geminiTextDefaultMigrated?: boolean;
}

export interface RuntimeStatus {
  mode: "local-hybrid" | "web-serverless";
  isServerless: boolean;
  supabaseConnected?: boolean;
  workersAiBinding?: boolean;
  serverKeys: {
    cloudflareAi?: boolean;
    gemini: boolean;
    geminiImage: boolean;
    openai: boolean;
  };
}

export interface ValidationIssue {
  id: string;
  severity: "error" | "warn";
  nodeId?: string;
  nodeTitle?: string;
  code: string;
  message: string;
  action: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  orderedSegmentIds: string[];
  totalDurationSec: number;
  missingAssetImages: number;
  missingSegmentMedia: number;
}
