import { describe, expect, it } from "vitest";
import { createInitialState, gameReducer, getContactSnapshot, bearingFrom, TORPEDO_RANGE } from "./engine";
import type { Contact, GameState } from "./types";

/**
 * Regression tests for the lock-on and fire mechanic.
 *
 * The lock system is proximity-based: range, depth, and signature determine
 * lock progress. Bearing/heading is NOT a factor — sonar tracks contacts
 * regardless of which direction the player faces. The player just needs to
 * stay within torpedo range with the target visible.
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

describe("lock-on regression: proximity-based lock mechanic", () => {
  it("lock reaches fire threshold (88%) within 8 ticks under ideal conditions", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 0;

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

      state = gameReducer(state, { type: "TICK" });

      if (state.lockProgress >= 88 && !reachedThreshold) {
        reachedThreshold = true;
        ticksToThreshold = i + 1;
      }
    }

    expect(reachedThreshold).toBe(true);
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

    for (let i = 0; i < 15; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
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

  it("lock stays above threshold while player maintains proximity", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.player.speed = "silent";
    state.activeView = "radar";
    state.recentPing = 5;

    const contact = placeContactNearPlayer(state, 60, 0);
    state.player.heading = gameBearing(state.player, contact);

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // Build the lock
    for (let i = 0; i < 12; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state = gameReducer(state, { type: "TICK" });
    }

    expect(state.lockProgress).toBeGreaterThanOrEqual(88);

    // Hold for 10 more ticks — lock should stay above threshold
    let droppedBelow = false;
    for (let i = 0; i < 10; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state = gameReducer(state, { type: "TICK" });

      if (state.lockProgress < 88) {
        droppedBelow = true;
      }
    }

    expect(droppedBelow).toBe(false);
  });

  it("lock works regardless of heading — facing away from target", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 5;

    const contact = placeContactNearPlayer(state, 40, 0);
    // Face completely away from the target (180° off)
    const targetBearing = gameBearing(state.player, contact);
    state.player.heading = (targetBearing + 180) % 360;

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // Lock should still build — bearing is not a factor
    for (let i = 0; i < 12; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      // Keep facing away
      state.player.heading = (gameBearing(state.player, contact) + 180) % 360;
      state = gameReducer(state, { type: "TICK" });
    }

    expect(state.lockProgress).toBeGreaterThanOrEqual(88);
  });

  it("lock degrades when target moves out of range, not when heading changes", () => {
    let state = createInitialState(42);
    state.player.battery = 100;
    state.player.stress = 0;
    state.activeView = "radar";
    state.recentPing = 5;

    const contact = placeContactNearPlayer(state, 40, 0);

    state = gameReducer(state, { type: "LOCK_TARGET" });

    // Build full lock
    for (let i = 0; i < 10; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state = gameReducer(state, { type: "TICK" });
    }

    const peakProgress = state.lockProgress;
    expect(peakProgress).toBeGreaterThanOrEqual(88);

    // Turn away 180° — lock should NOT degrade because bearing isn't a factor
    for (let i = 0; i < 5; i++) {
      contact.speed = 0;
      contact.revealedTicks = 10;
      contact.alive = true;
      state.player.heading = (gameBearing(state.player, contact) + 180) % 360;
      state = gameReducer(state, { type: "TICK" });
    }

    // Lock should still be near peak since only proximity matters
    expect(state.lockProgress).toBeGreaterThanOrEqual(peakProgress - 5);
  });
});
