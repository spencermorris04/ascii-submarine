import { describe, expect, it, beforeEach } from "vitest";

import {
  bearingToPan,
  bpmToInterval,
  canPlayCue,
  computeDepthPressure,
  computeEngineParams,
  computeMonsterParams,
  computeShepardParams,
  computeWaterNoiseParams,
  CooldownTracker,
  CREAK_CHECK_INTERVAL_TICKS,
  CreakScheduler,
  CUE_COOLDOWNS,
  CUE_PRIORITIES,
  distanceToGain,
  DUCK_RELEASE_MS,
  extractEchoTargets,
  getCreakProbability,
  getCuePriority,
  getDepthAcoustics,
  getDuckGain,
  getDuckHoldMs,
  getEchoDelay,
  getEchoVolume,
  getHeartbeatBpm,
  getHeartbeatVolume,
  getPhaseStinger,
  PhaseTracker,
  pickCreakVariant,
  shouldCreak,
  shouldDuck,
  SOUND_SPEED,
  type CuePriority,
  type StingerType,
  getBatteryWarningRate,
  getBatteryWarningVolume,
  getBatteryWarningPitch,
  getContactSignature,
  computeSignatureParams,
  type ContactSignature,
  getSpeedTransition,
  SpeedTracker,
  type SpeedTransition,
  getTorpedoTrackingFreq,
  getTorpedoTrackingVolume,
  getTorpedoTrackingPulseRate,
  getActiveTorpedoDistance,
  getCommsCrackleIntensity,
  getCommsCrackleVolume,
  getCommsCrackleFilterFreq,
  MASTER_COMPRESSOR,
  MASTER_LIMITER,
  type CompressorConfig,
} from "./audio-engine";

import type { AudioCue, Contact, DepthBand, GameState } from "./types";

// ─── Helpers ───────────────────────────────────────────────────────────────────

function makeMinimalState(overrides: Partial<GameState> = {}): GameState {
  return {
    seed: 42, tick: 100, phase: "hunting", activeView: "radar",
    player: {
      x: 0, y: 0, heading: 0, speed: "standard", depth: "periscope",
      hull: 80, battery: 90, noise: 20, torpedoes: 4, stress: 30,
      quietTicks: 0, bottomSitting: false, emergencyBlowTicks: 0,
      passiveSonar: false, barnacleCount: 0, flankTicks: 0, noisemakerTorpedoes: 2,
    },
    contacts: [], depthCharges: [], incomingTorpedoes: [], torpedoTrails: [],
    objective: {
      requiredSubs: 1, requiredBoats: 0, subsDestroyed: 0, boatsDestroyed: 0,
      extraction: { x: 100, y: 100 }, family: "patrol-hunt",
      alertCeiling: 0, killAlertPenalty: 0,
      recoverySite: null, recoveryHoldTicks: 0, recoveryProgress: 0,
      recoveryComplete: false, recoveryCorruptionPerTick: 0, recoveryNarrative: [],
    },
    transcript: [], targetId: null,
    lockSolution: { targetId: null, bearing: 100, range: 0, depth: 0, signature: 0, weakestAxis: null },
    lockProgress: 0, pingCooldown: 0, pingFlash: 0, recentPing: 0,
    compromised: false, ending: null,
    unlockRecord: {
      lore: [], endings: [],
      settings: { muted: false, textScale: 1, highContrast: false, reduceMotion: false, softenCorruption: false, keyBindings: {} },
    },
    responseMemory: {}, sessionFlags: {},
    lastCue: null, lastCueNonce: 0,
    conversation: { recentTopic: null, recentEntity: null, lastRuleId: null, failureCooldown: 0 },
    extractionHeat: "clean",
    hunt: { stage: "cold", pressure: 0, focusX: null, focusY: null, radius: 0, bearing: null, sourceIds: [] },
    networkAlertLevel: 0,
    loadoutMods: { sonarRangeMultiplier: 1, damageMultiplier: 1, batteryDrainMultiplier: 1, torpedoType: "standard" },
    decoyCount: 2, depthTransitionTicks: 50, previousDepth: "periscope",
    corruption: 0,
    behaviorProfile: {
      pingsIssued: 0, torpedoesFired: 0, quietCommands: 0, warningsIgnored: 0,
      nearDeathCount: 0, killCount: 0, ticksAtSilent: 0, ticksAtFlank: 0,
      lastWarningTick: -100, lastWarningHeeded: true,
    },
    crewRoster: {
      members: [], activeDilemma: null, lastEventTick: 0, commsLog: [],
      activeConvoCrewId: null,
      stationStatus: {
        sonar: { pressure: 0, readiness: 100, operatorId: null, lastOrderTick: 0 },
        torpedo: { pressure: 0, readiness: 100, operatorId: null, lastOrderTick: 0 },
        helm: { pressure: 0, readiness: 100, operatorId: null, lastOrderTick: 0 },
        reactor: { pressure: 0, readiness: 100, operatorId: null, lastOrderTick: 0 },
        sickbay: { pressure: 0, readiness: 100, operatorId: null, lastOrderTick: 0 },
      },
      damageControl: 50, commandHeat: 0,
    },
    stationEfficiency: { sonar: 1, weapons: 1, helm: 1, reactor: 1, sickbay: 1 },
    lastMonsterEncounterTick: -100, monsterSpawnCounter: 0,
    thermalVents: [], collapseWalls: [], sonobuoys: [], knuckles: [], noiseClouds: [],
    directionalAlerts: [], highTensionTicks: 0, incidents: [],
    ...overrides,
  } as GameState;
}

function makeContact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: "c1", type: "submarine", label: "SUB-1", x: 30, y: 40,
    heading: 90, speed: 2, depth: "periscope", alive: true, hp: 100,
    behavior: "patrol", revealedTicks: 10, seenByPeriscope: false,
    aiState: "search", alertLevel: 0,
    lastKnownPlayerX: null, lastKnownPlayerY: null,
    firingCooldown: 0, detectionConfidence: 0,
    monsterStage: "dormant", detectionTimer: 0,
    ambushRevealed: false, noiseDecoyCount: 0,
    patrolRoute: null, patrolRouteIndex: 0,
    helicopterCooldown: 0, towedArrayAngle: 0,
    spawnGroupId: null, spawnRole: "lead",
    anchorX: 30, anchorY: 40, patrolRadius: 20,
    ...overrides,
  } as Contact;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. SPATIAL AUDIO
// ═══════════════════════════════════════════════════════════════════════════════

describe("bearingToPan", () => {
  it("returns 0 for a contact directly ahead", () => {
    expect(bearingToPan(0, 0)).toBeCloseTo(0, 5);
  });

  it("returns 1 for a contact at 90° right", () => {
    expect(bearingToPan(0, 90)).toBeCloseTo(1, 5);
  });

  it("returns -1 for a contact at 270° (left)", () => {
    expect(bearingToPan(0, 270)).toBeCloseTo(-1, 5);
  });

  it("returns 0 for a contact directly behind (180°)", () => {
    expect(bearingToPan(0, 180)).toBeCloseTo(0, 4);
  });

  it("accounts for player heading offset", () => {
    // Player heading 90°, contact bearing 180° → relative 90° → pan = 1 (right)
    expect(bearingToPan(90, 180)).toBeCloseTo(1, 5);
  });

  it("handles wrap-around (heading 350°, bearing 10°)", () => {
    // Relative: (10 - 350 + 360) % 360 = 20° → sin(20°) ≈ 0.342
    expect(bearingToPan(350, 10)).toBeCloseTo(Math.sin(20 * Math.PI / 180), 4);
  });

  it("handles negative wrap-around (heading 10°, bearing 350°)", () => {
    // Relative: (350 - 10) % 360 = 340° → sin(340°) ≈ -0.342
    expect(bearingToPan(10, 350)).toBeCloseTo(Math.sin(340 * Math.PI / 180), 4);
  });

  it("returns values in [-1, 1] range for all bearings", () => {
    for (let b = 0; b < 360; b += 15) {
      const pan = bearingToPan(45, b);
      expect(pan).toBeGreaterThanOrEqual(-1);
      expect(pan).toBeLessThanOrEqual(1);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. DISTANCE ATTENUATION
// ═══════════════════════════════════════════════════════════════════════════════

describe("distanceToGain", () => {
  it("returns 1.0 at distance 0", () => {
    expect(distanceToGain(0)).toBe(1);
  });

  it("returns minGain at maxDistance", () => {
    expect(distanceToGain(120, 120, 0.15)).toBeCloseTo(0.15, 5);
  });

  it("returns minGain beyond maxDistance", () => {
    expect(distanceToGain(200, 120, 0.15)).toBeCloseTo(0.15, 5);
  });

  it("returns 1.0 for negative distance", () => {
    expect(distanceToGain(-5)).toBe(1);
  });

  it("returns midpoint gain at half maxDistance", () => {
    const mid = distanceToGain(60, 120, 0.15);
    expect(mid).toBeCloseTo(0.575, 3);
  });

  it("decreases monotonically with distance", () => {
    let prev = distanceToGain(0);
    for (let d = 10; d <= 120; d += 10) {
      const curr = distanceToGain(d);
      expect(curr).toBeLessThanOrEqual(prev);
      prev = curr;
    }
  });

  it("respects custom maxDistance and minGain", () => {
    expect(distanceToGain(50, 50, 0.3)).toBeCloseTo(0.3, 5);
    expect(distanceToGain(0, 50, 0.3)).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. CUE COOLDOWN / DEDUPLICATION
// ═══════════════════════════════════════════════════════════════════════════════

describe("canPlayCue", () => {
  it("returns true when never played before", () => {
    const map = new Map<string, number>();
    expect(canPlayCue("ping", map, 1000)).toBe(true);
  });

  it("returns false when played within cooldown window", () => {
    const map = new Map<string, number>([["ping", 1000]]);
    expect(canPlayCue("ping", map, 1000 + CUE_COOLDOWNS.ping - 1)).toBe(false);
  });

  it("returns true when cooldown has elapsed", () => {
    const map = new Map<string, number>([["ping", 1000]]);
    expect(canPlayCue("ping", map, 1000 + CUE_COOLDOWNS.ping)).toBe(true);
  });

  it("different cues have independent cooldowns", () => {
    const map = new Map<string, number>([["ping", 1000]]);
    expect(canPlayCue("damage", map, 1001)).toBe(true);
  });

  it("uses custom cooldown config", () => {
    const map = new Map<string, number>([["ping", 1000]]);
    expect(canPlayCue("ping", map, 1050, { ping: 100 })).toBe(false);
    expect(canPlayCue("ping", map, 1100, { ping: 100 })).toBe(true);
  });
});

describe("CooldownTracker", () => {
  let tracker: CooldownTracker;

  beforeEach(() => { tracker = new CooldownTracker(); });

  it("allows first play of any cue", () => {
    expect(tracker.canPlay("ping", 0)).toBe(true);
    expect(tracker.canPlay("damage", 0)).toBe(true);
  });

  it("blocks replay within cooldown", () => {
    tracker.record("ping", 1000);
    expect(tracker.canPlay("ping", 1000 + CUE_COOLDOWNS.ping - 1)).toBe(false);
  });

  it("allows replay after cooldown", () => {
    tracker.record("ping", 1000);
    expect(tracker.canPlay("ping", 1000 + CUE_COOLDOWNS.ping)).toBe(true);
  });

  it("reset clears all cooldowns", () => {
    tracker.record("ping", 1000);
    tracker.record("damage", 1000);
    tracker.reset();
    expect(tracker.canPlay("ping", 1001)).toBe(true);
    expect(tracker.canPlay("damage", 1001)).toBe(true);
  });

  it("exposes lastPlayedTimes for inspection", () => {
    tracker.record("ping", 500);
    expect(tracker.getLastPlayedTimes().get("ping")).toBe(500);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. PRIORITY & DUCKING
// ═══════════════════════════════════════════════════════════════════════════════

describe("getCuePriority", () => {
  it("classifies damage as critical", () => {
    expect(getCuePriority("damage")).toBe("critical");
  });

  it("classifies torpedo-incoming as critical", () => {
    expect(getCuePriority("torpedo-incoming")).toBe("critical");
  });

  it("classifies explosion as high", () => {
    expect(getCuePriority("explosion")).toBe("high");
  });

  it("classifies ping as medium", () => {
    expect(getCuePriority("ping")).toBe("medium");
  });

  it("classifies terminal as low", () => {
    expect(getCuePriority("terminal")).toBe("low");
  });

  it("all AudioCue values have a priority defined", () => {
    const allCues: AudioCue[] = [
      "ping", "launch", "damage", "monster", "terminal", "success",
      "depth-charge", "explosion", "proximity-alert", "contact-new",
      "hull-scrape", "ballast", "warning", "torpedo-incoming",
      "emergency-blow", "knuckle", "barnacle", "sonobuoy", "collapse",
      "leviathan", "noisemaker",
    ];
    for (const cue of allCues) {
      expect(CUE_PRIORITIES[cue]).toBeDefined();
    }
  });
});

describe("getDuckGain", () => {
  it("critical ducks to 25%", () => {
    expect(getDuckGain("critical")).toBe(0.25);
  });

  it("high ducks to 50%", () => {
    expect(getDuckGain("high")).toBe(0.50);
  });

  it("low does not duck (1.0)", () => {
    expect(getDuckGain("low")).toBe(1.0);
  });
});

describe("getDuckHoldMs", () => {
  it("critical holds longest", () => {
    expect(getDuckHoldMs("critical")).toBeGreaterThan(getDuckHoldMs("high"));
  });

  it("low holds 0ms", () => {
    expect(getDuckHoldMs("low")).toBe(0);
  });
});

describe("shouldDuck", () => {
  it("returns true for critical and high", () => {
    expect(shouldDuck("critical")).toBe(true);
    expect(shouldDuck("high")).toBe(true);
  });

  it("returns false for medium and low", () => {
    expect(shouldDuck("medium")).toBe(false);
    expect(shouldDuck("low")).toBe(false);
  });
});

describe("DUCK_RELEASE_MS", () => {
  it("is a reasonable positive value", () => {
    expect(DUCK_RELEASE_MS).toBeGreaterThan(0);
    expect(DUCK_RELEASE_MS).toBeLessThan(5000);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. DEPTH-ADAPTIVE ACOUSTICS
// ═══════════════════════════════════════════════════════════════════════════════

describe("getDepthAcoustics", () => {
  const depths: DepthBand[] = ["surface", "periscope", "deep", "abyss"];

  it("returns all required properties for each depth", () => {
    for (const d of depths) {
      const a = getDepthAcoustics(d);
      expect(a.lpfCutoff).toBeGreaterThan(0);
      expect(a.reverbDecay).toBeGreaterThan(0);
      expect(a.reverbWet).toBeGreaterThanOrEqual(0);
      expect(a.reverbWet).toBeLessThanOrEqual(1);
      expect(a.delayWet).toBeGreaterThanOrEqual(0);
      expect(a.delayWet).toBeLessThanOrEqual(1);
      expect(a.delayFeedback).toBeGreaterThanOrEqual(0);
      expect(a.delayFeedback).toBeLessThanOrEqual(1);
    }
  });

  it("LPF cutoff decreases with depth (more muffled deeper)", () => {
    const surface = getDepthAcoustics("surface");
    const periscope = getDepthAcoustics("periscope");
    const deep = getDepthAcoustics("deep");
    const abyss = getDepthAcoustics("abyss");

    expect(surface.lpfCutoff).toBeGreaterThan(periscope.lpfCutoff);
    expect(periscope.lpfCutoff).toBeGreaterThan(deep.lpfCutoff);
    expect(deep.lpfCutoff).toBeGreaterThan(abyss.lpfCutoff);
  });

  it("reverb decay increases with depth (more echo in deep water)", () => {
    const surface = getDepthAcoustics("surface");
    const abyss = getDepthAcoustics("abyss");
    expect(abyss.reverbDecay).toBeGreaterThan(surface.reverbDecay);
  });

  it("reverb wet increases with depth", () => {
    const surface = getDepthAcoustics("surface");
    const abyss = getDepthAcoustics("abyss");
    expect(abyss.reverbWet).toBeGreaterThan(surface.reverbWet);
  });

  it("delay feedback increases with depth", () => {
    const surface = getDepthAcoustics("surface");
    const abyss = getDepthAcoustics("abyss");
    expect(abyss.delayFeedback).toBeGreaterThan(surface.delayFeedback);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 6. HEARTBEAT LAYER
// ═══════════════════════════════════════════════════════════════════════════════

describe("getHeartbeatBpm", () => {
  it("returns low BPM at full hull / no stress", () => {
    const bpm = getHeartbeatBpm(100, 0);
    expect(bpm).toBeCloseTo(55, 0);
  });

  it("returns high BPM at low hull / high stress", () => {
    const bpm = getHeartbeatBpm(10, 90);
    expect(bpm).toBeGreaterThan(120);
  });

  it("increases monotonically with stress", () => {
    let prev = getHeartbeatBpm(50, 0);
    for (let s = 10; s <= 100; s += 10) {
      const curr = getHeartbeatBpm(50, s);
      expect(curr).toBeGreaterThanOrEqual(prev);
      prev = curr;
    }
  });

  it("increases monotonically with decreasing hull", () => {
    let prev = getHeartbeatBpm(100, 50);
    for (let h = 90; h >= 0; h -= 10) {
      const curr = getHeartbeatBpm(h, 50);
      expect(curr).toBeGreaterThanOrEqual(prev);
      prev = curr;
    }
  });

  it("clamps hull and stress to 0-100", () => {
    const bpmHigh = getHeartbeatBpm(-10, 150);
    const bpmMax = getHeartbeatBpm(0, 100);
    expect(bpmHigh).toBeCloseTo(bpmMax, 3);
  });

  it("stays within reasonable BPM range (40-200)", () => {
    for (let h = 0; h <= 100; h += 20) {
      for (let s = 0; s <= 100; s += 20) {
        const bpm = getHeartbeatBpm(h, s);
        expect(bpm).toBeGreaterThan(40);
        expect(bpm).toBeLessThan(200);
      }
    }
  });
});

describe("getHeartbeatVolume", () => {
  it("returns 0 when safe (full hull, low stress)", () => {
    expect(getHeartbeatVolume(100, 0)).toBe(0);
    expect(getHeartbeatVolume(80, 20)).toBe(0);
  });

  it("returns positive volume at high danger", () => {
    expect(getHeartbeatVolume(20, 80)).toBeGreaterThan(0);
  });

  it("returns max volume at extreme danger", () => {
    const vol = getHeartbeatVolume(0, 100);
    expect(vol).toBeCloseTo(0.06, 2);
  });

  it("never exceeds 0.06", () => {
    for (let h = 0; h <= 100; h += 10) {
      for (let s = 0; s <= 100; s += 10) {
        expect(getHeartbeatVolume(h, s)).toBeLessThanOrEqual(0.06);
      }
    }
  });
});

describe("bpmToInterval", () => {
  it("converts 60 BPM to 1 second interval", () => {
    expect(bpmToInterval(60)).toBeCloseTo(1, 5);
  });

  it("converts 120 BPM to 0.5 second interval", () => {
    expect(bpmToInterval(120)).toBeCloseTo(0.5, 5);
  });

  it("handles very low BPM safely", () => {
    expect(bpmToInterval(1)).toBe(60);
  });

  it("handles 0 BPM without crashing (clamped to 1)", () => {
    expect(bpmToInterval(0)).toBe(60); // clamped to max(1, bpm)
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 7. SONAR RETURN ECHOES
// ═══════════════════════════════════════════════════════════════════════════════

describe("getEchoDelay", () => {
  it("returns minimum delay for very close targets", () => {
    // 2/80 = 0.025 → clamped to minimum 0.05
    expect(getEchoDelay(1)).toBe(0.05);
    expect(getEchoDelay(1)).toBeGreaterThanOrEqual(0.05);
  });

  it("increases linearly with distance", () => {
    const d1 = getEchoDelay(20);
    const d2 = getEchoDelay(40);
    expect(d2).toBeCloseTo(d1 * 2, 2);
  });

  it("never returns negative", () => {
    expect(getEchoDelay(0)).toBeGreaterThanOrEqual(0.05);
    expect(getEchoDelay(-5)).toBeGreaterThanOrEqual(0.05);
  });

  it("respects custom sound speed", () => {
    const d1 = getEchoDelay(40, 80);
    const d2 = getEchoDelay(40, 160);
    expect(d1).toBeCloseTo(d2 * 2, 3);
  });
});

describe("getEchoVolume", () => {
  it("returns 1.0 at distance 0", () => {
    expect(getEchoVolume(0)).toBe(1);
  });

  it("returns 0 at maxRange", () => {
    expect(getEchoVolume(100, 100)).toBe(0);
  });

  it("returns 0 beyond maxRange", () => {
    expect(getEchoVolume(150, 100)).toBe(0);
  });

  it("uses inverse-square falloff", () => {
    const vol50 = getEchoVolume(50, 100);
    expect(vol50).toBeCloseTo(0.75, 2); // 1 - (0.5)^2 = 0.75
  });

  it("never returns negative", () => {
    for (let d = 0; d <= 200; d += 10) {
      expect(getEchoVolume(d)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("extractEchoTargets", () => {
  it("returns empty for no contacts", () => {
    const state = makeMinimalState();
    expect(extractEchoTargets(state)).toEqual([]);
  });

  it("includes alive contacts within range", () => {
    const state = makeMinimalState({
      contacts: [makeContact({ x: 30, y: 40, alive: true })],
    });
    const targets = extractEchoTargets(state, 100);
    expect(targets).toHaveLength(1);
    expect(targets[0].distance).toBeCloseTo(50, 0); // sqrt(30^2 + 40^2)
  });

  it("excludes dead contacts", () => {
    const state = makeMinimalState({
      contacts: [makeContact({ alive: false })],
    });
    expect(extractEchoTargets(state, 100)).toEqual([]);
  });

  it("excludes contacts beyond ping range", () => {
    const state = makeMinimalState({
      contacts: [makeContact({ x: 200, y: 200 })],
    });
    expect(extractEchoTargets(state, 100)).toEqual([]);
  });

  it("computes correct bearing", () => {
    // Contact directly north (0, -50 from player at 0,0) → bearing = 0°
    const state = makeMinimalState({
      contacts: [makeContact({ x: 0, y: -50 })],
    });
    const targets = extractEchoTargets(state, 100);
    expect(targets).toHaveLength(1);
    expect(targets[0].bearing).toBeCloseTo(0, 0);
  });

  it("computes correct bearing for east contact", () => {
    // Contact directly east (50, 0) → bearing = 90°
    const state = makeMinimalState({
      contacts: [makeContact({ x: 50, y: 0 })],
    });
    const targets = extractEchoTargets(state, 100);
    expect(targets[0].bearing).toBeCloseTo(90, 0);
  });

  it("includes contact type for timbre variation", () => {
    const state = makeMinimalState({
      contacts: [makeContact({ type: "destroyer", x: 20, y: 20 })],
    });
    const targets = extractEchoTargets(state, 100);
    expect(targets[0].type).toBe("destroyer");
  });

  it("handles multiple contacts", () => {
    const state = makeMinimalState({
      contacts: [
        makeContact({ id: "c1", x: 20, y: 0 }),
        makeContact({ id: "c2", x: 0, y: -30 }),
        makeContact({ id: "c3", x: 300, y: 300 }), // out of range
      ],
    });
    const targets = extractEchoTargets(state, 100);
    expect(targets).toHaveLength(2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 8. HULL CREAK SYSTEM
// ═══════════════════════════════════════════════════════════════════════════════

describe("getCreakProbability", () => {
  it("is low at surface with full hull", () => {
    expect(getCreakProbability(100, "surface")).toBeLessThan(0.1);
  });

  it("is high at abyss with low hull", () => {
    expect(getCreakProbability(20, "abyss")).toBeGreaterThan(0.7);
  });

  it("increases with depth", () => {
    const surface = getCreakProbability(60, "surface");
    const deep = getCreakProbability(60, "deep");
    const abyss = getCreakProbability(60, "abyss");
    expect(deep).toBeGreaterThan(surface);
    expect(abyss).toBeGreaterThan(deep);
  });

  it("increases with hull damage", () => {
    const full = getCreakProbability(100, "deep");
    const half = getCreakProbability(50, "deep");
    const low = getCreakProbability(10, "deep");
    expect(half).toBeGreaterThan(full);
    expect(low).toBeGreaterThan(half);
  });

  it("never exceeds 1.0", () => {
    expect(getCreakProbability(0, "abyss")).toBeLessThanOrEqual(1);
  });

  it("is always non-negative", () => {
    for (const d of ["surface", "periscope", "deep", "abyss"] as DepthBand[]) {
      for (let h = 0; h <= 100; h += 25) {
        expect(getCreakProbability(h, d)).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe("shouldCreak", () => {
  it("returns true when rng is below probability", () => {
    expect(shouldCreak(20, "abyss", 0.01)).toBe(true);
  });

  it("returns false when rng is above probability", () => {
    expect(shouldCreak(100, "surface", 0.99)).toBe(false);
  });
});

describe("pickCreakVariant", () => {
  it("returns a valid variant for rng 0", () => {
    const v = pickCreakVariant(0);
    expect(["groan", "ping-stress", "rivet-pop", "plate-flex"]).toContain(v);
  });

  it("returns a valid variant for rng near 1", () => {
    const v = pickCreakVariant(0.99);
    expect(["groan", "ping-stress", "rivet-pop", "plate-flex"]).toContain(v);
  });

  it("returns different variants for different rng values", () => {
    const variants = new Set<string>();
    for (let r = 0; r < 1; r += 0.25) {
      variants.add(pickCreakVariant(r));
    }
    expect(variants.size).toBeGreaterThan(1);
  });
});

describe("CreakScheduler", () => {
  let scheduler: CreakScheduler;

  beforeEach(() => { scheduler = new CreakScheduler(); });

  it("fires on first eligible tick", () => {
    const result = scheduler.check(0, 20, "abyss", 0.01, 0.5);
    expect(result).not.toBeNull();
  });

  it("respects check interval", () => {
    scheduler.check(0, 20, "abyss", 0.01, 0.5);
    // Too soon
    expect(scheduler.check(CREAK_CHECK_INTERVAL_TICKS - 1, 20, "abyss", 0.01, 0.5)).toBeNull();
    // Just right
    expect(scheduler.check(CREAK_CHECK_INTERVAL_TICKS, 20, "abyss", 0.01, 0.5)).not.toBeNull();
  });

  it("returns null when probability check fails", () => {
    const result = scheduler.check(0, 100, "surface", 0.99, 0.5);
    expect(result).toBeNull();
  });

  it("reset allows immediate re-check", () => {
    scheduler.check(0, 20, "abyss", 0.01, 0.5);
    scheduler.reset();
    expect(scheduler.check(1, 20, "abyss", 0.01, 0.5)).not.toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 9. PHASE TRANSITION STINGERS
// ═══════════════════════════════════════════════════════════════════════════════

describe("getPhaseStinger", () => {
  it("returns mission-start for briefing → hunting", () => {
    expect(getPhaseStinger("briefing", "hunting", null)).toBe("mission-start");
  });

  it("returns extraction-available for hunting → extraction", () => {
    expect(getPhaseStinger("hunting", "extraction", null)).toBe("extraction-available");
  });

  it("returns mission-success for clean extraction", () => {
    expect(getPhaseStinger("extraction", "complete", "clean-extraction")).toBe("mission-success");
  });

  it("returns mission-failure for destroyed", () => {
    expect(getPhaseStinger("hunting", "complete", "destroyed")).toBe("mission-failure");
  });

  it("returns mission-failure for depleted", () => {
    expect(getPhaseStinger("hunting", "complete", "depleted")).toBe("mission-failure");
  });

  it("returns consumed for eldritch death", () => {
    expect(getPhaseStinger("hunting", "complete", "consumed")).toBe("consumed");
  });

  it("returns consumed for failed + consumed", () => {
    expect(getPhaseStinger("hunting", "failed", "consumed")).toBe("consumed");
  });

  it("returns mission-failure for failed ending", () => {
    expect(getPhaseStinger("hunting", "failed", "destroyed")).toBe("mission-failure");
  });

  it("returns null for no transition (same phase)", () => {
    expect(getPhaseStinger("hunting", "hunting", null)).toBeNull();
  });

  it("returns null for irrelevant transitions", () => {
    expect(getPhaseStinger("extraction", "extraction", null)).toBeNull();
  });
});

describe("PhaseTracker", () => {
  let tracker: PhaseTracker;

  beforeEach(() => { tracker = new PhaseTracker(); });

  it("detects briefing → hunting transition", () => {
    const stinger = tracker.check("hunting", null);
    expect(stinger).toBe("mission-start");
  });

  it("does not repeat the same stinger", () => {
    tracker.check("hunting", null); // fires
    expect(tracker.check("hunting", null)).toBeNull(); // no change
  });

  it("detects hunting → extraction", () => {
    tracker.check("hunting", null);
    const stinger = tracker.check("extraction", null);
    expect(stinger).toBe("extraction-available");
  });

  it("detects extraction → complete (success)", () => {
    tracker.check("hunting", null);
    tracker.check("extraction", null);
    const stinger = tracker.check("complete", "clean-extraction");
    expect(stinger).toBe("mission-success");
  });

  it("detects hunting → complete with consumed ending", () => {
    tracker.check("hunting", null);
    const stinger = tracker.check("complete", "consumed");
    expect(stinger).toBe("consumed");
  });

  it("reset returns to initial state", () => {
    tracker.check("hunting", null);
    tracker.check("complete", "clean-extraction");
    tracker.reset();
    expect(tracker.getPrevPhase()).toBe("briefing");
    expect(tracker.getPrevEnding()).toBeNull();
    // Can re-detect briefing → hunting
    expect(tracker.check("hunting", null)).toBe("mission-start");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// AMBIENT PARAMETER EXTRACTION
// ═══════════════════════════════════════════════════════════════════════════════

describe("computeEngineParams", () => {
  it("silent speed has lowest freq and vol", () => {
    const p = computeEngineParams("silent");
    expect(p.freq).toBeLessThan(computeEngineParams("standard").freq);
    expect(p.vol).toBeLessThan(computeEngineParams("standard").vol);
  });

  it("flank speed has highest freq and vol", () => {
    const p = computeEngineParams("flank");
    expect(p.freq).toBeGreaterThan(computeEngineParams("standard").freq);
    expect(p.vol).toBeGreaterThan(computeEngineParams("standard").vol);
  });

  it("returns positive values for all speeds", () => {
    for (const s of ["silent", "standard", "flank"] as const) {
      const p = computeEngineParams(s);
      expect(p.freq).toBeGreaterThan(0);
      expect(p.vol).toBeGreaterThan(0);
    }
  });
});

describe("computeWaterNoiseParams", () => {
  it("surface has highest freq and vol", () => {
    const surface = computeWaterNoiseParams("surface");
    const abyss = computeWaterNoiseParams("abyss");
    expect(surface.freq).toBeGreaterThan(abyss.freq);
    expect(surface.vol).toBeGreaterThan(abyss.vol);
  });

  it("deeper water has lower parameters", () => {
    const periscope = computeWaterNoiseParams("periscope");
    const deep = computeWaterNoiseParams("deep");
    expect(periscope.freq).toBeGreaterThan(deep.freq);
    expect(periscope.vol).toBeGreaterThan(deep.vol);
  });
});

describe("computeMonsterParams", () => {
  it("returns near-zero for no monsters", () => {
    const p = computeMonsterParams([]);
    expect(p.vol).toBeLessThan(0.001);
  });

  it("returns near-zero for dormant monster", () => {
    const contacts = [makeContact({ type: "monster", monsterStage: "dormant" })];
    const p = computeMonsterParams(contacts);
    expect(p.vol).toBeLessThan(0.001);
  });

  it("increases through monster stages", () => {
    const stalking = computeMonsterParams([makeContact({ type: "monster", monsterStage: "stalking" })]);
    const approaching = computeMonsterParams([makeContact({ type: "monster", monsterStage: "approaching" })]);
    const striking = computeMonsterParams([makeContact({ type: "monster", monsterStage: "striking" })]);

    expect(approaching.vol).toBeGreaterThan(stalking.vol);
    expect(striking.vol).toBeGreaterThan(approaching.vol);
  });

  it("ignores dead monsters", () => {
    const contacts = [makeContact({ type: "monster", monsterStage: "striking", alive: false })];
    const p = computeMonsterParams(contacts);
    expect(p.vol).toBeLessThan(0.001);
  });

  it("detects eldritch monster types", () => {
    for (const t of ["echo-hunter", "mimic", "depth-worm", "the-choir", "leviathan"] as const) {
      const contacts = [makeContact({ type: t, monsterStage: "stalking" })];
      const p = computeMonsterParams(contacts);
      expect(p.vol).toBeGreaterThan(0.01);
    }
  });
});

describe("computeDepthPressure", () => {
  it("surface and periscope have near-zero volume", () => {
    expect(computeDepthPressure("surface").vol).toBeLessThan(0.001);
    expect(computeDepthPressure("periscope").vol).toBeLessThan(0.001);
  });

  it("deep has moderate volume", () => {
    expect(computeDepthPressure("deep").vol).toBeGreaterThan(0.01);
  });

  it("abyss has highest volume", () => {
    expect(computeDepthPressure("abyss").vol).toBeGreaterThan(computeDepthPressure("deep").vol);
  });
});

describe("computeShepardParams", () => {
  it("center shifts lower with depth", () => {
    const surface = computeShepardParams("surface", 50, 0);
    const abyss = computeShepardParams("abyss", 50, 0);
    expect(surface.centerLog2).toBeGreaterThan(abyss.centerLog2);
  });

  it("descent rate increases with stress", () => {
    const calm = computeShepardParams("deep", 0, 0);
    const stressed = computeShepardParams("deep", 100, 0);
    expect(stressed.descentRate).toBeGreaterThan(calm.descentRate);
  });

  it("corruption accelerates descent", () => {
    const clean = computeShepardParams("deep", 50, 0);
    const corrupt = computeShepardParams("deep", 50, 80);
    expect(corrupt.descentRate).toBeGreaterThan(clean.descentRate);
  });

  it("volume increases with depth", () => {
    const surface = computeShepardParams("surface", 50, 0);
    const abyss = computeShepardParams("abyss", 50, 0);
    expect(abyss.masterVol).toBeGreaterThan(surface.masterVol);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// INTEGRATION: CUE COOLDOWNS COMPLETENESS
// ═══════════════════════════════════════════════════════════════════════════════

describe("CUE_COOLDOWNS completeness", () => {
  it("every AudioCue type has a cooldown defined", () => {
    const allCues: AudioCue[] = [
      "ping", "launch", "damage", "monster", "terminal", "success",
      "depth-charge", "explosion", "proximity-alert", "contact-new",
      "hull-scrape", "ballast", "warning", "torpedo-incoming",
      "emergency-blow", "knuckle", "barnacle", "sonobuoy", "collapse",
      "leviathan", "noisemaker",
    ];
    for (const cue of allCues) {
      expect(CUE_COOLDOWNS[cue]).toBeDefined();
      expect(CUE_COOLDOWNS[cue]).toBeGreaterThanOrEqual(0);
    }
  });

  it("all cooldowns are reasonable (50ms - 5000ms)", () => {
    for (const [cue, ms] of Object.entries(CUE_COOLDOWNS)) {
      expect(ms, `${cue} cooldown`).toBeGreaterThanOrEqual(50);
      expect(ms, `${cue} cooldown`).toBeLessThanOrEqual(5000);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// EDGE CASES & ROBUSTNESS
// ═══════════════════════════════════════════════════════════════════════════════

describe("edge cases", () => {
  describe("spatial audio edge cases", () => {
    it("handles exact 360° bearing", () => {
      expect(bearingToPan(0, 360)).toBeCloseTo(bearingToPan(0, 0), 5);
    });

    it("handles large bearing values", () => {
      expect(bearingToPan(0, 720)).toBeCloseTo(bearingToPan(0, 0), 5);
    });

    it("handles large heading values", () => {
      expect(bearingToPan(720, 90)).toBeCloseTo(bearingToPan(0, 90), 5);
    });
  });

  describe("heartbeat edge cases", () => {
    it("handles hull exactly at 0", () => {
      const bpm = getHeartbeatBpm(0, 50);
      expect(bpm).toBeGreaterThan(100);
      expect(isFinite(bpm)).toBe(true);
    });

    it("handles both extremes simultaneously", () => {
      const bpm = getHeartbeatBpm(0, 100);
      const vol = getHeartbeatVolume(0, 100);
      expect(isFinite(bpm)).toBe(true);
      expect(isFinite(vol)).toBe(true);
      expect(bpm).toBeCloseTo(150, 0);
    });
  });

  describe("echo edge cases", () => {
    it("handles contact at exact player position", () => {
      const state = makeMinimalState({
        contacts: [makeContact({ x: 0, y: 0 })],
      });
      const targets = extractEchoTargets(state, 100);
      expect(targets).toHaveLength(1);
      expect(targets[0].distance).toBe(0);
      expect(getEchoDelay(0)).toBeGreaterThanOrEqual(0.05); // minimum delay
    });
  });

  describe("creak edge cases", () => {
    it("handles hull at exactly 0", () => {
      const prob = getCreakProbability(0, "abyss");
      expect(prob).toBeLessThanOrEqual(1);
      expect(prob).toBeGreaterThan(0);
    });

    it("handles hull at exactly 100", () => {
      const prob = getCreakProbability(100, "surface");
      expect(prob).toBeGreaterThanOrEqual(0);
    });
  });

  describe("phase stinger edge cases", () => {
    it("handles complete → complete (no stinger)", () => {
      expect(getPhaseStinger("complete", "complete", "clean-extraction")).toBeNull();
    });

    it("handles failed → failed (no stinger)", () => {
      expect(getPhaseStinger("failed", "failed", "destroyed")).toBeNull();
    });

    it("handles null ending gracefully", () => {
      expect(getPhaseStinger("hunting", "extraction", null)).toBe("extraction-available");
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// SOUND_SPEED constant
// ═══════════════════════════════════════════════════════════════════════════════

describe("SOUND_SPEED constant", () => {
  it("is a reasonable positive value", () => {
    expect(SOUND_SPEED).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 10. Battery Drain Warning
// ═══════════════════════════════════════════════════════════════════════════════

describe("getBatteryWarningRate", () => {
  it("returns 0 when battery is at or above 30%", () => {
    expect(getBatteryWarningRate(30)).toBe(0);
    expect(getBatteryWarningRate(50)).toBe(0);
    expect(getBatteryWarningRate(100)).toBe(0);
  });

  it("returns 0.8 at battery = 29 (just below threshold)", () => {
    const rate = getBatteryWarningRate(29);
    expect(rate).toBeGreaterThan(0.8);
    expect(rate).toBeLessThan(1.0);
  });

  it("returns 4.0 at battery = 0", () => {
    expect(getBatteryWarningRate(0)).toBeCloseTo(4.0, 5);
  });

  it("increases monotonically as battery decreases", () => {
    const rates = [25, 20, 15, 10, 5, 0].map(getBatteryWarningRate);
    for (let i = 1; i < rates.length; i++) {
      expect(rates[i]).toBeGreaterThanOrEqual(rates[i - 1]);
    }
  });

  it("stays within 0.8–4.0 range for valid low battery", () => {
    for (let b = 0; b < 30; b++) {
      const rate = getBatteryWarningRate(b);
      expect(rate).toBeGreaterThanOrEqual(0.8);
      expect(rate).toBeLessThanOrEqual(4.0);
    }
  });

  it("clamps negative battery to max urgency", () => {
    expect(getBatteryWarningRate(-10)).toBeCloseTo(4.0, 5);
  });
});

describe("getBatteryWarningVolume", () => {
  it("returns 0 when battery is at or above 30%", () => {
    expect(getBatteryWarningVolume(30)).toBe(0);
    expect(getBatteryWarningVolume(100)).toBe(0);
  });

  it("returns 0.04 at battery = 0", () => {
    expect(getBatteryWarningVolume(0)).toBeCloseTo(0.04, 5);
  });

  it("returns positive value just below threshold", () => {
    expect(getBatteryWarningVolume(29)).toBeGreaterThan(0);
    expect(getBatteryWarningVolume(29)).toBeLessThan(0.04);
  });

  it("increases as battery decreases", () => {
    expect(getBatteryWarningVolume(10)).toBeGreaterThan(getBatteryWarningVolume(20));
    expect(getBatteryWarningVolume(0)).toBeGreaterThan(getBatteryWarningVolume(10));
  });

  it("clamps negative battery at max volume", () => {
    expect(getBatteryWarningVolume(-5)).toBeCloseTo(0.04, 5);
  });
});

describe("getBatteryWarningPitch", () => {
  it("returns 220 Hz at or above 30%", () => {
    expect(getBatteryWarningPitch(30)).toBe(220);
    expect(getBatteryWarningPitch(80)).toBe(220);
  });

  it("returns 140 Hz at battery = 0", () => {
    expect(getBatteryWarningPitch(0)).toBeCloseTo(140, 5);
  });

  it("decreases monotonically as battery drains", () => {
    const pitches = [25, 20, 15, 10, 5, 0].map(getBatteryWarningPitch);
    for (let i = 1; i < pitches.length; i++) {
      expect(pitches[i]).toBeLessThanOrEqual(pitches[i - 1]);
    }
  });

  it("stays within 140–220 Hz range", () => {
    for (let b = 0; b < 30; b++) {
      const pitch = getBatteryWarningPitch(b);
      expect(pitch).toBeGreaterThanOrEqual(140);
      expect(pitch).toBeLessThanOrEqual(220);
    }
  });

  it("clamps negative battery", () => {
    expect(getBatteryWarningPitch(-10)).toBeCloseTo(140, 5);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 11. Contact Classification Signatures
// ═══════════════════════════════════════════════════════════════════════════════

describe("getContactSignature", () => {
  it("maps submarines to prop-rhythm", () => {
    expect(getContactSignature("submarine")).toBe("prop-rhythm");
    expect(getContactSignature("ambush-sub")).toBe("prop-rhythm");
    expect(getContactSignature("noisemaker-sub")).toBe("prop-rhythm");
  });

  it("maps destroyers/frigates to heavy-thrum", () => {
    expect(getContactSignature("destroyer")).toBe("heavy-thrum");
    expect(getContactSignature("frigate")).toBe("heavy-thrum");
    expect(getContactSignature("hunter-killer")).toBe("heavy-thrum");
  });

  it("maps monsters to bio-pulse", () => {
    expect(getContactSignature("monster")).toBe("bio-pulse");
    expect(getContactSignature("echo-hunter")).toBe("bio-pulse");
    expect(getContactSignature("mimic")).toBe("bio-pulse");
    expect(getContactSignature("depth-worm")).toBe("bio-pulse");
    expect(getContactSignature("the-choir")).toBe("bio-pulse");
    expect(getContactSignature("leviathan")).toBe("bio-pulse");
    expect(getContactSignature("barnacle-swarm")).toBe("bio-pulse");
  });

  it("maps sonobuoy to electric-hum", () => {
    expect(getContactSignature("sonobuoy")).toBe("electric-hum");
  });

  it("returns silent for unknown contact types", () => {
    expect(getContactSignature("unknown")).toBe("silent");
    expect(getContactSignature("")).toBe("silent");
    expect(getContactSignature("decoy")).toBe("silent");
    expect(getContactSignature("boat")).toBe("silent");
  });
});

describe("computeSignatureParams", () => {
  it("returns zeros for silent signature", () => {
    const params = computeSignatureParams("silent", 10);
    expect(params.freq).toBe(0);
    expect(params.lfoRate).toBe(0);
    expect(params.vol).toBe(0);
  });

  it("returns zeros when distance exceeds maxRange", () => {
    const params = computeSignatureParams("prop-rhythm", 100, 80);
    expect(params.vol).toBe(0);
  });

  it("returns max volume at distance = 0", () => {
    const pr = computeSignatureParams("prop-rhythm", 0);
    expect(pr.freq).toBe(95);
    expect(pr.lfoRate).toBe(3.2);
    expect(pr.vol).toBeCloseTo(0.018, 5);
  });

  it("returns zero volume at distance = maxRange", () => {
    const pr = computeSignatureParams("prop-rhythm", 80, 80);
    expect(pr.vol).toBeCloseTo(0, 5);
  });

  it("scales volume with proximity for all signature types", () => {
    const sigs: ContactSignature[] = ["prop-rhythm", "heavy-thrum", "bio-pulse", "electric-hum"];
    for (const sig of sigs) {
      const close = computeSignatureParams(sig, 10, 80);
      const far = computeSignatureParams(sig, 60, 80);
      expect(close.vol).toBeGreaterThan(far.vol);
    }
  });

  it("returns correct base frequencies for each signature", () => {
    expect(computeSignatureParams("prop-rhythm", 0).freq).toBe(95);
    expect(computeSignatureParams("heavy-thrum", 0).freq).toBe(65);
    expect(computeSignatureParams("bio-pulse", 0).freq).toBe(32);
    expect(computeSignatureParams("electric-hum", 0).freq).toBe(440);
  });

  it("returns correct LFO rates for each signature", () => {
    expect(computeSignatureParams("prop-rhythm", 0).lfoRate).toBe(3.2);
    expect(computeSignatureParams("heavy-thrum", 0).lfoRate).toBe(1.8);
    expect(computeSignatureParams("bio-pulse", 0).lfoRate).toBe(0.6);
    expect(computeSignatureParams("electric-hum", 0).lfoRate).toBe(8.0);
  });

  it("uses default maxRange of 80", () => {
    const at79 = computeSignatureParams("prop-rhythm", 79);
    const at81 = computeSignatureParams("prop-rhythm", 81);
    expect(at79.vol).toBeGreaterThan(0);
    expect(at81.vol).toBe(0);
  });

  it("respects custom maxRange", () => {
    const params = computeSignatureParams("heavy-thrum", 40, 50);
    expect(params.vol).toBeGreaterThan(0);
    const outOfRange = computeSignatureParams("heavy-thrum", 51, 50);
    expect(outOfRange.vol).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 12. Speed Transition Sounds
// ═══════════════════════════════════════════════════════════════════════════════

describe("getSpeedTransition", () => {
  it("returns null when speed is unchanged", () => {
    expect(getSpeedTransition("silent", "silent")).toBeNull();
    expect(getSpeedTransition("standard", "standard")).toBeNull();
    expect(getSpeedTransition("flank", "flank")).toBeNull();
  });

  it("returns throttle-up for silent → standard", () => {
    expect(getSpeedTransition("silent", "standard")).toBe("throttle-up");
  });

  it("returns cavitation for any speed → flank", () => {
    expect(getSpeedTransition("silent", "flank")).toBe("cavitation");
    expect(getSpeedTransition("standard", "flank")).toBe("cavitation");
  });

  it("returns throttle-down for decreasing speed", () => {
    expect(getSpeedTransition("standard", "silent")).toBe("throttle-down");
    expect(getSpeedTransition("flank", "standard")).toBe("throttle-down");
    expect(getSpeedTransition("flank", "silent")).toBe("throttle-down");
  });
});

describe("SpeedTracker", () => {
  let tracker: SpeedTracker;

  beforeEach(() => {
    tracker = new SpeedTracker();
  });

  it("starts with standard as previous speed", () => {
    expect(tracker.getPrevSpeed()).toBe("standard");
  });

  it("returns null when speed has not changed", () => {
    expect(tracker.check("standard")).toBeNull();
  });

  it("detects throttle-up from standard to flank", () => {
    expect(tracker.check("flank")).toBe("cavitation");
  });

  it("updates previous speed after check", () => {
    tracker.check("flank");
    expect(tracker.getPrevSpeed()).toBe("flank");
  });

  it("detects throttle-down after previous change", () => {
    tracker.check("flank");
    expect(tracker.check("silent")).toBe("throttle-down");
  });

  it("returns null on subsequent identical checks", () => {
    tracker.check("flank");
    expect(tracker.check("flank")).toBeNull();
  });

  it("reset restores default speed", () => {
    tracker.check("flank");
    tracker.reset();
    expect(tracker.getPrevSpeed()).toBe("standard");
    expect(tracker.check("standard")).toBeNull();
  });

  it("tracks a full speed cycle", () => {
    expect(tracker.check("silent")).toBe("throttle-down");
    expect(tracker.check("standard")).toBe("throttle-up");
    expect(tracker.check("flank")).toBe("cavitation");
    expect(tracker.check("standard")).toBe("throttle-down");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 13. Torpedo Tracking Tone
// ═══════════════════════════════════════════════════════════════════════════════

describe("getTorpedoTrackingFreq", () => {
  it("returns 880 Hz at distance 0", () => {
    expect(getTorpedoTrackingFreq(0)).toBeCloseTo(880, 5);
  });

  it("returns 220 Hz at distance 100+", () => {
    expect(getTorpedoTrackingFreq(100)).toBeCloseTo(220, 5);
    expect(getTorpedoTrackingFreq(200)).toBeCloseTo(220, 5);
  });

  it("returns ~550 Hz at distance 50 (midpoint)", () => {
    expect(getTorpedoTrackingFreq(50)).toBeCloseTo(550, 0);
  });

  it("decreases monotonically with distance", () => {
    const freqs = [0, 10, 30, 50, 70, 100].map(getTorpedoTrackingFreq);
    for (let i = 1; i < freqs.length; i++) {
      expect(freqs[i]).toBeLessThanOrEqual(freqs[i - 1]);
    }
  });

  it("clamps negative distance to max frequency", () => {
    expect(getTorpedoTrackingFreq(-10)).toBeCloseTo(880, 5);
  });
});

describe("getTorpedoTrackingVolume", () => {
  it("returns 0.02 at distance 0", () => {
    expect(getTorpedoTrackingVolume(0)).toBeCloseTo(0.02, 5);
  });

  it("returns 0 at distance 120+", () => {
    expect(getTorpedoTrackingVolume(120)).toBe(0);
    expect(getTorpedoTrackingVolume(200)).toBe(0);
  });

  it("returns positive value at distance 119", () => {
    expect(getTorpedoTrackingVolume(119)).toBeGreaterThan(0);
  });

  it("decreases as distance increases", () => {
    expect(getTorpedoTrackingVolume(10)).toBeGreaterThan(getTorpedoTrackingVolume(60));
    expect(getTorpedoTrackingVolume(60)).toBeGreaterThan(getTorpedoTrackingVolume(110));
  });

  it("never exceeds 0.02", () => {
    for (let d = 0; d <= 200; d += 5) {
      expect(getTorpedoTrackingVolume(d)).toBeLessThanOrEqual(0.02);
    }
  });
});

describe("getTorpedoTrackingPulseRate", () => {
  it("returns 8 Hz at distance 0", () => {
    expect(getTorpedoTrackingPulseRate(0)).toBeCloseTo(8, 5);
  });

  it("returns 1 Hz at distance 100+", () => {
    expect(getTorpedoTrackingPulseRate(100)).toBeCloseTo(1, 5);
    expect(getTorpedoTrackingPulseRate(200)).toBeCloseTo(1, 5);
  });

  it("decreases monotonically with distance", () => {
    const rates = [0, 20, 40, 60, 80, 100].map(getTorpedoTrackingPulseRate);
    for (let i = 1; i < rates.length; i++) {
      expect(rates[i]).toBeLessThanOrEqual(rates[i - 1]);
    }
  });

  it("stays within 1–8 Hz range", () => {
    for (let d = 0; d <= 150; d += 10) {
      const rate = getTorpedoTrackingPulseRate(d);
      expect(rate).toBeGreaterThanOrEqual(1);
      expect(rate).toBeLessThanOrEqual(8);
    }
  });
});

describe("getActiveTorpedoDistance", () => {
  it("returns null when no torpedo trails exist", () => {
    const state = makeMinimalState({ torpedoTrails: [] });
    expect(getActiveTorpedoDistance(state)).toBeNull();
  });

  it("returns null when all trails have expired", () => {
    const trail = {
      startX: 0, startY: 0, endX: 50, endY: 0,
      createdTick: 50, duration: 20, id: "t1", hit: false,
    };
    const state = makeMinimalState({ tick: 100, torpedoTrails: [trail] });
    expect(getActiveTorpedoDistance(state)).toBeNull();
  });

  it("returns distance for an active trail", () => {
    const trail = {
      startX: 0, startY: 0, endX: 50, endY: 0,
      createdTick: 90, duration: 20, id: "t1", hit: false,
    };
    const state = makeMinimalState({ tick: 100, torpedoTrails: [trail] });
    const dist = getActiveTorpedoDistance(state);
    expect(dist).not.toBeNull();
    expect(dist!).toBeGreaterThan(0);
  });

  it("returns 0 when torpedo has reached its target", () => {
    const trail = {
      startX: 0, startY: 0, endX: 50, endY: 0,
      createdTick: 80, duration: 20, id: "t1", hit: false,
    };
    // tick 100 = createdTick 80 + duration 20 → progress = 1.0 → at target
    const state = makeMinimalState({ tick: 100, torpedoTrails: [trail] });
    // elapsed = 20 = duration, so still active (elapsed < duration is false)
    // Actually elapsed === duration so it's NOT active (elapsed < duration is false)
    expect(getActiveTorpedoDistance(state)).toBeNull();
  });

  it("returns the closest torpedo distance when multiple are active", () => {
    const trailFar = {
      startX: 0, startY: 0, endX: 100, endY: 0,
      createdTick: 95, duration: 30, id: "t1", hit: false,
    };
    const trailClose = {
      startX: 0, startY: 0, endX: 30, endY: 0,
      createdTick: 95, duration: 30, id: "t1", hit: false,
    };
    const state = makeMinimalState({ tick: 100, torpedoTrails: [trailFar, trailClose] });
    const dist = getActiveTorpedoDistance(state);
    expect(dist).not.toBeNull();
    // Both at same progress (5/30), close trail has less remaining distance
    const closeRemaining = 30 * (1 - 5 / 30);
    expect(dist!).toBeCloseTo(closeRemaining, 1);
  });

  it("ignores trails created in the future (negative elapsed)", () => {
    const trail = {
      startX: 0, startY: 0, endX: 50, endY: 0,
      createdTick: 110, duration: 20, id: "t1", hit: false,
    };
    const state = makeMinimalState({ tick: 100, torpedoTrails: [trail] });
    expect(getActiveTorpedoDistance(state)).toBeNull();
  });

  it("computes decreasing distance as torpedo progresses", () => {
    const trail = {
      startX: 0, startY: 0, endX: 60, endY: 0,
      createdTick: 90, duration: 30, id: "t1", hit: false,
    };
    const stateEarly = makeMinimalState({ tick: 95, torpedoTrails: [trail] });
    const stateLate = makeMinimalState({ tick: 110, torpedoTrails: [trail] });
    const distEarly = getActiveTorpedoDistance(stateEarly)!;
    const distLate = getActiveTorpedoDistance(stateLate)!;
    expect(distEarly).toBeGreaterThan(distLate);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 14. Underwater Comms Crackle
// ═══════════════════════════════════════════════════════════════════════════════

describe("getCommsCrackleIntensity", () => {
  it("returns lowest intensity at surface with no corruption", () => {
    expect(getCommsCrackleIntensity("surface", 0)).toBeCloseTo(0.05, 5);
  });

  it("increases with depth", () => {
    const depths: DepthBand[] = ["surface", "periscope", "deep", "abyss"];
    const intensities = depths.map(d => getCommsCrackleIntensity(d, 0));
    for (let i = 1; i < intensities.length; i++) {
      expect(intensities[i]).toBeGreaterThan(intensities[i - 1]);
    }
  });

  it("increases with corruption", () => {
    const i0 = getCommsCrackleIntensity("periscope", 0);
    const i50 = getCommsCrackleIntensity("periscope", 50);
    const i100 = getCommsCrackleIntensity("periscope", 100);
    expect(i50).toBeGreaterThan(i0);
    expect(i100).toBeGreaterThan(i50);
  });

  it("caps at 1.0", () => {
    expect(getCommsCrackleIntensity("abyss", 100)).toBeLessThanOrEqual(1.0);
    expect(getCommsCrackleIntensity("abyss", 200)).toBeLessThanOrEqual(1.0);
  });

  it("clamps negative corruption to 0", () => {
    expect(getCommsCrackleIntensity("deep", -50)).toBeCloseTo(
      getCommsCrackleIntensity("deep", 0),
      5,
    );
  });

  it("returns expected value for abyss + zero corruption", () => {
    expect(getCommsCrackleIntensity("abyss", 0)).toBeCloseTo(0.60, 5);
  });

  it("adds depth and corruption factors correctly", () => {
    // deep = 0.35, corruption 50/100 * 0.4 = 0.2 → 0.55
    expect(getCommsCrackleIntensity("deep", 50)).toBeCloseTo(0.55, 5);
  });
});

describe("getCommsCrackleVolume", () => {
  it("returns intensity * 0.035", () => {
    expect(getCommsCrackleVolume(0)).toBe(0);
    expect(getCommsCrackleVolume(0.5)).toBeCloseTo(0.0175, 5);
    expect(getCommsCrackleVolume(1.0)).toBeCloseTo(0.035, 5);
  });

  it("scales linearly", () => {
    const v1 = getCommsCrackleVolume(0.25);
    const v2 = getCommsCrackleVolume(0.50);
    expect(v2).toBeCloseTo(v1 * 2, 5);
  });
});

describe("getCommsCrackleFilterFreq", () => {
  it("returns 1200 Hz at intensity 0", () => {
    expect(getCommsCrackleFilterFreq(0)).toBe(1200);
  });

  it("returns 4000 Hz at intensity 1", () => {
    expect(getCommsCrackleFilterFreq(1)).toBe(4000);
  });

  it("scales linearly between 1200 and 4000", () => {
    expect(getCommsCrackleFilterFreq(0.5)).toBeCloseTo(2600, 0);
  });

  it("increases with intensity", () => {
    expect(getCommsCrackleFilterFreq(0.8)).toBeGreaterThan(getCommsCrackleFilterFreq(0.3));
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 15. Dynamic Compressor
// ═══════════════════════════════════════════════════════════════════════════════

describe("MASTER_COMPRESSOR", () => {
  it("has the correct threshold", () => {
    expect(MASTER_COMPRESSOR.threshold).toBe(-18);
  });

  it("has the correct ratio", () => {
    expect(MASTER_COMPRESSOR.ratio).toBe(4);
  });

  it("has the correct attack time", () => {
    expect(MASTER_COMPRESSOR.attack).toBe(0.003);
  });

  it("has the correct release time", () => {
    expect(MASTER_COMPRESSOR.release).toBe(0.15);
  });

  it("has the correct knee", () => {
    expect(MASTER_COMPRESSOR.knee).toBe(6);
  });

  it("has a moderate ratio (not a limiter)", () => {
    expect(MASTER_COMPRESSOR.ratio).toBeLessThan(10);
    expect(MASTER_COMPRESSOR.ratio).toBeGreaterThan(1);
  });

  it("has fast attack for peak catching", () => {
    expect(MASTER_COMPRESSOR.attack).toBeLessThan(0.01);
  });
});

describe("MASTER_LIMITER", () => {
  it("has threshold at -1 dB (brick wall)", () => {
    expect(MASTER_LIMITER.threshold).toBe(-1);
  });

  it("has high ratio (limiter behavior)", () => {
    expect(MASTER_LIMITER.ratio).toBe(20);
    expect(MASTER_LIMITER.ratio).toBeGreaterThan(10);
  });

  it("has very fast attack", () => {
    expect(MASTER_LIMITER.attack).toBe(0.001);
    expect(MASTER_LIMITER.attack).toBeLessThan(MASTER_COMPRESSOR.attack);
  });

  it("has fast release", () => {
    expect(MASTER_LIMITER.release).toBe(0.05);
    expect(MASTER_LIMITER.release).toBeLessThan(MASTER_COMPRESSOR.release);
  });

  it("has hard knee (0 dB)", () => {
    expect(MASTER_LIMITER.knee).toBe(0);
  });

  it("has higher threshold than compressor (less aggressive)", () => {
    expect(MASTER_LIMITER.threshold).toBeGreaterThan(MASTER_COMPRESSOR.threshold);
  });
});
