/**
 * Scenario beat executor — pure functions that check and apply ScenarioBeat effects.
 * Called from the TICK handler in engine.ts.
 */
import type {
  GameState,
  ScenarioBeat,
  ScenarioEffect,
  ContentConsequences,
  RouteConsequences,
} from "./types";
import { SCENARIO_BEATS } from "./scenarios";

// ─── Helpers injected by engine.ts (avoids circular imports) ────────────────

export interface ScenarioContext {
  pushEntry: (state: GameState, speaker: "terminal" | "system" | "captain", tone: "info" | "warning" | "alert" | "mystery", text: string) => void;
  setCue: (state: GameState, cue: string) => void;
  placeContact: (
    rng: () => number,
    existingContacts: GameState["contacts"],
    id: string,
    type: string,
    label: string,
    depth: string,
    behavior: string,
    speed: number,
    hp: number,
    radiusMin?: number,
    radiusMax?: number,
    anchor?: { x: number; y: number },
  ) => GameState["contacts"][number];
  createRng: (seed: number) => () => number;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function getTutorialSpawnConfig(state: GameState) {
  const skillRating = state.tutorialProgress?.performance.skillRating;
  if (skillRating === undefined) return null;

  const inTutorialZone =
    !!state.sessionFlags["zone:training-ops"] ||
    !!state.sessionFlags["zone:tutorial-guided"] ||
    !!state.sessionFlags["zone:tutorial-supervised"];

  if (!inTutorialZone) return null;

  if (skillRating <= 0.42) {
    return { speedMultiplier: 0.88, hpDelta: -1, distanceDelta: 8, extraSpawns: 0 };
  }

  if (skillRating >= 0.72) {
    return {
      speedMultiplier: state.sessionFlags["zone:tutorial-supervised"] ? 1.14 : 1.08,
      hpDelta: 1,
      distanceDelta: -6,
      extraSpawns: state.sessionFlags["zone:tutorial-supervised"] ? 1 : 0,
    };
  }

  return { speedMultiplier: 1, hpDelta: 0, distanceDelta: 0, extraSpawns: 0 };
}

/**
 * Apply a single scenario effect to game state.
 */
export function applyScenarioEffect(
  state: GameState,
  effect: ScenarioEffect,
  ctx: ScenarioContext,
  rng: () => number,
): void {
  switch (effect.type) {
    case "TRANSCRIPT":
      for (const line of effect.lines) {
        ctx.pushEntry(state, "terminal", line.tone, line.text);
      }
      break;

    case "CUE":
      ctx.setCue(state, effect.cue);
      break;

    case "SPAWN_CONTACT": {
      const spec = effect.spec;
      const tutorialSpawn = getTutorialSpawnConfig(state);
      const anchor = effect.nearPlayer
        ? { x: state.player.x, y: state.player.y }
        : { x: 0, y: 0 };
      const baseMin = effect.distance?.min ?? (effect.nearPlayer ? 30 : spec.spawnMin);
      const baseMax = effect.distance?.max ?? (effect.nearPlayer ? 60 : spec.spawnMax);
      const rMin = Math.max(8, baseMin + (tutorialSpawn?.distanceDelta ?? 0));
      const rMax = Math.max(rMin + 4, baseMax + (tutorialSpawn?.distanceDelta ?? 0));
      const speed = Number((spec.speed * (tutorialSpawn?.speedMultiplier ?? 1)).toFixed(2));
      const hp = Math.max(1, spec.hp + (tutorialSpawn?.hpDelta ?? 0));
      const spawnTotal = 1 + (tutorialSpawn?.extraSpawns ?? 0);

      for (let i = 0; i < spawnTotal; i += 1) {
        const id = `scenario-${state.tick}-${Math.floor(rng() * 1e6)}-${i}`;
        const contact = ctx.placeContact(
          rng,
          state.contacts,
          id,
          spec.type,
          i === 0 ? spec.label : `${spec.label} Wing ${i}`,
          spec.depth,
          spec.behavior,
          i === 0 ? speed : Number((speed * 1.04).toFixed(2)),
          i === 0 ? hp : hp,
          rMin,
          rMax,
          anchor,
        );
        if (effect.aiState) {
          contact.aiState = effect.aiState;
        }
        // Auto-reveal scenario-spawned contacts so they appear on radar immediately
        contact.revealedTicks = 15;
        state.contacts.push(contact);
      }
      break;
    }

    case "MUTATE_CONTACT":
      for (const c of state.contacts) {
        if (effect.filter.type && c.type !== effect.filter.type) continue;
        if (effect.filter.alive !== undefined && c.alive !== effect.filter.alive) continue;
        if (effect.filter.label && !c.label.includes(effect.filter.label)) continue;
        if (effect.filter.monsterStage && c.monsterStage !== effect.filter.monsterStage) continue;
        Object.assign(c, effect.mutations);
      }
      break;

    case "SET_ALERT":
      if (effect.delta !== undefined) {
        state.networkAlertLevel = clamp(state.networkAlertLevel + effect.delta, 0, 100);
      } else if (effect.absolute !== undefined) {
        state.networkAlertLevel = clamp(effect.absolute, 0, 100);
      }
      break;

    case "SET_OBJECTIVE_FLAG": {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (state.objective as any)[effect.key] = effect.value;
      break;
    }

    case "SET_SESSION_FLAG":
      state.sessionFlags[effect.flag] = effect.value ?? true;
      break;

    case "MODIFY_PLAYER":
      if (effect.hull !== undefined) state.player.hull = clamp(state.player.hull + effect.hull, 0, 100);
      if (effect.battery !== undefined) state.player.battery = clamp(state.player.battery + effect.battery, 0, 100);
      if (effect.noise !== undefined) state.player.noise = clamp(state.player.noise + effect.noise, 0, 100);
      if (effect.stress !== undefined) state.player.stress = clamp(state.player.stress + effect.stress, 0, 100);
      break;

    case "MODIFY_CREW":
      for (const m of state.crewRoster.members) {
        if (!m.alive) continue;
        if (effect.filter.alive === false && m.alive) continue;
        if (!effect.filter.all) {
          if (effect.filter.station && m.station !== effect.filter.station) continue;
          if (effect.filter.trait && m.trait !== effect.filter.trait) continue;
        }
        if (effect.morale !== undefined) m.morale = clamp(m.morale + effect.morale, 0, 100);
        if (effect.fatigue !== undefined) m.fatigue = clamp(m.fatigue + effect.fatigue, 0, 100);
        if (effect.corruptionExposure !== undefined) m.corruptionExposure = clamp(m.corruptionExposure + effect.corruptionExposure, 0, 100);
      }
      break;
  }
}

/**
 * Check whether a beat's routeGate matches the current state.
 */
function routeGateMatches(
  gate: Partial<RouteConsequences & ContentConsequences> | undefined,
  state: GameState,
): boolean {
  if (!gate) return true;

  // Route gate fields are checked via session flags bridged from campaign reducer
  for (const [key, value] of Object.entries(gate)) {
    if (typeof value === "boolean" && value) {
      // The campaign reducer bridges these as session flags: `rc:${key}`
      if (!state.sessionFlags[`rc:${key}`]) return false;
    }
    if (typeof value === "number" && value > 0) {
      if (!state.sessionFlags[`rc:${key}`]) return false;
    }
  }
  return true;
}

/**
 * Main entry point — replaces maybeAddSetpiece().
 * Checks every 4 ticks, fires at most one beat per call.
 */
export function checkAndFireScenarioBeats(
  state: GameState,
  ctx: ScenarioContext,
): void {
  if (state.tick % 4 !== 0) return;

  const rng = ctx.createRng(state.seed + state.tick * 73);

  for (const beat of SCENARIO_BEATS) {
    if (state.sessionFlags[beat.flag]) continue;
    if (!state.sessionFlags[`zone:${beat.zoneId}`]) continue;
    if (!routeGateMatches(beat.routeGate, state)) continue;
    if (!beat.condition(state)) continue;

    // Fire this beat
    state.sessionFlags[beat.flag] = true;
    for (const effect of beat.effects) {
      applyScenarioEffect(state, effect, ctx, rng);
    }
    break; // one beat per tick
  }
}
