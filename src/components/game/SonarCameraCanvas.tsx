"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { Contact, DepthBand, GameState } from "@/lib/game/types";
import { getContactSnapshot, PING_RANGE } from "@/lib/game/engine";
import { terrainSDF3D } from "@/lib/game/terrain";

// ─── Internal render resolution (very low for chunky pixel aesthetic) ────────

const INT_W = 160;
const INT_H = 120;
const FOV_DEG = 90;
const FOV_RAD = (FOV_DEG * Math.PI) / 180;
const VIEW_DIST = PING_RANGE; // 88 units
const MARCH_STEPS = 64;
const MARCH_MIN = 0.4;
const FLOOR_CEIL_STEPS = 12; // Samples along ray for floor/ceiling rendering
const SCAN_NEAR = 4;
const LATERAL_SAMPLES = 72;

type XRayDepthStyle = {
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

type XRayTerrainStyle = {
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

type XRayContactStyle = {
  scaleMul: number;
  minScale: number;
  maxScale: number;
  brightnessFloor: number;
  brightnessFalloff: number;
  stemBrightness: number;
};

type XRayImageStyle = {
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

type XRayStyleConfig = {
  label: string;
  shortLabel: string;
  tagline: string;
  snapshotMs: number;
  terrain: XRayTerrainStyle;
  contacts: XRayContactStyle;
  image: XRayImageStyle;
  depth: Record<DepthBand, XRayDepthStyle>;
};

type ResolvedXRayImageStyle = XRayImageStyle & {
  tint: [number, number, number];
};

export type XRayStylePreset = "survey" | "combat" | "spectral" | "pressure";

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
    tightness: 0.6,
    projK: 94,
    vertScale: 0.58,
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
    horizonFrac: 0.55,
    tightness: 1,
    projK: 104,
    vertScale: 0.64,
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
  marchSteps: MARCH_STEPS,
  marchMin: MARCH_MIN,
  floorCeilSteps: FLOOR_CEIL_STEPS,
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

const XRAY_STYLE_CONFIG: Record<XRayStylePreset, XRayStyleConfig> = {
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

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function resolveImageStyle(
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

// ─── Bayer 4×4 ordered dithering (normalized -0.5 … +0.5) ───────────────────

const BAYER: number[][] = [
  [-0.500,  0.000, -0.375,  0.125],
  [ 0.250, -0.250,  0.375, -0.125],
  [-0.313,  0.188, -0.438,  0.063],
  [ 0.438, -0.063,  0.313, -0.188],
];

// ─── Fast integer hash for noise ─────────────────────────────────────────────

function hash(n: number): number {
  let x = ((n + 1) * 2654435761) >>> 0;
  x ^= x >> 16;
  x = (x * 0x45d9f3b) >>> 0;
  x ^= x >> 16;
  return (x >>> 0) / 4294967296;
}

// ─── Front-facing silhouette polygon paths ───────────────────────────────────
// [x, y][] — centered at origin, viewer facing toward +Z

type Poly = number[][];

// Submarine — round hull with conning tower
const F_SUB: Poly = [
  [-12, 8], [-14, 4], [-14, -2], [-12, -6], [-8, -8],
  [-4, -10], [-3, -14], [-2, -18], [2, -18], [3, -14], [4, -10],
  [8, -8], [12, -6], [14, -2], [14, 4], [12, 8],
];
const F_SUB_TOWER: Poly = [
  [-3, -10], [-2, -16], [2, -16], [3, -10],
];

// Destroyer — wide aggressive hull with bridge
const F_DEST: Poly = [
  [-22, 10], [-24, 4], [-22, -2], [-18, -6], [-14, -8],
  [-10, -10], [-6, -12], [-3, -14], [3, -14], [6, -12],
  [10, -10], [14, -8], [18, -6], [22, -2], [24, 4], [22, 10],
];
const F_DEST_BRIDGE: Poly = [
  [-8, -8], [-6, -14], [-3, -20], [3, -20], [6, -14], [8, -8],
];

// Boat — smaller rounded hull with cabin
const F_BOAT: Poly = [
  [-10, 6], [-12, 2], [-10, -4], [-6, -6],
  [-2, -8], [2, -8], [6, -6], [10, -4], [12, 2], [10, 6],
];
const F_BOAT_CABIN: Poly = [
  [-4, -6], [-3, -12], [3, -12], [4, -6],
];

// Obstacle — jagged rock face
const F_OBSTACLE: Poly = [
  [-14, 8], [-16, 2], [-12, -4], [-8, -10], [-4, -6],
  [0, -12], [4, -8], [10, -10], [14, -4], [16, 2], [12, 8], [4, 10], [-6, 10],
];

// Decoy — small cylinder
const F_DECOY: Poly = [
  [-4, 4], [-5, 0], [-4, -4], [0, -6], [4, -4], [5, 0], [4, 4], [0, 6],
];

// ─── Eldritch front-facing silhouettes ───────────────────────────────────────

// Echo-hunter — angular predator face with mandibles
const F_ECHO: Poly = [
  [-16, 10], [-20, 4], [-18, -4], [-12, -10], [-8, -6],
  [-6, -14], [-4, -8], [0, -18], [4, -8], [6, -14],
  [8, -6], [12, -10], [18, -4], [20, 4], [16, 10],
];

// Depth-worm — circular maw
const F_WORM: Poly = [
  [0, -20], [8, -18], [14, -14], [18, -8], [20, 0],
  [18, 8], [14, 14], [8, 18], [0, 20],
  [-8, 18], [-14, 14], [-18, 8], [-20, 0],
  [-18, -8], [-14, -14], [-8, -18],
];
// Inner teeth ring
const F_WORM_TEETH: Poly = [
  [0, -12], [5, -10], [8, -12], [10, -6], [12, -3],
  [10, 0], [12, 4], [8, 8], [5, 12],
  [0, 8], [-5, 12], [-8, 8], [-12, 4],
  [-10, 0], [-12, -3], [-10, -6], [-8, -12], [-5, -10],
];

// The-choir — fused humanoid mass
const F_CHOIR: Poly = [
  [-18, 14], [-20, 6], [-16, -2], [-18, -8], [-14, -14],
  [-10, -10], [-8, -18], [-4, -12], [0, -22],
  [4, -12], [8, -18], [10, -10], [14, -14],
  [18, -8], [16, -2], [20, 6], [18, 14],
  [10, 12], [0, 16], [-10, 12],
];

// Mimic — distorted melting submarine
const F_MIMIC: Poly = [
  [-16, 10], [-18, 4], [-14, -2], [-12, -8],
  [-10, -4], [-8, -14], [-4, -8], [0, -18],
  [6, -12], [8, -4], [12, -10], [16, -4],
  [18, 2], [14, 8], [10, 12], [4, 14], [-6, 12],
];

// Monster approaching — organic mass with reaching tendrils
const F_MON_APP: Poly = [
  [-18, 14], [-22, 6], [-20, -4], [-16, -12], [-12, -6],
  [-10, -16], [-6, -8], [0, -20], [6, -8], [10, -16],
  [12, -6], [16, -12], [20, -4], [22, 6], [18, 14],
  [10, 12], [0, 16], [-10, 12],
];

// Monster striking — massive gaping maw
const F_MON_STRIKE: Poly = [
  [-28, 18], [-32, 8], [-30, -6], [-24, -16], [-18, -10],
  [-14, -22], [-8, -14], [0, -28], [8, -14], [14, -22],
  [18, -10], [24, -16], [30, -6], [32, 8], [28, 18],
  [16, 16], [8, 22], [0, 24], [-8, 22], [-16, 16],
];

// ─── New front-facing silhouettes ──────────────────────────────────────────────

// Frigate — narrow warship with trailing array
const F_FRIGATE: Poly = [
  [-18, 10], [-20, 4], [-18, -2], [-14, -6], [-10, -8],
  [-6, -10], [-3, -12], [3, -12], [6, -10], [10, -8],
  [14, -6], [18, -2], [20, 4], [18, 10],
];

// Hunter-killer — wide destroyer with helicopter pad
const F_HK: Poly = [
  [-22, 10], [-24, 4], [-22, -2], [-18, -6], [-14, -8],
  [-10, -10], [-6, -14], [-2, -16], [2, -16], [6, -14],
  [10, -10], [14, -8], [18, -6], [22, -2], [24, 4], [22, 10],
];
const F_HK_HELO: Poly = [
  [-6, -16], [-4, -22], [4, -22], [6, -16], // helicopter silhouette on pad
];

// Ambush sub — angular pointed hull
const F_AMBUSH: Poly = [
  [-10, 6], [-12, 2], [-12, -4], [-8, -8],
  [-4, -12], [0, -16], [4, -12], [8, -8],
  [12, -4], [12, 2], [10, 6],
];

// Noisemaker sub — submarine with trailing countermeasure pods
const F_NMSUB: Poly = [
  [-12, 8], [-14, 4], [-14, -2], [-12, -6], [-8, -8],
  [-4, -10], [0, -14], [4, -10], [8, -8],
  [12, -6], [14, -2], [14, 4], [12, 8],
];

// Barnacle swarm — organic creeping mass
const F_BARNACLE: Poly = [
  [-16, 8], [-18, 2], [-14, -6], [-10, -10], [-6, -8],
  [-2, -12], [2, -12], [6, -8], [10, -10], [14, -6],
  [18, 2], [16, 8], [10, 10], [4, 12], [-4, 12], [-10, 10],
];

// Leviathan — ENORMOUS silhouette filling most of viewport
const F_LEVIATHAN: Poly = [
  [-40, 24], [-48, 16], [-52, 4], [-50, -8], [-44, -18],
  [-36, -26], [-24, -32], [-12, -36], [0, -38],
  [12, -36], [24, -32], [36, -26], [44, -18],
  [50, -8], [52, 4], [48, 16], [40, 24],
  [28, 22], [16, 26], [0, 28], [-16, 26], [-28, 22],
];
// Leviathan eyes
const F_LEVIATHAN_EYE_L: Poly = [
  [-18, -14], [-14, -18], [-10, -14], [-14, -10],
];
const F_LEVIATHAN_EYE_R: Poly = [
  [10, -14], [14, -18], [18, -14], [14, -10],
];

// Sonobuoy — small pinging device
const F_SONOBUOY: Poly = [
  [-3, 3], [-4, 0], [-3, -3], [0, -4], [3, -3], [4, 0], [3, 3], [0, 4],
];

// ─── Buffer rendering helpers ────────────────────────────────────────────────

/** Bresenham line into brightness buffer */
function bufLine(
  buf: Float32Array, w: number, h: number,
  x0: number, y0: number, x1: number, y1: number,
  val: number,
) {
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

function bufDepthPoint(
  buf: Float32Array,
  zbuf: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  val: number,
) {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || xi >= w || yi < 0 || yi >= h) return;
  const idx = yi * w + xi;
  if (z <= zbuf[idx] + 0.35) {
    if (z < zbuf[idx]) zbuf[idx] = z;
    buf[idx] = Math.max(buf[idx], val);
  }
}

function bufDepthLine(
  buf: Float32Array,
  zbuf: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  val: number,
) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    bufDepthPoint(
      buf,
      zbuf,
      w,
      h,
      x0 + (x1 - x0) * t,
      y0 + (y1 - y0) * t,
      z0 + (z1 - z0) * t,
      val,
    );
  }
}

/** Scanline-fill a polygon into brightness buffer */
function bufFillPoly(
  buf: Float32Array, w: number, h: number,
  poly: Poly, val: number,
) {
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
function bufSil(
  buf: Float32Array, w: number, h: number,
  path: Poly, cx: number, cy: number,
  scale: number, fill: number, outline: number,
) {
  const t = path.map(([x, y]) => [cx + x * scale, cy + y * scale]);
  bufFillPoly(buf, w, h, t, fill);
  for (let i = 0; i < t.length; i++) {
    const j = (i + 1) % t.length;
    bufLine(buf, w, h, t[i][0], t[i][1], t[j][0], t[j][1], outline);
  }
}

// ─── Component ───────────────────────────────────────────────────────────────

interface Props {
  state: GameState;
  width: number;
  height: number;
  corruption: number;
  preset?: XRayStylePreset;
}

export function SonarCameraCanvas({ state, width, height, corruption, preset = "survey" }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);
  const snapTimeRef = useRef(0);
  const snapImgRef = useRef<ImageData | null>(null);
  const flashRef = useRef(0);
  const lastTickRef = useRef(-1);
  const tickTimeRef = useRef(0);

  useEffect(() => {
    lastTickRef.current = state.tick;
    tickTimeRef.current = performance.now();
  }, [state.tick]);

  useLayoutEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs || width < 1 || height < 1) return;
    cvs.width = width;
    cvs.height = height;
    const ctx = cvs.getContext("2d", { alpha: false });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    const off = new OffscreenCanvas(INT_W, INT_H);
    const octx = off.getContext("2d", { alpha: false })!;
    octx.imageSmoothingEnabled = false;
    const buf = new Float32Array(INT_W * INT_H);
    const styleConfig = XRAY_STYLE_CONFIG[preset];
    snapImgRef.current = null;
    snapTimeRef.current = 0;

    // ── Snapshot capture ─────────────────────────────────────────────────────
    function capture() {
      buf.fill(0);
      const px = state.player.x;
      const py = state.player.y;
      const hRad = (state.player.heading * Math.PI) / 180;
      const tick = state.tick;
      const depthStyle = styleConfig.depth[state.player.depth];
      const terrainStyle = styleConfig.terrain;
      const imageStyle = resolveImageStyle(styleConfig, depthStyle, corruption);

      // ── 1. Raycasting terrain ──────────────────────────────────────────────
      // Each depth band is a fundamentally different environment:
      //   Surface: open ocean, no terrain, light from above
      //   Periscope: seafloor visible below, open water above, distant rock features
      //   Deep: full cave tunnels with floor + ceiling, rock walls
      //   Abyss: crushing tight tunnels, walls close in, claustrophobic
      const depth = state.player.depth;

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

      for (let col = 0; col < INT_W; col++) {
        const frac = col / INT_W - 0.5;
        const rayAng = hRad + frac * FOV_RAD;
        const rdx = Math.cos(rayAng);
        const rdy = Math.sin(rayAng);
        const cosCorr = Math.cos(frac * FOV_RAD);

        // ── March ray using depth-aware 3D terrain SDF ──
        let dist = 1.0;
        let hitDist = -1;
        let prevSD = -1;
        const samples: { dist: number; sdf: number }[] = [];

        for (let s = 0; s < terrainStyle.marchSteps; s++) {
          const wx = px + rdx * dist;
          const wy = py + rdy * dist;
          const sd = terrainSDF3D(wx, wy, depth);

          if (sd > 0) { hitDist = dist; break; }

          // Collect samples for floor/ceiling (only if this depth has them)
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

        // ── Render floor/ceiling surfaces (front-to-back) ──
        let ceilLine = 0;
        let floorLine = INT_H - 1;

        if (hasFloor || hasCeiling) {
          for (const samp of samples) {
            const perpD = samp.dist * cosCorr;
            if (perpD < 2) continue;
            const tunnelR = Math.max(1, -samp.sdf);
            // Skip floor/ceiling in open areas — only render in actual tunnels
            // tunnelR > 40 means we're deep inside a big cavern, no visible floor/ceil
            if (tunnelR > terrainStyle.cavernCutoff) continue;
            // Tunnel opening scales directly with width — no cap
            // Narrow tunnel (tunnelR=10): small opening, visible floor/ceil
            // Wide area (tunnelR=35): large opening, barely visible
            const openFrac = tunnelR * 0.05;
            const sampX = px + rdx * samp.dist;
            const sampY = py + rdy * samp.dist;
            const heightVar = 0.8 + 0.4 * hash(Math.floor(sampX * 0.08) * 31 + Math.floor(sampY * 0.08) * 53);
            const openH = projK * openFrac * terrainStyle.openingScale * (1.3 - tightness * 0.7) * heightVar / perpD;
            const newCeil = Math.floor(horizon - openH * 0.5);
            const newFloor = Math.ceil(horizon + openH * 0.5);
            const fadeBright = Math.max(0.06, 0.6 - samp.dist / VIEW_DIST * 0.5);

            // Ceiling surface (only at deep/abyss)
            if (hasCeiling && newCeil > ceilLine) {
              for (let row = ceilLine; row < Math.min(newCeil, INT_H); row++) {
                const tex = 0.55 + 0.4 * hash(col * 7 + row * 13 + Math.floor(samp.dist * 0.3));
                buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], fadeBright * tex);
              }
              ceilLine = newCeil;
            }
            // Floor surface (periscope: faint seafloor; deep/abyss: solid rock floor)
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

          // Wall top/bottom: use hit position to seed per-column variation.
          // Key insight: use fine-grained world-space seeds so adjacent columns
          // hitting slightly different wall positions get different heights.
          // Also use the column index for high-frequency jaggedness.

          // World-space seeds at different scales for natural rock profile
          const wx1 = Math.floor(hitX * 0.5 + hitY * 0.3);  // fine position (every ~2 units)
          const wy1 = Math.floor(hitY * 0.5 - hitX * 0.3);
          const wx2 = Math.floor(hitX * 0.08);               // coarse (large outcroppings)
          const wy2 = Math.floor(hitY * 0.08);

          // Per-column jaggedness from world position (not screen column!)
          const colSeed = wx1 * 127 + wy1 * 311;
          const coarseSeed = wx2 * 53 + wy2 * 97;

          // Top profile: large outcroppings + medium variation + fine jaggedness
          const topCoarse = hash(coarseSeed + 100) * 0.5;          // 0–0.5: big formations
          const topMed = (hash(colSeed + 200) - 0.5) * 0.3;       // ±0.15: ledges
          const topFine = (hash(colSeed * 3 + col + 300) - 0.5) * 0.15; // ±0.075: cracks
          const topProfile = topCoarse + topMed + topFine;          // 0–~0.7 range

          // Bottom profile: independent from top
          const botCoarse = hash(coarseSeed + 400) * 0.4;
          const botMed = (hash(colSeed + 500) - 0.5) * 0.25;
          const botFine = (hash(colSeed * 3 + col + 600) - 0.5) * 0.12;
          const botProfile = botCoarse + botMed + botFine;

          // Proximity factor: walls closer to player appear taller
          const proxH = projK / Math.max(4, perpDist);
          // Narrowness: near wall boundaries the tunnel is closing in
          const narrowFactor = 1.0 + tightness * (1.0 - Math.min(1, Math.max(0, -prevSD) / 20));

          let wallTop: number, wallBot: number;
          if (depth === "periscope") {
            // Walls rise from the seafloor upward with jagged peaks
            const peakH = proxH * (0.3 + topProfile * 0.7) * narrowFactor;
            wallBot = Math.min(floorLine, Math.ceil(horizon + proxH * 0.3 * (0.5 + botProfile)));
            wallTop = Math.max(0, Math.floor(wallBot - peakH));
          } else if (depth === "surface") {
            // Minimal walls — just the occasional rock jutting up from seafloor
            const peakH = proxH * 0.15 * (topProfile + 0.2);
            wallBot = Math.min(floorLine, Math.ceil(horizon + proxH * 0.1));
            wallTop = Math.max(0, Math.floor(wallBot - peakH));
          } else {
            // Deep/abyss: full tunnel with independently varying ceiling + floor
            const ceilDrop = proxH * (0.25 + topProfile * 0.45) * narrowFactor;
            const floorRise = proxH * (0.2 + botProfile * 0.4) * narrowFactor;
            wallTop = Math.max(ceilLine, Math.floor(horizon - ceilDrop));
            wallBot = Math.min(floorLine, Math.ceil(horizon + floorRise));
          }

          const bright = Math.max(0.15, 1.0 - hitDist / VIEW_DIST * 0.75) * terrainStyle.wallBrightness;

          // Rocky wall texture with geological banding + crevice detail
          const bandFreq = hash(coarseSeed + 700) * 12 + 5;
          const creviceFreq = hash(colSeed + 800) * 6 + 3;
          for (let row = wallTop; row <= wallBot; row++) {
            const wf = (row - wallTop) / Math.max(1, wallBot - wallTop);
            const rockLayer = 0.65 + 0.25 * Math.sin(wf * bandFreq + col * 0.3);
            const crevice = 0.1 * Math.sin(wf * creviceFreq * 3 + col * 0.5) * Math.sin(col * 0.18 + wf * 4);
            const rockGrain = 0.12 * hash(col * 3 + row * 7 + Math.floor(hitDist * 0.5));
            // Asymmetric edge darkening — overhang shadow top, rubble at bottom
            const topDark = Math.max(0, (0.15 - wf) / 0.15) * 0.2;
            const botDark = Math.max(0, (wf - 0.88) / 0.12) * 0.1;
            const edgeDark = 1.0 - topDark - botDark;
            buf[row * INT_W + col] = Math.max(
              buf[row * INT_W + col],
              bright * (rockLayer + rockGrain + crevice) * edgeDark * terrainStyle.wallContrast,
            );
          }

          // Subtle ambient scatter near wall base (not a gradient floor/ceiling)
          // Only a few pixels of falloff, not a full floor surface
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
          // No fake floor/ceiling gradients — just uniform low-level noise
          const ambient = depthStyle.ambient;
          for (let row = ceilLine; row <= floorLine; row++) {
            buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], ambient);
          }
        }
      }

      // 1b. Slice-built 3D shell overlay
      type Slice = {
        z: number;
        center: number;
        halfWidth: number;
        top: number;
        bottom: number;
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
        const top = chamberClamp * (0.92 + 0.14 * hash(seed + 11)) * vertScale;
        const bottom = chamberClamp * (0.78 + 0.18 * hash(seed + 23)) * vertScale;
        slices.push({ z, center, halfWidth, top, bottom });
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
              bufDepthLine(
                buf,
                zbuf,
                INT_W,
                INT_H,
                nearX,
                nearY,
                nearRing.center.z,
                farX,
                farY,
                farRing.center.z,
                terrainStyle.shellRib * 0.8 + distFade * 0.05,
              );
            }
          }
        }

        const hazeRadius = Math.max(1, Math.round((ring.top[ring.top.length - 1].sx - ring.top[0].sx) * 0.45));
        for (let dx = -hazeRadius; dx <= hazeRadius; dx += 2) {
          bufDepthPoint(
            buf,
            zbuf,
            INT_W,
            INT_H,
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
        bufDepthLine(
          buf,
          zbuf,
          INT_W,
          INT_H,
          proj.x,
          Math.min(INT_H - 8, proj.y + Math.max(3, sc * 6)),
          forwardDist + 0.4,
          proj.x,
          proj.y,
          forwardDist,
          br * styleConfig.contacts.stemBrightness,
        );
      }

      // ── 3. Depth-dependent visual processing ────────────────────────────────
      // Surface: bright, high contrast, slight blue-green tint
      // Periscope: moderate, balanced green
      // Deep: standard sonar green, darker edges
      // Abyss: very dark, heavy noise/grain, pressure distortion
      const img = octx.createImageData(INT_W, INT_H);
      const d = img.data;
      const ns = tick * 3571 + 1;

      for (let y = 0; y < INT_H; y++) {
        for (let x = 0; x < INT_W; x++) {
          const idx = y * INT_W + x;
          let b = buf[idx] * imageStyle.bright;
          b += BAYER[y & 3][x & 3] * terrainStyle.dither;
          b += (hash(x + y * INT_W + ns) - 0.5) * imageStyle.noise;
          b = Math.max(0, Math.min(1, b));
          b = Math.round(b * (imageStyle.posterizeSteps - 1)) / Math.max(1, imageStyle.posterizeSteps - 1);

          const pi = idx * 4;
          d[pi] = Math.round(b * imageStyle.tint[0]);
          d[pi + 1] = Math.round(b * imageStyle.tint[1]);
          d[pi + 2] = Math.round(b * imageStyle.tint[2]);
          d[pi + 3] = 255;
        }
      }

      // Vignette — stronger at depth
      for (let y = 0; y < INT_H; y++) {
        for (let x = 0; x < INT_W; x++) {
          const fx = (x / INT_W - 0.5) * 2;
          const fy = (y / INT_H - 0.5) * 2;
          const v = Math.max(0, 1 - (fx * fx + fy * fy) * imageStyle.vignette);
          const pi = (y * INT_W + x) * 4;
          d[pi] = Math.round(d[pi] * v);
          d[pi + 1] = Math.round(d[pi + 1] * v);
          d[pi + 2] = Math.round(d[pi + 2] * v);
        }
      }

      // Scanline shifts — more at depth
      const ds = tick * 1373;
      for (let i = 0; i < imageStyle.scanShifts; i++) {
        const row = Math.floor(hash(ds + i) * INT_H);
        const shift = Math.floor(hash(ds + i + 100) * 6) - 3;
        if (shift === 0 || row < 0 || row >= INT_H) continue;
        const rs = row * INT_W * 4;
        if (shift > 0) {
          for (let x = INT_W - 1; x >= shift; x--) {
            const di = rs + x * 4, si = rs + (x - shift) * 4;
            d[di] = d[si]; d[di + 1] = d[si + 1]; d[di + 2] = d[si + 2];
          }
        } else {
          for (let x = 0; x < INT_W + shift; x++) {
            const di = rs + x * 4, si = rs + (x - shift) * 4;
            if (si >= 0 && si + 2 < d.length) {
              d[di] = d[si]; d[di + 1] = d[si + 1]; d[di + 2] = d[si + 2];
            }
          }
        }
      }

      // Pixel dropout — more at depth (pressure interference)
      for (let i = 0; i < imageStyle.dropout; i++) {
        const dx = Math.floor(hash(ds + i * 7) * INT_W);
        const dy = Math.floor(hash(ds + i * 7 + 500) * INT_H);
        const pi = (dy * INT_W + dx) * 4;
        d[pi] = 0; d[pi + 1] = 0; d[pi + 2] = 0;
      }

      // Static bands — more frequent and wider at depth
      for (let i = 0; i < imageStyle.bands; i++) {
        const by = Math.floor(hash(ds + i + 900) * INT_H);
        const bh = 1 + Math.floor(hash(ds + i + 950) * imageStyle.bandHeight);
        for (let r = by; r < Math.min(INT_H, by + bh); r++) {
          for (let x = 0; x < INT_W; x++) {
            const pi = (r * INT_W + x) * 4;
            const sv = hash(x + r * INT_W + ds) * 0.15;
            d[pi] = Math.round(sv * imageStyle.tint[0] * 0.8);
            d[pi + 1] = Math.round(sv * imageStyle.tint[1] * 0.87);
            d[pi + 2] = Math.round(sv * imageStyle.tint[2] * 0.82);
          }
        }
      }

      snapImgRef.current = img;
    }

    // ── Contact rendering into buffer ────────────────────────────────────────
    function drawContact(
      buf: Float32Array, c: Contact, st: GameState,
      cx: number, cy: number, scale: number, bright: number, tick: number,
    ) {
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
          // Concentric rings inside maw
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
          // Vertical streaks suggesting fused bodies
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
            // Faint scattered pixels — something indistinct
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
            // Striking — massive, with bright glow around it
            bufSil(buf, INT_W, INT_H, F_MON_STRIKE, cx, cy, scale, bright * 0.9, bright);
            // Overload glow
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
          // Towed array — line trailing behind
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
          // Countermeasure pods — dots trailing behind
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
          // Organic creeping detail — random bright points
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
          // Enormous — fills most of viewport
          bufSil(buf, INT_W, INT_H, F_LEVIATHAN, cx, cy, scale * 1.5, bright * 0.7, bright);
          // Eyes — bright glowing points
          bufSil(buf, INT_W, INT_H, F_LEVIATHAN_EYE_L, cx, cy, scale * 1.5, bright * 0.95, bright);
          bufSil(buf, INT_W, INT_H, F_LEVIATHAN_EYE_R, cx, cy, scale * 1.5, bright * 0.95, bright);
          // Overwhelming glow — radiating from center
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

    // ── Corruption post-processing ───────────────────────────────────────────
    function applyCorruption(
      ctx2: CanvasRenderingContext2D,
      w: number, h: number,
      corr: number, tick: number,
    ) {
      if (corr > 30) {
        const tearCount = Math.floor((corr - 30) / 15);
        for (let i = 0; i < tearCount; i++) {
          const ty = Math.round(((tick * 13 + i * 47) % 1000) / 1000 * h);
          const shift = Math.round(((tick * 7 + i * 23) % 20) - 10);
          const tearH = 2 + (i % 3);
          try {
            const imgData = ctx2.getImageData(0, ty, w, tearH);
            ctx2.putImageData(imgData, shift, ty);
          } catch { /* OOB */ }
        }
      }
      if (corr > 60) {
        const jitter = Math.floor((corr - 60) / 10);
        ctx2.globalCompositeOperation = "lighter";
        ctx2.globalAlpha = 0.06;
        ctx2.drawImage(cvs!, jitter, 0);
        ctx2.drawImage(cvs!, -jitter, 0);
        ctx2.globalCompositeOperation = "source-over";
        ctx2.globalAlpha = 1;
      }
      if (corr > 80) {
        const patches = Math.floor((corr - 80) / 5);
        for (let i = 0; i < patches; i++) {
          const ppx = Math.round(((tick * 31 + i * 67) % 1000) / 1000 * w);
          const ppy = Math.round(((tick * 53 + i * 89) % 1000) / 1000 * h);
          const pw = 20 + (i % 4) * 10;
          const ph = 10 + (i % 3) * 5;
          try {
            const imgData = ctx2.getImageData(ppx, ppy, pw, ph);
            const dd = imgData.data;
            for (let j = 0; j < dd.length; j += 4) {
              dd[j] = 255 - dd[j];
              dd[j + 1] = 255 - dd[j + 1];
              dd[j + 2] = 255 - dd[j + 2];
            }
            ctx2.putImageData(imgData, ppx, ppy);
          } catch { /* OOB */ }
        }
      }
    }

    // ── RAF render loop ──────────────────────────────────────────────────────
    function render() {
      if (!ctx) return;
      const now = performance.now();

      // New snapshot?
      if (!snapImgRef.current || now - snapTimeRef.current >= styleConfig.snapshotMs) {
        capture();
        snapTimeRef.current = now;
        flashRef.current = 1.0; // Full white exposure on new capture
      }

      if (snapImgRef.current) {
        const depthStyle = styleConfig.depth[state.player.depth];
        const imageStyle = resolveImageStyle(styleConfig, depthStyle, corruption);
        // Draw snapshot to offscreen
        octx.putImageData(snapImgRef.current, 0, 0);

        // Inter-frame noise (increases as snapshot ages — kept subtle)
        const age = now - snapTimeRef.current;
        const decay = Math.min(1, age / styleConfig.snapshotMs);
        const noiseCount = Math.floor(decay * imageStyle.interFrameBrightNoise);
        const darkNoiseCount = Math.floor(decay * imageStyle.interFrameDarkNoise);
        const fn = (now * 17) >>> 0;

        // Bright noise specks
        octx.fillStyle = `rgba(${imageStyle.tint[0]}, ${imageStyle.tint[1]}, ${imageStyle.tint[2]}, 0.08)`;
        for (let i = 0; i < noiseCount; i++) {
          const nx = Math.floor(hash(fn + i) * INT_W);
          const ny = Math.floor(hash(fn + i + 10000) * INT_H);
          octx.fillRect(nx, ny, 1, 1);
        }
        // Dark noise specks
        octx.fillStyle = "rgba(0, 0, 0, 0.12)";
        for (let i = 0; i < darkNoiseCount; i++) {
          const nx = Math.floor(hash(fn + i + 20000) * INT_W);
          const ny = Math.floor(hash(fn + i + 30000) * INT_H);
          octx.fillRect(nx, ny, 1, 1);
        }

        // Scale to display canvas
        ctx.fillStyle = imageStyle.background;
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(off, 0, 0, width, height);

        // Exposure effect — starts white-hot, dims over ~700ms to reveal image
        // Simulates sonar pulse illumination then chemical/phosphor development
        if (flashRef.current > 0) {
          const exposureT = Math.min(1, age / imageStyle.exposureMs);
          // Ease-out curve: fast initial reveal, slow final settle
          const exposureCurve = 1 - (1 - exposureT) * (1 - exposureT);
          const whiteAlpha = (1 - exposureCurve) * 0.92;

          if (whiteAlpha > 0.01) {
            // White overexposure layer
            ctx.fillStyle = `rgba(${imageStyle.exposureColor}, ${whiteAlpha.toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }

          if (exposureT >= 1) flashRef.current = 0;
        }

        // Center crosshair
        const cx2 = Math.round(width / 2);
        const cy2 = Math.round(height / 2);
        ctx.strokeStyle = imageStyle.crosshairColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx2 - 12, cy2); ctx.lineTo(cx2 - 4, cy2);
        ctx.moveTo(cx2 + 4, cy2); ctx.lineTo(cx2 + 12, cy2);
        ctx.moveTo(cx2, cy2 - 12); ctx.lineTo(cx2, cy2 - 4);
        ctx.moveTo(cx2, cy2 + 4); ctx.lineTo(cx2, cy2 + 12);
        ctx.stroke();

        // FOV bearing scale at bottom
        ctx.font = "bold 9px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = imageStyle.hudColor;
        const hdg = Math.round(state.player.heading);
        ctx.fillText(`${String((hdg - 45 + 360) % 360).padStart(3, "0")}°`, Math.round(width * 0.08), height - 6);
        ctx.fillText(`${String(hdg).padStart(3, "0")}°`, cx2, height - 6);
        ctx.fillText(`${String((hdg + 45) % 360).padStart(3, "0")}°`, Math.round(width * 0.92), height - 6);

        ctx.textAlign = "left";
        ctx.fillStyle = imageStyle.labelColor;
        ctx.fillText(styleConfig.shortLabel, 6, 11);
        ctx.fillStyle = imageStyle.hudColor;
        ctx.fillText(styleConfig.tagline.toUpperCase(), 6, height - 14);

        // Snapshot countdown indicator
        const countDown = Math.max(0, 1 - (now - snapTimeRef.current) / styleConfig.snapshotMs);
        if (countDown < 0.15) {
          // Brief "PING" text before capture
          ctx.textAlign = "center";
          ctx.fillStyle = imageStyle.labelColor;
          ctx.font = "bold 11px monospace";
          ctx.fillText("IMAGING", cx2, 14);
        }

        // Scanlines
        ctx.fillStyle = `rgba(0, 0, 0, ${imageStyle.scanlineAlpha})`;
        for (let y = 0; y < height; y += 3) {
          ctx.fillRect(0, y, width, 1);
        }

        // Low-battery extra noise
        if (state.player.battery < 30) {
          const bc = state.player.battery < 15 ? 25 : 10;
          ctx.fillStyle = `rgba(${imageStyle.tint[0]}, ${imageStyle.tint[1]}, ${imageStyle.tint[2]}, 0.08)`;
          const bs = state.tick * 97;
          for (let i = 0; i < bc; i++) {
            ctx.fillRect(
              Math.floor(hash(bs + i) * width),
              Math.floor(hash(bs + i + 5000) * height),
              2, 2,
            );
          }
        }

        // Corruption
        if (corruption > 15) {
          applyCorruption(ctx, width, height, corruption, state.tick);
        }
      }

      rafRef.current = requestAnimationFrame(render);
    }

    rafRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafRef.current);
  }, [width, height, state, corruption, preset]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        imageRendering: "pixelated",
      }}
    />
  );
}
