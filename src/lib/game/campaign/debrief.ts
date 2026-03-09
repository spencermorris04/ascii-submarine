import type { DebriefResult, GameState, MissionFamily, ZoneTemplate } from "../types";

// ─── Default narrative for endings without zone-specific text ────────────────

const DEFAULT_NARRATIVE: Record<string, string[]> = {
  "clean-extraction": [
    "Extraction confirmed. All objectives met.",
    "The ocean gave us nothing we did not take.",
  ],
  "compromised-extraction": [
    "Extraction under duress. The network tracked our exit.",
    "We survived, but the enemy learned.",
  ],
  "ghost-extraction": [
    "Transit complete. Zero network footprint.",
    "The corridor never knew we were there.",
  ],
  "detected-extraction": [
    "Transit complete, but the network registered our passage.",
    "Future transits through this sector will be harder.",
  ],
  "artifact-secured": [
    "Recovery complete. Data extracted and sealed.",
    "ORPHEUS has the archive. What it contains is above our clearance.",
  ],
  "artifact-lost": [
    "Extraction confirmed. Recovery incomplete.",
    "We left data on the ocean floor. Someone else will have to go back for it.",
  ],
  "destroyed": [
    "Hull breach. No recovery signal.",
    "The ocean does not return what it takes.",
  ],
  "consumed": [
    "Contact lost. Final telemetry shows biological contact at zero range.",
  ],
  "depleted": [
    "Battery failure. Drift trajectory into hostile waters.",
    "The boat went quiet the way it was designed to. Just too early.",
  ],
};

// ─── Family-specific salvage calculation ──────────────────────────────────────

function calculateFamilySalvage(
  state: GameState,
  zone: ZoneTemplate,
  family: MissionFamily,
): { base: number; bonusLabel: string; bonusSalvage: number } {
  const { objective, player, tick, networkAlertLevel } = state;

  if (family === "silent-transit") {
    // Transit missions: base salvage from zone, big bonus for ghost runs,
    // optional kill bounty (each kill earned salvage but cost alert)
    const killBounty = objective.subsDestroyed * 35 + objective.boatsDestroyed * 20;
    const ghostBonus = networkAlertLevel < 15 ? 60 : networkAlertLevel < 30 ? 30 : 0;
    const speedBonus = tick < 120 ? 20 : tick < 200 ? 10 : 0;

    return {
      base: zone.baseSalvage + killBounty + speedBonus,
      bonusLabel: ghostBonus > 0
        ? (networkAlertLevel < 15 ? "Ghost Run" : "Low Profile")
        : "Corridor Burned",
      bonusSalvage: ghostBonus,
    };
  }

  if (family === "recovery") {
    // Recovery missions: big bonus for completing recovery, penalty for leaving without it
    const recoveryBonus = objective.recoveryComplete ? 80 : -30;
    const hullBonus = player.hull > 60 ? 15 : 0;
    const killBounty = objective.subsDestroyed * 30 + objective.boatsDestroyed * 20;

    return {
      base: zone.baseSalvage + killBounty + hullBonus,
      bonusLabel: objective.recoveryComplete ? "Data Secured" : "Recovery Incomplete",
      bonusSalvage: recoveryBonus,
    };
  }

  // patrol-hunt: original calculation
  const killSalvage = objective.subsDestroyed * 40 + objective.boatsDestroyed * 25;
  const stealthBonus = networkAlertLevel < 30 ? 30 : networkAlertLevel < 50 ? 15 : 0;
  const speedBonus = tick < 150 ? 25 : tick < 200 ? 15 : tick < 300 ? 5 : 0;
  const hullBonus = player.hull > 80 ? 20 : player.hull > 60 ? 10 : 0;

  const totalBonus = stealthBonus + speedBonus + hullBonus;
  const bonusLabel = stealthBonus >= 30 ? "Clean Prosecution"
    : speedBonus >= 25 ? "Fast Kill"
    : hullBonus >= 20 ? "Hull Integrity"
    : "Standard";

  return {
    base: killSalvage,
    bonusLabel,
    bonusSalvage: totalBonus,
  };
}

// ─── Main debrief calculation ─────────────────────────────────────────────────

export function calculateDebrief(state: GameState, zone: ZoneTemplate): DebriefResult {
  const { objective, player, tick, networkAlertLevel, ending } = state;
  const family = zone.familyConfig?.family ?? "patrol-hunt";

  const { base, bonusLabel, bonusSalvage } = calculateFamilySalvage(state, zone, family);
  const salvageEarned = Math.max(0, base + bonusSalvage);

  // Crew casualties
  const crewLost = state.crewRoster.members
    .filter((m) => !m.alive)
    .map((m) => m.name);
  const crewInjured = state.crewRoster.members
    .filter((m) => m.alive && m.injury > 0)
    .map((m) => m.name);

  // Narrative lines: zone-specific first, then defaults
  const endingKey = ending ?? "destroyed";
  const narrativeLines = zone.debriefNarrative?.[endingKey]
    ?? DEFAULT_NARRATIVE[endingKey]
    ?? ["Mission complete."];

  return {
    zoneName: zone.name,
    ending,
    killsSubs: objective.subsDestroyed,
    killsBoats: objective.boatsDestroyed,
    hullRemaining: Math.round(player.hull),
    networkAlert: Math.round(networkAlertLevel),
    ticksElapsed: tick,
    salvageEarned,
    corruptionGained: zone.corruptionGain,
    crewLost,
    crewInjured,
    family,
    narrativeLines,
    familyBonusLabel: bonusLabel,
    familyBonusSalvage: bonusSalvage,
  };
}
