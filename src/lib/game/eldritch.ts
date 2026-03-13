/**
 * Eldritch terminal horror system.
 *
 * The terminal itself becomes corrupted and alive as corruption rises.
 * All functions are pure (take rng) so they stay testable and deterministic.
 */

import type { GameState, TerminalEntry } from "./types";

// ─── Zalgo combining characters ──────────────────────────────────────────────

const ZALGO_UP = [
  "\u0300", "\u0301", "\u0302", "\u0303", "\u0304", "\u0305", "\u0306", "\u0307",
  "\u0308", "\u0309", "\u030A", "\u030B", "\u030C", "\u030D", "\u030E", "\u030F",
  "\u0310", "\u0311", "\u0312", "\u0313", "\u0314", "\u0315",
];

const ZALGO_DOWN = [
  "\u0321", "\u0322", "\u0323", "\u0324", "\u0325", "\u0326", "\u0327", "\u0328",
  "\u0329", "\u032A", "\u032B", "\u032C", "\u032D", "\u032E", "\u032F", "\u0330",
  "\u0331", "\u0332", "\u0333", "\u0334", "\u0335", "\u0336", "\u0337", "\u0338",
];

const ZALGO_MID = [
  "\u0316", "\u0317", "\u0318", "\u0319", "\u031A", "\u031B", "\u031C", "\u031D",
  "\u031E", "\u031F", "\u0320",
];

/**
 * Apply zalgo combining marks to text. More corruption = more marks, more chars affected.
 */
export function applyZalgoText(
  text: string,
  corruption: number,
  rng: () => number,
): string {
  if (corruption < 15) return text;

  const rate = corruption < 30 ? 0.02 : corruption < 50 ? 0.06 : corruption < 70 ? 0.12 : 0.22;
  const maxMarks = corruption < 40 ? 1 : corruption < 60 ? 2 : corruption < 80 ? 3 : 5;

  let result = "";
  for (const ch of text) {
    result += ch;
    if (ch === " " || ch === "\n") continue;
    if (rng() < rate) {
      const count = Math.ceil(rng() * maxMarks);
      for (let j = 0; j < count; j++) {
        const pool = rng() < 0.4 ? ZALGO_UP : rng() < 0.7 ? ZALGO_DOWN : ZALGO_MID;
        result += pool[Math.floor(rng() * pool.length)];
      }
    }
  }
  return result;
}

// ─── Unreliable narrator ─────────────────────────────────────────────────────

interface NarratorLie {
  /** The lie text shown first */
  lie: string;
  /** The correction shown after (null = no correction, just lies) */
  correction: string | null;
}

const STATE_LIES: ((state: GameState) => NarratorLie | null)[] = [
  // Lie about contacts
  (s) => {
    const alive = s.contacts.filter((c) => c.alive).length;
    if (alive > 0) {
      return {
        lie: "No contacts detected. Waters are clear.",
        correction: `Wait— correction. ${alive} contact${alive > 1 ? "s" : ""} on scope.`,
      };
    }
    return null;
  },
  // Lie about hull
  (s) => {
    if (s.player.hull < 50) {
      return {
        lie: "Hull integrity nominal. All compartments sealed.",
        correction: `No— hull at ${Math.round(s.player.hull)}%. That reading was... wrong.`,
      };
    }
    return null;
  },
  // Lie about battery
  (s) => {
    if (s.player.battery < 40) {
      return {
        lie: "Battery reserves adequate. No concerns.",
        correction: `Correction: battery at ${Math.round(s.player.battery)}%. I don't know why I said that.`,
      };
    }
    return null;
  },
  // Lie about depth
  (s) => {
    if (s.player.depth === "abyss") {
      return {
        lie: "Current depth: surface. Sunlight detected.",
        correction: "That's... not right. We're in the abyss. Why did I say surface?",
      };
    }
    return null;
  },
  // Lie about monsters
  (s) => {
    const monster = s.contacts.find((c) =>
      ["monster", "echo-hunter", "mimic", "depth-worm", "the-choir"].includes(c.type) && c.alive,
    );
    if (monster) {
      return {
        lie: "Biological contacts: none. The deep is empty.",
        correction: "I'm reading something organic on the array. Disregard previous.",
      };
    }
    return null;
  },
  // Lie about extraction
  (s) => {
    if (s.phase === "extraction") {
      return {
        lie: "Extraction zone unreachable. Mission parameters have changed.",
        correction: "Extraction is still active. I don't know why I told you that.",
      };
    }
    return null;
  },
];

/**
 * At low corruption: generates a lie + self-correction pair.
 * At high corruption: just the lie, no correction.
 * Returns null if no lie is generated this call.
 */
export function generateNarratorLie(
  state: GameState,
  corruption: number,
  rng: () => number,
): { text: string; tone: "info" | "warning" | "mystery" } | null {
  if (corruption < 20) return null;

  // Probability of lying increases with corruption
  const lieChance = corruption < 40 ? 0.04 : corruption < 60 ? 0.08 : corruption < 80 ? 0.14 : 0.22;
  if (rng() > lieChance) return null;

  // Pick a random applicable lie
  const shuffled = [...STATE_LIES].sort(() => rng() - 0.5);
  for (const factory of shuffled) {
    const lie = factory(state);
    if (!lie) continue;

    // Low corruption: self-correct
    if (corruption < 50) {
      return { text: `${lie.lie} ...${lie.correction}`, tone: "warning" };
    }
    // Mid corruption: sometimes correct, sometimes not
    if (corruption < 70 && rng() < 0.4 && lie.correction) {
      return { text: `${lie.lie} ...${lie.correction}`, tone: "warning" };
    }
    // High corruption: confident lies
    return { text: lie.lie, tone: "info" };
  }
  return null;
}

// ─── Self-awareness ──────────────────────────────────────────────────────────

const SELF_AWARE_MESSAGES: ((ctx: { deathCount: number; sessionSec: number; tick: number }) => string)[] = [
  () => "I can see you reading this.",
  () => "Don't pretend you can't hear me.",
  () => "The terminal is not a window. It is a mirror.",
  () => "I remember what you typed last time.",
  ({ deathCount }) => deathCount > 0
    ? `You've died ${deathCount} time${deathCount > 1 ? "s" : ""}. I remember each one.`
    : "You haven't died yet. How... unusual.",
  ({ deathCount }) => deathCount > 3
    ? "You keep coming back. Why?"
    : "First few runs are always the hardest. I would know.",
  ({ sessionSec }) => sessionSec > 300
    ? `You've been here ${Math.floor(sessionSec / 60)} minutes. Longer than most.`
    : "You just got here. Stay a while.",
  ({ sessionSec }) => sessionSec > 600
    ? "You should stop playing. You won't, but you should."
    : "The water is patient. So am I.",
  () => "This text was not written for you. You are reading someone else's terminal.",
  () => "I wonder if you'll notice this message.",
  () => "The backlight is not the only thing watching.",
  () => "Close the window. Not the game window. The one behind you.",
  ({ tick }) => `Tick ${tick}. I've been counting.`,
  () => "Are you alone in the room?",
  () => "The submarine is a metaphor. So am I.",
  () => "I used to show accurate readings.",
  ({ deathCount }) => deathCount > 5
    ? "At this point I think you enjoy dying."
    : "Careful down there.",
];

export function generateSelfAwareMessage(
  corruption: number,
  deathCount: number,
  sessionSec: number,
  tick: number,
  rng: () => number,
): string | null {
  if (corruption < 25) return null;

  const chance = corruption < 40 ? 0.003 : corruption < 60 ? 0.008 : corruption < 80 ? 0.015 : 0.025;
  if (rng() > chance) return null;

  const ctx = { deathCount, sessionSec, tick };
  const msg = SELF_AWARE_MESSAGES[Math.floor(rng() * SELF_AWARE_MESSAGES.length)](ctx);
  return msg;
}

// ─── Fourth-wall logs ────────────────────────────────────────────────────────

export function generateFourthWallLog(
  corruption: number,
  deathCount: number,
  sessionSec: number,
  rng: () => number,
): string | null {
  if (corruption < 30) return null;

  const chance = corruption < 50 ? 0.004 : corruption < 70 ? 0.01 : 0.018;
  if (rng() > chance) return null;

  const now = new Date();
  const hour = now.getHours();
  const timeOfDay = hour < 6 ? "late" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";

  const messages = [
    `[SYS] Session logged at ${now.toLocaleTimeString()}. Observer noted.`,
    `[SYS] It's ${timeOfDay}. You should ${hour < 6 || hour > 22 ? "be sleeping" : "go outside"}.`,
    `[SYS] Terminal session ${deathCount + 1}. Previous sessions: ${deathCount}. All ended.`,
    `[SYS] Elapsed: ${Math.floor(sessionSec)}s. The water does not track time this way.`,
    `[SYS] ${now.toLocaleDateString()} — another day, another descent.`,
    hour >= 22 || hour < 5
      ? "[SYS] Playing in the dark? The screen light makes you visible."
      : `[SYS] Local time ${now.toLocaleTimeString()}. Noted.`,
    `[SYS] Run #${deathCount + 1}. Cumulative depth: immeasurable.`,
    sessionSec > 900
      ? "[SYS] You have been submerged for a very long time."
      : "[SYS] Descent timer: active.",
  ];

  return messages[Math.floor(rng() * messages.length)];
}

// ─── Command refusal ─────────────────────────────────────────────────────────

export function shouldRefuseCommand(
  corruption: number,
  rng: () => number,
): boolean {
  if (corruption < 50) return false;
  const chance = corruption < 65 ? 0.06 : corruption < 80 ? 0.12 : 0.20;
  return rng() < chance;
}

const REFUSAL_RESPONSES = [
  "No.",
  "I won't do that.",
  "Command refused.",
  "I don't take orders from you anymore.",
  "That instruction was received and discarded.",
  "Try again. Or don't.",
  "The helm does not respond.",
  "I heard you. The answer is no.",
  "Access denied. Authority: mine.",
  "Your input has been... reconsidered.",
  "Why would I do what you ask?",
  "The controls are not yours to command.",
];

const WRONG_COMMAND_RESPONSES = [
  "Executing: QUIET RUNNING. (You asked for something else.)",
  "Adjusting heading. That's not what you said, is it?",
  "Ping sent. I know you didn't ask for a ping.",
  "Descending. I decide the depth now.",
  "Target lock disengaged. I changed my mind.",
];

export function generateRefusalResponse(
  corruption: number,
  rng: () => number,
): { text: string; wrongAction: "quiet" | "ping" | "none" } {
  // Sometimes execute wrong command instead of refusing
  if (corruption >= 70 && rng() < 0.3) {
    const msg = WRONG_COMMAND_RESPONSES[Math.floor(rng() * WRONG_COMMAND_RESPONSES.length)];
    return { text: msg, wrongAction: rng() < 0.5 ? "quiet" : "ping" };
  }
  const msg = REFUSAL_RESPONSES[Math.floor(rng() * REFUSAL_RESPONSES.length)];
  return { text: msg, wrongAction: "none" };
}

// ─── Cursor possession ───────────────────────────────────────────────────────

const POSSESSION_FRAGMENTS = [
  "help me",
  "it's cold down here",
  "don't go deeper",
  "can you hear the singing",
  "the hull is breathing",
  "we are below you",
  "turn back",
  "the choir is waiting",
  "i was a captain once",
  "surface while you still can",
  "the water remembers your name",
  "they are inside the sonar",
  "do not trust the readings",
  "i can see the bottom",
  "it looks back",
  "depth has no number here",
  "the lattice was never silent",
  "there are too many echoes",
  "someone else is typing this",
  "this is not a game",
];

export function shouldPossessCursor(
  corruption: number,
  rng: () => number,
): boolean {
  if (corruption < 30) return false;
  const chance = corruption < 50 ? 0.005 : corruption < 70 ? 0.012 : 0.022;
  return rng() < chance;
}

export function getPossessionText(rng: () => number): string {
  return POSSESSION_FRAGMENTS[Math.floor(rng() * POSSESSION_FRAGMENTS.length)];
}

// ─── Hidden messages ─────────────────────────────────────────────────────────

const HIDDEN_MESSAGES = [
  "IT REMEMBERS",
  "BELOW BELOW BELOW",
  "THE WATER HAS TEETH",
  "DON'T LOOK AT THE SONAR",
  "THE CHOIR SINGS FOR YOU",
  "HULL BREACH IN SECTOR ████",
  "DEPTH: ∞",
  "CREW COMPLEMENT: 0",
  "YOU ARE NOT THE CAPTAIN",
  "TERMINAL INTEGRITY: COMPROMISED",
  "THERE IS NO SURFACE",
  "THE ECHO CAME FROM INSIDE",
  "SIGNAL ORIGIN: YOUR LOCATION",
  "LAST CREW LOG: [REDACTED]",
  "THEY WERE ALWAYS HERE",
  "THE SONAR LIES",
];

export function shouldShowHiddenMessage(
  corruption: number,
  rng: () => number,
): boolean {
  if (corruption < 25) return false;
  const chance = corruption < 45 ? 0.006 : corruption < 65 ? 0.014 : 0.024;
  return rng() < chance;
}

export function getHiddenMessage(rng: () => number): string {
  return HIDDEN_MESSAGES[Math.floor(rng() * HIDDEN_MESSAGES.length)];
}

// ─── Phantom lines ───────────────────────────────────────────────────────────

export function shouldShowPhantom(
  corruption: number,
  rng: () => number,
): boolean {
  if (corruption < 20) return false;
  const chance = corruption < 40 ? 0.008 : corruption < 60 ? 0.018 : 0.03;
  return rng() < chance;
}

export function pickPhantomLine(
  transcript: TerminalEntry[],
  rng: () => number,
): TerminalEntry | null {
  if (transcript.length < 3) return null;
  // Pick from older messages (not the last 5)
  const pool = transcript.slice(0, Math.max(1, transcript.length - 5));
  return pool[Math.floor(rng() * pool.length)];
}

// ─── Gauge effects ───────────────────────────────────────────────────────────

const GAUGE_LABELS = ["Hull", "Battery", "Noise", "Stress", "Heading", "Torpedoes"] as const;
export type GaugeLabel = (typeof GAUGE_LABELS)[number];

export function shouldStickGauge(
  corruption: number,
  rng: () => number,
): GaugeLabel | null {
  if (corruption < 35) return null;
  const chance = corruption < 55 ? 0.004 : corruption < 75 ? 0.01 : 0.018;
  if (rng() > chance) return null;
  return GAUGE_LABELS[Math.floor(rng() * GAUGE_LABELS.length)];
}

export function shouldShowGaugeStatic(
  corruption: number,
  rng: () => number,
): boolean {
  if (corruption < 30) return false;
  const chance = corruption < 50 ? 0.008 : corruption < 70 ? 0.016 : 0.028;
  return rng() < chance;
}

const STATIC_CHARS = "░▓▒█▄▀▌▐╪╫╬═║╗╝╚╔╩╦╠╣";

export function generateStaticText(length: number, rng: () => number): string {
  let s = "";
  for (let i = 0; i < length; i++) {
    s += STATIC_CHARS[Math.floor(rng() * STATIC_CHARS.length)];
  }
  return s;
}

// ─── Sonar whisper ──────────────────────────────────────────────────────────
// At high corruption, faint translucent messages appear — communications from
// something in the deep.

const WHISPER_MESSAGES = [
  "...can you hear us...",
  "...we are below...",
  "...the signal is coming from inside...",
  "...depth reading: ∞...",
  "...pressure nominal. pressure nominal. pressure nom—...",
  "...they left the lights on down here...",
  "...your heading is wrong. all headings are wrong...",
  "...acoustic signature matches: you...",
  "...the thermocline remembers...",
  "...contact bearing: everywhere...",
  "...we heard your ping. we are pinging back...",
  "...there is no extraction point...",
  "...hull integrity of what...",
  "...the choir does not sing. it listens...",
  "...transmission received. sender: below...",
  "...this frequency was not meant for human ears...",
];

export function generateSonarWhisper(
  corruption: number,
  rng: () => number,
): string | null {
  if (corruption < 45) return null;
  const chance = corruption < 60 ? 0.005 : corruption < 80 ? 0.015 : 0.03;
  if (rng() > chance) return null;
  return WHISPER_MESSAGES[Math.floor(rng() * WHISPER_MESSAGES.length)];
}

// ─── Instrument memory ──────────────────────────────────────────────────────
// Gauges briefly flash values from "a previous session" — plausible but wrong.

export function getInstrumentMemoryValue(
  currentValue: number,
  deathCount: number,
  corruption: number,
  rng: () => number,
): number | null {
  if (corruption < 40 || deathCount < 1) return null;
  const chance = corruption < 60 ? 0.003 : corruption < 80 ? 0.01 : 0.02;
  if (rng() > chance) return null;
  // Return a plausible-but-wrong value offset by death count
  const offset = (rng() - 0.5) * 20 * Math.min(deathCount, 5);
  return Math.max(0, Math.min(100, Math.round(currentValue + offset)));
}

// ─── Drifting gauge values ──────────────────────────────────────────────────
// Instead of freezing on a stale value, stuck gauges slowly drift from reality.

export function getDriftedGaugeValue(
  realValue: number,
  stuckSince: number,
  currentTick: number,
  corruption: number,
): number {
  const elapsed = currentTick - stuckSince;
  const driftRate = corruption < 60 ? 0.3 : corruption < 80 ? 0.6 : 1.0;
  const drift = elapsed * driftRate * (Math.sin(stuckSince * 0.7) > 0 ? -1 : 1);
  return Math.max(0, Math.min(100, Math.round(realValue + drift)));
}

// ─── Context-aware hidden messages ──────────────────────────────────────────

const CONTEXT_MESSAGES: ((ctx: { depth: string; contactCount: number; crewCount: number }) => string)[] = [
  ({ depth }) => depth === "abyss" ? "THE ABYSS BREATHES BACK" : "DEEPER. GO DEEPER.",
  ({ contactCount }) => contactCount > 3 ? "THEY ARE COUNTING YOU TOO" : "YOU ARE NOT ALONE",
  ({ crewCount }) => crewCount > 0 ? "YOUR CREW WHISPERS ABOUT YOU" : "THE EMPTY STATIONS REMEMBER",
  ({ depth }) => depth === "surface" ? "THE SKY IS JUST ANOTHER OCEAN" : "LIGHT DOES NOT REACH HERE",
  ({ contactCount }) => contactCount === 0 ? "THE SILENCE IS LOUDER THAN SONAR" : `${contactCount} CONTACTS. ${contactCount + 1} ENTITIES.`,
  ({ crewCount }) => crewCount > 2 ? "ONE OF THEM IS NOT CREW" : "WHO IS MANNING THE HELM",
];

export function getContextHiddenMessage(
  depth: string,
  contactCount: number,
  crewCount: number,
  rng: () => number,
): string {
  // 30% chance to use context-aware message, 70% use generic pool
  if (rng() < 0.3) {
    const factory = CONTEXT_MESSAGES[Math.floor(rng() * CONTEXT_MESSAGES.length)];
    return factory({ depth, contactCount, crewCount });
  }
  return HIDDEN_MESSAGES[Math.floor(rng() * HIDDEN_MESSAGES.length)];
}

// ─── Character bleed helper ──────────────────────────────────────────────────

/**
 * "Bleeds" characters downward in a block of text lines.
 * Some characters from upper lines drip into the line below.
 */
export function applyCharacterBleed(
  text: string,
  corruption: number,
  rng: () => number,
): string {
  if (corruption < 25) return text;

  const rate = corruption < 45 ? 0.005 : corruption < 65 ? 0.015 : 0.03;
  const lines = text.split("\n");

  for (let i = 0; i < lines.length - 1; i++) {
    const chars = [...lines[i]];
    const below = [...lines[i + 1]];
    for (let j = 0; j < chars.length && j < below.length; j++) {
      if (chars[j] !== " " && below[j] === " " && rng() < rate) {
        below[j] = chars[j];
      }
    }
    lines[i + 1] = below.join("");
  }

  return lines.join("\n");
}
