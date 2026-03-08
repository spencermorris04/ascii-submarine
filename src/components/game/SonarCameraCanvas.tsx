"use client";

import { useLayoutEffect, useRef } from "react";
import type { GameState, Contact } from "@/lib/game/types";
import { getContactSnapshot, PING_RANGE } from "@/lib/game/engine";
import { terrainSDF3D } from "@/lib/game/terrain";

// ─── Internal render resolution (very low for chunky pixel aesthetic) ────────

const INT_W = 160;
const INT_H = 120;
const FOV_DEG = 90;
const FOV_RAD = (FOV_DEG * Math.PI) / 180;
const VIEW_DIST = PING_RANGE; // 88 units
const SNAP_MS = 2000; // 2 seconds between captures
const MARCH_STEPS = 64;
const MARCH_MIN = 0.4;
const PROJ_K = 1100; // Projection constant for tunnel geometry
const FLOOR_CEIL_STEPS = 12; // Samples along ray for floor/ceiling rendering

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
}

export function SonarCameraCanvas({ state, width, height, corruption }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);
  const snapTimeRef = useRef(0);
  const snapImgRef = useRef<ImageData | null>(null);
  const flashRef = useRef(0);
  const lastTickRef = useRef(-1);
  const tickTimeRef = useRef(performance.now());

  if (state.tick !== lastTickRef.current) {
    lastTickRef.current = state.tick;
    tickTimeRef.current = performance.now();
  }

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

    // ── Snapshot capture ─────────────────────────────────────────────────────
    function capture() {
      buf.fill(0);
      const px = state.player.x;
      const py = state.player.y;
      const hRad = (state.player.heading * Math.PI) / 180;
      const tick = state.tick;

      // ── 1. Raycasting terrain ──────────────────────────────────────────────
      // Each depth band is a fundamentally different environment:
      //   Surface: open ocean, no terrain, light from above
      //   Periscope: seafloor visible below, open water above, distant rock features
      //   Deep: full cave tunnels with floor + ceiling, rock walls
      //   Abyss: crushing tight tunnels, walls close in, claustrophobic
      const depth = state.player.depth;

      // Whether ceiling exists at this depth
      const hasCeiling = depth === "deep" || depth === "abyss";
      // Whether floor exists
      const hasFloor = depth !== "surface";
      // Horizon line (where the "eye level" sits)
      const horizon = Math.floor(INT_H * ({ surface: 0.45, periscope: 0.42, deep: 0.50, abyss: 0.55 }[depth]));
      // Tunnel tightness (how much floor/ceiling close in)
      const tightness = { surface: 0, periscope: 0.15, deep: 0.6, abyss: 1.0 }[depth];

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

        for (let s = 0; s < MARCH_STEPS; s++) {
          const wx = px + rdx * dist;
          const wy = py + rdy * dist;
          const sd = terrainSDF3D(wx, wy, depth);

          if (sd > 0) { hitDist = dist; break; }

          // Collect samples for floor/ceiling (only if this depth has them)
          if ((hasFloor || hasCeiling) && samples.length < FLOOR_CEIL_STEPS) {
            const interval = VIEW_DIST / FLOOR_CEIL_STEPS;
            if (dist >= (samples.length + 1) * interval * 0.5) {
              samples.push({ dist, sdf: sd });
            }
          }

          prevSD = sd;
          const stepSize = Math.max(MARCH_MIN, -sd * 0.9);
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
            if (tunnelR > 40) continue;
            // Tunnel opening scales directly with width — no cap
            // Narrow tunnel (tunnelR=10): small opening, visible floor/ceil
            // Wide area (tunnelR=35): large opening, barely visible
            const openFrac = tunnelR * 0.05;
            const sampX = px + rdx * samp.dist;
            const sampY = py + rdy * samp.dist;
            const heightVar = 0.8 + 0.4 * hash(Math.floor(sampX * 0.08) * 31 + Math.floor(sampY * 0.08) * 53);
            const openH = PROJ_K * openFrac * (1.3 - tightness * 0.7) * heightVar / perpD;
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
              const floorMult = depth === "periscope" ? 0.5 : 1.0;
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
          const proxH = PROJ_K / Math.max(4, perpDist);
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

          const bright = Math.max(0.15, 1.0 - hitDist / VIEW_DIST * 0.75);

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
            buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], bright * (rockLayer + rockGrain + crevice) * edgeDark);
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
          const ambient = { surface: 0.015, periscope: 0.01, deep: 0.005, abyss: 0.003 }[depth];
          for (let row = ceilLine; row <= floorLine; row++) {
            buf[row * INT_W + col] = Math.max(buf[row * INT_W + col], ambient);
          }
        }
      }

      // ── 2. Contacts ───────────────────────────────────────────────────────
      for (const c of state.contacts) {
        if (!c.alive) continue;
        const sn = getContactSnapshot(state, c);
        const monClose = c.type === "monster" && sn.distance < 30;
        const surfVis = (c.type === "boat" || c.type === "destroyer") && (c.revealedTicks > 0 || c.seenByPeriscope);
        const echoVis = c.type === "echo-hunter" && c.revealedTicks > 0;
        const wormVis = c.type === "depth-worm";
        const choirVis = c.type === "the-choir" && sn.distance < 60;
        const mimicVis = c.type === "mimic" && (c.revealedTicks > 0 || sn.visible);
        const decoyVis = c.type === "decoy" && c.alive;

        if (!sn.visible && !monClose && !surfVis && !echoVis && !wormVis && !choirVis && !mimicVis && !decoyVis) continue;
        if (sn.distance > VIEW_DIST) continue;

        const xN = sn.relativeBearing / (FOV_DEG / 2);
        if (Math.abs(xN) > 1.15) continue;

        const sx = Math.round((xN * 0.48 + 0.5) * INT_W);
        const sy = Math.round(INT_H * 0.48);
        const sc = Math.max(0.3, Math.min(3, 25 / Math.max(5, sn.distance)));
        const br = Math.max(0.2, 1 - sn.distance / VIEW_DIST * 0.6);

        drawContact(buf, c, state, sx, sy, sc, br, tick);
      }

      // ── 3. Depth-dependent visual processing ────────────────────────────────
      // Surface: bright, high contrast, slight blue-green tint
      // Periscope: moderate, balanced green
      // Deep: standard sonar green, darker edges
      // Abyss: very dark, heavy noise/grain, pressure distortion
      const depthVis = {
        surface:   { bright: 1.3,  noise: 0.02, dropout: 3,  bands: 0, vignette: 0.15, rTint: 35, gTint: 210, bTint: 80 },
        periscope: { bright: 1.15, noise: 0.03, dropout: 5,  bands: 0, vignette: 0.20, rTint: 28, gTint: 225, bTint: 62 },
        deep:      { bright: 1.05, noise: 0.04, dropout: 8,  bands: 1, vignette: 0.25, rTint: 25, gTint: 230, bTint: 55 },
        abyss:     { bright: 0.85, noise: 0.07, dropout: 15, bands: 2, vignette: 0.35, rTint: 18, gTint: 200, bTint: 40 },
      }[state.player.depth];

      const img = octx.createImageData(INT_W, INT_H);
      const d = img.data;
      const ns = tick * 3571 + 1;

      for (let y = 0; y < INT_H; y++) {
        for (let x = 0; x < INT_W; x++) {
          const idx = y * INT_W + x;
          let b = buf[idx] * depthVis.bright;
          b += BAYER[y & 3][x & 3] * 0.05;
          b += (hash(x + y * INT_W + ns) - 0.5) * depthVis.noise;
          b = Math.max(0, Math.min(1, b));
          b = Math.round(b * 7) / 7;

          const pi = idx * 4;
          d[pi] = Math.round(b * depthVis.rTint);
          d[pi + 1] = Math.round(b * depthVis.gTint);
          d[pi + 2] = Math.round(b * depthVis.bTint);
          d[pi + 3] = 255;
        }
      }

      // Vignette — stronger at depth
      for (let y = 0; y < INT_H; y++) {
        for (let x = 0; x < INT_W; x++) {
          const fx = (x / INT_W - 0.5) * 2;
          const fy = (y / INT_H - 0.5) * 2;
          const v = Math.max(0, 1 - (fx * fx + fy * fy) * depthVis.vignette);
          const pi = (y * INT_W + x) * 4;
          d[pi] = Math.round(d[pi] * v);
          d[pi + 1] = Math.round(d[pi + 1] * v);
          d[pi + 2] = Math.round(d[pi + 2] * v);
        }
      }

      // Scanline shifts — more at depth
      const ds = tick * 1373;
      const scanShifts = state.player.depth === "abyss" ? 4 : state.player.depth === "deep" ? 2 : 1;
      for (let i = 0; i < scanShifts; i++) {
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
      for (let i = 0; i < depthVis.dropout; i++) {
        const dx = Math.floor(hash(ds + i * 7) * INT_W);
        const dy = Math.floor(hash(ds + i * 7 + 500) * INT_H);
        const pi = (dy * INT_W + dx) * 4;
        d[pi] = 0; d[pi + 1] = 0; d[pi + 2] = 0;
      }

      // Static bands — more frequent and wider at depth
      for (let i = 0; i < depthVis.bands; i++) {
        const by = Math.floor(hash(ds + i + 900) * INT_H);
        const bh = 1 + Math.floor(hash(ds + i + 950) * (state.player.depth === "abyss" ? 2 : 1));
        for (let r = by; r < Math.min(INT_H, by + bh); r++) {
          for (let x = 0; x < INT_W; x++) {
            const pi = (r * INT_W + x) * 4;
            const sv = hash(x + r * INT_W + ds) * 0.15;
            d[pi] = Math.round(sv * depthVis.rTint * 0.8);
            d[pi + 1] = Math.round(sv * depthVis.gTint * 0.87);
            d[pi + 2] = Math.round(sv * depthVis.bTint * 0.82);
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
      if (!snapImgRef.current || now - snapTimeRef.current >= SNAP_MS) {
        capture();
        snapTimeRef.current = now;
        flashRef.current = 1.0; // Full white exposure on new capture
      }

      if (snapImgRef.current) {
        // Draw snapshot to offscreen
        octx.putImageData(snapImgRef.current, 0, 0);

        // Inter-frame noise (increases as snapshot ages — kept subtle)
        const age = now - snapTimeRef.current;
        const decay = Math.min(1, age / SNAP_MS);
        const noiseCount = Math.floor(decay * 25);
        const fn = (now * 17) >>> 0;

        // Bright noise specks
        octx.fillStyle = "rgba(0, 255, 60, 0.06)";
        for (let i = 0; i < noiseCount; i++) {
          const nx = Math.floor(hash(fn + i) * INT_W);
          const ny = Math.floor(hash(fn + i + 10000) * INT_H);
          octx.fillRect(nx, ny, 1, 1);
        }
        // Dark noise specks
        octx.fillStyle = "rgba(0, 0, 0, 0.12)";
        for (let i = 0; i < Math.floor(noiseCount / 2); i++) {
          const nx = Math.floor(hash(fn + i + 20000) * INT_W);
          const ny = Math.floor(hash(fn + i + 30000) * INT_H);
          octx.fillRect(nx, ny, 1, 1);
        }

        // Scale to display canvas
        ctx.fillStyle = "#020806";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(off, 0, 0, width, height);

        // Exposure effect — starts white-hot, dims over ~700ms to reveal image
        // Simulates sonar pulse illumination then chemical/phosphor development
        if (flashRef.current > 0) {
          const EXPOSURE_MS = 700;
          const exposureT = Math.min(1, age / EXPOSURE_MS);
          // Ease-out curve: fast initial reveal, slow final settle
          const exposureCurve = 1 - (1 - exposureT) * (1 - exposureT);
          const whiteAlpha = (1 - exposureCurve) * 0.92;

          if (whiteAlpha > 0.01) {
            // White overexposure layer
            ctx.fillStyle = `rgba(220, 255, 240, ${whiteAlpha.toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }

          if (exposureT >= 1) flashRef.current = 0;
        }

        // Center crosshair
        const cx2 = Math.round(width / 2);
        const cy2 = Math.round(height / 2);
        ctx.strokeStyle = "rgba(0, 255, 60, 0.3)";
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
        ctx.fillStyle = "rgba(0, 255, 60, 0.25)";
        const hdg = Math.round(state.player.heading);
        ctx.fillText(`${String((hdg - 45 + 360) % 360).padStart(3, "0")}°`, Math.round(width * 0.08), height - 6);
        ctx.fillText(`${String(hdg).padStart(3, "0")}°`, cx2, height - 6);
        ctx.fillText(`${String((hdg + 45) % 360).padStart(3, "0")}°`, Math.round(width * 0.92), height - 6);

        // Snapshot countdown indicator
        const countDown = Math.max(0, 1 - (now - snapTimeRef.current) / SNAP_MS);
        if (countDown < 0.15) {
          // Brief "PING" text before capture
          ctx.fillStyle = `rgba(120, 255, 180, ${(0.5 - countDown * 3).toFixed(2)})`;
          ctx.font = "bold 11px monospace";
          ctx.fillText("IMAGING", cx2, 14);
        }

        // Scanlines
        ctx.fillStyle = "rgba(0, 0, 0, 0.09)";
        for (let y = 0; y < height; y += 3) {
          ctx.fillRect(0, y, width, 1);
        }

        // Low-battery extra noise
        if (state.player.battery < 30) {
          const bc = state.player.battery < 15 ? 25 : 10;
          ctx.fillStyle = "rgba(0, 255, 60, 0.06)";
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
  }, [width, height, state, corruption]);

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
