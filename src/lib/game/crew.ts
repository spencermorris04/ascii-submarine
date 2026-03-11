import type {
  CrewCondition,
  CrewMember,
  CrewRole,
  CrewRoster,
  CrewStationStatus,
  CrewTrait,
  GameState,
  StationEfficiency,
  StationId,
} from "./types";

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

export const STATIONS: StationId[] = ["sonar", "torpedo", "helm", "reactor", "sickbay"];

export const STATION_LABELS: Record<StationId, string> = {
  sonar: "SONAR",
  torpedo: "TORPEDO",
  helm: "HELM",
  reactor: "REACTOR",
  sickbay: "SUPPORT",
};

export const TRAIT_DESCRIPTIONS: Record<CrewTrait, string> = {
  steady: "Slower fatigue gain",
  "sharp-ears": "Sonar watch recovers faster",
  "cold-blooded": "Weapons pressure climbs slower",
  "quiet-hands": "Helm orders run cleaner",
  "deep-diver": "Less fatigue in the abyss",
  faithful: "Corruption builds slower",
  haunted: "High skill, but pressure breaks them faster",
  veteran: "Small bonus at any station",
  nervous: "Faster fatigue, spreads morale loss",
  loner: "Less morale sway from the crew",
};

const STATION_ROLE_MAP: Record<StationId, CrewRole> = {
  sonar: "sonar",
  torpedo: "weapons",
  helm: "helm",
  reactor: "engineer",
  sickbay: "medic",
};

const CONDITION_MULT: Record<CrewCondition, number> = {
  healthy: 1.0,
  fatigued: 0.82,
  exhausted: 0.55,
  injured: 0.68,
  critical: 0.3,
  shaken: 0.8,
  corrupted: 0.62,
  dead: 0,
};

const STATION_UNSTAFFED_READINESS: Record<StationId, number> = {
  sonar: 18,
  torpedo: 14,
  helm: 16,
  reactor: 20,
  sickbay: 0,
};

type Rng = () => number;

export interface StationCommandResult {
  staffed: boolean;
  operator: CrewMember | null;
  readiness: number;
  quality: number;
}

interface StationOrderOptions {
  pressure: number;
  fatigue: number;
  commandHeat?: number;
  morale?: number;
}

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
    corruptionThreshold:
      overrides?.corruptionThreshold ??
      (trait === "faithful" ? 70 : trait === "haunted" ? 30 : 50),
    station: overrides?.station ?? null,
    alive: overrides?.alive ?? true,
    ticksSinceRest: overrides?.ticksSinceRest ?? 0,
    ticksInSickbay: overrides?.ticksInSickbay ?? 0,
    history: overrides?.history ?? { scars: [], commendations: [], deadComrades: [], zonesServed: 0 },
  };
}

export function createStationStatus(
  overrides?: Partial<CrewStationStatus>,
): CrewStationStatus {
  return {
    pressure: overrides?.pressure ?? 0,
    readiness: overrides?.readiness ?? 100,
    operatorId: overrides?.operatorId ?? null,
    lastOrderTick: overrides?.lastOrderTick ?? -100,
  };
}

export function createStationStatusRecord(): Record<StationId, CrewStationStatus> {
  return {
    sonar: createStationStatus({ readiness: STATION_UNSTAFFED_READINESS.sonar }),
    torpedo: createStationStatus({ readiness: STATION_UNSTAFFED_READINESS.torpedo }),
    helm: createStationStatus({ readiness: STATION_UNSTAFFED_READINESS.helm }),
    reactor: createStationStatus({ readiness: STATION_UNSTAFFED_READINESS.reactor }),
    sickbay: createStationStatus({ readiness: STATION_UNSTAFFED_READINESS.sickbay }),
  };
}

export function createCrewRoster(members: CrewMember[]): CrewRoster {
  const roster: CrewRoster = {
    members,
    activeDilemma: null,
    lastEventTick: -100,
    commsLog: [],
    activeConvoCrewId: null,
    stationStatus: createStationStatusRecord(),
    damageControl: 0,
    commandHeat: 0,
  };

  refreshCrewRoster(roster);
  return roster;
}

export function generateStartingCrew(rng: Rng): CrewMember[] {
  const starters: Partial<CrewMember>[] = [
    { role: "sonar", station: "sonar", skill: 65 + Math.floor(rng() * 15) },
    { role: "weapons", station: "torpedo", skill: 60 + Math.floor(rng() * 15) },
    { role: "helm", station: "helm", skill: 60 + Math.floor(rng() * 15) },
    { role: "engineer", station: "reactor", skill: 55 + Math.floor(rng() * 20) },
    { role: "medic", station: null, skill: 55 + Math.floor(rng() * 15), morale: 76 },
  ];

  const usedNames = new Set<string>();
  return starters.map((starter) => {
    let member: CrewMember;
    do {
      member = createCrewMember(rng, starter);
    } while (usedNames.has(member.name));
    usedNames.add(member.name);
    return member;
  });
}

export function generateRecruitPool(
  rng: Rng,
  zoneTier: number,
  count = 3,
): CrewMember[] {
  const minSkill = 45 + zoneTier * 5;
  const pool: CrewMember[] = [];
  const usedNames = new Set<string>();

  for (let i = 0; i < count; i += 1) {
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

export function recruitCost(member: CrewMember): number {
  return 60 + Math.floor((member.skill - 45) * 2);
}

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

function getTraitBonus(trait: CrewTrait, station: StationId): number {
  if (trait === "sharp-ears" && station === "sonar") return 1.15;
  if (trait === "cold-blooded" && station === "torpedo") return 1.15;
  if (trait === "quiet-hands" && station === "helm") return 1.15;
  if (trait === "veteran") return 1.05;
  return 1.0;
}

function stationOperator(roster: CrewRoster | CrewMember[], station: StationId): CrewMember | null {
  const members = Array.isArray(roster) ? roster : roster.members;
  return (
    members.find((member) => member.alive && member.station === station) ?? null
  );
}

function stationPressure(roster: CrewRoster | CrewMember[], station: StationId): number {
  if (Array.isArray(roster)) return 0;
  return roster.stationStatus[station]?.pressure ?? 0;
}

function stationReadinessValue(
  roster: CrewRoster | CrewMember[],
  station: StationId,
): number {
  const operator = stationOperator(roster, station);
  if (!operator) return STATION_UNSTAFFED_READINESS[station];

  const condition = deriveCondition(operator);
  const condMult = CONDITION_MULT[condition];
  const roleBonus = operator.role === STATION_ROLE_MAP[station] ? 1.18 : 0.92;
  const traitBonus = getTraitBonus(operator.trait, station);
  const moraleFactor = 0.72 + operator.morale / 360;
  const fatigueFactor = 1 - operator.fatigue / 175;
  const injuryFactor = 1 - operator.injury / 220;
  const pressureFactor = 1 - stationPressure(roster, station) / 130;

  return clamp(
    operator.skill *
      condMult *
      roleBonus *
      traitBonus *
      moraleFactor *
      fatigueFactor *
      injuryFactor *
      pressureFactor,
    STATION_UNSTAFFED_READINESS[station],
    100,
  );
}

export function refreshCrewRoster(roster: CrewRoster): CrewRoster {
  if (!roster.stationStatus) {
    roster.stationStatus = createStationStatusRecord();
  }
  if (roster.damageControl === undefined) {
    roster.damageControl = 0;
  }
  if (roster.commandHeat === undefined) {
    roster.commandHeat = 0;
  }

  for (const station of STATIONS) {
    const status = roster.stationStatus[station] ?? createStationStatus();
    const operator = stationOperator(roster, station);
    status.operatorId = operator?.id ?? null;
    status.pressure = clamp(status.pressure, 0, 100);
    status.readiness = stationReadinessValue(roster, station);
    roster.stationStatus[station] = status;
  }

  roster.damageControl = clamp(roster.damageControl, 0, 100);
  roster.commandHeat = clamp(roster.commandHeat, 0, 100);

  return roster;
}

export function computeStationEfficiency(
  rosterOrMembers: CrewRoster | CrewMember[],
): StationEfficiency {
  const compute = (
    station: StationId,
    unstaffedBase: number,
    staffedBase: number,
  ): number => {
    const readiness = stationReadinessValue(rosterOrMembers, station) / 100;
    const operator = stationOperator(rosterOrMembers, station);
    if (!operator) return unstaffedBase;
    return clamp(staffedBase + readiness * (1.2 - staffedBase), 0.25, 1.25);
  };

  return {
    sonar: compute("sonar", 0.45, 0.48),
    weapons: compute("torpedo", 0.35, 0.42),
    helm: compute("helm", 0.38, 0.45),
    reactor: compute("reactor", 0.45, 0.52),
    sickbay: clamp(stationReadinessValue(rosterOrMembers, "sickbay") / 100, 0, 1),
  };
}

export const DEFAULT_STATION_EFFICIENCY: StationEfficiency = {
  sonar: 1.0,
  weapons: 1.0,
  helm: 1.0,
  reactor: 1.0,
  sickbay: 0,
};

export const EMPTY_CREW_ROSTER: CrewRoster = createCrewRoster([]);

export function issueStationOrder(
  state: GameState,
  station: StationId,
  options: StationOrderOptions,
): StationCommandResult {
  const roster = refreshCrewRoster(state.crewRoster);
  const status = roster.stationStatus[station];
  const operator = stationOperator(roster, station);
  const readiness = status.readiness;
  const staffed = !!operator;
  const quality = staffed
    ? clamp(0.3 + readiness / 100, 0.35, 1.18)
    : clamp(0.15 + readiness / 160, 0.15, 0.35);

  status.pressure = clamp(status.pressure + options.pressure + (staffed ? 0 : 5), 0, 100);
  status.lastOrderTick = state.tick;
  roster.commandHeat = clamp(
    roster.commandHeat + (options.commandHeat ?? options.pressure * 0.45) + (staffed ? 0 : 4),
    0,
    100,
  );

  if (operator) {
    operator.fatigue = clamp(
      operator.fatigue + options.fatigue + status.pressure * 0.035,
      0,
      100,
    );
    if (options.morale) {
      operator.morale = clamp(operator.morale + options.morale, 0, 100);
    }
  }

  refreshCrewRoster(roster);
  state.stationEfficiency = computeStationEfficiency(roster);

  return {
    staffed,
    operator,
    readiness,
    quality,
  };
}

export function getStationReadiness(
  roster: CrewRoster,
  station: StationId,
): number {
  refreshCrewRoster(roster);
  return roster.stationStatus[station].readiness;
}

function stationAmbientDemand(state: GameState, station: StationId): number {
  let demand = 0;

  if (station === "sonar") {
    const hostileContacts = state.contacts.filter((contact) => contact.alive).length;
    demand += hostileContacts > 6 ? 0.45 : hostileContacts > 3 ? 0.2 : 0.05;
    if (state.player.passiveSonar) demand += 0.25;
    if (state.recentPing > 0) demand += 0.3;
  }

  if (station === "torpedo") {
    if (state.targetId) demand += 0.4;
    if (state.lockProgress > 0) demand += 0.35;
  }

  if (station === "helm") {
    demand += state.player.speed === "flank" ? 0.6 : state.player.speed === "standard" ? 0.2 : 0.05;
    if (state.depthTransitionTicks < 5) demand += 0.4;
  }

  if (station === "reactor") {
    demand += state.player.speed === "flank" ? 0.65 : state.player.depth === "abyss" ? 0.4 : 0.1;
    if (state.player.emergencyBlowTicks > 0) demand += 0.8;
  }

  if (station === "sickbay") {
    demand += state.crewRoster.damageControl * 0.025;
    if (state.crewRoster.members.some((member) => member.alive && member.injury > 0)) demand += 0.3;
  }

  return demand;
}

export function updateCrewTick(state: GameState): void {
  const roster = refreshCrewRoster(state.crewRoster);
  if (roster.members.length === 0) return;

  const anyDead = roster.members.some((member) => !member.alive);
  const combatHot = state.incomingTorpedoes.length > 0 || state.depthCharges.length > 0;

  roster.commandHeat = clamp(
    roster.commandHeat - 1.2 + (combatHot ? 0.8 : 0) + (state.player.speed === "flank" ? 0.6 : 0),
    0,
    100,
  );

  if (roster.damageControl > 0) {
    const supportReady = roster.stationStatus.sickbay.readiness / 100;
    const repairRate = supportReady > 0 ? 1.4 + supportReady * 2.4 : 0.25;
    roster.damageControl = clamp(roster.damageControl - repairRate, 0, 100);
    state.player.hull = clamp(state.player.hull - roster.damageControl * 0.01, 0, 100);
    state.player.noise = clamp(state.player.noise + roster.damageControl * 0.015, 0, 100);
    state.player.stress = clamp(
      state.player.stress + roster.damageControl * 0.01,
      0,
      100,
    );
  }

  for (const station of STATIONS) {
    const status = roster.stationStatus[station];
    const operator = stationOperator(roster, station);
    const ambient = stationAmbientDemand(state, station);
    const recovery = operator
      ? 1.5 + operator.skill / 70 + (operator.role === STATION_ROLE_MAP[station] ? 0.6 : 0)
      : 0.55;
    status.pressure = clamp(status.pressure + ambient - recovery, 0, 100);
  }

  for (const member of roster.members) {
    if (!member.alive) continue;

    const stationPressure = member.station ? roster.stationStatus[member.station].pressure : 0;

    let fatigueDelta = member.station ? 0.18 + stationPressure * 0.018 : -0.6;
    if (state.player.depth === "abyss") fatigueDelta += 0.08;
    if (combatHot) fatigueDelta += 0.06;
    if (member.trait === "steady") fatigueDelta -= 0.05;
    if (member.trait === "deep-diver" && state.player.depth === "abyss") fatigueDelta -= 0.06;
    if (member.trait === "nervous") fatigueDelta += 0.05;
    if (member.trait === "haunted" && roster.commandHeat > 55) fatigueDelta += 0.04;
    member.fatigue = clamp(member.fatigue + fatigueDelta, 0, 100);

    if (member.station) {
      member.ticksSinceRest += 1;
    } else {
      member.ticksSinceRest = 0;
    }

    let moraleDelta = (56 - member.morale) * 0.003;
    if (member.station === null) moraleDelta += 0.08;
    if (anyDead) moraleDelta -= 0.04;
    if (state.player.hull < 35) moraleDelta -= 0.05;
    if (state.player.depth === "abyss") moraleDelta -= 0.03;
    moraleDelta -= roster.commandHeat * 0.004;
    moraleDelta -= roster.damageControl * 0.003;
    if (member.trait === "loner") moraleDelta *= 0.55;
    member.morale = clamp(member.morale + moraleDelta, 0, 100);

    if (member.injury > 0 && member.station === "sickbay") {
      const healRate = 0.18 + state.stationEfficiency.sickbay * 0.32;
      member.injury = clamp(member.injury - healRate, 0, 100);
      member.ticksInSickbay += 1;
    }

    let corruptionRate = 0.012 * (state.corruption / 100);
    if (member.trait === "faithful") corruptionRate *= 0.5;
    if (member.trait === "haunted") corruptionRate *= 2.1;
    if (state.player.depth === "abyss") corruptionRate += 0.01;
    member.corruptionExposure = clamp(
      member.corruptionExposure + corruptionRate,
      0,
      100,
    );
  }

  for (const member of roster.members) {
    if (!member.alive || member.trait !== "nervous" || member.morale >= 35) continue;
    for (const other of roster.members) {
      if (!other.alive || other.id === member.id || other.trait === "loner") continue;
      other.morale = clamp(other.morale - 0.04, 0, 100);
    }
  }

  refreshCrewRoster(roster);
  state.stationEfficiency = computeStationEfficiency(roster);
}

export function applyCrewDamage(
  state: GameState,
  effectiveAmount: number,
  rng: Rng,
): void {
  const roster = refreshCrewRoster(state.crewRoster);
  if (roster.members.length === 0) return;

  roster.damageControl = clamp(roster.damageControl + effectiveAmount * 4, 0, 100);
  roster.commandHeat = clamp(roster.commandHeat + effectiveAmount * 1.5, 0, 100);

  for (const station of STATIONS) {
    const shock = station === "reactor" || station === "helm" ? 0.75 : 0.45;
    roster.stationStatus[station].pressure = clamp(
      roster.stationStatus[station].pressure + effectiveAmount * shock,
      0,
      100,
    );
  }

  const injuryChance = effectiveAmount >= 8 ? 0.35 : 0.18;

  for (const member of roster.members) {
    if (!member.alive || rng() > injuryChance) continue;

    const severity = Math.floor(effectiveAmount * (0.35 + rng() * 0.85));
    if (member.injury > 60 && severity > 20) {
      member.alive = false;
      member.station = null;
      roster.lastEventTick = state.tick;
      refreshCrewRoster(roster);
      state.stationEfficiency = computeStationEfficiency(roster);
      return;
    }

    const prevInjury = member.injury;
    member.injury = clamp(member.injury + severity, 0, 100);
    member.morale = clamp(member.morale - Math.max(6, severity * 0.4), 0, 100);
    // Record scar for newly-injured crew
    if (prevInjury === 0 && member.injury > 0) {
      const zoneId = Object.keys(state.sessionFlags).find((k) => k.startsWith("zone:"))?.slice(5) ?? "unknown";
      member.history.scars.push({ zoneId, description: "Injured during hull damage" });
    }
    if (member.injury > 55 && member.station !== "sickbay") {
      member.station = null;
    }
    refreshCrewRoster(roster);
    state.stationEfficiency = computeStationEfficiency(roster);
    return;
  }

  refreshCrewRoster(roster);
  state.stationEfficiency = computeStationEfficiency(roster);
}

export function deriveCrewStress(roster: CrewRoster): number {
  const alive = roster.members.filter((member) => member.alive);
  if (alive.length === 0) return 55;

  let total = 0;
  for (const member of alive) {
    total +=
      member.fatigue * 0.34 +
      (100 - member.morale) * 0.44 +
      member.injury * 0.2;
  }

  total += roster.commandHeat * 0.3 + roster.damageControl * 0.35;

  return clamp(total / alive.length, 0, 100);
}

export function reassignCrew(
  roster: CrewRoster,
  crewId: string,
  station: StationId | null,
): CrewRoster {
  const nextMembers = roster.members.map((member) => {
    if (member.id === crewId && member.alive) {
      return {
        ...member,
        station,
        ticksSinceRest: station ? 0 : member.ticksSinceRest,
      };
    }

    if (station !== null && member.station === station && member.id !== crewId) {
      return { ...member, station: null };
    }

    return member;
  });

  const nextRoster: CrewRoster = {
    ...roster,
    members: nextMembers,
    stationStatus: {
      sonar: { ...roster.stationStatus.sonar },
      torpedo: { ...roster.stationStatus.torpedo },
      helm: { ...roster.stationStatus.helm },
      reactor: { ...roster.stationStatus.reactor },
      sickbay: { ...roster.stationStatus.sickbay },
    },
  };

  return refreshCrewRoster(nextRoster);
}

export function crewStatusSummary(roster: CrewRoster): string[] {
  refreshCrewRoster(roster);
  if (roster.members.length === 0) return ["No crew assigned."];

  const lines: string[] = [];
  for (const member of roster.members) {
    if (!member.alive) {
      lines.push(`  ${member.name} - KIA`);
      continue;
    }

    const condition = deriveCondition(member);
    const stationLabel = member.station ? STATION_LABELS[member.station] : "REST";
    const readiness = member.station
      ? Math.round(roster.stationStatus[member.station].readiness)
      : Math.max(0, 100 - Math.round(member.fatigue));
    const conditionLabel = condition === "healthy" ? "" : ` [${condition.toUpperCase()}]`;
    lines.push(
      `  ${member.name} (${member.trait}) - ${stationLabel} rd:${readiness} fat:${Math.round(member.fatigue)} mor:${Math.round(member.morale)}${conditionLabel}`,
    );
  }

  return lines;
}

export function crewMemberDetail(member: CrewMember, roster?: CrewRoster): string[] {
  if (!member.alive) return [`${member.name} - KIA. ${TRAIT_DESCRIPTIONS[member.trait]}.`];

  const condition = deriveCondition(member);
  const station = member.station ? STATION_LABELS[member.station] : "REST";
  const readiness = roster && member.station
    ? Math.round(getStationReadiness(roster, member.station))
    : Math.max(0, 100 - Math.round(member.fatigue));

  return [
    `${member.name} - ${member.role.toUpperCase()} (${member.trait})`,
    `  Station: ${station} | Skill: ${member.skill} | Readiness: ${readiness}`,
    `  Condition: ${condition} | Fatigue: ${Math.round(member.fatigue)} | Morale: ${Math.round(member.morale)}`,
    `  Injury: ${Math.round(member.injury)} | Corruption: ${Math.round(member.corruptionExposure)}/${member.corruptionThreshold}`,
  ];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
