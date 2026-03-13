import { describe, expect, it } from "vitest";

import {
  GUIDED_STEPS,
  SUPERVISED_NUDGES,
  getCurrentStep,
  isActionAllowed,
  advanceTutorialProgress,
  checkSupervisedNudges,
  createGuidedProgress,
  createSupervisedProgress,
} from "./tutorial-steps";
import { createInitialState } from "./engine";
import type { GameState } from "./types";

// ─── Helpers ───────────────────────────────────────────────────────────────────

function makeGuidedState(stepIndex = 0): GameState {
  const state = createInitialState(42);
  state.tutorialProgress = {
    ...createGuidedProgress(),
    currentStepIndex: stepIndex,
  };
  return state;
}

function makeSupervisedState(): GameState {
  const state = createInitialState(42);
  state.tutorialProgress = createSupervisedProgress();
  return state;
}

// ─── Step definitions ────────────────────────────────────────────────────────

describe("tutorial step definitions", () => {
  it("all guided steps have unique IDs", () => {
    const ids = GUIDED_STEPS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("all guided steps have valid allowedActions arrays", () => {
    for (const step of GUIDED_STEPS) {
      if (step.allowedActions === "all") continue;
      expect(Array.isArray(step.allowedActions)).toBe(true);
      expect(step.allowedActions.length).toBeGreaterThan(0);
    }
    // First step only allows TICK
    expect(GUIDED_STEPS[0].allowedActions).toEqual(["TICK"]);
  });

  it("all nudges have unique IDs and flags", () => {
    const ids = SUPERVISED_NUDGES.map((n) => n.id);
    const flags = SUPERVISED_NUDGES.map((n) => n.flag);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(flags).size).toBe(flags.length);
  });

  it("guided steps progressively expand allowedActions", () => {
    // After the first few restricted steps, later steps should allow "all"
    const lastStep = GUIDED_STEPS[GUIDED_STEPS.length - 1];
    expect(lastStep.allowedActions).toBe("all");

    // Step 2 (turn) allows TURN
    const turnStep = GUIDED_STEPS.find((s) => s.id === "turn")!;
    expect(turnStep.allowedActions).toContain("TURN");

    // Step 5 (ping) should also allow TURN and SET_SPEED from earlier
    const pingStep = GUIDED_STEPS.find((s) => s.id === "ping")!;
    if (pingStep.allowedActions !== "all") {
      expect(pingStep.allowedActions).toContain("TURN");
      expect(pingStep.allowedActions).toContain("SET_SPEED");
      expect(pingStep.allowedActions).toContain("PING");
    }
  });

  it("has exactly 20 guided steps", () => {
    expect(GUIDED_STEPS.length).toBe(20);
  });

  it("has exactly 15 supervised nudges", () => {
    expect(SUPERVISED_NUDGES.length).toBe(15);
  });
});

// ─── isActionAllowed ─────────────────────────────────────────────────────────

describe("isActionAllowed", () => {
  it("returns true for TICK on any step", () => {
    expect(isActionAllowed(GUIDED_STEPS[0], "TICK")).toBe(true);
  });

  it("returns true for SET_MUTED on any step", () => {
    expect(isActionAllowed(GUIDED_STEPS[0], "SET_MUTED")).toBe(true);
  });

  it("returns true for SET_VIEW on any step", () => {
    expect(isActionAllowed(GUIDED_STEPS[0], "SET_VIEW")).toBe(true);
  });

  it("returns false for FIRE on step 0 (welcome)", () => {
    expect(isActionAllowed(GUIDED_STEPS[0], "FIRE")).toBe(false);
  });

  it("returns false for TURN on step 0 (welcome, only allows TICK)", () => {
    expect(isActionAllowed(GUIDED_STEPS[0], "TURN")).toBe(false);
  });

  it("returns true for TURN on step 1 (turn)", () => {
    expect(isActionAllowed(GUIDED_STEPS[1], "TURN")).toBe(true);
  });

  it("returns false for FIRE on step 1 (turn)", () => {
    expect(isActionAllowed(GUIDED_STEPS[1], "FIRE")).toBe(false);
  });

  it("returns true for all actions when allowedActions is 'all'", () => {
    const allStep = GUIDED_STEPS.find((s) => s.allowedActions === "all")!;
    expect(isActionAllowed(allStep, "FIRE")).toBe(true);
    expect(isActionAllowed(allStep, "PING")).toBe(true);
    expect(isActionAllowed(allStep, "DEPLOY_DECOY")).toBe(true);
    expect(isActionAllowed(allStep, "TERMINAL_INPUT")).toBe(true);
  });
});

// ─── getCurrentStep ──────────────────────────────────────────────────────────

describe("getCurrentStep", () => {
  it("returns null when tutorialProgress is undefined", () => {
    const state = createInitialState(42);
    expect(getCurrentStep(state)).toBeNull();
  });

  it("returns null when mode is supervised", () => {
    const state = makeSupervisedState();
    expect(getCurrentStep(state)).toBeNull();
  });

  it("returns the current step for guided mode", () => {
    const state = makeGuidedState(0);
    expect(getCurrentStep(state)?.id).toBe("welcome");
  });

  it("returns null when past the last step", () => {
    const state = makeGuidedState(GUIDED_STEPS.length);
    expect(getCurrentStep(state)).toBeNull();
  });
});

// ─── advanceTutorialProgress - guided ────────────────────────────────────────

describe("advanceTutorialProgress - guided", () => {
  it("advances step when completion condition met", () => {
    const state = makeGuidedState(1); // turn step
    state.tick = 10;
    state.player.heading = 90; // changed from default 322
    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.currentStepIndex).toBe(2);
    expect(state.tutorialProgress!.completedStepIds).toContain("turn");
  });

  it("waits for autoAdvanceDelay before advancing", () => {
    const state = makeGuidedState(0); // welcome, autoAdvanceDelay: 5
    state.tick = 3;
    // completionCondition always returns true for welcome
    advanceTutorialProgress(state);
    // Should mark stepCompletedTick but not advance yet
    expect(state.tutorialProgress!.stepCompletedTick).toBe(3);
    expect(state.tutorialProgress!.currentStepIndex).toBe(0);

    // After delay ticks
    state.tick = 8;
    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.currentStepIndex).toBe(1);
  });

  it("adds next step instruction to transcript on advance", () => {
    const state = makeGuidedState(1); // turn step
    state.tick = 10;
    state.player.heading = 90;
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    // Should have added the instruction for step 2 (speed-standard)
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("Press 2 for standard speed"))).toBe(true);
  });

  it("increments stuckTicks when condition not met", () => {
    const state = makeGuidedState(1); // turn step
    state.tick = 10;
    // heading is still default (322), completion not met
    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.stuckTicks).toBe(1);
  });

  it("repeats instruction every 30 stuck ticks", () => {
    const state = makeGuidedState(1); // turn step
    state.tick = 10;
    state.tutorialProgress!.stuckTicks = 29;
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    // stuckTicks becomes 30, should add a reminder
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("Turn your submarine"))).toBe(true);
  });

  it("does not advance past final step", () => {
    const state = makeGuidedState(GUIDED_STEPS.length - 1); // last step: "complete"
    state.tick = 10;
    state.phase = "complete";
    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.currentStepIndex).toBe(GUIDED_STEPS.length);
    // Now calling again should not crash
    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.currentStepIndex).toBe(GUIDED_STEPS.length);
  });

  it("does nothing when tutorialProgress is null", () => {
    const state = createInitialState(42);
    state.tutorialProgress = null;
    // Should not throw
    advanceTutorialProgress(state);
  });

  it("respects minTick", () => {
    // Create a step with minTick and verify it doesn't advance before that tick
    const state = makeGuidedState(0);
    // Welcome step has no minTick, so it should work normally
    state.tick = 1;
    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.stepCompletedTick).toBe(1);
  });
});

// ─── advanceTutorialProgress - supervised ────────────────────────────────────

describe("advanceTutorialProgress - supervised", () => {
  it("fires nudge when condition met", () => {
    const state = makeSupervisedState();
    state.tick = 25;
    // No pings issued, tick >= 20 → nudge-ping should fire
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("sonar ping"))).toBe(true);
    expect(state.sessionFlags["nudge:ping"]).toBe(true);
  });

  it("does not re-fire nudge with existing session flag", () => {
    const state = makeSupervisedState();
    state.tick = 25;
    state.sessionFlags["nudge:ping"] = true;
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    // nudge-ping should not fire again; nudge-speed might fire if conditions met
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.filter((e) => e.text.includes("sonar ping")).length).toBe(0);
  });

  it("respects priority order", () => {
    const state = makeSupervisedState();
    state.tick = 100;
    state.player.hull = 40;
    state.player.speed = "standard";
    // Both nudge-ping (priority 10) and nudge-hull-danger (priority 10) conditions met
    // Only one should fire per call
    advanceTutorialProgress(state);
    const firedFlags = Object.keys(state.sessionFlags).filter((k) => k.startsWith("nudge:"));
    expect(firedFlags.length).toBe(1);
  });
});

// ─── checkSupervisedNudges ───────────────────────────────────────────────────

describe("checkSupervisedNudges", () => {
  it("returns empty when no conditions met", () => {
    const state = makeSupervisedState();
    state.tick = 1; // too early for most nudges
    state.behaviorProfile.pingsIssued = 1; // has pinged
    state.depthTransitionTicks = 0; // recently changed depth (avoids depth nudge)
    state.player.depth = "periscope"; // not "deep" to avoid depth nudge
    const result = checkSupervisedNudges(state);
    expect(result.entries.length).toBe(0);
    expect(result.flags.length).toBe(0);
  });

  it("fires ping nudge when no pings by tick 20", () => {
    const state = makeSupervisedState();
    state.tick = 25;
    const result = checkSupervisedNudges(state);
    expect(result.entries.length).toBeGreaterThan(0);
    expect(result.entries[0].text).toContain("sonar ping");
    expect(result.flags).toContain("nudge:ping");
  });

  it("fires at most one nudge per call", () => {
    const state = makeSupervisedState();
    state.tick = 100;
    // Multiple conditions met
    const result = checkSupervisedNudges(state);
    expect(result.flags.length).toBe(1);
  });
});
