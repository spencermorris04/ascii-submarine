import { createInitialState, gameReducer } from "../engine";
import { defaultUnlockRecord, mergeUnlockRecord } from "../storage";
import type {
  CampaignAction,
  CampaignState,
  GameState,
  RunState,
  UnlockRecord,
} from "../types";
import { calculateDebrief } from "./debrief";
import { buyUpgrade, DEFAULT_LOADOUT } from "./loadout";
import { getAvailableNextZones, getZoneTemplate, ZONE_GRAPH } from "./zones";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createRun(seed: number): RunState {
  return {
    seed,
    zoneGraph: ZONE_GRAPH,
    currentZoneId: null,
    completedZones: [],
    zoneDepth: 0,
    loadout: { ...DEFAULT_LOADOUT },
    salvage: 0,
    corruption: 0,
  };
}

function createMissionFromZone(
  zoneId: string,
  run: RunState,
  unlocks: UnlockRecord,
): GameState {
  const zone = getZoneTemplate(zoneId);
  const missionSeed = run.seed + run.zoneDepth * 7919;
  return createInitialState(missionSeed, unlocks, zone, run.loadout);
}

export function createInitialCampaignState(): CampaignState {
  return {
    screen: "title",
    run: null,
    mission: null,
    unlockRecord: defaultUnlockRecord,
    lastDebrief: null,
  };
}

// ─── Reducer ──────────────────────────────────────────────────────────────────

export function campaignReducer(
  state: CampaignState,
  action: CampaignAction,
): CampaignState {
  switch (action.type) {
    case "LOAD_CAMPAIGN_UNLOCKS": {
      return { ...state, unlockRecord: mergeUnlockRecord(action.unlocks) };
    }

    case "START_RUN": {
      const seed = action.seed ?? Date.now();
      const run = createRun(seed);
      // Auto-select first zone (tier 1 is linear)
      run.currentZoneId = run.zoneGraph.start;
      return {
        ...state,
        screen: "campaign-map",
        run,
        mission: null,
        lastDebrief: null,
      };
    }

    case "CHOOSE_ZONE": {
      if (!state.run) return state;
      return {
        ...state,
        run: { ...state.run, currentZoneId: action.zoneId },
      };
    }

    case "START_ZONE": {
      if (!state.run || !state.run.currentZoneId) return state;
      const mission = createMissionFromZone(
        state.run.currentZoneId,
        state.run,
        state.unlockRecord,
      );
      // Bridge corruption from campaign run into game state for narrative systems
      mission.corruption = state.run.corruption;
      return {
        ...state,
        screen: "mission",
        mission,
      };
    }

    case "MISSION_ACTION": {
      if (!state.mission || !state.run) return state;

      const nextMission = gameReducer(state.mission, action.action);

      // Check if mission just ended
      const justEnded =
        (state.mission.phase !== "complete" && state.mission.phase !== "failed") &&
        (nextMission.phase === "complete" || nextMission.phase === "failed");

      if (justEnded) {
        const zone = getZoneTemplate(state.run.currentZoneId!);
        const debrief = calculateDebrief(nextMission, zone);

        if (nextMission.phase === "failed") {
          // Roguelike permadeath — run ends
          return {
            ...state,
            screen: "game-over",
            mission: nextMission,
            lastDebrief: debrief,
            // Preserve any new unlock record changes from the mission
            unlockRecord: nextMission.unlockRecord,
          };
        }

        // Zone completed successfully
        const updatedRun: RunState = {
          ...state.run,
          completedZones: [...state.run.completedZones, state.run.currentZoneId!],
          zoneDepth: state.run.zoneDepth + 1,
          salvage: state.run.salvage + debrief.salvageEarned,
          corruption: Math.min(100, state.run.corruption + debrief.corruptionGained),
        };

        // Check if this was the final zone
        const isFinalZone = state.run.currentZoneId === state.run.zoneGraph.finalZone;

        // Record ending in unlock record on victory
        const updatedUnlocks = { ...nextMission.unlockRecord };
        if (isFinalZone && nextMission.ending) {
          const endingStr = nextMission.ending;
          if (!updatedUnlocks.endings.includes(endingStr)) {
            updatedUnlocks.endings = [...updatedUnlocks.endings, endingStr];
          }
        }

        return {
          ...state,
          screen: isFinalZone ? "victory" : "debrief",
          mission: nextMission,
          run: updatedRun,
          lastDebrief: debrief,
          unlockRecord: updatedUnlocks,
        };
      }

      return { ...state, mission: nextMission };
    }

    case "BUY_UPGRADE": {
      if (!state.run) return state;
      const result = buyUpgrade(state.run.loadout, state.run.salvage, action.upgrade);
      if (!result) return state;
      return {
        ...state,
        run: {
          ...state.run,
          loadout: result.loadout,
          salvage: result.salvage,
        },
      };
    }

    case "CONTINUE_TO_NEXT_ZONE": {
      if (!state.run || !state.run.currentZoneId) return state;

      const nextZones = getAvailableNextZones(state.run.zoneGraph, state.run.currentZoneId);

      if (nextZones.length === 0) {
        // No more zones — shouldn't happen (victory handled above), but guard
        return { ...state, screen: "victory" };
      }

      // If only one option, auto-select it
      const updatedRun: RunState = {
        ...state.run,
        currentZoneId: nextZones.length === 1 ? nextZones[0] : null,
      };

      return {
        ...state,
        screen: nextZones.length === 1 ? "loadout" : "campaign-map",
        run: updatedRun,
        mission: null,
      };
    }

    case "RESTART_RUN": {
      return {
        ...state,
        screen: "title",
        run: null,
        mission: null,
        lastDebrief: null,
      };
    }

    case "RETURN_TO_TITLE": {
      return {
        ...state,
        screen: "title",
        run: null,
        mission: null,
        lastDebrief: null,
      };
    }

    case "RESUME_RUN": {
      // Determine which screen to show based on run state
      const resumedRun = action.run;
      const nextZones = resumedRun.currentZoneId
        ? [] // already has a zone selected
        : getAvailableNextZones(
            resumedRun.zoneGraph,
            resumedRun.completedZones[resumedRun.completedZones.length - 1] ?? resumedRun.zoneGraph.start,
          );

      const screen = resumedRun.currentZoneId
        ? "loadout" as const
        : nextZones.length === 1
          ? "loadout" as const
          : "campaign-map" as const;

      return {
        ...state,
        screen,
        run: resumedRun.currentZoneId
          ? resumedRun
          : { ...resumedRun, currentZoneId: nextZones.length === 1 ? nextZones[0] : null },
        mission: null,
        lastDebrief: null,
      };
    }

    default:
      return state;
  }
}
