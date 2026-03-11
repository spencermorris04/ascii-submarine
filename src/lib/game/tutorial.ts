/**
 * Tutorial hint system — pure functions that check game state during TICK
 * and return coaching transcript entries when the player seems stuck or
 * hasn't tried key mechanics yet.
 *
 * Only active when sessionFlags.tutorialMode === true.
 */

import type { GameState, TerminalEntry } from "./types";

// ─── Hint schedule ──────────────────────────────────────────────────────────
// Each hint fires once (tracked via sessionFlags) when its condition is met.

interface TutorialHint {
  id: string;
  /** Minimum tick before this hint can fire */
  minTick: number;
  /** Session flag that suppresses this hint (set after firing) */
  flag: string;
  /** Return true if the hint should fire right now */
  condition: (state: GameState) => boolean;
  /** The ORPHEUS coaching message */
  lines: string[];
}

// Map from tutorial hint flags to scenario beat flags that cover the same lesson.
// If the scenario beat already fired, skip the fallback hint.
const BEAT_SUPERSEDES: Record<string, string> = {
  "tutorial:hintPing": "scenario:tutorialPingPrompt",
  "tutorial:hintContact": "scenario:tutorialFirstPing",
  "tutorial:hintLock": "scenario:tutorialFirstPing",
  "tutorial:hintFire": "scenario:tutorialLockComplete",
  "tutorial:hintExtraction": "scenario:tutorialExtraction",
};

const HINTS: TutorialHint[] = [
  // ── Early movement coaching ────────────────────────────────────────────
  {
    id: "hint-ping",
    minTick: 16,  // Raised from 8 — scenario beat fires at tick 8 first
    flag: "tutorial:hintPing",
    condition: (s) => s.behaviorProfile.pingsIssued === 0,
    lines: [
      "ORPHEUS: Press SPACE to send a sonar ping. It reveals contacts on radar — but it also tells them where you are.",
      "Ping is your most important tool. Use it, but not recklessly.",
    ],
  },
  {
    id: "hint-speed",
    minTick: 20,
    flag: "tutorial:hintSpeed",
    condition: (s) =>
      s.behaviorProfile.ticksAtSilent === 0 && s.player.speed === "standard",
    lines: [
      "ORPHEUS: Press 1 for silent speed — it cuts noise and saves battery. Press 3 for flank when you need to close or flee.",
      "Speed 2 (standard) is the default. Experiment with the others.",
    ],
  },
  // ── First contact coaching ─────────────────────────────────────────────
  {
    id: "hint-contact-spotted",
    minTick: 5,
    flag: "tutorial:hintContact",
    condition: (s) => {
      const visible = s.contacts.filter((c) => c.alive && c.revealedTicks > 0 && c.type !== "obstacle");
      return visible.length > 0 && !s.targetId;
    },
    lines: [
      "ORPHEUS: Contact on sonar. Press L to begin targeting lock. Once locked, press F to fire a torpedo.",
      "Get within torpedo range first — your weapons can't reach across the whole map.",
    ],
  },
  {
    id: "hint-lock",
    minTick: 25,
    flag: "tutorial:hintLock",
    condition: (s) =>
      s.behaviorProfile.pingsIssued >= 1 &&
      s.behaviorProfile.torpedoesFired === 0 &&
      !s.targetId &&
      s.contacts.some((c) => c.alive && c.revealedTicks > 0 && c.type !== "obstacle"),
    lines: [
      "ORPHEUS: You've pinged but haven't locked a target yet. Press L to start a targeting solution on the nearest contact.",
      "The lock takes a few seconds to build. Stay in range and keep the contact revealed.",
    ],
  },
  {
    id: "hint-fire",
    minTick: 30,
    flag: "tutorial:hintFire",
    condition: (s) => s.lockProgress >= 100 && s.behaviorProfile.torpedoesFired === 0,
    lines: [
      "ORPHEUS: Lock complete. Press F to fire! The torpedo will track to the last known position.",
    ],
  },
  // ── Quiet running ─────────────────────────────────────────────────────
  {
    id: "hint-quiet",
    minTick: 40,
    flag: "tutorial:hintQuiet",
    condition: (s) =>
      s.behaviorProfile.quietCommands === 0 &&
      s.player.noise > 30,
    lines: [
      "ORPHEUS: Your noise level is high. Press Q to activate quiet running — it sharply drops your noise for a few seconds.",
      "Use quiet running when you hear an enemy searching for you, or before an approach.",
    ],
  },
  // ── Depth management ──────────────────────────────────────────────────
  {
    id: "hint-depth",
    minTick: 50,
    flag: "tutorial:hintDepth",
    condition: (s) =>
      s.depthTransitionTicks === 0 && s.tick > 50 && s.player.depth === "deep",
    lines: [
      "ORPHEUS: You've stayed at the same depth the whole patrol. Try [ to go shallower or ] to go deeper.",
      "Depth affects sonar range, battery drain, and whether enemies can see you. Deep is good for sonar; surface exposes you visually.",
    ],
  },
  // ── First kill — extraction coaching ──────────────────────────────────
  {
    id: "hint-extraction",
    minTick: 10,
    flag: "tutorial:hintExtraction",
    condition: (s) =>
      s.objective.subsDestroyed >= s.objective.requiredSubs &&
      s.objective.boatsDestroyed >= s.objective.requiredBoats &&
      s.phase === "extraction",
    lines: [
      "ORPHEUS: All targets down. Head to the extraction point — it's marked on your radar.",
      "Get within range of the extraction marker to complete the mission. Watch your battery on the way out.",
    ],
  },
  // ── Battery warning ───────────────────────────────────────────────────
  {
    id: "hint-battery",
    minTick: 30,
    flag: "tutorial:hintBattery",
    condition: (s) => s.player.battery < 40 && s.player.battery > 15,
    lines: [
      "ORPHEUS: Battery below 40%. Switch to silent speed (1) to conserve power. If battery hits zero, the mission fails.",
    ],
  },
  // ── Hull damage coaching ──────────────────────────────────────────────
  {
    id: "hint-hull",
    minTick: 10,
    flag: "tutorial:hintHull",
    condition: (s) => s.player.hull < 70 && s.player.hull > 30,
    lines: [
      "ORPHEUS: Hull damage sustained. Change depth or go quiet to break contact. There is no way to repair hull during a mission.",
    ],
  },
];

// ─── Public API ──────────────────────────────────────────────────────────────

let nextEntryId = 900000;

function makeHintEntry(tick: number, text: string): TerminalEntry {
  return {
    id: `tutorial-${nextEntryId++}`,
    speaker: "terminal",
    text,
    tone: "info",
    tick,
  };
}

/**
 * Check tutorial hints against current state. Returns new transcript entries
 * and session flag names to set (to prevent re-firing).
 *
 * Pure function — caller is responsible for merging results into state.
 */
export function checkTutorialHints(
  state: GameState,
): { entries: TerminalEntry[]; flags: string[] } {
  if (!state.sessionFlags.tutorialMode) {
    return { entries: [], flags: [] };
  }

  const entries: TerminalEntry[] = [];
  const flags: string[] = [];

  for (const hint of HINTS) {
    if (state.tick < hint.minTick) continue;
    if (state.sessionFlags[hint.flag]) continue;
    // Skip if the corresponding scenario beat already fired
    const beatFlag = BEAT_SUPERSEDES[hint.flag];
    if (beatFlag && state.sessionFlags[beatFlag]) continue;
    if (!hint.condition(state)) continue;

    for (const line of hint.lines) {
      entries.push(makeHintEntry(state.tick, line));
    }
    flags.push(hint.flag);

    // Only fire one hint per tick to avoid flooding
    break;
  }

  return { entries, flags };
}
