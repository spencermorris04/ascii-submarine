import { describe, expect, it } from "vitest";

import { campaignReducer, createInitialCampaignState } from "./campaign-reducer";
import { calculateDebrief } from "./debrief";
import { buyUpgrade, DEFAULT_LOADOUT } from "./loadout";
import { getAvailableNextZones, getZoneTemplate, ZONE_GRAPH } from "./zones";
import { createInitialState } from "../engine";
import { defaultUnlockRecord } from "../storage";
import { createSupervisedProgress } from "../tutorial-steps";
import type { GameState, Loadout } from "../types";

// ─── Zone graph tests ─────────────────────────────────────────────────────────

describe("zone graph", () => {
  it("start zone exists as a valid template", () => {
    const zone = getZoneTemplate(ZONE_GRAPH.start);
    expect(zone).toBeDefined();
    expect(zone.id).toBe(ZONE_GRAPH.start);
  });

  it("final zone exists as a valid template", () => {
    const zone = getZoneTemplate(ZONE_GRAPH.finalZone);
    expect(zone).toBeDefined();
    expect(zone.id).toBe(ZONE_GRAPH.finalZone);
  });

  it("all edge targets are valid zone IDs", () => {
    for (const [from, targets] of Object.entries(ZONE_GRAPH.edges)) {
      expect(getZoneTemplate(from)).toBeDefined();
      for (const to of targets) {
        expect(getZoneTemplate(to)).toBeDefined();
      }
    }
  });

  it("getAvailableNextZones returns correct successors", () => {
    const next = getAvailableNextZones(ZONE_GRAPH, ZONE_GRAPH.start);
    expect(next.length).toBeGreaterThan(0);
    // All results should be in the edges from start
    for (const id of next) {
      expect(ZONE_GRAPH.edges[ZONE_GRAPH.start]).toContain(id);
    }
  });

  it("routes through both tutorial missions before patrol", () => {
    expect(getAvailableNextZones(ZONE_GRAPH, "training-ops")).toEqual(["tutorial-supervised"]);
    expect(getAvailableNextZones(ZONE_GRAPH, "tutorial-supervised")).toEqual(["patrol"]);
  });

  it("final zone has no successors", () => {
    const next = getAvailableNextZones(ZONE_GRAPH, ZONE_GRAPH.finalZone);
    expect(next).toEqual([]);
  });
});

// ─── Loadout & upgrades ───────────────────────────────────────────────────────

describe("loadout upgrades", () => {
  it("buyUpgrade returns new loadout and reduced salvage", () => {
    const result = buyUpgrade({ ...DEFAULT_LOADOUT }, 200, "sonar-2");
    expect(result).not.toBeNull();
    expect(result!.loadout.sonarRange).toBe(2);
    expect(result!.salvage).toBe(200 - 80); // sonar-2 costs 80
  });

  it("buyUpgrade returns null if already owned", () => {
    const loadout: Loadout = { ...DEFAULT_LOADOUT, sonarRange: 2 };
    const result = buyUpgrade(loadout, 500, "sonar-2");
    expect(result).toBeNull();
  });

  it("buyUpgrade returns null if insufficient salvage", () => {
    const result = buyUpgrade({ ...DEFAULT_LOADOUT }, 10, "sonar-2");
    expect(result).toBeNull();
  });

  it("torpedo-extra increases torpedo capacity", () => {
    const result = buyUpgrade({ ...DEFAULT_LOADOUT }, 100, "torpedo-extra");
    expect(result).not.toBeNull();
    expect(result!.loadout.torpedoCapacity).toBe(DEFAULT_LOADOUT.torpedoCapacity + 1);
  });
});

// ─── Parameterized createInitialState ─────────────────────────────────────────

describe("parameterized createInitialState", () => {
  it("creates state with default contacts when no zone provided", () => {
    const state = createInitialState(42);
    expect(state.contacts.length).toBeGreaterThan(0);
    expect(state.player.torpedoes).toBe(4);
  });

  it("creates state from zone template with correct contacts", () => {
    const zone = getZoneTemplate("patrol");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    // Should have contacts matching the zone's enemy specs
    const subs = state.contacts.filter((c) => c.type === "submarine");
    const boats = state.contacts.filter((c) => c.type === "boat");
    expect(subs.length).toBe(zone.enemies.filter((e) => e.type === "submarine").length);
    expect(boats.length).toBe(zone.enemies.filter((e) => e.type === "boat").length);
  });

  it("applies loadout torpedo capacity", () => {
    const zone = getZoneTemplate("patrol");
    const loadout: Loadout = { ...DEFAULT_LOADOUT, torpedoCapacity: 6 };
    const state = createInitialState(42, defaultUnlockRecord, zone, loadout);
    expect(state.player.torpedoes).toBe(6);
  });

  it("applies sonar range multiplier from loadout", () => {
    const zone = getZoneTemplate("patrol");
    const loadout: Loadout = { ...DEFAULT_LOADOUT, sonarRange: 2 };
    const state = createInitialState(42, defaultUnlockRecord, zone, loadout);
    expect(state.loadoutMods.sonarRangeMultiplier).toBeCloseTo(1.15);
  });

  it("applies hull plating damage multiplier from loadout", () => {
    const zone = getZoneTemplate("patrol");
    const loadout: Loadout = { ...DEFAULT_LOADOUT, hullPlating: 1 };
    const state = createInitialState(42, defaultUnlockRecord, zone, loadout);
    expect(state.loadoutMods.damageMultiplier).toBeCloseTo(0.85);
  });
});

// ─── Debrief / salvage calculation ────────────────────────────────────────────

describe("debrief calculation", () => {
  it("awards salvage for kills", () => {
    const zone = getZoneTemplate("patrol");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    // Simulate some kills
    const modified: GameState = {
      ...state,
      objective: { ...state.objective, subsDestroyed: 2, boatsDestroyed: 1 },
      tick: 100,
      networkAlertLevel: 20,
      player: { ...state.player, hull: 80 },
    };
    const debrief = calculateDebrief(modified, zone);
    expect(debrief.killsSubs).toBe(2);
    expect(debrief.killsBoats).toBe(1);
    expect(debrief.salvageEarned).toBeGreaterThan(0);
  });

  it("awards stealth bonus for low alert", () => {
    const zone = getZoneTemplate("patrol");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    const stealthy: GameState = {
      ...state,
      objective: { ...state.objective, subsDestroyed: 1 },
      tick: 100,
      networkAlertLevel: 10,
      player: { ...state.player, hull: 90 },
    };
    const loud: GameState = {
      ...stealthy,
      networkAlertLevel: 80,
    };
    const debriefStealth = calculateDebrief(stealthy, zone);
    const debriefLoud = calculateDebrief(loud, zone);
    expect(debriefStealth.salvageEarned).toBeGreaterThan(debriefLoud.salvageEarned);
  });

  it("omits tutorial checklist during live patrol recall reminders", () => {
    const zone = getZoneTemplate("patrol");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    state.tutorialProgress = createSupervisedProgress();
    state.sessionFlags["tutorial:recallEnabled"] = true;

    const debrief = calculateDebrief(state, zone);

    expect(debrief.skillsChecklist).toBeUndefined();
  });
});

// ─── Campaign reducer ─────────────────────────────────────────────────────────

describe("campaign reducer", () => {
  it("creates initial state at title screen", () => {
    const state = createInitialCampaignState();
    expect(state.screen).toBe("title");
    expect(state.run).toBeNull();
    expect(state.mission).toBeNull();
  });

  it("START_RUN creates a run and goes to campaign-map", () => {
    const state = createInitialCampaignState();
    const next = campaignReducer(state, { type: "START_RUN", seed: 123 });
    expect(next.screen).toBe("campaign-map");
    expect(next.run).not.toBeNull();
    expect(next.run!.seed).toBe(123);
    expect(next.run!.currentZoneId).toBe(ZONE_GRAPH.start);
  });

  it("START_ZONE creates a mission and goes to mission screen", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = campaignReducer(state, { type: "START_ZONE" });
    expect(state.screen).toBe("mission");
    expect(state.mission).not.toBeNull();
    expect(state.mission!.contacts.length).toBeGreaterThan(0);
    expect(state.mission!.tutorialProgress?.mode).toBe("guided");
  });

  it("START_ZONE uses supervised tutorial mode for the second training mission", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = {
      ...state,
      run: {
        ...state.run!,
        currentZoneId: "tutorial-supervised",
      },
    };

    state = campaignReducer(state, { type: "START_ZONE" });

    expect(state.mission!.tutorialProgress?.mode).toBe("supervised");
    expect(state.mission!.sessionFlags.tutorialMode).toBe(true);
  });

  it("START_ZONE enables patrol recall prompts after both tutorial missions", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = {
      ...state,
      run: {
        ...state.run!,
        currentZoneId: "patrol",
        sessionFlags: {
          ...state.run!.sessionFlags,
          tutorialGuidedComplete: true,
          tutorialSupervisedComplete: true,
        },
      },
    };

    state = campaignReducer(state, { type: "START_ZONE" });

    expect(state.mission!.sessionFlags["tutorial:recallEnabled"]).toBe(true);
    expect(state.mission!.sessionFlags.tutorialMode).not.toBe(true);
    expect(state.mission!.tutorialProgress?.mode).toBe("supervised");
  });

  it("CHOOSE_ZONE updates currentZoneId", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    // Get available next zones after start
    const nextZones = getAvailableNextZones(ZONE_GRAPH, ZONE_GRAPH.start);
    if (nextZones.length > 0) {
      state = campaignReducer(state, { type: "CHOOSE_ZONE", zoneId: nextZones[0] });
      expect(state.run!.currentZoneId).toBe(nextZones[0]);
    }
  });

  it("MISSION_ACTION forwards to game reducer", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = campaignReducer(state, { type: "START_ZONE" });
    const initialTick = state.mission!.tick;
    state = campaignReducer(state, {
      type: "MISSION_ACTION",
      action: { type: "TICK" },
    });
    expect(state.mission!.tick).toBe(initialTick + 1);
  });

  it("BUY_UPGRADE modifies loadout and deducts salvage", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    // Give some salvage
    state = {
      ...state,
      run: { ...state.run!, salvage: 300 },
    };
    state = campaignReducer(state, { type: "BUY_UPGRADE", upgrade: "sonar-2" });
    expect(state.run!.loadout.sonarRange).toBe(2);
    expect(state.run!.salvage).toBe(300 - 80);
  });

  it("RESTART_RUN returns to title with no run", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = campaignReducer(state, { type: "RESTART_RUN" });
    expect(state.screen).toBe("title");
    expect(state.run).toBeNull();
  });

  it("RETURN_TO_TITLE clears run and mission", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = campaignReducer(state, { type: "START_ZONE" });
    state = campaignReducer(state, { type: "RETURN_TO_TITLE" });
    expect(state.screen).toBe("title");
    expect(state.run).toBeNull();
    expect(state.mission).toBeNull();
  });
});

// ─── Corruption system tests ────────────────────────────────────────────────

import {
  getCorruptionTier,
  applyCorruptionToRadar,
  corruptTerminalResponse,
  getCorruptedValue,
} from "./corruption";

describe("corruption tier", () => {
  it("returns correct tier for each range", () => {
    expect(getCorruptionTier(0)).toBe("none");
    expect(getCorruptionTier(19)).toBe("none");
    expect(getCorruptionTier(20)).toBe("low");
    expect(getCorruptionTier(39)).toBe("low");
    expect(getCorruptionTier(40)).toBe("mid");
    expect(getCorruptionTier(59)).toBe("mid");
    expect(getCorruptionTier(60)).toBe("high");
    expect(getCorruptionTier(79)).toBe("high");
    expect(getCorruptionTier(80)).toBe("critical");
    expect(getCorruptionTier(100)).toBe("critical");
  });
});

describe("applyCorruptionToRadar", () => {
  it("returns unchanged output at corruption < 20", () => {
    const input = "hello\nworld";
    expect(applyCorruptionToRadar(input, 10, Math.random)).toBe(input);
  });

  it("returns a string of the same line count at mid corruption", () => {
    const input = "line1\nline2\nline3";
    const result = applyCorruptionToRadar(input, 50, Math.random);
    expect(result.split("\n").length).toBe(3);
  });

  it("corrupts characters at high corruption with seeded rng", () => {
    const input = "ABCDEFGHIJ".repeat(10);
    let callCount = 0;
    const deterministicRng = () => {
      callCount++;
      return callCount % 5 === 0 ? 0.01 : 0.99; // every 5th char gets corrupted
    };
    const result = applyCorruptionToRadar(input, 50, deterministicRng);
    expect(result).not.toBe(input);
  });
});

describe("corruptTerminalResponse", () => {
  it("returns unchanged response below corruption 40", () => {
    const response = "Target bearing 045, range 80.";
    expect(corruptTerminalResponse(response, 30, Math.random)).toBe(response);
  });

  it("may garble words at mid corruption", () => {
    // With deterministic rng that always triggers garbling
    const response = "Target bearing north";
    const alwaysCorrupt = () => {
      return 0.01; // always below threshold
    };
    const result = corruptTerminalResponse(response, 50, alwaysCorrupt);
    // At least one word should be reversed (words > 3 chars)
    expect(result).not.toBe(response);
  });
});

describe("getCorruptedValue", () => {
  it("returns exact value below corruption 60", () => {
    expect(getCorruptedValue(100, 50, Math.random)).toBe(100);
  });

  it("may deviate at high corruption", () => {
    const alwaysTrigger = () => 0.1; // below 0.3 threshold, triggers deviation
    const result = getCorruptedValue(100, 80, alwaysTrigger);
    // With maxDeviation 0.20 and rng returning 0.1: deviation = (0.2 - 1) * 0.20 = -0.16
    // result = round(100 * (1 + -0.16)) = round(84) = 84
    expect(result).not.toBe(100);
  });
});

// ─── Mission Family Tests ────────────────────────────────────────────────────

describe("mission families", () => {
  it("patrol zone has patrol-hunt family", () => {
    const zone = getZoneTemplate("patrol");
    expect(zone.familyConfig?.family).toBe("patrol-hunt");
  });

  it("silent-corridor has silent-transit family with alert ceiling", () => {
    const zone = getZoneTemplate("silent-corridor");
    expect(zone.familyConfig?.family).toBe("silent-transit");
    expect(zone.familyConfig?.alertCeiling).toBe(65);
    expect(zone.familyConfig?.killAlertPenalty).toBe(12);
  });

  it("november-7 has recovery family with recovery site", () => {
    const zone = getZoneTemplate("november-7");
    expect(zone.familyConfig?.family).toBe("recovery");
    expect(zone.familyConfig?.recoverySite).toBeDefined();
    expect(zone.familyConfig?.recoveryHoldTicks).toBe(40);
    expect(zone.familyConfig?.recoveryCorruptionPerTick).toBe(0.4);
  });

  it("silent-corridor has zero required kills", () => {
    const zone = getZoneTemplate("silent-corridor");
    expect(zone.requiredKills.subs).toBe(0);
    expect(zone.requiredKills.boats).toBe(0);
  });

  it("november-7 has zero required kills (recovery mission)", () => {
    const zone = getZoneTemplate("november-7");
    expect(zone.requiredKills.subs).toBe(0);
    expect(zone.requiredKills.boats).toBe(0);
  });

  it("all zones have a familyConfig", () => {
    for (const [id] of Object.entries(ZONE_GRAPH.edges)) {
      const zone = getZoneTemplate(id);
      expect(zone.familyConfig).toBeDefined();
      expect(zone.familyConfig!.family).toBeDefined();
    }
  });

  it("all zones have a routeHint", () => {
    for (const [id] of Object.entries(ZONE_GRAPH.edges)) {
      const zone = getZoneTemplate(id);
      expect(zone.routeHint).toBeDefined();
      expect(typeof zone.routeHint).toBe("string");
    }
  });

  it("silent-corridor creates state with transit objective", () => {
    const zone = getZoneTemplate("silent-corridor");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    expect(state.objective.family).toBe("silent-transit");
    expect(state.objective.alertCeiling).toBe(65);
    expect(state.objective.killAlertPenalty).toBe(12);
  });

  it("november-7 creates state with recovery objective", () => {
    const zone = getZoneTemplate("november-7");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    expect(state.objective.family).toBe("recovery");
    expect(state.objective.recoverySite).not.toBeNull();
    expect(state.objective.recoveryHoldTicks).toBe(40);
    expect(state.objective.recoveryProgress).toBe(0);
    expect(state.objective.recoveryComplete).toBe(false);
  });

  it("debrief includes mission family and narrative", () => {
    const zone = getZoneTemplate("patrol");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    const modified: GameState = {
      ...state,
      objective: { ...state.objective, subsDestroyed: 2, boatsDestroyed: 1 },
      tick: 100,
      networkAlertLevel: 10,
      player: { ...state.player, hull: 90 },
      ending: "clean-extraction",
    };
    const debrief = calculateDebrief(modified, zone);
    expect(debrief.family).toBe("patrol-hunt");
    expect(debrief.narrativeLines.length).toBeGreaterThan(0);
    expect(debrief.familyBonusLabel).toBeDefined();
  });

  it("silent-transit debrief awards ghost bonus for low alert", () => {
    const zone = getZoneTemplate("silent-corridor");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    const ghostRun: GameState = {
      ...state,
      tick: 100,
      networkAlertLevel: 5,
      ending: "ghost-extraction",
    };
    const debrief = calculateDebrief(ghostRun, zone);
    expect(debrief.family).toBe("silent-transit");
    expect(debrief.familyBonusSalvage).toBeGreaterThan(0);
    expect(debrief.familyBonusLabel).toBe("Ghost Run");
  });

  it("recovery debrief awards bonus when artifact secured", () => {
    const zone = getZoneTemplate("november-7");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    const recovered: GameState = {
      ...state,
      objective: { ...state.objective, recoveryComplete: true },
      tick: 200,
      ending: "artifact-secured",
    };
    const debrief = calculateDebrief(recovered, zone);
    expect(debrief.family).toBe("recovery");
    expect(debrief.familyBonusSalvage).toBeGreaterThan(0);
    expect(debrief.familyBonusLabel).toBe("Data Secured");
  });

  it("recovery debrief penalizes incomplete recovery", () => {
    const zone = getZoneTemplate("november-7");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    const incomplete: GameState = {
      ...state,
      objective: { ...state.objective, recoveryComplete: false, recoveryProgress: 10 },
      tick: 200,
      ending: "artifact-lost",
    };
    const debrief = calculateDebrief(incomplete, zone);
    expect(debrief.familyBonusLabel).toBe("Recovery Incomplete");
    expect(debrief.familyBonusSalvage).toBeLessThan(0);
  });
});

// ─── Route Consequence Tests ─────────────────────────────────────────────────

describe("route consequences", () => {
  it("new run initializes with default route consequences", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    expect(state.run!.routeConsequences).toBeDefined();
    expect(state.run!.routeConsequences.corridorBurned).toBe(false);
    expect(state.run!.routeConsequences.artifactRecovered).toBe(false);
    expect(state.run!.routeConsequences.ghostRunCount).toBe(0);
    expect(state.run!.routeConsequences.totalKills).toBe(0);
    expect(state.run!.routeConsequences.cleanZoneStreak).toBe(0);
  });

  it("all zones have debriefNarrative for key endings", () => {
    // The 3 featured missions should have bespoke debrief text
    for (const id of ["patrol", "silent-corridor", "november-7"]) {
      const zone = getZoneTemplate(id);
      expect(zone.debriefNarrative).toBeDefined();
      expect(Object.keys(zone.debriefNarrative!).length).toBeGreaterThan(0);
    }
  });
});

// ─── Edge Case Tests ─────────────────────────────────────────────────────────

describe("silent-transit stays in hunting phase", () => {
  it("silent-corridor state starts in hunting phase with no extraction transition", () => {
    const zone = getZoneTemplate("silent-corridor");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    expect(state.phase).toBe("hunting");
    expect(state.objective.family).toBe("silent-transit");
    // requiredKills is 0 — but phase should NOT auto-transition to extraction
    expect(state.objective.requiredSubs).toBe(0);
    expect(state.objective.requiredBoats).toBe(0);
  });
});

describe("recovery corruption persistence", () => {
  it("recovery debrief includes corruption from recovery hold ticks", () => {
    const zone = getZoneTemplate("november-7");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    // Simulate 30 ticks of recovery (0.4 corruption per tick = 12 extra)
    const modified: GameState = {
      ...state,
      objective: {
        ...state.objective,
        recoveryProgress: 30,
        recoveryComplete: false,
      },
      corruption: state.corruption + 30 * 0.4,
      tick: 200,
      ending: "artifact-lost",
    };
    const debrief = calculateDebrief(modified, zone);
    // Should include zone.corruptionGain (22) + recovery corruption (30 * 0.4 = 12)
    expect(debrief.corruptionGained).toBe(22 + 12);
  });

  it("full recovery debrief includes full recovery corruption", () => {
    const zone = getZoneTemplate("november-7");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    const modified: GameState = {
      ...state,
      objective: {
        ...state.objective,
        recoveryProgress: 40,
        recoveryComplete: true,
      },
      corruption: state.corruption + 40 * 0.4,
      tick: 250,
      ending: "artifact-secured",
    };
    const debrief = calculateDebrief(modified, zone);
    // Zone corruption (22) + 40 ticks * 0.4 = 16
    expect(debrief.corruptionGained).toBe(22 + 16);
  });
});

describe("november-7 uses authored recovery narrative", () => {
  it("november-7 state has recovery narrative from zone template", () => {
    const zone = getZoneTemplate("november-7");
    const state = createInitialState(42, defaultUnlockRecord, zone);
    expect(state.objective.recoveryNarrative.length).toBe(8);
    expect(state.objective.recoveryNarrative[0]).toContain("ORPHEUS is receiving");
  });
});

describe("artifact intel consequence", () => {
  it("artifact intel flag is set when artifactRecovered is true and entering final zone", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    // Manually set route consequences and zone to final
    state = {
      ...state,
      run: {
        ...state.run!,
        currentZoneId: state.run!.zoneGraph.finalZone,
        routeConsequences: {
          ...state.run!.routeConsequences,
          artifactRecovered: true,
        },
      },
    };
    state = campaignReducer(state, { type: "START_ZONE" });
    expect(state.mission!.sessionFlags.artifactIntel).toBe(true);
  });

  it("artifact intel flag is NOT set when artifactRecovered is false", () => {
    let state = createInitialCampaignState();
    state = campaignReducer(state, { type: "START_RUN", seed: 42 });
    state = {
      ...state,
      run: {
        ...state.run!,
        currentZoneId: state.run!.zoneGraph.finalZone,
        routeConsequences: {
          ...state.run!.routeConsequences,
          artifactRecovered: false,
        },
      },
    };
    state = campaignReducer(state, { type: "START_ZONE" });
    expect(state.mission!.sessionFlags.artifactIntel).toBeUndefined();
  });
});
