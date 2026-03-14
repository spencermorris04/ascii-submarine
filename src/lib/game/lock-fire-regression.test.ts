import { describe, expect, it } from "vitest";
import { createInitialState, gameReducer, getContactSnapshot, bearingFrom, TORPEDO_RANGE } from "./engine";
import type { Contact, GameState } from "./types";

/**
 * Regression tests for the lock-on and fire mechanic.
 *
 * Historical bug: lock progress could never reach the fire threshold (88% for
 * standard torpedoes) because:
 * 1. Bearing gains were too narrow (only +12 within 10° off-bow, -8 beyond 40°)
 * 2. Signature used an exponential decay `(target - current) * 0.32` that
 *    asymptotically approached but never reached its target value
 * 3. Lock decayed too aggressively when bearing drifted even briefly
 */

function placeContactNearPlayer(state: GameState, offsetX: number, offsetY: number): Contact {
  const contact = state.contacts.find((c) => c.alive && c.type !== "monster" && c.type !== "obstacle" && c.type !== "decoy" && c.type !== "leviathan" && c.type !== "barnacle-swarm");
  if (!contact) {
    throw new Error("No valid contact found in state");
  }
  contact.x = state.player.x + offsetX;
  contact.y = state.player.y + offsetY;
  contact.depth = state.player.depth;
  contact.alive = true;
  contact.revealedTicks = 10;
  contact.seenByPeriscope = false;
  contact.speed = 0;
  return contact;
}

function gameBearing(player: { x: number; y: number }, target: { x: number; y: number }): number {
  return bearingFrom(player, target);
}

describe("lock-on regression: lock must reach fire threshold", () => {
  it("lock reaches fire threshold (88%) within 8 ticks under ideal conditions", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 0;

    // Place contact 40u ahead, well within torpedo range
    const contact = placeContactNearPlayer(state, 40, 0);
    state.player.heading = gameBearing(state.player, contact);

    state = gameReducer(state, { type: "LOCK_TARGET" });
    expect(state.targetId).toBe(contact.id);

    let reachedThreshold = false;
    let ticksToThreshold = -1;
    for (let i = 0; i < 15; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = gameBearing(state.player, contact);

      state = gameReducer(state, { type: "TICK" });

      if (state.lockProgress >= 88 && !reachedThreshold) {
        reachedThreshold = true;
        ticksToThreshold = i + 1;
      }
    }

    expect(reachedThreshold).toBe(true);
    // Should reach threshold quickly — within 8 ticks
    expect(ticksToThreshold).toBeLessThanOrEqual(8);
  });

  it("can fire torpedo once lock reaches threshold", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 5;

    const contact = placeContactNearPlayer(state, 40, 0);
    state.player.heading = gameBearing(state.player, contact);

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // Tick until lock reaches threshold, then fire immediately
    for (let i = 0; i < 15; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = gameBearing(state.player, contact);
      state = gameReducer(state, { type: "TICK" });

      if (state.lockProgress >= 88) {
        break;
      }
    }

    expect(state.lockProgress).toBeGreaterThanOrEqual(88);

    const torpedoesBefore = state.player.torpedoes;
    state = gameReducer(state, { type: "FIRE" });
    expect(state.player.torpedoes).toBeLessThan(torpedoesBefore);
  });

  it("lock stays above threshold while player maintains bearing", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.player.speed = "silent"; // slow speed to avoid overshooting
    state.activeView = "radar";
    state.recentPing = 5;

    // Place contact further away to avoid overshoot at silent speed
    const contact = placeContactNearPlayer(state, 60, 0);
    state.player.heading = gameBearing(state.player, contact);

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // Build the lock
    for (let i = 0; i < 12; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = gameBearing(state.player, contact);
      state = gameReducer(state, { type: "TICK" });
    }

    expect(state.lockProgress).toBeGreaterThanOrEqual(88);

    // Hold for 10 more ticks — lock should stay above threshold
    let droppedBelow = false;
    for (let i = 0; i < 10; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = gameBearing(state.player, contact);
      state = gameReducer(state, { type: "TICK" });

      if (state.lockProgress < 88) {
        droppedBelow = true;
      }
    }

    expect(droppedBelow).toBe(false);
  });

  it("lock works with moderate bearing offset (20° off-bow)", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 5;

    const contact = placeContactNearPlayer(state, 40, 0);
    // Point ~20° away from the target
    const targetBearing = gameBearing(state.player, contact);
    state.player.heading = (targetBearing + 20) % 360;

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // With 20° off-bow, lock should still be achievable within ~12 ticks
    for (let i = 0; i < 12; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      // Keep the same 20° offset (player doesn't correct)
      state.player.heading = (gameBearing(state.player, contact) + 20) % 360;
      state = gameReducer(state, { type: "TICK" });
    }

    expect(state.lockProgress).toBeGreaterThanOrEqual(88);
  });

  it("lock degrades gracefully when bearing drifts beyond 55°", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 5;

    const contact = placeContactNearPlayer(state, 40, 0);
    state.player.heading = gameBearing(state.player, contact);

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // Build to full lock
    for (let i = 0; i < 10; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = gameBearing(state.player, contact);
      state = gameReducer(state, { type: "TICK" });
    }

    const peakProgress = state.lockProgress;
    expect(peakProgress).toBeGreaterThanOrEqual(88);

    // Now turn away 60° — lock should degrade but not instantly zero out
    for (let i = 0; i < 5; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = (gameBearing(state.player, contact) + 60) % 360;
      state = gameReducer(state, { type: "TICK" });
    }

    // Should have degraded but still be above 50 (not instantly destroyed)
    expect(state.lockProgress).toBeGreaterThan(50);
    expect(state.lockProgress).toBeLessThan(peakProgress);
  });
});
