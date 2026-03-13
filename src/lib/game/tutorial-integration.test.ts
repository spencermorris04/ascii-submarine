import { describe, expect, it } from "vitest";

import { createInitialState, gameReducer } from "./engine";
import { GUIDED_STEPS, createGuidedProgress, createSupervisedProgress } from "./tutorial-steps";
import type { GameState, GameAction } from "./types";

// ─── Helpers ───────────────────────────────────────────────────────────────────

function makeGuidedState(stepIndex = 0): GameState {
  const state = createInitialState(42);
  state.tutorialProgress = {
    ...createGuidedProgress(),
    currentStepIndex: stepIndex,
  };
  return state;
}

function dispatch(state: GameState, action: GameAction): GameState {
  return gameReducer(state, action);
}

function tick(state: GameState, count = 1): GameState {
  let s = state;
  for (let i = 0; i < count; i++) {
    s = dispatch(s, { type: "TICK" });
  }
  return s;
}

// ─── Action gating integration ───────────────────────────────────────────────

describe("tutorial engine integration", () => {
  it("action gating blocks FIRE during welcome step", () => {
    let state = makeGuidedState(0); // welcome step, allowedActions: ["TICK"]
    const hullBefore = state.player.hull;
    state = dispatch(state, { type: "FIRE" });
    // FIRE should be blocked; transcript should have a hint
    expect(state.transcript.some((e) => e.text.includes("Welcome aboard"))).toBe(true);
  });

  it("action gating blocks TURN during welcome step", () => {
    let state = makeGuidedState(0);
    const headingBefore = state.player.heading;
    state = dispatch(state, { type: "TURN", delta: 15 });
    // Heading should not change because action was blocked
    expect(state.player.heading).toBe(headingBefore);
  });

  it("action gating allows TURN during turn step", () => {
    let state = makeGuidedState(1); // turn step, allowedActions: ["TURN"]
    const headingBefore = state.player.heading;
    state = dispatch(state, { type: "TURN", delta: 15 });
    expect(state.player.heading).not.toBe(headingBefore);
  });

  it("TICK always passes through action gating", () => {
    let state = makeGuidedState(0);
    const tickBefore = state.tick;
    state = dispatch(state, { type: "TICK" });
    expect(state.tick).toBe(tickBefore + 1);
  });

  it("SET_MUTED always passes through action gating", () => {
    let state = makeGuidedState(0);
    state = dispatch(state, { type: "SET_MUTED", muted: true });
    expect(state.unlockRecord.settings.muted).toBe(true);
  });

  it("normal play unaffected when tutorialProgress is undefined", () => {
    let state = createInitialState(42);
    expect(state.tutorialProgress).toBeUndefined();
    const headingBefore = state.player.heading;
    state = dispatch(state, { type: "TURN", delta: 15 });
    // Should work normally
    expect(state.player.heading).not.toBe(headingBefore);
  });

  it("step advances when completion condition met via TICK", () => {
    // Welcome step auto-advances after 5 ticks (completionCondition always true)
    let state = makeGuidedState(0);
    state = tick(state, 6); // 6 ticks should be enough for welcome (delay=5)
    expect(state.tutorialProgress!.currentStepIndex).toBe(1);
    expect(state.tutorialProgress!.completedStepIds).toContain("welcome");
  });

  it("guided mode progresses through turn step", () => {
    let state = makeGuidedState(1); // turn step
    // Try to turn
    state = dispatch(state, { type: "TURN", delta: 15 });
    // Tick to process advancement
    state = dispatch(state, { type: "TICK" });
    // Heading changed, should advance
    expect(state.tutorialProgress!.currentStepIndex).toBe(2);
  });

  it("guided mode progresses through speed steps", () => {
    let state = makeGuidedState(2); // speed-standard step
    // Player starts at standard speed in createInitialState, so condition is already met
    state = dispatch(state, { type: "TICK" });
    expect(state.tutorialProgress!.currentStepIndex).toBe(3);

    // Now on speed-silent step
    state = dispatch(state, { type: "SET_SPEED", speed: "silent" });
    state = dispatch(state, { type: "TICK" });
    expect(state.tutorialProgress!.currentStepIndex).toBe(4);
  });

  it("action gating resets stuckTicks on allowed action", () => {
    let state = makeGuidedState(1); // turn step
    // Tick a few times to build stuckTicks
    state = tick(state, 5);
    expect(state.tutorialProgress!.stuckTicks).toBeGreaterThan(0);
    // Now perform an allowed action (TURN)
    state = dispatch(state, { type: "TURN", delta: 5 });
    expect(state.tutorialProgress!.stuckTicks).toBe(0);
  });

  it("terminal input sets tutorial session flags", () => {
    let state = makeGuidedState(14); // terminal-status step, allowedActions: "all"
    state = dispatch(state, { type: "TERMINAL_INPUT", input: "status" });
    expect(state.sessionFlags["tutorial:usedTerminal"]).toBe(true);
  });

  it("crew terminal input sets tutorial:viewedCrew flag", () => {
    let state = makeGuidedState(15); // terminal-crew step
    state = dispatch(state, { type: "TERMINAL_INPUT", input: "crew" });
    expect(state.sessionFlags["tutorial:viewedCrew"]).toBe(true);
  });

  it("supervised mode fires nudges appropriately", () => {
    let state = createInitialState(42);
    state.tutorialProgress = createSupervisedProgress();
    // Tick forward without acting — by tick 25, nudge-ping should fire
    state = tick(state, 25);
    const nudgeEntries = state.transcript.filter((e) => e.text.includes("sonar ping"));
    expect(nudgeEntries.length).toBeGreaterThan(0);
    expect(state.sessionFlags["nudge:ping"]).toBe(true);
  });

  it("supervised nudge does not re-fire after flag is set", () => {
    let state = createInitialState(42);
    state.tutorialProgress = createSupervisedProgress();
    state = tick(state, 25); // fires nudge-ping
    const countBefore = state.transcript.filter((e) => e.text.includes("sonar ping")).length;
    state = tick(state, 10);
    const countAfter = state.transcript.filter((e) => e.text.includes("sonar ping")).length;
    expect(countAfter).toBe(countBefore);
  });

  it("blocked action adds hint to transcript", () => {
    let state = makeGuidedState(1); // turn step
    const transcriptLen = state.transcript.length;
    state = dispatch(state, { type: "FIRE" }); // not allowed
    expect(state.transcript.length).toBe(transcriptLen + 1);
    expect(state.transcript[state.transcript.length - 1].text).toContain("Turn your submarine");
  });
});
