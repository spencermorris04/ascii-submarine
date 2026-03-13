/**
 * sonar-camera.ts — Pure rendering functions for the X-Ray Sonar Camera.
 *
 * All functions are deterministic and side-effect free, operating on
 * Float32Array brightness buffers. This allows direct unit testing of
 * the visual output without any Canvas/React dependency.
 */

import type { Contact, DepthBand, GameState, HudSnapshot } from "./types";
import { getContactSnapshot, PING_RANGE } from "./engine";
import { terrainSDF3D } from "./terrain";

// ─── Internal render resolution ─────────────────────────────────────────────

export const INT_W = 160;
export const INT_H = 120;
const FOV_DEG = 90;
const FOV_RAD = (FOV_DEG * Math.PI) / 180;
const VIEW_DIST = PING_RANGE; // 88 units
const SCAN_NEAR = 4;
const LATERAL_SAMPLES = 72;

// ─── Style types ────────────────────────────────────────────────────────────

export type XRayDepthStyle = {
  hasCeiling: boolean;
  hasFloor: boolean;
  horizonFrac: number;
  tightness: number;
  projK: number;
  vertScale: number;
  ambient: number;
  floorGain: number;
  sliceCount: number;
  sampleSpanScale: number;
  brightMul: number;
  noiseAdd: number;
  dropoutAdd: number;
  bandsAdd: number;
  vignetteAdd: number;
  tintShift: [number, number, number];
};

export type XRayTerrainStyle = {
  marchSteps: number;
  marchMin: number;
  floorCeilSteps: number;
  openingScale: number;
  cavernCutoff: number;
  ringSegments: number;
  shellArch: number;
  shellFill: number;
  shellRib: number;
  shellHaze: number;
  wallBrightness: number;
  wallContrast: number;
  dither: number;
};

export type XRayContactStyle = {
  scaleMul: number;
  minScale: number;
  maxScale: number;
  brightnessFloor: number;
  brightnessFalloff: number;
  stemBrightness: number;
};

export type XRayImageStyle = {
  bright: number;
  noise: number;
  dropout: number;
  bands: number;
  vignette: number;
  tint: [number, number, number];
  posterizeSteps: number;
  scanShifts: number;
  bandHeight: number;
  interFrameBrightNoise: number;
  interFrameDarkNoise: number;
  exposureMs: number;
  exposureColor: string;
  background: string;
  crosshairColor: string;
  hudColor: string;
  labelColor: string;
  scanlineAlpha: number;
};

export type XRayStyleConfig = {
  label: string;
  shortLabel: string;
  tagline: string;
  snapshotMs: number;
  terrain: XRayTerrainStyle;
  contacts: XRayContactStyle;
  image: XRayImageStyle;
  depth: Record<DepthBand, XRayDepthStyle>;
};

export type ResolvedXRayImageStyle = XRayImageStyle & {
  tint: [number, number, number];
};

export type XRayStylePreset = "survey" | "combat" | "spectral" | "pressure";

// ─── Style presets ──────────────────────────────────────────────────────────

export const XRAY_STYLE_OPTIONS: Array<{
  id: XRayStylePreset;
  label: string;
  shortLabel: string;
  tagline: string;
}> = [
  { id: "survey", label: "Survey Grid", shortLabel: "SRV", tagline: "Wideband terrain scan" },
  { id: "combat", label: "Threat Imager", shortLabel: "LCK", tagline: "Aggressive contact framing" },
  { id: "spectral", label: "Spectral Lattice", shortLabel: "GHO", tagline: "Ghosted tunnel contours" },
  { id: "pressure", label: "Pressure Cathode", shortLabel: "PRS", tagline: "High-noise abyss filter" },
];

const BASE_DEPTH_STYLE: Record<DepthBand, XRayDepthStyle> = {
  surface: {
    hasCeiling: false,
    hasFloor: false,
    horizonFrac: 0.45,
    tightness: 0,
    projK: 76,
    vertScale: 0.34,
    ambient: 0.015,
    floorGain: 0,
    sliceCount: 26,
    sampleSpanScale: 1.3,
    brightMul: 1.18,
    noiseAdd: 0,
    dropoutAdd: 0,
    bandsAdd: 0,
    vignetteAdd: 0.02,
    tintShift: [8, 0, 20],
  },
  periscope: {
    hasCeiling: false,
    hasFloor: true,
    horizonFrac: 0.42,
    tightness: 0.18,
    projK: 84,
    vertScale: 0.46,
    ambient: 0.01,
    floorGain: 0.55,
    sliceCount: 26,
    sampleSpanScale: 1.32,
    brightMul: 1.08,
    noiseAdd: 0.01,
    dropoutAdd: 2,
    bandsAdd: 0,
    vignetteAdd: 0.03,
    tintShift: [0, 8, -10],
  },
  deep: {
    hasCeiling: true,
    hasFloor: true,
    horizonFrac: 0.5,
    tightness: 0.5,
    projK: 94,
    vertScale: 0.52,
    ambient: 0.005,
    floorGain: 1,
    sliceCount: 28,
    sampleSpanScale: 1.36,
    brightMul: 1,
    noiseAdd: 0.02,
    dropoutAdd: 5,
    bandsAdd: 1,
    vignetteAdd: 0.06,
    tintShift: [0, 12, -16],
  },
  abyss: {
    hasCeiling: true,
    hasFloor: true,
    horizonFrac: 0.5,
    tightness: 0.75,
    projK: 104,
    vertScale: 0.58,
    ambient: 0.003,
    floorGain: 1,
    sliceCount: 24,
    sampleSpanScale: 1.18,
    brightMul: 0.86,
    noiseAdd: 0.04,
    dropoutAdd: 10,
    bandsAdd: 2,
    vignetteAdd: 0.12,
    tintShift: [-14, -12, -18],
  },
};

const BASE_TERRAIN_STYLE: XRayTerrainStyle = {
  marchSteps: 64,
  marchMin: 0.4,
  floorCeilSteps: 12,
  openingScale: 1,
  cavernCutoff: 38,
  ringSegments: 13,
  shellArch: 0.14,
  shellFill: 0.03,
  shellRib: 0.05,
  shellHaze: 0.018,
  wallBrightness: 1,
  wallContrast: 1,
  dither: 0.05,
};

const BASE_CONTACT_STYLE: XRayContactStyle = {
  scaleMul: 1,
  minScale: 0.28,
  maxScale: 3.1,
  brightnessFloor: 0.24,
  brightnessFalloff: 0.42,
  stemBrightness: 0.22,
};

const BASE_IMAGE_STYLE: XRayImageStyle = {
  bright: 1.05,
  noise: 0.02,
  dropout: 2,
  bands: 0,
  vignette: 0.16,
  tint: [35, 220, 90],
  posterizeSteps: 8,
  scanShifts: 1,
  bandHeight: 1,
  interFrameBrightNoise: 25,
  interFrameDarkNoise: 12,
  exposureMs: 700,
  exposureColor: "220, 255, 240",
  background: "#020806",
  crosshairColor: "rgba(0, 255, 60, 0.3)",
  hudColor: "rgba(0, 255, 60, 0.25)",
  labelColor: "rgba(140, 255, 183, 0.45)",
  scanlineAlpha: 0.09,
};

function mergeDepthStyle(overrides: Partial<Record<DepthBand, Partial<XRayDepthStyle>>>): Record<DepthBand, XRayDepthStyle> {
  return {
    surface: { ...BASE_DEPTH_STYLE.surface, ...overrides.surface },
    periscope: { ...BASE_DEPTH_STYLE.periscope, ...overrides.periscope },
    deep: { ...BASE_DEPTH_STYLE.deep, ...overrides.deep },
    abyss: { ...BASE_DEPTH_STYLE.abyss, ...overrides.abyss },
  };
}

export const XRAY_STYLE_CONFIG: Record<XRayStylePreset, XRayStyleConfig> = {
  survey: {
    label: "Survey Grid",
    shortLabel: "SRV",
    tagline: "Wideband terrain scan",
    snapshotMs: 1400,
    terrain: {
      ...BASE_TERRAIN_STYLE,
      shellArch: 0.12,
      shellFill: 0.024,
      shellRib: 0.04,
      shellHaze: 0.014,
      wallContrast: 0.94,
      dither: 0.04,
    },
    contacts: {
      ...BASE_CONTACT_STYLE,
      brightnessFalloff: 0.38,
      stemBrightness: 0.18,
    },
    image: {
      ...BASE_IMAGE_STYLE,
      bright: 1.16,
      noise: 0.018,
      tint: [70, 235, 190],
      posterizeSteps: 9,
      interFrameBrightNoise: 20,
      interFrameDarkNoise: 8,
      crosshairColor: "rgba(132, 255, 214, 0.38)",
      hudColor: "rgba(132, 255, 214, 0.35)",
      labelColor: "rgba(156, 255, 221, 0.58)",
      scanlineAlpha: 0.06,
    },
    depth: mergeDepthStyle({
      surface: { brightMul: 1.24, tintShift: [16, 6, 26] },
      periscope: { brightMul: 1.14, noiseAdd: 0.006, tintShift: [8, 12, -4] },
      deep: { brightMul: 1.02, noiseAdd: 0.012, bandsAdd: 0, tintShift: [0, 18, -6] },
      abyss: { brightMul: 0.92, noiseAdd: 0.02, vignetteAdd: 0.08, tintShift: [-6, 0, -2] },
    }),
  },
  combat: {
    label: "Threat Imager",
    shortLabel: "LCK",
    tagline: "Aggressive contact framing",
    snapshotMs: 950,
    terrain: {
      ...BASE_TERRAIN_STYLE,
      shellArch: 0.18,
      shellFill: 0.05,
      shellRib: 0.08,
      shellHaze: 0.022,
      wallBrightness: 1.08,
      wallContrast: 1.16,
      dither: 0.035,
    },
    contacts: {
      ...BASE_CONTACT_STYLE,
      scaleMul: 1.08,
      maxScale: 3.4,
      brightnessFloor: 0.3,
      brightnessFalloff: 0.35,
      stemBrightness: 0.3,
    },
    image: {
      ...BASE_IMAGE_STYLE,
      bright: 1.12,
      noise: 0.03,
      dropout: 4,
      bands: 1,
      vignette: 0.22,
      tint: [255, 135, 48],
      posterizeSteps: 7,
      scanShifts: 2,
      interFrameBrightNoise: 28,
      interFrameDarkNoise: 14,
      exposureColor: "255, 236, 215",
      background: "#090403",
      crosshairColor: "rgba(255, 164, 104, 0.4)",
      hudColor: "rgba(255, 180, 112, 0.3)",
      labelColor: "rgba(255, 190, 128, 0.62)",
      scanlineAlpha: 0.08,
    },
    depth: mergeDepthStyle({
      surface: { brightMul: 1.18, tintShift: [0, -12, -16] },
      periscope: { tightness: 0.2, brightMul: 1.1, tintShift: [-18, -8, -16] },
      deep: { brightMul: 1.04, noiseAdd: 0.014, dropoutAdd: 3, tintShift: [-30, -20, -16] },
      abyss: { brightMul: 0.9, noiseAdd: 0.03, dropoutAdd: 6, bandsAdd: 1, tintShift: [-40, -18, -16] },
    }),
  },
  spectral: {
    label: "Spectral Lattice",
    shortLabel: "GHO",
    tagline: "Ghosted tunnel contours",
    snapshotMs: 2200,
    terrain: {
      ...BASE_TERRAIN_STYLE,
      cavernCutoff: 42,
      shellArch: 0.22,
      shellFill: 0.06,
      shellRib: 0.07,
      shellHaze: 0.03,
      wallBrightness: 0.92,
      wallContrast: 0.84,
      dither: 0.06,
    },
    contacts: {
      ...BASE_CONTACT_STYLE,
      scaleMul: 1.12,
      minScale: 0.32,
      brightnessFloor: 0.2,
      brightnessFalloff: 0.45,
      stemBrightness: 0.16,
    },
    image: {
      ...BASE_IMAGE_STYLE,
      bright: 0.98,
      noise: 0.05,
      dropout: 6,
      bands: 2,
      vignette: 0.28,
      tint: [162, 255, 242],
      posterizeSteps: 10,
      scanShifts: 3,
      bandHeight: 2,
      interFrameBrightNoise: 34,
      interFrameDarkNoise: 18,
      exposureColor: "232, 255, 252",
      background: "#031013",
      crosshairColor: "rgba(150, 255, 240, 0.34)",
      hudColor: "rgba(150, 255, 240, 0.24)",
      labelColor: "rgba(184, 255, 250, 0.64)",
      scanlineAlpha: 0.07,
    },
    depth: mergeDepthStyle({
      surface: { brightMul: 1.08, noiseAdd: 0.01, vignetteAdd: 0.04, tintShift: [32, 0, 16] },
      periscope: { brightMul: 1.02, noiseAdd: 0.016, tintShift: [28, 10, 8] },
      deep: { brightMul: 0.94, noiseAdd: 0.024, bandsAdd: 1, tintShift: [10, 12, 20] },
      abyss: { brightMul: 0.84, noiseAdd: 0.038, dropoutAdd: 8, bandsAdd: 2, vignetteAdd: 0.16, tintShift: [0, 0, 24] },
    }),
  },
  pressure: {
    label: "Pressure Cathode",
    shortLabel: "PRS",
    tagline: "High-noise abyss filter",
    snapshotMs: 2600,
    terrain: {
      ...BASE_TERRAIN_STYLE,
      cavernCutoff: 34,
      openingScale: 0.94,
      shellArch: 0.16,
      shellFill: 0.04,
      shellRib: 0.06,
      shellHaze: 0.016,
      wallBrightness: 1.04,
      wallContrast: 1.1,
    },
    contacts: {
      ...BASE_CONTACT_STYLE,
      scaleMul: 0.96,
      brightnessFloor: 0.18,
      brightnessFalloff: 0.5,
      stemBrightness: 0.14,
    },
    image: {
      ...BASE_IMAGE_STYLE,
      bright: 0.84,
      noise: 0.068,
      dropout: 10,
      bands: 2,
      vignette: 0.34,
      tint: [22, 190, 112],
      posterizeSteps: 6,
      scanShifts: 3,
      bandHeight: 2,
      interFrameBrightNoise: 24,
      interFrameDarkNoise: 18,
      exposureColor: "205, 255, 222",
      background: "#010504",
      crosshairColor: "rgba(96, 255, 160, 0.24)",
      hudColor: "rgba(96, 255, 160, 0.2)",
      labelColor: "rgba(120, 255, 172, 0.44)",
      scanlineAlpha: 0.11,
    },
    depth: mergeDepthStyle({
      surface: { brightMul: 1, noiseAdd: 0.012, dropoutAdd: 2, tintShift: [-8, -6, -10] },
      periscope: { brightMul: 0.94, tightness: 0.24, noiseAdd: 0.02, dropoutAdd: 3, tintShift: [-6, -10, -8] },
      deep: { brightMul: 0.88, noiseAdd: 0.03, dropoutAdd: 5, bandsAdd: 1, tintShift: [-12, -14, -10] },
      abyss: { brightMul: 0.76, noiseAdd: 0.05, dropoutAdd: 9, bandsAdd: 2, vignetteAdd: 0.18, tintShift: [-16, -20, -14] },
    }),
  },
};

// ─── Utility functions ──────────────────────────────────────────────────────

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function resolveImageStyle(
  style: XRayStyleConfig,
  depthStyle: XRayDepthStyle,
  corruption: number,
): ResolvedXRayImageStyle {
  const corruptionFactor = corruption / 100;
  return {
    ...style.image,
    bright: style.image.bright * depthStyle.brightMul,
    noise: style.image.noise + depthStyle.noiseAdd + corruptionFactor * 0.018,
    dropout: Math.round(style.image.dropout + depthStyle.dropoutAdd + corruptionFactor * 6),
    bands: Math.round(style.image.bands + depthStyle.bandsAdd + corruptionFactor * 2),
    vignette: style.image.vignette + depthStyle.vignetteAdd + corruptionFactor * 0.08,
    scanShifts: style.image.scanShifts + Math.round(corruptionFactor * 2),
    tint: [
      clamp(style.image.tint[0] + depthStyle.tintShift[0], 0, 255),
      clamp(style.image.tint[1] + depthStyle.tintShift[1], 0, 255),
      clamp(style.image.tint[2] + depthStyle.tintShift[2], 0, 255),
    ],
  };
}

// ─── Bayer 4×4 ordered dithering (normalized -0.5 … +0.5) ──────────────────

const BAYER: number[][] = [
  [-0.500,  0.000, -0.375,  0.125],
  [ 0.250, -0.250,  0.375, -0.125],
  [-0.313,  0.188, -0.438,  0.063],
  [ 0.438, -0.063,  0.313, -0.188],
];

// ─── Fast integer hash for noise ────────────────────────────────────────────

export function hash(n: number): number {
  let x = ((n + 1) * 2654435761) >>> 0;
  x ^= x >> 16;
  x = (x * 0x45d9f3b) >>> 0;
  x ^= x >> 16;
  return (x >>> 0) / 4294967296;
}

// ─── Front-facing silhouette polygon paths ──────────────────────────────────

type Poly = number[][];

const F_SUB: Poly = [
  [-12, 8], [-14, 4], [-14, -2], [-12, -6], [-8, -8],
  [-4, -10], [-3, -14], [-2, -18], [2, -18], [3, -14], [4, -10],
  [8, -8], [12, -6], [14, -2], [14, 4], [12, 8],
];
const F_SUB_TOWER: Poly = [[-3, -10], [-2, -16], [2, -16], [3, -10]];

const F_DEST: Poly = [
  [-22, 10], [-24, 4], [-22, -2], [-18, -6], [-14, -8],
  [-10, -10], [-6, -12], [-3, -14], [3, -14], [6, -12],
  [10, -10], [14, -8], [18, -6], [22, -2], [24, 4], [22, 10],
];
const F_DEST_BRIDGE: Poly = [[-8, -8], [-6, -14], [-3, -20], [3, -20], [6, -14], [8, -8]];

const F_BOAT: Poly = [
  [-10, 6], [-12, 2], [-10, -4], [-6, -6],
  [-2, -8], [2, -8], [6, -6], [10, -4], [12, 2], [10, 6],
];
const F_BOAT_CABIN: Poly = [[-4, -6], [-3, -12], [3, -12], [4, -6]];

const F_OBSTACLE: Poly = [
  [-14, 8], [-16, 2], [-12, -4], [-8, -10], [-4, -6],
  [0, -12], [4, -8], [10, -10], [14, -4], [16, 2], [12, 8], [4, 10], [-6, 10],
];

const F_DECOY: Poly = [
  [-4, 4], [-5, 0], [-4, -4], [0, -6], [4, -4], [5, 0], [4, 4], [0, 6],
];

const F_ECHO: Poly = [
  [-16, 10], [-20, 4], [-18, -4], [-12, -10], [-8, -6],
  [-6, -14], [-4, -8], [0, -18], [4, -8], [6, -14],
  [8, -6], [12, -10], [18, -4], [20, 4], [16, 10],
];

const F_WORM: Poly = [
  [0, -20], [8, -18], [14, -14], [18, -8], [20, 0],
  [18, 8], [14, 14], [8, 18], [0, 20],
  [-8, 18], [-14, 14], [-18, 8], [-20, 0],
  [-18, -8], [-14, -14], [-8, -18],
];
const F_WORM_TEETH: Poly = [
  [0, -12], [5, -10], [8, -12], [10, -6], [12, -3],
  [10, 0], [12, 4], [8, 8], [5, 12],
  [0, 8], [-5, 12], [-8, 8], [-12, 4],
  [-10, 0], [-12, -3], [-10, -6], [-8, -12], [-5, -10],
];

const F_CHOIR: Poly = [
  [-18, 14], [-20, 6], [-16, -2], [-18, -8], [-14, -14],
  [-10, -10], [-8, -18], [-4, -12], [0, -22],
  [4, -12], [8, -18], [10, -10], [14, -14],
  [18, -8], [16, -2], [20, 6], [18, 14],
  [10, 12], [0, 16], [-10, 12],
];

const F_MIMIC: Poly = [
  [-16, 10], [-18, 4], [-14, -2], [-12, -8],
  [-10, -4], [-8, -14], [-4, -8], [0, -18],
  [6, -12], [8, -4], [12, -10], [16, -4],
  [18, 2], [14, 8], [10, 12], [4, 14], [-6, 12],
];

const F_MON_APP: Poly = [
  [-18, 14], [-22, 6], [-20, -4], [-16, -12], [-12, -6],
  [-10, -16], [-6, -8], [0, -20], [6, -8], [10, -16],
  [12, -6], [16, -12], [20, -4], [22, 6], [18, 14],
  [10, 12], [0, 16], [-10, 12],
];

const F_MON_STRIKE: Poly = [
  [-28, 18], [-32, 8], [-30, -6], [-24, -16], [-18, -10],
  [-14, -22], [-8, -14], [0, -28], [8, -14], [14, -22],
  [18, -10], [24, -16], [30, -6], [32, 8], [28, 18],
  [16, 16], [8, 22], [0, 24], [-8, 22], [-16, 16],
];

const F_FRIGATE: Poly = [
  [-18, 10], [-20, 4], [-18, -2], [-14, -6], [-10, -8],
  [-6, -10], [-3, -12], [3, -12], [6, -10], [10, -8],
  [14, -6], [18, -2], [20, 4], [18, 10],
];

const F_HK: Poly = [
  [-22, 10], [-24, 4], [-22, -2], [-18, -6], [-14, -8],
  [-10, -10], [-6, -14], [-2, -16], [2, -16], [6, -14],
  [10, -10], [14, -8], [18, -6], [22, -2], [24, 4], [22, 10],
];
const F_HK_HELO: Poly = [[-6, -16], [-4, -22], [4, -22], [6, -16]];

const F_AMBUSH: Poly = [
  [-10, 6], [-12, 2], [-12, -4], [-8, -8],
  [-4, -12], [0, -16], [4, -12], [8, -8],
  [12, -4], [12, 2], [10, 6],
];

const F_NMSUB: Poly = [
  [-12, 8], [-14, 4], [-14, -2], [-12, -6], [-8, -8],
  [-4, -10], [0, -14], [4, -10], [8, -8],
  [12, -6], [14, -2], [14, 4], [12, 8],
];

const F_BARNACLE: Poly = [
  [-16, 8], [-18, 2], [-14, -6], [-10, -10], [-6, -8],
  [-2, -12], [2, -12], [6, -8], [10, -10], [14, -6],
  [18, 2], [16, 8], [10, 10], [4, 12], [-4, 12], [-10, 10],
];

const F_LEVIATHAN: Poly = [
  [-40, 24], [-48, 16], [-52, 4], [-50, -8], [-44, -18],
  [-36, -26], [-24, -32], [-12, -36], [0, -38],
  [12, -36], [24, -32], [36, -26], [44, -18],
  [50, -8], [52, 4], [48, 16], [40, 24],
  [28, 22], [16, 26], [0, 28], [-16, 26], [-28, 22],
];
const F_LEVIATHAN_EYE_L: Poly = [[-18, -14], [-14, -18], [-10, -14], [-14, -10]];
const F_LEVIATHAN_EYE_R: Poly = [[10, -14], [14, -18], [18, -14], [14, -10]];

const F_SONOBUOY: Poly = [
  [-3, 3], [-4, 0], [-3, -3], [0, -4], [3, -3], [4, 0], [3, 3], [0, 4],
];

// ─── Buffer rendering helpers ───────────────────────────────────────────────

/** Bresenham line into brightness buffer */
export function bufLine(
  buf: Float32Array, w: number, h: number,
  x0: number, y0: number, x1: number, y1: number,
  val: number,
): void {
  x0 = Math.round(x0); y0 = Math.round(y0);
  x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    if (x0 >= 0 && x0 < w && y0 >= 0 && y0 < h) {
      const i = y0 * w + x0;
      buf[i] = Math.max(buf[i], val);
    }
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}

export function bufDepthPoint(
  buf: Float32Array, zbuf: Float32Array,
  w: number, h: number,
  x: number, y: number, z: number, val: number,
): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || xi >= w || yi < 0 || yi >= h) return;
  const idx = yi * w + xi;
  if (z <= zbuf[idx] + 0.35) {
    if (z < zbuf[idx]) zbuf[idx] = z;
    buf[idx] = Math.max(buf[idx], val);
  }
}

export function bufDepthLine(
  buf: Float32Array, zbuf: Float32Array,
  w: number, h: number,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  val: number,
): void {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    bufDepthPoint(buf, zbuf, w, h,
      x0 + (x1 - x0) * t,
      y0 + (y1 - y0) * t,
      z0 + (z1 - z0) * t,
      val,
    );
  }
}

/** Scanline-fill a polygon into brightness buffer */
export function bufFillPoly(
  buf: Float32Array, w: number, h: number,
  poly: Poly, val: number,
): void {
  if (poly.length < 3) return;
  let minY = h, maxY = 0;
  for (const [, y] of poly) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  minY = Math.max(0, Math.floor(minY));
  maxY = Math.min(h - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[j];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k < xs.length - 1; k += 2) {
      const xS = Math.max(0, Math.ceil(xs[k]));
      const xE = Math.min(w - 1, Math.floor(xs[k + 1]));
      for (let x = xS; x <= xE; x++) {
        const i = y * w + x;
        buf[i] = Math.max(buf[i], val);
      }
    }
  }
}

/** Draw a silhouette (filled polygon + outline) into buffer */
export function bufSil(
  buf: Float32Array, w: number, h: number,
  path: Poly, cx: number, cy: number,
  scale: number, fill: number, outline: number,
): void {
  const t = path.map(([x, y]) => [cx + x * scale, cy + y * scale]);
  bufFillPoly(buf, w, h, t, fill);
  for (let i = 0; i < t.length; i++) {
    const j = (i + 1) % t.length;
    bufLine(buf, w, h, t[i][0], t[i][1], t[j][0], t[j][1], outline);
  }
}

// ─── Contact rendering into buffer ─────────────────────────────────────────

export function drawContact(
  buf: Float32Array, c: Contact, st: GameState,
  cx: number, cy: number, scale: number, bright: number, tick: number,
): void {
  switch (c.type) {
    case "submarine":
      bufSil(buf, INT_W, INT_H, F_SUB, cx, cy, scale, bright * 0.75, bright);
      bufSil(buf, INT_W, INT_H, F_SUB_TOWER, cx, cy, scale, bright * 0.9, bright);
      break;
    case "destroyer":
      bufSil(buf, INT_W, INT_H, F_DEST, cx, cy, scale, bright * 0.75, bright);
      bufSil(buf, INT_W, INT_H, F_DEST_BRIDGE, cx, cy, scale, bright * 0.9, bright);
      break;
    case "boat":
      bufSil(buf, INT_W, INT_H, F_BOAT, cx, cy, scale, bright * 0.7, bright);
      bufSil(buf, INT_W, INT_H, F_BOAT_CABIN, cx, cy, scale, bright * 0.85, bright);
      break;
    case "obstacle":
      bufSil(buf, INT_W, INT_H, F_OBSTACLE, cx, cy, scale, bright * 0.4, bright * 0.6);
      break;
    case "decoy":
      if (c.revealedTicks > 0) {
        bufSil(buf, INT_W, INT_H, F_DECOY, cx, cy, scale, bright * 0.5, bright * 0.7);
      }
      break;
    case "echo-hunter":
      if (c.revealedTicks > 0) {
        bufSil(buf, INT_W, INT_H, F_ECHO, cx, cy, scale, bright * 0.8, bright);
      }
      break;
    case "depth-worm": {
      bufSil(buf, INT_W, INT_H, F_WORM, cx, cy, scale, bright * 0.65, bright);
      bufSil(buf, INT_W, INT_H, F_WORM_TEETH, cx, cy, scale * 0.55, bright * 0.85, bright);
      for (let r = 0.3; r <= 0.5; r += 0.1) {
        const ring: Poly = [];
        for (let a = 0; a < 10; a++) {
          const ang = (a / 10) * Math.PI * 2;
          ring.push([Math.cos(ang) * 20 * r, Math.sin(ang) * 20 * r]);
        }
        const t = ring.map(([x, y]) => [cx + x * scale, cy + y * scale]);
        for (let i = 0; i < t.length; i++) {
          const j = (i + 1) % t.length;
          bufLine(buf, INT_W, INT_H, t[i][0], t[i][1], t[j][0], t[j][1], bright * 0.7);
        }
      }
      break;
    }
    case "the-choir": {
      bufSil(buf, INT_W, INT_H, F_CHOIR, cx, cy, scale, bright * 0.7, bright);
      for (let i = -3; i <= 3; i += 2) {
        const lx = cx + i * 3 * scale;
        bufLine(buf, INT_W, INT_H, lx, cy - 16 * scale, lx, cy + 10 * scale, bright * 0.5);
      }
      break;
    }
    case "mimic": {
      const revealed = st.sessionFlags[`mimic-revealed-${c.id}`];
      if (revealed) {
        bufSil(buf, INT_W, INT_H, F_MIMIC, cx, cy, scale, bright * 0.7, bright);
      } else {
        bufSil(buf, INT_W, INT_H, F_SUB, cx, cy, scale, bright * 0.75, bright);
        bufSil(buf, INT_W, INT_H, F_SUB_TOWER, cx, cy, scale, bright * 0.9, bright);
      }
      break;
    }
    case "monster": {
      if (c.monsterStage === "dormant" || c.monsterStage === "stalking") {
        const idSeed = c.id.charCodeAt(0) * 31 + c.id.charCodeAt(Math.min(1, c.id.length - 1));
        for (let i = 0; i < 25; i++) {
          const a = hash(idSeed + i * 13 + tick * 0.2) * Math.PI * 2;
          const r = hash(idSeed + i * 13 + 200) * 14 * scale;
          const px = Math.round(cx + Math.cos(a) * r);
          const py = Math.round(cy + Math.sin(a) * r);
          if (px >= 0 && px < INT_W && py >= 0 && py < INT_H) {
            buf[py * INT_W + px] = Math.max(buf[py * INT_W + px], bright * 0.25);
          }
        }
      } else if (c.monsterStage === "approaching") {
        bufSil(buf, INT_W, INT_H, F_MON_APP, cx, cy, scale, bright * 0.8, bright);
      } else {
        bufSil(buf, INT_W, INT_H, F_MON_STRIKE, cx, cy, scale, bright * 0.9, bright);
        for (let y = Math.max(0, Math.floor(cy - 30 * scale)); y < Math.min(INT_H, Math.ceil(cy + 26 * scale)); y++) {
          for (let x = Math.max(0, Math.floor(cx - 34 * scale)); x < Math.min(INT_W, Math.ceil(cx + 34 * scale)); x++) {
            const dx = (x - cx) / (34 * scale);
            const dy = (y - cy) / (30 * scale);
            const d2 = dx * dx + dy * dy;
            if (d2 < 1) {
              const glow = (1 - d2) * bright * 0.25;
              const i = y * INT_W + x;
              buf[i] = Math.min(1, buf[i] + glow);
            }
          }
        }
      }
      break;
    }
    case "frigate":
      bufSil(buf, INT_W, INT_H, F_FRIGATE, cx, cy, scale, bright * 0.75, bright);
      bufLine(buf, INT_W, INT_H, cx, cy + 10 * scale, cx, cy + 24 * scale, bright * 0.4);
      break;
    case "hunter-killer":
      bufSil(buf, INT_W, INT_H, F_HK, cx, cy, scale, bright * 0.75, bright);
      bufSil(buf, INT_W, INT_H, F_HK_HELO, cx, cy, scale, bright * 0.9, bright);
      break;
    case "ambush-sub":
      if (c.ambushRevealed || c.revealedTicks > 0) {
        bufSil(buf, INT_W, INT_H, F_AMBUSH, cx, cy, scale, bright * 0.8, bright);
      }
      break;
    case "noisemaker-sub":
      bufSil(buf, INT_W, INT_H, F_NMSUB, cx, cy, scale, bright * 0.75, bright);
      for (let i = 0; i < c.noiseDecoyCount; i++) {
        const px = cx + (i - 1) * 5 * scale;
        const py = cy + 12 * scale;
        if (px >= 0 && px < INT_W && py >= 0 && py < INT_H) {
          buf[Math.round(py) * INT_W + Math.round(px)] = Math.min(1, bright * 0.5);
        }
      }
      break;
    case "barnacle-swarm": {
      bufSil(buf, INT_W, INT_H, F_BARNACLE, cx, cy, scale * 0.8, bright * 0.6, bright);
      const bSeed = c.id.charCodeAt(0) * 17 + tick;
      for (let i = 0; i < 20; i++) {
        const a = hash(bSeed + i * 7) * Math.PI * 2;
        const r = hash(bSeed + i * 7 + 100) * 12 * scale;
        const px = Math.round(cx + Math.cos(a) * r);
        const py = Math.round(cy + Math.sin(a) * r);
        if (px >= 0 && px < INT_W && py >= 0 && py < INT_H) {
          buf[py * INT_W + px] = Math.min(1, buf[py * INT_W + px] + bright * 0.35);
        }
      }
      break;
    }
    case "leviathan": {
      bufSil(buf, INT_W, INT_H, F_LEVIATHAN, cx, cy, scale * 1.5, bright * 0.7, bright);
      bufSil(buf, INT_W, INT_H, F_LEVIATHAN_EYE_L, cx, cy, scale * 1.5, bright * 0.95, bright);
      bufSil(buf, INT_W, INT_H, F_LEVIATHAN_EYE_R, cx, cy, scale * 1.5, bright * 0.95, bright);
      for (let y = Math.max(0, Math.floor(cy - 40 * scale)); y < Math.min(INT_H, Math.ceil(cy + 30 * scale)); y++) {
        for (let x = Math.max(0, Math.floor(cx - 54 * scale)); x < Math.min(INT_W, Math.ceil(cx + 54 * scale)); x++) {
          const dx = (x - cx) / (54 * scale);
          const dy = (y - cy) / (40 * scale);
          const d2 = dx * dx + dy * dy;
          if (d2 < 1) {
            const glow = (1 - d2) * bright * 0.2;
            const idx = y * INT_W + x;
            buf[idx] = Math.min(1, buf[idx] + glow);
          }
        }
      }
      break;
    }
  }
}

// ─── Core capture: renders game state into a brightness buffer ──────────────

export interface CaptureResult {
  /** Brightness buffer (0–1 per pixel), INT_W × INT_H */
  buf: Float32Array;
  /** RGBA pixel data ready for ImageData */
  rgba: Uint8ClampedArray;
}

/**
 * Capture a sonar camera snapshot. Pure function — no Canvas dependency.
 * Returns the raw brightness buffer and the RGBA pixel output.
 */
export function captureSnapshot(
  state: GameState,
  styleConfig: XRayStyleConfig,
  corruption: number,
): CaptureResult {
  const buf = new Float32Array(INT_W * INT_H);
  const px = state.player.x;
  const py = state.player.y;
  const hRad = (state.player.heading * Math.PI) / 180;
  const tick = state.tick;
  const depth = state.player.depth;
  const depthStyle = styleConfig.depth[depth];
  const terrainStyle = styleConfig.terrain;
  const imageStyle = resolveImageStyle(styleConfig, depthStyle, corruption);

  const hasCeiling = depthStyle.hasCeiling;
  const hasFloor = depthStyle.hasFloor;
  const horizon = Math.floor(INT_H * depthStyle.horizonFrac);
  const tightness = depthStyle.tightness;
  const projK = depthStyle.projK;
  const vertScale = depthStyle.vertScale;
  const fwdX = Math.cos(hRad);
  const fwdY = Math.sin(hRad);
  const rightX = -Math.sin(hRad);
  const rightY = Math.cos(hRad);
  const zbuf = new Float32Array(INT_W * INT_H);
  zbuf.fill(Number.POSITIVE_INFINITY);

  const projectPoint3D = (x: number, y: number, z: number) => {
    if (z <= 1 || z > VIEW_DIST + 6) return null;
    const scale = projK / z;
    return {
      x: INT_W * 0.5 + x * scale,
      y: horizon - y * scale,
      scale,
    };
  };

  // ── 1. Raycasting terrain ───────────────────────────────────────────────
  for (let col = 0; col < INT_W; col++) {
    const frac = col / INT_W - 0.5;
    const rayAng = hRad + frac * FOV_RAD;
    const rdx = Math.cos(rayAng);
    const rdy = Math.sin(rayAng);
    const cosCorr = Math.cos(frac * FOV_RAD);

    let dist = 1.0;
    let hitDist = -1;
    let prevSD = -1;
    const samples: { dist: number; sdf: number }[] = [];

    for (let s = 0; s < terrainStyle.marchSteps; s++) {
      const wx = px + rdx * dist;
      const wy = py + rdy * dist;
      const sd = terrainSDF3D(wx, wy, depth);

      if (sd > 0) { hitDist = dist; break; }

      if ((hasFloor || hasCeiling) && samples.length < terrainStyle.floorCeilSteps) {
        const interval = VIEW_DIST / terrainStyle.floorCeilSteps;
        if (dist >= (samples.length + 1) * interval * 0.5) {
          samples.push({ dist, sdf: sd });
        }
      }

      prevSD = sd;
      const stepSize = Math.max(terrainStyle.marchMin, -sd * 0.9);
      dist += stepSize;
      if (dist > VIEW_DIST) break;
    }

    // ── Floor/ceiling: only render in actual tunnels, with much more
    //    generous opening so the view isn't crushed to a sliver ──
    let ceilLine = 0;
    let floorLine = INT_H - 1;

    if (hasFloor || hasCeiling) {
      for (const samp of samples) {
        const perpD = samp.dist * cosCorr;
        if (perpD < 2) continue;
        const tunnelR = Math.max(1, -samp.sdf);
        // Skip in open areas — no visible floor/ceil in big caverns
        if (tunnelR > terrainStyle.cavernCutoff) continue;

        // Opening fraction: how much of the frame the tunnel carves out.
        // Narrow tunnels (tunnelR=5) → small opening, visible floor/ceil.
        // Wide caverns (tunnelR=30) → large opening, floor/ceil only at edges.
        // Use sqrt for a curve that doesn't crush narrow tunnels.
        const rawOpen = tunnelR / terrainStyle.cavernCutoff; // 0–1
        const openFrac = 0.15 + Math.sqrt(rawOpen) * 0.65;  // 0.15–0.8

        const sampX = px + rdx * samp.dist;
        const sampY = py + rdy * samp.dist;
        const heightVar = 0.85 + 0.3 * hash(Math.floor(sampX * 0.08) * 31 + Math.floor(sampY * 0.08) * 53);
        const openH = projK * openFrac * terrainStyle.openingScale * (1.3 - tightness * 0.5) * heightVar / perpD;
        const newCeil = Math.floor(horizon - openH * 0.5);
        const newFloor = Math.ceil(horizon + openH * 0.5);
        // Fade brightness based on distance — distant surfaces are dimmer
        const fadeBright = Math.max(0.06, 0.6 - samp.dist / VIEW_DIST * 0.45);

        // Ceiling surface
        if (hasCeiling && newCeil > ceilLine) {
          for (let row = ceilLine; row < Math.min(newCeil, INT_H); row++) {
            const tex = 0.55 + 0.4 * hash(col * 7 + row * 13 + Math.floor(samp.dist * 0.3));
            buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], fadeBright * tex);
          }
          ceilLine = newCeil;
        }
        // Floor surface
        if (hasFloor && newFloor < floorLine) {
          const floorMult = depthStyle.floorGain;
          for (let row = Math.max(0, newFloor + 1); row <= floorLine; row++) {
            const tex = 0.6 + 0.35 * hash(col * 11 + row * 19 + Math.floor(samp.dist * 0.3));
            buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], fadeBright * tex * floorMult);
          }
          floorLine = newFloor;
        }
      }
    }

    // ── Wall rendering ──
    if (hitDist > 0) {
      const perpDist = hitDist * cosCorr;
      const hitX = px + rdx * hitDist;
      const hitY = py + rdy * hitDist;

      const wx1 = Math.floor(hitX * 0.5 + hitY * 0.3);
      const wy1 = Math.floor(hitY * 0.5 - hitX * 0.3);
      const wx2 = Math.floor(hitX * 0.08);
      const wy2 = Math.floor(hitY * 0.08);

      const colSeed = wx1 * 127 + wy1 * 311;
      const coarseSeed = wx2 * 53 + wy2 * 97;

      const topCoarse = hash(coarseSeed + 100) * 0.5;
      const topMed = (hash(colSeed + 200) - 0.5) * 0.3;
      const topFine = (hash(colSeed * 3 + col + 300) - 0.5) * 0.15;
      const topProfile = topCoarse + topMed + topFine;

      const botCoarse = hash(coarseSeed + 400) * 0.4;
      const botMed = (hash(colSeed + 500) - 0.5) * 0.25;
      const botFine = (hash(colSeed * 3 + col + 600) - 0.5) * 0.12;
      const botProfile = botCoarse + botMed + botFine;

      // proxH is the base projection height for a wall at this distance.
      // projK/perpDist alone gives too few pixels at moderate distances,
      // so we scale it up significantly to fill the frame properly.
      const proxH = (projK * 1.8) / Math.max(4, perpDist);
      const narrowFactor = 1.0 + tightness * (1.0 - Math.min(1, Math.max(0, -prevSD) / 20));

      let wallTop: number, wallBot: number;
      if (depth === "periscope") {
        const peakH = proxH * (0.4 + topProfile * 0.8) * narrowFactor;
        wallBot = Math.min(floorLine, Math.ceil(horizon + proxH * 0.35 * (0.5 + botProfile)));
        wallTop = Math.max(0, Math.floor(wallBot - peakH));
      } else if (depth === "surface") {
        const peakH = proxH * 0.2 * (topProfile + 0.3);
        wallBot = Math.min(floorLine, Math.ceil(horizon + proxH * 0.15));
        wallTop = Math.max(0, Math.floor(wallBot - peakH));
      } else {
        // Deep/abyss: walls extend both above and below horizon
        const ceilDrop = proxH * (0.4 + topProfile * 0.55) * narrowFactor;
        const floorRise = proxH * (0.35 + botProfile * 0.5) * narrowFactor;
        wallTop = Math.max(ceilLine, Math.floor(horizon - ceilDrop));
        wallBot = Math.min(floorLine, Math.ceil(horizon + floorRise));
      }

      const bright = Math.max(0.15, 1.0 - hitDist / VIEW_DIST * 0.75) * terrainStyle.wallBrightness;

      const bandFreq = hash(coarseSeed + 700) * 12 + 5;
      const creviceFreq = hash(colSeed + 800) * 6 + 3;
      for (let row = wallTop; row <= wallBot; row++) {
        const wf = (row - wallTop) / Math.max(1, wallBot - wallTop);
        const rockLayer = 0.65 + 0.25 * Math.sin(wf * bandFreq + col * 0.3);
        const crevice = 0.1 * Math.sin(wf * creviceFreq * 3 + col * 0.5) * Math.sin(col * 0.18 + wf * 4);
        const rockGrain = 0.12 * hash(col * 3 + row * 7 + Math.floor(hitDist * 0.5));
        const topDark = Math.max(0, (0.15 - wf) / 0.15) * 0.2;
        const botDark = Math.max(0, (wf - 0.88) / 0.12) * 0.1;
        const edgeDark = 1.0 - topDark - botDark;
        buf[row * INT_W + col] = Math.max(
          buf[row * INT_W + col],
          bright * (rockLayer + rockGrain + crevice) * edgeDark * terrainStyle.wallContrast,
        );
      }

      if (hasFloor) {
        const scatter = Math.min(6, Math.floor(bright * 8));
        for (let row = wallBot + 1; row <= Math.min(floorLine, wallBot + scatter); row++) {
          const ff = (row - wallBot) / scatter;
          const tex = 0.5 * hash(col * 5 + row * 11);
          buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], bright * 0.25 * (1 - ff) * tex);
        }
      }

      if (hasCeiling) {
        const scatter = Math.min(6, Math.floor(bright * 8));
        for (let row = wallTop - 1; row >= Math.max(ceilLine, wallTop - scatter); row--) {
          const cf = (wallTop - row) / scatter;
          const tex = 0.4 * hash(col * 9 + row * 13);
          buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], bright * 0.18 * (1 - cf) * tex);
        }
      }
    } else {
      // No wall hit — dark void with minimal ambient
      const ambient = depthStyle.ambient;
      for (let row = ceilLine; row <= floorLine; row++) {
        buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], ambient);
      }
    }
  }

  // ── 1b. Slice-built 3D shell overlay ──
  type Slice = {
    z: number; center: number; halfWidth: number; top: number; bottom: number;
  };
  type RingPoint = { z: number; sx: number; sy: number };
  type RingSlice = { top: RingPoint[]; bottom: RingPoint[]; left: RingPoint; right: RingPoint; center: RingPoint };

  const slices: Slice[] = [];
  const sliceCount = depthStyle.sliceCount;
  const ringSegments = terrainStyle.ringSegments;

  for (let step = 0; step < sliceCount; step++) {
    const t = step / Math.max(1, sliceCount - 1);
    const z = SCAN_NEAR + Math.pow(t, 1.28) * (VIEW_DIST - SCAN_NEAR);
    const sampleSpan = Math.max(12, Math.tan(FOV_RAD * 0.5) * z * depthStyle.sampleSpanScale);
    const inside: boolean[] = [];
    const laterals: number[] = [];

    for (let i = 0; i < LATERAL_SAMPLES; i++) {
      const lateral = -sampleSpan + (i / Math.max(1, LATERAL_SAMPLES - 1)) * sampleSpan * 2;
      laterals.push(lateral);
      const wx = px + fwdX * z + rightX * lateral;
      const wy = py + fwdY * z + rightY * lateral;
      inside.push(terrainSDF3D(wx, wy, depth) <= 0);
    }

    let bestStart = -1;
    let bestEnd = -1;
    let bestScore = -Infinity;
    let spanStart = -1;
    for (let i = 0; i < LATERAL_SAMPLES; i++) {
      if (inside[i] && spanStart === -1) spanStart = i;
      if ((!inside[i] || i === LATERAL_SAMPLES - 1) && spanStart !== -1) {
        const spanEnd = inside[i] && i === LATERAL_SAMPLES - 1 ? i : i - 1;
        const left = laterals[spanStart];
        const right = laterals[spanEnd];
        const score = (right - left) - Math.abs((left + right) * 0.5) * 0.55;
        if (score > bestScore) {
          bestScore = score;
          bestStart = spanStart;
          bestEnd = spanEnd;
        }
        spanStart = -1;
      }
    }
    if (bestStart < 0 || bestEnd < bestStart) continue;

    const left = laterals[bestStart];
    const right = laterals[bestEnd];
    const center = (left + right) * 0.5;
    const halfWidth = Math.max(3, (right - left) * 0.5);
    const seed = Math.floor((px + center) * 0.9) * 37 + Math.floor((py + z) * 0.7) * 83 + step * 101;
    const chamberClamp = Math.min(32, 5 + halfWidth * 0.62);
    const ttop = chamberClamp * (0.92 + 0.14 * hash(seed + 11)) * vertScale;
    const bottom = chamberClamp * (0.78 + 0.18 * hash(seed + 23)) * vertScale;
    slices.push({ z, center, halfWidth, top: ttop, bottom });
  }

  const rings: RingSlice[] = [];
  for (const slice of slices) {
    const topPts: RingPoint[] = [];
    const bottomPts: RingPoint[] = [];
    for (let i = 0; i < ringSegments; i++) {
      const u = i / Math.max(1, ringSegments - 1) * 2 - 1;
      const arc = Math.sqrt(Math.max(0, 1 - u * u));
      const x = slice.center + slice.halfWidth * u;
      const topProj = projectPoint3D(x, slice.top * arc, slice.z);
      const bottomProj = projectPoint3D(x, -slice.bottom * arc, slice.z);
      if (!topProj || !bottomProj) continue;
      topPts.push({ z: slice.z, sx: topProj.x, sy: topProj.y });
      bottomPts.push({ z: slice.z, sx: bottomProj.x, sy: bottomProj.y });
    }
    if (topPts.length < 2 || bottomPts.length < 2) continue;
    const centerProj = projectPoint3D(slice.center, 0, slice.z);
    if (!centerProj) continue;
    rings.push({
      top: topPts,
      bottom: bottomPts,
      left: { z: slice.z, sx: topPts[0].sx, sy: (topPts[0].sy + bottomPts[0].sy) * 0.5 },
      right: { z: slice.z, sx: topPts[topPts.length - 1].sx, sy: (topPts[topPts.length - 1].sy + bottomPts[bottomPts.length - 1].sy) * 0.5 },
      center: { z: slice.z, sx: centerProj.x, sy: centerProj.y },
    });
  }

  for (let i = rings.length - 1; i >= 0; i--) {
    const ring = rings[i];
    const distFade = 1 - Math.min(1, ring.center.z / VIEW_DIST);
    const archBright = terrainStyle.shellArch + distFade * 0.16;
    const fillBright = terrainStyle.shellFill + distFade * 0.05;

    for (let j = 1; j < ring.top.length; j++) {
      bufDepthLine(buf, zbuf, INT_W, INT_H, ring.top[j - 1].sx, ring.top[j - 1].sy, ring.top[j - 1].z, ring.top[j].sx, ring.top[j].sy, ring.top[j].z, archBright);
      bufDepthLine(buf, zbuf, INT_W, INT_H, ring.bottom[j - 1].sx, ring.bottom[j - 1].sy, ring.bottom[j - 1].z, ring.bottom[j].sx, ring.bottom[j].sy, ring.bottom[j].z, archBright * 0.85);
    }

    for (let j = 0; j < ring.top.length; j += 2) {
      bufDepthLine(buf, zbuf, INT_W, INT_H, ring.top[j].sx, ring.top[j].sy, ring.top[j].z, ring.bottom[j].sx, ring.bottom[j].sy, ring.bottom[j].z, fillBright);
    }

    if (i < rings.length - 1) {
      const nearRing = rings[i];
      const farRing = rings[i + 1];
      const ribCount = Math.min(nearRing.top.length, farRing.top.length);
      for (let j = 0; j < ribCount; j++) {
        const ribBright = terrainStyle.shellRib + distFade * 0.08 - Math.abs(j / Math.max(1, ribCount - 1) - 0.5) * 0.03;
        bufDepthLine(buf, zbuf, INT_W, INT_H, nearRing.top[j].sx, nearRing.top[j].sy, nearRing.top[j].z, farRing.top[j].sx, farRing.top[j].sy, farRing.top[j].z, ribBright);
        bufDepthLine(buf, zbuf, INT_W, INT_H, nearRing.bottom[j].sx, nearRing.bottom[j].sy, nearRing.bottom[j].z, farRing.bottom[j].sx, farRing.bottom[j].sy, farRing.bottom[j].z, ribBright * 0.9);
      }

      for (const wallKey of ["left", "right"] as const) {
        const nearTop = wallKey === "left" ? nearRing.top[0] : nearRing.top[nearRing.top.length - 1];
        const nearBottom = wallKey === "left" ? nearRing.bottom[0] : nearRing.bottom[nearRing.bottom.length - 1];
        const farTop = wallKey === "left" ? farRing.top[0] : farRing.top[farRing.top.length - 1];
        const farBottom = wallKey === "left" ? farRing.bottom[0] : farRing.bottom[farRing.bottom.length - 1];
        for (let v = 0; v <= 5; v++) {
          const tv = v / 5;
          const nearY = nearTop.sy * (1 - tv) + nearBottom.sy * tv;
          const farY = farTop.sy * (1 - tv) + farBottom.sy * tv;
          const nearX = wallKey === "left" ? nearRing.left.sx : nearRing.right.sx;
          const farX = wallKey === "left" ? farRing.left.sx : farRing.right.sx;
          bufDepthLine(buf, zbuf, INT_W, INT_H, nearX, nearY, nearRing.center.z, farX, farY, farRing.center.z, terrainStyle.shellRib * 0.8 + distFade * 0.05);
        }
      }
    }

    const hazeRadius = Math.max(1, Math.round((ring.top[ring.top.length - 1].sx - ring.top[0].sx) * 0.45));
    for (let dx = -hazeRadius; dx <= hazeRadius; dx += 2) {
      bufDepthPoint(buf, zbuf, INT_W, INT_H,
        ring.center.sx + dx,
        ring.center.sy + Math.sin(dx * 0.3 + tick * 0.1) * 1.2,
        ring.center.z + 0.1,
        terrainStyle.shellHaze + distFade * 0.028,
      );
    }
  }

  // ── 2. Contacts ───────────────────────────────────────────────────────
  for (const c of state.contacts) {
    if (!c.alive) continue;
    const sn = getContactSnapshot(state, c);
    const monClose = c.type === "monster" && sn.distance < 30;
    const surfVis = (c.type === "boat" || c.type === "destroyer" || c.type === "frigate" || c.type === "hunter-killer") &&
      (c.revealedTicks > 0 || c.seenByPeriscope);
    const echoVis = c.type === "echo-hunter" && c.revealedTicks > 0;
    const wormVis = c.type === "depth-worm";
    const choirVis = c.type === "the-choir" && sn.distance < 60;
    const mimicVis = c.type === "mimic" && (c.revealedTicks > 0 || sn.visible);
    const decoyVis = c.type === "decoy" && c.alive;
    const levVis = c.type === "leviathan";
    const barnVis = c.type === "barnacle-swarm" && sn.distance < 30;
    const ambushVis = c.type === "ambush-sub" && (c.ambushRevealed || c.revealedTicks > 0);
    const nmVis = c.type === "noisemaker-sub" && (c.revealedTicks > 0 || sn.visible);

    if (!sn.visible && !monClose && !surfVis && !echoVis && !wormVis && !choirVis && !mimicVis && !decoyVis &&
        !levVis && !barnVis && !ambushVis && !nmVis) continue;
    if (sn.distance > VIEW_DIST) continue;

    const bearingRad = (sn.relativeBearing * Math.PI) / 180;
    const forwardDist = Math.cos(bearingRad) * sn.distance;
    const lateralDist = Math.sin(bearingRad) * sn.distance;
    if (forwardDist <= SCAN_NEAR * 0.6) continue;
    const proj = projectPoint3D(lateralDist, 0, forwardDist);
    if (!proj) continue;

    const sc = Math.max(
      styleConfig.contacts.minScale,
      Math.min(styleConfig.contacts.maxScale, proj.scale * 0.18 * styleConfig.contacts.scaleMul),
    );
    const br = Math.max(
      styleConfig.contacts.brightnessFloor,
      0.95 - sn.distance / VIEW_DIST * styleConfig.contacts.brightnessFalloff,
    );

    drawContact(buf, c, state, Math.round(proj.x), Math.round(proj.y), sc, br, tick);
    bufDepthLine(buf, zbuf, INT_W, INT_H,
      proj.x,
      Math.min(INT_H - 8, proj.y + Math.max(3, sc * 6)),
      forwardDist + 0.4,
      proj.x,
      proj.y,
      forwardDist,
      br * styleConfig.contacts.stemBrightness,
    );
  }

  // ── 3. Buffer → RGBA ─────────────────────────────────────────────────
  const rgba = bufferToRGBA(buf, imageStyle, terrainStyle.dither, tick);
  return { buf, rgba };
}

/**
 * Convert a brightness buffer to RGBA pixel data.
 * Applies dithering, noise, posterization, vignette, scanline shifts,
 * pixel dropout, and static bands.
 */
export function bufferToRGBA(
  buf: Float32Array,
  imageStyle: ResolvedXRayImageStyle,
  dither: number,
  tick: number,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(INT_W * INT_H * 4);
  const ns = tick * 3571 + 1;

  for (let y = 0; y < INT_H; y++) {
    for (let x = 0; x < INT_W; x++) {
      const idx = y * INT_W + x;
      let b = buf[idx] * imageStyle.bright;
      b += BAYER[y & 3][x & 3] * dither;
      b += (hash(x + y * INT_W + ns) - 0.5) * imageStyle.noise;
      b = Math.max(0, Math.min(1, b));
      b = Math.round(b * (imageStyle.posterizeSteps - 1)) / Math.max(1, imageStyle.posterizeSteps - 1);

      const pi = idx * 4;
      rgba[pi] = Math.round(b * imageStyle.tint[0]);
      rgba[pi + 1] = Math.round(b * imageStyle.tint[1]);
      rgba[pi + 2] = Math.round(b * imageStyle.tint[2]);
      rgba[pi + 3] = 255;
    }
  }

  // Vignette
  for (let y = 0; y < INT_H; y++) {
    for (let x = 0; x < INT_W; x++) {
      const fx = (x / INT_W - 0.5) * 2;
      const fy = (y / INT_H - 0.5) * 2;
      const v = Math.max(0, 1 - (fx * fx + fy * fy) * imageStyle.vignette);
      const pi = (y * INT_W + x) * 4;
      rgba[pi] = Math.round(rgba[pi] * v);
      rgba[pi + 1] = Math.round(rgba[pi + 1] * v);
      rgba[pi + 2] = Math.round(rgba[pi + 2] * v);
    }
  }

  // Scanline shifts
  const ds = tick * 1373;
  for (let i = 0; i < imageStyle.scanShifts; i++) {
    const row = Math.floor(hash(ds + i) * INT_H);
    const shift = Math.floor(hash(ds + i + 100) * 6) - 3;
    if (shift === 0 || row < 0 || row >= INT_H) continue;
    const rs = row * INT_W * 4;
    if (shift > 0) {
      for (let x = INT_W - 1; x >= shift; x--) {
        const di = rs + x * 4, si = rs + (x - shift) * 4;
        rgba[di] = rgba[si]; rgba[di + 1] = rgba[si + 1]; rgba[di + 2] = rgba[si + 2];
      }
    } else {
      for (let x = 0; x < INT_W + shift; x++) {
        const di = rs + x * 4, si = rs + (x - shift) * 4;
        if (si >= 0 && si + 2 < rgba.length) {
          rgba[di] = rgba[si]; rgba[di + 1] = rgba[si + 1]; rgba[di + 2] = rgba[si + 2];
        }
      }
    }
  }

  // Pixel dropout
  for (let i = 0; i < imageStyle.dropout; i++) {
    const dx = Math.floor(hash(ds + i * 7) * INT_W);
    const dy = Math.floor(hash(ds + i * 7 + 500) * INT_H);
    const pi = (dy * INT_W + dx) * 4;
    rgba[pi] = 0; rgba[pi + 1] = 0; rgba[pi + 2] = 0;
  }

  // Static bands
  for (let i = 0; i < imageStyle.bands; i++) {
    const by = Math.floor(hash(ds + i + 900) * INT_H);
    const bh = 1 + Math.floor(hash(ds + i + 950) * imageStyle.bandHeight);
    for (let r = by; r < Math.min(INT_H, by + bh); r++) {
      for (let x = 0; x < INT_W; x++) {
        const pi = (r * INT_W + x) * 4;
        const sv = hash(x + r * INT_W + ds) * 0.15;
        rgba[pi] = Math.round(sv * imageStyle.tint[0] * 0.8);
        rgba[pi + 1] = Math.round(sv * imageStyle.tint[1] * 0.87);
        rgba[pi + 2] = Math.round(sv * imageStyle.tint[2] * 0.82);
      }
    }
  }

  return rgba;
}

// ─── Buffer analysis helpers (for testing) ──────────────────────────────────

/** Count pixels above a brightness threshold */
export function countBrightPixels(buf: Float32Array, threshold: number): number {
  let count = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] > threshold) count++;
  }
  return count;
}

/** Get brightness statistics for a horizontal band of the buffer */
export function bandStats(buf: Float32Array, yStart: number, yEnd: number): {
  mean: number; max: number; nonzeroFrac: number;
} {
  let sum = 0;
  let max = 0;
  let nonzero = 0;
  let count = 0;
  for (let y = yStart; y < yEnd; y++) {
    for (let x = 0; x < INT_W; x++) {
      const v = buf[y * INT_W + x];
      sum += v;
      if (v > max) max = v;
      if (v > 0.001) nonzero++;
      count++;
    }
  }
  return {
    mean: count > 0 ? sum / count : 0,
    max,
    nonzeroFrac: count > 0 ? nonzero / count : 0,
  };
}

/** Get the vertical extent of the "open" region (rows with low brightness) */
export function findOpenRegion(buf: Float32Array, threshold: number = 0.02): {
  topRow: number; bottomRow: number; heightFrac: number;
} {
  // For each row, compute average brightness
  const rowAvg: number[] = [];
  for (let y = 0; y < INT_H; y++) {
    let sum = 0;
    for (let x = 0; x < INT_W; x++) {
      sum += buf[y * INT_W + x];
    }
    rowAvg.push(sum / INT_W);
  }

  // Find the contiguous band around horizon where brightness is above threshold
  // (this is where walls/content are). The "open" region is the central area.
  let topRow = 0;
  let bottomRow = INT_H - 1;

  // Scan from top to find where floor/ceiling fill ends
  for (let y = 0; y < INT_H; y++) {
    if (rowAvg[y] <= threshold) { topRow = y; break; }
  }
  for (let y = INT_H - 1; y >= 0; y--) {
    if (rowAvg[y] <= threshold) { bottomRow = y; break; }
  }

  return {
    topRow,
    bottomRow,
    heightFrac: (bottomRow - topRow + 1) / INT_H,
  };
}

/** Sample the RGBA color at a specific pixel */
export function sampleRGBA(rgba: Uint8ClampedArray, x: number, y: number): [number, number, number, number] {
  const pi = (y * INT_W + x) * 4;
  return [rgba[pi], rgba[pi + 1], rgba[pi + 2], rgba[pi + 3]];
}

/**
 * Per-column analysis: for each column, find the topmost and bottommost row
 * with brightness above `threshold`, yielding the wall/content height in that column.
 */
export function columnProfile(buf: Float32Array, threshold: number = 0.05): {
  /** For each column: { top, bottom, height } in pixel rows, or null if no content */
  columns: Array<{ top: number; bottom: number; height: number } | null>;
  /** Fraction of columns that have any content */
  coverageFrac: number;
  /** Mean column height (pixels) across columns that have content */
  meanHeight: number;
  /** Median column height (pixels) across columns that have content */
  medianHeight: number;
  /** Max column height (pixels) */
  maxHeight: number;
} {
  const columns: Array<{ top: number; bottom: number; height: number } | null> = [];
  const heights: number[] = [];

  for (let x = 0; x < INT_W; x++) {
    let top = -1;
    let bottom = -1;
    for (let y = 0; y < INT_H; y++) {
      if (buf[y * INT_W + x] > threshold) {
        if (top === -1) top = y;
        bottom = y;
      }
    }
    if (top === -1) {
      columns.push(null);
    } else {
      const height = bottom - top + 1;
      columns.push({ top, bottom, height });
      heights.push(height);
    }
  }

  heights.sort((a, b) => a - b);
  return {
    columns,
    coverageFrac: heights.length / INT_W,
    meanHeight: heights.length > 0 ? heights.reduce((a, b) => a + b, 0) / heights.length : 0,
    medianHeight: heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 0,
    maxHeight: heights.length > 0 ? heights[heights.length - 1] : 0,
  };
}

/**
 * High-level scene metrics that answer: "is this frame visually readable?"
 * Returns numeric values that can be asserted in tests without visual inspection.
 */
export function sceneMetrics(buf: Float32Array): {
  /** Fraction of total pixels with brightness > 0.05 */
  fillFrac: number;
  /** Fraction of total pixels with brightness > 0.15 (solid content, not faint fill) */
  solidFrac: number;
  /** Row-averaged brightness profile (one value per row) */
  rowProfile: number[];
  /** The vertical span (in fraction of frame) between the topmost and bottommost
   *  rows that have average brightness > 0.03 */
  verticalSpan: number;
  /** Mean brightness of the top third, middle third, bottom third */
  thirdsMean: [number, number, number];
  /** Number of rows where >50% of columns have brightness > 0.05 */
  substantialRows: number;
} {
  const fillCount = countBrightPixels(buf, 0.05);
  const solidCount = countBrightPixels(buf, 0.15);
  const total = INT_W * INT_H;

  const rowProfile: number[] = [];
  for (let y = 0; y < INT_H; y++) {
    let sum = 0;
    for (let x = 0; x < INT_W; x++) {
      sum += buf[y * INT_W + x];
    }
    rowProfile.push(sum / INT_W);
  }

  let topRow = 0;
  let bottomRow = INT_H - 1;
  for (let y = 0; y < INT_H; y++) {
    if (rowProfile[y] > 0.03) { topRow = y; break; }
  }
  for (let y = INT_H - 1; y >= 0; y--) {
    if (rowProfile[y] > 0.03) { bottomRow = y; break; }
  }

  const third = Math.floor(INT_H / 3);
  const topStats = bandStats(buf, 0, third);
  const midStats = bandStats(buf, third, third * 2);
  const botStats = bandStats(buf, third * 2, INT_H);

  let substantialRows = 0;
  for (let y = 0; y < INT_H; y++) {
    let colsAbove = 0;
    for (let x = 0; x < INT_W; x++) {
      if (buf[y * INT_W + x] > 0.05) colsAbove++;
    }
    if (colsAbove > INT_W * 0.5) substantialRows++;
  }

  return {
    fillFrac: fillCount / total,
    solidFrac: solidCount / total,
    rowProfile,
    verticalSpan: (bottomRow - topRow + 1) / INT_H,
    thirdsMean: [topStats.mean, midStats.mean, botStats.mean],
    substantialRows,
  };
}
