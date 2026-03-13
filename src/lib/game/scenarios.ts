import type { ScenarioBeat } from "./types";

// ─── Tutorial: Guided Beats ─────────────────────────────────────────────────
//
// These fire during "tutorial-guided" zone to narrate each learning moment.
// Each beat uses a session flag to ensure it fires only once.

export const TUTORIAL_GUIDED_BEATS: ScenarioBeat[] = [
  {
    id: "guided-welcome",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedWelcome",
    condition: (s) => s.tick === 2,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Systems online. All stations reporting.", tone: "info" },
        { text: "ORPHEUS: Beginning guided training sequence.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-first-ping",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedFirstPing",
    condition: (s) => s.behaviorProfile.pingsIssued >= 1 && !s.sessionFlags["scenario:guidedFirstPing"],
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Sonar pulse sent. Analyzing returns...", tone: "info" },
        { text: "ORPHEUS: Contact painted. One submarine, slow patrol pattern.", tone: "info" },
      ]},
      { type: "CUE", cue: "contact-new" },
    ],
  },
  {
    id: "guided-lock-started",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedLockStarted",
    condition: (s) => s.lockProgress > 0 && s.lockProgress < 100,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Targeting computer engaged. Maintain heading for firing solution.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-lock-complete",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedLockComplete",
    condition: (s) => s.lockProgress >= 100 && s.behaviorProfile.torpedoesFired === 0,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Firing solution complete. Weapon is ready.", tone: "info" },
      ]},
      { type: "CUE", cue: "success" },
    ],
  },
  {
    id: "guided-first-kill",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedFirstKill",
    condition: (s) => s.objective.subsDestroyed >= 1,
    effects: [
      { type: "SET_SESSION_FLAG", flag: "tutorial:firstKill" },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Target destroyed. Direct hit.", tone: "info" },
        { text: "ORPHEUS: Excellent shooting, Captain. Now let's work on evasion.", tone: "info" },
      ]},
      { type: "CUE", cue: "success" },
    ],
  },
  {
    id: "guided-stealth-ready",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedStealthReady",
    condition: (s) =>
      !!s.sessionFlags["tutorial:firstKill"] &&
      !s.sessionFlags["scenario:guidedStealthReady"] &&
      s.tick > 30,
    effects: [
      { type: "SET_SESSION_FLAG", flag: "tutorial:readyForStealth" },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Preparing next training phase. Stand by.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-stealth-lesson",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedStealthLesson",
    condition: (s) =>
      !!s.sessionFlags["tutorial:readyForStealth"] &&
      !s.sessionFlags["scenario:guidedStealthLesson"] &&
      s.tick > 40,
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "destroyer", label: "Training Patrol DD-7", depth: "periscope",
        behavior: "patrol", speed: 1.2, hp: 5,
      }, nearPlayer: true, distance: { min: 55, max: 70 } },
      { type: "SET_ALERT", delta: 25 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS WARNING: Destroyer on training patrol sweep.", tone: "warning" },
        { text: "ORPHEUS: Destroyers carry depth charges. Do NOT engage.", tone: "warning" },
        { text: "ORPHEUS: Go silent (1), engage quiet running (Q), and let it pass.", tone: "info" },
      ]},
      { type: "CUE", cue: "proximity-alert" },
    ],
  },
  {
    id: "guided-stealth-success",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedStealthSuccess",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedStealthLesson"]) return false;
      const destroyer = s.contacts.find(c => c.type === "destroyer" && c.alive);
      if (!destroyer) return true; // destroyed or despawned
      const dx = s.player.x - destroyer.x;
      const dy = s.player.y - destroyer.y;
      return Math.sqrt(dx * dx + dy * dy) > 80;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Destroyer has moved out of range. Well done.", tone: "info" },
        { text: "ORPHEUS: Stealth is your most powerful weapon. Remember that.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-extraction-ready",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedExtractionReady",
    condition: (s) => s.phase === "extraction",
    effects: [
      { type: "MODIFY_PLAYER", battery: 10 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: All training objectives complete.", tone: "info" },
        { text: "ORPHEUS: Navigate to the extraction point. It's marked on your radar.", tone: "info" },
        { text: "ORPHEUS: Well done, Captain. You've earned this.", tone: "info" },
      ]},
    ],
  },
];

// ─── Tutorial: Supervised Beats ─────────────────────────────────────────────
//
// Lighter narration for "tutorial-supervised" — ORPHEUS observes more than directs.

export const TUTORIAL_SUPERVISED_BEATS: ScenarioBeat[] = [
  {
    id: "supervised-opening",
    zoneId: "tutorial-supervised",
    flag: "scenario:supervisedOpening",
    condition: (s) => s.tick === 3,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Advanced training exercise. Three targets in the AO.", tone: "info" },
        { text: "ORPHEUS: I'll let you take the lead this time. I'm here if you need me.", tone: "info" },
      ]},
    ],
  },
  {
    id: "supervised-first-kill",
    zoneId: "tutorial-supervised",
    flag: "scenario:supervisedFirstKill",
    condition: (s) => (s.objective.subsDestroyed + s.objective.boatsDestroyed) >= 1,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: First target down. Good hunting.", tone: "info" },
      ]},
      { type: "CUE", cue: "success" },
    ],
  },
  {
    id: "supervised-midpoint",
    zoneId: "tutorial-supervised",
    flag: "scenario:supervisedMidpoint",
    condition: (s) => s.tick >= 80 && (s.objective.subsDestroyed + s.objective.boatsDestroyed) >= 1,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: You're making progress. Remember to manage your battery and noise.", tone: "info" },
      ]},
    ],
  },
  {
    id: "supervised-escalation",
    zoneId: "tutorial-supervised",
    flag: "scenario:supervisedEscalation",
    condition: (s) => s.tick >= 120 && (s.objective.subsDestroyed + s.objective.boatsDestroyed) >= 2,
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "destroyer", label: "Patrol Escort", depth: "periscope",
        behavior: "patrol", speed: 1.3, hp: 4,
      }, nearPlayer: true, distance: { min: 60, max: 80 } },
      { type: "SET_ALERT", delta: 20 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Destroyer entering the area. This wasn't in the briefing.", tone: "warning" },
        { text: "ORPHEUS: Evade or deal with it — your call, Captain.", tone: "info" },
      ]},
      { type: "CUE", cue: "proximity-alert" },
    ],
  },
  {
    id: "supervised-extraction",
    zoneId: "tutorial-supervised",
    flag: "scenario:supervisedExtraction",
    condition: (s) => s.phase === "extraction",
    effects: [
      { type: "MODIFY_PLAYER", battery: 8 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: All targets eliminated. Head for extraction.", tone: "info" },
        { text: "ORPHEUS: Outstanding performance, Captain. You're ready for the real thing.", tone: "info" },
      ]},
    ],
  },
];

// ─── Backward-compatible alias ──────────────────────────────────────────────

/** Alias for old references to training-ops beats */
export const TRAINING_OPS_BEATS: ScenarioBeat[] = TUTORIAL_GUIDED_BEATS;

// ─── Combined beat registry ─────────────────────────────────────────────────

/** All scenario beats across all zones. The engine checks these each tick. */
export const ALL_SCENARIO_BEATS: ScenarioBeat[] = [
  ...TUTORIAL_GUIDED_BEATS,
  ...TUTORIAL_SUPERVISED_BEATS,
];
