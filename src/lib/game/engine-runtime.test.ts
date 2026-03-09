import { describe, expect, it } from "vitest";

import { gameEngine } from "./engine";

describe("game engine runtime", () => {
  it("publishes a mechanic catalog for the full simulation surface", () => {
    expect(gameEngine.mechanics.length).toBeGreaterThanOrEqual(6);
    expect(gameEngine.mechanics.some((mechanic) => mechanic.id === "tick-simulation")).toBe(true);
    expect(gameEngine.mechanics.some((mechanic) => mechanic.id === "terminal-and-dialogue")).toBe(true);
  });

  it("supports batched dispatch helpers for fast deterministic iteration", () => {
    const state = gameEngine.createState({ seed: 321 });
    const next = gameEngine.dispatchMany(state, [
      { type: "SET_SPEED", speed: "silent" },
      { type: "TURN", delta: 12 },
      { type: "TICK" },
      { type: "TICK" },
    ]);

    expect(next.tick).toBe(2);
    expect(next.player.speed).toBe("silent");
    expect(next.player.heading).not.toBe(state.player.heading);
  });

  it("runs scripted scenarios with setup, command, and tick steps", () => {
    const result = gameEngine.runScenario({
      seed: 991,
      setup(state) {
        state.phase = "extraction";
        state.objective.subsDestroyed = state.objective.requiredSubs;
        state.objective.boatsDestroyed = state.objective.requiredBoats;
        state.player.x = state.objective.extraction.x;
        state.player.y = state.objective.extraction.y;
      },
      steps: [
        { label: "captain requests status", command: "status" },
        { label: "resolve extraction", ticks: 1 },
      ],
    });

    expect(result.history).toHaveLength(2);
    expect(result.finalState.phase).toBe("complete");
    expect(result.finalState.ending).toBe("clean-extraction");
  });

  it("allows extension plugins to wrap the base mechanics", () => {
    const pluginEngine = gameEngine.extend({
      id: "ping-audit",
      afterDispatch({ state, action }) {
        if (action.type !== "PING") {
          return;
        }
        const next = structuredClone(state);
        next.sessionFlags["plugin:ping-audit"] = true;
        return next;
      },
    });

    const state = pluginEngine.createState({ seed: 555 });
    const next = pluginEngine.dispatch(state, { type: "PING" });

    expect(next.sessionFlags["plugin:ping-audit"]).toBe(true);
    expect(state.sessionFlags["plugin:ping-audit"]).toBeUndefined();
  });
});
