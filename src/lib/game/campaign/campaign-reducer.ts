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
import {
  generateStartingCrew,
  generateRecruitPool,
  recruitCost,
  computeStationEfficiency,
} from "../crew";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createRng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function createRun(seed: number): RunState {
  const rng = createRng(seed + 9973);
  return {
    seed,
    zoneGraph: ZONE_GRAPH,
    currentZoneId: null,
    completedZones: [],
    zoneDepth: 0,
    loadout: { ...DEFAULT_LOADOUT },
    salvage: 0,
    corruption: 0,
    crew: generateStartingCrew(rng),
    recruitPool: generateRecruitPool(rng, 1),
    crewLostTotal: 0,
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
      // Bridge crew roster into mission
      mission.crewRoster = {
        members: state.run.crew.map((c) => ({ ...c })), // deep copy
        activeDilemma: null,
        lastEventTick: -100,
        commsLog: [],
        activeConvoCrewId: null,
      };
      mission.stationEfficiency = computeStationEfficiency(mission.crewRoster.members);

      // Tutorial mode flags and progress initialization
      const zoneId = state.run.currentZoneId;
      const tutorialMode =
        zoneId === "tutorial-guided" || zoneId === "training-ops"
          ? "guided" as const
          : zoneId === "tutorial-supervised"
            ? "supervised" as const
            : null;

      if (tutorialMode) {
        mission.sessionFlags.tutorialMode = true;
        mission.sessionFlags.noMonsterSpawns = true;
        mission.tutorialProgress = {
          mode: tutorialMode,
          currentStepIndex: 0,
          stepCompletedTick: null,
          nudgeTick: 0,
          completedStepIds: [],
          stuckTicks: 0,
          lastActionTick: 0,
        };
        if (tutorialMode === "guided") {
          mission.sessionFlags.tutorialGuidedMode = true;
        } else {
          mission.sessionFlags.tutorialSupervisedMode = true;
        }
      }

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

        // Zone completed successfully — persist crew state back
        const postMissionCrew = nextMission.crewRoster.members.map((m) => ({ ...m }));
        const newDeaths = postMissionCrew.filter((m) => !m.alive).length -
          state.run.crew.filter((m) => !m.alive).length;
        const rng = createRng(state.run.seed + (state.run.zoneDepth + 1) * 4271);
        const updatedRun: RunState = {
          ...state.run,
          completedZones: [...state.run.completedZones, state.run.currentZoneId!],
          zoneDepth: state.run.zoneDepth + 1,
          salvage: state.run.salvage + debrief.salvageEarned,
          corruption: Math.min(100, state.run.corruption + debrief.corruptionGained),
          crew: postMissionCrew,
          crewLostTotal: state.run.crewLostTotal + Math.max(0, newDeaths),
          recruitPool: generateRecruitPool(rng, zone.tier, 2),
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

    case "ASSIGN_CREW": {
      if (!state.run) return state;
      const crew = state.run.crew.map((m) => {
        if (m.id === action.crewId && m.alive) {
          return { ...m, station: action.station, ticksSinceRest: action.station ? 0 : m.ticksSinceRest };
        }
        // Unassign anyone else at this station
        if (action.station !== null && m.station === action.station && m.id !== action.crewId) {
          return { ...m, station: null };
        }
        return m;
      });
      return { ...state, run: { ...state.run, crew } };
    }

    case "RECRUIT_CREW": {
      if (!state.run) return state;
      const recruit = state.run.recruitPool.find((m) => m.id === action.crewId);
      if (!recruit) return state;
      const cost = recruitCost(recruit);
      if (state.run.salvage < cost) return state;
      if (state.run.crew.filter((m) => m.alive).length >= 8) return state;
      return {
        ...state,
        run: {
          ...state.run,
          crew: [...state.run.crew, { ...recruit }],
          recruitPool: state.run.recruitPool.filter((m) => m.id !== action.crewId),
          salvage: state.run.salvage - cost,
        },
      };
    }

    case "DISMISS_CREW": {
      if (!state.run) return state;
      return {
        ...state,
        run: {
          ...state.run,
          crew: state.run.crew.filter((m) => m.id !== action.crewId),
        },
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
