import { describe, expect, it } from "vitest";

import { createInitialState } from "./engine";
import {
  alertAttr,
  batteryAttr,
  combatAttr,
  computeEnvironmentIntensity,
  depthChargeAttr,
  deriveInputHint,
  getCombatBanner,
  getImpactFlash,
  getProximityTypeLabel,
  getThreatGaugeState,
  headingCardinal,
  hullAttr,
  monsterAttr,
  stressAttr,
} from "./submarine-ui";
import type { Contact, DepthCharge, GameState } from "./types";

function makeState(): GameState {
  return createInitialState(42);
}

function makeContact(overrides: Partial<Contact> = {}): Contact {
  const base = createInitialState(7).contacts[0];
  if (!base) throw new Error("Expected at least one contact in seeded mission");
  return {
    ...base,
    id: overrides.id ?? "contact-test",
    label: overrides.label ?? "TEST",
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    alive: overrides.alive ?? true,
    ...overrides,
  };
}

function makeDepthCharge(overrides: Partial<DepthCharge> = {}): DepthCharge {
  return {
    id: overrides.id ?? "dc-test",
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    targetDepth: overrides.targetDepth ?? "deep",
    currentDepthIndex: overrides.currentDepthIndex ?? 2,
    ticksToDetonate: overrides.ticksToDetonate ?? 3,
    exploded: overrides.exploded ?? false,
  };
}

describe("submarine-ui helpers", () => {
  it("maps core threshold attributes consistently", () => {
    expect(batteryAttr(19)).toBe("critical");
    expect(batteryAttr(30)).toBe("low");
    expect(batteryAttr(60)).toBe("ok");

    expect(hullAttr(10)).toBe("terminal");
    expect(hullAttr(25)).toBe("critical");
    expect(hullAttr(40)).toBe("damaged");
    expect(hullAttr(80)).toBe("ok");

    expect(stressAttr(81)).toBe("critical");
    expect(stressAttr(70)).toBe("high");
    expect(stressAttr(30)).toBe("ok");

    expect(alertAttr(80)).toBe("hot");
    expect(alertAttr(40)).toBe("warm");
    expect(alertAttr(10)).toBe("cold");
  });

  it("derives monster, combat, and depth-charge flags from tactical state", () => {
    const state = makeState();
    state.contacts = [
      makeContact({ type: "monster", monsterStage: "approaching", aiState: "search" }),
      makeContact({ id: "sub-1", type: "submarine", aiState: "track", monsterStage: "dormant", x: 20 }),
    ];
    state.depthCharges = [makeDepthCharge()];

    expect(monsterAttr(state)).toBe("close");
    expect(combatAttr(state)).toBe("locked");
    expect(depthChargeAttr(state)).toBe("active");
  });

  it("computes environment intensity from pressure, proximity, and pursuit", () => {
    const state = makeState();
    state.player.depth = "abyss";
    state.player.hull = 30;
    state.contacts = [
      makeContact({ type: "destroyer", aiState: "track", x: 8, y: 6 }),
      makeContact({ id: "monster", type: "monster", monsterStage: "approaching", aiState: "search", x: 10, y: 0 }),
    ];

    const intensity = computeEnvironmentIntensity(state);

    expect(intensity.crush).toBeGreaterThan(0.8);
    expect(intensity.proximity).toBeGreaterThan(0.5);
    expect(intensity.pursuers).toBe(3);
    expect(intensity.nearestType).toBe("destroyer");
    expect(intensity.tier).toBe("critical");
  });

  it("prioritizes input hints around immediate threats", () => {
    const approachingMonsterState = makeState();
    approachingMonsterState.contacts = [makeContact({ type: "monster", monsterStage: "approaching" })];
    expect(deriveInputHint(approachingMonsterState)).toBe("flank  —  emergency blow  —  ask about monster");

    const monsterState = makeState();
    monsterState.contacts = [makeContact({ type: "monster", monsterStage: "striking" })];
    expect(deriveInputHint(monsterState)).toBe("quiet  —  knuckle  —  ask about monster");

    const lockState = makeState();
    lockState.contacts = [];
    lockState.targetId = "sub-1";
    lockState.lockProgress = 100;
    expect(deriveInputHint(lockState)).toBe("fire  —  lock is ready");

    const extractionState = makeState();
    extractionState.contacts = [];
    extractionState.phase = "extraction";
    expect(deriveInputHint(extractionState)).toBe("ask about extraction  —  where");
  });

  it("returns stable labels for proximity, threat, impact, and heading", () => {
    expect(getProximityTypeLabel("depth-worm")).toBe("WORM");
    expect(getProximityTypeLabel("unknown")).toBe("CONT");

    expect(getThreatGaugeState(0, 0)).toEqual({ level: 0, label: "CLR", tone: "clear" });
    expect(getThreatGaugeState(2, 0.7)).toEqual({ level: 3, label: "LCK", tone: "locked" });

    expect(getImpactFlash("damage", 1)).toBe("damage");
    expect(getImpactFlash("depth-charge", 4)).toBe("depthcharge");
    expect(getImpactFlash("damage", 0)).toBeNull();

    expect(headingCardinal(0)).toBe("N");
    expect(headingCardinal(45)).toBe("NE");
    expect(headingCardinal(270)).toBe("W");
  });

  it("selects combat banner copy by highest-priority threat", () => {
    const depthChargeState = makeState();
    depthChargeState.depthCharges = [makeDepthCharge()];
    expect(getCombatBanner(depthChargeState)).toEqual({
      text: "⚠ DEPTH CHARGES ⚠",
      tone: "engagement",
    });

    const firingState = makeState();
    firingState.contacts = [makeContact({ type: "submarine", aiState: "firing-solution" })];
    expect(getCombatBanner(firingState)).toEqual({
      text: "⚠ FIRING SOLUTION — EVADE ⚠",
      tone: "locked",
    });
  });
});
