import type { GameState, TutorialStep, TutorialNudge, TutorialProgress, TutorialSection, TerminalEntry } from "./types";

// ─── Tutorial Skills (for debrief checklist) ────────────────────────────────────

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

// ─── Section labels for milestone celebrations ──────────────────────────────────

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

// ─── Helper: get first crew member name ─────────────────────────────────────────

function getFirstCrewName(state: GameState): string {
  const alive = state.crewRoster.members.find((m) => m.alive);
  return alive ? alive.name.split(" ")[0] : "Rivera";
}

// ─── Guided Steps (Mission 1) ──────────────────────────────────────────────────

export const GUIDED_STEPS: TutorialStep[] = [
  {
    id: "welcome",
    instruction: "Welcome aboard. Read your gauges — hull, battery, noise.",
    detail: ["Your vitals strip shows Hull, Battery, Noise, Stress, and Torpedoes.", "These are your lifeline. Keep an eye on them."],
    highlightGauge: "Hull",
    section: "orientation",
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
    stuckHelp: [
      "Press the A key to turn left, or D to turn right.",
      "Look at your keyboard — A is turn left, D is turn right. Try either one.",
      "Just tap the A or D key once. That's all you need to do.",
    ],
    allowedActions: ["TURN"],
    completionCondition: (state) => state.player.heading !== 322,
  },
  {
    id: "speed-standard",
    instruction: "Press 2 for standard speed.",
    detail: ["Speed controls: 1 = silent, 2 = standard, 3 = flank.", "Higher speed = more noise but faster movement."],
    highlightKeys: ["2"],
    section: "movement",
    stuckHelp: [
      "The number keys control speed. Press 2 for standard speed.",
      "Find the 2 key on your keyboard (top row). Press it once.",
    ],
    allowedActions: ["TURN", "SET_SPEED"],
    completionCondition: (state) => state.player.speed === "standard",
  },
  {
    id: "speed-silent",
    instruction: "Press 1 for silent speed — slower but quieter.",
    detail: ["Silent running conserves battery and makes you harder to detect.", "Watch your Noise gauge drop when you switch to silent."],
    highlightKeys: ["1"],
    highlightGauge: "Noise",
    section: "movement",
    allowedActions: ["TURN", "SET_SPEED"],
    completionCondition: (state) => state.player.speed === "silent",
  },
  {
    id: "ping",
    instruction: "Press SPACE to send a sonar ping.",
    detail: ["Pings reveal contacts on radar, but also broadcast your position.", "Use them wisely — enemies can hear your pings too."],
    highlightKeys: ["space"],
    section: "combat",
    stuckHelp: [
      "Hit your SPACE bar to send out a sonar ping.",
      "The big wide bar at the bottom of your keyboard — press SPACE.",
    ],
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => state.behaviorProfile.pingsIssued >= 1,
  },
  {
    id: "read-contacts",
    instruction: "Contact detected on radar. Observe its position.",
    detail: ["Watch the radar display. Contacts appear as symbols after a ping.", "The label shows what type of contact it is."],
    highlightGauge: "radar",
    section: "combat",
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => state.contacts.some((c) => c.revealedTicks > 0 && c.alive),
    autoAdvanceDelay: 4,
  },
  {
    id: "approach",
    instruction: "Navigate toward the contact. Get within torpedo range (72 units).",
    detail: ["Use A/D to steer toward the contact marker on radar.", "Torpedo range is 72 units — get close for a reliable shot."],
    section: "combat",
    waypointTarget: "nearest-contact",
    stuckHelp: [
      "Turn with A/D to point toward the contact on your radar, then increase speed with 2.",
      "The small marker on radar is your target. Turn your sub to face it. Use 2 for speed.",
      "Steer so the contact marker is above your center dot on radar. Press 2 to move faster.",
    ],
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => {
      const revealed = state.contacts.filter((c) => c.revealedTicks > 0 && c.alive);
      if (revealed.length === 0) return false;
      const nearest = revealed.reduce((best, c) => {
        const d = Math.hypot(c.x - state.player.x, c.y - state.player.y);
        return d < best.d ? { c, d } : best;
      }, { c: revealed[0], d: Infinity });
      return nearest.d < 72;
    },
  },
  {
    id: "lock",
    instruction: "Press L to begin targeting lock.",
    detail: ["Lock onto a contact to prepare your torpedoes.", "You must keep the target in your forward arc while the lock builds."],
    highlightKeys: ["l"],
    section: "combat",
    stuckHelp: [
      "Press the L key to start building a targeting lock.",
      "Find L on your keyboard and press it. This initiates the targeting computer.",
    ],
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET"],
    completionCondition: (state) => state.lockProgress > 0,
  },
  {
    id: "wait-lock",
    instruction: "Hold course — lock building... Watch the progress.",
    detail: ["Keep the contact in your forward arc. Don't turn too far away.", "The lock will reach 100% when ready — watch the Fire button."],
    highlightGauge: "Torps",
    section: "combat",
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET"],
    completionCondition: (state) => state.lockProgress >= 100,
    autoAdvanceDelay: 2,
  },
  {
    id: "fire",
    instruction: "Lock complete! Press F to fire torpedo!",
    detail: ["Fire when lock is solid for maximum accuracy."],
    highlightKeys: ["f"],
    section: "combat",
    stuckHelp: [
      "Press F to fire your torpedo now!",
      "The F key fires a torpedo. Press it while you have a lock.",
    ],
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET", "FIRE"],
    completionCondition: (state) => state.behaviorProfile.torpedoesFired >= 1,
  },
  {
    id: "kill-confirmed",
    instruction: "Target destroyed! Well done, Captain.",
    detail: ["You've completed your first kill. Now learn to survive."],
    section: "combat",
    allowedActions: "all",
    completionCondition: (state) => state.objective.subsDestroyed >= 1 || state.objective.boatsDestroyed >= 1,
    autoAdvanceDelay: 4,
  },
  {
    id: "depth-down",
    instruction: "Press [ to dive deeper.",
    detail: ["Depth affects sonar performance and stealth.", "Deeper = better sonar, but uses more battery at abyss depths."],
    highlightKeys: ["["],
    highlightGauge: "Batt",
    section: "stealth",
    stuckHelp: [
      "Press the [ key (left bracket) to change depth. It's near the P key.",
      "Look to the right of the P key — the [ bracket key makes you dive deeper.",
    ],
    allowedActions: "all",
    completionCondition: (state) => {
      const depthOrder = ["surface", "periscope", "deep", "abyss"];
      return depthOrder.indexOf(state.player.depth) > depthOrder.indexOf("deep");
    },
  },
  {
    id: "depth-up",
    instruction: "Press ] to return to previous depth.",
    detail: ["You can move freely between depth bands. Each has trade-offs."],
    highlightKeys: ["]"],
    section: "stealth",
    allowedActions: "all",
    completionCondition: (state) => state.player.depth === "deep",
  },
  {
    id: "quiet",
    instruction: "Press Q for quiet running — reduces noise signature.",
    detail: ["Quiet running temporarily silences your sub for several seconds.", "Essential when enemies are hunting you — it can save your life."],
    highlightKeys: ["q"],
    highlightGauge: "Noise",
    section: "stealth",
    stuckHelp: [
      "Press Q to activate quiet running. Watch your noise level drop.",
      "The Q key activates quiet mode. It dramatically cuts your noise output.",
    ],
    allowedActions: "all",
    completionCondition: (state) => state.behaviorProfile.quietCommands >= 1,
  },
  {
    id: "terminal-status",
    instruction: "Type 'status' in the terminal input and press Enter.",
    detail: ["The terminal at the bottom accepts typed commands.", "Click the input field or just start typing."],
    ghostText: "status",
    section: "terminal",
    stuckHelp: [
      "Click the terminal input (the > prompt at the bottom) and type the word 'status', then press Enter.",
      "Type s-t-a-t-u-s into the text field at the bottom of the screen, then hit Enter.",
    ],
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:usedTerminal"] === true,
  },
  {
    id: "terminal-crew",
    instruction: "Type 'crew' to see your crew roster.",
    detail: ["Your crew provides station bonuses. Let's see who's aboard."],
    ghostText: "crew",
    section: "crew",
    stuckHelp: [
      "Type the word 'crew' in the terminal and press Enter.",
    ],
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:viewedCrew"] === true,
  },
  {
    id: "crew-assign",
    instruction: "Assign a crew member to sonar.",
    detail: ["Crew at stations provide efficiency bonuses. Sonar improves ping range."],
    ghostText: (state) => `assign ${getFirstCrewName(state)} sonar`,
    section: "crew",
    stuckHelp: [
      "Type 'assign' followed by a crew member name and 'sonar'. Check 'crew' to see names.",
      "Try the exact command shown in the input field placeholder text.",
    ],
    allowedActions: "all",
    completionCondition: (state) => state.crewRoster.members.some((m) => m.station !== null),
  },
  {
    id: "stealth-test",
    instruction: "WARNING: Destroyer detected! Go silent (1) and quiet (Q) to evade.",
    detail: ["Destroyers are deadly. Reduce noise to avoid detection.", "Survive for 25 ticks to pass this test."],
    highlightKeys: ["1", "q"],
    section: "evasion",
    stuckHelp: [
      "Press 1 for silent speed, then Q for quiet running. Stay hidden.",
      "You need to be both at silent speed (1) AND use quiet running (Q). Do both.",
      "Press 1, then press Q. Then wait. Avoid turning toward the destroyer.",
    ],
    allowedActions: "all",
    completionCondition: (state) => {
      if (!state.tutorialProgress) return false;
      return state.tutorialProgress.stuckTicks >= 25;
    },
  },
  {
    id: "extraction",
    instruction: "Objectives complete. Navigate to the extraction marker on radar.",
    detail: ["The green arrow on the edge of radar points to extraction.", "Head toward it to complete the mission."],
    waypointTarget: "extraction",
    section: "extraction",
    stuckHelp: [
      "Look for the green arrow at the edge of the radar. Turn your sub to face that direction.",
      "The green EXT arrow on radar shows where to go. Steer toward it with A/D, use speed 2.",
    ],
    allowedActions: "all",
    completionCondition: (state) => state.phase === "extraction" || state.phase === "complete",
  },
  {
    id: "complete",
    instruction: "Mission complete. Outstanding work, Captain.",
    detail: [],
    section: "extraction",
    allowedActions: "all",
    completionCondition: (state) => state.phase === "complete",
  },
];

// ─── Supervised Nudges (Mission 2) ──────────────────────────────────────────────

export const SUPERVISED_NUDGES: TutorialNudge[] = [
  {
    id: "nudge-ping",
    flag: "nudge:ping",
    tickThreshold: 20,
    condition: (state) => state.behaviorProfile.pingsIssued === 0 && state.tick >= 20,
    message: ["ORPHEUS: Try pressing SPACE to send a sonar ping — it's how you see."],
    escalation: [
      ["ORPHEUS: You still haven't pinged. Press SPACE — your sonar is your eyes down here."],
      ["ORPHEUS: Press the SPACE bar now. Without sonar, you're navigating blind."],
    ],
    priority: 10,
  },
  {
    id: "nudge-speed",
    flag: "nudge:speed",
    tickThreshold: 30,
    condition: (state) => state.behaviorProfile.ticksAtSilent === 0 && state.behaviorProfile.ticksAtFlank === 0 && state.tick >= 30,
    message: ["ORPHEUS: Keys 1, 2, 3 control speed. Try pressing 2 for standard."],
    escalation: [
      ["ORPHEUS: Speed control is critical. Press 2 for standard speed, or 3 for flank."],
      ["ORPHEUS: Your speed is unchanged. Press the 2 key on the number row now."],
    ],
    priority: 9,
  },
  {
    id: "nudge-lock",
    flag: "nudge:lock",
    tickThreshold: 15,
    condition: (state) => {
      const hasVisible = state.contacts.some((c) => c.revealedTicks > 0 && c.alive);
      return hasVisible && state.lockProgress === 0 && state.targetId === null;
    },
    message: ["ORPHEUS: A contact is on sensors. Press L to begin targeting."],
    escalation: [
      ["ORPHEUS: That contact won't sink itself. Press L to lock on, then F to fire."],
      ["ORPHEUS: Targeting procedure: get within 72 units, press L to lock, hold bearing until 100%, press F."],
    ],
    priority: 8,
  },
  {
    id: "nudge-fire",
    flag: "nudge:fire",
    tickThreshold: 10,
    condition: (state) => state.lockProgress >= 100 && state.behaviorProfile.torpedoesFired === 0,
    message: ["ORPHEUS: Targeting solution complete — press F to fire!"],
    escalation: [
      ["ORPHEUS: Solution is solid. Press F to launch torpedo — don't waste this lock."],
    ],
    priority: 10,
  },
  {
    id: "nudge-quiet",
    flag: "nudge:quiet",
    tickThreshold: 20,
    condition: (state) => state.player.noise > 40 && state.behaviorProfile.quietCommands === 0,
    message: ["ORPHEUS: Your noise is high. Press Q for quiet running."],
    escalation: [
      ["ORPHEUS: Noise at this level will attract every destroyer in the sector. Press Q."],
      ["ORPHEUS: Q key — quiet running. It drops noise to near zero for several seconds. Press it."],
    ],
    priority: 6,
  },
  {
    id: "nudge-depth",
    flag: "nudge:depth",
    tickThreshold: 60,
    condition: (state) => state.player.depth === "deep" && state.depthTransitionTicks > 60,
    message: ["ORPHEUS: Try [ and ] to change depth. Depth affects sonar and stealth."],
    escalation: [
      ["ORPHEUS: Depth isn't just cosmetic. [ goes deeper, ] goes shallower. Different depths have different detection profiles."],
    ],
    priority: 5,
  },
  {
    id: "nudge-terminal",
    flag: "nudge:terminal",
    tickThreshold: 80,
    condition: (state) => state.tick >= 80 && !state.sessionFlags["tutorial:usedTerminal"],
    message: ["ORPHEUS: The terminal accepts typed commands. Try typing 'status'."],
    escalation: [
      ["ORPHEUS: Click the input field at the bottom (the > prompt) and type 'status', then Enter."],
      ["ORPHEUS: Type the word s-t-a-t-u-s into the text input at the bottom of the terminal, then press Enter."],
    ],
    priority: 4,
  },
  {
    id: "nudge-crew",
    flag: "nudge:crew",
    tickThreshold: 100,
    condition: (state) => state.tick >= 100 && state.crewRoster.members.length > 0 && !state.crewRoster.members.some((m) => m.station !== null),
    message: ["ORPHEUS: Type 'crew' to manage your crew assignments."],
    escalation: [
      ["ORPHEUS: Your crew is unassigned. Type 'crew' to see the roster, then 'assign [name] sonar' to put someone on sonar."],
    ],
    priority: 3,
  },
  {
    id: "nudge-hull-danger",
    flag: "nudge:hull-danger",
    tickThreshold: 5,
    condition: (state) => state.player.hull < 50 && state.player.speed !== "silent" && state.player.quietTicks === 0,
    message: ["ORPHEUS: Hull damage critical — go quiet and change depth to evade."],
    priority: 10,
  },
  {
    id: "nudge-battery-low",
    flag: "nudge:battery-low",
    tickThreshold: 5,
    condition: (state) => state.player.battery < 30 && state.player.speed !== "silent",
    message: ["ORPHEUS: Battery low — switch to silent speed (1) to conserve."],
    priority: 9,
  },
  {
    id: "nudge-extraction",
    flag: "nudge:extraction",
    tickThreshold: 20,
    condition: (state) => state.phase === "extraction",
    message: ["ORPHEUS: Head toward the extraction point shown on radar."],
    escalation: [
      ["ORPHEUS: The green EXT arrow on radar shows the way. Steer toward it."],
    ],
    priority: 7,
  },
  {
    id: "nudge-destroyer",
    flag: "nudge:destroyer",
    tickThreshold: 3,
    condition: (state) => {
      const hasNearDestroyer = state.contacts.some(
        (c) => c.type === "destroyer" && c.alive && Math.hypot(c.x - state.player.x, c.y - state.player.y) < 40,
      );
      return hasNearDestroyer && state.player.speed !== "silent" && state.player.quietTicks === 0;
    },
    message: ["ORPHEUS: Destroyer nearby — go to silent speed and use quiet running!"],
    priority: 10,
  },
  {
    id: "nudge-torpedo-range",
    flag: "nudge:torpedo-range",
    tickThreshold: 10,
    condition: (state) => state.behaviorProfile.torpedoesFired > 0 && state.behaviorProfile.killCount === 0 && state.tick > 50,
    message: ["ORPHEUS: Get within 50 units before firing for better accuracy."],
    priority: 6,
  },
  {
    id: "nudge-depth-charges",
    flag: "nudge:depth-charges",
    tickThreshold: 1,
    condition: (state) => state.depthCharges.some((dc) => !dc.exploded && dc.targetDepth === state.player.depth),
    message: ["ORPHEUS: Depth charges incoming! Change depth with [ or ] to evade!"],
    priority: 10,
  },
  {
    id: "nudge-decoy",
    flag: "nudge:decoy",
    tickThreshold: 10,
    condition: (state) => {
      const tracking = state.contacts.some((c) => c.alive && c.aiState === "track");
      return tracking && state.decoyCount > 0 && !state.sessionFlags["usedDecoy"];
    },
    message: ["ORPHEUS: Press G to deploy a decoy — it draws enemies away."],
    priority: 7,
  },
];

// Pre-sorted by priority descending for efficient nudge checking
const SORTED_NUDGES = [...SUPERVISED_NUDGES].sort((a, b) => b.priority - a.priority);

// ─── Helper Functions ────────────────────────────────────────────────────────────

export function getCurrentStep(state: GameState): TutorialStep | null {
  if (!state.tutorialProgress || state.tutorialProgress.mode !== "guided") return null;
  const step = GUIDED_STEPS[state.tutorialProgress.currentStepIndex];
  return step ?? null;
}

export function isActionAllowed(step: TutorialStep, actionType: string): boolean {
  if (step.allowedActions === "all") return true;
  if (["TICK", "SET_MUTED", "SET_VIEW", "TERMINAL_INPUT"].includes(actionType)) return true;
  return (step.allowedActions as string[]).includes(actionType);
}

/**
 * Get the ghost text for the current tutorial step (dynamic crew name substitution).
 */
export function getGhostText(state: GameState): string | null {
  const step = getCurrentStep(state);
  if (!step?.ghostText) return null;
  if (typeof step.ghostText === "function") return step.ghostText(state);
  return step.ghostText;
}

/**
 * Get the correct key(s) the player should press for the current step.
 * Used for blocked-action feedback: flash the correct key when wrong one is pressed.
 */
export function getCorrectKeys(state: GameState): string[] {
  const step = getCurrentStep(state);
  if (!step?.highlightKeys) return [];
  return step.highlightKeys;
}

/**
 * Track skills the player has demonstrated (mutates state).
 */
export function trackDemonstratedSkills(state: GameState): void {
  if (!state.tutorialProgress) return;
  if (!state.tutorialProgress.demonstratedSkills) {
    state.tutorialProgress.demonstratedSkills = {};
  }
  const skills = state.tutorialProgress.demonstratedSkills;
  const bp = state.behaviorProfile;

  if (bp.pingsIssued > 0) skills["ping"] = true;
  if (state.player.heading !== 322) skills["turn"] = true;
  if (bp.ticksAtSilent > 0 || bp.ticksAtFlank > 0) skills["speed-change"] = true;
  if (state.lockProgress > 0 || bp.torpedoesFired > 0) skills["lock"] = true;
  if (bp.torpedoesFired > 0) skills["fire"] = true;
  if (state.depthTransitionTicks > 0) skills["depth-change"] = true;
  if (bp.quietCommands > 0) skills["quiet"] = true;
  if (state.sessionFlags["tutorial:usedTerminal"]) skills["terminal"] = true;
  if (state.sessionFlags["tutorial:viewedCrew"]) skills["crew-view"] = true;
  if (state.crewRoster.members.some((m) => m.station !== null)) skills["crew-assign"] = true;
  if (state.tutorialProgress.completedStepIds.includes("stealth-test")) skills["evasion"] = true;
  if (state.phase === "extraction" || state.phase === "complete") skills["extraction"] = true;
}

/**
 * Build the skills checklist for debrief from tutorial progress.
 */
export function buildSkillsChecklist(state: GameState): { skill: string; demonstrated: boolean }[] {
  const skills = state.tutorialProgress?.demonstratedSkills ?? {};
  return TUTORIAL_SKILLS.map((s) => ({
    skill: s.label,
    demonstrated: skills[s.id] === true,
  }));
}

/**
 * Determine the section of the current step and detect section transitions
 * for milestone celebrations.
 */
function checkSectionMilestone(state: GameState, prevStepId: string, nextStepIndex: number): void {
  if (!state.tutorialProgress) return;

  const prevStep = GUIDED_STEPS.find((s) => s.id === prevStepId);
  const nextStep = GUIDED_STEPS[nextStepIndex];
  if (!prevStep?.section) return;

  // Initialize completedSections if needed
  if (!state.tutorialProgress.completedSections) {
    state.tutorialProgress.completedSections = [];
  }

  const prevSection = prevStep.section;
  const nextSection = nextStep?.section;

  // Section transition: prev section is done if next step has a different section
  if (nextSection !== prevSection && !state.tutorialProgress.completedSections.includes(prevSection)) {
    state.tutorialProgress.completedSections.push(prevSection);
    state.tutorialProgress.celebratingSection = prevSection;
    state.tutorialProgress.celebrationTick = state.tick;

    // Announce milestone in transcript
    state.transcript.push({
      id: `milestone-${prevSection}-${state.tick}`,
      speaker: "terminal",
      text: `[${SECTION_LABELS[prevSection]} TRAINING COMPLETE]`,
      tone: "info",
      tick: state.tick,
    });
  }
}

/**
 * Clear celebration after a few ticks.
 */
function clearCelebration(state: GameState): void {
  if (!state.tutorialProgress?.celebratingSection) return;
  if (!state.tutorialProgress.celebrationTick) return;
  if (state.tick - state.tutorialProgress.celebrationTick >= 8) {
    state.tutorialProgress.celebratingSection = null;
  }
}

export function checkSupervisedNudges(state: GameState): { entries: TerminalEntry[]; flags: string[] } {
  const entries: TerminalEntry[] = [];
  const flags: string[] = [];

  if (!state.tutorialProgress) return { entries, flags };

  // Initialize escalation tracking
  if (!state.tutorialProgress.nudgeEscalation) {
    state.tutorialProgress.nudgeEscalation = {};
  }

  const sorted = SORTED_NUDGES;

  for (const nudge of sorted) {
    if (!nudge.condition(state)) continue;

    const alreadyFired = !!state.sessionFlags[nudge.flag];

    if (alreadyFired) {
      // Already fired initial nudge. Check if we should escalate.
      if (!nudge.escalation || nudge.escalation.length === 0) continue;

      const lastNudgeTick = state.tutorialProgress.nudgeEscalation[`${nudge.id}:tick`] ?? 0;
      if (state.tick - lastNudgeTick < 25) continue;

      const fireCount = state.tutorialProgress.nudgeEscalation[nudge.id] ?? 1;
      // fireCount=1 means initial fired, escalation[0] is first escalation
      const escalationIndex = Math.min(fireCount - 1, nudge.escalation.length - 1);
      const escalationMessages = nudge.escalation[escalationIndex];
      if (!escalationMessages) continue;

      for (const line of escalationMessages) {
        entries.push({
          id: `nudge-esc-${nudge.id}-${fireCount}-${state.tick}`,
          speaker: "terminal",
          text: line,
          tone: "warning",
          tick: state.tick,
        });
      }

      state.tutorialProgress.nudgeEscalation[nudge.id] = fireCount + 1;
      state.tutorialProgress.nudgeEscalation[`${nudge.id}:tick`] = state.tick;
      state.tutorialProgress.nudgeTick = state.tick;
      break;
    }

    // Fire this nudge for the first time
    for (const line of nudge.message) {
      entries.push({
        id: `nudge-${nudge.id}-${state.tick}`,
        speaker: "terminal",
        text: line,
        tone: "info",
        tick: state.tick,
      });
    }
    flags.push(nudge.flag);
    state.tutorialProgress.nudgeEscalation[nudge.id] = 1;
    state.tutorialProgress.nudgeEscalation[`${nudge.id}:tick`] = state.tick;
    state.tutorialProgress.nudgeTick = state.tick;
    break; // one nudge per call
  }

  return { entries, flags };
}

/**
 * Advances tutorial progress. Mutates state (called inside reducer after structuredClone).
 */
export function advanceTutorialProgress(state: GameState): void {
  if (!state.tutorialProgress) return;

  // Track demonstrated skills every tick
  trackDemonstratedSkills(state);

  // Clear celebration banners
  clearCelebration(state);

  if (state.tutorialProgress.mode === "guided") {
    const step = GUIDED_STEPS[state.tutorialProgress.currentStepIndex];
    if (!step) return;

    // Check min tick
    if (step.minTick && state.tick < step.minTick) return;

    // Check completion
    if (step.completionCondition(state)) {
      if (state.tutorialProgress.stepCompletedTick === null) {
        state.tutorialProgress.stepCompletedTick = state.tick;
      }
      const delay = step.autoAdvanceDelay ?? 0;
      if (state.tick - state.tutorialProgress.stepCompletedTick >= delay) {
        // Check for section milestone before advancing
        checkSectionMilestone(state, step.id, state.tutorialProgress.currentStepIndex + 1);

        // Advance to next step
        state.tutorialProgress.completedStepIds.push(step.id);
        state.tutorialProgress.currentStepIndex += 1;
        state.tutorialProgress.stepCompletedTick = null;
        state.tutorialProgress.stuckTicks = 0;

        // Announce next step
        const nextStep = GUIDED_STEPS[state.tutorialProgress.currentStepIndex];
        if (nextStep) {
          state.transcript.push({
            id: `tutorial-${nextStep.id}-${state.tick}`,
            speaker: "terminal",
            text: `ORPHEUS: ${nextStep.instruction}`,
            tone: "info",
            tick: state.tick,
          });
          for (let i = 0; i < nextStep.detail.length; i++) {
            state.transcript.push({
              id: `tutorial-${nextStep.id}-detail-${i}-${state.tick}`,
              speaker: "terminal",
              text: nextStep.detail[i],
              tone: "info",
              tick: state.tick,
            });
          }
        }
      }
    } else {
      // Track stuck time
      state.tutorialProgress.stuckTicks += 1;

      // Adaptive stuck assistance: escalating help at 40/70/100 ticks
      const stuck = state.tutorialProgress.stuckTicks;
      if (step.stuckHelp && step.stuckHelp.length > 0) {
        const thresholds = [40, 70, 100];
        for (let i = 0; i < thresholds.length && i < step.stuckHelp.length; i++) {
          if (stuck === thresholds[i]) {
            state.transcript.push({
              id: `tutorial-stuck-${step.id}-${i}-${state.tick}`,
              speaker: "terminal",
              text: `ORPHEUS: ${step.stuckHelp[i]}`,
              tone: "warning",
              tick: state.tick,
            });
          }
        }
      } else if (stuck > 0 && stuck % 30 === 0) {
        // Fallback: repeat instruction if no stuckHelp defined
        state.transcript.push({
          id: `tutorial-remind-${step.id}-${state.tick}`,
          speaker: "terminal",
          text: `ORPHEUS: ${step.instruction}`,
          tone: "info",
          tick: state.tick,
        });
      }
    }
  } else if (state.tutorialProgress.mode === "supervised") {
    // Check every 4 ticks to avoid spam
    if (state.tick % 4 !== 0) return;

    const result = checkSupervisedNudges(state);
    for (const entry of result.entries) {
      state.transcript.push(entry);
    }
    for (const flag of result.flags) {
      state.sessionFlags[flag] = true;
    }
  }
}

/**
 * Creates a fresh TutorialProgress for guided mode.
 */
export function createGuidedProgress(): TutorialProgress {
  return {
    mode: "guided",
    currentStepIndex: 0,
    stepCompletedTick: null,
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
  };
}

/**
 * Creates a fresh TutorialProgress for supervised mode.
 */
export function createSupervisedProgress(): TutorialProgress {
  return {
    mode: "supervised",
    currentStepIndex: 0,
    stepCompletedTick: null,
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
  };
}
