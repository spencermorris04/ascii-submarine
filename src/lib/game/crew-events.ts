import type {
  CrewCommsOption,
  CrewDilemma,
  CrewDilemmaEffect,
  CrewMember,
  GameState,
} from "./types";
import {
  computeStationEfficiency,
  deriveCondition,
  getStationReadiness,
  refreshCrewRoster,
  STATIONS,
  STATION_LABELS,
} from "./crew";

const EVENT_COOLDOWN = 32;

type Rng = () => number;

interface EventTemplate {
  id: string;
  check: (state: GameState, rng: Rng) => CrewDilemma | null;
}

const EVENTS: EventTemplate[] = [
  {
    id: "station-overload",
    check: (state, rng) => {
      void rng;
      const roster = refreshCrewRoster(state.crewRoster);
      const overloaded = STATIONS
        .map((station) => ({
          station,
          pressure: roster.stationStatus[station].pressure,
          operator: roster.members.find((member) => member.alive && member.station === station) ?? null,
        }))
        .filter((entry) => entry.operator && entry.pressure > 76)
        .sort((left, right) => right.pressure - left.pressure)[0];

      if (!overloaded || !overloaded.operator) return null;

      return {
        id: "station-overload",
        crewId: overloaded.operator.id,
        text: `${overloaded.operator.name} reports ${STATION_LABELS[overloaded.station]} is redlining. Orders are piling up faster than the watch can clear them.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Pull them off and cool the station",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: overloaded.operator.id, station: null },
                { type: "MODIFY_STATION", station: overloaded.station, pressure: -28, readiness: 10 },
                { type: "MODIFY_GLOBAL", commandHeat: -10 },
              ],
            },
          },
          {
            label: "Keep the watch hot",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: overloaded.operator.id, fatigue: 12, morale: -8 },
                { type: "MODIFY_STATION", station: overloaded.station, pressure: 10, readiness: -10 },
                { type: "MODIFY_GLOBAL", commandHeat: 8 },
              ],
            },
          },
        ],
      };
    },
  },
  {
    id: "damage-control-backlog",
    check: (state, rng) => {
      void rng;
      const roster = refreshCrewRoster(state.crewRoster);
      if (roster.damageControl < 30) return null;

      const support = roster.members.find((member) => member.alive && member.station === "sickbay");
      const fallback = roster.members.find((member) => member.alive) ?? null;
      const crew = support ?? fallback;
      if (!crew) return null;

      return {
        id: "damage-control-backlog",
        crewId: crew.id,
        text: `Support reports unresolved flooding and cable fires. Damage control backlog is slowing the boat.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Man support and stabilize",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: crew.id, station: "sickbay" },
                { type: "MODIFY_GLOBAL", damageControl: -18, commandHeat: -6 },
                { type: "MODIFY_STATION", station: "sickbay", pressure: -12, readiness: 12 },
              ],
            },
          },
          {
            label: "Ignore it and stay on mission",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_GLOBAL", damageControl: 12, stress: 5, commandHeat: 8 },
                { type: "MODIFY_STATION", station: "reactor", pressure: 10, readiness: -6 },
              ],
            },
          },
        ],
      };
    },
  },
  {
    id: "watch-collapse",
    check: (state, rng) => {
      void rng;
      const roster = refreshCrewRoster(state.crewRoster);
      const exhausted = roster.members.find(
        (member) => member.alive && member.station !== null && member.fatigue > 78,
      );
      if (!exhausted) return null;

      return {
        id: "watch-collapse",
        crewId: exhausted.id,
        text: `${exhausted.name} admits they are losing the plot on ${STATION_LABELS[exhausted.station!]}. Another hard order may break them.`,
        tick: state.tick,
        urgent: false,
        options: [
          {
            label: "Relieve them now",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: exhausted.id, station: null },
                { type: "MODIFY_CREW", crewId: exhausted.id, morale: 6, fatigue: -12 },
                { type: "MODIFY_GLOBAL", commandHeat: -5 },
              ],
            },
          },
          {
            label: "They hold the watch",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: exhausted.id, fatigue: 10, morale: -10 },
                { type: "MODIFY_STATION", station: exhausted.station!, pressure: 12, readiness: -8 },
              ],
            },
          },
        ],
      };
    },
  },
  {
    id: "corruption-whispers",
    check: (state, rng) => {
      void rng;
      const target = state.crewRoster.members.find(
        (member) =>
          member.alive &&
          member.corruptionExposure > member.corruptionThreshold * 0.72 &&
          deriveCondition(member) !== "corrupted",
      );
      if (!target || state.corruption < 20) return null;

      return {
        id: "corruption-whispers",
        crewId: target.id,
        text: `${target.name} says the hull is answering back. The watch can hear them whispering to the dark between pings.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Pull them from the watch",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: target.id, station: null },
                { type: "MODIFY_CREW", crewId: target.id, fatigue: 14, corruptionExposure: -4 },
                { type: "MODIFY_GLOBAL", commandHeat: -4 },
              ],
            },
          },
          {
            label: "Make them keep talking",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: target.id, corruptionExposure: 8, morale: -6 },
                { type: "MODIFY_GLOBAL", stress: 4, commandHeat: 5 },
              ],
            },
          },
        ],
      };
    },
  },
  // ─── Step 4: Tactical crew consequences ──────────────────────────────────

  {
    id: "panic-at-depth",
    check: (state, rng) => {
      void rng;
      if (state.player.depth !== "abyss") return null;
      const panicked = state.crewRoster.members.find(
        (m) => m.alive && m.station !== null && m.morale < 30 && !m.trait.includes("deep-diver"),
      );
      if (!panicked) return null;

      return {
        id: "panic-at-depth",
        crewId: panicked.id,
        text: `${panicked.name} is losing it. The pressure at this depth is more than they can take. They're begging to surface.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Surface one band — save their nerve",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: panicked.id, morale: 15, fatigue: -5 },
                { type: "MODIFY_GLOBAL", noise: 12, stress: -5 },
              ],
            },
          },
          {
            label: "Order them to hold",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: panicked.id, morale: -15, fatigue: 10, injury: 5 },
                { type: "MODIFY_GLOBAL", stress: 8 },
              ],
            },
          },
        ],
      };
    },
  },
  {
    id: "heroic-sacrifice",
    check: (state, rng) => {
      void rng;
      if (state.player.hull > 25) return null;
      const hero = state.crewRoster.members.find(
        (m) => m.alive && m.morale > 70 && m.skill > 60 && (m.trait === "veteran" || m.trait === "steady"),
      );
      if (!hero) return null;

      return {
        id: "heroic-sacrifice",
        crewId: hero.id,
        text: `${hero.name} volunteers to seal the forward compartment manually. It will save the boat — but they won't make it back.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Let them go",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "KILL_CREW", crewId: hero.id },
                { type: "MODIFY_GLOBAL", hull: 20, stress: -10, damageControl: -25 },
              ],
            },
          },
          {
            label: "No one dies today",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: hero.id, morale: 10 },
                { type: "MODIFY_GLOBAL", stress: 5 },
              ],
            },
          },
        ],
      };
    },
  },
  {
    id: "crew-mutiny-threat",
    check: (state, rng) => {
      void rng;
      const angry = state.crewRoster.members.filter(
        (m) => m.alive && m.morale < 20,
      );
      if (angry.length < 2) return null;
      const leader = angry.sort((a, b) => a.morale - b.morale)[0];

      return {
        id: "crew-mutiny-threat",
        crewId: leader.id,
        text: `${leader.name} and ${angry.length - 1} other${angry.length > 2 ? "s" : ""} are refusing orders. They want to surface. Now.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Hear them out — reduce aggression",
            effect: {
              type: "COMPOSITE",
              effects: angry.map((m) => ({
                type: "MODIFY_CREW" as const,
                crewId: m.id,
                morale: 12,
                fatigue: -5,
              })),
            },
          },
          {
            label: "This boat has one captain",
            effect: {
              type: "COMPOSITE",
              effects: [
                ...angry.map((m) => ({
                  type: "MODIFY_CREW" as const,
                  crewId: m.id,
                  morale: -8,
                })),
                { type: "MODIFY_GLOBAL", commandHeat: 15, stress: 6 },
              ],
            },
          },
        ],
      };
    },
  },
  {
    id: "torpedo-room-fire",
    check: (state, rng) => {
      void rng;
      if (state.player.hull > 50) return null;
      if (state.player.torpedoes <= 0) return null;
      const weapons = state.crewRoster.members.find(
        (m) => m.alive && m.station === "torpedo",
      );
      const fallback = state.crewRoster.members.find((m) => m.alive) ?? null;
      const crew = weapons ?? fallback;
      if (!crew) return null;

      return {
        id: "torpedo-room-fire",
        crewId: crew.id,
        text: `Fire in the torpedo room. One warhead is cooking off. ${crew.name} can flood the compartment or try to save the ordnance.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Flood it — lose the torpedoes",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: crew.id, fatigue: 8, morale: 5 },
                { type: "MODIFY_GLOBAL", hull: 5, stress: -5, damageControl: -10 },
              ],
            },
          },
          {
            label: "Fight the fire — risk the hull",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: crew.id, injury: 20, fatigue: 15 },
                { type: "MODIFY_GLOBAL", hull: -10, stress: 12, noise: 8 },
              ],
            },
          },
        ],
      };
    },
  },
  // ─── History-aware events ─────────────────────────────────────────────
  {
    id: "survivor-guilt",
    check: (state, _rng) => {
      const crew = state.crewRoster.members.find(
        (m) => m.alive && m.history.deadComrades.length >= 2 && m.morale < 40,
      );
      if (!crew) return null;
      const names = crew.history.deadComrades.slice(-2).join(" and ");
      return {
        id: "survivor-guilt",
        crewId: crew.id,
        text: `${crew.name} hasn't spoken since the last watch change. Keeps muttering about ${names}. The weight is showing.`,
        options: [
          {
            label: "Talk to them. Remind them why we're still here.",
            effect: { type: "MODIFY_CREW", crewId: crew.id, morale: 15, fatigue: 5 },
          },
          {
            label: "Give them space. Grief has its own schedule.",
            effect: { type: "MODIFY_CREW", crewId: crew.id, fatigue: -10 },
          },
        ],
        tick: state.tick,
        urgent: false,
      };
    },
  },
  {
    id: "veteran-recognition",
    check: (state, _rng) => {
      const veteran = state.crewRoster.members.find(
        (m) => m.alive && m.history.zonesServed >= 3 && m.station !== null,
      );
      if (!veteran) return null;
      return {
        id: "veteran-recognition",
        crewId: veteran.id,
        text: `${veteran.name} has served ${veteran.history.zonesServed} zones without relief. The rest of the crew watches how they carry themselves. There's talk of making it official.`,
        options: [
          {
            label: "Commend them publicly. The boat needs heroes.",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: veteran.id, morale: 20 },
                { type: "MODIFY_GLOBAL", stress: -5 },
              ],
            },
          },
          {
            label: "Acknowledge quietly. Heroism shouldn't need an audience.",
            effect: { type: "MODIFY_CREW", crewId: veteran.id, morale: 10, fatigue: -5 },
          },
        ],
        tick: state.tick,
        urgent: false,
      };
    },
  },
  {
    id: "old-wound",
    check: (state, _rng) => {
      const scarred = state.crewRoster.members.find(
        (m) => m.alive && m.history.scars.length >= 1 && m.station !== null && state.player.hull < 50,
      );
      if (!scarred) return null;
      const scar = scarred.history.scars[scarred.history.scars.length - 1];
      return {
        id: "old-wound",
        crewId: scarred.id,
        text: `${scarred.name}'s hands are shaking. The last time hull damage hit like this was ${scar.zoneId}. "${scar.description}." The old wound is acting up.`,
        options: [
          {
            label: "Pull them off station. No one operates scared.",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: scarred.id, station: null },
                { type: "MODIFY_CREW", crewId: scarred.id, fatigue: -15, morale: 5 },
              ],
            },
          },
          {
            label: "They know this boat. Keep them on watch.",
            effect: { type: "MODIFY_CREW", crewId: scarred.id, fatigue: 10, morale: -5 },
          },
        ],
        tick: state.tick,
        urgent: false,
      };
    },
  },
  {
    id: "bonded-crew",
    check: (state, _rng) => {
      const injured = state.crewRoster.members.find(
        (m) => m.alive && m.injury > 30 && m.station === "sickbay",
      );
      if (!injured) return null;
      const volunteer = state.crewRoster.members.find(
        (m) => m.alive && m.id !== injured.id && m.history.zonesServed >= 2 && m.station !== null,
      );
      if (!volunteer) return null;
      return {
        id: "bonded-crew",
        crewId: volunteer.id,
        text: `${volunteer.name} is asking to swap to sickbay to be with ${injured.name}. "We've been through enough together. Let me help."`,
        options: [
          {
            label: "Approved. Loyalty keeps this boat together.",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: volunteer.id, station: "sickbay" },
                { type: "MODIFY_CREW", crewId: injured.id, morale: 10 },
                { type: "MODIFY_CREW", crewId: volunteer.id, morale: 10 },
              ],
            },
          },
          {
            label: "Denied. We need them at their post.",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: volunteer.id, morale: -10 },
                { type: "MODIFY_CREW", crewId: injured.id, morale: -5 },
              ],
            },
          },
        ],
        tick: state.tick,
        urgent: false,
      };
    },
  },
];

export function checkCrewEvents(state: GameState, rng: Rng): void {
  const roster = refreshCrewRoster(state.crewRoster);
  if (roster.members.length === 0) return;
  if (roster.activeDilemma) return;
  if (state.tick - roster.lastEventTick < EVENT_COOLDOWN) return;

  const shuffled = [...EVENTS].sort(() => rng() - 0.5);
  for (const event of shuffled) {
    const dilemma = event.check(state, rng);
    if (!dilemma) continue;
    roster.activeDilemma = dilemma;
    roster.lastEventTick = state.tick;
    return;
  }
}

export function resolveDilemma(state: GameState, optionIndex: number): void {
  const dilemma = state.crewRoster.activeDilemma;
  if (!dilemma) return;
  if (optionIndex < 0 || optionIndex >= dilemma.options.length) return;

  applyEffect(state, dilemma.options[optionIndex].effect);
  state.crewRoster.activeDilemma = null;
}

function applyEffect(state: GameState, effect: CrewDilemmaEffect): void {
  switch (effect.type) {
    case "MODIFY_CREW": {
      const member = state.crewRoster.members.find((entry) => entry.id === effect.crewId);
      if (!member || !member.alive) return;
      if (effect.fatigue !== undefined) member.fatigue = clamp(member.fatigue + effect.fatigue, 0, 100);
      if (effect.morale !== undefined) member.morale = clamp(member.morale + effect.morale, 0, 100);
      if (effect.injury !== undefined) member.injury = clamp(member.injury + effect.injury, 0, 100);
      if (effect.corruptionExposure !== undefined) {
        member.corruptionExposure = clamp(member.corruptionExposure + effect.corruptionExposure, 0, 100);
      }
      refreshCrewRoster(state.crewRoster);
      state.stationEfficiency = computeStationEfficiency(state.crewRoster);
      return;
    }
    case "KILL_CREW": {
      const member = state.crewRoster.members.find((entry) => entry.id === effect.crewId);
      if (member) {
        member.alive = false;
        member.station = null;
      }
      refreshCrewRoster(state.crewRoster);
      state.stationEfficiency = computeStationEfficiency(state.crewRoster);
      return;
    }
    case "MODIFY_GLOBAL": {
      if (effect.stress !== undefined) state.player.stress = clamp(state.player.stress + effect.stress, 0, 100);
      if (effect.noise !== undefined) state.player.noise = clamp(state.player.noise + effect.noise, 0, 100);
      if (effect.hull !== undefined) state.player.hull = clamp(state.player.hull + effect.hull, 0, 100);
      if (effect.damageControl !== undefined) {
        state.crewRoster.damageControl = clamp(state.crewRoster.damageControl + effect.damageControl, 0, 100);
      }
      if (effect.commandHeat !== undefined) {
        state.crewRoster.commandHeat = clamp(state.crewRoster.commandHeat + effect.commandHeat, 0, 100);
      }
      refreshCrewRoster(state.crewRoster);
      return;
    }
    case "MODIFY_STATION": {
      const status = state.crewRoster.stationStatus[effect.station];
      if (!status) return;
      if (effect.pressure !== undefined) {
        status.pressure = clamp(status.pressure + effect.pressure, 0, 100);
      }
      if (effect.readiness !== undefined) {
        status.pressure = clamp(status.pressure - effect.readiness, 0, 100);
      }
      refreshCrewRoster(state.crewRoster);
      state.stationEfficiency = computeStationEfficiency(state.crewRoster);
      return;
    }
    case "REASSIGN_CREW": {
      const member = state.crewRoster.members.find((entry) => entry.id === effect.crewId);
      if (!member || !member.alive) return;
      if (effect.station !== null) {
        for (const other of state.crewRoster.members) {
          if (other.station === effect.station && other.id !== effect.crewId) {
            other.station = null;
          }
        }
      }
      member.station = effect.station;
      member.ticksSinceRest = 0;
      refreshCrewRoster(state.crewRoster);
      state.stationEfficiency = computeStationEfficiency(state.crewRoster);
      return;
    }
    case "COMPOSITE": {
      for (const child of effect.effects) {
        applyEffect(state, child);
      }
      return;
    }
  }
}

let commsIdCounter = 0;

function commsId(): string {
  commsIdCounter += 1;
  return `comms-${commsIdCounter}`;
}

export function startCrewConversation(state: GameState, crewId: string): void {
  const member = state.crewRoster.members.find((entry) => entry.id === crewId);
  if (!member || !member.alive) return;

  state.crewRoster.activeConvoCrewId = crewId;
  pushComms(state, "crew", getGreeting(state, member), member.name);

  const options = generateConversationOptions(state, member);
  const last = state.crewRoster.commsLog[state.crewRoster.commsLog.length - 1];
  if (last) last.options = options;
}

export function respondToCrewConversation(state: GameState, optionIndex: number): void {
  const last = state.crewRoster.commsLog[state.crewRoster.commsLog.length - 1];
  if (!last?.options || optionIndex < 0 || optionIndex >= last.options.length) return;

  const option = last.options[optionIndex];
  last.options = undefined;

  pushComms(state, "captain", option.responseText);
  applyEffect(state, option.effect);

  if (!option.followUpId) return;
  const crewId = state.crewRoster.activeConvoCrewId;
  const member = crewId
    ? state.crewRoster.members.find((entry) => entry.id === crewId)
    : null;
  if (!member || !member.alive) return;

  const followUp = getFollowUp(state, option.followUpId, member);
  if (!followUp) return;
  pushComms(state, "crew", followUp.text, member.name);
  const lastEntry = state.crewRoster.commsLog[state.crewRoster.commsLog.length - 1];
  if (lastEntry && followUp.options?.length) {
    lastEntry.options = followUp.options;
  }
}

export function resolveDilemmaViaComms(state: GameState, optionIndex: number): void {
  const dilemma = state.crewRoster.activeDilemma;
  if (!dilemma || optionIndex < 0 || optionIndex >= dilemma.options.length) return;

  const option = dilemma.options[optionIndex];
  pushComms(state, "captain", option.label);
  applyEffect(state, option.effect);

  // Record history based on dilemma outcome
  recordDilemmaHistory(state, dilemma, optionIndex);

  state.crewRoster.activeDilemma = null;

  const member = state.crewRoster.members.find((entry) => entry.id === dilemma.crewId);
  pushComms(
    state,
    member?.alive ? "crew" : "orpheus",
    member?.alive ? "Understood, Captain." : "Acknowledged.",
    member?.alive ? member.name : "ORPHEUS",
  );
}

function getCurrentZoneId(state: GameState): string {
  for (const key of Object.keys(state.sessionFlags)) {
    if (key.startsWith("zone:")) return key.slice(5);
  }
  return "unknown";
}

function recordDilemmaHistory(state: GameState, dilemma: CrewDilemma, optionIndex: number): void {
  const zoneId = getCurrentZoneId(state);
  const member = state.crewRoster.members.find((m) => m.id === dilemma.crewId);

  if (dilemma.id === "heroic-sacrifice" && optionIndex === 0 && member) {
    // Hero gets a posthumous commendation
    member.history.commendations.push({ zoneId, action: "heroic-sacrifice" });
    // All survivors record the dead comrade
    for (const m of state.crewRoster.members) {
      if (m.alive && m.id !== member.id) {
        if (!m.history.deadComrades.includes(member.name)) {
          m.history.deadComrades.push(member.name);
        }
      }
    }
  }

  if (dilemma.id === "torpedo-room-fire" && optionIndex === 1 && member) {
    member.history.scars.push({ zoneId, description: "Burns from torpedo room fire" });
  }

  if (dilemma.id === "station-overload" && optionIndex === 1 && member) {
    member.history.scars.push({ zoneId, description: "Stress fracture from station overload" });
  }

  if (dilemma.id === "veteran-recognition" && optionIndex === 0 && member) {
    member.history.commendations.push({ zoneId, action: "public-commendation" });
  }
}

function pushComms(
  state: GameState,
  speaker: "crew" | "captain" | "orpheus",
  text: string,
  crewName?: string,
): void {
  state.crewRoster.commsLog.push({
    id: commsId(),
    speaker,
    crewName,
    text,
    tick: state.tick,
  });
  if (state.crewRoster.commsLog.length > 50) {
    state.crewRoster.commsLog = state.crewRoster.commsLog.slice(-40);
  }
}

function getGreeting(state: GameState, member: CrewMember): string {
  const condition = deriveCondition(member);
  if (condition === "critical") return "Captain... I can still hear you. Barely.";
  if (condition === "exhausted") return "Captain, I need you to know this watch is slipping.";
  if (condition === "shaken") return "Captain. Say what you need and say it plain.";
  if (condition === "corrupted") return "Captain. The hull is talking, but I can still follow your voice.";

  if (member.station) {
    const ready = Math.round(getStationReadiness(state.crewRoster, member.station));
    return `${STATION_LABELS[member.station]} watch here. Readiness ${ready}.`;
  }

  return "Off watch and listening, Captain.";
}

function generateConversationOptions(
  state: GameState,
  member: CrewMember,
): CrewCommsOption[] {
  const options: CrewCommsOption[] = [
    {
      label: "Report your station",
      responseText: "Report your station.",
      effect: { type: "MODIFY_CREW", crewId: member.id, morale: 2 },
      followUpId: "station-report",
    },
    {
      label: "How close are you to breaking?",
      responseText: "How close are you to breaking?",
      effect: { type: "MODIFY_CREW", crewId: member.id, morale: 1 },
      followUpId: "stress-report",
    },
  ];

  if (member.station !== null) {
    options.push({
      label: "Stand down and recover",
      responseText: "Stand down and recover.",
      effect: {
        type: "COMPOSITE",
        effects: [
          { type: "REASSIGN_CREW", crewId: member.id, station: null },
          { type: "MODIFY_CREW", crewId: member.id, fatigue: -10, morale: 6 },
          { type: "MODIFY_GLOBAL", commandHeat: -4 },
        ],
      },
      followUpId: "rest-ack",
    });
  }

  if (member.injury > 0 && member.station !== "sickbay") {
    options.push({
      label: "Get to support",
      responseText: "Get to support. Now.",
      effect: {
        type: "COMPOSITE",
        effects: [
          { type: "REASSIGN_CREW", crewId: member.id, station: "sickbay" },
          { type: "MODIFY_GLOBAL", damageControl: -6, commandHeat: -2 },
        ],
      },
      followUpId: "support-ack",
    });
  }

  if (member.station !== null) {
    options.push({
      label: "I need you somewhere else",
      responseText: "I need you somewhere else.",
      effect: { type: "MODIFY_CREW", crewId: member.id },
      followUpId: "reassign-prompt",
    });
  }

  return options;
}

interface FollowUpResult {
  text: string;
  options?: CrewCommsOption[];
}

function getFollowUp(
  state: GameState,
  followUpId: string,
  member: CrewMember,
): FollowUpResult | null {
  switch (followUpId) {
    case "station-report": {
      if (!member.station) {
        return {
          text: `Off watch. Fatigue ${Math.round(member.fatigue)}. Ready to step back in if you need it.`,
        };
      }

      const status = state.crewRoster.stationStatus[member.station];
      return {
        text: `${STATION_LABELS[member.station]} readiness ${Math.round(status.readiness)}. Pressure ${Math.round(status.pressure)}. ${status.pressure > 70 ? "We're close to a miss." : "Holding for now."}`,
      };
    }
    case "stress-report":
      return {
        text:
          member.fatigue > 75
            ? "One more hard order and I start making bad ones of my own."
            : member.morale < 35
              ? "Still answering the board, but not much deeper than that."
              : "Still on the watch, Captain.",
      };
    case "rest-ack":
      return { text: "Copy. I will cool off and be ready when you call." };
    case "support-ack":
      return { text: "Moving to support. I can still help from there." };
    case "reassign-prompt":
      return {
        text: "Name the station.",
        options: (["sonar", "torpedo", "helm", "reactor", "sickbay"] as const).map((station) => ({
          label: STATION_LABELS[station],
          responseText: `Take ${STATION_LABELS[station]}.`,
          effect: { type: "REASSIGN_CREW" as const, crewId: member.id, station },
        })),
      };
    default:
      return null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
