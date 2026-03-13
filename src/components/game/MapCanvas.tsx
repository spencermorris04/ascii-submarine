"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { Contact, GameState, DepthBand } from "@/lib/game/types";
import { PING_RANGE } from "@/lib/game/engine";
import { terrainSDF, CAVE_SHAPES, getTunnelsForDepth } from "@/lib/game/terrain";

// ─── Constants ──────────────────────────────────────────────────────────────────

const WORLD_LIMIT = 500;
const TICK_MS = 280;

// ─── Phosphor palette (cold-war tactical map aesthetic) ─────────────────────────

const COL_BG = "#020a06";
const COL_GRID = "rgba(0, 255, 60, 0.06)";
const COL_GRID_MAJOR = "rgba(0, 255, 60, 0.12)";
const COL_TERRAIN_FILL = "rgba(0, 255, 60, 0.03)";
const COL_TERRAIN_EDGE = "rgba(0, 255, 60, 0.25)";
const COL_TERRAIN_WALL = "rgba(0, 255, 60, 0.06)";
const COL_TUNNEL = "rgba(0, 255, 60, 0.08)";
const COL_PLAYER = "rgba(200, 255, 220, 0.95)";
const COL_PLAYER_TRAIL = "rgba(92, 255, 192, 0.3)";
const COL_HEADING = "rgba(92, 255, 192, 0.6)";
const COL_EXTRACT = "rgba(255, 220, 80, 0.85)";
const COL_EXTRACT_RING = "rgba(255, 220, 80, 0.25)";
const COL_CONTACT = "rgba(140, 255, 183, 0.85)";
const COL_CONTACT_ALERT = "rgba(255, 200, 80, 0.85)";
const COL_CONTACT_DANGER = "rgba(255, 100, 80, 0.85)";
const COL_MONSTER = "rgba(180, 120, 255, 0.8)";
const COL_LABEL = "rgba(92, 255, 192, 0.6)";
const COL_HUD = "rgba(92, 255, 192, 0.55)";
const COL_HUD_DIM = "rgba(92, 255, 192, 0.3)";
const COL_PING_RING = "rgba(92, 255, 192, 0.18)";
const COL_TORPEDO = "rgba(255, 120, 60, 0.9)";
const COL_INCOMING = "rgba(255, 60, 60, 0.9)";
const COL_LANDMARK = "rgba(92, 255, 192, 0.18)";
const COL_RECOVERY = "rgba(120, 200, 255, 0.8)";
const COL_VENT = "rgba(255, 140, 40, 0.15)";

// ─── Grid snapping ──────────────────────────────────────────────────────────────

const SNAP = 2;
function snap(v: number): number {
  return Math.round(v / SNAP) * SNAP;
}

// ─── Contact silhouette paths (smaller scale for map) ───────────────────────────

type PathDef = number[][];

const MAP_SUB: PathDef = [
  [0, -6], [2, -4], [2, 4], [0, 6], [-2, 4], [-2, -4],
];
const MAP_DESTROYER: PathDef = [
  [0, -8], [3, -5], [4, 0], [3, 5], [0, 8], [-3, 5], [-4, 0], [-3, -5],
];
const MAP_BOAT: PathDef = [
  [0, -5], [3, -3], [3, 3], [0, 5], [-3, 3], [-3, -3],
];
const MAP_ECHO: PathDef = [
  [0, -7], [4, -1], [3, 5], [0, 4], [-3, 5], [-4, -1],
];
const MAP_WORM: PathDef = [
  [0, -9], [2, -5], [2, 0], [2, 5], [0, 9], [-2, 5], [-2, 0], [-2, -5],
];
const MAP_CHOIR: PathDef = [
  [0, -5], [4, -3], [5, 1], [3, 5], [0, 4], [-3, 5], [-5, 1], [-4, -3],
];
const MAP_MIMIC: PathDef = [
  [0, -5], [4, -2], [3, 3], [0, 5], [-3, 3], [-4, -2],
];
const MAP_MONSTER: PathDef = [
  [0, -5], [3, -3], [5, 0], [3, 4], [0, 5], [-3, 4], [-5, 0], [-3, -3],
];
const MAP_MONSTER_BIG: PathDef = [
  [0, -8], [5, -5], [7, 0], [5, 6], [0, 8], [-5, 6], [-7, 0], [-5, -5],
];
const MAP_DECOY: PathDef = [
  [2, -3], [3, 0], [2, 3], [0, 4], [-2, 3], [-3, 0], [-2, -3], [0, -4],
];
const MAP_OBSTACLE: PathDef = [
  [0, -4], [3, -2], [4, 2], [2, 4], [-2, 4], [-4, 2], [-3, -2],
];

// ─── Drawing helpers ────────────────────────────────────────────────────────────

function drawPath(ctx: CanvasRenderingContext2D, path: PathDef) {
  ctx.beginPath();
  ctx.moveTo(snap(path[0][0]), snap(path[0][1]));
  for (let i = 1; i < path.length; i++) {
    ctx.lineTo(snap(path[i][0]), snap(path[i][1]));
  }
  ctx.closePath();
}

function drawSilhouette(
  ctx: CanvasRenderingContext2D,
  path: PathDef,
  x: number, y: number,
  rotation: number,
  fillColor: string,
  scale: number = 1,
) {
  ctx.save();
  ctx.translate(snap(x), snap(y));
  ctx.rotate(rotation);
  ctx.scale(scale, scale);
  ctx.shadowColor = fillColor;
  ctx.shadowBlur = 4;
  ctx.fillStyle = fillColor;
  drawPath(ctx, path);
  ctx.fill();
  ctx.strokeStyle = fillColor;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawDiamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.moveTo(snap(x), snap(y - r));
  ctx.lineTo(snap(x + r), snap(y));
  ctx.lineTo(snap(x), snap(y + r));
  ctx.lineTo(snap(x - r), snap(y));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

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
    const subSteps = 3;
    for (let j = 1; j <= subSteps; j++) {
      const a = a0 + (a1 - a0) * (j / subSteps);
      ctx.lineTo(snap(cx + Math.cos(a) * r), snap(cy + Math.sin(a) * r));
    }
    ctx.stroke();
  }
}

// ─── Terrain cache ──────────────────────────────────────────────────────────────

interface TerrainCache {
  canvas: OffscreenCanvas | null;
  depth: string;
  w: number;
  h: number;
}

function renderTerrainToCache(
  w: number, h: number, depth: DepthBand,
  worldToScreen: (wx: number, wy: number) => [number, number],
): OffscreenCanvas {
  const oc = new OffscreenCanvas(w, h);
  const ctx = oc.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;

  // Sample terrain SDF at coarse grid for chunky/pixelated look
  const step = 4;
  for (let sy = 0; sy < h; sy += step) {
    for (let sx = 0; sx < w; sx += step) {
      // Invert worldToScreen: screen → world
      // We need the inverse. Since worldToScreen = (wx, wy) => screen,
      // we compute world coords from screen coords directly.
      const wx = ((sx / w) * 2 - 1) * WORLD_LIMIT;
      const wy = ((sy / h) * 2 - 1) * WORLD_LIMIT;
      const sd = terrainSDF(wx, wy, depth);

      if (sd <= 0) {
        // Inside passable area — dark fill
        ctx.fillStyle = COL_TERRAIN_FILL;
        ctx.fillRect(sx, sy, step, step);
      } else if (sd < 8) {
        // Edge glow — bright border
        const t = 1 - sd / 8;
        const alpha = 0.12 + t * 0.22;
        ctx.fillStyle = `rgba(0, 255, 60, ${alpha.toFixed(3)})`;
        ctx.fillRect(sx, sy, step, step);
      } else if (sd < 25) {
        // Near-wall dim
        ctx.fillStyle = COL_TERRAIN_WALL;
        ctx.fillRect(sx, sy, step, step);
      }
    }
  }

  // Draw cave chamber outlines as vector circles with glow
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COL_TERRAIN_EDGE;
  ctx.shadowColor = "rgba(0, 255, 60, 0.4)";
  ctx.shadowBlur = 6;
  for (const cave of CAVE_SHAPES) {
    const [cx, cy] = worldToScreen(cave.cx, cave.cy);
    const [rx] = worldToScreen(cave.cx + cave.r, cave.cy);
    const r = rx - cx;
    // Draw as angular polygon (12-sided) for retro feel
    ctx.beginPath();
    const sides = 12;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const px = snap(cx + Math.cos(a) * r);
      const py = snap(cy + Math.sin(a) * r);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Draw tunnel connections as thick lines
  ctx.shadowBlur = 3;
  ctx.lineWidth = 2;
  ctx.strokeStyle = COL_TUNNEL;
  const tunnels = getTunnelsForDepth(depth);
  for (const t of tunnels) {
    const [x1, y1] = worldToScreen(t.x1, t.y1);
    const [x2, y2] = worldToScreen(t.x2, t.y2);
    const [rw] = worldToScreen(t.r, 0);
    const [zw] = worldToScreen(0, 0);
    const lineW = Math.max(1, (rw - zw) * 2);
    ctx.lineWidth = lineW;
    ctx.beginPath();
    ctx.moveTo(snap(x1), snap(y1));
    ctx.lineTo(snap(x2), snap(y2));
    ctx.stroke();
  }
  ctx.shadowBlur = 0;

  return oc;
}

// ─── Contact color helper ───────────────────────────────────────────────────────

function contactColor(c: Contact): string {
  if (c.type === "monster" || c.type === "echo-hunter" || c.type === "depth-worm" ||
      c.type === "the-choir" || c.type === "mimic") return COL_MONSTER;
  if (c.type === "destroyer") return COL_CONTACT_DANGER;
  if (c.type === "decoy") return COL_CONTACT;
  if (c.aiState === "attack" || c.aiState === "search") return COL_CONTACT_ALERT;
  return COL_CONTACT;
}

function contactPath(c: Contact): PathDef {
  switch (c.type) {
    case "submarine": return MAP_SUB;
    case "destroyer": return MAP_DESTROYER;
    case "boat": return MAP_BOAT;
    case "echo-hunter": return MAP_ECHO;
    case "depth-worm": return MAP_WORM;
    case "the-choir": return MAP_CHOIR;
    case "mimic": return MAP_MIMIC;
    case "monster":
      if (c.monsterStage === "striking") return MAP_MONSTER_BIG;
      if (c.monsterStage === "approaching") return MAP_MONSTER;
      return MAP_DECOY; // dormant — small
    case "decoy": return MAP_DECOY;
    case "obstacle": return MAP_OBSTACLE;
    default: return MAP_DECOY;
  }
}

const DEPTH_CHAR: Record<DepthBand, string> = {
  surface: "S", periscope: "P", deep: "D", abyss: "A",
};

// ─── Component ──────────────────────────────────────────────────────────────────

interface MapCanvasProps {
  state: GameState;
  width: number;
  height: number;
  corruption: number;
}

export function MapCanvas({ state, width, height, corruption }: MapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafIdRef = useRef<number>(0);
  const tickTimeRef = useRef<number>(0);
  const lastTickRef = useRef<number>(-1);
  const terrainCacheRef = useRef<TerrainCache>({
    canvas: null, depth: "", w: 0, h: 0,
  });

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
    ctx.imageSmoothingEnabled = false;

    // World-to-screen mapping
    const margin = 20;
    const drawW = width - margin * 2;
    const drawH = height - margin * 2;
    const scale = Math.min(drawW, drawH) / (WORLD_LIMIT * 2);
    const offsetX = width / 2;
    const offsetY = height / 2;

    function worldToScreen(wx: number, wy: number): [number, number] {
      return [
        snap(offsetX + wx * scale),
        snap(offsetY + wy * scale),
      ];
    }

    // Rebuild terrain cache if needed
    const tc = terrainCacheRef.current;
    if (!tc.canvas || tc.depth !== state.player.depth || tc.w !== width || tc.h !== height) {
      tc.canvas = renderTerrainToCache(width, height, state.player.depth, worldToScreen);
      tc.depth = state.player.depth;
      tc.w = width;
      tc.h = height;
    }

    function render() {
      if (!ctx) return;

      const w = width;
      const h = height;

      // ── Background ────────────────────────────────────────────────────────
      ctx.fillStyle = COL_BG;
      ctx.fillRect(0, 0, w, h);

      // ── Grid lines ────────────────────────────────────────────────────────
      ctx.lineWidth = 1;
      const gridStep = 100; // world units
      for (let gw = -WORLD_LIMIT; gw <= WORLD_LIMIT; gw += gridStep) {
        const isMajor = gw === 0;
        ctx.strokeStyle = isMajor ? COL_GRID_MAJOR : COL_GRID;
        // Vertical
        const [gx] = worldToScreen(gw, 0);
        ctx.beginPath();
        ctx.moveTo(snap(gx), margin);
        ctx.lineTo(snap(gx), h - margin);
        ctx.stroke();
        // Horizontal
        const [, gy] = worldToScreen(0, gw);
        ctx.beginPath();
        ctx.moveTo(margin, snap(gy));
        ctx.lineTo(w - margin, snap(gy));
        ctx.stroke();
      }

      // ── Terrain (cached) ──────────────────────────────────────────────────
      const tcCanvas = terrainCacheRef.current.canvas;
      if (tcCanvas) {
        ctx.drawImage(tcCanvas, 0, 0);
      }

      // ── Landmark labels ───────────────────────────────────────────────────
      ctx.save();
      ctx.font = "bold 7px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = COL_LANDMARK;
      const landmarks: [string, number, number][] = [
        ["CENTRAL", 0, 0],
        ["NORTH", 30, -310],
        ["WEST", -300, 40],
        ["SW", -345, 250],
        ["NW", -410, -130],
        ["EAST", 320, -70],
        ["SE", 390, -290],
        ["SOUTH", -40, 330],
        ["DEAD END", -230, 430],
        ["EXTRACT", 350, 390],
      ];
      for (const [name, wx, wy] of landmarks) {
        const [lx, ly] = worldToScreen(wx, wy);
        ctx.fillText(name, lx, ly - 6);
      }
      ctx.restore();

      // ── Ping range ring around player ─────────────────────────────────────
      const [px, py] = worldToScreen(state.player.x, state.player.y);
      const pingScreenR = PING_RANGE * scale;
      ctx.strokeStyle = COL_PING_RING;
      ctx.lineWidth = 1;
      drawDashedRing(ctx, px, py, pingScreenR, 24, 0.5);

      // ── Recovery site ─────────────────────────────────────────────────────
      if (state.objective.recoverySite) {
        const [rx, ry] = worldToScreen(state.objective.recoverySite.x, state.objective.recoverySite.y);
        drawDiamond(ctx, rx, ry, 6, COL_RECOVERY);
        ctx.save();
        ctx.font = "bold 7px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = COL_RECOVERY;
        ctx.fillText("REC", rx, ry - 9);
        ctx.restore();
      }

      // ── Extraction point ──────────────────────────────────────────────────
      const [ex, ey] = worldToScreen(state.objective.extraction.x, state.objective.extraction.y);
      // Pulsing ring
      const now = performance.now();
      const pulse = 0.6 + 0.4 * Math.sin(now / 600);
      ctx.strokeStyle = COL_EXTRACT_RING;
      ctx.lineWidth = 1;
      ctx.globalAlpha = pulse;
      drawDashedRing(ctx, ex, ey, 10, 8, 0.6);
      ctx.globalAlpha = 1;
      // Diamond marker
      drawDiamond(ctx, ex, ey, 5, COL_EXTRACT);
      ctx.save();
      ctx.font = "bold 8px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = COL_EXTRACT;
      ctx.shadowColor = COL_EXTRACT;
      ctx.shadowBlur = 4;
      ctx.fillText("EXT", ex, ey - 9);
      ctx.restore();

      // ── Player torpedo trails ────────────────────────────────────────────
      for (const trail of state.torpedoTrails) {
        const elapsed = state.tick - trail.createdTick;
        const progress = Math.min(1, elapsed / trail.duration);
        const fadeOut = elapsed > trail.duration ? Math.max(0, 1 - (elapsed - trail.duration) / 3) : 1;
        if (fadeOut <= 0) continue;
        const [sx, sy] = worldToScreen(trail.startX, trail.startY);
        const [ex2, ey2] = worldToScreen(trail.endX, trail.endY);
        const tx = snap(sx + (ex2 - sx) * progress);
        const ty = snap(sy + (ey2 - sy) * progress);
        ctx.fillStyle = COL_TORPEDO;
        ctx.shadowColor = COL_TORPEDO;
        ctx.shadowBlur = 4;
        ctx.globalAlpha = fadeOut;
        ctx.beginPath();
        ctx.arc(tx, ty, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
      }

      // ── Incoming torpedoes ────────────────────────────────────────────────
      for (const torp of state.incomingTorpedoes) {
        if (torp.exploded) continue;
        const [tx, ty] = worldToScreen(torp.x, torp.y);
        ctx.fillStyle = COL_INCOMING;
        ctx.shadowColor = COL_INCOMING;
        ctx.shadowBlur = 4;
        ctx.beginPath();
        ctx.arc(tx, ty, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // ── Contacts ──────────────────────────────────────────────────────────
      for (const c of state.contacts) {
        if (!c.alive) continue;
        const [cx, cy] = worldToScreen(c.x, c.y);
        const color = contactColor(c);
        const path = contactPath(c);
        const headingRad = (c.heading * Math.PI) / 180;

        // Dormant monsters are just faint dots
        if (c.type === "monster" && c.monsterStage === "dormant") {
          ctx.fillStyle = `rgba(180, 120, 255, 0.25)`;
          ctx.beginPath();
          ctx.arc(cx, cy, 2, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        drawSilhouette(ctx, path, cx, cy, headingRad, color);

        // Depth label
        ctx.save();
        ctx.font = "bold 7px monospace";
        ctx.textAlign = "left";
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.7;
        ctx.fillText(DEPTH_CHAR[c.depth], cx + 8, cy + 3);
        ctx.globalAlpha = 1;
        ctx.restore();

        // Alert ring for attacking contacts
        if (c.aiState === "attack") {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.globalAlpha = 0.4;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.arc(cx, cy, 12, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }

      // ── Player ────────────────────────────────────────────────────────────
      const headingRad = (state.player.heading * Math.PI) / 180;

      // Heading vector line
      const hvLen = 20;
      ctx.strokeStyle = COL_HEADING;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(
        snap(px + Math.sin(headingRad) * hvLen),
        snap(py - Math.cos(headingRad) * hvLen),
      );
      ctx.stroke();
      ctx.setLineDash([]);

      // Player triangle (heading-oriented)
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(headingRad);
      ctx.fillStyle = COL_PLAYER;
      ctx.shadowColor = COL_PLAYER;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(4, 5);
      ctx.lineTo(0, 3);
      ctx.lineTo(-4, 5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = COL_PLAYER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      // ── Border frame ──────────────────────────────────────────────────────
      ctx.strokeStyle = COL_GRID_MAJOR;
      ctx.lineWidth = 1;
      ctx.strokeRect(margin, margin, drawW, drawH);
      // Corner ticks
      const tickLen = 6;
      ctx.strokeStyle = "rgba(0, 255, 60, 0.3)";
      ctx.lineWidth = 2;
      const corners: [number, number, number, number][] = [
        [margin, margin, 1, 1],
        [margin + drawW, margin, -1, 1],
        [margin, margin + drawH, 1, -1],
        [margin + drawW, margin + drawH, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + tickLen * dx, cy);
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, cy + tickLen * dy);
        ctx.stroke();
      }

      // ── HUD overlay ───────────────────────────────────────────────────────
      ctx.save();
      ctx.font = "bold 8px monospace";
      ctx.textBaseline = "top";

      // Top-left: title
      ctx.fillStyle = COL_HUD;
      ctx.textAlign = "left";
      ctx.fillText("TACTICAL MAP", margin + 4, 4);

      // Top-right: depth band
      ctx.textAlign = "right";
      ctx.fillStyle = COL_HUD;
      ctx.fillText(`DEPTH: ${state.player.depth.toUpperCase()}`, w - margin - 4, 4);

      // Bottom-left: position
      ctx.textBaseline = "bottom";
      ctx.textAlign = "left";
      ctx.fillStyle = COL_HUD_DIM;
      ctx.fillText(
        `POS ${state.player.x.toFixed(0)},${state.player.y.toFixed(0)}  HDG ${Math.round(state.player.heading).toString().padStart(3, "0")}`,
        margin + 4, h - 4,
      );

      // Bottom-right: speed + phase
      ctx.textAlign = "right";
      ctx.fillStyle = COL_HUD_DIM;
      const spd = state.player.speed === "silent" ? "SIL" : state.player.speed === "standard" ? "STD" : "FLK";
      ctx.fillText(`${spd}  ${state.phase.toUpperCase()}`, w - margin - 4, h - 4);

      ctx.restore();

      // ── Scanline overlay (CRT feel) ───────────────────────────────────────
      ctx.fillStyle = "rgba(0, 0, 0, 0.04)";
      for (let sy = 0; sy < h; sy += 3) {
        ctx.fillRect(0, sy, w, 1);
      }

      // ── Vignette ──────────────────────────────────────────────────────────
      const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, "rgba(0,0,0,0.4)");
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);

      // ── Corruption effects ────────────────────────────────────────────────
      if (corruption > 30) {
        const intensity = Math.min(1, (corruption - 30) / 70);
        // Horizontal tear lines
        const tearCount = Math.floor(intensity * 6);
        const seed = (state.tick * 13 + 7) >>> 0;
        for (let i = 0; i < tearCount; i++) {
          const hash = ((seed + i * 1337) * 2654435761) >>> 0;
          const tearY = (hash % h);
          const tearH = 1 + (hash % 3);
          const shift = ((hash >> 8) % 8) - 4;
          ctx.drawImage(canvas!, shift, tearY, w, tearH, 0, tearY, w, tearH);
        }
        // Color fringe
        if (intensity > 0.3) {
          ctx.globalAlpha = intensity * 0.08;
          ctx.fillStyle = "#ff0040";
          ctx.fillRect(0, 0, w, h);
          ctx.globalAlpha = 1;
        }
      }

      rafIdRef.current = requestAnimationFrame(render);
    }

    rafIdRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafIdRef.current);
    };
  }, [state, width, height, corruption]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      style={{ display: "block", width: "100%", height: "100%", imageRendering: "pixelated" }}
    />
  );
}
