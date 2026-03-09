"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { Contact, GameState } from "@/lib/game/types";
import {
  getContactSnapshot,
  PING_RANGE,
  TORPEDO_RANGE,
} from "@/lib/game/engine";
import { terrainSDF3D } from "@/lib/game/terrain";

// ─── Constants ──────────────────────────────────────────────────────────────────

const SWEEP_DEG_PER_TICK = 7.5;
const SWEEP_TRAIL_DEG = 32;
const TICK_MS = 280;
const SNAP = 2; // pixel grid size — all positions snap to this

// ─── Phosphor palette ───────────────────────────────────────────────────────────

const COL_BG = "#020806";
const COL_RING = "rgba(0, 255, 60, 0.14)";
const COL_RING_OUTER = "rgba(0, 255, 60, 0.22)";
const COL_SWEEP = "rgba(92, 255, 192, 0.45)";
const COL_GLOW = "rgba(92, 255, 192, 0.5)";
const COL_CONTACT = "rgba(140, 255, 183, 0.9)";
const COL_CONTACT_ALERT = "rgba(255, 200, 80, 0.9)";
const COL_CONTACT_DANGER = "rgba(255, 100, 80, 0.9)";
const COL_MONSTER = "rgba(180, 120, 255, 0.85)";
const COL_TERRAIN_WALL = "rgba(0, 255, 60, 0.08)";
const COL_PING = "rgba(140, 255, 200, 0.7)";
const COL_PLAYER = "rgba(200, 255, 220, 0.95)";
const COL_LABEL = "rgba(92, 255, 192, 0.7)";
const COL_TARGET_LOCK = "rgba(255, 220, 80, 0.9)";
const COL_TARGET_TRACK = "rgba(255, 220, 80, 0.5)";
const COL_TORPEDO = "rgba(255, 120, 60, 0.95)";
const COL_TORPEDO_TRAIL = "rgba(255, 100, 40, 0.3)";
const COL_INCOMING = "rgba(255, 60, 60, 0.95)";
const COL_INCOMING_TRAIL = "rgba(255, 60, 60, 0.3)";
const COL_DC = "rgba(255, 180, 80, 0.9)";
const COL_DC_OUTER = "rgba(255, 180, 80, 0.4)";
const COL_RANGE_RING = "rgba(255, 220, 80, 0.12)";
const COL_LOCK_GAIN = "rgba(80, 255, 120, 0.7)";
const COL_LOCK_LOSE = "rgba(255, 80, 60, 0.7)";

// ─── Grid snapping ──────────────────────────────────────────────────────────────

function snap(v: number): number {
  return Math.round(v / SNAP) * SNAP;
}

// ─── Silhouette path definitions ────────────────────────────────────────────────
// Intentionally angular/low-poly — no smooth curves, sharp vertices.
// Defined in local coords (pixels), centered at (0,0), pointing "up" (heading=0).

type PathDef = number[][]; // array of [x, y] points (closed polygon)

// Submarine — angular cigar with conning tower notch
const PATH_SUB: PathDef = [
  [0, -12], [3, -8], [4, -4], [4, 4], [3, 6],
  [4, 7], [4, 10], [2, 10], [-2, 10], [-4, 10],
  [-4, 7], [-3, 6], [-4, 4], [-4, -4], [-3, -8],
];
const PATH_SUB_TOWER: PathDef = [
  [-2, -2], [2, -2], [2, 2], [-2, 2],
];

// Destroyer — wide angular warship
const PATH_DESTROYER: PathDef = [
  [0, -16], [4, -12], [6, -6], [7, 0], [7, 6],
  [6, 10], [4, 14], [0, 16], [-4, 14], [-6, 10],
  [-7, 6], [-7, 0], [-6, -6], [-4, -12],
];
const PATH_DEST_SUPER: PathDef = [
  [-3, -6], [3, -6], [4, 0], [3, 6], [-3, 6], [-4, 0],
];

// Boat — blocky rounded hull
const PATH_BOAT: PathDef = [
  [0, -10], [4, -8], [6, -4], [7, 0], [6, 6],
  [4, 10], [0, 10], [-4, 10], [-6, 6], [-7, 0], [-6, -4], [-4, -8],
];
const PATH_BOAT_CABIN: PathDef = [
  [-3, -4], [3, -4], [3, 2], [-3, 2],
];

// Obstacle — jagged rocky mass
const PATH_OBSTACLE: PathDef = [
  [0, -8], [4, -6], [7, -2], [8, 3], [6, 6],
  [2, 8], [-2, 8], [-6, 6], [-8, 2], [-6, -4], [-2, -8],
];

// Echo-hunter — angular predator chevron
const PATH_ECHO: PathDef = [
  [0, -14], [6, -4], [8, 2], [6, 8], [2, 6],
  [0, 10], [-2, 6], [-6, 8], [-8, 2], [-6, -4],
];

// Depth-worm — elongated segmented body (angular zigzag)
const PATH_WORM: PathDef = [
  [0, -18], [3, -14], [4, -8], [3, -2], [4, 4],
  [3, 10], [2, 16], [0, 18], [-2, 16], [-3, 10],
  [-4, 4], [-3, -2], [-4, -8], [-3, -14],
];

// The-choir — multi-lobed irregular shape
const PATH_CHOIR: PathDef = [
  [0, -10], [4, -8], [8, -2], [6, 2], [8, 6],
  [4, 10], [0, 8], [-4, 10], [-8, 6], [-6, 2],
  [-8, -2], [-4, -8],
];

// Decoy — octagon
const PATH_DECOY: PathDef = [
  [3, -4], [4, 0], [3, 4], [0, 5], [-3, 4], [-4, 0], [-3, -4], [0, -5],
];

// Mimic revealed — wobbly jagged form
const PATH_MIMIC: PathDef = [
  [0, -10], [6, -6], [6, 0], [4, 4], [6, 8],
  [2, 10], [-2, 10], [-6, 8], [-4, 4], [-6, 0], [-6, -6],
];

// Monster (approaching) — lumpy blob
const PATH_MON_APPROACH: PathDef = [
  [0, -10], [4, -8], [8, -2], [6, 4], [4, 8],
  [0, 10], [-4, 8], [-6, 4], [-8, -2], [-4, -8],
];

// Monster (striking) — massive irregular blob
const PATH_MON_STRIKE: PathDef = [
  [0, -14], [6, -12], [10, -6], [12, 0], [10, 8],
  [6, 12], [0, 14], [-6, 12], [-10, 8], [-12, 0],
  [-10, -6], [-6, -12],
];

// Frigate — narrow fast warship with towed array line
const PATH_FRIGATE: PathDef = [
  [0, -14], [3, -10], [5, -4], [5, 2], [4, 8],
  [2, 12], [0, 14], [-2, 12], [-4, 8], [-5, 2],
  [-5, -4], [-3, -10],
];
const PATH_FRIGATE_ARRAY: PathDef = [
  [0, 14], [0, 24], // towed array line (drawn as line, not filled)
];

// Hunter-killer — destroyer with helicopter pad on stern
const PATH_HK: PathDef = [
  [0, -16], [5, -12], [7, -4], [7, 4], [6, 10],
  [4, 14], [0, 16], [-4, 14], [-6, 10], [-7, 4],
  [-7, -4], [-5, -12],
];
const PATH_HK_PAD: PathDef = [
  [-3, 8], [3, 8], [3, 14], [-3, 14],
];

// Ambush sub — angular pointed submarine
const PATH_AMBUSH: PathDef = [
  [0, -14], [3, -10], [4, -4], [4, 4], [3, 8],
  [1, 10], [-1, 10], [-3, 8], [-4, 4], [-4, -4], [-3, -10],
];

// Noisemaker sub — submarine with trailing countermeasure
const PATH_NMSUB: PathDef = [
  [0, -12], [3, -8], [4, -4], [4, 4], [3, 8],
  [2, 10], [-2, 10], [-3, 8], [-4, 4], [-4, -4], [-3, -8],
];

// Barnacle swarm — cluster of small circles (represented as jagged blob)
const PATH_BARNACLE: PathDef = [
  [0, -6], [3, -5], [5, -2], [6, 1], [5, 4],
  [3, 6], [0, 7], [-3, 6], [-5, 4], [-6, 1], [-5, -2], [-3, -5],
];

// Leviathan — MASSIVE elongated shape (3x normal size)
const PATH_LEVIATHAN: PathDef = [
  [0, -36], [8, -30], [12, -20], [14, -8], [14, 8],
  [12, 20], [8, 30], [0, 36], [-8, 30], [-12, 20],
  [-14, 8], [-14, -8], [-12, -20], [-8, -30],
];
const PATH_LEVIATHAN_EYE: PathDef = [
  [4, -12], [8, -10], [8, -6], [4, -8],
];
const PATH_LEVIATHAN_EYE2: PathDef = [
  [-4, -12], [-8, -10], [-8, -6], [-4, -8],
];

// Sonobuoy — small pulsing diamond
const PATH_SONOBUOY: PathDef = [
  [0, -4], [3, 0], [0, 4], [-3, 0],
];

// Knuckle — turbulence swirl markers
const PATH_KNUCKLE: PathDef = [
  [0, -6], [4, -2], [2, 2], [6, 4],
  [0, 6], [-4, 2], [-2, -2], [-6, -4],
];

// ─── Drawing helpers ────────────────────────────────────────────────────────────

/** Draw a polygon path using lineTo (angular, no curves) */
function drawPath(ctx: CanvasRenderingContext2D, path: PathDef) {
  ctx.beginPath();
  ctx.moveTo(snap(path[0][0]), snap(path[0][1]));
  for (let i = 1; i < path.length; i++) {
    ctx.lineTo(snap(path[i][0]), snap(path[i][1]));
  }
  ctx.closePath();
}

/** Draw a dashed circle as line segments (jagged, not smooth) */
function drawDashedRing(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, r: number,
  segments: number, dashRatio: number,
) {
  const step = (Math.PI * 2) / segments;
  for (let i = 0; i < segments; i++) {
    const a0 = i * step;
    const a1 = a0 + step * dashRatio;
    ctx.beginPath();
    ctx.moveTo(snap(cx + Math.cos(a0) * r), snap(cy + Math.sin(a0) * r));
    // Use 2-3 line segments per dash (angular approximation, not arc)
    const subSteps = 3;
    for (let j = 1; j <= subSteps; j++) {
      const a = a0 + (a1 - a0) * (j / subSteps);
      ctx.lineTo(snap(cx + Math.cos(a) * r), snap(cy + Math.sin(a) * r));
    }
    ctx.stroke();
  }
}

function drawSilhouette(
  ctx: CanvasRenderingContext2D,
  path: PathDef,
  x: number,
  y: number,
  rotation: number,
  fillColor: string,
  scale: number = 1,
  extraPaths?: PathDef[],
  extraColor?: string,
) {
  ctx.save();
  ctx.translate(snap(x), snap(y));
  ctx.rotate(rotation);
  ctx.scale(scale, scale);

  ctx.shadowColor = fillColor;
  ctx.shadowBlur = 6;

  // Fill + hard stroke outline for that jagged CRT look
  ctx.fillStyle = fillColor;
  drawPath(ctx, path);
  ctx.fill();
  ctx.strokeStyle = fillColor;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (extraPaths) {
    ctx.shadowBlur = 0;
    ctx.fillStyle = extraColor ?? fillColor;
    for (const ep of extraPaths) {
      drawPath(ctx, ep);
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string = COL_LABEL,
) {
  ctx.save();
  ctx.font = "bold 9px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 3;
  ctx.fillText(text, snap(x), snap(y));
  ctx.restore();
}

// ─── Main component ─────────────────────────────────────────────────────────────

interface RadarCanvasProps {
  state: GameState;
  width: number;
  height: number;
  corruption: number;
}

export function RadarCanvas({ state, width, height, corruption }: RadarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafIdRef = useRef<number>(0);
  const lastTickRef = useRef<number>(-1);
  const tickTimeRef = useRef<number>(0);
  const terrainCacheRef = useRef<{
    canvas: OffscreenCanvas | null;
    px: number;
    py: number;
    heading: number;
    depth: string;
    w: number;
    h: number;
  }>({ canvas: null, px: NaN, py: NaN, heading: NaN, depth: "", w: 0, h: 0 });

  // Track tick transitions for smooth sweep interpolation
  useEffect(() => {
    lastTickRef.current = state.tick;
    tickTimeRef.current = performance.now();
  }, [state.tick]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width < 1 || height < 1) return;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // Kill anti-aliasing for that hard pixelated look
    ctx.imageSmoothingEnabled = false;

    function render() {
      if (!ctx) return;

      const w = width;
      const h = height;
      const cxPx = snap(w / 2);
      const cyPx = snap(h / 2);
      const displayR = snap(Math.min(cxPx, cyPx) * 0.88);
      const worldScale = displayR / PING_RANGE;

      // ── Background ────────────────────────────────────────────────────────
      ctx.fillStyle = COL_BG;
      ctx.fillRect(0, 0, w, h);

      // Clip to radar disc (angular polygon approximation — 48 sides)
      ctx.save();
      ctx.beginPath();
      const discSides = 48;
      for (let i = 0; i <= discSides; i++) {
        const a = (i / discSides) * Math.PI * 2;
        const px = snap(cxPx + Math.cos(a) * (displayR + 2));
        const py = snap(cyPx + Math.sin(a) * (displayR + 2));
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.clip();

      const headingRad = (state.player.heading * Math.PI) / 180;

      // ── Layer 1: Terrain ──────────────────────────────────────────────────
      renderTerrain(ctx, state, w, h, cxPx, cyPx, displayR, worldScale, headingRad);

      // ── Layer 2: Range rings (dashed segments, not smooth arcs) ──────────
      ctx.lineWidth = 1;
      const ringFracs = [0.33, 0.66, 1.0];
      for (let i = 0; i < ringFracs.length; i++) {
        const r = snap(ringFracs[i] * displayR);
        ctx.strokeStyle = i === 2 ? COL_RING_OUTER : COL_RING;
        drawDashedRing(ctx, cxPx, cyPx, r, 36, 0.6);
      }

      // ── Layer 3: Sweep line (tick-locked, no free-running interpolation) ─
      // Use ref-tracked tick timestamp for smooth-but-stable interpolation
      const now = performance.now();
      const tickFrac = Math.min(1, (now - tickTimeRef.current) / TICK_MS);
      const sweepDeg = ((state.tick + tickFrac) * SWEEP_DEG_PER_TICK) % 360;
      const sweepRad = ((sweepDeg - 90) * Math.PI) / 180;

      // Phosphor trail — 8 fading lines (less than before, coarser)
      for (let i = 0; i < 8; i++) {
        const frac = i / 8;
        const trailDeg = sweepDeg - frac * SWEEP_TRAIL_DEG;
        const trailRad = ((trailDeg - 90) * Math.PI) / 180;
        const alpha = 0.22 * (1 - frac);
        ctx.strokeStyle = `rgba(92, 255, 192, ${alpha})`;
        ctx.lineWidth = 2 - frac;
        ctx.beginPath();
        ctx.moveTo(cxPx, cyPx);
        ctx.lineTo(
          snap(cxPx + Math.cos(trailRad) * displayR),
          snap(cyPx + Math.sin(trailRad) * displayR),
        );
        ctx.stroke();
      }

      // Sweep head
      ctx.strokeStyle = COL_SWEEP;
      ctx.lineWidth = 2;
      ctx.shadowColor = COL_GLOW;
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.moveTo(cxPx, cyPx);
      ctx.lineTo(
        snap(cxPx + Math.cos(sweepRad) * displayR),
        snap(cyPx + Math.sin(sweepRad) * displayR),
      );
      ctx.stroke();
      ctx.shadowBlur = 0;

      // ── Layer 4: Ping flash ───────────────────────────────────────────────
      if (state.pingFlash > 0) {
        const pingR = snap((state.pingFlash / 8) * displayR);
        const pingAlpha = state.pingFlash / 8;
        ctx.strokeStyle = COL_PING;
        ctx.lineWidth = 2;
        ctx.shadowColor = COL_PING;
        ctx.shadowBlur = 10 * pingAlpha;
        ctx.globalAlpha = pingAlpha;
        // Dashed ring for ping too
        drawDashedRing(ctx, cxPx, cyPx, pingR, 24, 0.7);
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
      }

      // ── Layer 5: Low-battery noise ────────────────────────────────────────
      if (state.player.battery < 30) {
        const count = state.player.battery < 15 ? 40 : 16;
        const seed = (state.tick * 7 + state.seed) >>> 0;
        ctx.fillStyle = "rgba(92, 255, 192, 0.15)";
        for (let i = 0; i < count; i++) {
          const nx = ((seed * (i * 2 + 1) * 2654435769) >>> 0) / 4294967296;
          const ny = ((seed * (i * 2 + 3) * 2246822519) >>> 0) / 4294967296;
          const px = snap(nx * w);
          const py = snap(ny * h);
          if (Math.hypot(px - cxPx, py - cyPx) < displayR) {
            ctx.fillRect(px, py, SNAP, SNAP);
          }
        }
      }

      // ── Layer 5b: Torpedo range ring (shown when target locked) ──────────
      if (state.targetId) {
        const torpR = snap(TORPEDO_RANGE * worldScale);
        ctx.strokeStyle = COL_RANGE_RING;
        ctx.lineWidth = 1;
        drawDashedRing(ctx, cxPx, cyPx, torpR, 24, 0.5);
        // Label
        ctx.save();
        ctx.font = "bold 8px monospace";
        ctx.fillStyle = "rgba(255, 220, 80, 0.25)";
        ctx.textAlign = "center";
        ctx.fillText("TORP RNG", cxPx, cyPx - torpR - 4);
        ctx.restore();
      }

      // ── Layer 5c: Environmental features ──────────────────────────────────
      renderEnvironmentalFeatures(ctx, state, cxPx, cyPx, displayR, worldScale);

      // ── Layer 6: Contacts ─────────────────────────────────────────────────
      renderContacts(ctx, state, cxPx, cyPx, displayR, worldScale);

      // ── Layer 6b: Torpedo trails ──────────────────────────────────────────
      renderTorpedoTrails(ctx, state, cxPx, cyPx, worldScale, tickFrac);

      // ── Layer 6c: Incoming torpedoes & depth charges ────────────────────
      renderIncomingTorpedoes(ctx, state, cxPx, cyPx, worldScale, tickFrac);
      renderDepthCharges(ctx, state, cxPx, cyPx, worldScale, tickFrac);

      // ── Layer 7: Player marker ────────────────────────────────────────────
      const hdgLen = snap(displayR * 0.18);
      ctx.strokeStyle = COL_PLAYER;
      ctx.lineWidth = 2;
      ctx.shadowColor = COL_PLAYER;
      ctx.shadowBlur = 3;
      // Heading line (always points up in heading-up display)
      ctx.beginPath();
      ctx.moveTo(cxPx, cyPx);
      ctx.lineTo(cxPx, cyPx - hdgLen);
      ctx.stroke();
      // Arrow tip (angular)
      ctx.beginPath();
      ctx.moveTo(cxPx, cyPx - hdgLen);
      ctx.lineTo(cxPx - 4, cyPx - hdgLen + 8);
      ctx.lineTo(cxPx + 4, cyPx - hdgLen + 8);
      ctx.closePath();
      ctx.fillStyle = COL_PLAYER;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Crosshair
      ctx.strokeStyle = COL_PLAYER;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cxPx - 6, cyPx); ctx.lineTo(cxPx - 2, cyPx);
      ctx.moveTo(cxPx + 2, cyPx); ctx.lineTo(cxPx + 6, cyPx);
      ctx.moveTo(cxPx, cyPx - 6); ctx.lineTo(cxPx, cyPx - 2);
      ctx.moveTo(cxPx, cyPx + 2); ctx.lineTo(cxPx, cyPx + 6);
      ctx.stroke();

      ctx.restore(); // un-clip

      // ── Layer 8: Bearing labels ───────────────────────────────────────────
      const labels: [number, string][] = [
        [0, "FWD"], [90, "STB"], [180, "AFT"], [270, "PRT"],
      ];
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = COL_LABEL;
      ctx.shadowColor = COL_GLOW;
      ctx.shadowBlur = 2;
      for (const [relBrg, label] of labels) {
        const rad = ((relBrg - 90) * Math.PI) / 180;
        ctx.fillText(
          label,
          snap(cxPx + Math.cos(rad) * (displayR + 14)),
          snap(cyPx + Math.sin(rad) * (displayR + 14)),
        );
      }
      ctx.shadowBlur = 0;

      // ── Disc border (segmented polygon) ───────────────────────────────────
      ctx.strokeStyle = COL_RING_OUTER;
      ctx.lineWidth = 1;
      drawDashedRing(ctx, cxPx, cyPx, displayR, 48, 0.8);

      // ── Scanline overlay (horizontal lines for CRT feel) ──────────────────
      ctx.fillStyle = "rgba(0, 0, 0, 0.08)";
      for (let y = 0; y < h; y += 3) {
        ctx.fillRect(0, y, w, 1);
      }

      // ── Layer 9: Corruption ───────────────────────────────────────────────
      if (corruption > 15) {
        applyCorruption(ctx, w, h, corruption, state.tick);
      }

      rafIdRef.current = requestAnimationFrame(render);
    }

    // ── Terrain rendering (cached, coarse grid) ─────────────────────────────
    function renderTerrain(
      ctx: CanvasRenderingContext2D,
      st: GameState,
      w: number, h: number,
      cxPx: number, cyPx: number,
      displayR: number, wScale: number, headRad: number,
    ) {
      const cache = terrainCacheRef.current;
      const pMoved = Math.hypot(st.player.x - cache.px, st.player.y - cache.py) > 2;
      const hChanged = Math.abs(st.player.heading - cache.heading) > 2;
      const sizeChanged = cache.w !== w || cache.h !== h;
      const depthChanged = cache.depth !== st.player.depth;

      if (!cache.canvas || pMoved || hChanged || sizeChanged || depthChanged) {
        const offscreen = cache.canvas && !sizeChanged
          ? cache.canvas
          : new OffscreenCanvas(w, h);
        const octx = offscreen.getContext("2d")!;
        octx.clearRect(0, 0, w, h);

        const invCos = -Math.sin(headRad);
        const invSin = Math.cos(headRad);
        const depth = st.player.depth;

        // Coarse grid — step=4 for blocky terrain rendering
        const step = 4;
        for (let sy = 0; sy < h; sy += step) {
          for (let sx = 0; sx < w; sx += step) {
            const dx = (sx - cxPx) / wScale;
            const dy = (sy - cyPx) / wScale;
            if (Math.hypot(dx, dy) > PING_RANGE * 1.05) continue;

            const wx = st.player.x + dx * invCos - dy * invSin;
            const wy = st.player.y + dx * invSin + dy * invCos;
            const sd = terrainSDF3D(wx, wy, depth);

            if (sd > 0) {
              if (sd < 6) {
                const edgeAlpha = Math.max(0, 1 - sd / 6) * 0.4;
                octx.fillStyle = `rgba(0, 255, 60, ${edgeAlpha.toFixed(2)})`;
              } else if (sd < 18) {
                octx.fillStyle = COL_TERRAIN_WALL;
              } else {
                octx.fillStyle = "rgba(0, 255, 60, 0.02)";
              }
              octx.fillRect(sx, sy, step, step);
            }
          }
        }

        terrainCacheRef.current = {
          canvas: offscreen, px: st.player.x, py: st.player.y,
          heading: st.player.heading, depth, w, h,
        };
      }

      ctx.drawImage(terrainCacheRef.current.canvas!, 0, 0);
    }

    // ── Contact rendering ───────────────────────────────────────────────────
    function renderEnvironmentalFeatures(
      ctx: CanvasRenderingContext2D,
      st: GameState,
      cxPx: number, cyPx: number,
      displayR: number, wScale: number,
    ) {
      const headingRad = (st.player.heading * Math.PI) / 180;

      // Helper: world coords to screen coords (relative to player, rotated by heading)
      function worldToScreen(wx: number, wy: number): { sx: number; sy: number; inRange: boolean } {
        const dx = wx - st.player.x;
        const dy = wy - st.player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > PING_RANGE * 1.2) return { sx: 0, sy: 0, inRange: false };
        const worldAngle = Math.atan2(dy, dx);
        const relAngle = worldAngle - headingRad + Math.PI / 2;
        const screenDist = dist * wScale;
        return {
          sx: snap(cxPx + Math.sin(relAngle) * screenDist),
          sy: snap(cyPx - Math.cos(relAngle) * screenDist),
          inRange: true,
        };
      }

      // ── Thermal vents — pulsing noise circles ──
      for (const vent of st.thermalVents) {
        if (vent.depth !== st.player.depth) continue;
        const { sx, sy, inRange } = worldToScreen(vent.x, vent.y);
        if (!inRange) continue;
        const ventR = snap(vent.radius * wScale);
        const pulse = 0.15 + 0.08 * Math.sin(st.tick * 0.12);
        ctx.strokeStyle = `rgba(255, 160, 60, ${pulse})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        drawDashedRing(ctx, sx, sy, ventR, 16, 0.6);
        ctx.setLineDash([]);
        // Heat shimmer dots
        ctx.fillStyle = `rgba(255, 120, 40, ${(pulse * 0.6).toFixed(2)})`;
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + st.tick * 0.04;
          const r = ventR * 0.5;
          ctx.fillRect(snap(sx + Math.cos(a) * r), snap(sy + Math.sin(a) * r), SNAP, SNAP);
        }
        // Label
        ctx.save();
        ctx.font = "bold 7px monospace";
        ctx.fillStyle = "rgba(255, 160, 60, 0.4)";
        ctx.textAlign = "center";
        ctx.fillText("VENT", sx, sy + ventR + 10);
        ctx.restore();
      }

      // ── Collapse walls — marked wall sections ──
      for (const wall of st.collapseWalls) {
        if (wall.depth !== st.player.depth) continue;
        const { sx, sy, inRange } = worldToScreen(wall.x, wall.y);
        if (!inRange) continue;
        const wallR = snap(wall.radius * wScale);
        if (wall.collapsed) {
          // Collapsed: solid block
          ctx.fillStyle = "rgba(255, 60, 60, 0.2)";
          ctx.fillRect(sx - wallR / 2, sy - wallR / 2, wallR, wallR);
          ctx.strokeStyle = "rgba(255, 60, 60, 0.4)";
          ctx.lineWidth = 1;
          ctx.strokeRect(sx - wallR / 2, sy - wallR / 2, wallR, wallR);
        } else {
          // Intact but weak: dashed X marker
          ctx.strokeStyle = "rgba(255, 200, 60, 0.3)";
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(sx - 4, sy - 4); ctx.lineTo(sx + 4, sy + 4);
          ctx.moveTo(sx + 4, sy - 4); ctx.lineTo(sx - 4, sy + 4);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // ── Sonobuoys — pulsing diamonds ──
      for (const sb of st.sonobuoys) {
        const { sx, sy, inRange } = worldToScreen(sb.x, sb.y);
        if (!inRange) continue;
        const pulse = 0.5 + 0.4 * Math.sin(st.tick * 0.5 + sb.x * 0.1);
        const sbCol = `rgba(255, 200, 80, ${pulse.toFixed(2)})`;
        ctx.save();
        ctx.translate(sx, sy);
        drawPath(ctx, PATH_SONOBUOY);
        ctx.strokeStyle = sbCol;
        ctx.lineWidth = 1;
        ctx.stroke();
        // Ping ring
        const ringR = snap(4 + (st.tick % 8) * 0.8);
        ctx.strokeStyle = `rgba(255, 200, 80, ${(0.3 * (1 - (st.tick % 8) / 8)).toFixed(2)})`;
        drawDashedRing(ctx, 0, 0, ringR, 8, 0.6);
        ctx.restore();
      }

      // ── Knuckles — turbulence swirls ──
      for (const k of st.knuckles) {
        if (k.depth !== st.player.depth) continue;
        const { sx, sy, inRange } = worldToScreen(k.x, k.y);
        if (!inRange) continue;
        const fade = k.ticksRemaining / 10;
        const kCol = `rgba(92, 255, 192, ${(fade * 0.5).toFixed(2)})`;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(st.tick * 0.1);
        drawPath(ctx, PATH_KNUCKLE);
        ctx.strokeStyle = kCol;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        // Label
        ctx.save();
        ctx.font = "bold 6px monospace";
        ctx.fillStyle = `rgba(92, 255, 192, ${(fade * 0.3).toFixed(2)})`;
        ctx.textAlign = "center";
        ctx.fillText("KNK", sx, sy + 10);
        ctx.restore();
      }

      // ── Noise clouds — fuzzy circular regions ──
      for (const nc of st.noiseClouds) {
        const { sx, sy, inRange } = worldToScreen(nc.x, nc.y);
        if (!inRange) continue;
        const ncR = snap(nc.radius * wScale);
        const fade = nc.ticksRemaining / 15;
        ctx.fillStyle = `rgba(255, 255, 200, ${(fade * 0.08).toFixed(2)})`;
        ctx.beginPath();
        for (let i = 0; i <= 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const jitter = 1 + 0.15 * Math.sin(st.tick * 0.3 + i);
          const px = snap(sx + Math.cos(a) * ncR * jitter);
          const py = snap(sy + Math.sin(a) * ncR * jitter);
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.fill();
        // Static noise dots inside
        ctx.fillStyle = `rgba(255, 255, 200, ${(fade * 0.15).toFixed(2)})`;
        const seed = (st.tick * 13 + nc.x * 7) >>> 0;
        for (let i = 0; i < 12; i++) {
          const nx = ((seed * (i * 2 + 1) * 2654435769) >>> 0) / 4294967296;
          const ny = ((seed * (i * 2 + 3) * 2246822519) >>> 0) / 4294967296;
          const px = snap(sx + (nx - 0.5) * ncR * 2);
          const py = snap(sy + (ny - 0.5) * ncR * 2);
          if (Math.hypot(px - sx, py - sy) < ncR) {
            ctx.fillRect(px, py, SNAP, SNAP);
          }
        }
      }
    }

    function renderContacts(
      ctx: CanvasRenderingContext2D,
      st: GameState,
      cxPx: number, cyPx: number,
      displayR: number, wScale: number,
    ) {
      for (const contact of st.contacts) {
        if (!contact.alive) continue;

        const snapshot = getContactSnapshot(st, contact);
        const fadedEcho = contact.revealedTicks > 0 && contact.revealedTicks < 4;
        const monsterClose = contact.type === "monster" && snapshot.distance < 25;
        const surfaceVisible = (contact.type === "boat" || contact.type === "destroyer" ||
          contact.type === "frigate" || contact.type === "hunter-killer") &&
          (contact.revealedTicks > 0 || contact.seenByPeriscope);
        const echoHunterVisible = contact.type === "echo-hunter" && contact.revealedTicks > 0;
        const depthWormVisible = contact.type === "depth-worm";
        const choirVisible = contact.type === "the-choir" && snapshot.distance < 60;
        const mimicVisible = contact.type === "mimic" && (contact.revealedTicks > 0 || snapshot.visible);
        const decoyVisible = contact.type === "decoy" && contact.alive;
        const leviathanVisible = contact.type === "leviathan" && snapshot.distance < PING_RANGE * 1.5;
        const barnacleVisible = contact.type === "barnacle-swarm" && snapshot.distance < 30;
        const ambushVisible = contact.type === "ambush-sub" && (contact.ambushRevealed || contact.revealedTicks > 0);
        const noisemakerVisible = contact.type === "noisemaker-sub" && (contact.revealedTicks > 0 || snapshot.visible);

        if (!snapshot.visible && !fadedEcho && !monsterClose && !surfaceVisible &&
          !echoHunterVisible && !depthWormVisible && !choirVisible && !mimicVisible && !decoyVisible &&
          !leviathanVisible && !barnacleVisible && !ambushVisible && !noisemakerVisible) continue;

        const plotDist = Math.min(snapshot.distance, PING_RANGE * 0.98);
        const relBrgRad = ((snapshot.relativeBearing - 90) * Math.PI) / 180;
        const screenR = plotDist * wScale;
        const sx = snap(cxPx + Math.cos(relBrgRad) * screenR);
        const sy = snap(cyPx + Math.sin(relBrgRad) * screenR);

        const contactHeadingRad = ((contact.heading - st.player.heading) * Math.PI) / 180;

        // Fading echo — angular ring of dots
        if (fadedEcho && !snapshot.visible) {
          const echoAlpha = 0.15 * (1 - contact.revealedTicks / 4);
          ctx.fillStyle = `rgba(92, 255, 192, ${echoAlpha})`;
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            ctx.fillRect(snap(sx + Math.cos(a) * 10), snap(sy + Math.sin(a) * 10), SNAP, SNAP);
          }
          continue;
        }

        drawContactSilhouette(ctx, contact, st, sx, sy, contactHeadingRad);

        if (contact.id === st.targetId) {
          drawTargetBrackets(ctx, sx, sy, st.lockProgress, st.tick, st);
        }
      }
    }

    function drawContactSilhouette(
      ctx: CanvasRenderingContext2D,
      contact: Contact,
      st: GameState,
      x: number, y: number,
      headingRad: number,
    ) {
      switch (contact.type) {
        case "submarine": {
          const col = contact.aiState === "attack" || contact.aiState === "firing-solution"
            ? COL_CONTACT_DANGER : contact.aiState === "track" ? COL_CONTACT_ALERT : COL_CONTACT;
          const label = contact.aiState === "attack" ? "E" : contact.aiState === "firing-solution" ? "!" : contact.aiState === "track" ? "S" : "s";
          drawSilhouette(ctx, PATH_SUB, x, y, headingRad, col, 1, [PATH_SUB_TOWER], brighten(col, 0.3));
          drawLabel(ctx, label, x, y + 16, col);
          break;
        }
        case "destroyer": {
          const col = contact.aiState === "attack" ? COL_CONTACT_DANGER : COL_CONTACT_ALERT;
          drawSilhouette(ctx, PATH_DESTROYER, x, y, headingRad, col, 1, [PATH_DEST_SUPER], brighten(col, 0.2));
          drawLabel(ctx, "DD", x, y + 20, col);
          break;
        }
        case "boat": {
          drawSilhouette(ctx, PATH_BOAT, x, y, headingRad, COL_CONTACT, 1, [PATH_BOAT_CABIN], brighten(COL_CONTACT, 0.3));
          drawLabel(ctx, "MV", x, y + 16, COL_CONTACT);
          break;
        }
        case "monster": {
          const stage = contact.monsterStage;
          if (stage === "dormant" || stage === "stalking") {
            // Faint angular dots
            ctx.save();
            ctx.globalAlpha = 0.25 + 0.15 * Math.sin(st.tick * 0.12);
            ctx.fillStyle = "rgba(180, 120, 255, 0.5)";
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * Math.PI * 2 + st.tick * 0.03;
              const r = 4 + 3 * Math.sin(st.tick * 0.08 + i);
              ctx.fillRect(snap(x + Math.cos(a) * r), snap(y + Math.sin(a) * r), SNAP, SNAP);
            }
            ctx.restore();
          } else if (stage === "approaching") {
            const pulse = 1 + 0.1 * Math.sin(st.tick * 0.3);
            drawSilhouette(ctx, PATH_MON_APPROACH, x, y, st.tick * 0.02, COL_MONSTER, pulse);
            drawLabel(ctx, "?", x, y, COL_MONSTER);
          } else {
            const pulse = 1 + 0.12 * Math.sin(st.tick * 0.5);
            const strikeCol = `rgba(220, 80, 255, ${(0.7 + 0.2 * Math.sin(st.tick * 0.4)).toFixed(2)})`;
            drawSilhouette(ctx, PATH_MON_STRIKE, x, y, st.tick * 0.04, strikeCol, pulse);
            drawLabel(ctx, "!", x, y, "rgba(255, 100, 100, 0.95)");
          }
          break;
        }
        case "echo-hunter": {
          if (contact.revealedTicks <= 0) break;
          const alpha = Math.min(1, contact.revealedTicks / 3);
          const col = `rgba(140, 255, 183, ${(alpha * 0.85).toFixed(2)})`;
          drawSilhouette(ctx, PATH_ECHO, x, y, headingRad, col);
          drawLabel(ctx, "EH", x, y + 14, col);
          break;
        }
        case "mimic": {
          const revealed = st.sessionFlags[`mimic-revealed-${contact.id}`];
          if (revealed) {
            const flicker = 0.5 + 0.4 * Math.sin(st.tick * 0.6);
            const col = `rgba(255, 180, 80, ${flicker.toFixed(2)})`;
            drawSilhouette(ctx, PATH_MIMIC, x, y, headingRad + Math.sin(st.tick * 0.15) * 0.2, col);
            drawLabel(ctx, "??", x, y + 14, col);
          } else {
            drawSilhouette(ctx, PATH_SUB, x, y, headingRad, COL_CONTACT, 1, [PATH_SUB_TOWER], brighten(COL_CONTACT, 0.3));
            drawLabel(ctx, "s", x, y + 16, COL_CONTACT);
          }
          break;
        }
        case "depth-worm": {
          const undulate = Math.sin(st.tick * 0.2) * 0.15;
          drawSilhouette(ctx, PATH_WORM, x, y, headingRad + undulate, COL_MONSTER);
          // Segment tick marks
          ctx.save();
          ctx.translate(snap(x), snap(y));
          ctx.rotate(headingRad + undulate);
          ctx.strokeStyle = brighten(COL_MONSTER, 0.3);
          ctx.lineWidth = 1;
          for (let seg = -14; seg <= 14; seg += 4) {
            ctx.beginPath();
            ctx.moveTo(-3, snap(seg));
            ctx.lineTo(3, snap(seg));
            ctx.stroke();
          }
          ctx.restore();
          drawLabel(ctx, "WM", x, y + 22, COL_MONSTER);
          break;
        }
        case "the-choir": {
          const beat = 1 + 0.08 * Math.sin(st.tick * 0.35);
          const choirCol = `rgba(160, 140, 255, ${(0.6 + 0.2 * Math.sin(st.tick * 0.25)).toFixed(2)})`;
          drawSilhouette(ctx, PATH_CHOIR, x, y, st.tick * 0.015, choirCol, beat);
          // Angular inner rings (hexagons not circles)
          ctx.save();
          ctx.strokeStyle = `rgba(200, 180, 255, ${(0.3 + 0.2 * Math.sin(st.tick * 0.4)).toFixed(2)})`;
          ctx.lineWidth = 1;
          for (let r = 3; r <= 8; r += 3) {
            ctx.beginPath();
            for (let i = 0; i <= 6; i++) {
              const a = (i / 6) * Math.PI * 2;
              const px = snap(x + Math.cos(a) * r * beat);
              const py = snap(y + Math.sin(a) * r * beat);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
          ctx.restore();
          drawLabel(ctx, "CH", x, y + 14, choirCol);
          break;
        }
        case "decoy": {
          if (contact.revealedTicks <= 0) break;
          drawSilhouette(ctx, PATH_DECOY, x, y, 0, COL_CONTACT);
          drawLabel(ctx, "DEC", x, y + 10, "rgba(0, 255, 60, 0.4)");
          break;
        }
        case "obstacle": {
          drawSilhouette(ctx, PATH_OBSTACLE, x, y, 0, "rgba(0, 255, 60, 0.2)");
          ctx.save();
          ctx.fillStyle = "rgba(0, 255, 60, 0.1)";
          for (let i = 0; i < 6; i++) {
            const ox = snap(((i * 7 + 3) % 11) - 5);
            const oy = snap(((i * 5 + 2) % 9) - 4);
            ctx.fillRect(x + ox, y + oy, SNAP, SNAP);
          }
          ctx.restore();
          break;
        }
        case "frigate": {
          const col = contact.aiState === "attack" ? COL_CONTACT_DANGER : COL_CONTACT_ALERT;
          drawSilhouette(ctx, PATH_FRIGATE, x, y, headingRad, col);
          // Towed array line behind
          ctx.save();
          ctx.translate(snap(x), snap(y));
          ctx.rotate(headingRad);
          ctx.strokeStyle = brighten(col, -0.2);
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(0, snap(14));
          ctx.lineTo(0, snap(28));
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
          drawLabel(ctx, "FF", x, y + 18, col);
          break;
        }
        case "hunter-killer": {
          const col = contact.aiState === "attack" ? COL_CONTACT_DANGER : COL_CONTACT_ALERT;
          drawSilhouette(ctx, PATH_HK, x, y, headingRad, col, 1, [PATH_HK_PAD], brighten(col, 0.3));
          drawLabel(ctx, "HK", x, y + 20, col);
          break;
        }
        case "ambush-sub": {
          if (!contact.ambushRevealed && contact.revealedTicks <= 0) break; // invisible
          const col = contact.aiState === "attack" ? COL_CONTACT_DANGER : COL_CONTACT;
          drawSilhouette(ctx, PATH_AMBUSH, x, y, headingRad, col);
          drawLabel(ctx, contact.ambushRevealed ? "A!" : "a", x, y + 14, col);
          break;
        }
        case "noisemaker-sub": {
          const col = contact.aiState === "attack" || contact.aiState === "firing-solution"
            ? COL_CONTACT_DANGER : contact.aiState === "track" ? COL_CONTACT_ALERT : COL_CONTACT;
          drawSilhouette(ctx, PATH_NMSUB, x, y, headingRad, col);
          // Show trailing countermeasure dots
          ctx.save();
          ctx.translate(snap(x), snap(y));
          ctx.rotate(headingRad);
          ctx.fillStyle = brighten(col, -0.3);
          for (let i = 0; i < contact.noiseDecoyCount; i++) {
            ctx.fillRect(snap(-4 + i * 4), snap(14), SNAP, SNAP);
          }
          ctx.restore();
          drawLabel(ctx, "NM", x, y + 16, col);
          break;
        }
        case "barnacle-swarm": {
          // Organic cluster — pulsing dots
          const pulse = 0.5 + 0.3 * Math.sin(st.tick * 0.15);
          const bCol = `rgba(120, 180, 80, ${pulse.toFixed(2)})`;
          drawSilhouette(ctx, PATH_BARNACLE, x, y, st.tick * 0.02, bCol, 0.8);
          // Individual barnacle dots
          ctx.save();
          ctx.fillStyle = `rgba(80, 200, 60, ${(pulse * 0.6).toFixed(2)})`;
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + st.tick * 0.05;
            const r = 3 + 2 * Math.sin(st.tick * 0.1 + i * 1.5);
            ctx.fillRect(snap(x + Math.cos(a) * r), snap(y + Math.sin(a) * r), SNAP, SNAP);
          }
          ctx.restore();
          drawLabel(ctx, "BRN", x, y + 12, bCol);
          break;
        }
        case "leviathan": {
          // Massive creature — always pulsing, deeply unsettling
          const levPulse = 1 + 0.06 * Math.sin(st.tick * 0.1);
          const levAlpha = 0.5 + 0.3 * Math.sin(st.tick * 0.08);
          const levCol = `rgba(200, 60, 255, ${levAlpha.toFixed(2)})`;
          drawSilhouette(ctx, PATH_LEVIATHAN, x, y, headingRad, levCol, levPulse);
          // Eyes
          const eyeCol = `rgba(255, 200, 60, ${(levAlpha + 0.2).toFixed(2)})`;
          drawSilhouette(ctx, PATH_LEVIATHAN_EYE, x, y, headingRad, eyeCol);
          drawSilhouette(ctx, PATH_LEVIATHAN_EYE2, x, y, headingRad, eyeCol);
          drawLabel(ctx, "LEVIATHAN", x, y + 42, levCol);
          break;
        }
      }
    }

    function drawTargetBrackets(
      ctx: CanvasRenderingContext2D,
      x: number, y: number,
      lockProgress: number, tick: number,
      st: GameState,
    ) {
      const tType = st.loadoutMods.torpedoType;
      const threshold = tType === "guided" ? 74 : 88;
      const locked = lockProgress >= threshold;
      const fireReady = lockProgress >= threshold;
      const col = fireReady ? COL_TARGET_LOCK : COL_TARGET_TRACK;
      const size = fireReady ? 18 : 16;
      const blink = fireReady ? (tick % 4 < 2 ? 1 : 0.3) : 1;
      const bracketLen = 8;

      // Determine lock health for color coding
      const target = st.contacts.find((c) => c.id === st.targetId);
      let lockGaining = true;
      const lockProblems: string[] = [];
      if (target) {
        const snap2 = getContactSnapshot(st, target);
        const aligned = Math.abs(snap2.relativeBearing) <= 18;
        const outOfRange = snap2.distance > TORPEDO_RANGE;
        const lowBatt = st.player.battery < 45;
        const highStress = st.player.stress > 60;
        if (outOfRange) { lockProblems.push("RNG"); lockGaining = false; }
        if (!aligned) lockProblems.push("BRG");
        if (lowBatt) { lockProblems.push("BATT"); if (st.player.battery < 25) lockGaining = false; }
        if (highStress) { lockProblems.push("STRS"); if (st.player.stress > 75) lockGaining = false; }
      }

      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = fireReady ? 2 : 1;
      ctx.globalAlpha = blink;
      ctx.shadowColor = col;
      ctx.shadowBlur = fireReady ? 6 : 3;

      // Four corner brackets (snapped to grid)
      const s = snap(size);
      const bl = snap(bracketLen);
      const corners = [
        [-s, -s, bl, 0, 0, bl],
        [s, -s, -bl, 0, 0, bl],
        [-s, s, bl, 0, 0, -bl],
        [s, s, -bl, 0, 0, -bl],
      ];
      for (const [cx2, cy2, dx1, dy1, dx2, dy2] of corners) {
        ctx.beginPath();
        ctx.moveTo(x + cx2 + dx1, y + cy2 + dy1);
        ctx.lineTo(x + cx2, y + cy2);
        ctx.lineTo(x + cx2 + dx2, y + cy2 + dy2);
        ctx.stroke();
      }

      // Lock progress — angular segments with color coding
      if (!fireReady && lockProgress > 0) {
        const totalSegs = 12;
        const filledSegs = Math.ceil((lockProgress / threshold) * totalSegs);
        const progR = s + 4;
        ctx.lineWidth = 2;
        const segCol = lockGaining ? COL_LOCK_GAIN : COL_LOCK_LOSE;
        ctx.strokeStyle = segCol;
        ctx.shadowColor = segCol;
        ctx.shadowBlur = 4;
        for (let i = 0; i < filledSegs; i++) {
          const a0 = -Math.PI / 2 + (i / totalSegs) * Math.PI * 2;
          const a1 = -Math.PI / 2 + ((i + 0.7) / totalSegs) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(snap(x + Math.cos(a0) * progR), snap(y + Math.sin(a0) * progR));
          ctx.lineTo(snap(x + Math.cos(a1) * progR), snap(y + Math.sin(a1) * progR));
          ctx.stroke();
        }

        // Lock percentage text
        ctx.font = "bold 8px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = segCol;
        ctx.shadowBlur = 2;
        ctx.fillText(`${Math.round(lockProgress)}%`, x, y + s + 14);

        // Problem indicators below lock %
        if (lockProblems.length > 0) {
          ctx.font = "bold 7px monospace";
          ctx.fillStyle = COL_LOCK_LOSE;
          ctx.fillText(lockProblems.join(" "), x, y + s + 22);
        }
      }

      // "FIRE" label when ready
      if (fireReady && !locked) {
        ctx.font = "bold 8px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = COL_TARGET_LOCK;
        ctx.shadowColor = COL_TARGET_LOCK;
        ctx.shadowBlur = 4;
        ctx.fillText("FIRE", x, y + s + 14);
      }
      if (locked) {
        ctx.font = "bold 9px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = COL_TARGET_LOCK;
        ctx.shadowColor = COL_TARGET_LOCK;
        ctx.shadowBlur = 6;
        ctx.fillText("LOCKED", x, y + s + 14);
      }

      ctx.restore();
    }

    // ── Torpedo trail rendering ────────────────────────────────────────────
    function renderTorpedoTrails(
      ctx: CanvasRenderingContext2D,
      st: GameState,
      cxPx: number, cyPx: number,
      wScale: number,
      tFrac: number,
    ) {
      const headRad = (st.player.heading * Math.PI) / 180;
      const cosH = Math.cos(-headRad);
      const sinH = Math.sin(-headRad);

      for (const trail of st.torpedoTrails) {
        const elapsed = (st.tick - trail.createdTick) + tFrac;
        const progress = Math.min(1, elapsed / trail.duration);
        const fadeOut = elapsed > trail.duration
          ? Math.max(0, 1 - (elapsed - trail.duration) / 3)
          : 1;
        if (fadeOut <= 0) continue;

        // Convert world positions to radar-relative (heading-up)
        const sdx = trail.startX - st.player.x;
        const sdy = trail.startY - st.player.y;
        const edx = trail.endX - st.player.x;
        const edy = trail.endY - st.player.y;
        const sx0 = snap(cxPx + (sdx * cosH - sdy * sinH) * wScale);
        const sy0 = snap(cyPx + (sdx * sinH + sdy * cosH) * wScale);
        const sx1 = snap(cxPx + (edx * cosH - edy * sinH) * wScale);
        const sy1 = snap(cyPx + (edx * sinH + edy * cosH) * wScale);

        // Current torpedo position along the path
        const tx = snap(sx0 + (sx1 - sx0) * progress);
        const ty = snap(sy0 + (sy1 - sy0) * progress);

        // Wake trail (line from start to current pos)
        if (progress > 0.05) {
          const trailStart = Math.max(0, progress - 0.4);
          const tsx = snap(sx0 + (sx1 - sx0) * trailStart);
          const tsy = snap(sy0 + (sy1 - sy0) * trailStart);
          ctx.save();
          ctx.strokeStyle = COL_TORPEDO_TRAIL;
          ctx.lineWidth = 2;
          ctx.globalAlpha = fadeOut * 0.6;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(tsx, tsy);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // Torpedo blip (moving dot)
        if (progress < 1) {
          ctx.save();
          ctx.fillStyle = COL_TORPEDO;
          ctx.shadowColor = COL_TORPEDO;
          ctx.shadowBlur = 8;
          ctx.globalAlpha = fadeOut;
          // Diamond shape
          ctx.beginPath();
          ctx.moveTo(tx, ty - 4);
          ctx.lineTo(tx + 3, ty);
          ctx.lineTo(tx, ty + 4);
          ctx.lineTo(tx - 3, ty);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          // "T" label
          ctx.save();
          ctx.font = "bold 8px monospace";
          ctx.textAlign = "center";
          ctx.fillStyle = COL_TORPEDO;
          ctx.globalAlpha = fadeOut * 0.8;
          ctx.fillText("T", tx, ty - 7);
          ctx.restore();
        }

        // Impact flash
        if (progress >= 1 && trail.hit && fadeOut > 0.3) {
          const flashR = snap(6 + (1 - fadeOut) * 10);
          ctx.save();
          ctx.globalAlpha = fadeOut * 0.7;
          ctx.strokeStyle = "rgba(255, 200, 100, 0.8)";
          ctx.lineWidth = 2;
          ctx.shadowColor = "rgba(255, 160, 60, 0.9)";
          ctx.shadowBlur = 12;
          // Expanding cross/burst
          ctx.beginPath();
          ctx.moveTo(sx1 - flashR, sy1);
          ctx.lineTo(sx1 + flashR, sy1);
          ctx.moveTo(sx1, sy1 - flashR);
          ctx.lineTo(sx1, sy1 + flashR);
          ctx.moveTo(sx1 - flashR * 0.7, sy1 - flashR * 0.7);
          ctx.lineTo(sx1 + flashR * 0.7, sy1 + flashR * 0.7);
          ctx.moveTo(sx1 + flashR * 0.7, sy1 - flashR * 0.7);
          ctx.lineTo(sx1 - flashR * 0.7, sy1 + flashR * 0.7);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // ── Incoming torpedo rendering ─────────────────────────────────────────
    function renderIncomingTorpedoes(
      ctx: CanvasRenderingContext2D,
      st: GameState,
      cxPx: number, cyPx: number,
      wScale: number,
      tFrac: number,
    ) {
      const headRad = (st.player.heading * Math.PI) / 180;
      const cosH = Math.cos(-headRad);
      const sinH = Math.sin(-headRad);

      for (const torp of st.incomingTorpedoes) {
        const elapsed = (st.tick - torp.createdTick) + tFrac;
        const progress = Math.min(1, elapsed / torp.duration);
        const fadeOut = torp.exploded
          ? Math.max(0, 1 - (elapsed - torp.duration) / 3)
          : 1;
        if (fadeOut <= 0) continue;

        // Convert world positions to radar-relative (heading-up)
        const sdx = torp.startX - st.player.x;
        const sdy = torp.startY - st.player.y;
        const tdx = torp.targetX - st.player.x;
        const tdy = torp.targetY - st.player.y;
        const sx0 = snap(cxPx + (sdx * cosH - sdy * sinH) * wScale);
        const sy0 = snap(cyPx + (sdx * sinH + sdy * cosH) * wScale);
        const sx1 = snap(cxPx + (tdx * cosH - tdy * sinH) * wScale);
        const sy1 = snap(cyPx + (tdx * sinH + tdy * cosH) * wScale);

        // Current torpedo position
        const tx = snap(sx0 + (sx1 - sx0) * progress);
        const ty = snap(sy0 + (sy1 - sy0) * progress);

        // Wake trail
        if (progress > 0.05) {
          const trailStart = Math.max(0, progress - 0.4);
          const tsx = snap(sx0 + (sx1 - sx0) * trailStart);
          const tsy = snap(sy0 + (sy1 - sy0) * trailStart);
          ctx.save();
          ctx.strokeStyle = COL_INCOMING_TRAIL;
          ctx.lineWidth = 2;
          ctx.globalAlpha = fadeOut * 0.6;
          ctx.setLineDash([3, 5]);
          ctx.beginPath();
          ctx.moveTo(tsx, tsy);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // Torpedo blip (moving)
        if (progress < 1) {
          ctx.save();
          ctx.fillStyle = COL_INCOMING;
          ctx.shadowColor = COL_INCOMING;
          ctx.shadowBlur = 10;
          ctx.globalAlpha = fadeOut;
          // Diamond shape (like player torpedo but red)
          ctx.beginPath();
          ctx.moveTo(tx, ty - 5);
          ctx.lineTo(tx + 4, ty);
          ctx.lineTo(tx, ty + 5);
          ctx.lineTo(tx - 4, ty);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          // Blinking "!" label
          const blink = Math.floor(elapsed * 3) % 2 === 0;
          if (blink) {
            ctx.save();
            ctx.font = "bold 9px monospace";
            ctx.textAlign = "center";
            ctx.fillStyle = COL_INCOMING;
            ctx.globalAlpha = fadeOut * 0.9;
            ctx.fillText("!", tx, ty - 8);
            ctx.restore();
          }
        }

        // Impact flash
        if (torp.exploded && fadeOut > 0.3) {
          const flashR = snap(8 + (1 - fadeOut) * 12);
          ctx.save();
          ctx.globalAlpha = fadeOut * 0.8;
          ctx.strokeStyle = COL_INCOMING;
          ctx.lineWidth = 2;
          ctx.shadowColor = COL_INCOMING;
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.moveTo(sx1 - flashR, sy1);
          ctx.lineTo(sx1 + flashR, sy1);
          ctx.moveTo(sx1, sy1 - flashR);
          ctx.lineTo(sx1, sy1 + flashR);
          ctx.moveTo(sx1 - flashR * 0.7, sy1 - flashR * 0.7);
          ctx.lineTo(sx1 + flashR * 0.7, sy1 + flashR * 0.7);
          ctx.moveTo(sx1 + flashR * 0.7, sy1 - flashR * 0.7);
          ctx.lineTo(sx1 - flashR * 0.7, sy1 + flashR * 0.7);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // ── Depth charge rendering ──────────────────────────────────────────────
    function renderDepthCharges(
      ctx: CanvasRenderingContext2D,
      st: GameState,
      cxPx: number, cyPx: number,
      wScale: number,
      tFrac: number,
    ) {
      const headRad = (st.player.heading * Math.PI) / 180;
      const cosH = Math.cos(-headRad);
      const sinH = Math.sin(-headRad);

      for (const dc of st.depthCharges) {
        if (dc.exploded) continue;

        // Convert world position to radar-relative
        const dx = dc.x - st.player.x;
        const dy = dc.y - st.player.y;
        const rx = snap(cxPx + (dx * cosH - dy * sinH) * wScale);
        const ry = snap(cyPx + (dx * sinH + dy * cosH) * wScale);

        // Pulsing effect as it sinks
        const pulse = 0.6 + 0.4 * Math.sin(((st.tick + tFrac) * 0.3));

        ctx.save();
        ctx.globalAlpha = pulse;

        // Outer ring (sonar echo)
        ctx.strokeStyle = COL_DC_OUTER;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(rx, ry, 6, 0, Math.PI * 2);
        ctx.stroke();

        // Inner dot
        ctx.fillStyle = COL_DC;
        ctx.shadowColor = COL_DC;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(rx, ry, 3, 0, Math.PI * 2);
        ctx.fill();

        // "DC" label
        ctx.font = "bold 7px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = COL_DC;
        ctx.globalAlpha = 0.7;
        ctx.fillText("DC", rx, ry - 9);

        ctx.restore();
      }
    }

    // ── Corruption post-processing ──────────────────────────────────────────
    function applyCorruption(
      ctx: CanvasRenderingContext2D,
      w: number, h: number,
      corr: number, tick: number,
    ) {
      if (corr > 30) {
        const tearCount = Math.floor((corr - 30) / 15);
        for (let i = 0; i < tearCount; i++) {
          const ty = snap(((tick * 13 + i * 47) % 1000) / 1000 * h);
          const shift = snap(((tick * 7 + i * 23) % 20) - 10);
          const tearH = snap(2 + (i % 3));
          try {
            const imgData = ctx.getImageData(0, ty, w, tearH);
            ctx.putImageData(imgData, shift, ty);
          } catch { /* ignore OOB */ }
        }
      }

      if (corr > 60) {
        const jitter = snap(Math.floor((corr - 60) / 10));
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = 0.06;
        ctx.drawImage(canvas!, jitter, 0);
        ctx.drawImage(canvas!, -jitter, 0);
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1;
      }

      if (corr > 80) {
        const patches = Math.floor((corr - 80) / 5);
        for (let i = 0; i < patches; i++) {
          const px = snap(((tick * 31 + i * 67) % 1000) / 1000 * w);
          const py = snap(((tick * 53 + i * 89) % 1000) / 1000 * h);
          const pw = snap(20 + (i % 4) * 10);
          const ph = snap(10 + (i % 3) * 5);
          try {
            const imgData = ctx.getImageData(px, py, pw, ph);
            const d = imgData.data;
            for (let j = 0; j < d.length; j += 4) {
              d[j] = 255 - d[j];
              d[j + 1] = 255 - d[j + 1];
              d[j + 2] = 255 - d[j + 2];
            }
            ctx.putImageData(imgData, px, py);
          } catch { /* ignore OOB */ }
        }
      }
    }

    rafIdRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafIdRef.current);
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

// ─── Utility ──────────────────────────────────────────────────────────────────

function brighten(rgba: string, amount: number): string {
  const m = rgba.match(/[\d.]+/g);
  if (!m || m.length < 4) return rgba;
  const r = Math.min(255, Math.round(Number(m[0]) + 255 * amount));
  const g = Math.min(255, Math.round(Number(m[1]) + 255 * amount));
  const b = Math.min(255, Math.round(Number(m[2]) + 255 * amount));
  const a = Math.min(1, Number(m[3]) + amount * 0.3);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
