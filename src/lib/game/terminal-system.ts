import { getUnlockedEntries } from "./campaign/codex";
import { classifyBehavior, generateExamineDescription, generateListenDescription, getOrpheusTier } from "./narrative";
import type { ContactType, GameState } from "./types";

export interface TerminalCommandChip {
  id: string;
  label: string;
  command: string;
  description: string;
  group: string;
}

export interface TerminalPromptGroup {
  id: string;
  title: string;
  summary: string;
  chips: TerminalCommandChip[];
}

export interface TerminalStoryCard {
  id: string;
  title: string;
  kicker: string;
  body: string[];
  accent: "info" | "mystery" | "warning";
  commands: string[];
}

export interface TerminalSuggestion extends TerminalCommandChip {
  score: number;
}

export interface TerminalExperience {
  promptGroups: TerminalPromptGroup[];
  storyCards: TerminalStoryCard[];
}

function createStableRng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}

function uniqueCommands(chips: TerminalCommandChip[]): TerminalCommandChip[] {
  const seen = new Set<string>();
  return chips.filter((chip) => {
    if (seen.has(chip.command)) return false;
    seen.add(chip.command);
    return true;
  });
}

function hasLiveContact(state: GameState, types: ContactType[]) {
  return state.contacts.some((contact) => contact.alive && types.includes(contact.type));
}

function nearbyThreatSummary(state: GameState) {
  const hostileContacts = state.contacts.filter(
    (contact) => contact.alive && contact.type !== "obstacle" && contact.type !== "decoy",
  );

  if (hostileContacts.length === 0) {
    return "No live hostile tracks inside the immediate grid. The water still feels occupied.";
  }

  const counts = new Map<ContactType, number>();
  for (const contact of hostileContacts) {
    counts.set(contact.type, (counts.get(contact.type) ?? 0) + 1);
  }

  const ordered = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([type, count]) => `${count} ${type.replace(/-/g, " ")}`);

  return `Detected profile: ${ordered.join(", ")}. ORPHEUS is tracking patterns, not just positions.`;
}

function orpheusDisposition(state: GameState) {
  const tier = getOrpheusTier(state.corruption);
  const behavior = classifyBehavior(state.behaviorProfile, state.tick);

  const tone =
    tier === "professional" ? "clinical" :
    tier === "conversational" ? "curious" :
    tier === "attached" ? "protective" :
    "unsteady";

  const captainRead =
    behavior === "aggressive" ? "ORPHEUS has tagged your command style as confrontational." :
    behavior === "cautious" ? "ORPHEUS reads you as careful enough to survive longer than average." :
    "ORPHEUS has not decided whether you are predator, prey, or witness.";

  return {
    title:
      tier === "professional" ? "Professional mask intact" :
      tier === "conversational" ? "The terminal is talking back" :
      tier === "attached" ? "The terminal is invested in you" :
      "The terminal is fraying at the edges",
    tone,
    captainRead,
  };
}

function explorationCards(state: GameState) {
  const rng = createStableRng(state.seed + state.tick * 97 + state.corruption * 13);
  const listenLines = generateListenDescription(state, state.corruption, rng);
  const examineLines = generateExamineDescription(state, state.corruption, rng);

  return [
    examineLines[0] ?? "The hull reads open black water and unfinished stories.",
    listenLines[0] ?? "The array reports silence with the kind of confidence that invites doubt.",
  ];
}

export function buildTerminalExperience(
  state: GameState,
  options: { zoneName?: string } = {},
): TerminalExperience {
  const unlockedEntries = getUnlockedEntries(state.unlockRecord.lore);
  const orpheus = orpheusDisposition(state);
  const exploration = explorationCards(state);
  const zoneLabel = options.zoneName ?? "Patrol Sector";
  const needsWordsLead = state.player.depth === "abyss" || state.player.stress >= 55;
  const canTalkCrew = state.crewRoster.members.some((member) => member.alive);
  const hasMonster = hasLiveContact(state, ["monster", "leviathan", "the-choir", "depth-worm", "mimic"]);
  const hasSurfaceThreat = hasLiveContact(state, ["destroyer", "frigate", "hunter-killer", "boat"]);

  const promptGroups: TerminalPromptGroup[] = [
    {
      id: "bridge",
      title: "Bridge Actions",
      summary: "Immediate commands the captain can issue without breaking rhythm.",
      chips: uniqueCommands([
        { id: "cmd-ping", label: "Ping", command: "ping", description: "Force the dark to answer.", group: "Bridge Actions" },
        { id: "cmd-lock", label: "Lock", command: "lock", description: "Commit to the current target.", group: "Bridge Actions" },
        { id: "cmd-fire", label: "Fire", command: "fire", description: "Launch once the solution is stable.", group: "Bridge Actions" },
        { id: "cmd-quiet", label: "Quiet", command: "quiet", description: "Disappear into your own wake.", group: "Bridge Actions" },
        { id: "cmd-passive", label: "Passive", command: "passive sonar", description: "Trade reach for discretion.", group: "Bridge Actions" },
        { id: "cmd-knuckle", label: "Knuckle", command: "knuckle", description: "Throw a false trail into the water.", group: "Bridge Actions" },
        { id: "cmd-bottom", label: "Bottom Sit", command: "bottom sit", description: "Go still and let the seafloor hide you.", group: "Bridge Actions" },
        { id: "cmd-blow", label: "E-Blow", command: "emergency blow", description: "Violent ascent when subtlety is over.", group: "Bridge Actions" },
      ]),
    },
    {
      id: "explore",
      title: "Shipboard Rituals",
      summary: "Non-mission prompts that make the submarine feel inhabited.",
      chips: uniqueCommands([
        { id: "cmd-status", label: "Status", command: "status", description: "Ask for the boat's condition in prose, not just numbers.", group: "Shipboard Rituals" },
        { id: "cmd-where", label: "Where", command: "where", description: "Orient the run without breaking the mood.", group: "Shipboard Rituals" },
        { id: "cmd-listen", label: "Listen", command: "listen", description: "Let the array describe what it hears.", group: "Shipboard Rituals" },
        { id: "cmd-examine", label: "Examine", command: "examine", description: "Ask what the world outside the hull looks like.", group: "Shipboard Rituals" },
        { id: "cmd-think", label: "Log", command: "think", description: "Pull a captain's-log style thought from the moment.", group: "Shipboard Rituals" },
        { id: "cmd-surroundings", label: "Surroundings", command: "surroundings", description: "Blend sight and sound into a scene readout.", group: "Shipboard Rituals" },
      ]),
    },
    {
      id: "lore",
      title: "World Threads",
      summary: "Conversation starters that expose the setting instead of just the mechanics.",
      chips: uniqueCommands([
        { id: "cmd-topics", label: "Topics", command: "topics", description: "Ask ORPHEUS what stories are live right now.", group: "World Threads" },
        { id: "cmd-mission", label: "Mission", command: "ask about mission", description: "Why this run exists at all.", group: "World Threads" },
        { id: "cmd-lattice", label: "Lattice", command: "ask about lattice", description: "The surveillance system beneath the war.", group: "World Threads" },
        { id: "cmd-phase", label: "Phase", command: "ask about phase", description: "What came before Phase 7.", group: "World Threads" },
        { id: "cmd-orpheus", label: "ORPHEUS", command: "ask about orpheus", description: "Pull on the terminal's identity threads.", group: "World Threads" },
        { id: "cmd-silence", label: "Silence", command: "ask about silence", description: "The abyss as theology and tactic.", group: "World Threads" },
        { id: "cmd-logs", label: "Logs", command: "ask about logs", description: "Records from the runs that did not end here.", group: "World Threads" },
        { id: "cmd-previous", label: "Previous", command: "ask about previous", description: "Hints of recurrence and persistence.", group: "World Threads" },
        ...(needsWordsLead
          ? [{ id: "cmd-words", label: "Words", command: "ask about words", description: "Follow the voice in the pressure.", group: "World Threads" }]
          : []),
        ...(hasMonster
          ? [{ id: "cmd-monster", label: "Unknown Life", command: "ask about monster", description: "What ORPHEUS knows about the things below.", group: "World Threads" }]
          : []),
        ...(hasSurfaceThreat
          ? [{ id: "cmd-fleet", label: "Surface Fleet", command: "ask about pale fleet", description: "Who is moving above the thermocline.", group: "World Threads" }]
          : []),
      ]),
    },
  ];

  if (canTalkCrew) {
    const firstCrew = state.crewRoster.members.find((member) => member.alive);
    promptGroups.push({
      id: "crew",
      title: "Crew Lines",
      summary: "Social or administrative prompts that make the boat feel crewed.",
      chips: uniqueCommands([
        { id: "cmd-crew-status", label: "Crew Status", command: "crew status", description: "Summarize morale, fatigue, and stationing.", group: "Crew Lines" },
        ...(firstCrew
          ? [{ id: "cmd-crew-rest", label: "Rest", command: `rest ${firstCrew.name}`, description: "Pull a named crew member out of rotation by command.", group: "Crew Lines" }]
          : []),
        ...(firstCrew
          ? [{ id: "cmd-crew-assign", label: "Assign", command: `assign ${firstCrew.name} sonar`, description: "Use natural language for station changes.", group: "Crew Lines" }]
          : []),
      ]),
    });
  }

  // ─── Family-aware theatre card ───
  const family = state.objective.family ?? "patrol-hunt";
  const theatreBody: string[] = [
    `Phase: ${state.phase.toUpperCase()} | Alert ${Math.round(state.networkAlertLevel)} | Corruption ${Math.round(state.corruption)}%`,
  ];

  if (family === "silent-transit") {
    const ceiling = state.objective.alertCeiling;
    const alertPct = Math.round(state.networkAlertLevel);
    const kills = state.objective.subsDestroyed + state.objective.boatsDestroyed;
    theatreBody.push(`TRANSIT MODE — Network alert: ${alertPct}/${ceiling}. Kills: ${kills} (optional, +${state.objective.killAlertPenalty} alert each).`);
    if (alertPct > ceiling * 0.7) {
      theatreBody.push("WARNING: approaching corridor lockdown threshold.");
    } else if (alertPct < 15) {
      theatreBody.push("Ghost run status: INTACT. The corridor does not see you.");
    }
  } else if (family === "recovery") {
    if (state.objective.recoveryComplete) {
      theatreBody.push("RECOVERY COMPLETE. Data sealed. Proceed to extraction.");
    } else if (state.objective.recoveryProgress > 0) {
      const pct = Math.round((state.objective.recoveryProgress / state.objective.recoveryHoldTicks) * 100);
      theatreBody.push(`RECOVERING: ${pct}% — hold position at site. Corruption rising.`);
    } else if (state.objective.recoverySite) {
      theatreBody.push("RECOVERY PENDING — proceed to signal source and hold position.");
    }
  } else {
    theatreBody.push(
      `Objective board: ${state.objective.subsDestroyed}/${state.objective.requiredSubs} submarines, ${state.objective.boatsDestroyed}/${state.objective.requiredBoats} surface assets.`,
    );
  }
  theatreBody.push(nearbyThreatSummary(state));

  const storyCards: TerminalStoryCard[] = [
    {
      id: "theatre",
      title: zoneLabel,
      kicker: family === "silent-transit" ? "Stealth transit" : family === "recovery" ? "Recovery operation" : "Operational theatre",
      accent: family === "recovery" ? "mystery" : "info",
      body: theatreBody,
      commands: ["status", "where", "ask about mission"],
    },
    {
      id: "orpheus",
      title: orpheus.title,
      kicker: `ORPHEUS mood: ${orpheus.tone}`,
      accent: "mystery",
      body: [
        orpheus.captainRead,
        state.conversation.recentEntity
          ? `Current fixation: ${state.conversation.recentEntity.replace(/-/g, " ")}.`
          : "No conversational fixation yet. The terminal is waiting to see what you pull on first.",
      ],
      commands: ["ask about orpheus", "how am i doing", "ask about previous"],
    },
    {
      id: "outside",
      title: "Outside The Hull",
      kicker: "Environmental readback",
      accent: state.corruption >= 30 ? "mystery" : "info",
      body: exploration,
      commands: ["listen", "examine", "surroundings"],
    },
    {
      id: "archive",
      title: unlockedEntries.length > 0 ? "Recovered archive threads" : "No recovered archive yet",
      kicker: "Codex feed",
      accent: unlockedEntries.length > 0 ? "warning" : "info",
      body: unlockedEntries.length > 0
        ? unlockedEntries.slice(-2).reverse().flatMap((entry) => [
          `[${entry.category.toUpperCase()}] ${entry.title}`,
          entry.text,
        ])
        : [
          "The codex is empty, but ORPHEUS is not.",
          "Start with: ask about mission, ask about lattice, ask about silence, ask about phase.",
        ],
      commands: unlockedEntries.length > 0 ? ["topics", "ask about logs", "ask about phase"] : ["topics", "help"],
    },
  ];

  return { promptGroups, storyCards };
}

export function flattenPromptGroups(groups: TerminalPromptGroup[]): TerminalCommandChip[] {
  return uniqueCommands(groups.flatMap((group) => group.chips));
}

export function getTerminalSuggestions(
  input: string,
  groups: TerminalPromptGroup[],
  limit = 6,
): TerminalSuggestion[] {
  const query = normalize(input);
  const library = flattenPromptGroups(groups);

  const ranked = library
    .map((chip) => {
      const haystack = normalize(`${chip.command} ${chip.label} ${chip.description} ${chip.group}`);
      if (!query) {
        const defaultBoost =
          chip.command === "ping" ? 3 :
          chip.command === "lock" ? 2 :
          chip.command === "fire" ? 1 :
          0;
        return { ...chip, score: (chip.group === "Bridge Actions" ? 5 : chip.group === "Shipboard Rituals" ? 4 : 3) + defaultBoost };
      }

      if (!haystack.includes(query) && !query.split(" ").every((token) => haystack.includes(token))) {
        return null;
      }

      let score = 1;
      if (normalize(chip.command).startsWith(query)) score += 7;
      if (normalize(chip.label).startsWith(query)) score += 5;
      for (const token of query.split(" ")) {
        if (!token) continue;
        if (normalize(chip.command).includes(token)) score += 2;
        if (normalize(chip.label).includes(token)) score += 1;
      }

      return { ...chip, score };
    })
    .filter((chip): chip is TerminalSuggestion => chip !== null)
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));

  return ranked.slice(0, limit);
}
