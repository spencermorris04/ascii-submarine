import type { DebriefResult, GameState, MissionFamily, ZoneTemplate } from "../types";
import { buildSkillsChecklist } from "../tutorial-steps";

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

// ─── Corruption calculation ───────────────────────────────────────────────────

function computeCorruptionGained(
  state: GameState,
  zone: ZoneTemplate,
  family: MissionFamily,
): number {
  if (family === "recovery") {
    // Recovery missions accumulate corruption during hold. Include both the
    // zone's base corruption and the per-tick recovery corruption actually spent.
    const recoveryCorruption = state.objective.recoveryProgress *
      (state.objective.recoveryCorruptionPerTick);
    return Math.round(zone.corruptionGain + recoveryCorruption);
  }
  return zone.corruptionGain;
}

// ─── Cause-of-failure coaching ────────────────────────────────────────────────

function generateCoaching(state: GameState, zone: ZoneTemplate, family: MissionFamily): string[] {
  const { player, behaviorProfile, ending, tick, networkAlertLevel } = state;
  const lines: string[] = [];

  // Only provide coaching on failure or compromised outcomes
  const isFailed = ending === "destroyed" || ending === "consumed" || ending === "depleted";
  const isCompromised = ending === "compromised-extraction" || ending === "detected-extraction";

  if (!isFailed && !isCompromised) return lines;

  // ── Specific failure analysis ──────────────────────────────────────────
  if (ending === "depleted") {
    lines.push("Battery management was the issue this run.");
    if (behaviorProfile.ticksAtFlank > tick * 0.4) {
      lines.push("You spent a lot of time at flank speed — it drains battery 4× faster than silent. Use flank only for emergencies.");
    } else {
      lines.push("Try switching to silent speed (1) when you don't need to close distance. It extends your battery life dramatically.");
    }
  }

  if (ending === "destroyed") {
    if (player.hull <= 0) {
      lines.push("Hull failure. Here's what might have helped:");
    }
    if (behaviorProfile.pingsIssued > tick / 8) {
      lines.push("You pinged very frequently — each ping spikes your noise and helps enemies find you. Ping sparingly.");
    }
    if (behaviorProfile.quietCommands === 0) {
      lines.push("You never used quiet running (Q). It sharply cuts noise for a few seconds — use it when enemies are close.");
    }
    if (behaviorProfile.warningsIgnored > 2) {
      lines.push("Several ORPHEUS warnings went unheeded. When the terminal warns about incoming threats, change depth or go quiet.");
    }
  }

  if (ending === "consumed") {
    lines.push("You were consumed by a hostile organism. Eldritch contacts require distance, not firepower.");
    lines.push("When you hear unusual acoustic signatures, move away. Speed and depth changes are your best defence.");
  }

  // ── General tactical tips based on behavior ────────────────────────────
  if (behaviorProfile.torpedoesFired === 0 && state.objective.requiredSubs > 0) {
    lines.push("You never fired a torpedo. Press L to lock a target, then F to fire once the solution is complete.");
  }

  if (behaviorProfile.torpedoesFired > 0 && behaviorProfile.killCount === 0) {
    lines.push("Torpedoes fired but no kills. Get closer before firing — torpedo range is limited. A full lock solution improves accuracy.");
  }

  if (isCompromised && networkAlertLevel > 50) {
    lines.push("High network alert made extraction dangerous. Reduce noise: use quiet running, avoid flank speed near contacts, ping less.");
  }

  if (family === "silent-transit" && ending === "detected-extraction") {
    lines.push("In transit missions, every noise spike feeds the alert network. Silent speed + quiet running are your primary tools.");
    if (behaviorProfile.killCount > 0) {
      lines.push("Kills in transit missions add significant alert. Sometimes the best weapon is the one you don't fire.");
    }
  }

  if (family === "recovery" && !state.objective.recoveryComplete) {
    lines.push("Recovery missions require holding position at the target site. Reach it quickly, hold steady, and manage threats while ORPHEUS works.");
  }

  // Cap coaching at 4 lines
  return lines.slice(0, 4);
}

// ─── Success analysis ────────────────────────────────────────────────────────

function generateSuccessNotes(state: GameState, zone: ZoneTemplate, family: MissionFamily): string[] {
  const { player, behaviorProfile, ending, tick, networkAlertLevel } = state;
  const lines: string[] = [];

  // Only on successful outcomes
  const isSuccess = ending === "clean-extraction" || ending === "ghost-extraction"
    || ending === "artifact-secured" || ending === "compromised-extraction"
    || ending === "detected-extraction" || ending === "artifact-lost";
  if (!isSuccess) return lines;

  // Ghost run
  if (ending === "ghost-extraction") {
    lines.push("Zero network footprint — perfect stealth discipline.");
  }

  // No crew casualties
  const crewLost = state.crewRoster.members.filter((m) => !m.alive).length;
  if (crewLost === 0 && state.crewRoster.members.length > 0) {
    lines.push("Full crew survived — strong damage control.");
  }

  // High hull
  if (player.hull > 70) {
    lines.push("Minimal hull damage — excellent evasion and threat management.");
  }

  // Low alert on patrol missions
  if (family === "patrol-hunt" && networkAlertLevel < 30) {
    lines.push("Clean prosecution — kept the network quiet while completing objectives.");
  }

  // Recovery completed
  if (family === "recovery" && state.objective.recoveryComplete) {
    lines.push("Full data recovery under fire — the crew held position under pressure.");
  }

  // Efficient torpedoes
  if (behaviorProfile.torpedoesFired > 0) {
    const efficiency = behaviorProfile.killCount / behaviorProfile.torpedoesFired;
    if (efficiency > 0.7) {
      lines.push("Clean targeting — minimal ammunition waste.");
    }
  }

  // Fast completion
  if (tick < 120) {
    lines.push("Efficient mission execution — completed ahead of schedule.");
  }

  // Good quiet discipline
  if (behaviorProfile.quietCommands >= 3 && family !== "patrol-hunt") {
    lines.push("Disciplined use of quiet running — kept noise exposure minimal.");
  }

  return lines.slice(0, 4);
}

// ─── Incident summary aggregation ────────────────────────────────────────────

function computeIncidentSummary(state: GameState): { category: string; count: number }[] {
  const counts: Record<string, number> = {};
  for (const incident of state.incidents ?? []) {
    counts[incident.category] = (counts[incident.category] ?? 0) + 1;
  }
  return Object.entries(counts).map(([category, count]) => ({ category, count }));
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
    corruptionGained: computeCorruptionGained(state, zone, family),
    crewLost,
    crewInjured,
    family,
    narrativeLines,
    familyBonusLabel: bonusLabel,
    familyBonusSalvage: bonusSalvage,
    coachingLines: generateCoaching(state, zone, family),
    successNotes: generateSuccessNotes(state, zone, family),
    incidentSummary: computeIncidentSummary(state),
    skillsChecklist: state.sessionFlags.tutorialMode && state.tutorialProgress
      ? buildSkillsChecklist(state)
      : undefined,
  };
}
