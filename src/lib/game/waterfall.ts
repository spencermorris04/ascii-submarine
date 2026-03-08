/**
 * Waterfall / spectrogram data engine.
 *
 * Pure functions — no DOM or React.  Produces Float32Array rows (one per game
 * tick) that the canvas component renders as a scrolling acoustic waterfall.
 *
 * Each row is 360 values (one per degree of bearing, 0-359).  The value
 * represents acoustic intensity at that bearing: 0 = silence, 1 = saturated.
 */

import type { Contact, GameState, MonsterStage } from "./types";

// ─── Ring buffer ──────────────────────────────────────────────────────────────

export interface WaterfallBuffer {
  rows: Float32Array[];
  head: number;
  capacity: number;
}

export function createWaterfallBuffer(capacity: number): WaterfallBuffer {
  const rows: Float32Array[] = [];
  for (let i = 0; i < capacity; i++) {
    rows.push(new Float32Array(360));
  }
  return { rows, head: 0, capacity };
}

/** Push a new row into the ring buffer, overwriting the oldest. */
export function pushRow(buffer: WaterfallBuffer, row: Float32Array): void {
  buffer.rows[buffer.head] = row;
  buffer.head = (buffer.head + 1) % buffer.capacity;
}

/** Read a row by age (0 = newest, 1 = one tick ago, etc.). */
export function getRow(buffer: WaterfallBuffer, age: number): Float32Array {
  const idx = (buffer.head - 1 - age + buffer.capacity * 2) % buffer.capacity;
  return buffer.rows[idx];
}

// ─── Seeded noise helper ──────────────────────────────────────────────────────

function hashNoise(tick: number, deg: number): number {
  // Fast deterministic noise from tick + degree
  let h = (tick * 374761393 + deg * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 15), h | 1);
  h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
  return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
}

// ─── Gaussian peak ────────────────────────────────────────────────────────────

/** Add a Gaussian intensity peak centered at `centerDeg` with given width (sigma). */
function addGaussianPeak(
  row: Float32Array,
  centerDeg: number,
  sigma: number,
  intensity: number,
): void {
  // Only fill ±(3*sigma) degrees to avoid full 360 loop
  const span = Math.ceil(sigma * 3);
  for (let offset = -span; offset <= span; offset++) {
    const deg = ((centerDeg + offset) % 360 + 360) % 360;
    const g = Math.exp(-0.5 * (offset / sigma) ** 2);
    row[deg] = Math.min(1, row[deg] + g * intensity);
  }
}

// ─── Contact bearing helper ───────────────────────────────────────────────────

function bearingTo(px: number, py: number, cx: number, cy: number): number {
  const dx = cx - px;
  const dy = cy - py;
  const rad = Math.atan2(dx, -dy); // north = 0
  return ((rad * 180 / Math.PI) % 360 + 360) % 360;
}

function distanceTo(px: number, py: number, cx: number, cy: number): number {
  return Math.hypot(cx - px, cy - py);
}

// ─── Main row generation ──────────────────────────────────────────────────────

const PING_RANGE = 88;

export interface WaterfallInput {
  state: GameState;
}

/**
 * Generate one spectrogram row for the current game tick.
 *
 * Layers:
 *   1. Noise floor (depth + speed + per-degree flicker)
 *   2. Contact acoustic signatures
 *   3. Ping flash
 *   4. Own-ship noise
 */
export function generateSpectrogramRow(input: WaterfallInput): Float32Array {
  const { state } = input;
  const row = new Float32Array(360);
  const { player, contacts, tick, pingFlash } = state;

  // ── Layer 1: Noise floor ────────────────────────────────────────────────────
  const depthNoise =
    player.depth === "surface" ? 0.12 :
    player.depth === "periscope" ? 0.08 :
    player.depth === "deep" ? 0.05 :
    0.03; // abyss
  const speedNoise =
    player.speed === "flank" ? 0.06 :
    player.speed === "standard" ? 0.03 :
    0.01; // silent
  const baseNoise = depthNoise + speedNoise;

  for (let d = 0; d < 360; d++) {
    row[d] = baseNoise * (0.4 + 0.6 * hashNoise(tick, d));
  }

  // ── Layer 2: Contact signatures ─────────────────────────────────────────────
  for (const contact of contacts) {
    if (!contact.alive) continue;

    const bearing = bearingTo(player.x, player.y, contact.x, contact.y);
    const dist = distanceTo(player.x, player.y, contact.x, contact.y);
    if (dist > PING_RANGE * 1.5) continue; // too far to register acoustically

    const distFactor = 1 - dist / (PING_RANGE * 1.5); // 1 at range 0, 0 at max

    switch (contact.type) {
      case "submarine": {
        // Narrow tonal — sigma 2-4 depending on AI state
        const sigma = contact.aiState === "attack" || contact.aiState === "firing-solution" ? 4 : 2;
        // Moving subs are louder
        const baseIntensity = contact.aiState === "search" ? 0.3 : 0.5;
        const intensity = baseIntensity * distFactor;
        if (intensity > 0.02) {
          addGaussianPeak(row, bearing, sigma, intensity);
        }
        break;
      }

      case "boat": {
        // Loud broadband surface vessel
        const sigma = 6 + 2 * hashNoise(tick * 3, Math.round(bearing));
        const intensity = 0.7 * distFactor;
        if (intensity > 0.02) {
          addGaussianPeak(row, bearing, sigma, intensity);
        }
        break;
      }

      case "destroyer": {
        // Very loud broadband — distinctive propeller pattern
        const sigma = 10 + 2 * hashNoise(tick * 5, Math.round(bearing));
        const propPulse = 0.7 + 0.3 * Math.sin(tick * 0.4);
        const intensity = 0.85 * distFactor * propPulse;
        if (intensity > 0.02) {
          addGaussianPeak(row, bearing, sigma, intensity);
        }
        break;
      }

      case "monster": {
        addMonsterSignature(row, contact, bearing, dist, distFactor, tick);
        break;
      }

      case "echo-hunter": {
        // Invisible normally, brief intense flash on ping
        if (state.pingFlash > 0 && contact.revealedTicks > 0) {
          const intensity = 0.9 * distFactor * (state.pingFlash / 6);
          addGaussianPeak(row, bearing, 5, intensity);
        }
        break;
      }

      case "mimic": {
        // Subtly wrong signature — slightly wider than a real sub
        const sigma = 5; // wider than normal sub (2-4)
        const intensity = 0.35 * distFactor;
        if (intensity > 0.02) {
          addGaussianPeak(row, bearing, sigma, intensity);
        }
        break;
      }

      case "depth-worm": {
        // Vertical stripe across all bearings at the worm's "frequency"
        const wormFreq = Math.round(bearing) % 360;
        const stripeIntensity = 0.2 * distFactor;
        // Thin vertical line
        addGaussianPeak(row, wormFreq, 2, stripeIntensity);
        // Plus a faint broadband presence
        for (let d = 0; d < 360; d += 30) {
          row[d] = Math.min(1, row[d] + 0.03 * distFactor);
        }
        break;
      }

      case "the-choir": {
        // Harmonic interference pattern between choir members
        const choirMembers = contacts.filter((c) => c.type === "the-choir" && c.alive);
        const intensity = 0.5 * distFactor;
        // Each member produces a tone, but they beat against each other
        const beatFreq = 0.3 + choirMembers.indexOf(contact) * 0.1;
        const modulation = 0.5 + 0.5 * Math.sin(tick * beatFreq);
        addGaussianPeak(row, bearing, 8, intensity * modulation);
        break;
      }

      case "obstacle": {
        // Very faint — only appears after ping reveal
        if (contact.revealedTicks > 0) {
          const intensity = 0.12 * distFactor;
          if (intensity > 0.02) {
            addGaussianPeak(row, bearing, 1.5, intensity);
          }
        }
        break;
      }
    }
  }

  // ── Layer 3: Ping flash ─────────────────────────────────────────────────────
  if (pingFlash > 0) {
    const flashIntensity = 0.4 * (pingFlash / 6); // fades over 6 ticks
    for (let d = 0; d < 360; d++) {
      row[d] = Math.min(1, row[d] + flashIntensity * (0.6 + 0.4 * hashNoise(tick + 999, d)));
    }

    // Ping-revealed contacts get an extra bright return
    for (const contact of contacts) {
      if (!contact.alive || contact.revealedTicks <= 0) continue;
      const bearing = bearingTo(player.x, player.y, contact.x, contact.y);
      const dist = distanceTo(player.x, player.y, contact.x, contact.y);
      if (dist > PING_RANGE) continue;
      const returnIntensity = 0.6 * (1 - dist / PING_RANGE) * (pingFlash / 6);
      addGaussianPeak(row, bearing, 3, returnIntensity);
    }
  }

  // ── Layer 4: Own-ship noise ─────────────────────────────────────────────────
  const headingDeg = Math.round(player.heading) % 360;
  const selfNoise =
    player.speed === "flank" ? 0.15 :
    player.speed === "standard" ? 0.07 :
    0.02;
  addGaussianPeak(row, headingDeg, 15, selfNoise);

  return row;
}

// ─── Monster waterfall signature ──────────────────────────────────────────────

function addMonsterSignature(
  row: Float32Array,
  contact: Contact,
  bearing: number,
  dist: number,
  distFactor: number,
  tick: number,
): void {
  const stage: MonsterStage = contact.monsterStage ?? "dormant";

  switch (stage) {
    case "dormant":
      // Invisible
      break;

    case "stalking": {
      // Faint wide smear with organic pulsing
      const pulse = 0.5 + 0.5 * Math.sin(tick * 0.15);
      const intensity = 0.15 * distFactor * pulse;
      if (intensity > 0.01) {
        addGaussianPeak(row, bearing, 18, intensity);
      }
      break;
    }

    case "approaching": {
      // Wider, with sweeping modulation
      const sweep = Math.sin(tick * 0.2) * 10;
      const intensity = 0.45 * distFactor;
      addGaussianPeak(row, bearing + sweep, 25, intensity);
      break;
    }

    case "striking": {
      // Huge saturated signature
      const intensity = 0.8 * Math.min(1, distFactor * 1.5);
      addGaussianPeak(row, bearing, 60, intensity);
      break;
    }
  }
}

// ─── Color mapping ────────────────────────────────────────────────────────────

/**
 * Map intensity (0-1) to an RGB color in the green phosphor palette.
 */
export function intensityToColor(i: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, i));

  if (t < 0.5) {
    // Dark green-black to medium green
    const f = t / 0.5;
    return [
      Math.round(0 + 20 * f),
      Math.round(8 + 140 * f),
      Math.round(0 + 30 * f),
    ];
  }

  // Medium green to bright white-green bloom
  const f = (t - 0.5) / 0.5;
  return [
    Math.round(20 + 180 * f),
    Math.round(148 + 107 * f),
    Math.round(30 + 160 * f),
  ];
}
