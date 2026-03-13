/**
 * audio-engine.ts — Professional-grade audio engine for ASCII Submarine
 *
 * Architecture:
 *   Pure calculation functions (testable without Web Audio) sit at the top.
 *   The AudioEngine class consumes them at runtime with real Web Audio / Tone.js.
 *   Nine new audio features layered on top of the existing cue + ambient system:
 *
 *   1. Spatial panning        — stereo pan from relative bearing
 *   2. Distance attenuation   — volume falloff with range
 *   3. Cue cooldown / dedup   — per-cue minimum replay interval
 *   4. Priority & ducking     — critical sounds duck the mix
 *   5. Depth-adaptive acoustics — reverb / LPF / delay shift per depth band
 *   6. Heartbeat layer        — BPM + volume scale with hull / stress
 *   7. Sonar return echoes    — delayed blips after ping, panned per-contact
 *   8. Hull creak system      — random stress sounds scale with depth + damage
 *   9. Phase transition stingers — musical phrases on phase changes
 */

import type {
  AudioCue,
  Contact,
  DepthBand,
  EndingType,
  GameState,
  MissionPhase,
  SpeedMode,
} from "./types";

// ════════════════════════════════════════════════════════════════════════════════
// 1. SPATIAL AUDIO — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/**
 * Convert a relative bearing (degrees, 0 = ahead, positive = clockwise)
 * into a stereo pan value in [-1, 1].
 *
 * Uses a sine curve so that:
 *   0°   → 0   (center)
 *   90°  → 1   (hard right)
 *   180° → 0   (behind, centered)
 *   270° → -1  (hard left)
 */
export function bearingToPan(playerHeading: number, absoluteBearing: number): number {
  const rel = ((absoluteBearing - playerHeading) % 360 + 360) % 360; // 0..360
  return Math.sin((rel * Math.PI) / 180);
}

/**
 * Map a distance to a gain multiplier (0..1).
 * Linear falloff from 1 at distance=0 to `minGain` at distance=maxDistance,
 * clamped at both ends.
 */
export function distanceToGain(
  distance: number,
  maxDistance: number = 120,
  minGain: number = 0.15,
): number {
  if (distance <= 0) return 1;
  if (distance >= maxDistance) return minGain;
  return 1 - (1 - minGain) * (distance / maxDistance);
}

/** Options for spatial playback of a cue. */
export interface SpatialOptions {
  bearing: number;   // absolute bearing to sound source
  distance: number;  // distance in game units
  playerHeading: number;
}

// ════════════════════════════════════════════════════════════════════════════════
// 2. DISTANCE ATTENUATION — see distanceToGain above
// ════════════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════════════
// 3. CUE COOLDOWN / DEDUPLICATION — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/** Default minimum milliseconds between repeat plays of each cue. */
export const CUE_COOLDOWNS: Record<AudioCue, number> = {
  "ping":             800,
  "launch":           600,
  "damage":           300,
  "monster":          2000,
  "terminal":         50,
  "success":          1500,
  "depth-charge":     400,
  "explosion":        250,
  "proximity-alert":  500,
  "contact-new":      200,
  "hull-scrape":      600,
  "ballast":          1000,
  "warning":          400,
  "torpedo-incoming": 500,
  "emergency-blow":   2000,
  "knuckle":          1500,
  "barnacle":         2000,
  "sonobuoy":         400,
  "collapse":         2000,
  "leviathan":        3000,
  "noisemaker":       800,
};

/**
 * Check whether a cue can play given cooldown constraints.
 * Returns true if enough time has passed since the last play.
 */
export function canPlayCue(
  cue: AudioCue,
  lastPlayedTimes: ReadonlyMap<string, number>,
  nowMs: number,
  cooldowns: Record<string, number> = CUE_COOLDOWNS,
): boolean {
  const cooldown = cooldowns[cue] ?? 0;
  const lastPlayed = lastPlayedTimes.get(cue);
  if (lastPlayed === undefined) return true;
  return nowMs - lastPlayed >= cooldown;
}

// ════════════════════════════════════════════════════════════════════════════════
// 4. PRIORITY & DUCKING — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

export type CuePriority = "critical" | "high" | "medium" | "low";

const PRIORITY_RANK: Record<CuePriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/** Priority classification for each cue type. */
export const CUE_PRIORITIES: Record<AudioCue, CuePriority> = {
  "damage":           "critical",
  "torpedo-incoming": "critical",
  "emergency-blow":   "critical",
  "collapse":         "critical",
  "leviathan":        "critical",
  "explosion":        "high",
  "depth-charge":     "high",
  "proximity-alert":  "high",
  "warning":          "high",
  "monster":          "high",
  "ping":             "medium",
  "launch":           "medium",
  "success":          "medium",
  "hull-scrape":      "medium",
  "ballast":          "medium",
  "knuckle":          "medium",
  "barnacle":         "medium",
  "noisemaker":       "medium",
  "sonobuoy":         "medium",
  "contact-new":      "low",
  "terminal":         "low",
};

export function getCuePriority(cue: AudioCue): CuePriority {
  return CUE_PRIORITIES[cue] ?? "low";
}

/** Returns the gain multiplier to apply to the ambient/mix when ducking. */
export function getDuckGain(priority: CuePriority): number {
  switch (priority) {
    case "critical": return 0.25;  // duck mix to 25%
    case "high":     return 0.50;
    case "medium":   return 0.80;
    case "low":      return 1.00;  // no ducking
  }
}

/** Duration in ms to hold the duck before releasing. */
export function getDuckHoldMs(priority: CuePriority): number {
  switch (priority) {
    case "critical": return 600;
    case "high":     return 400;
    case "medium":   return 200;
    case "low":      return 0;
  }
}

/** Duration in ms to release (fade back up) from duck. */
export const DUCK_RELEASE_MS = 800;

/**
 * Whether a new cue's priority should trigger ducking.
 * Only ducks if priority is high or critical.
 */
export function shouldDuck(priority: CuePriority): boolean {
  return PRIORITY_RANK[priority] >= PRIORITY_RANK.high;
}

// ════════════════════════════════════════════════════════════════════════════════
// 5. DEPTH-ADAPTIVE ACOUSTICS — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

export interface DepthAcoustics {
  /** Low-pass filter cutoff Hz */
  lpfCutoff: number;
  /** Reverb decay time in seconds */
  reverbDecay: number;
  /** Reverb wet/dry mix 0..1 */
  reverbWet: number;
  /** Ping-pong delay wet 0..1 */
  delayWet: number;
  /** Delay feedback 0..1 */
  delayFeedback: number;
}

/**
 * Compute effects bus parameters for a given depth band.
 * Deeper water = lower LPF cutoff (more muffled), longer reverb, more echo.
 */
export function getDepthAcoustics(depth: DepthBand): DepthAcoustics {
  switch (depth) {
    case "surface":
      return { lpfCutoff: 4200, reverbDecay: 1.8, reverbWet: 0.20, delayWet: 0.08, delayFeedback: 0.10 };
    case "periscope":
      return { lpfCutoff: 3200, reverbDecay: 2.8, reverbWet: 0.30, delayWet: 0.12, delayFeedback: 0.15 };
    case "deep":
      return { lpfCutoff: 2200, reverbDecay: 4.5, reverbWet: 0.42, delayWet: 0.18, delayFeedback: 0.22 };
    case "abyss":
      return { lpfCutoff: 1400, reverbDecay: 6.5, reverbWet: 0.55, delayWet: 0.25, delayFeedback: 0.30 };
  }
}

// ════════════════════════════════════════════════════════════════════════════════
// 6. HEARTBEAT LAYER — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/**
 * Compute heartbeat BPM from hull and stress values.
 * Normal resting rate ~60 BPM, increases as danger rises.
 *   hull 100 + stress 0  → 55 BPM (calm)
 *   hull  50 + stress 50 → 90 BPM (tense)
 *   hull  20 + stress 80 → 140 BPM (panicking)
 */
export function getHeartbeatBpm(hull: number, stress: number): number {
  const hullFactor = 1 - Math.max(0, Math.min(100, hull)) / 100;     // 0 at full hull, 1 at zero
  const stressFactor = Math.max(0, Math.min(100, stress)) / 100;      // 0 calm, 1 maxed
  const danger = hullFactor * 0.6 + stressFactor * 0.4;               // weighted blend
  return 55 + danger * 95;                                             // 55..150 BPM
}

/**
 * Compute heartbeat volume.  Inaudible when safe, becomes prominent as danger rises.
 * Returns a gain value 0..0.06.
 */
export function getHeartbeatVolume(hull: number, stress: number): number {
  const hullFactor = 1 - Math.max(0, Math.min(100, hull)) / 100;
  const stressFactor = Math.max(0, Math.min(100, stress)) / 100;
  const danger = Math.max(hullFactor, stressFactor);
  // Only audible above 40% danger
  if (danger < 0.4) return 0;
  return (danger - 0.4) / 0.6 * 0.06;
}

/**
 * Convert BPM to the interval in seconds between heartbeat "lub-dub" pairs.
 */
export function bpmToInterval(bpm: number): number {
  return 60 / Math.max(1, bpm);
}

// ════════════════════════════════════════════════════════════════════════════════
// 7. SONAR RETURN ECHOES — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/** Speed of sound in water for echo delay calculation (game units per second). */
export const SOUND_SPEED = 80;

export interface EchoTarget {
  bearing: number;    // absolute bearing to contact
  distance: number;   // distance in game units
  type: string;       // contact type for timbre variation
}

/**
 * Compute the delay in seconds for a sonar echo to return from a target.
 * Round-trip: sound goes out and comes back.
 */
export function getEchoDelay(distance: number, soundSpeed: number = SOUND_SPEED): number {
  return Math.max(0.05, (distance * 2) / soundSpeed);
}

/**
 * Compute echo volume — farther targets return weaker echoes.
 * Uses inverse-square falloff (realistic acoustic propagation).
 */
export function getEchoVolume(distance: number, maxRange: number = 100): number {
  if (distance <= 0) return 1;
  if (distance >= maxRange) return 0;
  const normalized = distance / maxRange;
  return Math.max(0, 1 - normalized * normalized);
}

/**
 * Extract echo targets from current game state contacts.
 * Only includes alive contacts within ping range.
 */
export function extractEchoTargets(
  state: GameState,
  pingRange: number = 100,
): EchoTarget[] {
  const { x: px, y: py } = state.player;
  const targets: EchoTarget[] = [];

  for (const c of state.contacts) {
    if (!c.alive) continue;
    const dx = c.x - px;
    const dy = c.y - py;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > pingRange) continue;
    const bearing = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    targets.push({ bearing, distance: dist, type: c.type });
  }

  return targets;
}

// ════════════════════════════════════════════════════════════════════════════════
// 8. HULL CREAK SYSTEM — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/** Depth multiplier for creak probability. */
const CREAK_DEPTH_MULT: Record<DepthBand, number> = {
  surface:   0.05,
  periscope: 0.15,
  deep:      0.40,
  abyss:     0.80,
};

/**
 * Probability (0..1) of a hull creak per check interval.
 * Increases with depth and hull damage.
 */
export function getCreakProbability(hull: number, depth: DepthBand): number {
  const depthMult = CREAK_DEPTH_MULT[depth];
  const hullDamage = 1 - Math.max(0, Math.min(100, hull)) / 100; // 0 at full, 1 at empty
  // Base chance from depth, boosted by hull damage
  return Math.min(1, depthMult + hullDamage * 0.3);
}

/**
 * Determine if a creak should play on this check.
 * @param rng - random number 0..1
 */
export function shouldCreak(hull: number, depth: DepthBand, rng: number): boolean {
  return rng < getCreakProbability(hull, depth);
}

/** How many ticks between creak checks. */
export const CREAK_CHECK_INTERVAL_TICKS = 12;

// Creak timbre variations
export type CreakVariant = "groan" | "ping-stress" | "rivet-pop" | "plate-flex";

/** Pick a random creak variant. */
export function pickCreakVariant(rng: number): CreakVariant {
  const variants: CreakVariant[] = ["groan", "ping-stress", "rivet-pop", "plate-flex"];
  return variants[Math.floor(rng * variants.length)];
}

// ════════════════════════════════════════════════════════════════════════════════
// 9. PHASE TRANSITION STINGERS — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

export type StingerType =
  | "mission-start"
  | "extraction-available"
  | "mission-success"
  | "mission-failure"
  | "consumed"          // eldritch death
  | null;

/**
 * Determine which stinger (if any) to play on a phase transition.
 */
export function getPhaseStinger(
  prevPhase: MissionPhase,
  newPhase: MissionPhase,
  ending: EndingType,
): StingerType {
  // Briefing → Hunting = mission start
  if (prevPhase === "briefing" && newPhase === "hunting") return "mission-start";

  // Hunting → Extraction = extraction available
  if (prevPhase === "hunting" && newPhase === "extraction") return "extraction-available";

  // Any → Complete
  if (newPhase === "complete" && prevPhase !== "complete") {
    if (ending === "consumed") return "consumed";
    if (ending === "destroyed" || ending === "depleted") return "mission-failure";
    return "mission-success";
  }

  // Any → Failed
  if (newPhase === "failed" && prevPhase !== "failed") {
    if (ending === "consumed") return "consumed";
    return "mission-failure";
  }

  return null;
}

// ════════════════════════════════════════════════════════════════════════════════
// AMBIENT PARAMETER EXTRACTION — Pure functions (extracted from audio.ts)
// ════════════════════════════════════════════════════════════════════════════════

export interface EngineAudioParams {
  freq: number;
  vol: number;
}

export function computeEngineParams(speed: SpeedMode): EngineAudioParams {
  switch (speed) {
    case "silent":   return { freq: 58,  vol: 0.007 };
    case "standard": return { freq: 82,  vol: 0.024 };
    case "flank":    return { freq: 118, vol: 0.050 };
  }
}

export interface WaterNoiseParams {
  freq: number;
  vol: number;
}

export function computeWaterNoiseParams(depth: DepthBand): WaterNoiseParams {
  switch (depth) {
    case "surface":   return { vol: 0.042, freq: 320 };
    case "periscope": return { vol: 0.030, freq: 200 };
    case "deep":      return { vol: 0.018, freq: 100 };
    case "abyss":     return { vol: 0.012, freq: 55  };
  }
}

export interface MonsterAudioParams {
  vol: number;
  lfoDepth: number;
  lfoRate: number;
}

export function computeMonsterParams(contacts: readonly Contact[]): MonsterAudioParams {
  const monster = contacts.find(c =>
    (c.type === "monster" || c.type === "echo-hunter" || c.type === "mimic" ||
     c.type === "depth-worm" || c.type === "the-choir" || c.type === "leviathan") && c.alive
  );
  if (!monster || monster.monsterStage === "dormant")
    return { vol: 0.00001, lfoDepth: 0, lfoRate: 0.3 };
  if (monster.monsterStage === "stalking")
    return { vol: 0.030, lfoDepth: 5, lfoRate: 0.22 };
  if (monster.monsterStage === "approaching")
    return { vol: 0.065, lfoDepth: 11, lfoRate: 0.40 };
  return { vol: 0.100, lfoDepth: 18, lfoRate: 0.65 }; // striking
}

export interface DepthPressureParams {
  vol: number;
  lfoDepth: number;
  lfoRate: number;
}

export function computeDepthPressure(depth: DepthBand): DepthPressureParams {
  switch (depth) {
    case "surface":   return { vol: 0.00001, lfoDepth: 0,  lfoRate: 0.15 };
    case "periscope": return { vol: 0.00001, lfoDepth: 0,  lfoRate: 0.15 };
    case "deep":      return { vol: 0.018,   lfoDepth: 5,  lfoRate: 0.15 };
    case "abyss":     return { vol: 0.040,   lfoDepth: 13, lfoRate: 0.24 };
  }
}

export function computeShepardParams(depth: DepthBand, stress: number, corruption: number) {
  const centerLog2Map: Record<DepthBand, number> = {
    surface:   Math.log2(480),
    periscope: Math.log2(300),
    deep:      Math.log2(170),
    abyss:     Math.log2(90),
  };
  const volMap: Record<DepthBand, number> = {
    surface:   0.006,
    periscope: 0.008,
    deep:      0.010,
    abyss:     0.014,
  };
  const hullStress = Math.max(0, (stress - 20) / 80);
  return {
    centerLog2: centerLog2Map[depth],
    descentRate: 0.04 + hullStress * 0.10 + corruption * 0.0008,
    masterVol: volMap[depth],
  };
}

// ════════════════════════════════════════════════════════════════════════════════
// 10. BATTERY DRAIN WARNING — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/**
 * Compute battery warning oscillator frequency.
 * Starts at a slow, subtle pulse and accelerates as battery drops.
 *   battery 30% → 0.8 Hz (gentle pulse)
 *   battery 15% → 2.0 Hz (urgent)
 *   battery  5% → 4.0 Hz (critical)
 */
export function getBatteryWarningRate(battery: number): number {
  if (battery >= 30) return 0;
  const urgency = 1 - Math.max(0, battery) / 30; // 0 at 30%, 1 at 0%
  return 0.8 + urgency * 3.2;
}

/**
 * Compute battery warning volume (gain 0..0.04).
 * Silent above 30%, fades in below.
 */
export function getBatteryWarningVolume(battery: number): number {
  if (battery >= 30) return 0;
  const urgency = 1 - Math.max(0, battery) / 30;
  return urgency * 0.04;
}

/**
 * Compute battery warning pitch. Drops as battery drains for ominous feel.
 * Returns Hz.
 */
export function getBatteryWarningPitch(battery: number): number {
  if (battery >= 30) return 220;
  const urgency = 1 - Math.max(0, battery) / 30;
  return 220 - urgency * 80; // 220 Hz → 140 Hz
}

// ════════════════════════════════════════════════════════════════════════════════
// 11. CONTACT CLASSIFICATION SIGNATURES — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

export type ContactSignature = "prop-rhythm" | "heavy-thrum" | "bio-pulse" | "electric-hum" | "silent";

/**
 * Map contact types to their acoustic signature class.
 */
export function getContactSignature(contactType: string): ContactSignature {
  switch (contactType) {
    case "submarine":
    case "ambush-sub":
    case "noisemaker-sub":
      return "prop-rhythm";
    case "destroyer":
    case "frigate":
    case "hunter-killer":
      return "heavy-thrum";
    case "monster":
    case "echo-hunter":
    case "mimic":
    case "depth-worm":
    case "the-choir":
    case "leviathan":
    case "barnacle-swarm":
      return "bio-pulse";
    case "sonobuoy":
      return "electric-hum";
    default:
      return "silent";
  }
}

export interface SignatureParams {
  /** Base frequency Hz */
  freq: number;
  /** LFO rate Hz (pulse rhythm) */
  lfoRate: number;
  /** Volume gain */
  vol: number;
}

/**
 * Compute audio parameters for a contact's acoustic signature.
 * Volume scales with proximity (louder when closer).
 */
export function computeSignatureParams(
  signature: ContactSignature,
  distance: number,
  maxRange: number = 80,
): SignatureParams {
  if (signature === "silent" || distance > maxRange) return { freq: 0, lfoRate: 0, vol: 0 };

  const proximity = 1 - Math.min(1, distance / maxRange);

  switch (signature) {
    case "prop-rhythm":
      return { freq: 95, lfoRate: 3.2, vol: proximity * 0.018 };
    case "heavy-thrum":
      return { freq: 65, lfoRate: 1.8, vol: proximity * 0.022 };
    case "bio-pulse":
      return { freq: 32, lfoRate: 0.6, vol: proximity * 0.025 };
    case "electric-hum":
      return { freq: 440, lfoRate: 8.0, vol: proximity * 0.012 };
  }
}

// ════════════════════════════════════════════════════════════════════════════════
// 12. SPEED TRANSITION SOUNDS — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

export type SpeedTransition = "throttle-up" | "throttle-down" | "cavitation" | null;

/**
 * Determine what speed transition sound to play when speed changes.
 */
export function getSpeedTransition(prevSpeed: SpeedMode, newSpeed: SpeedMode): SpeedTransition {
  if (prevSpeed === newSpeed) return null;
  const rank: Record<SpeedMode, number> = { silent: 0, standard: 1, flank: 2 };
  if (rank[newSpeed] > rank[prevSpeed]) {
    // Flank from any other speed = cavitation burst
    return newSpeed === "flank" ? "cavitation" : "throttle-up";
  }
  return "throttle-down";
}

// ════════════════════════════════════════════════════════════════════════════════
// 13. TORPEDO TRACKING TONE — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/**
 * Compute tracking tone frequency based on torpedo-to-target distance.
 * Uses Doppler-like frequency shift: higher pitch = closing, lower = receding.
 *   close (< 10u) → 880 Hz (high urgency)
 *   mid   (~50u)  → 440 Hz (nominal)
 *   far   (>100u) → 220 Hz (distant)
 */
export function getTorpedoTrackingFreq(distToTarget: number): number {
  const normalized = Math.min(1, Math.max(0, distToTarget / 100));
  return 880 - normalized * 660; // 880 Hz close → 220 Hz far
}

/**
 * Compute tracking tone volume. Fades out as torpedo gets very far.
 */
export function getTorpedoTrackingVolume(distToTarget: number): number {
  if (distToTarget > 120) return 0;
  return Math.min(0.02, 0.02 * (1 - distToTarget / 120));
}

/**
 * Compute tracking tone pulse rate. Faster pulsing as torpedo nears target.
 */
export function getTorpedoTrackingPulseRate(distToTarget: number): number {
  const normalized = Math.min(1, Math.max(0, distToTarget / 100));
  return 1 + (1 - normalized) * 7; // 1 Hz far → 8 Hz near
}

/**
 * Check if any torpedo trails are currently active (torpedo in flight).
 * Returns the closest torpedo's distance-to-target, or null if none active.
 */
export function getActiveTorpedoDistance(state: GameState): number | null {
  const activeTrails = state.torpedoTrails.filter(t => {
    const elapsed = state.tick - t.createdTick;
    return elapsed < t.duration && elapsed >= 0;
  });
  if (activeTrails.length === 0) return null;

  // Find the one closest to its target (most exciting)
  let minDist = Infinity;
  for (const t of activeTrails) {
    const progress = Math.min(1, (state.tick - t.createdTick) / t.duration);
    const curX = t.startX + (t.endX - t.startX) * progress;
    const curY = t.startY + (t.endY - t.startY) * progress;
    const dx = t.endX - curX;
    const dy = t.endY - curY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < minDist) minDist = dist;
  }
  return isFinite(minDist) ? minDist : null;
}

// ════════════════════════════════════════════════════════════════════════════════
// 14. UNDERWATER COMMS CRACKLE — Pure functions
// ════════════════════════════════════════════════════════════════════════════════

/**
 * Compute the intensity of radio crackle on comms.
 * Deeper depth + higher corruption = worse signal.
 * Returns 0..1.
 */
export function getCommsCrackleIntensity(depth: DepthBand, corruption: number): number {
  const depthFactor: Record<DepthBand, number> = {
    surface: 0.05,
    periscope: 0.15,
    deep: 0.35,
    abyss: 0.60,
  };
  const corruptionFactor = Math.min(1, Math.max(0, corruption) / 100) * 0.4;
  return Math.min(1, depthFactor[depth] + corruptionFactor);
}

/**
 * Compute crackle noise volume from intensity.
 */
export function getCommsCrackleVolume(intensity: number): number {
  return intensity * 0.035;
}

/**
 * Compute crackle filter frequency (bandpass center).
 * Higher intensity = more distortion artifacts at higher freqs.
 */
export function getCommsCrackleFilterFreq(intensity: number): number {
  return 1200 + intensity * 2800; // 1200 Hz clean → 4000 Hz corrupted
}

// ════════════════════════════════════════════════════════════════════════════════
// 15. DYNAMIC COMPRESSOR — Configuration (pure data)
// ════════════════════════════════════════════════════════════════════════════════

export interface CompressorConfig {
  threshold: number;  // dB
  ratio: number;
  attack: number;     // seconds
  release: number;    // seconds
  knee: number;       // dB
}

/**
 * Master bus compressor settings.
 * Prevents clipping during intense combat (multiple cues + ambient).
 * Moderate settings — transparent most of the time, catches peaks.
 */
export const MASTER_COMPRESSOR: CompressorConfig = {
  threshold: -18,
  ratio: 4,
  attack: 0.003,
  release: 0.15,
  knee: 6,
};

/**
 * Limiter on the final output — brick wall at -1 dBFS.
 * Catches anything the compressor misses.
 */
export const MASTER_LIMITER: CompressorConfig = {
  threshold: -1,
  ratio: 20,
  attack: 0.001,
  release: 0.05,
  knee: 0,
};

// ════════════════════════════════════════════════════════════════════════════════
// SPEED TRACKER — Detects speed changes for transition sounds
// ════════════════════════════════════════════════════════════════════════════════

export class SpeedTracker {
  private prevSpeed: SpeedMode = "standard";

  check(speed: SpeedMode): SpeedTransition {
    if (speed === this.prevSpeed) return null;
    const transition = getSpeedTransition(this.prevSpeed, speed);
    this.prevSpeed = speed;
    return transition;
  }

  reset(): void {
    this.prevSpeed = "standard";
  }

  getPrevSpeed(): SpeedMode { return this.prevSpeed; }
}

// ════════════════════════════════════════════════════════════════════════════════
// CUE OPTIONS — Combined options for playing a cue
// ════════════════════════════════════════════════════════════════════════════════

export interface CuePlayOptions {
  /** Spatial positioning for panning + distance attenuation */
  spatial?: SpatialOptions;
  /** Override priority for ducking */
  priority?: CuePriority;
  /** Skip cooldown check */
  force?: boolean;
}

// ════════════════════════════════════════════════════════════════════════════════
// COOLDOWN TRACKER — Stateful but framework-agnostic
// ════════════════════════════════════════════════════════════════════════════════

export class CooldownTracker {
  private lastPlayed = new Map<string, number>();

  canPlay(cue: AudioCue, nowMs: number = Date.now()): boolean {
    return canPlayCue(cue, this.lastPlayed, nowMs);
  }

  record(cue: AudioCue, nowMs: number = Date.now()): void {
    this.lastPlayed.set(cue, nowMs);
  }

  reset(): void {
    this.lastPlayed.clear();
  }

  /** Get the map for testing/inspection. */
  getLastPlayedTimes(): ReadonlyMap<string, number> {
    return this.lastPlayed;
  }
}

// ════════════════════════════════════════════════════════════════════════════════
// PHASE TRACKER — Detects phase transitions for stingers
// ════════════════════════════════════════════════════════════════════════════════

export class PhaseTracker {
  private prevPhase: MissionPhase = "briefing";
  private prevEnding: EndingType = null;

  /**
   * Check current state for a phase transition. Returns a stinger type if one
   * should play, or null if no transition occurred.
   */
  check(phase: MissionPhase, ending: EndingType): StingerType {
    if (phase === this.prevPhase && ending === this.prevEnding) return null;
    const stinger = getPhaseStinger(this.prevPhase, phase, ending);
    this.prevPhase = phase;
    this.prevEnding = ending;
    return stinger;
  }

  reset(): void {
    this.prevPhase = "briefing";
    this.prevEnding = null;
  }

  getPrevPhase(): MissionPhase { return this.prevPhase; }
  getPrevEnding(): EndingType { return this.prevEnding; }
}

// ════════════════════════════════════════════════════════════════════════════════
// CREAK SCHEDULER — Tracks when to check for hull creaks
// ════════════════════════════════════════════════════════════════════════════════

export class CreakScheduler {
  private lastCheckTick = -CREAK_CHECK_INTERVAL_TICKS;

  /**
   * Check if a creak should play. Returns a variant if yes, null if no.
   * @param tick    - current game tick
   * @param hull    - player hull %
   * @param depth   - current depth band
   * @param rng1    - random 0..1 for probability check
   * @param rng2    - random 0..1 for variant selection
   */
  check(tick: number, hull: number, depth: DepthBand, rng1: number, rng2: number): CreakVariant | null {
    if (tick - this.lastCheckTick < CREAK_CHECK_INTERVAL_TICKS) return null;
    this.lastCheckTick = tick;
    if (!shouldCreak(hull, depth, rng1)) return null;
    return pickCreakVariant(rng2);
  }

  reset(): void {
    this.lastCheckTick = -CREAK_CHECK_INTERVAL_TICKS;
  }
}
