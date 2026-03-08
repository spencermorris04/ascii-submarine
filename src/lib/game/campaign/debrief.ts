import type { DebriefResult, GameState, ZoneTemplate } from "../types";

export function calculateDebrief(state: GameState, zone: ZoneTemplate): DebriefResult {
  const { objective, player, tick, networkAlertLevel, ending } = state;

  // Base salvage from kills
  const killSalvage = objective.subsDestroyed * 40 + objective.boatsDestroyed * 25;

  // Stealth bonus: low network alert
  const stealthBonus = networkAlertLevel < 30 ? 30 : networkAlertLevel < 50 ? 15 : 0;

  // Speed bonus: fast completion
  const speedBonus = tick < 150 ? 25 : tick < 200 ? 15 : tick < 300 ? 5 : 0;

  // Hull bonus: minimal damage taken
  const hullBonus = player.hull > 80 ? 20 : player.hull > 60 ? 10 : 0;

  const salvageEarned = killSalvage + stealthBonus + speedBonus + hullBonus;

  // Crew casualties
  const crewLost = state.crewRoster.members
    .filter((m) => !m.alive)
    .map((m) => m.name);
  const crewInjured = state.crewRoster.members
    .filter((m) => m.alive && m.injury > 0)
    .map((m) => m.name);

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
  };
}
