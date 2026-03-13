import type { GameState, TutorialStep, TutorialNudge, TutorialProgress, TerminalEntry } from "./types";

// ─── Guided Steps (Mission 1) ──────────────────────────────────────────────────

export const GUIDED_STEPS: TutorialStep[] = [
  {
    id: "welcome",
    instruction: "Welcome aboard. Read your gauges — hull, battery, noise.",
    detail: ["Your vitals strip shows Hull, Battery, Noise, Stress, and Torpedoes.", "These are your lifeline. Keep an eye on them."],
    highlightGauge: "hull",
    allowedActions: ["TICK"],
    completionCondition: () => true,
    autoAdvanceDelay: 5,
  },
  {
    id: "turn",
    instruction: "Turn your submarine with A and D keys.",
    detail: ["A turns left, D turns right."],
    highlightKeys: ["a", "d"],
    allowedActions: ["TURN"],
    completionCondition: (state) => state.player.heading !== 322, // default heading
  },
  {
    id: "speed-standard",
    instruction: "Press 2 for standard speed.",
    detail: ["Speed controls: 1 = silent, 2 = standard, 3 = flank.", "Higher speed means more noise but faster movement."],
    highlightKeys: ["2"],
    allowedActions: ["TURN", "SET_SPEED"],
    completionCondition: (state) => state.player.speed === "standard",
  },
  {
    id: "speed-silent",
    instruction: "Press 1 for silent speed — slower but quieter.",
    detail: ["Silent running conserves battery and reduces your noise signature."],
    highlightKeys: ["1"],
    allowedActions: ["TURN", "SET_SPEED"],
    completionCondition: (state) => state.player.speed === "silent",
  },
  {
    id: "ping",
    instruction: "Press SPACE to send a sonar ping.",
    detail: ["Pings reveal contacts on radar, but also broadcast your position.", "Use them wisely."],
    highlightKeys: ["space"],
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => state.behaviorProfile.pingsIssued >= 1,
  },
  {
    id: "read-contacts",
    instruction: "Contact detected on radar. Observe its position.",
    detail: ["Watch the radar display. Contacts appear as symbols after a ping."],
    highlightGauge: "radar",
    allowedActions: ["TURN", "SET_SPEED", "PING"],
    completionCondition: (state) => state.contacts.some((c) => c.revealedTicks > 0 && c.alive),
    autoAdvanceDelay: 4,
  },
  {
    id: "approach",
    instruction: "Navigate toward the contact. Get within torpedo range (72 units).",
    detail: ["Use A/D to steer and speed keys to close distance.", "Torpedo range is 72 units — get close for a reliable shot."],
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
    detail: ["Lock onto a contact to prepare your torpedoes.", "You must maintain bearing while the lock builds."],
    highlightKeys: ["l"],
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET"],
    completionCondition: (state) => state.lockProgress > 0,
  },
  {
    id: "wait-lock",
    instruction: "Hold course — lock building... Watch the progress.",
    detail: ["Keep the contact in your forward arc.", "The lock will reach 100% when ready."],
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET"],
    completionCondition: (state) => state.lockProgress >= 100,
    autoAdvanceDelay: 2,
  },
  {
    id: "fire",
    instruction: "Lock complete! Press F to fire torpedo!",
    detail: ["Fire when lock is solid for maximum accuracy."],
    highlightKeys: ["f"],
    allowedActions: ["TURN", "SET_SPEED", "PING", "LOCK_TARGET", "FIRE"],
    completionCondition: (state) => state.behaviorProfile.torpedoesFired >= 1,
  },
  {
    id: "kill-confirmed",
    instruction: "Target destroyed! Well done, Captain.",
    detail: ["You've made your first kill. Now learn to survive."],
    allowedActions: "all",
    completionCondition: (state) => state.objective.subsDestroyed >= 1 || state.objective.boatsDestroyed >= 1,
    autoAdvanceDelay: 4,
  },
  {
    id: "depth-down",
    instruction: "Press [ to dive deeper.",
    detail: ["Depth affects sonar performance and stealth.", "Deeper = better sonar, but uses more battery at abyss."],
    highlightKeys: ["["],
    allowedActions: "all",
    completionCondition: (state) => {
      const depthOrder = ["surface", "periscope", "deep", "abyss"];
      return depthOrder.indexOf(state.player.depth) > depthOrder.indexOf("deep");
    },
  },
  {
    id: "depth-up",
    instruction: "Press ] to return to previous depth.",
    detail: ["You can move freely between depth bands."],
    highlightKeys: ["]"],
    allowedActions: "all",
    completionCondition: (state) => state.player.depth === "deep",
  },
  {
    id: "quiet",
    instruction: "Press Q for quiet running — reduces noise signature.",
    detail: ["Quiet running temporarily silences your sub.", "Essential when enemies are hunting you."],
    highlightKeys: ["q"],
    allowedActions: "all",
    completionCondition: (state) => state.behaviorProfile.quietCommands >= 1,
  },
  {
    id: "terminal-status",
    instruction: "Type 'status' in the terminal and press Enter.",
    detail: ["The terminal accepts typed commands for detailed information."],
    highlightKeys: ["enter"],
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:usedTerminal"] === true,
  },
  {
    id: "terminal-crew",
    instruction: "Type 'crew' to see your crew roster.",
    detail: ["Crew members can be assigned to stations for bonuses."],
    allowedActions: "all",
    completionCondition: (state) => state.sessionFlags["tutorial:viewedCrew"] === true,
  },
  {
    id: "crew-assign",
    instruction: "Type 'assign [crewname] sonar' to assign crew.",
    detail: ["Crew at matching stations provide efficiency bonuses."],
    allowedActions: "all",
    completionCondition: (state) => state.crewRoster.members.some((m) => m.station !== null),
  },
  {
    id: "stealth-test",
    instruction: "WARNING: Destroyer detected! Go silent (1) and quiet (Q) to evade.",
    detail: ["Destroyers are deadly. Reduce noise to avoid detection.", "Survive for 25 ticks to pass this test."],
    allowedActions: "all",
    completionCondition: (state) => {
      // Complete after surviving 25 ticks from when this step became active
      // We approximate by checking that the player has been on this step a while
      if (!state.tutorialProgress) return false;
      return state.tutorialProgress.stuckTicks >= 25;
    },
  },
  {
    id: "extraction",
    instruction: "Objectives complete. Navigate to the extraction marker (shown on radar).",
    detail: ["Head to the extraction point to complete the mission."],
    allowedActions: "all",
    completionCondition: (state) => state.phase === "extraction" || state.phase === "complete",
  },
  {
    id: "complete",
    instruction: "Mission complete. Outstanding work, Captain.",
    detail: [],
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
    priority: 10,
  },
  {
    id: "nudge-speed",
    flag: "nudge:speed",
    tickThreshold: 30,
    condition: (state) => state.behaviorProfile.ticksAtSilent === 0 && state.behaviorProfile.ticksAtFlank === 0 && state.tick >= 30,
    message: ["ORPHEUS: Keys 1, 2, 3 control speed. Try pressing 2 for standard."],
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
    priority: 8,
  },
  {
    id: "nudge-fire",
    flag: "nudge:fire",
    tickThreshold: 10,
    condition: (state) => state.lockProgress >= 100 && state.behaviorProfile.torpedoesFired === 0,
    message: ["ORPHEUS: Targeting solution complete — press F to fire!"],
    priority: 10,
  },
  {
    id: "nudge-quiet",
    flag: "nudge:quiet",
    tickThreshold: 20,
    condition: (state) => state.player.noise > 40 && state.behaviorProfile.quietCommands === 0,
    message: ["ORPHEUS: Your noise is high. Press Q for quiet running."],
    priority: 6,
  },
  {
    id: "nudge-depth",
    flag: "nudge:depth",
    tickThreshold: 60,
    condition: (state) => state.player.depth === "deep" && state.depthTransitionTicks > 60,
    message: ["ORPHEUS: Try [ and ] to change depth. Depth affects sonar and stealth."],
    priority: 5,
  },
  {
    id: "nudge-terminal",
    flag: "nudge:terminal",
    tickThreshold: 80,
    condition: (state) => state.tick >= 80 && !state.sessionFlags["tutorial:usedTerminal"],
    message: ["ORPHEUS: The terminal accepts typed commands. Try typing 'status'."],
    priority: 4,
  },
  {
    id: "nudge-crew",
    flag: "nudge:crew",
    tickThreshold: 100,
    condition: (state) => state.tick >= 100 && state.crewRoster.members.length > 0 && !state.crewRoster.members.some((m) => m.station !== null),
    message: ["ORPHEUS: Type 'crew' to manage your crew assignments."],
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
  if (["TICK", "SET_MUTED", "SET_VIEW"].includes(actionType)) return true;
  return (step.allowedActions as string[]).includes(actionType);
}

export function checkSupervisedNudges(state: GameState): { entries: TerminalEntry[]; flags: string[] } {
  const entries: TerminalEntry[] = [];
  const flags: string[] = [];

  // Iterate in priority order (pre-sorted), fire at most one nudge per call
  const sorted = SORTED_NUDGES;

  for (const nudge of sorted) {
    if (state.sessionFlags[nudge.flag]) continue;
    if (!nudge.condition(state)) continue;

    // Fire this nudge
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
    break; // one nudge per call
  }

  return { entries, flags };
}

/**
 * Advances tutorial progress. Mutates state (called inside reducer after structuredClone).
 */
export function advanceTutorialProgress(state: GameState): void {
  if (!state.tutorialProgress) return;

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

      // Repeat instruction if stuck for a while
      if (state.tutorialProgress.stuckTicks > 0 && state.tutorialProgress.stuckTicks % 30 === 0) {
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
  };
}
