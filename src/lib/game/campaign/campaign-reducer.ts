import { gameEngine } from "../engine";
import { defaultUnlockRecord, mergeUnlockRecord } from "../storage";
import type {
  CampaignAction,
  CampaignState,
  GameState,
  RouteConsequences,
  RunState,
  UnlockRecord,
  ZoneTemplate,
} from "../types";
import { calculateDebrief } from "./debrief";
import { buyUpgrade, DEFAULT_LOADOUT } from "./loadout";
import { getAvailableNextZones, getZoneTemplate, ZONE_GRAPH } from "./zones";
import {
  createCrewRoster,
  generateStartingCrew,
  generateRecruitPool,
  recruitCost,
  computeStationEfficiency,
} from "../crew";
import {
  createGuidedProgress,
  createSupervisedProgress,
  createTutorialPerformance,
} from "../tutorial-steps";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createRng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

const DEFAULT_ROUTE_CONSEQUENCES: RouteConsequences = {
  corridorBurned: false,
  artifactRecovered: false,
  ghostRunCount: 0,
  totalKills: 0,
  cleanZoneStreak: 0,
};

function normalizeRunState(run: RunState): RunState {
  return {
    ...run,
    sessionFlags: run.sessionFlags ?? {},
    tutorialPerformance: run.tutorialPerformance ?? null,
  };
}

function getPersistentMissionFlags(flags: Record<string, boolean>) {
  const persistent: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(flags)) {
    if (!value) continue;
    if (
      key === "tutorialGuidedComplete" ||
      key === "tutorialSupervisedComplete" ||
      key === "tutorial:recallEnabled" ||
      key.startsWith("recall:")
    ) {
      persistent[key] = true;
    }
  }
  return persistent;
}

function adaptTutorialZoneForRun(zone: ZoneTemplate, run: RunState): ZoneTemplate {
  if (zone.id !== "tutorial-supervised") {
    return zone;
  }

  const skillRating = run.tutorialPerformance?.skillRating ?? 0.5;
  const baseEnemies = zone.enemies.map((enemy) => ({ ...enemy }));

  if (skillRating <= 0.42) {
    return {
      ...zone,
      enemies: baseEnemies
        .slice(0, Math.max(2, baseEnemies.length - 1))
        .map((enemy) => ({
          ...enemy,
          speed: Number((enemy.speed * 0.85).toFixed(2)),
          hp: Math.max(1, enemy.hp - (enemy.type === "submarine" ? 1 : 0)),
        })),
      briefing: [
        ...zone.briefing,
        "ORPHEUS has slowed the exercise profile and reduced one hostile contact. Focus on clean fundamentals.",
      ],
    };
  }

  if (skillRating >= 0.72) {
    const extraEnemy = {
      ...baseEnemies[baseEnemies.length - 1],
      label: "Fast Patrol Ghost",
      speed: Number((baseEnemies[baseEnemies.length - 1].speed * 1.15).toFixed(2)),
      hp: baseEnemies[baseEnemies.length - 1].hp + 1,
      spawnMin: baseEnemies[baseEnemies.length - 1].spawnMin + 10,
      spawnMax: baseEnemies[baseEnemies.length - 1].spawnMax + 20,
    };
    return {
      ...zone,
      enemies: [
        ...baseEnemies.map((enemy) => ({
          ...enemy,
          speed: Number((enemy.speed * 1.12).toFixed(2)),
          hp: enemy.hp + (enemy.type === "submarine" ? 1 : 0),
        })),
        extraEnemy,
      ],
      briefing: [
        ...zone.briefing,
        "ORPHEUS has tightened the exercise profile. Expect a faster, denser contact pattern.",
      ],
    };
  }

  return zone;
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
    routeConsequences: { ...DEFAULT_ROUTE_CONSEQUENCES },
    contentConsequences: { enemyAdapted: false, crewMemorialized: false, decodedArtifact: false, eliteRecruitUnlocked: false },
    deadCrewNames: [],
    sessionFlags: {},
    tutorialPerformance: null,
  };
}

function createMissionFromZone(
  zoneId: string,
  run: RunState,
  unlocks: UnlockRecord,
): GameState {
  const zone = adaptTutorialZoneForRun(getZoneTemplate(zoneId), run);
  const missionSeed = run.seed + run.zoneDepth * 7919;
  return gameEngine.createState({
    seed: missionSeed,
    unlocks,
    zone,
    loadout: run.loadout,
  });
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
      const run = normalizeRunState(createRun(seed));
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
      mission.crewRoster = createCrewRoster(state.run.crew.map((c) => ({ ...c })));
      mission.stationEfficiency = computeStationEfficiency(mission.crewRoster);
      mission.sessionFlags = {
        ...mission.sessionFlags,
        ...state.run.sessionFlags,
      };

      if (state.run.currentZoneId === "training-ops") {
        mission.sessionFlags.tutorialMode = true;
        mission.tutorialProgress = createGuidedProgress();
      } else if (state.run.currentZoneId === "tutorial-supervised") {
        mission.sessionFlags.tutorialMode = true;
        mission.tutorialProgress = createSupervisedProgress(
          state.run.tutorialPerformance ?? createTutorialPerformance(),
        );
      } else if (
        state.run.currentZoneId === "patrol" &&
        state.run.sessionFlags["tutorialGuidedComplete"] &&
        state.run.sessionFlags["tutorialSupervisedComplete"]
      ) {
        mission.sessionFlags["tutorial:recallEnabled"] = true;
        mission.tutorialProgress = createSupervisedProgress(
          state.run.tutorialPerformance ?? createTutorialPerformance(),
        );
      }

      // ─── Apply route consequences ───
      const rc = state.run.routeConsequences;

      // Corridor burned: silent-transit missions start with +15 alert
      if (rc.corridorBurned && mission.objective.family === "silent-transit") {
        mission.networkAlertLevel = Math.min(100, mission.networkAlertLevel + 15);
      }

      // Ghost run streak: crew morale boost (+8 per ghost run)
      if (rc.ghostRunCount > 0) {
        for (const m of mission.crewRoster.members) {
          if (m.alive) {
            m.morale = Math.min(100, m.morale + rc.ghostRunCount * 8);
          }
        }
      }

      // High total kills: enemies start more alert
      if (rc.totalKills >= 8) {
        mission.networkAlertLevel = Math.min(100, mission.networkAlertLevel + 10);
      }

      // Artifact recovered: corruption resistance in final zone (reduce corruption gain rate)
      if (rc.artifactRecovered && state.run.currentZoneId === state.run.zoneGraph.finalZone) {
        // Signal ORPHEUS intel advantage via session flag
        mission.sessionFlags.artifactIntel = true;
      }

      // Clean zone streak: better recruit quality (handled in recruit pool generation)

      // ─── Bridge route + content consequences as session flags for scenario beat routeGate ───
      if (rc.corridorBurned) mission.sessionFlags["rc:corridorBurned"] = true;
      if (rc.artifactRecovered) mission.sessionFlags["rc:artifactRecovered"] = true;
      if (rc.ghostRunCount > 0) mission.sessionFlags["rc:ghostRunCount"] = true;
      if (rc.totalKills > 0) mission.sessionFlags["rc:totalKills"] = true;
      const cc = state.run.contentConsequences;
      if (cc.enemyAdapted) mission.sessionFlags["rc:enemyAdapted"] = true;
      if (cc.crewMemorialized) mission.sessionFlags["rc:crewMemorialized"] = true;
      if (cc.decodedArtifact) mission.sessionFlags["rc:decodedArtifact"] = true;
      if (cc.eliteRecruitUnlocked) mission.sessionFlags["rc:eliteRecruitUnlocked"] = true;

      // ─── Inject route consequence briefing lines into transcript ───
      const consequenceLines: { text: string; tone: "info" | "warning" | "mystery" }[] = [];

      if (rc.corridorBurned && mission.objective.family === "silent-transit") {
        consequenceLines.push({ text: "ORPHEUS: The corridor is burned from your last transit. Enemy patrols have tightened — starting alert elevated.", tone: "warning" });
      }
      if (rc.corridorBurned && mission.objective.family !== "silent-transit") {
        consequenceLines.push({ text: "ORPHEUS: Your earlier transit was detected. Enemy patrol patterns have adapted across all sectors.", tone: "info" });
      }
      if (rc.ghostRunCount >= 2) {
        consequenceLines.push({ text: `ORPHEUS: ${rc.ghostRunCount} ghost transits on record. The crew's confidence is high — morale boosted.`, tone: "info" });
      }
      if (rc.totalKills >= 8) {
        consequenceLines.push({ text: `ORPHEUS: High kill count across prior zones (${rc.totalKills}). The enemy is prepared — network starts alert.`, tone: "warning" });
      }
      if (rc.artifactRecovered && state.run.currentZoneId !== state.run.zoneGraph.finalZone) {
        consequenceLines.push({ text: "ORPHEUS: NOVEMBER-7 data is aboard. The recording is still being decoded — fragments suggest the Lattice is older than human navigation.", tone: "mystery" });
      }
      if (rc.cleanZoneStreak >= 3) {
        consequenceLines.push({ text: `ORPHEUS: ${rc.cleanZoneStreak} zones without crew loss. Word is spreading — better recruits are volunteering.`, tone: "info" });
      }
      if (state.run.crewLostTotal >= 3) {
        consequenceLines.push({ text: `ORPHEUS: ${state.run.crewLostTotal} crew lost this campaign. The boat remembers every name.`, tone: "mystery" });
      }

      for (const line of consequenceLines) {
        mission.transcript.push({
          id: `consequence-${mission.transcript.length}`,
          speaker: "terminal",
          text: line.text,
          tone: line.tone,
          tick: 0,
        });
      }

      return {
        ...state,
        screen: "mission",
        mission,
      };
    }

    case "MISSION_ACTION": {
      if (!state.mission || !state.run) return state;

      const nextMission = gameEngine.dispatch(state.mission, action.action);
      const missionFlags = getPersistentMissionFlags(nextMission.sessionFlags);
      const activeRun = {
        ...state.run,
        sessionFlags: {
          ...state.run.sessionFlags,
          ...missionFlags,
        },
        tutorialPerformance: nextMission.tutorialProgress?.performance ?? state.run.tutorialPerformance,
      };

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
            run: activeRun,
            // Preserve any new unlock record changes from the mission
            unlockRecord: nextMission.unlockRecord,
          };
        }

        // Zone completed successfully — persist crew state back
        const postMissionCrew = nextMission.crewRoster.members.map((m) => ({ ...m }));
        const newDeaths = postMissionCrew.filter((m) => !m.alive).length -
          state.run.crew.filter((m) => !m.alive).length;
        const rng = createRng(state.run.seed + (state.run.zoneDepth + 1) * 4271);

        // ─── Update route consequences ───
        const prevRC = state.run.routeConsequences;
        const missionKills = debrief.killsSubs + debrief.killsBoats;
        const hadCrewLoss = debrief.crewLost.length > 0;
        const updatedRC: RouteConsequences = {
          ...prevRC,
          totalKills: prevRC.totalKills + missionKills,
          cleanZoneStreak: hadCrewLoss ? 0 : prevRC.cleanZoneStreak + 1,
          // Silent corridor detected = corridor burned for future transit missions
          corridorBurned: prevRC.corridorBurned || debrief.ending === "detected-extraction",
          // November-7 data recovered
          artifactRecovered: prevRC.artifactRecovered || debrief.ending === "artifact-secured",
          // Ghost runs
          ghostRunCount: prevRC.ghostRunCount + (debrief.ending === "ghost-extraction" ? 1 : 0),
        };

        // ─── Update content consequences ───
        const prevCC = state.run.contentConsequences;
        const updatedCC = {
          enemyAdapted: prevCC.enemyAdapted || updatedRC.totalKills > 10,
          crewMemorialized: prevCC.crewMemorialized || hadCrewLoss,
          decodedArtifact: prevCC.decodedArtifact || (updatedRC.artifactRecovered && state.run.completedZones.length >= 3),
          eliteRecruitUnlocked: prevCC.eliteRecruitUnlocked || updatedRC.cleanZoneStreak >= 3,
        };

        // Track dead crew names for memorial references
        const newDeadNames = postMissionCrew
          .filter((m) => !m.alive)
          .filter((m) => !state.run!.deadCrewNames.includes(m.name))
          .map((m) => m.name);
        const updatedDeadCrewNames = [...state.run.deadCrewNames, ...newDeadNames];

        // Update crew history: increment zonesServed, record dead comrades
        for (const m of postMissionCrew) {
          if (m.alive) {
            m.history.zonesServed++;
            for (const deadName of newDeadNames) {
              if (!m.history.deadComrades.includes(deadName)) {
                m.history.deadComrades.push(deadName);
              }
            }
          }
        }

        // Better recruits for clean zone streaks
        const recruitBonus = updatedRC.cleanZoneStreak >= 3 ? 3 : updatedRC.cleanZoneStreak >= 2 ? 2 : 1;

        const updatedRun: RunState = {
          ...activeRun,
          completedZones: [...state.run.completedZones, state.run.currentZoneId!],
          zoneDepth: state.run.zoneDepth + 1,
          salvage: state.run.salvage + debrief.salvageEarned,
          corruption: Math.min(100, state.run.corruption + debrief.corruptionGained),
          crew: postMissionCrew,
          crewLostTotal: state.run.crewLostTotal + Math.max(0, newDeaths),
          recruitPool: generateRecruitPool(rng, zone.tier, recruitBonus),
          routeConsequences: updatedRC,
          contentConsequences: updatedCC,
          deadCrewNames: updatedDeadCrewNames,
          sessionFlags: {
            ...activeRun.sessionFlags,
            ...(state.run.currentZoneId === "training-ops" ? { tutorialGuidedComplete: true } : {}),
            ...(state.run.currentZoneId === "tutorial-supervised" ? { tutorialSupervisedComplete: true } : {}),
          },
          tutorialPerformance: nextMission.tutorialProgress?.performance ?? activeRun.tutorialPerformance,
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

      return {
        ...state,
        mission: nextMission,
        run: activeRun,
      };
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
      const resumedRun = normalizeRunState(action.run);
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
