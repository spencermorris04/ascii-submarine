import { describe, expect, it } from "vitest";

import {
  createCrewMember,
  generateStartingCrew,
  generateRecruitPool,
  recruitCost,
  deriveCondition,
  computeStationEfficiency,
  updateCrewTick,
  applyCrewDamage,
  deriveCrewStress,
  reassignCrew,
  crewStatusSummary,
  EMPTY_CREW_ROSTER,
  DEFAULT_STATION_EFFICIENCY,
} from "./crew";
import { checkCrewEvents, resolveDilemma } from "./crew-events";
import { createInitialState, gameReducer } from "./engine";
import type { CrewMember, CrewRoster, GameState } from "./types";

// ─── Helpers ───────────────────────────────────────────────────────────────────

function createRng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function stateWithCrew(members: CrewMember[]): GameState {
  const state = createInitialState(42);
  state.crewRoster = {
    members,
    activeDilemma: null,
    lastEventTick: -100,
    commsLog: [],
    activeConvoCrewId: null,
  };
  state.stationEfficiency = computeStationEfficiency(members);
  return state;
}

// ─── Crew creation ──────────────────────────────────────────────────────────

describe("crew creation", () => {
  it("creates a crew member with valid defaults", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng);
    expect(member.alive).toBe(true);
    expect(member.skill).toBeGreaterThanOrEqual(40);
    expect(member.skill).toBeLessThanOrEqual(100);
    expect(member.fatigue).toBe(0);
    expect(member.morale).toBe(70);
    expect(member.injury).toBe(0);
  });

  it("generates 5 starting crew with unique names", () => {
    const rng = createRng(42);
    const crew = generateStartingCrew(rng);
    expect(crew).toHaveLength(5);
    const names = crew.map((m) => m.name);
    expect(new Set(names).size).toBe(5);
    // Each should have a station assigned
    const stations = crew.map((m) => m.station).filter(Boolean);
    expect(stations).toHaveLength(5);
  });

  it("generates recruit pool", () => {
    const rng = createRng(99);
    const pool = generateRecruitPool(rng, 3, 3);
    expect(pool).toHaveLength(3);
    pool.forEach((m) => {
      expect(m.station).toBeNull(); // recruits start unassigned
    });
  });

  it("recruit cost scales with skill", () => {
    const rng = createRng(1);
    const low = createCrewMember(rng, { skill: 50 });
    const high = createCrewMember(rng, { skill: 90 });
    expect(recruitCost(high)).toBeGreaterThan(recruitCost(low));
  });
});

// ─── Condition derivation ──────────────────────────────────────────────────

describe("condition derivation", () => {
  it("returns healthy for default member", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng);
    expect(deriveCondition(member)).toBe("healthy");
  });

  it("returns dead for dead member", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { alive: false });
    expect(deriveCondition(member)).toBe("dead");
  });

  it("returns fatigued at 65 fatigue", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { fatigue: 65 });
    expect(deriveCondition(member)).toBe("fatigued");
  });

  it("returns exhausted at 90 fatigue", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { fatigue: 90 });
    expect(deriveCondition(member)).toBe("exhausted");
  });

  it("returns injured with injury > 0", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { injury: 30 });
    expect(deriveCondition(member)).toBe("injured");
  });

  it("returns critical with injury > 80", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { injury: 85 });
    expect(deriveCondition(member)).toBe("critical");
  });

  it("returns shaken with morale < 25", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { morale: 20 });
    expect(deriveCondition(member)).toBe("shaken");
  });

  it("returns corrupted when exposure >= threshold", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { corruptionExposure: 55, corruptionThreshold: 50 });
    expect(deriveCondition(member)).toBe("corrupted");
  });
});

// ─── Station efficiency ──────────────────────────────────────────────────────

describe("station efficiency", () => {
  it("returns low efficiency for unstaffed stations", () => {
    const eff = computeStationEfficiency([]);
    expect(eff.sonar).toBe(0.6);
    expect(eff.weapons).toBe(0.5);
    expect(eff.helm).toBe(0.5);
    expect(eff.reactor).toBe(0.6);
    expect(eff.sickbay).toBe(0);
  });

  it("increases efficiency when stations are staffed", () => {
    const rng = createRng(1);
    const crew = generateStartingCrew(rng);
    const eff = computeStationEfficiency(crew);
    expect(eff.sonar).toBeGreaterThan(0.6);
    expect(eff.weapons).toBeGreaterThan(0.5);
    expect(eff.helm).toBeGreaterThan(0.5);
    expect(eff.reactor).toBeGreaterThan(0.6);
  });

  it("dead crew don't contribute efficiency", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { station: "sonar", skill: 80, alive: false });
    const eff = computeStationEfficiency([member]);
    expect(eff.sonar).toBe(0.6); // unstaffed
  });
});

// ─── Per-tick updates ───────────────────────────────────────────────────────

describe("crew tick updates", () => {
  it("increases fatigue for crew on station", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { station: "sonar", fatigue: 0 });
    const state = stateWithCrew([member]);

    updateCrewTick(state);

    expect(state.crewRoster.members[0].fatigue).toBeGreaterThan(0);
  });

  it("decreases fatigue for resting crew", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { station: null, fatigue: 50 });
    const state = stateWithCrew([member]);

    updateCrewTick(state);

    expect(state.crewRoster.members[0].fatigue).toBeLessThan(50);
  });

  it("increases corruption exposure based on global corruption", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { corruptionExposure: 0 });
    const state = stateWithCrew([member]);
    state.corruption = 80;

    updateCrewTick(state);

    expect(state.crewRoster.members[0].corruptionExposure).toBeGreaterThan(0);
  });

  it("faithful trait halves corruption rate", () => {
    const rng = createRng(1);
    const faithful = createCrewMember(rng, { trait: "faithful", corruptionExposure: 0 });
    const normal = createCrewMember(rng, { trait: "veteran", corruptionExposure: 0 });

    const state1 = stateWithCrew([faithful]);
    state1.corruption = 80;
    updateCrewTick(state1);

    const state2 = stateWithCrew([normal]);
    state2.corruption = 80;
    updateCrewTick(state2);

    expect(state1.crewRoster.members[0].corruptionExposure)
      .toBeLessThan(state2.crewRoster.members[0].corruptionExposure);
  });

  it("heals injured crew in sickbay", () => {
    const rng = createRng(1);
    const medic = createCrewMember(rng, { station: "sickbay", role: "medic", skill: 80 });
    const injured = createCrewMember(rng, { station: "sickbay", injury: 40 });
    const state = stateWithCrew([medic, injured]);

    // Multiple ticks to see healing
    for (let i = 0; i < 10; i++) {
      updateCrewTick(state);
    }

    // Injury should be reduced (medic in sickbay provides healing)
    expect(state.crewRoster.members[1].injury).toBeLessThan(40);
  });
});

// ─── Crew damage ─────────────────────────────────────────────────────────────

describe("crew damage from hull hits", () => {
  it("can injure crew on large hits", () => {
    const rng = createRng(42);
    const members = generateStartingCrew(rng);
    const state = stateWithCrew(members);

    // Apply multiple large damage events to increase chance of injury
    for (let i = 0; i < 10; i++) {
      const dmgRng = createRng(i * 37);
      applyCrewDamage(state, 15, dmgRng);
    }

    const injured = state.crewRoster.members.filter((m) => m.injury > 0 || !m.alive);
    expect(injured.length).toBeGreaterThan(0);
  });
});

// ─── Crew stress derivation ──────────────────────────────────────────────────

describe("crew stress", () => {
  it("returns moderate stress for default crew", () => {
    const rng = createRng(1);
    const crew = generateStartingCrew(rng);
    const roster: CrewRoster = { members: crew, activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    const stress = deriveCrewStress(roster);
    // Default: fatigue=0, morale=70, injury=0 → stress = 0*0.3 + 30*0.5 + 0*0.2 = 15
    expect(stress).toBeGreaterThanOrEqual(0);
    expect(stress).toBeLessThan(50);
  });

  it("returns high stress for exhausted low-morale crew", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { fatigue: 90, morale: 10 });
    const roster: CrewRoster = { members: [member], activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    const stress = deriveCrewStress(roster);
    // 90*0.3 + 90*0.5 + 0*0.2 = 27+45 = 72
    expect(stress).toBeGreaterThan(60);
  });
});

// ─── Reassignment ────────────────────────────────────────────────────────────

describe("crew reassignment", () => {
  it("moves crew to a new station", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { id: "test-1", station: "sonar" });
    const roster: CrewRoster = { members: [member], activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    const updated = reassignCrew(roster, "test-1", "helm");
    expect(updated.members[0].station).toBe("helm");
  });

  it("unassigns previous occupant when assigning to same station", () => {
    const rng = createRng(1);
    const a = createCrewMember(rng, { id: "a", station: "sonar" });
    const b = createCrewMember(rng, { id: "b", station: "helm" });
    const roster: CrewRoster = { members: [a, b], activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    const updated = reassignCrew(roster, "b", "sonar");
    expect(updated.members.find((m) => m.id === "a")!.station).toBeNull();
    expect(updated.members.find((m) => m.id === "b")!.station).toBe("sonar");
  });
});

// ─── Status summary ──────────────────────────────────────────────────────────

describe("crew status summary", () => {
  it("returns summary lines for crew", () => {
    const rng = createRng(1);
    const crew = generateStartingCrew(rng);
    const roster: CrewRoster = { members: crew, activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    const lines = crewStatusSummary(roster);
    expect(lines.length).toBe(5);
    lines.forEach((line) => {
      expect(line).toContain("sk:");
    });
  });
});

// ─── Events ──────────────────────────────────────────────────────────────────

describe("crew events", () => {
  it("generates exhaustion event for fatigued crew", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { fatigue: 90, station: "sonar" });
    const state = stateWithCrew([member]);
    state.tick = 100;
    state.crewRoster.lastEventTick = 0;

    checkCrewEvents(state, createRng(42));

    expect(state.crewRoster.activeDilemma).not.toBeNull();
    expect(state.crewRoster.activeDilemma!.id).toBe("exhaustion-breakdown");
  });

  it("resolves dilemma and clears it", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { id: "test-1", fatigue: 90, station: "sonar" });
    const state = stateWithCrew([member]);
    state.tick = 100;
    state.crewRoster.lastEventTick = 0;

    checkCrewEvents(state, createRng(42));
    expect(state.crewRoster.activeDilemma).not.toBeNull();

    resolveDilemma(state, 0); // "Force rest"
    expect(state.crewRoster.activeDilemma).toBeNull();
  });

  it("does not generate events during cooldown", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { fatigue: 90, station: "sonar" });
    const state = stateWithCrew([member]);
    state.tick = 10;
    state.crewRoster.lastEventTick = 5;

    checkCrewEvents(state, createRng(42));

    expect(state.crewRoster.activeDilemma).toBeNull();
  });
});

// ─── Engine integration ──────────────────────────────────────────────────────

describe("engine crew integration", () => {
  it("initializes with empty crew roster in standalone mode", () => {
    const state = createInitialState(42);
    expect(state.crewRoster.members).toHaveLength(0);
    expect(state.stationEfficiency.sonar).toBe(1.0);
  });

  it("processes REASSIGN_CREW action", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { id: "test-1", station: "sonar", name: "Test" });
    const state = createInitialState(42);
    state.crewRoster = { members: [member], activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    state.stationEfficiency = computeStationEfficiency([member]);

    const next = gameReducer(state, { type: "REASSIGN_CREW", crewId: "test-1", station: "helm" });
    expect(next.crewRoster.members[0].station).toBe("helm");
  });

  it("TICK updates crew fatigue", () => {
    const rng = createRng(1);
    const member = createCrewMember(rng, { station: "sonar", fatigue: 10 });
    const state = createInitialState(42);
    state.crewRoster = { members: [member], activeDilemma: null, lastEventTick: -100, commsLog: [], activeConvoCrewId: null };
    state.stationEfficiency = computeStationEfficiency([member]);

    const next = gameReducer(state, { type: "TICK" });
    expect(next.crewRoster.members[0].fatigue).toBeGreaterThan(10);
  });
});
