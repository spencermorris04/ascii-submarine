import type {
  GameState,
  RecallTrigger,
  TerminalEntry,
  TutorialCommandValidationResult,
  TutorialNudge,
  TutorialPerformance,
  TutorialProgress,
  TutorialSection,
  TutorialStep,
  TutorialStepOverride,
} from "./types";
import { getOrpheusLine } from "./tutorial-voice";

const PING_RANGE_UNITS = 88;
const TORPEDO_RANGE_UNITS = 72;
const DESTROYER_NOISE_THRESHOLD = 35;
const VERY_QUIET_NOISE = 15;
const GUIDED_TORPEDO_READY_PERCENT = 74;
const STANDARD_TORPEDO_READY_PERCENT = 88;

export const MAX_TUTORIAL_RETRIES = 3;
const EASY_SKILL_THRESHOLD = 0.42;
const HARD_SKILL_THRESHOLD = 0.72;
const STUCK_THRESHOLDS = [40, 70, 100];

let nextEntryId = 700000;

function makeTutorialEntry(
  tick: number,
  tone: TerminalEntry["tone"],
  text: string,
): TerminalEntry {
  return {
    id: `tutorial-${nextEntryId++}`,
    speaker: "terminal",
    text,
    tone,
    tick,
  };
}

function pushTutorialEntry(
  state: GameState,
  tone: TerminalEntry["tone"],
  text: string,
) {
  state.transcript.push(makeTutorialEntry(state.tick, tone, text));
}

function getFirstCrewName(state: GameState): string {
  const alive = state.crewRoster.members.find((member) => member.alive);
  return alive ? alive.name.split(" ")[0] : "Rivera";
}

function getCrewNameParts(state: GameState) {
  return state.crewRoster.members
    .filter((member) => member.alive)
    .map((member) => {
      const pieces = member.name.toLowerCase().split(/\s+/).filter(Boolean);
      return {
        displayName: member.name,
        candidates: [member.name.toLowerCase(), ...pieces],
      };
    });
}

function createPrefixFeedback(
  input: string,
  target: string,
  hint = "Keep going...",
): TutorialCommandValidationResult {
  const typed = input.trim();
  return {
    valid: false,
    hint,
    ghostText: target.slice(Math.min(typed.length, target.length)),
  };
}

function validateExpectedCommand(
  input: string,
  expected: string | string[],
): TutorialCommandValidationResult {
  const options = Array.isArray(expected) ? expected : [expected];
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();

  if (!trimmed) {
    return {
      valid: false,
      hint: "Type the command shown in the prompt.",
      ghostText: options[0],
    };
  }

  const exact = options.find((option) => option.toLowerCase() === lower);
  if (exact) {
    return { valid: true, ghostText: null };
  }

  const prefix = options.find((option) => option.toLowerCase().startsWith(lower));
  if (prefix) {
    return createPrefixFeedback(trimmed, prefix, "Keep going...");
  }

  return {
    valid: false,
    hint: `Try '${options[0]}'.`,
    ghostText: options[0],
  };
}

function validateCrewAssignCommand(
  input: string,
  state: GameState,
): TutorialCommandValidationResult {
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();
  const suggested = `assign ${getFirstCrewName(state)} sonar`;

  if (!trimmed) {
    return {
      valid: false,
      hint: "Start with 'assign'.",
      ghostText: suggested,
    };
  }

  if ("assign".startsWith(lower)) {
    return createPrefixFeedback(trimmed, "assign", "Keep going...");
  }

  if (!lower.startsWith("assign")) {
    if (lower.startsWith("set") || lower.startsWith("place") || lower.startsWith("crew")) {
      return {
        valid: false,
        hint: "Close. Try 'assign', not that verb.",
        ghostText: suggested,
      };
    }
    return {
      valid: false,
      hint: "Use 'assign [name] sonar'.",
      ghostText: suggested,
    };
  }

  const remainder = lower.slice("assign".length).trim();
  if (!remainder) {
    return {
      valid: false,
      hint: "Add a crew name, then the station.",
      ghostText: ` ${getFirstCrewName(state)} sonar`,
    };
  }

  const crewNames = getCrewNameParts(state);
  const matchedCrew = crewNames.find((name) =>
    name.candidates.some((candidate) => remainder.startsWith(candidate)),
  );

  if (!matchedCrew) {
    const prefixMatch = crewNames.find((name) =>
      name.candidates.some((candidate) => candidate.startsWith(remainder)),
    );
    if (prefixMatch) {
      return {
        valid: false,
        hint: "Keep going...",
        ghostText: ` ${prefixMatch.displayName.slice(remainder.length)} sonar`,
      };
    }
    return {
      valid: false,
      hint: "Use a crew name from the CREW roster.",
      ghostText: suggested,
    };
  }

  const afterName = matchedCrew.candidates
    .map((candidate) => remainder.slice(candidate.length).trim())
    .find((value) => value.length >= 0) ?? "";

  if (!afterName) {
    return {
      valid: false,
      hint: "Finish with the station. For this drill: sonar.",
      ghostText: " sonar",
    };
  }

  if ("sonar".startsWith(afterName)) {
    return {
      valid: false,
      hint: "Keep going...",
      ghostText: "sonar".slice(afterName.length),
    };
  }

  if (afterName !== "sonar") {
    return {
      valid: false,
      hint: "Assign them to sonar for this lesson.",
      ghostText: "sonar",
    };
  }

  return { valid: true, ghostText: null };
}

function getFailureReasonFromShot(state: GameState): string {
  const target = state.targetId
    ? state.contacts.find((contact) => contact.id === state.targetId)
    : state.contacts.find((contact) => contact.alive && contact.revealedTicks > 0 && contact.type !== "obstacle");
  if (!target) return "wrong-angle";

  const distance = Math.hypot(target.x - state.player.x, target.y - state.player.y);
  if (distance > TORPEDO_RANGE_UNITS * 0.72) {
    return "too-far";
  }

  const bearing = (Math.atan2(target.y - state.player.y, target.x - state.player.x) * 180) / Math.PI;
  const relative = ((bearing - state.player.heading + 540) % 360) - 180;
  if (Math.abs(relative) > 18 || state.lockSolution.weakestAxis === "bearing") {
    return "wrong-angle";
  }

  if (state.lockSolution.weakestAxis === "signature" || state.lockSolution.signature < 58) {
    return "weak-signature";
  }

  if (state.player.noise > DESTROYER_NOISE_THRESHOLD) {
    return "too-noisy";
  }

  return "wrong-angle";
}

function applyOverride(step: TutorialStep, override: TutorialStepOverride | undefined): TutorialStep {
  if (!override) return step;
  return {
    ...step,
    ...override,
  };
}

function getDifficultyTier(skillRating: number) {
  if (skillRating <= EASY_SKILL_THRESHOLD) return "easy";
  if (skillRating >= HARD_SKILL_THRESHOLD) return "hard";
  return "normal";
}

function getTutorialFireThreshold(state: GameState) {
  return state.loadoutMods.torpedoType === "guided"
    ? GUIDED_TORPEDO_READY_PERCENT
    : STANDARD_TORPEDO_READY_PERCENT;
}

function resolveTutorialStep(baseStep: TutorialStep, state: GameState): TutorialStep {
  const performance = state.tutorialProgress?.performance;
  if (!baseStep.difficultyScaling || !performance) {
    return baseStep;
  }

  const tier = getDifficultyTier(performance.skillRating);
  if (tier === "easy") {
    return applyOverride(baseStep, baseStep.difficultyScaling.easy);
  }
  if (tier === "hard") {
    return applyOverride(baseStep, baseStep.difficultyScaling.hard);
  }
  return baseStep;
}

function describeWhy(lines: string | string[] | undefined) {
  if (!lines) return [];
  return Array.isArray(lines) ? lines : [lines];
}

export const TUTORIAL_SKILLS = [
  { id: "ping", label: "Sonar Ping" },
  { id: "turn", label: "Steering" },
  { id: "speed-change", label: "Speed Control" },
  { id: "lock", label: "Target Lock" },
  { id: "fire", label: "Torpedo Fire" },
  { id: "depth-change", label: "Depth Change" },
  { id: "quiet", label: "Quiet Running" },
  { id: "terminal", label: "Terminal Commands" },
  { id: "crew-view", label: "Crew Roster" },
  { id: "crew-assign", label: "Crew Assignment" },
  { id: "evasion", label: "Destroyer Evasion" },
  { id: "extraction", label: "Extraction" },
] as const;

export const SECTION_LABELS: Record<TutorialSection, string> = {
  orientation: "ORIENTATION",
  movement: "MOVEMENT",
  combat: "COMBAT",
  stealth: "STEALTH",
  terminal: "TERMINAL OPS",
  crew: "CREW MANAGEMENT",
  evasion: "EVASION",
  extraction: "EXTRACTION",
};

export const GUIDED_STEPS: TutorialStep[] = [
  {
    id: "welcome",
    instruction: "Welcome aboard. Read your gauges - hull, battery, noise.",
    detail: [
      "Your vitals strip shows Hull, Batt, Noise, Stress, and Torps.",
      "These numbers decide whether you finish a patrol or become one.",
    ],
    highlightGauge: "Hull",
    section: "orientation",
    radarPrompt: { text: "READ YOUR GAUGES", subtext: "Hull, Battery, Noise — your lifeline", position: "top", style: "observe" },
    tacticalWhy: [
      "Hull at 0 ends the mission immediately.",
      "Battery powers movement and sensors. Noise above 35 starts making destroyers much easier to track you.",
    ],
    allowedActions: ["TICK"],
    completionCondition: () => true,
    autoAdvanceDelay: 5,
  },
  {
    id: "turn",
    instruction: "Turn your submarine with A and D keys.",
    detail: ["A turns left, D turns right. Your heading is shown on the radar."],
    highlightKeys: ["a", "d"],
    section: "movement",
    radarPrompt: { text: "PRESS A / D TO TURN", subtext: "Watch the compass needle move", position: "center", style: "action" },
    stuckHelp: [
      "Press the A key to turn left, or D to turn right.",
      "Look at your keyboard - A is turn left, D is turn right. Try either one.",
      "Just tap the A or D key once. That's all you need to do.",
    ],
    tacticalWhy: "A lock collapses if you swing the bow away from the target. Steering is fire control.",
    allowedActions: ["TURN"],
    completionCondition: (state) => state.player.heading !== 322,
  },
  {
    id: "speed-standard",
    instruction: "Press 2 for standard speed.",
    detail: [
      "Speed controls: 1 = silent, 2 = standard, 3 = flank.",
      "Higher speed buys time and distance, but it also buys noise.",
    ],
    highlightKeys: ["2"],
    section: "movement",
    radarPrompt: { text: "PRESS 2 — STANDARD SPEED", subtext: "Balanced speed and noise", position: "center", style: "action" },
    stuckHelp: [
      "The number keys control speed. Press 2 for standard speed.",
      "Find the 2 key on your keyboard. Press it once.",
    ],
    tacticalWhy: "Standard speed is your baseline transit setting. It is faster than silent without the battery burn of flank.",
    allowedActions: ["TURN", "SET_SPEED"],
    completionCondition: (state) => state.player.speed === "standard",
  },
  {
    id: "speed-silent",
    instruction: "Press 1 for silent speed - slower but quieter.",
    detail: [
      "Silent running conserves battery and lowers your signature.",
      "Watch Noise drop when you switch down.",
    ],
    highlightKeys: ["1"],
    highlightGauge: "Noise",
    section: "movement",
    radarPrompt: { text: "PRESS 1 — SILENT SPEED", subtext: "Slower but much quieter", position: "center", style: "action" },
    tacticalWhy: `Silent speed helps you stay below the destroyer danger band around ${DESTROYER_NOISE_THRESHOLD} noise.`,
    allowedActions: ["TURN", "SET_SPEED"],
    completionCondition: (state) => state.player.speed === "silent",
  },
  {
    id: "ping",
    instruction: "Press SPACE to send a sonar ping.",
    detail: [
      "Pings reveal contacts on radar, but they also announce your position.",
      "Use them to build the picture, then go quiet again.",
    ],
    highlightKeys: ["space"],
    section: "combat",
    radarPrompt: { text: "PRESS SPACE TO PING", subtext: "Reveals contacts — but reveals you too", position: "center", style: "action" },
    stuckHelp: [
      "Hit SPACE to send out a sonar ping.",
      "The long bar at the bottom of your keyboard. Press SPACE.",
    ],
    tacticalWhy: `A ping reveals contacts out to ${PING_RANGE_UNITS} units. Your torpedoes only reach ${TORPEDO_RANGE_UNITS}, so sonar tells you where to close.`,
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => state.behaviorProfile.pingsIssued >= 1,
  },
  {
    id: "read-contacts",
    instruction: "Contact detected on radar. Observe its position.",
    detail: [
      "Watch the radar display. Contacts appear after a ping.",
      "The symbol tells you what kind of contact you have painted.",
    ],
    highlightGauge: "radar",
    section: "combat",
    radarPrompt: { text: "CONTACT DETECTED", subtext: "A hostile submarine on your sonar", position: "top", style: "observe" },
    tacticalWhy: "A painted contact is the difference between hunting and guessing.",
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => state.contacts.some((contact) => contact.revealedTicks > 0 && contact.alive),
    autoAdvanceDelay: 4,
  },
  {
    id: "approach",
    instruction: "Navigate toward the contact. Get within torpedo range.",
    detail: [
      "Use A/D to steer toward the contact marker on radar.",
      `Torpedo range is ${TORPEDO_RANGE_UNITS} units - closer shots are cleaner shots.`,
    ],
    section: "combat",
    waypointTarget: "nearest-contact",
    radarPrompt: { text: "CLOSE THE DISTANCE", subtext: "Get within torpedo range (72u)", position: "center", style: "action" },
    radarArrow: { target: "nearest-contact", label: "TARGET" },
    stuckHelp: [
      "Turn with A/D to point toward the contact on radar, then use 2 to move.",
      "The radar marker is your target. Put it ahead of your bow.",
      "Steer so the contact marker sits above your center dot. Press 2 to close.",
    ],
    tacticalWhy: [
      `Locks build faster and torpedoes hit more reliably well inside ${TORPEDO_RANGE_UNITS} units.`,
      "Approach under control. Charging in only gives the target more chances to hear you.",
    ],
    difficultyScaling: {
      easy: {
        detail: [
          "Use A/D to steer toward the contact marker on radar.",
          "Get inside about 55 units before you fire. Closer range makes the lesson forgiving.",
        ],
      },
      hard: {
        detail: [
          "Use A/D to steer toward the contact marker on radar.",
          `You can shoot from ${TORPEDO_RANGE_UNITS} units, but a clean approach matters more than brute speed.`,
        ],
      },
    },
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => {
      const revealed = state.contacts.filter((contact) => contact.revealedTicks > 0 && contact.alive);
      if (revealed.length === 0) return false;
      const nearest = revealed.reduce((best, contact) => {
        const distance = Math.hypot(contact.x - state.player.x, contact.y - state.player.y);
        return distance < best.distance ? { contact, distance } : best;
      }, { contact: revealed[0], distance: Infinity });
      return nearest.distance < TORPEDO_RANGE_UNITS;
    },
  },
  {
    id: "lock",
    instruction: "Press L to begin targeting lock.",
    detail: [
      "Lock onto a contact to prepare the torpedo solution.",
      "Signature means contact clarity: a fresh ping and a steady bow-on track make it climb.",
      "If ORPHEUS says weak on signature, ping again or stop weaving and hold the target ahead.",
    ],
    highlightKeys: ["l"],
    section: "combat",
    radarPrompt: { text: "PRESS L TO LOCK TARGET", subtext: "Begin targeting solution on the contact", position: "center", style: "action" },
    stuckHelp: [
      "Press the L key to start a targeting lock.",
      "Find L on your keyboard and press it once.",
    ],
    tacticalWhy: [
      "No lock, no confidence. Fire control needs bearing, range, depth, and a stable signature before the shot is worth taking.",
      "Signature is not enemy awareness. It is how clear our own contact picture is.",
    ],
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET"],
    completionCondition: (state) => state.lockProgress > 0,
  },
  {
    id: "wait-lock",
    instruction: "Hold course. Keep the contact ahead while the lock builds.",
    detail: [
      "Do not swing the bow off target. Small corrections only.",
      "If signature is the weak axis, refresh the ping, then keep the target near dead ahead.",
      "You do not need a perfect 100%. Wait for fire control to declare the tube ready.",
    ],
    highlightGauge: "Torps",
    section: "combat",
    radarPrompt: { text: "HOLD COURSE — LOCK BUILDING", subtext: "Watch lock progress reach 100%", position: "bottom", style: "observe" },
    radarHighlight: { type: "gauge-callout", label: "LOCK %" },
    checkpoint: true,
    failureCondition: (previous, next) => {
      if (previous.lockProgress > 8 && next.lockProgress === 0 && next.targetId === null) {
        return "wrong-angle";
      }
      return null;
    },
    failureCoaching: {
      "wrong-angle": [
        "Keep the target near dead ahead. Wide turns bleed the solution dry.",
        "If signature keeps stalling, refresh the ping first, then hold the bow steady.",
      ],
    },
    tacticalWhy: [
      "Submarine locks build fastest when the target stays near the bow and inside the firing envelope.",
      "A fresh sonar return sharpens signature; a sloppy helm smears it back out.",
      "A broken lock costs time, and time is what turns hunters into prey.",
    ],
    difficultyScaling: {
      easy: {
        detail: [
          "Keep the contact in front of you. Small corrections only.",
          "If signature is lagging, ping once more and then let the solution settle.",
          "If the lock drops, line up again and let it rebuild.",
        ],
      },
      hard: {
        detail: [
          "Keep the contact in your forward arc. Resist the urge to over-correct.",
          "If signature is weak, refresh the return once and let clean helm work finish the solve.",
        ],
      },
    },
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET"],
    completionCondition: (state) => state.lockProgress >= getTutorialFireThreshold(state),
    autoAdvanceDelay: 2,
  },
  {
    id: "fire",
    instruction: "Fire control ready. Press F to fire.",
    detail: [
      "Fire when the ready cue appears.",
      "If ORPHEUS warns that signature is weak, do not mash F. Ping again or steady the target first.",
    ],
    highlightKeys: ["f"],
    section: "combat",
    radarPrompt: { text: "PRESS F — FIRE TORPEDO!", subtext: "Lock is complete. Take the shot.", position: "center", style: "action" },
    checkpoint: true,
    failureCondition: (previous, next) => {
      if (next.behaviorProfile.torpedoesFired > previous.behaviorProfile.torpedoesFired &&
          next.behaviorProfile.killCount === previous.behaviorProfile.killCount) {
        return getFailureReasonFromShot(previous);
      }
      return null;
    },
    failureCoaching: {
      "too-far": [
        "That shot was long. Close inside roughly 50 units before you commit the tube.",
      ],
      "wrong-angle": [
        "Bow farther onto the target next time. Let fire control solve a straight problem.",
      ],
      "weak-signature": [
        "The track was too soft. Refresh the contact with a ping, then hold the bow steady until fire control calls ready.",
      ],
      "too-noisy": [
        `You fired while noisy. Quiet the boat and keep your signature below about ${DESTROYER_NOISE_THRESHOLD} when you can.`,
      ],
    },
    stuckHelp: [
      "Press F to fire the torpedo now.",
      "The F key launches the torpedo. Fire while the lock is ready.",
    ],
    tacticalWhy: [
      `Inside ${TORPEDO_RANGE_UNITS} units with a full solution, a torpedo is reliable. Outside that envelope, it becomes optimism.`,
      "If signature is the weak axis, the tube is telling you the contact picture is fuzzy, not that the torpedo is broken.",
      "A clean first shot ends fights before the network can react.",
    ],
    difficultyScaling: {
      easy: {
        detail: ["Take the easy shot. Close range, bow on target, refresh the contact if needed, then fire."],
      },
      hard: {
        detail: ["Ready cue up. Commit the shot before the target slips the track, but do not force a weak-signature launch."],
      },
    },
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET", "FIRE"],
    completionCondition: (state) => state.behaviorProfile.torpedoesFired >= 1,
  },
  {
    id: "kill-confirmed",
    instruction: "Target destroyed. Well done, Captain.",
    detail: ["You've handled the shot. Now learn how to stay alive afterward."],
    section: "combat",
    radarPrompt: { text: "TARGET DESTROYED!", subtext: "Direct hit. Well done, Captain.", position: "center", style: "observe" },
    tacticalWhy: "Winning the engagement is only half the job. Extraction is where sloppy captains get found.",
    allowedActions: "all",
    completionCondition: (state) => state.objective.subsDestroyed >= 1 || state.objective.boatsDestroyed >= 1,
    autoAdvanceDelay: 4,
  },
  {
    id: "flank-speed",
    instruction: "Press 3 for flank speed - fast but loud.",
    detail: [
      "Flank is your maximum speed. It drains battery quickly and raises noise.",
      "Use it to close distance or flee, never to cruise.",
    ],
    highlightKeys: ["3"],
    section: "movement",
    radarPrompt: { text: "PRESS 3 — FLANK SPEED", subtext: "Maximum speed. Burns battery fast.", position: "center", style: "action" },
    stuckHelp: [
      "Press the 3 key for flank speed.",
      "Find 3 on the number row and press it once.",
    ],
    tacticalWhy: "Flank speed closes gaps and breaks contacts, but the noise and battery cost mean it is a sprint, not a jog.",
    allowedActions: "all",
    completionCondition: (state) => state.player.speed === "flank",
  },
  {
    id: "flank-speed-recover",
    instruction: "Good. Now press 1 to drop back to silent.",
    detail: ["Flank is loud. Return to silent speed before the noise draws attention."],
    highlightKeys: ["1"],
    section: "movement",
    radarPrompt: { text: "PRESS 1 — GO SILENT", subtext: "Cut the noise before you are heard", position: "center", style: "action" },
    allowedActions: "all",
    completionCondition: (state) => state.player.speed === "silent",
  },
  {
    id: "depth-down",
    instruction: "Press [ to dive deeper.",
    detail: [
      "Depth changes sonar performance and stealth.",
      "Going deeper costs maneuvering tempo but can break a shallow search.",
    ],
    highlightKeys: ["["],
    highlightGauge: "Batt",
    section: "stealth",
    radarPrompt: { text: "PRESS [ TO DIVE DEEPER", subtext: "Deeper = better sonar, more battery drain", position: "center", style: "action" },
    stuckHelp: [
      "Press the [ key to dive deeper. It is near the P key.",
      "Look right of the P key. [ changes depth.",
    ],
    tacticalWhy: "Crossing layers changes how sound carries. A destroyer searching shallow water has a harder time holding you down deep.",
    allowedActions: "all",
    completionCondition: (state) => {
      const depthOrder = ["surface", "periscope", "deep", "abyss"];
      return depthOrder.indexOf(state.player.depth) > depthOrder.indexOf("deep");
    },
  },
  {
    id: "depth-up",
    instruction: "Press ] to return to previous depth.",
    detail: ["You can move freely between depth bands. Each one trades stealth, speed, and detection."],
    highlightKeys: ["]"],
    section: "stealth",
    radarPrompt: { text: "PRESS ] TO ASCEND", subtext: "Return to previous depth", position: "center", style: "action" },
    tacticalWhy: "Depth control is not flavor. It is how you break solutions, dodge charges, and choose the terms of contact.",
    allowedActions: "all",
    completionCondition: (state) => state.player.depth === "deep",
  },
  {
    id: "passive-sonar",
    instruction: "Press P to toggle passive sonar.",
    detail: [
      "Passive sonar listens without emitting a ping.",
      "You stay hidden but detection range is shorter.",
    ],
    highlightKeys: ["p"],
    section: "stealth",
    radarPrompt: { text: "PRESS P — PASSIVE SONAR", subtext: "Listen without pinging. Harder to detect.", position: "center", style: "action" },
    stuckHelp: [
      "Press P to enable passive sonar.",
      "The P key toggles passive listening mode.",
    ],
    tacticalWhy: "Passive sonar lets you build a picture without announcing your position. Indispensable when hunters are close.",
    allowedActions: "all",
    completionCondition: (state) => state.player.passiveSonar === true,
  },
  {
    id: "quiet",
    instruction: "Press Q for quiet running.",
    detail: [
      "Quiet running slashes your signature for a short window.",
      "Use it when a hunter is already listening.",
    ],
    highlightKeys: ["q"],
    highlightGauge: "Noise",
    section: "stealth",
    radarPrompt: { text: "PRESS Q — QUIET RUNNING", subtext: "Cuts noise sharply for a few seconds", position: "center", style: "action" },
    stuckHelp: [
      "Press Q to activate quiet running. Watch your noise drop.",
      "The Q key dramatically cuts noise for a few seconds.",
    ],
    tacticalWhy: [
      `Quiet running helps pull your noise under the ${VERY_QUIET_NOISE} to ${DESTROYER_NOISE_THRESHOLD} danger band surface hunters care about most.`,
      "It will not save a bad approach forever, but it buys the seconds that matter.",
    ],
    allowedActions: "all",
    completionCondition: (state) => state.behaviorProfile.quietCommands >= 1,
  },
  {
    id: "deploy-decoy",
    instruction: "Press G to deploy a decoy.",
    detail: [
      "Decoys create a false contact that distracts enemy tracking.",
      "Limited supply, so use them when it counts.",
    ],
    highlightKeys: ["g"],
    section: "stealth",
    radarPrompt: { text: "PRESS G — DEPLOY DECOY", subtext: "Decoys distract enemy tracking", position: "center", style: "action" },
    stuckHelp: [
      "Press G to drop a decoy behind you.",
      "The G key deploys a decoy. Try it now.",
    ],
    tacticalWhy: "A decoy pulls a hunter's solution off you long enough to break contact or reposition.",
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:deployedDecoy"] === true || state.decoyCount < 2,
  },
  {
    id: "bottom-sit",
    instruction: "Press B to sit on the bottom.",
    detail: [
      "Bottom sitting stops all movement and cuts noise to zero.",
      "You cannot move or change depth while sitting.",
    ],
    highlightKeys: ["b"],
    section: "stealth",
    radarPrompt: { text: "PRESS B — BOTTOM SIT", subtext: "Zero noise, zero movement. Wait for threats to pass.", position: "center", style: "action" },
    stuckHelp: [
      "Press B to settle the boat on the seabed.",
      "The B key engages bottom sitting. Try it now.",
    ],
    tacticalWhy: "Bottom sitting makes you nearly invisible but completely immobile. Use it when running would get you killed.",
    allowedActions: "all",
    completionCondition: (state) => state.player.bottomSitting === true,
  },
  {
    id: "terminal-status",
    instruction: "Type 'status' in the terminal and press Enter.",
    detail: [
      "The terminal accepts typed commands.",
      "For this lesson, use the exact vocabulary ORPHEUS is teaching you.",
    ],
    ghostText: "status",
    expectedCommand: "status",
    commandValidator: (input) => validateExpectedCommand(input, "status"),
    section: "terminal",
    radarPrompt: { text: "TYPE 'status' + ENTER", subtext: "Use the terminal below for intel queries", position: "bottom", style: "action" },
    stuckHelp: [
      "Click the input field at the bottom and type 'status', then press Enter.",
      "Type s-t-a-t-u-s in the terminal, then press Enter.",
    ],
    tacticalWhy: "The terminal is faster than hunting buttons when things get messy. 'status' gives you a compact systems picture on demand.",
    difficultyScaling: {
      easy: {
        detail: [
          "Type the exact word 'status'.",
          "This is the command vocabulary lesson, not a guessing game.",
        ],
      },
      hard: {
        detail: ["Type 'status'. Learn the terminal words now and the rest of the interface gets faster."],
      },
    },
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:usedTerminal"] === true,
  },
  {
    id: "terminal-crew",
    instruction: "Type 'crew' to open the crew roster.",
    detail: ["Your crew provides station bonuses. Let's see who is aboard."],
    ghostText: "crew",
    expectedCommand: "crew",
    commandValidator: (input) => validateExpectedCommand(input, "crew"),
    section: "crew",
    radarPrompt: { text: "TYPE 'crew' + ENTER", subtext: "Open the crew roster panel", position: "bottom", style: "action" },
    stuckHelp: ["Type the word 'crew' in the terminal and press Enter."],
    tacticalWhy: "An unassigned crew wastes the boat's best modifiers. Sonar, weapons, helm, and reactor all improve when staffed.",
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:viewedCrew"] === true,
  },
  {
    id: "crew-assign",
    instruction: "Assign a crew member to sonar.",
    detail: [
      "Crew at stations provide efficiency bonuses.",
      "For this drill, use 'assign [name] sonar'.",
    ],
    ghostText: (state) => `assign ${getFirstCrewName(state)} sonar`,
    expectedCommand: ["assign"],
    commandValidator: validateCrewAssignCommand,
    section: "crew",
    radarPrompt: { text: "ASSIGN CREW TO SONAR", subtext: "Type 'assign [name] sonar'", position: "bottom", style: "action" },
    stuckHelp: [
      "Type 'assign' followed by a crew member name and 'sonar'.",
      "Use the exact command pattern in the placeholder text.",
    ],
    tacticalWhy: `Sonar staffing makes detection stronger. The faster you build a picture, the less often you need noisy active pings.`,
    difficultyScaling: {
      easy: {
        detail: [
          "Use 'assign [name] sonar'.",
          "Any living crew member works for this lesson as long as sonar is the station.",
        ],
      },
      hard: {
        detail: ["Assign a crew member to sonar. Learn the syntax, then start using it mid-mission."],
      },
    },
    allowedActions: "all",
    completionCondition: (state) => state.crewRoster.members.some((member) => member.station !== null),
  },
  {
    id: "knuckle-turn",
    instruction: "Press K for a knuckle turn.",
    detail: [
      "A knuckle turn creates a noise cloud behind you that confuses enemy tracking.",
      "Use it to break a lock when you are being chased.",
    ],
    highlightKeys: ["k"],
    section: "evasion",
    radarPrompt: { text: "PRESS K — KNUCKLE TURN", subtext: "Sharp turn creating noise cloud. Breaks enemy lock.", position: "center", style: "action" },
    stuckHelp: [
      "Press K to execute a knuckle turn.",
      "The K key performs a sharp turn and creates a noise cloud.",
    ],
    tacticalWhy: "A knuckle leaves a turbulent wake that masks your new heading. Hunters lose their track in the noise.",
    allowedActions: "all",
    completionCondition: (state) => state.knuckles.length > 0 || state.sessionFlags["tutorial:knuckleTurn"] === true,
  },
  {
    id: "emergency-blow",
    instruction: "Press E for emergency blow.",
    detail: [
      "Emergency blow is a rapid ascent to the surface.",
      "Extremely loud but can save your life when nothing else will.",
    ],
    highlightKeys: ["e"],
    section: "evasion",
    radarPrompt: { text: "PRESS E — EMERGENCY BLOW", subtext: "Rapid ascent. Last resort — extremely loud.", position: "center", style: "warning" },
    stuckHelp: [
      "Press E to trigger an emergency blow.",
      "The E key performs a rapid emergency ascent.",
    ],
    tacticalWhy: "Emergency blow trades all stealth for immediate depth change. Use it only when staying deep means dying.",
    allowedActions: "all",
    completionCondition: (state) => state.player.emergencyBlowTicks > 0 || state.player.depth === "surface",
  },
  {
    id: "stealth-test",
    instruction: "Destroyer detected. Go silent (1) and quiet (Q) to evade.",
    detail: [
      "Reduce your noise and survive the pass.",
      "If you take avoidable damage, ORPHEUS will reset the drill.",
    ],
    highlightKeys: ["1", "q"],
    section: "evasion",
    radarPrompt: { text: "DESTROYER DETECTED — EVADE!", subtext: "Go silent (1) and quiet (Q). Do NOT engage.", position: "top", style: "warning" },
    checkpoint: true,
    failureCondition: (previous, next) => {
      if (next.player.hull < previous.player.hull) {
        return next.player.noise > DESTROYER_NOISE_THRESHOLD ? "too-noisy" : "avoidable-damage";
      }
      return null;
    },
    failureCoaching: {
      "too-noisy": [
        `You stayed loud enough to be tracked. Get to silent speed and keep noise under ${DESTROYER_NOISE_THRESHOLD}.`,
      ],
      "avoidable-damage": [
        "Depth charges punish hesitation. Go quiet early, not after the splash.",
      ],
    },
    stuckHelp: [
      "Press 1 for silent speed, then Q for quiet running. Stay hidden.",
      "You need both silent speed (1) and quiet running (Q). Do both.",
      "Press 1, then Q, then wait. Do not turn back toward the destroyer.",
    ],
    tacticalWhy: [
      "Destroyers build confidence quickly off noise, pings, and shallow depth.",
      "If you stay quiet and deep, their solution decays instead of tightening.",
    ],
    difficultyScaling: {
      easy: {
        detail: [
          "Reduce your noise and survive for a short pass.",
          "This version of the drill gives you more time before the destroyer closes.",
        ],
        completionCondition: (state) => {
          const progress = state.tutorialProgress;
          return !!progress && progress.stuckTicks >= 18;
        },
      },
      hard: {
        detail: [
          "Reduce your noise and survive the pass.",
          "Expect the destroyer to press harder if you have been cruising through the lesson.",
        ],
        completionCondition: (state) => {
          const progress = state.tutorialProgress;
          return !!progress && progress.stuckTicks >= 32;
        },
      },
    },
    allowedActions: "all",
    completionCondition: (state) => {
      const progress = state.tutorialProgress;
      return !!progress && progress.stuckTicks >= 25;
    },
  },
  {
    id: "extraction",
    instruction: "Objectives complete. Navigate to the extraction marker.",
    detail: [
      "The green arrow on the edge of radar points to extraction.",
      "Bring the boat home to finish the tutorial cleanly.",
    ],
    waypointTarget: "extraction",
    section: "extraction",
    radarPrompt: { text: "NAVIGATE TO EXTRACTION", subtext: "Head to the marked point on radar", position: "center", style: "action" },
    radarArrow: { target: "extraction", label: "EXTRACT" },
    stuckHelp: [
      "Look for the green arrow on radar and steer toward it.",
      "The EXT marker shows where to go. Use A/D and speed 2.",
    ],
    tacticalWhy: "A perfect attack still fails the mission if you cannot leave the area before the network settles on you.",
    allowedActions: "all",
    completionCondition: (state) => state.phase === "extraction" || state.phase === "complete",
  },
  {
    id: "complete",
    instruction: "Mission complete. Outstanding work, Captain.",
    detail: [],
    section: "extraction",
    radarPrompt: { text: "MISSION COMPLETE", subtext: "Outstanding work, Captain.", position: "center", style: "observe" },
    tacticalWhy: "Training ends here. The next patrol will not wait for you to be ready.",
    allowedActions: "all",
    completionCondition: (state) => state.phase === "complete",
  },
];

export const SUPERVISED_NUDGES: TutorialNudge[] = [
  {
    id: "nudge-ping",
    flag: "nudge:ping",
    tickThreshold: 20,
    condition: (state) => state.behaviorProfile.pingsIssued === 0 && state.tick >= 20,
    message: ["Press SPACE to send a sonar ping. It is how you see."],
    escalation: [
      ["You still have not pinged. Use SPACE - sonar is your eyes down here."],
      ["Press SPACE now. Without sonar, you are navigating blind."],
    ],
    priority: 10,
  },
  {
    id: "nudge-speed",
    flag: "nudge:speed",
    tickThreshold: 30,
    condition: (state) =>
      state.behaviorProfile.ticksAtSilent === 0 &&
      state.behaviorProfile.ticksAtFlank === 0 &&
      state.tick >= 30,
    message: ["Keys 1, 2, 3 control speed. Try 2 for standard."],
    escalation: [
      ["Speed control is critical. Press 2 for standard, or 3 for flank."],
      ["Your speed has not changed. Press 2 on the number row now."],
    ],
    priority: 9,
  },
  {
    id: "nudge-lock",
    flag: "nudge:lock",
    tickThreshold: 15,
    condition: (state) => {
      const hasVisible = state.contacts.some((contact) => contact.revealedTicks > 0 && contact.alive);
      return hasVisible && state.lockProgress === 0 && state.targetId === null;
    },
    message: ["A contact is painted. Press L to begin targeting."],
    escalation: [
      ["That contact will not sink itself. Press L to lock, then F to fire."],
      [`Targeting procedure: get within ${TORPEDO_RANGE_UNITS} units, press L, hold course, then fire.`],
    ],
    priority: 8,
  },
  {
    id: "nudge-fire",
    flag: "nudge:fire",
    tickThreshold: 10,
    condition: (state) => state.lockProgress >= 100 && state.behaviorProfile.torpedoesFired === 0,
    message: ["Solution complete. Press F to fire."],
    escalation: [["The solution is solid. Press F before the target slips the lock."]],
    priority: 10,
  },
  {
    id: "nudge-quiet",
    flag: "nudge:quiet",
    tickThreshold: 20,
    condition: (state) => state.player.noise > 40 && state.behaviorProfile.quietCommands === 0,
    message: ["Your noise is high. Press Q for quiet running."],
    escalation: [
      ["Noise at this level will attract every destroyer nearby. Press Q."],
      ["Q engages quiet running. Use it before the hunter gets a clean solution."],
    ],
    priority: 6,
  },
  {
    id: "nudge-depth",
    flag: "nudge:depth",
    tickThreshold: 60,
    condition: (state) => state.player.depth === "deep" && state.depthTransitionTicks > 60,
    message: ["Try [ and ] to change depth. Depth affects sonar and stealth."],
    escalation: [["Depth is not cosmetic. Change layers to break a search."]],
    priority: 5,
  },
  {
    id: "nudge-terminal",
    flag: "nudge:terminal",
    tickThreshold: 80,
    condition: (state) => state.tick >= 80 && !state.sessionFlags["tutorial:usedTerminal"],
    message: ["The terminal accepts typed commands. Try 'status'."],
    escalation: [
      ["Click the input field at the bottom and type 'status', then press Enter."],
      ["Type s-t-a-t-u-s in the terminal, then press Enter."],
    ],
    priority: 4,
  },
  {
    id: "nudge-crew",
    flag: "nudge:crew",
    tickThreshold: 100,
    condition: (state) =>
      state.tick >= 100 &&
      state.crewRoster.members.length > 0 &&
      !state.crewRoster.members.some((member) => member.station !== null),
    message: ["Type 'crew' to review your roster, then assign someone."],
    escalation: [["Use 'assign [name] sonar' to staff a station."]],
    priority: 3,
  },
  {
    id: "nudge-hull-danger",
    flag: "nudge:hull-danger",
    tickThreshold: 5,
    condition: (state) => state.player.hull < 50 && state.player.speed !== "silent" && state.player.quietTicks === 0,
    message: ["Hull damage critical - go quiet and change depth to evade."],
    priority: 10,
  },
  {
    id: "nudge-battery-low",
    flag: "nudge:battery-low",
    tickThreshold: 5,
    condition: (state) => state.player.battery < 30 && state.player.speed !== "silent",
    message: ["Battery low - switch to silent speed (1) to conserve."],
    priority: 9,
  },
  {
    id: "nudge-extraction",
    flag: "nudge:extraction",
    tickThreshold: 20,
    condition: (state) => state.phase === "extraction",
    message: ["Head toward the extraction point shown on radar."],
    escalation: [["The green EXT arrow on radar shows the way out."]],
    priority: 7,
  },
  {
    id: "nudge-destroyer",
    flag: "nudge:destroyer",
    tickThreshold: 3,
    condition: (state) =>
      state.contacts.some(
        (contact) =>
          contact.type === "destroyer" &&
          contact.alive &&
          Math.hypot(contact.x - state.player.x, contact.y - state.player.y) < 40,
      ) &&
      state.player.speed !== "silent" &&
      state.player.quietTicks === 0,
    message: ["Destroyer nearby - go silent and use quiet running."],
    priority: 10,
  },
  {
    id: "nudge-torpedo-range",
    flag: "nudge:torpedo-range",
    tickThreshold: 10,
    condition: (state) =>
      state.behaviorProfile.torpedoesFired > 0 &&
      state.behaviorProfile.killCount === 0 &&
      state.tick > 50,
    message: ["Get closer before firing. Shorter-range shots are cleaner."],
    priority: 6,
  },
  {
    id: "nudge-depth-charges",
    flag: "nudge:depth-charges",
    tickThreshold: 1,
    condition: (state) => state.depthCharges.some((charge) => !charge.exploded && charge.targetDepth === state.player.depth),
    message: ["Depth charges incoming. Change depth with [ or ] right now."],
    priority: 10,
  },
  {
    id: "nudge-decoy",
    flag: "nudge:decoy",
    tickThreshold: 10,
    condition: (state) =>
      state.contacts.some((contact) => contact.alive && contact.aiState === "track") &&
      state.decoyCount > 0 &&
      !state.sessionFlags["usedDecoy"],
    message: ["Press G to deploy a decoy and pull hunters off your line."],
    priority: 7,
  },
];

export const RECALL_TRIGGERS: RecallTrigger[] = [
  {
    id: "destroyer-contact",
    flag: "recall:destroyer-contact",
    condition: (state) => state.contacts.some((contact) => contact.type === "destroyer" && contact.alive),
    message: "Remember: 1 for silent speed, Q for quiet running, [ to change depth.",
  },
  {
    id: "battery-low",
    flag: "recall:battery-low",
    condition: (state) => state.player.battery <= 30,
    message: "Silent speed conserves battery. Save flank for emergencies.",
  },
  {
    id: "incoming-torpedo",
    flag: "recall:incoming-torpedo",
    condition: (state) => state.incomingTorpedoes.some((torpedo) => !torpedo.exploded),
    message: "Incoming torpedo: break the solution with depth and silence.",
  },
  {
    id: "depth-charge",
    flag: "recall:depth-charge",
    condition: (state) => state.depthCharges.some((charge) => !charge.exploded),
    message: "Depth charges care about your current layer. Move before they settle.",
  },
  {
    id: "high-noise",
    flag: "recall:high-noise",
    condition: (state) => state.player.noise >= 45,
    message: "High noise feeds the hunt. Quiet the boat before you ping again.",
  },
  {
    id: "target-lock",
    flag: "recall:target-lock",
    condition: (state) => state.lockProgress > 0 && state.lockProgress < 100,
    message: "Steady helm. Locks hate dramatic steering.",
  },
  {
    id: "fire-ready",
    flag: "recall:fire-ready",
    condition: (state) => state.lockProgress >= 100,
    message: "Full lock. Clean shot. Take it before the target slips.",
  },
  {
    id: "first-damage",
    flag: "recall:first-damage",
    condition: (state) => state.player.hull < 85,
    message: "Hull only moves one direction in a mission. Break contact early.",
  },
  {
    id: "terminal-opening",
    flag: "recall:terminal-opening",
    condition: (state) => state.sessionFlags["tutorial:usedTerminal"] === true,
    message: "Terminal shortcuts are faster than hunting buttons under pressure.",
  },
  {
    id: "crew-unassigned",
    flag: "recall:crew-unassigned",
    condition: (state) =>
      state.crewRoster.members.length > 0 &&
      !state.crewRoster.members.some((member) => member.station !== null),
    message: "Crew stations matter. 'crew' then 'assign [name] sonar' is still worth the seconds.",
  },
  {
    id: "surface-risk",
    flag: "recall:surface-risk",
    condition: (state) => state.player.depth === "surface" || state.player.depth === "periscope",
    message: "Shallow water makes you easy to find. Dive if a hunter is near.",
  },
  {
    id: "extraction-phase",
    flag: "recall:extraction-phase",
    condition: (state) => state.phase === "extraction",
    message: "Mission is not over until you reach extraction. Bring the hull home.",
  },
];

const SORTED_NUDGES = [...SUPERVISED_NUDGES].sort((left, right) => right.priority - left.priority);

export function createTutorialPerformance(
  overrides: Partial<TutorialPerformance> = {},
): TutorialPerformance {
  const performance: TutorialPerformance = {
    stepsCompleted: 0,
    avgCompletionTicks: 0,
    retriesTotal: 0,
    damagesTaken: 0,
    missedShots: 0,
    skillRating: 0.5,
    ...overrides,
  };
  performance.skillRating = computeSkillRating(performance);
  return performance;
}

export function computeSkillRating(performance: TutorialPerformance) {
  const completionScore =
    performance.stepsCompleted === 0
      ? 0.5
      : Math.max(0, 1 - performance.avgCompletionTicks / 70);
  const retryScore = Math.max(0, 1 - performance.retriesTotal / Math.max(1, performance.stepsCompleted * 2));
  const damageScore = Math.max(0, 1 - performance.damagesTaken / 35);
  const shotScore = Math.max(0, 1 - performance.missedShots / Math.max(1, performance.stepsCompleted));
  const rating =
    completionScore * 0.35 +
    retryScore * 0.25 +
    damageScore * 0.2 +
    shotScore * 0.2;
  return Math.max(0.2, Math.min(0.95, Number(rating.toFixed(2))));
}

function refreshSkillRating(progress: TutorialProgress) {
  progress.performance.skillRating = computeSkillRating(progress.performance);
}

function cloneCheckpointSnapshot(state: GameState): GameState {
  const snapshot = structuredClone(state) as GameState;
  if (snapshot.tutorialProgress) {
    snapshot.tutorialProgress.checkpointSnapshot = null;
    snapshot.tutorialProgress.latestToast = null;
    snapshot.tutorialProgress.commandFeedback = null;
    snapshot.tutorialProgress.commandFeedbackTick = 0;
  }
  return snapshot;
}

function setTutorialToast(
  state: GameState,
  kind: "nudge" | "recall" | "retry" | "validation",
  lines: string[],
) {
  if (!state.tutorialProgress) return;
  state.tutorialProgress.latestToast = {
    kind,
    lines,
    tick: state.tick,
  };
  state.tutorialProgress.nudgeTick = state.tick;
}

function captureCheckpointIfNeeded(state: GameState, step: TutorialStep | null) {
  const progress = state.tutorialProgress;
  if (!progress) return;
  if (!step?.checkpoint) {
    progress.checkpointSnapshot = null;
    progress.checkpointStepId = null;
    return;
  }

  progress.checkpointSnapshot = cloneCheckpointSnapshot(state);
  progress.checkpointStepId = step.id;
}

function coachingForFailure(step: TutorialStep, reason: string) {
  const specific = step.failureCoaching?.[reason];
  if (specific && specific.length > 0) {
    return specific;
  }

  if (reason === "too-far") {
    return [`Close the range. Inside ${Math.round(TORPEDO_RANGE_UNITS * 0.7)} units is kinder to fire control.`];
  }
  if (reason === "too-noisy") {
    return [`Quiet the boat first. Keep noise under about ${DESTROYER_NOISE_THRESHOLD} when hunters are near.`];
  }
  if (reason === "avoidable-damage") {
    return ["Go early. Waiting for the perfect moment is how depth charges win."];
  }
  return ["Keep the target ahead, trust the sequence, and let the boat stay orderly."];
}

function retryFromCheckpoint(state: GameState, step: TutorialStep, reason: string): boolean {
  const currentProgress = state.tutorialProgress;
  const snapshot = currentProgress?.checkpointSnapshot;
  if (!currentProgress || !snapshot) {
    return false;
  }

  const retriesByStep = { ...(currentProgress.retriesByStep ?? {}) };
  const retriesForStep = (retriesByStep[step.id] ?? 0) + 1;
  retriesByStep[step.id] = retriesForStep;

  const restored = structuredClone(snapshot) as GameState;
  const restoredProgress = restored.tutorialProgress ?? createGuidedProgress(currentProgress.performance);
  restored.tutorialProgress = restoredProgress;
  restoredProgress.performance = {
    ...currentProgress.performance,
    retriesTotal: currentProgress.performance.retriesTotal + 1,
  };
  refreshSkillRating(restoredProgress);
  restoredProgress.retryCount = retriesForStep;
  restoredProgress.retriesByStep = retriesByStep;
  restoredProgress.lastFailureReason = reason;
  restoredProgress.skipAvailable = retriesForStep >= MAX_TUTORIAL_RETRIES;
  restoredProgress.stepCompletedTick = null;
  restoredProgress.commandFeedback = null;
  restoredProgress.commandFeedbackTick = 0;
  restoredProgress.blockedAction = null;
  restoredProgress.blockedAtTick = 0;
  restoredProgress.lastAcceptedCommand = null;
  captureCheckpointIfNeeded(restored, step);

  Object.assign(state, restored);

  const voice = getOrpheusLine("stepFailed", {
    seed: state.seed,
    tick: state.tick,
    retryCount: retriesForStep,
    skillRating: state.tutorialProgress?.performance.skillRating,
    currentSection: step.section ?? null,
    completedSections: state.tutorialProgress?.completedSections,
    reason,
  });
  const coaching = coachingForFailure(step, reason);
  const skipLine = state.tutorialProgress?.skipAvailable
    ? "If you want to move on, type 'skip' or use the skip control."
    : null;
  const lines = [voice, ...coaching, ...(skipLine ? [skipLine] : [])];
  for (const line of lines) {
    pushTutorialEntry(state, "warning", `ORPHEUS: ${line}`);
  }
  setTutorialToast(state, "retry", lines);
  return true;
}

export function createGuidedProgress(
  performance = createTutorialPerformance(),
): TutorialProgress {
  return {
    mode: "guided",
    currentStepIndex: 0,
    stepCompletedTick: null,
    stepEnteredTick: 0,
    nudgeTick: 0,
    completedStepIds: [],
    stuckTicks: 0,
    lastActionTick: 0,
    blockedAction: null,
    blockedAtTick: 0,
    completedSections: [],
    celebratingSection: null,
    celebrationTick: 0,
    demonstratedSkills: {},
    nudgeEscalation: {},
    performance,
    checkpointSnapshot: null,
    checkpointStepId: null,
    retryCount: 0,
    retriesByStep: {},
    lastFailureReason: null,
    skipAvailable: false,
    lastAcceptedCommand: null,
    commandFeedback: null,
    commandFeedbackTick: 0,
    latestToast: null,
  };
}

export function createSupervisedProgress(
  performance = createTutorialPerformance(),
): TutorialProgress {
  return {
    mode: "supervised",
    currentStepIndex: 0,
    stepCompletedTick: null,
    stepEnteredTick: 0,
    nudgeTick: 0,
    completedStepIds: [],
    stuckTicks: 0,
    lastActionTick: 0,
    blockedAction: null,
    blockedAtTick: 0,
    completedSections: [],
    celebratingSection: null,
    celebrationTick: 0,
    demonstratedSkills: {},
    nudgeEscalation: {},
    performance,
    checkpointSnapshot: null,
    checkpointStepId: null,
    retryCount: 0,
    retriesByStep: {},
    lastFailureReason: null,
    skipAvailable: false,
    lastAcceptedCommand: null,
    commandFeedback: null,
    commandFeedbackTick: 0,
    latestToast: null,
  };
}

export function getCurrentStep(state: GameState): TutorialStep | null {
  if (!state.tutorialProgress || state.tutorialProgress.mode !== "guided") return null;
  const step = GUIDED_STEPS[state.tutorialProgress.currentStepIndex];
  return step ? resolveTutorialStep(step, state) : null;
}

export function getCurrentTacticalWhy(state: GameState): string[] {
  return describeWhy(getCurrentStep(state)?.tacticalWhy);
}

export function getGhostText(state: GameState): string | null {
  const feedbackGhost = state.tutorialProgress?.commandFeedback?.ghostText;
  if (feedbackGhost) {
    return feedbackGhost;
  }
  const step = getCurrentStep(state);
  if (!step?.ghostText) return null;
  return typeof step.ghostText === "function" ? step.ghostText(state) : step.ghostText;
}

export function getLiveCommandFeedback(
  state: GameState,
  input: string,
): TutorialCommandValidationResult | null {
  const step = getCurrentStep(state);
  if (!step || (!step.expectedCommand && !step.commandValidator)) {
    return null;
  }
  if (step.commandValidator) {
    return step.commandValidator(input, state);
  }
  return validateExpectedCommand(input, step.expectedCommand!);
}

export function isActionAllowed(step: TutorialStep, actionType: string): boolean {
  if (step.allowedActions === "all") return true;
  if (["NO_OP", "TICK", "SET_MUTED", "SET_VIEW", "TERMINAL_INPUT", "TUTORIAL_SKIP_STEP"].includes(actionType)) {
    return true;
  }
  return (step.allowedActions as string[]).includes(actionType);
}

export function getCorrectKeys(state: GameState): string[] {
  return getCurrentStep(state)?.highlightKeys ?? [];
}

export function trackDemonstratedSkills(state: GameState): void {
  const progress = state.tutorialProgress;
  if (!progress) return;
  progress.demonstratedSkills ??= {};
  const skills = progress.demonstratedSkills;
  const behavior = state.behaviorProfile;

  if (behavior.pingsIssued > 0) skills.ping = true;
  if (state.player.heading !== 322) skills.turn = true;
  if (behavior.ticksAtSilent > 0 || behavior.ticksAtFlank > 0) skills["speed-change"] = true;
  if (state.lockProgress > 0 || behavior.torpedoesFired > 0) skills.lock = true;
  if (behavior.torpedoesFired > 0) skills.fire = true;
  if (state.depthTransitionTicks > 0) skills["depth-change"] = true;
  if (behavior.quietCommands > 0) skills.quiet = true;
  if (state.sessionFlags["tutorial:usedTerminal"]) skills.terminal = true;
  if (state.sessionFlags["tutorial:viewedCrew"]) skills["crew-view"] = true;
  if (state.crewRoster.members.some((member) => member.station !== null)) skills["crew-assign"] = true;
  if (progress.completedStepIds.includes("stealth-test")) skills.evasion = true;
  if (state.phase === "extraction" || state.phase === "complete") skills.extraction = true;
}

export function buildSkillsChecklist(state: GameState): { skill: string; demonstrated: boolean }[] {
  const demonstrated = state.tutorialProgress?.demonstratedSkills ?? {};
  return TUTORIAL_SKILLS.map((skill) => ({
    skill: skill.label,
    demonstrated: demonstrated[skill.id] === true,
  }));
}

function recordStepCompletion(state: GameState) {
  const progress = state.tutorialProgress;
  if (!progress) return;
  const elapsed = Math.max(1, state.tick - progress.stepEnteredTick);
  const previousSteps = progress.performance.stepsCompleted;
  const nextSteps = previousSteps + 1;
  progress.performance.avgCompletionTicks =
    previousSteps === 0
      ? elapsed
      : ((progress.performance.avgCompletionTicks * previousSteps) + elapsed) / nextSteps;
  progress.performance.stepsCompleted = nextSteps;
  refreshSkillRating(progress);
}

export function recordTutorialTransition(previousState: GameState, state: GameState) {
  const progress = state.tutorialProgress;
  if (!progress) return;

  const hullLoss = Math.max(0, previousState.player.hull - state.player.hull);
  if (hullLoss > 0) {
    progress.performance.damagesTaken += hullLoss;
  }

  const firedMore = state.behaviorProfile.torpedoesFired > previousState.behaviorProfile.torpedoesFired;
  const noKillGain = state.behaviorProfile.killCount === previousState.behaviorProfile.killCount;
  if (firedMore && noKillGain) {
    progress.performance.missedShots += state.behaviorProfile.torpedoesFired - previousState.behaviorProfile.torpedoesFired;
  }

  refreshSkillRating(progress);
}

function clearCelebration(state: GameState) {
  const progress = state.tutorialProgress;
  if (!progress?.celebratingSection || !progress.celebrationTick) return;
  if (state.tick - progress.celebrationTick >= 8) {
    progress.celebratingSection = null;
  }
}

function checkSectionMilestone(state: GameState, completedStep: TutorialStep, nextStep: TutorialStep | null) {
  const progress = state.tutorialProgress;
  if (!progress || !completedStep.section) return;

  progress.completedSections ??= [];
  if (nextStep?.section === completedStep.section || progress.completedSections.includes(completedStep.section)) {
    return;
  }

  progress.completedSections.push(completedStep.section);
  progress.celebratingSection = completedStep.section;
  progress.celebrationTick = state.tick;

  pushTutorialEntry(state, "info", `[${SECTION_LABELS[completedStep.section]} TRAINING COMPLETE]`);
  pushTutorialEntry(
    state,
    "info",
    `ORPHEUS: ${getOrpheusLine("sectionComplete", {
      seed: state.seed,
      tick: state.tick,
      skillRating: progress.performance.skillRating,
      currentSection: completedStep.section,
      completedSections: progress.completedSections,
    })}`,
  );
}

function announceStep(state: GameState, step: TutorialStep | null) {
  if (!step) return;
  pushTutorialEntry(state, "info", `ORPHEUS: ${step.instruction}`);
  for (const line of step.detail) {
    pushTutorialEntry(state, "info", line);
  }
}

function advanceGuidedStep(state: GameState, skipped = false) {
  const progress = state.tutorialProgress;
  const step = getCurrentStep(state);
  if (!progress || !step) return;

  if (!progress.completedStepIds.includes(step.id)) {
    progress.completedStepIds.push(step.id);
  }

  if (!skipped) {
    recordStepCompletion(state);
    pushTutorialEntry(
      state,
      "info",
      `ORPHEUS: ${getOrpheusLine("stepComplete", {
        seed: state.seed,
        tick: state.tick,
        retryCount: progress.retryCount,
        skillRating: progress.performance.skillRating,
        currentSection: step.section ?? null,
        completedSections: progress.completedSections,
      })}`,
    );
  }

  const nextStep = GUIDED_STEPS[progress.currentStepIndex + 1]
    ? resolveTutorialStep(GUIDED_STEPS[progress.currentStepIndex + 1], state)
    : null;
  checkSectionMilestone(state, step, nextStep);

  progress.currentStepIndex += 1;
  progress.stepCompletedTick = null;
  progress.stepEnteredTick = state.tick;
  progress.stuckTicks = 0;
  progress.retryCount = 0;
  progress.skipAvailable = false;
  progress.lastFailureReason = null;
  progress.commandFeedback = null;
  progress.commandFeedbackTick = 0;
  progress.blockedAction = null;
  progress.blockedAtTick = 0;
  progress.lastAcceptedCommand = null;
  captureCheckpointIfNeeded(state, nextStep);
  announceStep(state, nextStep);
}

export function skipCurrentTutorialStep(state: GameState): boolean {
  const progress = state.tutorialProgress;
  if (!progress || progress.mode !== "guided" || !progress.skipAvailable) {
    return false;
  }

  pushTutorialEntry(state, "warning", "ORPHEUS: Skipping this drill. We are not making a habit of it.");
  advanceGuidedStep(state, true);
  return true;
}

export function maybeRetryTutorialStep(previousState: GameState, state: GameState): boolean {
  const progress = state.tutorialProgress;
  const step = getCurrentStep(state);
  if (!progress || progress.mode !== "guided" || !step?.failureCondition) {
    return false;
  }
  if (!progress.checkpointSnapshot || progress.checkpointStepId !== step.id) {
    return false;
  }

  const reason = step.failureCondition(previousState, state);
  if (!reason) return false;
  return retryFromCheckpoint(state, step, reason);
}

export function checkSupervisedNudges(state: GameState): { entries: TerminalEntry[]; flags: string[] } {
  const progress = state.tutorialProgress;
  const entries: TerminalEntry[] = [];
  const flags: string[] = [];

  if (!progress) return { entries, flags };
  progress.nudgeEscalation ??= {};

  for (const nudge of SORTED_NUDGES) {
    if (!nudge.condition(state)) continue;

    const alreadyFired = !!state.sessionFlags[nudge.flag];
    const voice = getOrpheusLine("nudge", {
      seed: state.seed,
      tick: state.tick,
      skillRating: progress.performance.skillRating,
    });

    if (alreadyFired) {
      if (!nudge.escalation || nudge.escalation.length === 0) continue;
      const lastTick = progress.nudgeEscalation[`${nudge.id}:tick`] ?? 0;
      if (state.tick - lastTick < 25) continue;

      const fireCount = progress.nudgeEscalation[nudge.id] ?? 1;
      const escalationIndex = Math.min(fireCount - 1, nudge.escalation.length - 1);
      const escalation = nudge.escalation[escalationIndex];
      if (!escalation) continue;

      entries.push(makeTutorialEntry(state.tick, "warning", `ORPHEUS: ${voice}`));
      for (const line of escalation) {
        entries.push(makeTutorialEntry(state.tick, "warning", `ORPHEUS: ${line}`));
      }
      progress.nudgeEscalation[nudge.id] = fireCount + 1;
      progress.nudgeEscalation[`${nudge.id}:tick`] = state.tick;
      setTutorialToast(state, "nudge", [voice, ...escalation]);
      break;
    }

    entries.push(makeTutorialEntry(state.tick, "info", `ORPHEUS: ${voice}`));
    for (const line of nudge.message) {
      entries.push(makeTutorialEntry(state.tick, "info", `ORPHEUS: ${line}`));
    }
    flags.push(nudge.flag);
    progress.nudgeEscalation[nudge.id] = 1;
    progress.nudgeEscalation[`${nudge.id}:tick`] = state.tick;
    setTutorialToast(state, "nudge", [voice, ...nudge.message]);
    break;
  }

  return { entries, flags };
}

export function checkRecallTriggers(state: GameState): { entries: TerminalEntry[]; flags: string[] } {
  const progress = state.tutorialProgress;
  const entries: TerminalEntry[] = [];
  const flags: string[] = [];

  if (!progress || state.sessionFlags.tutorialMode) {
    return { entries, flags };
  }
  if (!state.sessionFlags["tutorial:recallEnabled"]) {
    return { entries, flags };
  }

  for (const trigger of RECALL_TRIGGERS) {
    if (state.sessionFlags[trigger.flag]) continue;
    if (!trigger.condition(state)) continue;

    const voice = getOrpheusLine("recall", {
      seed: state.seed,
      tick: state.tick,
      skillRating: progress.performance.skillRating,
    });
    const lines = [voice, trigger.message];
    flags.push(trigger.flag);
    entries.push(makeTutorialEntry(state.tick, "info", `ORPHEUS: ${trigger.message}`));
    setTutorialToast(state, "recall", lines);
    break;
  }

  return { entries, flags };
}

export function advanceTutorialProgress(state: GameState, previousState?: GameState): void {
  const progress = state.tutorialProgress;
  if (!progress) return;

  trackDemonstratedSkills(state);
  clearCelebration(state);

  if (progress.commandFeedback && progress.commandFeedbackTick && state.tick - progress.commandFeedbackTick > 12) {
    progress.commandFeedback = null;
    progress.commandFeedbackTick = 0;
  }

  if (progress.mode === "guided") {
    const step = getCurrentStep(state);
    if (!step) return;

    if (previousState && maybeRetryTutorialStep(previousState, state)) {
      return;
    }

    if (step.minTick && state.tick < step.minTick) return;

    if (step.completionCondition(state)) {
      if (progress.stepCompletedTick === null) {
        progress.stepCompletedTick = state.tick;
      }
      const delay = step.autoAdvanceDelay ?? 0;
      if (state.tick - progress.stepCompletedTick >= delay) {
        advanceGuidedStep(state);
      }
      return;
    }

    progress.stuckTicks += 1;

    if (step.stuckHelp && step.stuckHelp.length > 0) {
      const thresholdIndex = STUCK_THRESHOLDS.indexOf(progress.stuckTicks);
      if (thresholdIndex >= 0 && step.stuckHelp[thresholdIndex]) {
        const voice = getOrpheusLine("stuck", {
          seed: state.seed,
          tick: state.tick,
          retryCount: progress.retryCount,
          skillRating: progress.performance.skillRating,
          currentSection: step.section ?? null,
          completedSections: progress.completedSections,
        });
        pushTutorialEntry(state, "warning", `ORPHEUS: ${voice}`);
        pushTutorialEntry(state, "warning", `ORPHEUS: ${step.stuckHelp[thresholdIndex]}`);
      }
    } else if (progress.stuckTicks > 0 && progress.stuckTicks % 30 === 0) {
      pushTutorialEntry(state, "info", `ORPHEUS: ${step.instruction}`);
    }
    return;
  }

  if (state.sessionFlags.tutorialMode && state.tick % 4 === 0) {
    const nudgeResult = checkSupervisedNudges(state);
    for (const entry of nudgeResult.entries) {
      state.transcript.push(entry);
    }
    for (const flag of nudgeResult.flags) {
      state.sessionFlags[flag] = true;
    }
  }

  if (state.tick % 4 === 0) {
    const recallResult = checkRecallTriggers(state);
    for (const entry of recallResult.entries) {
      state.transcript.push(entry);
    }
    for (const flag of recallResult.flags) {
      state.sessionFlags[flag] = true;
    }
  }
}
