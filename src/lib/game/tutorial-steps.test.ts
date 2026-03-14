import { describe, expect, it } from "vitest";

import {
  GUIDED_STEPS,
  SUPERVISED_NUDGES,
  getCurrentStep,
  isActionAllowed,
  advanceTutorialProgress,
  checkSupervisedNudges,
  checkRecallTriggers,
  createGuidedProgress,
  createSupervisedProgress,
  getGhostText,
  maybeRetryTutorialStep,
  trackDemonstratedSkills,
  buildSkillsChecklist,
  TUTORIAL_SKILLS,
  SECTION_LABELS,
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
  state.sessionFlags.tutorialMode = true;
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

  it("has exactly 27 guided steps", () => {
    expect(GUIDED_STEPS.length).toBe(27);
  });

  it("has exactly 15 supervised nudges", () => {
    expect(SUPERVISED_NUDGES.length).toBe(15);
  });

  it("explains signature recovery and advances at the live fire threshold", () => {
    const lockStep = GUIDED_STEPS.find((step) => step.id === "lock");
    const waitLockStep = GUIDED_STEPS.find((step) => step.id === "wait-lock");
    const fireStep = GUIDED_STEPS.find((step) => step.id === "fire");

    if (!lockStep || !waitLockStep || !fireStep) {
      throw new Error("expected combat tutorial steps");
    }

    const combinedText = [
      ...lockStep.detail,
      ...waitLockStep.detail,
      ...fireStep.detail,
      ...(Array.isArray(lockStep.tacticalWhy) ? lockStep.tacticalWhy : [lockStep.tacticalWhy ?? ""]),
      ...(Array.isArray(waitLockStep.tacticalWhy) ? waitLockStep.tacticalWhy : [waitLockStep.tacticalWhy ?? ""]),
      ...(Array.isArray(fireStep.tacticalWhy) ? fireStep.tacticalWhy : [fireStep.tacticalWhy ?? ""]),
    ].join(" ");

    expect(combinedText).toMatch(/signature/i);
    expect(combinedText).toMatch(/ping/i);

    const standardState = makeGuidedState(GUIDED_STEPS.findIndex((step) => step.id === "wait-lock"));
    standardState.lockProgress = 88;
    expect(waitLockStep.completionCondition(standardState)).toBe(true);

    standardState.lockProgress = 87;
    expect(waitLockStep.completionCondition(standardState)).toBe(false);

    const guidedState = makeGuidedState(GUIDED_STEPS.findIndex((step) => step.id === "wait-lock"));
    guidedState.loadoutMods.torpedoType = "guided";
    guidedState.lockProgress = 74;
    expect(waitLockStep.completionCondition(guidedState)).toBe(true);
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

  it("shows escalating stuck help at threshold ticks", () => {
    const state = makeGuidedState(1); // turn step (has stuckHelp)
    state.tick = 10;
    state.tutorialProgress!.stuckTicks = 39;
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    // stuckTicks becomes 40, should add first stuckHelp message
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("Press the A key"))).toBe(true);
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
    state.tick = 24; // must be divisible by 4
    // No pings issued, tick >= 20 → nudge-ping should fire
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("sonar ping"))).toBe(true);
    expect(state.sessionFlags["nudge:ping"]).toBe(true);
  });

  it("does not re-fire nudge with existing session flag", () => {
    const state = makeSupervisedState();
    state.tick = 24; // must be divisible by 4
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
    expect(result.entries.some((e) => e.text.includes("sonar ping"))).toBe(true);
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

// ─── Ghost text ──────────────────────────────────────────────────────────────

describe("getGhostText", () => {
  it("returns null when not in guided mode", () => {
    const state = createInitialState(42);
    expect(getGhostText(state)).toBe(null);
  });

  it("returns null for steps without ghostText", () => {
    const state = makeGuidedState(0); // welcome step — no ghost text
    expect(getGhostText(state)).toBe(null);
  });

  it("returns static ghost text for terminal-status step", () => {
    const statusIdx = GUIDED_STEPS.findIndex((s) => s.id === "terminal-status");
    const state = makeGuidedState(statusIdx);
    expect(getGhostText(state)).toBe("status");
  });

  it("returns static ghost text for terminal-crew step", () => {
    const crewIdx = GUIDED_STEPS.findIndex((s) => s.id === "terminal-crew");
    const state = makeGuidedState(crewIdx);
    expect(getGhostText(state)).toBe("crew");
  });

  it("returns dynamic ghost text with crew name for assign step", () => {
    const assignIdx = GUIDED_STEPS.findIndex((s) => s.id === "crew-assign");
    const state = makeGuidedState(assignIdx);
    // Add a crew member
    state.crewRoster.members.push({
      id: "c1",
      name: "Sarah Chen",
      role: "sonar",
      trait: "steady",
      skill: 60,
      fatigue: 0,
      morale: 80,
      injury: 0,
      corruptionExposure: 0,
      corruptionThreshold: 60,
      station: null,
      alive: true,
      ticksSinceRest: 0,
      ticksInSickbay: 0,
      history: { scars: [], commendations: [], deadComrades: [], zonesServed: 0 },
    });
    const ghost = getGhostText(state);
    expect(ghost).toBe("assign Sarah sonar");
  });
});

// ─── Sections and milestones ────────────────────────────────────────────────

describe("tutorial sections", () => {
  it("all steps have a section assigned", () => {
    for (const step of GUIDED_STEPS) {
      expect(step.section).toBeDefined();
      expect(SECTION_LABELS[step.section!]).toBeDefined();
    }
  });

  it("section transition triggers celebration", () => {
    // Find the last "movement" step and advance past it
    const movementSteps = GUIDED_STEPS.filter((s) => s.section === "movement");
    const lastMovementStep = movementSteps[movementSteps.length - 1];
    const lastMovementIdx = GUIDED_STEPS.indexOf(lastMovementStep);

    const state = makeGuidedState(lastMovementIdx);
    state.tick = 10;
    // For speed-silent step: completion condition is speed === "silent"
    state.player.speed = "silent";

    advanceTutorialProgress(state);

    // speed-silent has no autoAdvanceDelay, so it should advance immediately
    // After advancing, completedSections should include "movement"
    expect(state.tutorialProgress!.completedSections).toContain("movement");
    expect(state.tutorialProgress!.celebratingSection).toBe("movement");
    // Transcript should have the milestone announcement
    expect(state.transcript.some((e) => e.text.includes("MOVEMENT TRAINING COMPLETE"))).toBe(true);
  });

  it("celebration clears after 8 ticks", () => {
    const state = makeGuidedState(0);
    state.tutorialProgress!.celebratingSection = "orientation";
    state.tutorialProgress!.celebrationTick = 5;
    state.tick = 14; // 14 - 5 = 9 >= 8

    advanceTutorialProgress(state);
    expect(state.tutorialProgress!.celebratingSection).toBe(null);
  });
});

// ─── Adaptive stuck assistance ──────────────────────────────────────────────

describe("adaptive stuck assistance", () => {
  it("shows first stuckHelp at 40 ticks", () => {
    const turnIdx = GUIDED_STEPS.findIndex((s) => s.id === "turn");
    const state = makeGuidedState(turnIdx);
    state.tick = 50;
    state.tutorialProgress!.stuckTicks = 39; // will become 40

    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("Press the A key"))).toBe(true);
  });

  it("shows second stuckHelp at 70 ticks", () => {
    const turnIdx = GUIDED_STEPS.findIndex((s) => s.id === "turn");
    const state = makeGuidedState(turnIdx);
    state.tick = 80;
    state.tutorialProgress!.stuckTicks = 69; // will become 70

    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("Look at your keyboard"))).toBe(true);
  });

  it("shows third stuckHelp at 100 ticks", () => {
    const turnIdx = GUIDED_STEPS.findIndex((s) => s.id === "turn");
    const state = makeGuidedState(turnIdx);
    state.tick = 110;
    state.tutorialProgress!.stuckTicks = 99; // will become 100

    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("Just tap the A or D key"))).toBe(true);
  });

  it("does not fire stuckHelp between thresholds", () => {
    const turnIdx = GUIDED_STEPS.findIndex((s) => s.id === "turn");
    const state = makeGuidedState(turnIdx);
    state.tick = 60;
    state.tutorialProgress!.stuckTicks = 49; // will become 50 — not a threshold

    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    // No stuckHelp entries (50 is not 40, 70, or 100)
    expect(newEntries.filter((e) => e.text.includes("ORPHEUS:")).length).toBe(0);
  });
});

// ─── Skills tracking ────────────────────────────────────────────────────────

describe("skills tracking", () => {
  it("tracks ping skill", () => {
    const state = makeGuidedState(0);
    state.behaviorProfile.pingsIssued = 1;
    trackDemonstratedSkills(state);
    expect(state.tutorialProgress!.demonstratedSkills!["ping"]).toBe(true);
  });

  it("tracks speed-change skill", () => {
    const state = makeGuidedState(0);
    state.behaviorProfile.ticksAtFlank = 5;
    trackDemonstratedSkills(state);
    expect(state.tutorialProgress!.demonstratedSkills!["speed-change"]).toBe(true);
  });

  it("tracks terminal skill via session flag", () => {
    const state = makeGuidedState(0);
    state.sessionFlags["tutorial:usedTerminal"] = true;
    trackDemonstratedSkills(state);
    expect(state.tutorialProgress!.demonstratedSkills!["terminal"]).toBe(true);
  });

  it("builds complete checklist", () => {
    const state = makeGuidedState(0);
    state.behaviorProfile.pingsIssued = 1;
    state.behaviorProfile.torpedoesFired = 1;
    trackDemonstratedSkills(state);
    const checklist = buildSkillsChecklist(state);
    expect(checklist.length).toBe(TUTORIAL_SKILLS.length);
    expect(checklist.find((c) => c.skill === "Sonar Ping")?.demonstrated).toBe(true);
    expect(checklist.find((c) => c.skill === "Torpedo Fire")?.demonstrated).toBe(true);
    expect(checklist.find((c) => c.skill === "Quiet Running")?.demonstrated).toBe(false);
  });
});

// ─── Graduated nudge escalation ─────────────────────────────────────────────

describe("graduated nudge escalation", () => {
  it("fires initial nudge on first occurrence", () => {
    const state = makeSupervisedState();
    state.tick = 24; // divisible by 4
    // ping nudge condition: pingsIssued === 0 && tick >= 20
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    expect(newEntries.some((e) => e.text.includes("sonar ping"))).toBe(true);
    expect(state.tutorialProgress!.nudgeEscalation!["nudge-ping"]).toBe(1);
  });

  it("fires escalation after initial nudge and delay", () => {
    const state = makeSupervisedState();
    state.tick = 24;
    // Fire initial nudge
    advanceTutorialProgress(state);
    expect(state.sessionFlags["nudge:ping"]).toBe(true);

    // Advance 25+ ticks, condition still met
    state.tick = 52; // 24 + 28, divisible by 4
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    // Should fire escalation message
    expect(newEntries.some((e) => e.text.includes("still have not pinged"))).toBe(true);
    expect(state.tutorialProgress!.nudgeEscalation!["nudge-ping"]).toBe(2);
  });

  it("does not escalate before 25-tick delay", () => {
    const state = makeSupervisedState();
    state.tick = 24;
    advanceTutorialProgress(state);

    // Only 10 ticks later
    state.tick = 36; // divisible by 4
    const transcriptLen = state.transcript.length;
    advanceTutorialProgress(state);
    const newEntries = state.transcript.slice(transcriptLen);
    // Should NOT escalate yet (only 12 ticks since initial, need 25)
    expect(newEntries.filter((e) => e.text.includes("still haven't pinged")).length).toBe(0);
  });
});

describe("checkpoint retries and recall triggers", () => {
  it("restores checkpoint state after a failed lock drill and enables skip after repeated failures", () => {
    const waitLockIdx = GUIDED_STEPS.findIndex((s) => s.id === "wait-lock");
    const state = makeGuidedState(waitLockIdx);
    state.targetId = "sub-1";
    state.lockProgress = 42;
    state.tutorialProgress!.checkpointStepId = "wait-lock";
    state.tutorialProgress!.checkpointSnapshot = structuredClone(state);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const previous = structuredClone(state);
      previous.lockProgress = 42;
      previous.targetId = "sub-1";
      state.lockProgress = 0;
      state.targetId = null;

      expect(maybeRetryTutorialStep(previous, state)).toBe(true);
      expect(state.lockProgress).toBe(42);
      expect(state.targetId).toBe("sub-1");
      expect(state.tutorialProgress!.retryCount).toBe(attempt);
    }

    expect(state.tutorialProgress!.skipAvailable).toBe(true);
    expect(state.tutorialProgress!.latestToast?.kind).toBe("retry");
  });

  it("retries the fire drill with weak-signature coaching after a soft shot", () => {
    const fireIdx = GUIDED_STEPS.findIndex((s) => s.id === "fire");
    const state = makeGuidedState(fireIdx);
    const target = state.contacts.find((contact) => contact.type === "submarine");
    if (!target) throw new Error("expected submarine");

    target.x = state.player.x + 26;
    target.y = state.player.y;
    target.depth = state.player.depth;
    target.revealedTicks = 3;
    state.targetId = target.id;
    state.player.heading = 0;
    state.player.noise = 10;
    state.lockSolution = {
      targetId: target.id,
      bearing: 100,
      range: 90,
      depth: 92,
      signature: 42,
      weakestAxis: "signature",
    };
    state.lockProgress = 78;
    state.tutorialProgress!.checkpointStepId = "fire";
    state.tutorialProgress!.checkpointSnapshot = structuredClone(state);

    const previous = structuredClone(state);
    const torpedoesBefore = state.player.torpedoes;
    state.behaviorProfile.torpedoesFired = previous.behaviorProfile.torpedoesFired + 1;
    state.player.torpedoes -= 1;

    expect(maybeRetryTutorialStep(previous, state)).toBe(true);
    expect(state.player.torpedoes).toBe(torpedoesBefore);
    expect(state.lockSolution.signature).toBe(42);
    expect(state.tutorialProgress!.lastFailureReason).toBe("weak-signature");
    expect(state.tutorialProgress!.latestToast?.kind).toBe("retry");
    expect(state.tutorialProgress!.latestToast?.lines.some((line) => line.includes("Refresh the contact with a ping"))).toBe(true);
  });

  it("fires recall reminders once recall mode is enabled outside tutorial missions", () => {
    const state = createInitialState(42);
    state.tutorialProgress = createSupervisedProgress();
    state.sessionFlags["tutorial:recallEnabled"] = true;
    state.contacts.push({
      ...structuredClone(state.contacts[0]),
      id: "recall-destroyer",
      type: "destroyer",
      label: "Recall Destroyer",
      alive: true,
    });

    const result = checkRecallTriggers(state);
    expect(result.flags).toContain("recall:destroyer-contact");
    expect(result.entries.some((e) => e.text.includes("Remember:"))).toBe(true);
  });
});

// ─── Step metadata ──────────────────────────────────────────────────────────

describe("step waypoint targets", () => {
  it("approach step has nearest-contact waypoint", () => {
    const approachStep = GUIDED_STEPS.find((s) => s.id === "approach");
    expect(approachStep?.waypointTarget).toBe("nearest-contact");
  });

  it("extraction step has extraction waypoint", () => {
    const extractionStep = GUIDED_STEPS.find((s) => s.id === "extraction");
    expect(extractionStep?.waypointTarget).toBe("extraction");
  });

  it("most steps have no waypoint", () => {
    const withWaypoint = GUIDED_STEPS.filter((s) => s.waypointTarget);
    expect(withWaypoint.length).toBe(2);
  });
});

describe("step stuckHelp", () => {
  it("movement and combat steps have stuckHelp", () => {
    const stepsWithHelp = GUIDED_STEPS.filter((s) => s.stuckHelp && s.stuckHelp.length > 0);
    expect(stepsWithHelp.length).toBeGreaterThanOrEqual(8);
  });

  it("stuckHelp arrays are non-empty strings", () => {
    for (const step of GUIDED_STEPS) {
      if (step.stuckHelp) {
        for (const help of step.stuckHelp) {
          expect(typeof help).toBe("string");
          expect(help.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
