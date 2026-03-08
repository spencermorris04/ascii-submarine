import type {
  CrewDilemma,
  CrewDilemmaEffect,
  CrewMember,
  GameState,
  StationId,
} from "./types";
import { deriveCondition, computeStationEfficiency } from "./crew";

// ─── Event check interval ────────────────────────────────────────────────────

const EVENT_COOLDOWN = 40; // ticks between event checks (~11 seconds)

type Rng = () => number;

// ─── Event generators ────────────────────────────────────────────────────────

interface EventTemplate {
  id: string;
  /** Return a dilemma if conditions met, null otherwise */
  check: (state: GameState, rng: Rng) => CrewDilemma | null;
}

const EVENTS: EventTemplate[] = [
  // ── Exhaustion breakdown ──
  {
    id: "exhaustion-breakdown",
    check: (state, rng) => {
      const exhausted = state.crewRoster.members.find(
        (m) => m.alive && m.fatigue > 85 && m.station !== null,
      );
      if (!exhausted) return null;
      const station = exhausted.station!;

      return {
        id: "exhaustion-breakdown",
        crewId: exhausted.id,
        text: `${exhausted.name} hasn't slept since deployment. Making mistakes at ${station.toUpperCase()}. The others are watching.`,
        tick: state.tick,
        urgent: false,
        options: [
          {
            label: "Force rest",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: exhausted.id, station: null },
                { type: "MODIFY_GLOBAL", stress: 5 },
              ],
            },
          },
          {
            label: "Push through",
            effect: rng() < 0.1
              ? {
                  type: "COMPOSITE",
                  effects: [
                    { type: "MODIFY_CREW", crewId: exhausted.id, injury: 25 },
                    { type: "MODIFY_CREW", crewId: exhausted.id, morale: -15 },
                  ],
                }
              : { type: "MODIFY_CREW", crewId: exhausted.id, morale: -10 },
          },
          {
            label: "Amphetamines",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: exhausted.id, fatigue: -30 },
                { type: "MODIFY_GLOBAL", stress: 3 },
              ],
            },
          },
        ],
      };
    },
  },

  // ── Corruption whispers ──
  {
    id: "corruption-whispers",
    check: (state, _rng) => {
      const target = state.crewRoster.members.find(
        (m) =>
          m.alive &&
          m.corruptionExposure > m.corruptionThreshold * 0.7 &&
          deriveCondition(m) !== "corrupted",
      );
      if (!target || state.corruption < 20) return null;

      return {
        id: "corruption-whispers",
        crewId: target.id,
        text: `${target.name} is talking to someone who isn't there. The others can hear them whispering.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Sedate",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: target.id, station: null },
                { type: "MODIFY_CREW", crewId: target.id, fatigue: 20 },
              ],
            },
          },
          {
            label: "Ignore it",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: target.id, corruptionExposure: 8 },
                { type: "MODIFY_GLOBAL", stress: 5 },
              ],
            },
          },
          {
            label: "Listen",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: target.id, corruptionExposure: 3 },
                { type: "MODIFY_GLOBAL", stress: 2 },
              ],
            },
          },
        ],
      };
    },
  },

  // ── Panic at depth ──
  {
    id: "panic-at-depth",
    check: (state, _rng) => {
      if (state.player.depth !== "abyss") return null;
      const panicked = state.crewRoster.members.find(
        (m) => m.alive && m.morale < 20 && m.trait !== "deep-diver" && m.trait !== "loner",
      );
      if (!panicked) return null;

      return {
        id: "panic-at-depth",
        crewId: panicked.id,
        text: `${panicked.name} is demanding we surface. They've locked themselves in the forward compartment.`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Order compliance",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: panicked.id, morale: -10 },
                { type: "MODIFY_GLOBAL", noise: 5 },
              ],
            },
          },
          {
            label: "Talk them down",
            effect: {
              type: "MODIFY_CREW",
              crewId: panicked.id,
              morale: 15,
              fatigue: 10,
            },
          },
          {
            label: "Sedate",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: panicked.id, station: null },
                { type: "MODIFY_CREW", crewId: panicked.id, fatigue: 25 },
              ],
            },
          },
        ],
      };
    },
  },

  // ── Heroic action ──
  {
    id: "heroic-action",
    check: (state, _rng) => {
      if (state.player.hull >= 25) return null;
      const hero = state.crewRoster.members.find(
        (m) => m.alive && m.morale > 70 && m.injury === 0,
      );
      if (!hero) return null;

      return {
        id: "heroic-action",
        crewId: hero.id,
        text: `${hero.name} is volunteering to manually seal the hull breach. It's dangerous.`,
        tick: state.tick,
        urgent: false,
        options: [
          {
            label: "Allow it",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_GLOBAL", hull: 10 },
                { type: "MODIFY_CREW", crewId: hero.id, injury: 35 },
                { type: "MODIFY_CREW", crewId: hero.id, morale: 10 },
              ],
            },
          },
          {
            label: "Deny — too risky",
            effect: { type: "MODIFY_CREW", crewId: hero.id, morale: 5 },
          },
        ],
      };
    },
  },

  // ── Argument ──
  {
    id: "crew-argument",
    check: (state, rng) => {
      const lowMorale = state.crewRoster.members.filter(
        (m) => m.alive && m.morale < 40 && m.trait !== "loner",
      );
      if (lowMorale.length < 2) return null;

      const a = lowMorale[0];
      const b = lowMorale[1];

      return {
        id: "crew-argument",
        crewId: a.id,
        text: `An argument in the forward compartment. ${a.name} and ${b.name} are at each other's throats.`,
        tick: state.tick,
        urgent: false,
        options: [
          {
            label: `Side with ${a.name}`,
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: a.id, morale: 15 },
                { type: "MODIFY_CREW", crewId: b.id, morale: -20 },
              ],
            },
          },
          {
            label: `Side with ${b.name}`,
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: b.id, morale: 15 },
                { type: "MODIFY_CREW", crewId: a.id, morale: -20 },
              ],
            },
          },
          {
            label: "Order silence",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "MODIFY_CREW", crewId: a.id, morale: -5 },
                { type: "MODIFY_CREW", crewId: b.id, morale: -5 },
                { type: "MODIFY_GLOBAL", noise: -3 },
              ],
            },
          },
        ],
      };
    },
  },

  // ── Critical injury — crew member may die ──
  {
    id: "critical-condition",
    check: (state, _rng) => {
      const critical = state.crewRoster.members.find(
        (m) => m.alive && m.injury > 80 && m.station !== "sickbay",
      );
      if (!critical) return null;

      const hasMedic = state.crewRoster.members.some(
        (m) => m.alive && m.station === "sickbay" && m.role === "medic",
      );

      return {
        id: "critical-condition",
        crewId: critical.id,
        text: `${critical.name} is in critical condition.${hasMedic ? " The medic can help, but they need to be in sickbay." : " Without a medic, prospects are grim."}`,
        tick: state.tick,
        urgent: true,
        options: [
          {
            label: "Move to sickbay",
            effect: {
              type: "REASSIGN_CREW",
              crewId: critical.id,
              station: "sickbay",
            },
          },
          {
            label: "Keep at station",
            effect: {
              type: "MODIFY_CREW",
              crewId: critical.id,
              morale: -10,
              injury: 5,
            },
          },
        ],
      };
    },
  },
];

// ─── Main event check (called from TICK handler) ────────────────────────────

export function checkCrewEvents(state: GameState, rng: Rng): void {
  const roster = state.crewRoster;
  if (roster.members.length === 0) return;
  if (roster.activeDilemma !== null) return; // one at a time
  if (state.tick - roster.lastEventTick < EVENT_COOLDOWN) return;

  // Shuffle event order using rng for variety
  const shuffled = [...EVENTS].sort(() => rng() - 0.5);

  for (const event of shuffled) {
    const dilemma = event.check(state, rng);
    if (dilemma) {
      roster.activeDilemma = dilemma;
      roster.lastEventTick = state.tick;
      return;
    }
  }
}

// ─── Dilemma resolution ─────────────────────────────────────────────────────

export function resolveDilemma(state: GameState, optionIndex: number): void {
  const dilemma = state.crewRoster.activeDilemma;
  if (!dilemma) return;
  if (optionIndex < 0 || optionIndex >= dilemma.options.length) return;

  const effect = dilemma.options[optionIndex].effect;
  applyEffect(state, effect);
  state.crewRoster.activeDilemma = null;
}

function applyEffect(state: GameState, effect: CrewDilemmaEffect): void {
  switch (effect.type) {
    case "MODIFY_CREW": {
      const member = state.crewRoster.members.find((m) => m.id === effect.crewId);
      if (!member || !member.alive) return;
      if (effect.fatigue !== undefined) member.fatigue = clamp(member.fatigue + effect.fatigue, 0, 100);
      if (effect.morale !== undefined) member.morale = clamp(member.morale + effect.morale, 0, 100);
      if (effect.injury !== undefined) member.injury = clamp(member.injury + effect.injury, 0, 100);
      if (effect.corruptionExposure !== undefined)
        member.corruptionExposure = clamp(member.corruptionExposure + effect.corruptionExposure, 0, 100);
      return;
    }
    case "KILL_CREW": {
      const member = state.crewRoster.members.find((m) => m.id === effect.crewId);
      if (member) {
        member.alive = false;
        member.station = null;
      }
      return;
    }
    case "MODIFY_GLOBAL": {
      if (effect.stress !== undefined) state.player.stress = clamp(state.player.stress + effect.stress, 0, 100);
      if (effect.noise !== undefined) state.player.noise = clamp(state.player.noise + effect.noise, 0, 100);
      if (effect.hull !== undefined) state.player.hull = clamp(state.player.hull + effect.hull, 0, 100);
      return;
    }
    case "REASSIGN_CREW": {
      const member = state.crewRoster.members.find((m) => m.id === effect.crewId);
      if (member && member.alive) {
        // Unassign anyone currently at this station
        if (effect.station !== null) {
          for (const m of state.crewRoster.members) {
            if (m.station === effect.station && m.id !== effect.crewId) {
              m.station = null;
            }
          }
        }
        member.station = effect.station;
        if (effect.station !== null) member.ticksSinceRest = 0;
      }
      return;
    }
    case "COMPOSITE": {
      for (const sub of effect.effects) {
        applyEffect(state, sub);
      }
      return;
    }
  }
}

// ─── Branching crew conversations ────────────────────────────────────────────

import type { CrewCommsEntry, CrewCommsOption } from "./types";

let commsIdCounter = 0;
function commsId(): string {
  return `comms-${++commsIdCounter}`;
}

/** Start a conversation with a crew member. Returns initial greeting + options. */
export function startCrewConversation(state: GameState, crewId: string): void {
  const member = state.crewRoster.members.find((m) => m.id === crewId);
  if (!member || !member.alive) return;

  state.crewRoster.activeConvoCrewId = crewId;
  const condition = deriveCondition(member);

  // Opening line depends on condition
  const greeting = getGreeting(member, condition, state);
  pushComms(state, "crew", greeting, member.name);

  // Generate context-sensitive options
  const options = generateConversationOptions(member, condition, state);
  if (options.length > 0) {
    // Attach options to the last comms entry
    const last = state.crewRoster.commsLog[state.crewRoster.commsLog.length - 1];
    if (last) last.options = options;
  }
}

/** Handle player choosing a conversation option */
export function respondToCrewConversation(state: GameState, optionIndex: number): void {
  const log = state.crewRoster.commsLog;
  const last = log[log.length - 1];
  if (!last?.options || optionIndex < 0 || optionIndex >= last.options.length) return;

  const option = last.options[optionIndex];
  // Clear options from the entry (already chosen)
  last.options = undefined;

  // Push captain's response
  pushComms(state, "captain", option.responseText);

  // Apply effect
  applyEffect(state, option.effect);

  // If there's a follow-up, generate it
  if (option.followUpId) {
    const crewId = state.crewRoster.activeConvoCrewId;
    const member = crewId ? state.crewRoster.members.find((m) => m.id === crewId) : null;
    if (member && member.alive) {
      const followUp = getFollowUp(option.followUpId, member, state);
      if (followUp) {
        pushComms(state, "crew", followUp.text, member.name);
        if (followUp.options && followUp.options.length > 0) {
          const lastEntry = state.crewRoster.commsLog[state.crewRoster.commsLog.length - 1];
          if (lastEntry) lastEntry.options = followUp.options;
        }
      }
    }
  }

  // Recalc efficiency
  state.stationEfficiency = computeStationEfficiency(state.crewRoster.members);
}

/** Resolve active dilemma through the comms panel */
export function resolveDilemmaViaComms(state: GameState, optionIndex: number): void {
  const dilemma = state.crewRoster.activeDilemma;
  if (!dilemma) return;
  if (optionIndex < 0 || optionIndex >= dilemma.options.length) return;

  const option = dilemma.options[optionIndex];

  // Log the exchange
  pushComms(state, "captain", option.label);
  applyEffect(state, option.effect);
  state.crewRoster.activeDilemma = null;

  // Acknowledgement from crew/ORPHEUS
  const member = state.crewRoster.members.find((m) => m.id === dilemma.crewId);
  const ackName = member?.alive ? member.name : "ORPHEUS";
  const ackSpeaker = member?.alive ? "crew" as const : "orpheus" as const;
  pushComms(state, ackSpeaker, "Understood, Captain.", ackName);

  state.stationEfficiency = computeStationEfficiency(state.crewRoster.members);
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
  // Keep log bounded
  if (state.crewRoster.commsLog.length > 50) {
    state.crewRoster.commsLog = state.crewRoster.commsLog.slice(-40);
  }
}

// ─── Greeting generation ─────────────────────────────────────────────────────

function getGreeting(member: CrewMember, condition: string, state: GameState): string {
  if (condition === "exhausted") return "Captain... I'm running on fumes here. What do you need?";
  if (condition === "critical") return "I'm... still here, Captain. Barely.";
  if (condition === "shaken") return "Captain. I don't know how much more of this I can take.";
  if (condition === "corrupted") return "The sounds won't stop, Captain. But I'm listening. To you.";
  if (condition === "injured") return "Patched up as best I can. What's the order?";
  if (condition === "fatigued") return "Tired, but I'm holding. What do you need, Captain?";
  if (member.morale > 80) return "Ready and steady, Captain. What's on your mind?";
  if (member.morale > 50) return "Standing by. What do you need?";
  return "Captain. Reporting.";
}

// ─── Conversation options ────────────────────────────────────────────────────

function generateConversationOptions(
  member: CrewMember,
  condition: string,
  state: GameState,
): CrewCommsOption[] {
  const opts: CrewCommsOption[] = [];

  // Always available: check status
  opts.push({
    label: "How are you holding up?",
    responseText: "How are you holding up?",
    effect: { type: "MODIFY_CREW", crewId: member.id, morale: 2 },
    followUpId: "status-reply",
  });

  // Fatigued/exhausted: offer rest
  if (member.fatigue > 50 && member.station !== null) {
    opts.push({
      label: "Take a break. That's an order.",
      responseText: "Take a break. That's an order.",
      effect: {
        type: "COMPOSITE",
        effects: [
          { type: "REASSIGN_CREW", crewId: member.id, station: null },
          { type: "MODIFY_CREW", crewId: member.id, morale: 5 },
        ],
      },
      followUpId: "rest-ack",
    });
  }

  // Low morale: motivational options
  if (member.morale < 40) {
    opts.push({
      label: "We need you. This crew needs you.",
      responseText: "We need you. This crew needs you.",
      effect: { type: "MODIFY_CREW", crewId: member.id, morale: 10 },
      followUpId: "morale-boost",
    });
    opts.push({
      label: "Focus on the mission. Nothing else matters right now.",
      responseText: "Focus on the mission. Nothing else matters right now.",
      effect: { type: "MODIFY_CREW", crewId: member.id, morale: 5, fatigue: -3 },
      followUpId: "mission-focus",
    });
  }

  // High corruption: address the whispers
  if (member.corruptionExposure > member.corruptionThreshold * 0.5) {
    opts.push({
      label: "What are you hearing down there?",
      responseText: "What are you hearing down there?",
      effect: { type: "MODIFY_CREW", crewId: member.id, morale: -3, corruptionExposure: -2 },
      followUpId: "corruption-talk",
    });
  }

  // Injured: address the injury
  if (member.injury > 0 && member.station !== "sickbay") {
    opts.push({
      label: "Get yourself to sickbay.",
      responseText: "Get yourself to sickbay.",
      effect: {
        type: "COMPOSITE",
        effects: [
          { type: "REASSIGN_CREW", crewId: member.id, station: "sickbay" },
          { type: "MODIFY_CREW", crewId: member.id, morale: 3 },
        ],
      },
      followUpId: "sickbay-ack",
    });
  }

  // Reassign to a different station
  if (member.station !== null) {
    opts.push({
      label: "I need you somewhere else.",
      responseText: "I need you somewhere else.",
      effect: { type: "MODIFY_CREW", crewId: member.id },
      followUpId: "reassign-prompt",
    });
  }

  // Dismiss (harsh)
  opts.push({
    label: "Dismissed.",
    responseText: "Dismissed.",
    effect: { type: "MODIFY_CREW", crewId: member.id },
  });

  return opts;
}

// ─── Follow-up responses ─────────────────────────────────────────────────────

interface FollowUpResult {
  text: string;
  options?: CrewCommsOption[];
}

function getFollowUp(
  followUpId: string,
  member: CrewMember,
  state: GameState,
): FollowUpResult | null {
  switch (followUpId) {
    case "status-reply": {
      const fat = member.fatigue;
      const mor = member.morale;
      const inj = member.injury;
      let text = "";
      if (inj > 50) text = "Honestly? The pain is getting worse. I could use some time in sickbay.";
      else if (fat > 80) text = "I can barely keep my eyes open. I need rest, Captain.";
      else if (mor < 25) text = "I don't know if we're making it out of here. But I'll do my job.";
      else if (fat > 50) text = "Running on fumes, but I'll manage. Just... don't forget about me.";
      else if (mor > 70) text = "Good, Captain. I'm good. Let's finish this.";
      else text = "Holding steady. Nothing I can't handle.";

      if (member.corruptionExposure > member.corruptionThreshold * 0.7) {
        text += " ...there's something else. The sounds. I'm trying to ignore them.";
      }
      return { text };
    }
    case "rest-ack":
      return { text: "Thank you, Captain. I'll be back on my feet soon." };
    case "morale-boost":
      return {
        text: member.morale < 20
          ? "...I want to believe that. I do."
          : "You're right. We've come too far to stop now.",
      };
    case "mission-focus":
      return { text: "Understood. Eyes forward." };
    case "corruption-talk":
      if (member.corruptionExposure > member.corruptionThreshold) {
        return {
          text: "It's not hearing anymore, Captain. It's... understanding. Something down here knows us.",
          options: [
            {
              label: "Fight it. That's not real.",
              responseText: "Fight it. That's not real.",
              effect: { type: "MODIFY_CREW", crewId: member.id, morale: 5, corruptionExposure: -3 },
            },
            {
              label: "What is it saying?",
              responseText: "What is it saying?",
              effect: { type: "MODIFY_CREW", crewId: member.id, corruptionExposure: 5 },
              followUpId: "corruption-deep",
            },
          ],
        };
      }
      return {
        text: "Low harmonics. Like something humming through the hull. The others hear it too but nobody talks about it.",
        options: [
          {
            label: "It's the pressure. Nothing more.",
            responseText: "It's the pressure. Nothing more.",
            effect: { type: "MODIFY_CREW", crewId: member.id, morale: 3 },
          },
          {
            label: "Keep monitoring it. Report any changes.",
            responseText: "Keep monitoring it. Report any changes.",
            effect: { type: "MODIFY_CREW", crewId: member.id, morale: 1 },
          },
        ],
      };
    case "corruption-deep":
      return {
        text: "Our names. It's saying our names. ...Captain, I'm scared.",
        options: [
          {
            label: "We're getting out of here. All of us.",
            responseText: "We're getting out of here. All of us.",
            effect: { type: "MODIFY_CREW", crewId: member.id, morale: 8 },
          },
          {
            label: "Sedate yourself. That's an order.",
            responseText: "Sedate yourself. That's an order.",
            effect: {
              type: "COMPOSITE",
              effects: [
                { type: "REASSIGN_CREW", crewId: member.id, station: null },
                { type: "MODIFY_CREW", crewId: member.id, fatigue: 20, corruptionExposure: -5 },
              ],
            },
          },
        ],
      };
    case "sickbay-ack":
      return { text: "On my way. ...thanks, Captain." };
    case "reassign-prompt":
      return {
        text: "Where do you need me?",
        options: (["sonar", "torpedo", "helm", "reactor", "sickbay"] as const).map((station) => ({
          label: station.toUpperCase(),
          responseText: `Report to ${station.toUpperCase()}.`,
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
