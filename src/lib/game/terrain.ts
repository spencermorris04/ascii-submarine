// ─── Terrain System ──────────────────────────────────────────────────────────
// Caves are vertical shafts shared across all depth bands.
// Tunnels are depth-specific: each depth band has its own tunnel network
// connecting the shared caves.  Some caves are only reachable via tunnels
// at certain depths, creating a puzzle/exploration dimension.
//
// Scale reference:
//   - Standard speed ≈ 6.6 units/sec → 30s travel ≈ 198 units
//   - PING_RANGE = 88 units (radar visible radius)
//   - Chambers r=100-140: cross in 30-42s, walls mostly off-radar
//   - Tunnels half-width 14-20: both walls visible on radar

import type { DepthBand, ThermalVent, CollapseWall } from "./types";

export interface Circle {
  type: "circle";
  cx: number;
  cy: number;
  r: number;
}

export interface Capsule {
  type: "capsule";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  r: number; // half-width of the tunnel
}

export type TerrainShape = Circle | Capsule;

// ─── Cave chambers (shared across ALL depths) ──────────────────────────────
//
//  These are vertical shafts that exist at every depth band.
//
//                        [North Vault]
//                             |
//   [NW Grotto]          [CENTRAL CAVERN]          [East Vault]
//                             |                         |
//                        [South Hall]              [SE Abyss]
//                        /         \
//                [Dead End]    [Extraction Bay]
//
//   [West Cavern]
//        |
//   [SW Grotto]

export const CAVE_SHAPES: Circle[] = [
  { type: "circle", cx: 0, cy: 0, r: 130 },           // Central Cavern
  { type: "circle", cx: 30, cy: -310, r: 100 },        // North Vault
  { type: "circle", cx: -300, cy: 40, r: 110 },        // West Cavern
  { type: "circle", cx: -345, cy: 250, r: 80 },        // SW Grotto
  { type: "circle", cx: -410, cy: -130, r: 70 },       // NW Grotto
  { type: "circle", cx: 320, cy: -70, r: 105 },        // East Vault
  { type: "circle", cx: 390, cy: -290, r: 75 },        // SE Abyss
  { type: "circle", cx: -40, cy: 330, r: 110 },        // South Hall
  { type: "circle", cx: -230, cy: 430, r: 60 },        // Dead End
  { type: "circle", cx: 350, cy: 390, r: 90 },         // Extraction Bay
];

// ─── Per-depth tunnel networks ──────────────────────────────────────────────
//
// Surface:   Open water, wide passages. Only major routes between big caves.
//            Central↔North, Central↔South, Central↔East.
//            Cannot reach: NW Grotto, Dead End, SE Abyss, SW Grotto.
//
// Periscope: More tunnels open up. Main exploration depth.
//            Adds: Central↔West, East↔SE Abyss, South↔Extraction Bay.
//            Cannot reach: NW Grotto, Dead End.
//
// Deep:      Full network — all tunnels available. The "complete" depth.
//            Everything connected.
//
// Abyss:     Restricted, claustrophobic. Only certain tight passages.
//            Central↔South, South↔Dead End, West↔SW Grotto, Central↔West.
//            Cannot reach: North Vault, East Vault, Extraction Bay.

const TUNNELS_SURFACE: Capsule[] = [
  // Central ↔ North Vault (wide, easy passage)
  { type: "capsule", x1: 0, y1: -120, x2: 20, y2: -240, r: 22 },
  // Central ↔ East Vault (broad narrows)
  { type: "capsule", x1: 120, y1: -15, x2: 240, y2: -50, r: 20 },
  // Central ↔ South Hall (wide bore)
  { type: "capsule", x1: -10, y1: 120, x2: -30, y2: 250, r: 22 },
];

const TUNNELS_PERISCOPE: Capsule[] = [
  // Central ↔ North Vault
  { type: "capsule", x1: 0, y1: -120, x2: 20, y2: -240, r: 18 },
  // Central ↔ East Vault
  { type: "capsule", x1: 120, y1: -15, x2: 240, y2: -50, r: 16 },
  // Central ↔ South Hall
  { type: "capsule", x1: -10, y1: 120, x2: -30, y2: 250, r: 18 },
  // Central ↔ West Cavern
  { type: "capsule", x1: -120, y1: 10, x2: -220, y2: 30, r: 17 },
  // East Vault ↔ SE Abyss (deep shaft)
  { type: "capsule", x1: 320, y1: -70, x2: 370, y2: -210, r: 14 },
  // South Hall ↔ Extraction Bay (se corridor — main extraction route)
  { type: "capsule", x1: -40, y1: 330, x2: 140, y2: 360, r: 15 },
  { type: "capsule", x1: 140, y1: 360, x2: 280, y2: 380, r: 16 },
];

const TUNNELS_DEEP: Capsule[] = [
  // Central ↔ North Vault
  { type: "capsule", x1: 0, y1: -120, x2: 20, y2: -240, r: 16 },
  // Central ↔ East Vault
  { type: "capsule", x1: 120, y1: -15, x2: 240, y2: -50, r: 15 },
  // Central ↔ South Hall
  { type: "capsule", x1: -10, y1: 120, x2: -30, y2: 250, r: 17 },
  // Central ↔ West Cavern
  { type: "capsule", x1: -120, y1: 10, x2: -220, y2: 30, r: 18 },
  // West Cavern ↔ SW Grotto
  { type: "capsule", x1: -300, y1: 40, x2: -330, y2: 170, r: 14 },
  // West Cavern ↔ NW Grotto (tight squeeze — only at deep!)
  { type: "capsule", x1: -300, y1: 40, x2: -380, y2: -80, r: 12 },
  // East Vault ↔ SE Abyss
  { type: "capsule", x1: 320, y1: -70, x2: 370, y2: -210, r: 13 },
  // South Hall ↔ Dead End (sw pipe — only deep/abyss)
  { type: "capsule", x1: -40, y1: 330, x2: -180, y2: 400, r: 12 },
  // South Hall ↔ Extraction Bay
  { type: "capsule", x1: -40, y1: 330, x2: 140, y2: 360, r: 14 },
  { type: "capsule", x1: 140, y1: 360, x2: 280, y2: 380, r: 15 },
];

const TUNNELS_ABYSS: Capsule[] = [
  // Central ↔ South Hall (tight bore)
  { type: "capsule", x1: -10, y1: 120, x2: -30, y2: 250, r: 13 },
  // Central ↔ West Cavern (narrow)
  { type: "capsule", x1: -120, y1: 10, x2: -220, y2: 30, r: 13 },
  // West Cavern ↔ SW Grotto (tight)
  { type: "capsule", x1: -300, y1: 40, x2: -330, y2: 170, r: 11 },
  // West Cavern ↔ NW Grotto (crushing squeeze)
  { type: "capsule", x1: -300, y1: 40, x2: -380, y2: -80, r: 10 },
  // South Hall ↔ Dead End (the only route to Dead End besides deep)
  { type: "capsule", x1: -40, y1: 330, x2: -180, y2: 400, r: 10 },
  // SE Abyss direct from East Vault (tight, dangerous)
  { type: "capsule", x1: 320, y1: -70, x2: 370, y2: -210, r: 10 },
];

/**
 * Subdivide straight capsules into meandering chains.
 * Each capsule is split into `segments` sub-capsules with waypoints
 * displaced perpendicular to the original line, creating organic curves.
 * Displacement fades to zero at endpoints so tunnels still connect to caves.
 */
function meanderCapsules(capsules: Capsule[], depthSeed: number, segments = 5, strength = 0.22): Capsule[] {
  const result: Capsule[] = [];
  for (const c of capsules) {
    const dx = c.x2 - c.x1;
    const dy = c.y2 - c.y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) { result.push(c); continue; }
    const perpX = -dy / len;
    const perpY = dx / len;
    const seed = Math.round(c.x1 * 31 + c.y1 * 47 + c.x2 * 67 + c.y2 * 97 + depthSeed * 3571);

    // Generate waypoints along the capsule
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const baseX = c.x1 + t * dx;
      const baseY = c.y1 + t * dy;
      // Fade displacement at endpoints so connections stay clean
      const fade = Math.sin(t * Math.PI);
      // Two noise frequencies for organic meander
      const n1 = (terrainHash(seed + i * 137) - 0.5) * 2;
      const n2 = (terrainHash(seed + i * 251 + 99) - 0.5) * 1;
      const offset = (n1 + n2) * len * strength * fade;
      points.push({ x: baseX + perpX * offset, y: baseY + perpY * offset });
    }

    // Emit sub-capsules
    for (let i = 0; i < segments; i++) {
      result.push({
        type: "capsule",
        x1: points[i].x, y1: points[i].y,
        x2: points[i + 1].x, y2: points[i + 1].y,
        r: c.r,
      });
    }
  }
  return result;
}

// Cache meandered tunnels (computed once per depth band)
const _meanderCache = new Map<DepthBand, Capsule[]>();
function getMeanderedTunnels(depth: DepthBand): Capsule[] {
  let cached = _meanderCache.get(depth);
  if (cached) return cached;
  let raw: Capsule[];
  let di: number;
  switch (depth) {
    case "surface": raw = TUNNELS_SURFACE; di = 0; break;
    case "periscope": raw = TUNNELS_PERISCOPE; di = 1; break;
    case "deep": raw = TUNNELS_DEEP; di = 2; break;
    case "abyss": raw = TUNNELS_ABYSS; di = 3; break;
  }
  cached = meanderCapsules(raw, di);
  _meanderCache.set(depth, cached);
  return cached;
}

/** Get the tunnel set for a given depth band */
export function getTunnelsForDepth(depth: DepthBand): Capsule[] {
  return getMeanderedTunnels(depth);
}

/** Get the complete shape set (caves + tunnels) for a depth band */
function getShapesForDepth(depth: DepthBand): TerrainShape[] {
  return [...CAVE_SHAPES, ...getTunnelsForDepth(depth)];
}

// Legacy combined shape list — kept for backward compatibility with tests
// Uses "deep" as the canonical full-network depth
export const MAP_SHAPES: TerrainShape[] = getShapesForDepth("deep");

// ─── Named locations for spawning & extraction ──────────────────────────────

export const TERRAIN_LANDMARKS = {
  centralHub:     { x: 0, y: 0 },
  northVault:     { x: 30, y: -310 },
  westCavern:     { x: -300, y: 40 },
  nwGrotto:       { x: -410, y: -130 },
  swGrotto:       { x: -345, y: 250 },
  eastVault:      { x: 320, y: -70 },
  seAbyss:        { x: 390, y: -290 },
  southHall:      { x: -40, y: 330 },
  deadEnd:        { x: -230, y: 430 },
  extractionBay:  { x: 350, y: 390 },
} as const;

// ─── Geometry helpers ───────────────────────────────────────────────────────

/** Fast deterministic hash for noise generation */
function terrainHash(n: number): number {
  let x = ((n + 1) * 2654435761) >>> 0;
  x ^= x >> 16;
  x = (x * 0x45d9f3b) >>> 0;
  x ^= x >> 16;
  return (x >>> 0) / 4294967296;
}

/** 2D value noise — smooth deterministic noise field for wall perturbation */
function valueNoise(x: number, y: number, scale: number): number {
  const sx = x / scale;
  const sy = y / scale;
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const fx = sx - ix;
  const fy = sy - iy;
  // Smoothstep
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const n00 = terrainHash(ix * 73 + iy * 179);
  const n10 = terrainHash((ix + 1) * 73 + iy * 179);
  const n01 = terrainHash(ix * 73 + (iy + 1) * 179);
  const n11 = terrainHash((ix + 1) * 73 + (iy + 1) * 179);
  const nx0 = n00 + (n10 - n00) * ux;
  const nx1 = n01 + (n11 - n01) * ux;
  return nx0 + (nx1 - nx0) * uy;
}

/**
 * Multi-octave noise perturbation for cave wall irregularity.
 * Returns a displacement value (positive = push wall outward, negative = inward).
 * Large scale bumps + medium roughness + fine grain.
 */
function wallNoise(x: number, y: number): number {
  const n1 = (valueNoise(x, y, 80) - 0.5) * 10;   // large geological formations
  const n2 = (valueNoise(x, y, 35) - 0.5) * 5;    // medium roughness
  const n3 = (valueNoise(x, y, 14) - 0.5) * 2.5;  // fine grain
  const n4 = (valueNoise(x, y, 6) - 0.5) * 1.0;   // micro detail
  return n1 + n2 + n3 + n4; // max ±9.25 units
}

/**
 * Polar noise — modulates a circle's radius as a function of angle.
 * Uses summed harmonics seeded by the circle's position for deterministic
 * organic shapes (lobes, alcoves, protrusions).
 */
function polarNoise(angle: number, seed: number, r: number): number {
  let sum = 0;
  // 4 harmonics with decreasing amplitude, each phase-shifted by seed
  const harmonics = [
    { freq: 2, amp: 0.12 },  // broad lobes
    { freq: 3, amp: 0.08 },  // tri-fold asymmetry
    { freq: 5, amp: 0.05 },  // medium detail
    { freq: 7, amp: 0.03 },  // fine bumps
  ];
  for (const h of harmonics) {
    const phase = terrainHash(seed * 13 + h.freq * 7) * Math.PI * 2;
    sum += Math.sin(angle * h.freq + phase) * h.amp;
  }
  return sum * r;
}

/** Signed distance from point to an irregular cave (negative = inside) */
function sdCircle(px: number, py: number, c: Circle): number {
  const dx = px - c.cx;
  const dy = py - c.cy;
  const dist = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const seed = Math.round(c.cx * 73 + c.cy * 179);
  const modulatedR = c.r + polarNoise(angle, seed, c.r);
  return dist - modulatedR;
}

/** Signed distance from point to a capsule/corridor (negative = inside) */
function sdCapsule(px: number, py: number, c: Capsule): number {
  const dx = c.x2 - c.x1;
  const dy = c.y2 - c.y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - c.x1) * dx + (py - c.y1) * dy) / lenSq));
  const nearX = c.x1 + t * dx;
  const nearY = c.y1 + t * dy;
  return Math.hypot(px - nearX, py - nearY) - c.r;
}

/** Raw SDF (no noise) for a given shape set */
function rawSDFShapes(x: number, y: number, shapes: TerrainShape[]): number {
  let minDist = Infinity;
  for (const shape of shapes) {
    const d = shape.type === "circle" ? sdCircle(x, y, shape) : sdCapsule(x, y, shape);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/** Raw SDF without noise for a specific depth band */
function rawSDFDepth(x: number, y: number, depth: DepthBand): number {
  return rawSDFShapes(x, y, getShapesForDepth(depth));
}

// ─── Depth-aware noise scaling ──────────────────────────────────────────────
const DEPTH_NOISE_SCALE: Record<DepthBand, number> = {
  surface: 0.5,
  periscope: 0.75,
  deep: 1.0,
  abyss: 1.4,
};

/**
 * Depth-aware terrain SDF. Uses the depth-specific tunnel set + shared caves.
 * This is the PRIMARY terrain function — all collision and rendering should use this.
 */
export function terrainSDF(x: number, y: number, depth: DepthBand = "deep"): number {
  const raw = rawSDFDepth(x, y, depth);
  if (raw > 35) return raw;
  const nScale = DEPTH_NOISE_SCALE[depth];
  const di = depth === "surface" ? 0 : depth === "periscope" ? 1 : depth === "deep" ? 2 : 3;
  const noise = wallNoise(x + di * 137, y + di * 89) * nScale;
  return raw + noise;
}

/**
 * Depth-aware terrain SDF for visual rendering (3D variant).
 * Same as terrainSDF but takes depth as a string for compatibility.
 */
export function terrainSDF3D(x: number, y: number, depth: string): number {
  return terrainSDF(x, y, (depth as DepthBand) || "deep");
}

/** Returns true if the point is inside the passable cave area at the given depth */
export function isPassable(x: number, y: number, depth: DepthBand = "deep"): boolean {
  return terrainSDF(x, y, depth) <= 0;
}

/** Distance to nearest wall (positive = distance to wall from inside, negative = inside wall) */
export function wallDistance(x: number, y: number, depth: DepthBand = "deep"): number {
  return -terrainSDF(x, y, depth);
}

/**
 * Push a point back inside the passable area if it's outside.
 * Uses SDF gradient to find the push direction.
 */
export function clampToTerrain(x: number, y: number, depth: DepthBand = "deep"): { x: number; y: number } {
  const d = terrainSDF(x, y, depth);
  if (d <= 0) return { x, y };

  // Use raw SDF for gradient to avoid noise-induced jitter
  const eps = 0.5;
  const gx = rawSDFDepth(x + eps, y, depth) - rawSDFDepth(x - eps, y, depth);
  const gy = rawSDFDepth(x, y + eps, depth) - rawSDFDepth(x, y - eps, depth);
  const glen = Math.hypot(gx, gy);
  if (glen < 0.001) return { x, y };

  const pushDist = d + 1.0;
  return {
    x: x - (gx / glen) * pushDist,
    y: y - (gy / glen) * pushDist,
  };
}

/**
 * Try to move from (ox, oy) to (nx, ny). If the destination is outside terrain,
 * slide along the wall instead of stopping dead.
 */
export function moveWithCollision(
  ox: number, oy: number,
  nx: number, ny: number,
  depth: DepthBand = "deep",
): { x: number; y: number; hitWall: boolean } {
  if (isPassable(nx, ny, depth)) {
    return { x: nx, y: ny, hitWall: false };
  }

  // Try sliding along each axis independently
  if (isPassable(nx, oy, depth)) {
    return { x: nx, y: oy, hitWall: true };
  }
  if (isPassable(ox, ny, depth)) {
    return { x: ox, y: ny, hitWall: true };
  }

  // Can't move at all — stay put
  return { x: ox, y: oy, hitWall: true };
}

/**
 * Find a random passable point within a radius range of a center point.
 * Uses rejection sampling with the terrain SDF.
 */
export function findPassablePoint(
  rng: () => number,
  centerX: number,
  centerY: number,
  radiusMin: number,
  radiusMax: number,
  maxAttempts = 80,
  depth: DepthBand = "deep",
): { x: number; y: number } | null {
  for (let i = 0; i < maxAttempts; i++) {
    const radius = radiusMin + (radiusMax - radiusMin) * rng();
    const angle = rng() * Math.PI * 2;
    const x = centerX + Math.cos(angle) * radius;
    const y = centerY + Math.sin(angle) * radius;
    if (isPassable(x, y, depth)) {
      return { x, y };
    }
  }
  return null;
}

// ─── Thermal Vents ──────────────────────────────────────────────────────────
// Placed at cave junctions where geothermal activity masks sonar.
// Player inside a vent's radius has noise masked but reduced ping range.

export const THERMAL_VENT_LOCATIONS: { x: number; y: number; depth: DepthBand; radius: number }[] = [
  { x: -300, y: 40, depth: "deep", radius: 30 },      // West Cavern — volcanic fissure
  { x: -40, y: 330, depth: "deep", radius: 28 },       // South Hall — hydrothermal field
  { x: -345, y: 250, depth: "abyss", radius: 25 },     // SW Grotto — deep vent cluster
  { x: 390, y: -290, depth: "abyss", radius: 22 },     // SE Abyss — pressure seep
  { x: 30, y: -310, depth: "periscope", radius: 26 },  // North Vault — shallow thermal
];

export function createThermalVents(): ThermalVent[] {
  return THERMAL_VENT_LOCATIONS.map((loc, i) => ({
    id: `vent-${i}`,
    x: loc.x,
    y: loc.y,
    radius: loc.radius,
    noiseLevel: 50,
    depth: loc.depth,
  }));
}

/** Check if a point is inside any thermal vent at the given depth */
export function isInThermalVent(
  x: number, y: number, depth: DepthBand, vents: ThermalVent[],
): ThermalVent | null {
  for (const v of vents) {
    if (v.depth !== depth) continue;
    const dist = Math.hypot(x - v.x, y - v.y);
    if (dist <= v.radius) return v;
  }
  return null;
}

// ─── Collapse Walls ─────────────────────────────────────────────────────────
// Weak tunnel sections that can be destroyed by torpedo impact.
// When collapsed, they create impassable obstacles blocking pursuit.

export const COLLAPSE_WALL_LOCATIONS: { x: number; y: number; depth: DepthBand }[] = [
  { x: -60, y: -180, depth: "deep" },    // Central↔North tunnel midpoint
  { x: 180, y: -30, depth: "deep" },      // Central↔East tunnel midpoint
  { x: -25, y: 185, depth: "deep" },      // Central↔South tunnel midpoint
  { x: -170, y: 25, depth: "periscope" }, // Central↔West tunnel midpoint
  { x: -310, y: 145, depth: "abyss" },    // West↔SW Grotto tunnel midpoint
  { x: -100, y: 380, depth: "deep" },     // South↔Dead End tunnel midpoint
];

export function createCollapseWalls(): CollapseWall[] {
  return COLLAPSE_WALL_LOCATIONS.map((loc, i) => ({
    id: `cwall-${i}`,
    x: loc.x,
    y: loc.y,
    radius: 18,
    depth: loc.depth,
    collapsed: false,
  }));
}

/** Check if a point is blocked by a collapsed wall */
export function isBlockedByCollapse(
  x: number, y: number, depth: DepthBand, walls: CollapseWall[],
): boolean {
  for (const w of walls) {
    if (!w.collapsed) continue;
    if (w.depth !== depth) continue;
    if (Math.hypot(x - w.x, y - w.y) < w.radius) return true;
  }
  return false;
}

// ─── Leviathan Patrol Routes ────────────────────────────────────────────────
// Fixed waypoint loops through cave systems for the leviathan boss.

export const LEVIATHAN_ROUTES: { x: number; y: number }[][] = [
  // Route A: Central → North → East → South → Central (main loop)
  [
    { x: 0, y: 0 }, { x: 30, y: -310 }, { x: 320, y: -70 },
    { x: -40, y: 330 }, { x: 0, y: 0 },
  ],
  // Route B: West → NW → Central → SW → West (western loop)
  [
    { x: -300, y: 40 }, { x: -410, y: -130 }, { x: 0, y: 0 },
    { x: -345, y: 250 }, { x: -300, y: 40 },
  ],
];
