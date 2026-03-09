import { describe, expect, it } from "vitest";

import { getZoneTemplate, ZONE_TEMPLATES } from "./campaign/zones";
import { createInitialState, gameReducer } from "./engine";
import type { Contact, GameState } from "./types";

interface PairStat {
  distance: number;
  left: string;
  right: string;
}

function closestPair(contacts: Contact[]): PairStat {
  let best: PairStat = { distance: Number.POSITIVE_INFINITY, left: "", right: "" };

  for (let i = 0; i < contacts.length; i += 1) {
    for (let j = i + 1; j < contacts.length; j += 1) {
      const left = contacts[i];
      const right = contacts[j];
      const distance = Math.hypot(left.x - right.x, left.y - right.y);
      if (distance < best.distance) {
        best = { distance, left: left.id, right: right.id };
      }
    }
  }

  return best;
}

function nearestToPlayer(state: GameState) {
  let best = Number.POSITIVE_INFINITY;
  let bestId = "";

  for (const contact of state.contacts) {
    const distance = Math.hypot(contact.x - state.player.x, contact.y - state.player.y);
    if (distance < best) {
      best = distance;
      bestId = contact.id;
    }
  }

  return { distance: best, id: bestId };
}

function runAutoplay(seed: number, zoneId = "patrol", steps = 110) {
  const zone = getZoneTemplate(zoneId);
  let state = createInitialState(seed, undefined, zone);
  const trace: string[] = [];

  for (let i = 0; i < steps; i += 1) {
    if (state.phase === "complete" || state.phase === "failed") {
      break;
    }

    if (state.pingCooldown === 0 && i % 7 === 0) {
      state = gameReducer(state, { type: "PING" });
    }

    if (!state.targetId) {
      state = gameReducer(state, { type: "LOCK_TARGET" });
    }

    if (state.targetId && state.lockProgress >= 100 && state.player.torpedoes > 0) {
      state = gameReducer(state, { type: "FIRE" });
    }

    state = gameReducer(state, { type: "TICK" });

    const target = state.targetId
      ? state.contacts.find((contact) => contact.id === state.targetId)
      : undefined;
    trace.push(
      `tick=${state.tick} phase=${state.phase} hull=${state.player.hull.toFixed(1)} ` +
        `battery=${state.player.battery.toFixed(1)} target=${state.targetId ?? "none"} ` +
        `lock=${state.lockProgress.toFixed(1)} torps=${state.player.torpedoes}`,
    );

    if (!Number.isFinite(state.player.x) || !Number.isFinite(state.player.y)) {
      throw new Error(`Non-finite player position at seed ${seed}\n${trace.slice(-18).join("\n")}`);
    }

    if (state.targetId && (!target || !target.alive)) {
      throw new Error(`Dangling target at seed ${seed}\n${trace.slice(-18).join("\n")}`);
    }

    if (state.lockProgress < 0 || state.lockProgress > 100) {
      throw new Error(`Invalid lock progress at seed ${seed}\n${trace.slice(-18).join("\n")}`);
    }
  }

  return { state, trace };
}

describe("simulation sweeps - placement and targeting", () => {
  it("keeps contacts separated from each other and from the player across zones", () => {
    const zoneIds = Object.keys(ZONE_TEMPLATES);

    for (const zoneId of zoneIds) {
      const zone = getZoneTemplate(zoneId);

      for (let seed = 1; seed <= 90; seed += 1) {
        const state = createInitialState(seed, undefined, zone);
        const nearest = nearestToPlayer(state);
        const pair = closestPair(state.contacts);

        expect(
          nearest.distance,
          `spawn too close to player (zone=${zoneId}, seed=${seed}, contact=${nearest.id})`,
        ).toBeGreaterThanOrEqual(11.95);

        expect(
          pair.distance,
          `contacts too close (zone=${zoneId}, seed=${seed}, pair=${pair.left}/${pair.right})`,
        ).toBeGreaterThanOrEqual(7.95);
      }
    }
  });

  it("supports destroyer lock/fire flow after sonar reveal", () => {
    const state = createInitialState(404, undefined, getZoneTemplate("convoy-route"));
    const destroyer = state.contacts.find((contact) => contact.type === "destroyer" || contact.type === "frigate");
    if (!destroyer) throw new Error("expected destroyer/frigate in convoy-route");

    state.player.depth = "surface";
    state.player.x = 0;
    state.player.y = 0;
    state.player.heading = 0;
    state.pingCooldown = 0;

    destroyer.x = 24;
    destroyer.y = 0;
    destroyer.depth = "surface";

    let next = gameReducer(state, { type: "PING" });
    next = gameReducer(next, { type: "LOCK_TARGET" });
    next.targetId = destroyer.id;
    next.lockProgress = 100;

    const fired = gameReducer(next, { type: "FIRE" });
    const after = fired.contacts.find((contact) => contact.id === destroyer.id);

    expect(after?.hp).toBe(destroyer.hp - 1);
  });

  it("does not cycle decoys as target candidates", () => {
    let state = createInitialState(505);
    const sub = state.contacts.find((contact) => contact.type === "submarine");
    if (!sub) throw new Error("expected submarine");

    sub.x = state.player.x + 18;
    sub.y = state.player.y;
    sub.depth = state.player.depth;
    sub.revealedTicks = 10;
    state.decoyCount = 1;

    state = gameReducer(state, { type: "DEPLOY_DECOY" });
    state = gameReducer(state, { type: "LOCK_TARGET" });

    expect(state.targetId).toBe(sub.id);
  });

  it("autoplay simulation keeps lock/target state coherent over many seeds", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const { state } = runAutoplay(seed, "patrol", 120);

      expect(state.player.hull).toBeGreaterThanOrEqual(0);
      expect(state.player.battery).toBeGreaterThanOrEqual(0);
      expect(state.player.torpedoes).toBeGreaterThanOrEqual(0);
    }
  });
});
