import type * as THREE from "three";
import type { Story3DSpec } from "./story3dCompiler.ts";

export interface Story3DVoiceEnvelope {
  fps: number;
  frames: number;
  envelopes: Record<string, number[]>;
}

export interface Story3DStageController {
  setTime: (tRaw: number) => boolean;
  dispose: () => void;
}

export declare function createStory3DStage(
  threeMod: typeof THREE,
  params: {
    glCanvas: HTMLCanvasElement;
    hudCanvas: HTMLCanvasElement;
    spec: Story3DSpec;
    voiceEnv?: Story3DVoiceEnvelope | null;
  },
): Story3DStageController;

export interface CharacterPreviewController {
  rebuild: (nextCfg: Record<string, unknown>, nextProp?: string) => void;
  renderFrame: (
    t: number,
    opts?: { emotion?: string; prop?: string; talking?: boolean; yaw?: number },
  ) => void;
  capturePortraitDataUrl: () => string;
  dispose: () => void;
}

export declare function createCharacterPreviewStage(
  threeMod: typeof THREE,
  params: {
    canvas: HTMLCanvasElement;
    charCfg: Record<string, unknown>;
    emotion?: string;
    prop?: string;
    talking?: boolean;
  },
): CharacterPreviewController;

export declare function findShotAt<T extends { start: number }>(shots: T[], t: number): T | null;
export declare function blinkAt(t: number, offset?: number): number;
export declare function breathAt(t: number, panic?: number): { chestScale: number; shoulderLift: number };
export declare function emotionExpressionAt(
  t: number,
  emotion: string,
  isAntagonist: boolean,
  voiceAmp?: number,
  seedOffset?: number,
): {
  blink: number;
  eyeWide: number;
  gazeX: number;
  gazeY: number;
  browLift: number;
  browTilt: number;
  mouthOpen: number;
  mouthSmile: number;
  mouthWidth: number;
};
