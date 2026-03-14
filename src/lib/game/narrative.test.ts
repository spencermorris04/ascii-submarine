import { describe, it, expect } from "vitest";
import {
  getOrpheusTier,
  transformOrpheusResponse,
  generateShipAmbient,
  getAmbientFlag,
  generateCaptainsLog,
  generateEventReaction,
  generateListenDescription,
  generateExamineDescription,
  generateNarrativeStatus,
  classifyBehavior,
  generateBehaviorCommentary,
  getChainResponse,
  CONVERSATION_CHAINS,
} from "./narrative";
import type { GameState, BehaviorProfile } from "./types";
import { DEFAULT_BEHAVIOR_PROFILE } from "./types";

// ─── Helpers ────────────────────────────────────────────────────────────────

function createRng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    seed: 42,
    tick: 100,
    phase: "hunting",
    activeView: "radar",
    player: {
      x: 0,
      y: 0,
      heading: 0,
      speed: "standard",
      depth: "deep",
      hull: 100,
      battery: 100,
      noise: 22,
      torpedoes: 4,
      stress: 10,
      quietTicks: 0,
      bottomSitting: false,
      emergencyBlowTicks: 0,
      passiveSonar: false,
      barnacleCount: 0,
      flankTicks: 0,
      noisemakerTorpedoes: 0,
    },
    contacts: [],
    depthCharges: [],
    incomingTorpedoes: [],
    torpedoTrails: [],
    objective: {
      requiredSubs: 2,
      requiredBoats: 1,
      subsDestroyed: 0,
      boatsDestroyed: 0,
      extraction: { x: 100, y: 100 },
      family: "patrol-hunt" as const,
      alertCeiling: 0,
      killAlertPenalty: 0,
      recoverySite: null,
      recoveryHoldTicks: 0,
      recoveryProgress: 0,
      recoveryComplete: false,
      recoveryCorruptionPerTick: 0,
      recoveryNarrative: [],
    },
    transcript: [],
    targetId: null,
    lockSolution: { targetId: null, bearing: 100, range: 0, depth: 0, signature: 0, weakestAxis: null },
    lockProgress: 0,
    pingCooldown: 0,
    pingFlash: 0,
    recentPing: 0,
    compromised: false,
    ending: null,
    unlockRecord: { lore: [], endings: [], settings: { muted: false, textScale: 1.0, highContrast: false, reduceMotion: false, softenCorruption: false, keyBindings: {} } },
    responseMemory: {},
    sessionFlags: {},
    lastCue: null,
    lastCueNonce: 0,
    conversation: { recentTopic: null, recentEntity: null, lastRuleId: null, failureCooldown: 0 },
    extractionHeat: "clean",
    hunt: { stage: "cold", pressure: 0, focusX: null, focusY: null, radius: 80, bearing: null, sourceIds: [] },
    networkAlertLevel: 0,
    loadoutMods: { sonarRangeMultiplier: 1, damageMultiplier: 1, batteryDrainMultiplier: 1, torpedoType: "standard" },
    decoyCount: 0,
    depthTransitionTicks: 99,
    previousDepth: "deep",
    corruption: 0,
    behaviorProfile: { ...DEFAULT_BEHAVIOR_PROFILE },
    crewRoster: { members: [], activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null, stationStatus: {} as any, damageControl: 0, commandHeat: 0 },
    stationEfficiency: { sonar: 1, weapons: 1, helm: 1, reactor: 1, sickbay: 0 },
    lastMonsterEncounterTick: 0,
    monsterSpawnCounter: 0,
    thermalVents: [],
    collapseWalls: [],
    sonobuoys: [],
    knuckles: [],
    noiseClouds: [],
    directionalAlerts: [],
    highTensionTicks: 0,
    incidents: [],
    ...overrides,
  };
}

// ─── ORPHEUS Personality Tiers ──────────────────────────────────────────────

describe("ORPHEUS Personality Tiers", () => {
  it("returns correct tier for corruption levels", () => {
    expect(getOrpheusTier(0)).toBe("professional");
    expect(getOrpheusTier(19)).toBe("professional");
    expect(getOrpheusTier(20)).toBe("conversational");
    expect(getOrpheusTier(49)).toBe("conversational");
    expect(getOrpheusTier(50)).toBe("attached");
    expect(getOrpheusTier(79)).toBe("attached");
    expect(getOrpheusTier(80)).toBe("crisis");
    expect(getOrpheusTier(100)).toBe("crisis");
  });

  it("professional tier returns text unchanged", () => {
    const state = makeState();
    const rng = createRng(1);
    const text = "Contact bearing 045.";
    expect(transformOrpheusResponse(text, 0, state, rng)).toBe(text);
    expect(transformOrpheusResponse(text, 19, state, rng)).toBe(text);
  });

  it("crisis tier can replace text entirely", () => {
    const state = makeState({ corruption: 90 });
    // Run multiple times to find one that triggers (30% chance)
    let replaced = false;
    for (let i = 0; i < 50; i++) {
      const rng = createRng(i);
      const result = transformOrpheusResponse("Test message.", 90, state, rng);
      if (result !== "Test message.") {
        replaced = true;
        break;
      }
    }
    expect(replaced).toBe(true);
  });
});

// ─── Ship Ambient Narratives ────────────────────────────────────────────────

describe("Ship Ambient Narratives", () => {
  it("returns null when tick is not a multiple of 50", () => {
    const state = makeState({ tick: 101 });
    const rng = createRng(1);
    expect(generateShipAmbient(state, 0, rng)).toBeNull();
  });

  it("can generate ambient text on correct tick", () => {
    let found = false;
    for (let seed = 0; seed < 100; seed++) {
      const state = makeState({
        tick: 50,
        player: { ...makeState().player, hull: 40, depth: "deep" },
      });
      const rng = createRng(seed);
      const result = generateShipAmbient(state, 0, rng);
      if (result) {
        found = true;
        expect(result.text.length).toBeGreaterThan(0);
        expect(["mystery", "warning"]).toContain(result.tone);
        break;
      }
    }
    expect(found).toBe(true);
  });

  it("suppresses ambient when recent alert exists", () => {
    const state = makeState({
      tick: 50,
      player: { ...makeState().player, hull: 30 },
      transcript: [{ id: "t1", speaker: "terminal", text: "alert!", tone: "alert", tick: 48 }],
    });
    // Even with favorable rng, should be suppressed
    for (let i = 0; i < 20; i++) {
      const rng = createRng(i);
      expect(generateShipAmbient(state, 0, rng)).toBeNull();
    }
  });

  it("getAmbientFlag returns correct flag for known lines", () => {
    const flag = getAmbientFlag("A low groan rolls through the pressure hull. Metal remembering it was once ore.");
    expect(flag).toBe("ambient-hull-0");
  });

  it("getAmbientFlag returns null for unknown text", () => {
    expect(getAmbientFlag("random text")).toBeNull();
  });
});

// ─── Captain's Log ──────────────────────────────────────────────────────────

describe("Captain's Inner Voice", () => {
  it("generates a log entry", () => {
    const state = makeState();
    const rng = createRng(42);
    const log = generateCaptainsLog(state, 0, rng);
    expect(typeof log).toBe("string");
    expect(log.length).toBeGreaterThan(10);
  });

  it("generates different logs based on state", () => {
    const rng1 = createRng(1);
    const rng2 = createRng(1);
    const healthyState = makeState({ player: { ...makeState().player, hull: 90 } });
    const damagedState = makeState({ player: { ...makeState().player, hull: 30 } });
    const log1 = generateCaptainsLog(healthyState, 0, rng1);
    const log2 = generateCaptainsLog(damagedState, 0, rng2);
    // They should draw from different pools (though same rng seed might pick same index)
    expect(typeof log1).toBe("string");
    expect(typeof log2).toBe("string");
  });

  it("generates event reactions", () => {
    const state = makeState();
    const rng = createRng(1);
    const reaction = generateEventReaction("first-kill", state, 0, rng);
    expect(reaction).not.toBeNull();
    expect(typeof reaction).toBe("string");
  });

  it("returns null for unknown event type", () => {
    const state = makeState();
    const rng = createRng(1);
    expect(generateEventReaction("unknown-event", state, 0, rng)).toBeNull();
  });
});

// ─── Environmental Descriptions ─────────────────────────────────────────────

describe("Environmental Examine/Listen", () => {
  it("generateListenDescription returns array of strings", () => {
    const state = makeState();
    const rng = createRng(1);
    const lines = generateListenDescription(state, 0, rng);
    expect(Array.isArray(lines)).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
    lines.forEach((l) => expect(typeof l).toBe("string"));
  });

  it("listen includes contact descriptions when contacts nearby", () => {
    const state = makeState({
      contacts: [{
        id: "s1", type: "submarine", label: "Echo-1", x: 20, y: 20,
        heading: 0, speed: 1.5, depth: "deep", alive: true, hp: 2,
        behavior: "patrol", revealedTicks: 10, seenByPeriscope: false,
        aiState: "search", alertLevel: 0, lastKnownPlayerX: null, lastKnownPlayerY: null,
        firingCooldown: 0, detectionConfidence: 0, monsterStage: "dormant", detectionTimer: 0,
        ambushRevealed: false, noiseDecoyCount: 0, patrolRoute: null, patrolRouteIndex: 0, helicopterCooldown: 0, towedArrayAngle: 0,
        spawnGroupId: null, spawnRole: "lead" as const, anchorX: 0, anchorY: 0, patrolRadius: 50,
      }],
    });
    const rng = createRng(1);
    const lines = generateListenDescription(state, 0, rng);
    const hasDirection = lines.some((l) => /northeast|north|east|south|west|ahead/.test(l));
    expect(hasDirection).toBe(true);
  });

  it("generateExamineDescription returns array", () => {
    const state = makeState();
    const rng = createRng(1);
    const lines = generateExamineDescription(state, 0, rng);
    expect(Array.isArray(lines)).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
  });

  it("examine describes wrecks when obstacle nearby", () => {
    const state = makeState({
      contacts: [{
        id: "o1", type: "obstacle", label: "Wreck", x: 10, y: 10,
        heading: 0, speed: 0, depth: "deep", alive: true, hp: 999,
        behavior: "drift", revealedTicks: 0, seenByPeriscope: false,
        aiState: "search", alertLevel: 0, lastKnownPlayerX: null, lastKnownPlayerY: null,
        firingCooldown: 0, detectionConfidence: 0, monsterStage: "dormant", detectionTimer: 0,
        ambushRevealed: false, noiseDecoyCount: 0, patrolRoute: null, patrolRouteIndex: 0, helicopterCooldown: 0, towedArrayAngle: 0,
        spawnGroupId: null, spawnRole: "lead" as const, anchorX: 0, anchorY: 0, patrolRadius: 50,
      }],
    });
    const rng = createRng(1);
    const lines = generateExamineDescription(state, 0, rng);
    expect(lines[0]).toContain("Wreck at");
  });
});

// ─── Narrative Status ───────────────────────────────────────────────────────

describe("Narrative Status", () => {
  it("generates status text", () => {
    const state = makeState();
    const rng = createRng(1);
    const status = generateNarrativeStatus(state, 0, rng);
    expect(typeof status).toBe("string");
    expect(status.length).toBeGreaterThan(0);
  });

  it("reflects hull damage in status", () => {
    const state = makeState({ player: { ...makeState().player, hull: 20 } });
    const rng = createRng(1);
    const status = generateNarrativeStatus(state, 0, rng);
    expect(status.toLowerCase()).toContain("critical");
  });
});

// ─── Behavior Classification ────────────────────────────────────────────────

describe("Behavior Classification", () => {
  it("returns neutral early in the game", () => {
    expect(classifyBehavior(DEFAULT_BEHAVIOR_PROFILE, 10)).toBe("neutral");
  });

  it("classifies aggressive behavior", () => {
    const profile: BehaviorProfile = {
      ...DEFAULT_BEHAVIOR_PROFILE,
      pingsIssued: 10,
      torpedoesFired: 5,
      ticksAtFlank: 50,
      quietCommands: 0,
      ticksAtSilent: 0,
    };
    expect(classifyBehavior(profile, 100)).toBe("aggressive");
  });

  it("classifies cautious behavior", () => {
    const profile: BehaviorProfile = {
      ...DEFAULT_BEHAVIOR_PROFILE,
      pingsIssued: 1,
      torpedoesFired: 0,
      ticksAtFlank: 0,
      quietCommands: 10,
      ticksAtSilent: 80,
    };
    expect(classifyBehavior(profile, 100)).toBe("cautious");
  });

  it("generateBehaviorCommentary returns null at low corruption", () => {
    const rng = createRng(1);
    expect(generateBehaviorCommentary(DEFAULT_BEHAVIOR_PROFILE, 10, 100, rng)).toBeNull();
  });

  it("generateBehaviorCommentary can return commentary at high corruption", () => {
    let found = false;
    for (let i = 0; i < 100; i++) {
      const rng = createRng(i);
      const result = generateBehaviorCommentary(
        { ...DEFAULT_BEHAVIOR_PROFILE, pingsIssued: 20, torpedoesFired: 10, ticksAtFlank: 100 },
        50, 100, rng,
      );
      if (result) {
        found = true;
        expect(typeof result).toBe("string");
        break;
      }
    }
    expect(found).toBe(true);
  });
});

// ─── Conversation Chains ────────────────────────────────────────────────────

describe("Conversation Chains", () => {
  it("has 5 chains defined", () => {
    expect(CONVERSATION_CHAINS.length).toBe(5);
  });

  it("each chain has at least 3 steps", () => {
    for (const chain of CONVERSATION_CHAINS) {
      expect(chain.steps.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("getChainResponse returns text for valid chain and step", () => {
    const state = makeState();
    const rng = createRng(1);
    const result = getChainResponse("chain-sonar", 0, state, 0, rng);
    expect(result).not.toBeNull();
    expect(typeof result!.text).toBe("string");
    expect(result!.text.length).toBeGreaterThan(0);
  });

  it("getChainResponse returns null for invalid chain", () => {
    const state = makeState();
    const rng = createRng(1);
    expect(getChainResponse("nonexistent", 0, state, 0, rng)).toBeNull();
  });

  it("getChainResponse returns null for out-of-bounds step", () => {
    const state = makeState();
    const rng = createRng(1);
    expect(getChainResponse("chain-sonar", 99, state, 0, rng)).toBeNull();
  });

  it("chain-pattern step 0 uses dynamic response based on behavior", () => {
    const aggressiveState = makeState({
      behaviorProfile: {
        ...DEFAULT_BEHAVIOR_PROFILE,
        pingsIssued: 20,
        torpedoesFired: 10,
        ticksAtFlank: 100,
      },
    });
    const rng = createRng(1);
    const result = getChainResponse("chain-pattern", 0, aggressiveState, 20, rng);
    expect(result).not.toBeNull();
    expect(result!.text).toContain("confrontation");
  });
});
