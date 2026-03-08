import type {
  CrewMember,
  CrewCondition,
  CrewRole,
  CrewRoster,
  CrewTrait,
  DepthBand,
  GameState,
  StationEfficiency,
  StationId,
} from "./types";

// ─── Name pool ──────────────────────────────────────────────────────────────────

const SURNAMES = [
  "Vasquez", "Okafor", "Chen", "Ivankov", "Nygaard", "Kemp", "Moreau",
  "Takeda", "Brandt", "Silva", "Kowalski", "Reyes", "Harmon", "Dubois",
  "Tanaka", "Frost", "Novak", "Okonkwo", "Lindgren", "Park", "Volkov",
  "Mendes", "Fischer", "Ito", "Brennan", "Salazar", "Holst", "Yuen",
  "Petrov", "Anders", "Kato", "Wells", "Ruiz", "Jansen", "Sato",
  "Torres", "Engel", "Cho", "Mallet", "Reznikov",
];

const TRAITS: CrewTrait[] = [
  "steady", "sharp-ears", "cold-blooded", "quiet-hands", "deep-diver",
  "faithful", "haunted", "veteran", "nervous", "loner",
];

const ROLES: CrewRole[] = ["sonar", "weapons", "helm", "engineer", "medic"];

// ─── Trait descriptions (for UI) ─────────────────────────────────────────────

export const TRAIT_DESCRIPTIONS: Record<CrewTrait, string> = {
  "steady": "Slower fatigue gain",
  "sharp-ears": "Sonar efficiency +15%",
  "cold-blooded": "Weapons lock bonus +15%",
  "quiet-hands": "Noise reduction at helm +15%",
  "deep-diver": "Less fatigue at abyss depth",
  "faithful": "Corruption resistance (half rate)",
  "haunted": "Double corruption rate, but high starting skill",
  "veteran": "Small bonus at any station",
  "nervous": "Faster fatigue, spreads morale loss",
  "loner": "Unaffected by others' morale",
};

// ─── Station ↔ Role mapping ──────────────────────────────────────────────────

const STATION_ROLE_MAP: Record<StationId, CrewRole> = {
  sonar: "sonar",
  torpedo: "weapons",
  helm: "helm",
  reactor: "engineer",
  sickbay: "medic",
};

// ─── Condition multipliers ───────────────────────────────────────────────────

const CONDITION_MULT: Record<CrewCondition, number> = {
  healthy: 1.0,
  fatigued: 0.8,
  exhausted: 0.5,
  injured: 0.6,
  critical: 0.2,
  shaken: 0.85,
  corrupted: 0.7,
  dead: 0,
};

// ─── RNG helper (matches engine's createRng signature) ───────────────────────

type Rng = () => number;

// ─── Factory functions ───────────────────────────────────────────────────────

export function createCrewMember(
  rng: Rng,
  overrides?: Partial<CrewMember>,
): CrewMember {
  const nameIndex = Math.floor(rng() * SURNAMES.length);
  const traitIndex = Math.floor(rng() * TRAITS.length);
  const roleIndex = Math.floor(rng() * ROLES.length);
  const trait = overrides?.trait ?? TRAITS[traitIndex];
  const baseSkill = trait === "haunted" ? 70 : 50;
  const skillRange = trait === "haunted" ? 25 : 30;

  return {
    id: overrides?.id ?? `crew-${Math.floor(rng() * 100000)}`,
    name: overrides?.name ?? SURNAMES[nameIndex],
    role: overrides?.role ?? ROLES[roleIndex],
    trait,
    skill: overrides?.skill ?? Math.floor(baseSkill + rng() * skillRange),
    fatigue: overrides?.fatigue ?? 0,
    morale: overrides?.morale ?? 70,
    injury: overrides?.injury ?? 0,
    corruptionExposure: overrides?.corruptionExposure ?? 0,
    corruptionThreshold: overrides?.corruptionThreshold ?? (trait === "faithful" ? 70 : trait === "haunted" ? 30 : 50),
    station: overrides?.station ?? null,
    alive: overrides?.alive ?? true,
    ticksSinceRest: overrides?.ticksSinceRest ?? 0,
    ticksInSickbay: overrides?.ticksInSickbay ?? 0,
  };
}

/** Generate the starting crew for a new campaign run */
export function generateStartingCrew(rng: Rng): CrewMember[] {
  // 5 starting crew with one guaranteed for each key station
  const starters: Partial<CrewMember>[] = [
    { role: "sonar", station: "sonar", skill: 65 + Math.floor(rng() * 15) },
    { role: "weapons", station: "torpedo", skill: 60 + Math.floor(rng() * 15) },
    { role: "helm", station: "helm", skill: 60 + Math.floor(rng() * 15) },
    { role: "engineer", station: "reactor", skill: 55 + Math.floor(rng() * 20) },
    { role: "medic", station: "sickbay", skill: 55 + Math.floor(rng() * 15) },
  ];

  // Ensure unique names
  const usedNames = new Set<string>();
  return starters.map((s) => {
    let member: CrewMember;
    do {
      member = createCrewMember(rng, s);
    } while (usedNames.has(member.name));
    usedNames.add(member.name);
    return member;
  });
}

/** Generate a recruitment pool of candidates */
export function generateRecruitPool(rng: Rng, zoneTier: number, count = 3): CrewMember[] {
  const minSkill = 45 + zoneTier * 5;
  const pool: CrewMember[] = [];
  const usedNames = new Set<string>();

  for (let i = 0; i < count; i++) {
    let member: CrewMember;
    do {
      member = createCrewMember(rng, {
        skill: minSkill + Math.floor(rng() * 20),
        station: null,
      });
    } while (usedNames.has(member.name));
    usedNames.add(member.name);
    pool.push(member);
  }
  return pool;
}

/** Cost to recruit based on skill */
export function recruitCost(member: CrewMember): number {
  return 60 + Math.floor((member.skill - 45) * 2);
}

// ─── Condition derivation ────────────────────────────────────────────────────

export function deriveCondition(member: CrewMember): CrewCondition {
  if (!member.alive) return "dead";
  if (member.injury > 80) return "critical";
  if (member.injury > 0) return "injured";
  if (member.corruptionExposure >= member.corruptionThreshold) return "corrupted";
  if (member.fatigue > 85) return "exhausted";
  if (member.fatigue > 60) return "fatigued";
  if (member.morale < 25) return "shaken";
  return "healthy";
}

// ─── Station efficiency computation ──────────────────────────────────────────

function stationOperatorSkill(members: CrewMember[], station: StationId): number {
  const operator = members.find(
    (m) => m.alive && m.station === station,
  );
  if (!operator) return 0;

  const condition = deriveCondition(operator);
  const condMult = CONDITION_MULT[condition];
  const roleBonus = operator.role === STATION_ROLE_MAP[station] ? 1.15 : 1.0;
  const traitBonus = getTraitBonus(operator.trait, station);

  return (operator.skill * condMult * roleBonus * traitBonus) / 100;
}

function getTraitBonus(trait: CrewTrait, station: StationId): number {
  if (trait === "sharp-ears" && station === "sonar") return 1.15;
  if (trait === "cold-blooded" && station === "torpedo") return 1.15;
  if (trait === "quiet-hands" && station === "helm") return 1.15;
  if (trait === "veteran") return 1.05;
  return 1.0;
}

export function computeStationEfficiency(members: CrewMember[]): StationEfficiency {
  const alive = members.filter((m) => m.alive);

  const compute = (station: StationId, unstaffedBase: number, staffedBase: number): number => {
    const op = stationOperatorSkill(alive, station);
    if (op === 0) return unstaffedBase; // unstaffed penalty
    return clamp(staffedBase + (1.0 - staffedBase) * op, 0.3, 1.3);
  };

  return {
    sonar: compute("sonar", 0.6, 0.6),
    weapons: compute("torpedo", 0.5, 0.5),
    helm: compute("helm", 0.5, 0.5),
    reactor: compute("reactor", 0.6, 0.6),
    sickbay: compute("sickbay", 0.0, 0.0),
  };
}

// ─── Default efficiency (no crew system / standalone mode) ───────────────────

export const DEFAULT_STATION_EFFICIENCY: StationEfficiency = {
  sonar: 1.0,
  weapons: 1.0,
  helm: 1.0,
  reactor: 1.0,
  sickbay: 0.0,
};

export const EMPTY_CREW_ROSTER: CrewRoster = {
  members: [],
  activeDilemma: null,
  lastEventTick: -100,
  commsLog: [],
  activeConvoCrewId: null,
};

// ─── Per-tick crew update ────────────────────────────────────────────────────

export function updateCrewTick(state: GameState): void {
  const roster = state.crewRoster;
  if (roster.members.length === 0) return;

  const depth = state.player.depth;
  const globalCorruption = state.corruption;
  const hullPct = state.player.hull;
  const anyDead = roster.members.some((m) => !m.alive);

  for (const member of roster.members) {
    if (!member.alive) continue;

    // ── Fatigue ──
    let fatigueDelta = 0.08; // base per tick
    if (member.station !== null) {
      fatigueDelta += 0.04; // on station
      member.ticksSinceRest++;
    } else {
      fatigueDelta = -0.25; // resting
      member.ticksSinceRest = 0;
    }
    if (depth === "abyss") fatigueDelta += 0.06;
    if (member.trait === "steady") fatigueDelta -= 0.03;
    if (member.trait === "deep-diver" && depth === "abyss") fatigueDelta -= 0.04;
    if (member.trait === "nervous") fatigueDelta += 0.02;
    member.fatigue = clamp(member.fatigue + fatigueDelta, 0, 100);

    // ── Morale ──
    let moraleDelta = (50 - member.morale) * 0.002; // drift toward 50
    if (anyDead) moraleDelta -= 0.03;
    if (hullPct < 30) moraleDelta -= 0.05;
    if (depth === "abyss") moraleDelta -= 0.02;
    if (state.player.speed === "silent") moraleDelta += 0.01;
    if (member.trait === "loner") moraleDelta *= 0.5; // less affected
    member.morale = clamp(member.morale + moraleDelta, 0, 100);

    // ── Injury healing (sickbay) ──
    if (member.injury > 0 && member.station === "sickbay") {
      const healRate = state.stationEfficiency.sickbay * 0.15;
      member.injury = clamp(member.injury - healRate, 0, 100);
      member.ticksInSickbay++;
    }

    // ── Corruption exposure ──
    let corruptionRate = 0.01 * (globalCorruption / 100);
    if (member.trait === "faithful") corruptionRate *= 0.5;
    if (member.trait === "haunted") corruptionRate *= 2.0;
    member.corruptionExposure = clamp(
      member.corruptionExposure + corruptionRate, 0, 100,
    );
  }

  // Nervous trait spreads morale loss
  for (const member of roster.members) {
    if (!member.alive || member.trait !== "nervous") continue;
    if (member.morale < 35) {
      for (const other of roster.members) {
        if (other === member || !other.alive || other.trait === "loner") continue;
        other.morale = clamp(other.morale - 0.01, 0, 100);
      }
    }
  }

  // Recompute station efficiency
  state.stationEfficiency = computeStationEfficiency(roster.members);
}

// ─── Crew damage from hull hits ──────────────────────────────────────────────

export function applyCrewDamage(
  state: GameState,
  effectiveAmount: number,
  rng: Rng,
): void {
  const roster = state.crewRoster;
  if (roster.members.length === 0) return;

  const injuryChance = effectiveAmount >= 8 ? 0.3 : 0.15;

  for (const member of roster.members) {
    if (!member.alive) continue;
    if (rng() > injuryChance) continue;

    const severity = Math.floor(effectiveAmount * (0.3 + rng() * 0.7));

    // Already critically injured — may die
    if (member.injury > 60 && severity > 20) {
      member.alive = false;
      member.station = null;
      state.crewRoster.lastEventTick = state.tick;
      return; // only one casualty per hit
    }

    member.injury = clamp(member.injury + severity, 0, 100);
    if (member.injury > 80) {
      // Force to sickbay
      member.station = "sickbay";
    }
    return; // only one injury per hit
  }
}

// ─── Derive global stress from crew state ────────────────────────────────────

export function deriveCrewStress(roster: CrewRoster): number {
  const alive = roster.members.filter((m) => m.alive);
  if (alive.length === 0) return 50;

  let total = 0;
  for (const m of alive) {
    total += m.fatigue * 0.3 + (100 - m.morale) * 0.5 + m.injury * 0.2;
  }
  return clamp(total / alive.length, 0, 100);
}

// ─── Crew reassignment ──────────────────────────────────────────────────────

export function reassignCrew(
  roster: CrewRoster,
  crewId: string,
  station: StationId | null,
): CrewRoster {
  const members = roster.members.map((m) => {
    if (m.id === crewId && m.alive) {
      return { ...m, station, ticksSinceRest: station ? 0 : m.ticksSinceRest };
    }
    // If someone else is already at this station, unassign them
    if (station !== null && m.station === station && m.id !== crewId) {
      return { ...m, station: null };
    }
    return m;
  });
  return { ...roster, members };
}

// ─── Crew status summary (for terminal display) ─────────────────────────────

export function crewStatusSummary(roster: CrewRoster): string[] {
  if (roster.members.length === 0) return ["No crew assigned."];

  const lines: string[] = [];
  for (const m of roster.members) {
    if (!m.alive) {
      lines.push(`  ${m.name} — KIA`);
      continue;
    }
    const condition = deriveCondition(m);
    const stationLabel = m.station ? m.station.toUpperCase() : "RESTING";
    const condLabel = condition === "healthy" ? "" : ` [${condition.toUpperCase()}]`;
    lines.push(
      `  ${m.name} (${m.trait}) — ${stationLabel} sk:${m.skill} fat:${Math.round(m.fatigue)} mor:${Math.round(m.morale)}${condLabel}`,
    );
  }
  return lines;
}

export function crewMemberDetail(member: CrewMember): string[] {
  if (!member.alive) return [`${member.name} — KIA. ${TRAIT_DESCRIPTIONS[member.trait]}.`];

  const condition = deriveCondition(member);
  const station = member.station ? member.station.toUpperCase() : "RESTING";
  return [
    `${member.name} — ${member.role.toUpperCase()} (${member.trait})`,
    `  Station: ${station} | Skill: ${member.skill} | Condition: ${condition}`,
    `  Fatigue: ${Math.round(member.fatigue)} | Morale: ${Math.round(member.morale)} | Injury: ${Math.round(member.injury)}`,
    `  Corruption: ${Math.round(member.corruptionExposure)}/${member.corruptionThreshold}`,
  ];
}

// ─── Utility ─────────────────────────────────────────────────────────────────

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
