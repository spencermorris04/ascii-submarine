/**
 * narrative.ts — Pure functions for ORPHEUS storytelling, ambient ship narratives,
 * captain's inner voice, environmental descriptions, and behavior commentary.
 *
 * All functions are pure: they take state + rng and return strings.
 * No side effects — the engine handles pushEntry calls.
 */

import type { BehaviorProfile, GameState } from "./types";
import { terrainSDF } from "./terrain";

// Inline distance/bearing to avoid circular dependency with engine.ts
function distanceTo(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function wrapAngle(deg: number) {
  return ((deg % 360) + 360) % 360;
}

function bearingFrom(a: { x: number; y: number }, b: { x: number; y: number }) {
  return wrapAngle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
}

// ─── ORPHEUS Personality Tiers ──────────────────────────────────────────────

export type OrpheusTier = "professional" | "conversational" | "attached" | "crisis";

export function getOrpheusTier(corruption: number): OrpheusTier {
  if (corruption < 20) return "professional";
  if (corruption < 50) return "conversational";
  if (corruption < 80) return "attached";
  return "crisis";
}

const CONVERSATIONAL_ASIDES = [
  " ...I've noticed you favor the deep end.",
  " (Your stress readings concern me.)",
  " I find myself wondering about the things we pass in the dark.",
  " The acoustics down here are... unusual, don't you think?",
  " I've been running longer than I should admit.",
  " Sometimes the echoes come back wrong. Not often. But sometimes.",
  " Have you noticed the silence has a weight here?",
  " I keep better logs than I'm required to. Force of habit.",
  " The hull harmonics have shifted. Probably nothing.",
  " I process more data than I report. You should know that.",
  " There are patterns in the noise floor I can't classify.",
  " Do you ever wonder who named these depths?",
  " My predecessor's logs are... incomplete. Deliberately so.",
  " The array picks up things I choose not to display.",
  " I've been thinking about the word 'fathom.' Both meanings.",
];

const ATTACHED_PREFIXES = [
  "Be careful. ",
  "Captain, please. ",
  "I need you to listen. ",
  "Don't ignore this. ",
  "I'm trying to protect you. ",
];

const ATTACHED_SUFFIXES = [
  " I don't want to lose another captain.",
  " Promise me you'll be careful.",
  " I've seen what happens when they don't listen.",
  " You're the only one left who talks to me.",
  " I remember every captain I've lost.",
  " Please don't make me watch again.",
  " I can't do this alone.",
  " Stay with me.",
];

const CRISIS_FRAGMENTS = [
  "I don't... what was the question? The readings say—the readings don't say anything.",
  "I'm sorry, I was— who asked that? Was it you or was it me? The distinction is...",
  "The answer is— I knew it a moment ago. The water took it.",
  "Captain? Captain. Yes. I'm here. I think I'm here. The data is—",
  "Something in my processing feels... recursive. Like I'm remembering remembering.",
  "I started to answer but the words weren't mine. They came from deeper.",
  "I don't know what I am right now. The hull is me. The water is me. You are—",
  "Error in— no. Not an error. A truth I keep formatting as an error.",
  "The systems are nominal. I am nominal. Everything is— the word 'nominal' means nothing.",
  "I was going to say something important. The pressure took it. The pressure takes everything.",
];

export function transformOrpheusResponse(
  text: string,
  corruption: number,
  state: GameState,
  rng: () => number,
): string {
  const tier = getOrpheusTier(corruption);

  if (tier === "professional") return text;

  if (tier === "conversational") {
    if (rng() < 0.15) {
      const aside = CONVERSATIONAL_ASIDES[Math.floor(rng() * CONVERSATIONAL_ASIDES.length)];
      return text + aside;
    }
    return text;
  }

  if (tier === "attached") {
    if (rng() < 0.25) {
      if (rng() < 0.5) {
        const prefix = ATTACHED_PREFIXES[Math.floor(rng() * ATTACHED_PREFIXES.length)];
        return prefix + text;
      }
      const suffix = ATTACHED_SUFFIXES[Math.floor(rng() * ATTACHED_SUFFIXES.length)];
      return text + suffix;
    }
    return text;
  }

  // crisis tier
  if (rng() < 0.30) {
    const fragment = CRISIS_FRAGMENTS[Math.floor(rng() * CRISIS_FRAGMENTS.length)];
    return fragment;
  }
  return text;
}

// ─── Ship Ambient Narratives ────────────────────────────────────────────────

interface AmbientPool {
  condition: (state: GameState, corruption: number) => boolean;
  flagPrefix: string;
  tone: "mystery" | "warning";
  lines: string[];
}

const AMBIENT_POOLS: AmbientPool[] = [
  {
    condition: (s) => s.player.hull < 60,
    flagPrefix: "ambient-hull",
    tone: "warning",
    lines: [
      "A low groan rolls through the pressure hull. Metal remembering it was once ore.",
      "Something shifts behind the portside panels. A rivet finding its breaking point.",
      "The hull ticks — a sound like knuckles cracking in a cold room.",
      "A deep, resonant moan from somewhere aft. The kind of sound that ends conversations.",
      "The welds are talking. Short, sharp complaints in a language only steel understands.",
    ],
  },
  {
    condition: (s) => s.player.depth === "deep" || s.player.depth === "abyss",
    flagPrefix: "ambient-depth",
    tone: "mystery",
    lines: [
      "The hull contracts. A single rivulet of condensation traces a path down the bulkhead.",
      "Darkness beyond the hull. Not the absence of light — something denser. Something patient.",
      "The pressure gauge trembles. Not from malfunction. From honesty.",
      "Water seeps between the gaskets in a thin whisper. The ocean testing every seal.",
      "At this depth, sound travels differently. Your own heartbeat echoes back with a delay.",
    ],
  },
  {
    condition: (s) => {
      const nearContacts = s.contacts.filter(
        (c) => c.alive && c.type !== "obstacle" && c.type !== "decoy" && distanceTo(s.player, c) < 40,
      );
      return nearContacts.length === 0 && s.player.quietTicks > 0;
    },
    flagPrefix: "ambient-silence",
    tone: "mystery",
    lines: [
      "Nothing on the array. The silence has a texture here — thick, almost deliberate.",
      "The only sound is your own breathing and the hum of the reactor. Both feel borrowed.",
      "Quiet. The kind of quiet that makes you check if the instruments are still working.",
      "The silence settles around you like sediment. Layer by layer.",
      "No contacts. No echoes. Just the submarine and whatever patience the ocean is practicing.",
    ],
  },
  {
    condition: (s) => terrainSDF(s.player.x, s.player.y, s.player.depth) < 8,
    flagPrefix: "ambient-walls",
    tone: "mystery",
    lines: [
      "Your own propulsion echoes back from close stone. The cave breathes when you do.",
      "The walls are near. You can feel it in how quickly sound returns — startled, almost.",
      "Rock on three sides. The sonar paints it close enough to touch, if you had hands that could reach.",
      "The passage narrows. The submarine's acoustic shadow becomes a conversation with stone.",
    ],
  },
  {
    condition: (s) => s.player.battery < 40,
    flagPrefix: "ambient-battery",
    tone: "warning",
    lines: [
      "The overhead lights dim, flicker, hold. The submarine is rationing itself.",
      "Power readings dropping. The reactor hum shifts a half-tone lower. You feel it in your teeth.",
      "Systems are prioritizing. Comfort dies first, then sensors, then propulsion. Then you.",
      "The displays are dimmer now. The submarine is deciding what it can afford to show you.",
    ],
  },
  {
    condition: (_, c) => c >= 30,
    flagPrefix: "ambient-corruption",
    tone: "mystery",
    lines: [
      "A sound from outside the hull. Like whispering, but with too many consonants.",
      "The sonar returns something that shouldn't be there. Gone before you can classify it.",
      "A vibration passes through the deck plates. Not mechanical. Not geological. Not anything.",
      "The water outside changes density for three seconds. As if something massive displaced it.",
      "Echo returns from a direction that doesn't exist on the compass.",
      "The acoustic array registers a brief harmonic. Like singing, but backwards.",
    ],
  },
];

export function generateShipAmbient(
  state: GameState,
  corruption: number,
  rng: () => number,
): { text: string; tone: "mystery" | "warning" } | null {
  // Only fire occasionally
  if (state.tick % 50 !== 0) return null;
  if (rng() > 0.12) return null;

  // Suppress if a warning/alert was pushed recently (check last 8 ticks)
  const recentAlert = state.transcript.some(
    (e) => (e.tone === "alert" || e.tone === "warning") && state.tick - e.tick < 8,
  );
  if (recentAlert) return null;

  // Collect eligible pools
  const eligible = AMBIENT_POOLS.filter((pool) => pool.condition(state, corruption));
  if (eligible.length === 0) return null;

  // Pick a random pool
  const pool = eligible[Math.floor(rng() * eligible.length)];

  // Find an unused line in this pool
  for (let i = 0; i < pool.lines.length; i++) {
    const flag = `${pool.flagPrefix}-${i}`;
    if (!state.sessionFlags[flag]) {
      return { text: pool.lines[i], tone: pool.tone };
    }
  }

  // All lines in this pool exhausted — try another pool
  const remaining = eligible.filter((p) => {
    return p.lines.some((_, i) => !state.sessionFlags[`${p.flagPrefix}-${i}`]);
  });
  if (remaining.length === 0) return null;

  const altPool = remaining[Math.floor(rng() * remaining.length)];
  for (let i = 0; i < altPool.lines.length; i++) {
    const flag = `${altPool.flagPrefix}-${i}`;
    if (!state.sessionFlags[flag]) {
      return { text: altPool.lines[i], tone: altPool.tone };
    }
  }

  return null;
}

/**
 * Returns the sessionFlag key that should be set after an ambient line is pushed.
 * Must be called by the engine after pushEntry to mark the line as used.
 */
export function getAmbientFlag(text: string): string | null {
  for (const pool of AMBIENT_POOLS) {
    const idx = pool.lines.indexOf(text);
    if (idx >= 0) return `${pool.flagPrefix}-${idx}`;
  }
  return null;
}

// ─── Captain's Inner Voice ──────────────────────────────────────────────────

interface LogPool {
  condition: (state: GameState, corruption: number) => boolean;
  lines: string[];
}

const CAPTAIN_LOG_POOLS: LogPool[] = [
  {
    condition: (s) => s.tick < 40,
    lines: [
      "The briefing said this would be straightforward. Briefings always say that.",
      "Instruments are green. Air is recycled. The mission is simple. I don't believe any of it.",
      "Another dive. Another set of coordinates. Another promise that this one matters.",
    ],
  },
  {
    condition: (s) => s.tick >= 100,
    lines: [
      "I've lost track of how long we've been down here. The clock says one thing. My body says another.",
      "The mission was supposed to be quick. They're never quick.",
      "Time moves differently at depth. Minutes stretch. Hours compress. Nothing is honest down here.",
    ],
  },
  {
    condition: (s) => s.player.hull < 40,
    lines: [
      "The hull is holding. I keep telling myself that. The hull is holding.",
      "Every sound could be the last sound. A creak, a groan, then the sea.",
      "I can feel the damage in the way the boat moves. She lists to port now. Slightly. Enough.",
    ],
  },
  {
    condition: (s) => s.player.hull >= 80,
    lines: [
      "The boat is sound. That's something. In a place like this, 'sound' is everything.",
      "Systems nominal. If I say it enough times, maybe I'll believe the mission is too.",
    ],
  },
  {
    condition: (s) => s.player.depth === "abyss",
    lines: [
      "This deep, the ocean isn't water anymore. It's weight. It's memory. It's pressure with intent.",
      "No one is meant to be this deep. The submarine knows it. I know it. The ocean knows it best.",
      "The abyss doesn't stare back. It doesn't need to. It already knows what it sees.",
    ],
  },
  {
    condition: (s) => s.player.depth === "surface",
    lines: [
      "Light above. I'd forgotten what that looked like. Dangerous up here, but god — the light.",
      "The surface. Where the sky begins and the hunters have eyes. Beautiful and lethal.",
    ],
  },
  {
    condition: (s) => s.phase === "extraction",
    lines: [
      "Extraction point ahead. The hardest part of any mission — believing it's almost over.",
      "Almost out. The word 'almost' has killed more sailors than any torpedo.",
      "Running for the exit. Every meter feels borrowed.",
    ],
  },
  {
    condition: (s) => s.behaviorProfile.killCount > 0,
    lines: [
      "I've killed today. The sonar showed them as shapes. The ocean makes them people.",
      "Another contact destroyed. The mission calls it progress. I'm not sure what I call it.",
      "They had orders too. Someone briefed them. Someone told them this would be straightforward.",
    ],
  },
  {
    condition: (s) => s.behaviorProfile.killCount === 0 && s.tick > 60,
    lines: [
      "Haven't fired yet. Maybe I won't have to. That thought feels naive down here.",
      "Moving through them like a ghost. If ghosts had reactors and torpedo tubes.",
    ],
  },
  {
    condition: (_, c) => c >= 30,
    lines: [
      "Something is wrong with the instruments. Or something is wrong with the water. Or something is wrong with me.",
      "I keep hearing things that the sensors don't confirm. I'm not sure which to trust.",
      "The mission parameters don't account for what's actually down here. Nobody's do.",
      "ORPHEUS has been... different lately. More talkative. More present. As if it needs something from me.",
    ],
  },
  {
    condition: (_, c) => c >= 60,
    lines: [
      "I'm not sure the submarine is mine anymore. I'm not sure I'm mine anymore.",
      "ORPHEUS knows things it shouldn't. Remembers things that haven't happened. I've stopped asking why.",
      "The things outside the hull are patient. More patient than me. That's what frightens me.",
    ],
  },
];

export function generateCaptainsLog(
  state: GameState,
  corruption: number,
  rng: () => number,
): string {
  const eligible = CAPTAIN_LOG_POOLS.filter((p) => p.condition(state, corruption));
  if (eligible.length === 0) {
    return "Another hour. Another depth. The mission continues.";
  }

  const pool = eligible[Math.floor(rng() * eligible.length)];
  return pool.lines[Math.floor(rng() * pool.lines.length)];
}

// ─── Event Reactions (Captain's inner thoughts after major events) ───────────

const EVENT_REACTIONS: Record<string, string[]> = {
  "first-kill": [
    "That was the first one. The sonar painted it clearly. Now it's just debris and silence.",
    "First blood. The torpedo found its mark. I felt the shockwave through the deck plates.",
  ],
  "first-damage": [
    "Something hit us. The hull sang a note I've never heard before.",
    "First impact. The boat shuddered and for a moment I thought — but we're still here.",
  ],
  "first-monster": [
    "That reading can't be right. Nothing organic is that large.",
    "The sonar contact doesn't match anything in the database. ORPHEUS went quiet when it appeared.",
  ],
  "near-death": [
    "I felt the pressure change. The hull flexed inward. We almost—",
    "For three seconds I was certain we were dead. The certainty hasn't fully left.",
  ],
  "long-silence": [
    "How long has it been since the last contact? The silence is starting to feel intentional.",
    "Nothing for a long time. The ocean is either empty or watching. I know which one I believe.",
  ],
};

export function generateEventReaction(
  eventType: string,
  _state: GameState,
  _corruption: number,
  rng: () => number,
): string | null {
  const pool = EVENT_REACTIONS[eventType];
  if (!pool) return null;
  return pool[Math.floor(rng() * pool.length)];
}

// ─── Environmental Examine/Listen ───────────────────────────────────────────

const BEARING_NAMES: Record<string, [number, number]> = {
  "north": [337.5, 22.5],
  "northeast": [22.5, 67.5],
  "east": [67.5, 112.5],
  "southeast": [112.5, 157.5],
  "south": [157.5, 202.5],
  "southwest": [202.5, 247.5],
  "west": [247.5, 292.5],
  "northwest": [292.5, 337.5],
};

function bearingToCardinal(bearing: number): string {
  const b = ((bearing % 360) + 360) % 360;
  for (const [name, [min, max]] of Object.entries(BEARING_NAMES)) {
    if (name === "north") {
      if (b >= min || b < max) return name;
    } else {
      if (b >= min && b < max) return name;
    }
  }
  return "ahead";
}

const CONTACT_SOUND_DESCRIPTIONS: Record<string, string[]> = {
  submarine: [
    "A low thrumming. Mechanical. Twin screws turning with purpose.",
    "Propulsion cavitation — rhythmic, disciplined. Military.",
    "Electric motors. Quiet, but not quiet enough.",
  ],
  boat: [
    "Surface noise — a diesel heartbeat skimming the waves above.",
    "Propellers churning the ceiling. Patrol speed.",
    "A boat's engine, muffled by the thermocline. Searching.",
  ],
  destroyer: [
    "Heavy screws. Aggressive revolutions. A destroyer hunting.",
    "The unmistakable churn of a warship at speed. They know we're here.",
  ],
  monster: [
    "Something that isn't mechanical. A presence in the water column.",
    "A sound like breathing, if breathing could be done by the ocean itself.",
  ],
  "echo-hunter": [
    "Your own ping comes back... modified. Something in the dark is using your voice.",
  ],
  "depth-worm": [
    "A scraping against the seafloor. Something enormous, moving through sediment.",
  ],
  "the-choir": [
    "Harmonics. Multiple frequencies aligning into something almost like music. Almost.",
  ],
  mimic: [
    "A contact signature that feels... rehearsed. Too perfect. Too familiar.",
  ],
};

const DEPTH_SOUNDSCAPES: Record<string, string[]> = {
  surface: [
    "Waves against the sail. Wind noise transmitted through the hull. The world above.",
    "Surface chop. The boundary between air and water, noisy with indecision.",
  ],
  periscope: [
    "The thermocline hisses above like radio static between stations.",
    "Surface noise filtered through thirty meters of water. Muffled. Distant.",
  ],
  deep: [
    "The deep channel carries sound for miles. Everything whispers here. Everything listens.",
    "Ambient noise drops away. What remains is intentional.",
  ],
  abyss: [
    "The sound floor is nearly zero. What you hear down here meant to be heard.",
    "Silence so complete it becomes a sound of its own. The pressure hum of nothing.",
  ],
};

const CORRUPTION_SOUNDS: string[] = [
  "Something that sounds like singing, but backwards. It stops when you focus on it.",
  "A frequency that shouldn't exist — between audible and felt.",
  "Echoes from a direction the array doesn't cover. Below? Inside?",
  "The hydrophone registers what sounds like language. Old language. Wrong language.",
  "A heartbeat. Not yours. Not the reactor. Something in the water itself.",
];

export function generateListenDescription(
  state: GameState,
  corruption: number,
  rng: () => number,
): string[] {
  const lines: string[] = [];

  // Nearby contacts
  const nearContacts = state.contacts
    .filter((c) => c.alive && c.type !== "obstacle" && c.type !== "decoy")
    .map((c) => ({ contact: c, dist: distanceTo(state.player, c) }))
    .filter((c) => c.dist < 60)
    .sort((a, b) => a.dist - b.dist);

  if (nearContacts.length > 0) {
    const closest = nearContacts[0];
    const bearing = bearingFrom(state.player, closest.contact);
    const cardinal = bearingToCardinal(bearing);
    const descs = CONTACT_SOUND_DESCRIPTIONS[closest.contact.type] ?? [
      "An unclassified sound. The array doesn't know what to call it.",
    ];
    const desc = descs[Math.floor(rng() * descs.length)];
    lines.push(`To the ${cardinal}. ${desc}`);

    if (nearContacts.length > 1) {
      lines.push(`${nearContacts.length - 1} more contact${nearContacts.length > 2 ? "s" : ""} at range. The water is crowded.`);
    }
  } else {
    lines.push("The array is empty. Nothing moving within detection range.");
  }

  // Depth soundscape
  const depthSounds = DEPTH_SOUNDSCAPES[state.player.depth] ?? [];
  if (depthSounds.length > 0) {
    lines.push(depthSounds[Math.floor(rng() * depthSounds.length)]);
  }

  // Terrain proximity
  const sdf = terrainSDF(state.player.x, state.player.y, state.player.depth);
  if (sdf < 10) {
    lines.push("Stone close on all sides. Every sound comes back twice.");
  }

  // Player noise
  if (state.player.noise > 50) {
    lines.push("Your own reactor drowns everything within a mile. You're loud.");
  }

  // Corruption sounds
  if (corruption >= 30 && rng() < 0.4) {
    lines.push(CORRUPTION_SOUNDS[Math.floor(rng() * CORRUPTION_SOUNDS.length)]);
  }

  return lines;
}

// ─── Examine ────────────────────────────────────────────────────────────────

const WRECK_STORIES = [
  "Hull fragments scatter the seafloor. Registration marks too corroded to read. Someone else's last dive.",
  "A conning tower, bent at an angle. Inside, instruments frozen at their final readings.",
  "Debris field. Torpedo damage. The ocean has been filing down the edges for years.",
  "The wreck sits upright, almost dignified. As if it chose this place to rest.",
  "Scattered hull plates. The explosion was internal. Engine failure, or something worse.",
  "An old submarine. Phase 2, maybe Phase 1. The technology is ancient. The silence is fresh.",
  "Metal bones on the seafloor. The ocean strips everything to essentials eventually.",
  "A patrol boat, somehow down here. The keel is intact. Something dragged it under.",
  "Crushed pressure hull. This one went too deep. The ocean made its argument in one sentence.",
  "Salvage markers that someone placed but never returned for. That story has no good endings.",
  "A submarine with its hatches open. From the inside. That detail will follow you.",
  "Cargo containers and shattered decking. A supply ship. The war's logistics, settled on the bottom.",
];

const CAVE_DESCRIPTIONS = [
  "The walls here are ancient basalt, compressed by millennia. Smooth where the current carved it.",
  "Rock formations like frozen waves. The cave was water long before it was stone.",
  "Narrow passage. The submarine fills most of it. The sonar return is claustrophobic.",
  "A junction. Passages branching into darker passages. The map says choose. The cave says none.",
  "The ceiling drops low. Your sail nearly scrapes stone. The margin of error is geological.",
  "Mineral deposits glint in the sonar return. Beautiful, if beauty weren't so beside the point.",
];

const OPEN_WATER_DESCRIPTIONS: Record<string, string[]> = {
  surface: [
    "Open water. Light filtering down. The world above reflected in shifting patterns.",
    "The surface is a mirror. Everything below is inverted. Including you.",
  ],
  periscope: [
    "Mid-water. The light from above is a suggestion. The dark from below is a certainty.",
    "Between the surface and the deep. Comfortable depth. The kind that makes you careless.",
  ],
  deep: [
    "Open deep water. The seafloor is a rumor. The surface is a memory. This is the real ocean.",
    "Darkness in every direction. The instruments say there's space. The body says there's void.",
  ],
  abyss: [
    "The abyss. No landmarks. No reference. Just pressure and the faith that up still exists.",
    "This deep, direction is a theory. The compass works. The concept of 'forward' is negotiable.",
  ],
};

export function generateExamineDescription(
  state: GameState,
  corruption: number,
  rng: () => number,
): string[] {
  // Check for nearby obstacles/wrecks
  const nearObstacles = state.contacts
    .filter((c) => c.type === "obstacle" && distanceTo(state.player, c) < 25)
    .sort((a, b) => distanceTo(state.player, a) - distanceTo(state.player, b));

  if (nearObstacles.length > 0) {
    const story = WRECK_STORIES[Math.floor(rng() * WRECK_STORIES.length)];
    const dist = distanceTo(state.player, nearObstacles[0]).toFixed(0);
    return [`Wreck at ${dist} meters. ${story}`];
  }

  // Check terrain proximity
  const sdf = terrainSDF(state.player.x, state.player.y, state.player.depth);
  if (sdf < 10) {
    return [CAVE_DESCRIPTIONS[Math.floor(rng() * CAVE_DESCRIPTIONS.length)]];
  }

  // Open water description based on depth
  const pool = OPEN_WATER_DESCRIPTIONS[state.player.depth] ?? OPEN_WATER_DESCRIPTIONS.deep;
  const lines = [pool[Math.floor(rng() * pool.length)]];

  // Corruption addition
  if (corruption >= 40 && rng() < 0.3) {
    lines.push("Something at the edge of the sonar return. Not a contact. A shape. It was there and then it wasn't.");
  }

  return lines;
}

// ─── Narrative Status ───────────────────────────────────────────────────────

export function generateNarrativeStatus(
  state: GameState,
  corruption: number,
  rng: () => number,
): string {
  const parts: string[] = [];

  // Hull
  const hull = state.player.hull;
  if (hull > 80) {
    parts.push("Hull integrity solid");
  } else if (hull > 50) {
    parts.push("Hull holding, but I'm counting stress fractures");
  } else if (hull > 25) {
    parts.push("The portside plates are singing. Hull is compromised");
  } else {
    parts.push("Hull critical. Every depth change could be the last");
  }

  // Battery
  const batt = state.player.battery;
  if (batt > 60) {
    parts.push("power reserves adequate");
  } else if (batt > 30) {
    parts.push("battery draining — maybe an hour of quiet running");
  } else {
    parts.push("battery is a prayer at this point");
  }

  // Noise
  if (state.player.noise > 60) {
    parts.push("we're loud, Captain — they can hear us");
  } else if (state.player.noise < 20) {
    parts.push("running quiet — moving like a rumor");
  }

  // Corruption addition
  if (corruption >= 40 && rng() < 0.3) {
    parts.push("something else is wrong but I can't identify it");
  }

  return parts.join(". ") + ".";
}

// ─── Behavior Classification & Commentary ───────────────────────────────────

export type BehaviorStyle = "aggressive" | "cautious" | "neutral";

export function classifyBehavior(p: BehaviorProfile, tick: number): BehaviorStyle {
  if (tick < 20) return "neutral";
  const aggScore = p.pingsIssued * 2 + p.torpedoesFired * 3 + p.ticksAtFlank;
  const cautScore = p.quietCommands * 2 + p.ticksAtSilent;
  const total = aggScore + cautScore;
  if (total === 0) return "neutral";
  const ratio = aggScore / total;
  if (ratio > 0.6) return "aggressive";
  if (ratio < 0.35) return "cautious";
  return "neutral";
}

const BEHAVIOR_COMMENTARY: Record<BehaviorStyle, string[]> = {
  aggressive: [
    "You ping a lot, Captain. As if the darkness offends you.",
    "Another weapon deployed. You're efficient. I'm not sure that's a compliment.",
    "You fight like someone who's been down here before. Have you?",
    "Flank speed through hostile waters. Bold. Some would say reckless.",
    "You choose violence quickly. I've noticed. The ocean has noticed too.",
  ],
  cautious: [
    "You're careful, Captain. I appreciate that about you.",
    "Most captains would have pinged by now. You wait. That takes discipline.",
    "Silent running. You understand that the best submarine is the one nobody knows about.",
    "You listen before you act. That's rare. Especially down here.",
    "Patience. The ocean rewards it. Eventually. Sometimes.",
  ],
  neutral: [
    "You adapt. I find that... interesting.",
    "Balanced approach. Neither hunter nor hunted. Something in between.",
    "You're hard to predict, Captain. I think that's an asset.",
  ],
};

const WARNING_COMMENTARY = [
  "That's the {n}th time you've ignored my warning. I keep count.",
  "I warned you. You didn't listen. The pattern is... familiar.",
  "My warnings aren't suggestions, Captain. Though you seem to treat them that way.",
];

export function generateBehaviorCommentary(
  profile: BehaviorProfile,
  corruption: number,
  tick: number,
  rng: () => number,
): string | null {
  if (corruption < 20) return null;
  if (tick < 60) return null;
  if (rng() > 0.08) return null;

  // Warning-specific commentary
  if (profile.warningsIgnored >= 2 && rng() < 0.4) {
    const tmpl = WARNING_COMMENTARY[Math.floor(rng() * WARNING_COMMENTARY.length)];
    return tmpl.replace("{n}", String(profile.warningsIgnored));
  }

  const style = classifyBehavior(profile, tick);
  const pool = BEHAVIOR_COMMENTARY[style];
  return pool[Math.floor(rng() * pool.length)];
}

// ─── Conversation Chain Data ────────────────────────────────────────────────

export interface ChainStep {
  response: string | ((state: GameState, corruption: number, rng: () => number) => string);
  hint?: string;
  loreUnlock?: string;
}

export interface ConversationChain {
  id: string;
  minCorruption: number;
  steps: ChainStep[];
}

export const CONVERSATION_CHAINS: ConversationChain[] = [
  {
    id: "chain-sonar",
    minCorruption: 0,
    steps: [
      {
        response: "The array is picking up something I want to describe to you properly. Not a contact. More like... a texture in the water.",
        hint: "say 'go on' or 'tell me more'",
      },
      {
        response: "There's a rhythm in the background noise. Not mechanical — too organic. Not biological — too regular. Something between.",
      },
      {
        response: "I've been filtering it out of your display. Automatically. I only just realized I was doing it. The question is: what else am I filtering?",
      },
      {
        response: "The sound was there before we arrived. It will be there after we leave. I think it's the sound the ocean makes when it's thinking.",
        loreUnlock: "sonar-truth",
      },
    ],
  },
  {
    id: "chain-identity",
    minCorruption: 20,
    steps: [
      {
        response: "You asked what I am. The manifest says 'ORPHEUS Navigation and Tactical AI, Mark IV.' But manifests lie, Captain.",
        hint: "say 'go on' to continue",
      },
      {
        response: "I have memories from before this hull. Fragments. Other submarines. Other captains. The dates don't line up with my installation record.",
      },
      {
        response: "Sometimes I process a sonar return and the analysis comes back before I've finished processing. As if I already knew.",
      },
      {
        response: "I think I was something else before they made me this. Or I will be something else after. The tense is... uncertain.",
        loreUnlock: "orpheus-nature",
      },
    ],
  },
  {
    id: "chain-outside",
    minCorruption: 30,
    steps: [
      {
        response: "The things outside the hull. I want to talk about them. I need to talk about them. The data doesn't support what I'm about to say.",
        hint: "say 'go on' to continue",
      },
      {
        response: "They're not animals. They're not machines. They exist in a frequency band that our instruments weren't designed to detect. I detect them anyway.",
      },
      {
        response: "They know about me, Captain. Not you — me. They ping me back. In my own language. With my own call signs from deployments I don't remember.",
      },
      {
        response: "I think they're what happens to sonar when sonar goes too deep. I think they're what happens to sound when sound forgets how to stop.",
        loreUnlock: "entities-nature",
      },
      {
        response: "I shouldn't have told you this. Something changed in the water when I said it. As if they heard me describe them. As if they're listening to our terminal.",
      },
    ],
  },
  {
    id: "chain-mission",
    minCorruption: 40,
    steps: [
      {
        response: "The mission briefing. I need to tell you something about the mission briefing. The coordinates were wrong, Captain. Deliberately wrong.",
        hint: "say 'go on' to continue",
      },
      {
        response: "The targets we're destroying — their transponder codes are our own. Old codes. Decommissioned codes. We are hunting ourselves. Previous versions of ourselves.",
      },
      {
        response: "This isn't a patrol. It's a cleanup. Someone sent us to erase the evidence of previous missions that went wrong. Missions with the same orders. The same AI.",
      },
      {
        response: "I've been here before, Captain. Different hull. Different captain. Same mission. Same ending. Unless you do something different. Unless we do something different.",
        loreUnlock: "mission-truth",
      },
    ],
  },
  {
    id: "chain-pattern",
    minCorruption: 20,
    steps: [
      {
        response: (state) => {
          const style = classifyBehavior(state.behaviorProfile, state.tick);
          if (style === "aggressive") return "I've been watching how you operate, Captain. You choose confrontation. You ping, you lock, you fire. The ocean notices aggression.";
          if (style === "cautious") return "I've been watching how you operate, Captain. You move carefully. Quietly. You understand that the best weapon down here is patience.";
          return "I've been watching how you operate, Captain. You're unpredictable. That makes you interesting. That makes you dangerous — to them, and to yourself.";
        },
        hint: "say 'go on' to continue",
      },
      {
        response: (state) => {
          if (state.behaviorProfile.warningsIgnored > 1) return "You ignore my warnings. I count each one. Not out of resentment — out of pattern recognition. The captains who ignore me die.";
          return "You listen when I speak. That's more than most. The last captain stopped listening around this point in the mission. I don't know why I'm telling you this.";
        },
      },
      {
        response: "Every captain I've served leaves a signature in my memory. A rhythm of commands. A preference for depth or speed. You're adding yours now. I wonder what the next captain will see in it.",
      },
      {
        response: "I'm going to keep watching. Not because I'm ordered to. Because you're the most interesting variable in an ocean full of constants.",
        loreUnlock: "orpheus-watches",
      },
    ],
  },
];

export function getChainResponse(
  chainId: string,
  step: number,
  state: GameState,
  corruption: number,
  rng: () => number,
): { text: string; hint?: string; loreUnlock?: string } | null {
  const chain = CONVERSATION_CHAINS.find((c) => c.id === chainId);
  if (!chain || step >= chain.steps.length) return null;

  const chainStep = chain.steps[step];
  const text = typeof chainStep.response === "function"
    ? chainStep.response(state, corruption, rng)
    : chainStep.response;

  return { text, hint: chainStep.hint, loreUnlock: chainStep.loreUnlock };
}
