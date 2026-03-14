/**
 * All authored scenario beats organized by zone.
 * Each beat fires once (tracked by session flag), checked every 4 ticks.
 */
import type { ScenarioBeat, GameState } from "./types";
import { distanceTo } from "./engine";

// ─── Training Ops (tutorial-controlled sequence) ─────────────────────────────

const TRAINING_OPS_BEATS: ScenarioBeat[] = [
  {
    id: "tutorial-ping-prompt",
    zoneId: "training-ops",
    flag: "scenario:tutorialPingPrompt",
    condition: (s) => s.tick >= 8 && s.behaviorProfile.pingsIssued === 0,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Sonar is blind without input. Press SPACE to send an active ping.", tone: "info" },
        { text: "The ping will reveal contacts within range — but it will also reveal your position.", tone: "info" },
      ]},
    ],
  },
  {
    id: "tutorial-first-ping",
    zoneId: "training-ops",
    flag: "scenario:tutorialFirstPing",
    condition: (s) => s.behaviorProfile.pingsIssued >= 1,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "Contact painted on sonar. One submarine, slow patrol.", tone: "info" },
        { text: "ORPHEUS: Press L to begin targeting lock. Hold until lock reaches 100%.", tone: "info" },
      ]},
      { type: "CUE", cue: "contact-new" },
    ],
  },
  {
    id: "tutorial-lock-complete",
    zoneId: "training-ops",
    flag: "scenario:tutorialLockComplete",
    condition: (s) => s.lockProgress >= 100 && s.behaviorProfile.torpedoesFired === 0,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "Lock complete. Press F to fire.", tone: "info" },
        { text: "ORPHEUS: The torpedo will track to the target. One hit is enough for this class.", tone: "info" },
      ]},
    ],
  },
  {
    id: "tutorial-first-kill",
    zoneId: "training-ops",
    flag: "scenario:tutorialFirstKill",
    condition: (s) => s.objective.subsDestroyed >= 1,
    effects: [
      { type: "SET_SESSION_FLAG", flag: "tutorial:firstKill" },
      { type: "TRANSCRIPT", lines: [
        { text: "Target destroyed. ORPHEUS has logged the kill.", tone: "info" },
        { text: "Objectives met. Proceed to extraction — marked on your radar.", tone: "info" },
      ]},
      { type: "CUE", cue: "success" },
    ],
  },
  {
    id: "tutorial-stealth-lesson",
    zoneId: "training-ops",
    flag: "scenario:tutorialStealthLesson",
    condition: (s) => !!s.sessionFlags["tutorial:firstKill"] && s.tick > 40,
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "destroyer", label: "Training Patrol DD", depth: "periscope",
        behavior: "patrol", speed: 1.2, hp: 5, spawnMin: 40, spawnMax: 60,
      }, nearPlayer: true, distance: { min: 50, max: 70 } },
      { type: "SET_ALERT", delta: 30 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS WARNING: Destroyer on patrol sweep. They are looking for you.", tone: "warning" },
        { text: "Go to silent speed (1) and press Q for quiet running. Let them pass.", tone: "info" },
        { text: "Destroyers carry depth charges. Engagement is not recommended at this stage.", tone: "info" },
      ]},
      { type: "CUE", cue: "proximity-alert" },
    ],
  },
  {
    id: "tutorial-extraction",
    zoneId: "training-ops",
    flag: "scenario:tutorialExtraction",
    condition: (s) => s.phase === "extraction",
    effects: [
      { type: "MODIFY_PLAYER", battery: 10 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Extraction point is within reach. Navigate to the marked position on radar.", tone: "info" },
        { text: "Watch your battery and stay quiet. You are almost home.", tone: "info" },
      ]},
    ],
  },
];

// ─── Silent Corridor (ghost/detected/lockdown divergence) ────────────────────

const SILENT_CORRIDOR_BEATS: ScenarioBeat[] = [
  // Entry (migrated from old setpiece system)
  {
    id: "corridor-entry",
    zoneId: "silent-corridor",
    flag: "setpiece:corridorEntry",
    condition: (s) => s.tick === 12,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "The corridor narrows here. Three overlapping patrol patterns — no dead spots.", tone: "mystery" },
        { text: "ORPHEUS recommends: silent speed, minimum pinging. Every sound feeds the network.", tone: "info" },
      ]},
    ],
  },
  // Alternate entry if corridor was burned in a previous run
  {
    id: "corridor-entry-burned",
    zoneId: "silent-corridor",
    flag: "setpiece:corridorEntryBurned",
    routeGate: { corridorBurned: true },
    condition: (s) => s.tick === 12,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "The corridor remembers us. Patrols have doubled since our last transit.", tone: "alert" },
        { text: "ORPHEUS: They adapted their patterns. This will require precision.", tone: "warning" },
      ]},
    ],
  },
  // Alert escalation — patrols tighten
  {
    id: "corridor-alert-tighten",
    zoneId: "silent-corridor",
    flag: "scenario:corridorAlertTighten",
    condition: (s) => s.networkAlertLevel > 40,
    effects: [
      { type: "MUTATE_CONTACT", filter: { type: "submarine", alive: true }, mutations: { aiState: "investigate" } },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Network activity spike. Patrols are tightening — they heard something.", tone: "warning" },
      ]},
    ],
  },
  // Lockdown — alert exceeds ceiling
  {
    id: "corridor-lockdown",
    zoneId: "silent-corridor",
    flag: "scenario:corridorLockdown",
    condition: (s) => s.networkAlertLevel >= (s.objective.alertCeiling || 65),
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "hunter-killer", label: "HK-Lockdown", depth: "deep",
        behavior: "stalk", speed: 1.8, hp: 4, spawnMin: 30, spawnMax: 50,
      }, nearPlayer: true, distance: { min: 40, max: 60 } },
      { type: "SET_SESSION_FLAG", flag: "corridorLockdown" },
      { type: "TRANSCRIPT", lines: [
        { text: "CORRIDOR LOCKDOWN. Alert ceiling breached. Hunter-killer dispatched.", tone: "alert" },
        { text: "ORPHEUS: The corridor is collapsing. Extraction is your only option now.", tone: "alert" },
      ]},
      { type: "CUE", cue: "proximity-alert" },
    ],
  },
  // Midpoint (migrated from old setpiece)
  {
    id: "corridor-midpoint",
    zoneId: "silent-corridor",
    flag: "setpiece:corridorMidpoint",
    condition: (s) => s.tick > 60 && distanceTo(s.player, s.objective.extraction) < 80 && !s.sessionFlags.corridorLockdown,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "Halfway through. The corridor is thinning. One more patrol layer between us and open water.", tone: "mystery" },
        { text: "ORPHEUS notes: stay below the alert ceiling or the corridor collapses. Every noise counts.", tone: "warning" },
      ]},
    ],
  },
  // Ghost run confirmation
  {
    id: "corridor-ghost-run",
    zoneId: "silent-corridor",
    flag: "setpiece:corridorGhostRun",
    condition: (s) => s.networkAlertLevel < 10 && s.tick > 100,
    effects: [
      { type: "MODIFY_CREW", filter: { all: true }, morale: 5 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: We are invisible. The patrol net has not registered a single anomaly.", tone: "info" },
        { text: "If we extract like this, the corridor stays open. Ghost run.", tone: "mystery" },
      ]},
    ],
  },
];

// ─── NOVEMBER-7 (recovery escalation) ────────────────────────────────────────

const NOVEMBER_7_BEATS: ScenarioBeat[] = [
  // Approach (migrated)
  {
    id: "nov7-approach",
    zoneId: "november-7",
    flag: "setpiece:nov7Approach",
    condition: (s) => s.tick === 15,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS is scanning for the NOVEMBER-7 beacon. Frequency is... non-standard.", tone: "mystery" },
        { text: "The syndicate sent three boats to guard a wreck site. They know what's down there.", tone: "info" },
      ]},
    ],
  },
  // Signal proximity (migrated + enhanced)
  {
    id: "nov7-signal",
    zoneId: "november-7",
    flag: "setpiece:nov7Signal",
    condition: (s) => {
      const site = s.objective.recoverySite;
      return !!site && distanceTo(s.player, site) < 40 && s.objective.recoveryProgress === 0;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "The beacon is close. Hull-mounted hydrophones are picking up a subsonic pulse — not mechanical.", tone: "mystery" },
        { text: "ORPHEUS has gone quiet. When prompted, it says: 'I am listening to something that is listening to me.'", tone: "mystery" },
      ]},
      { type: "MODIFY_PLAYER", stress: 5 },
      { type: "CUE", cue: "monster" },
    ],
  },
  // Recovery 25% — depth-worm arrives
  {
    id: "nov7-recovery-25",
    zoneId: "november-7",
    flag: "scenario:nov7Recovery25",
    condition: (s) => s.objective.recoveryProgress >= 10 && s.objective.recoveryProgress < 15,
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "depth-worm", label: "Burrower", depth: "abyss",
        behavior: "stalk", speed: 1.0, hp: 6, spawnMin: 40, spawnMax: 60,
      }, nearPlayer: true, distance: { min: 45, max: 65 } },
      { type: "MODIFY_CREW", filter: { all: true }, corruptionExposure: 3 },
      { type: "TRANSCRIPT", lines: [
        { text: "Something is burrowing through the substrate. ORPHEUS classifies it as a depth-worm.", tone: "alert" },
        { text: "The crew reports pressure headaches. Corruption exposure is climbing.", tone: "warning" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
  // Recovery 50% — leviathan approaches
  {
    id: "nov7-recovery-50",
    zoneId: "november-7",
    flag: "scenario:nov7Recovery50",
    condition: (s) => s.objective.recoveryProgress >= 20 && s.objective.recoveryProgress < 25,
    effects: [
      { type: "MUTATE_CONTACT", filter: { type: "leviathan", alive: true }, mutations: { monsterStage: "approaching" } },
      { type: "MODIFY_PLAYER", noise: 8 },
      { type: "TRANSCRIPT", lines: [
        { text: "The Deep One is circling closer. ORPHEUS cannot track it reliably.", tone: "alert" },
        { text: "Hull resonance is broadcasting our position. Noise levels spiking.", tone: "warning" },
      ]},
      { type: "CUE", cue: "leviathan" },
    ],
  },
  // Recovery hold tense (migrated)
  {
    id: "nov7-hold-tense",
    zoneId: "november-7",
    flag: "setpiece:nov7HoldTense",
    condition: (s) => s.objective.recoveryProgress > 15 && s.objective.recoveryProgress < 25,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "The hull is vibrating. The frequency matches NOVEMBER-7's final transmission.", tone: "alert" },
        { text: "Something is circling below us. ORPHEUS says: 'It remembers the last boat that listened.'", tone: "mystery" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
  // Recovery 75% — ambush sub + alert spike
  {
    id: "nov7-recovery-75",
    zoneId: "november-7",
    flag: "scenario:nov7Recovery75",
    condition: (s) => s.objective.recoveryProgress >= 30 && s.objective.recoveryProgress < 35,
    effects: [
      { type: "SET_ALERT", delta: 10 },
      { type: "SPAWN_CONTACT", spec: {
        type: "ambush-sub", label: "Syndicate Ambush", depth: "deep",
        behavior: "ambush", speed: 1.4, hp: 2, spawnMin: 25, spawnMax: 45,
      }, nearPlayer: true, distance: { min: 30, max: 50 } },
      { type: "TRANSCRIPT", lines: [
        { text: "New contact — submarine, quiet approach vector. They were waiting for us to commit.", tone: "alert" },
        { text: "ORPHEUS: Network alert is climbing. They know we're here.", tone: "warning" },
      ]},
      { type: "CUE", cue: "proximity-alert" },
    ],
  },
  // Recovery 90% — morale break
  {
    id: "nov7-recovery-90",
    zoneId: "november-7",
    flag: "scenario:nov7Recovery90",
    condition: (s) => s.objective.recoveryProgress >= 36,
    effects: [
      { type: "MODIFY_CREW", filter: { all: true }, morale: -10 },
      { type: "TRANSCRIPT", lines: [
        { text: "The signal is changing. ORPHEUS says it is no longer data — it is instructions.", tone: "mystery" },
        { text: "Crew morale is fracturing. Hold position — we are almost through.", tone: "warning" },
      ]},
    ],
  },
  // Artifact intel for the-choir (route-gated)
  {
    id: "nov7-artifact-intel",
    zoneId: "november-7",
    flag: "scenario:nov7ArtifactIntel",
    routeGate: { artifactRecovered: true },
    condition: (s) => s.tick === 16,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Previous NOVEMBER-7 data is resonating with current signals. Cross-referencing.", tone: "mystery" },
      ]},
    ],
  },
];

// ─── The Choir (acoustic interference identity) ──────────────────────────────

const THE_CHOIR_BEATS: ScenarioBeat[] = [
  // Entry (migrated)
  {
    id: "choir-entry",
    zoneId: "the-choir",
    flag: "setpiece:choirEntry",
    condition: (s) => s.tick === 8,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS has stopped translating the acoustic environment. It says the geometry is wrong.", tone: "mystery" },
        { text: "Four voices. They are not in the water. They are the water.", tone: "mystery" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
  // Artifact intel variant (route-gated)
  {
    id: "choir-artifact-intel",
    zoneId: "the-choir",
    flag: "scenario:choirArtifactIntel",
    routeGate: { artifactRecovered: true },
    condition: (s) => s.tick === 12,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: The NOVEMBER-7 recording contains this frequency. The Choir is the source.", tone: "mystery" },
        { text: "The artifact data is providing partial acoustic countermeasures. Corruption resistance improved.", tone: "info" },
      ]},
    ],
  },
  // Harmony — voices approaching (migrated + enhanced)
  {
    id: "choir-harmony",
    zoneId: "the-choir",
    flag: "setpiece:choirHarmony",
    condition: (s) => {
      const choir = s.contacts.filter((c) => c.type === "the-choir" && c.alive);
      return choir.length >= 2 && choir.some((c) => c.monsterStage === "approaching" || c.monsterStage === "striking");
    },
    effects: [
      { type: "MODIFY_PLAYER", noise: 15 },
      { type: "MODIFY_CREW", filter: { station: "helm" }, fatigue: 10 },
      { type: "TRANSCRIPT", lines: [
        { text: "The voices are harmonizing. The hull is resonating at a frequency that should not exist.", tone: "alert" },
        { text: "ORPHEUS warning: the acoustic pattern is designed to interfere with navigation. Your heading may drift.", tone: "warning" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
  // Voice dies — escalation
  {
    id: "choir-voice-dies",
    zoneId: "the-choir",
    flag: "scenario:choirVoiceDies",
    condition: (s) => {
      const choir = s.contacts.filter((c) => c.type === "the-choir");
      const dead = choir.filter((c) => !c.alive).length;
      return dead >= 1 && choir.length > 0;
    },
    effects: [
      { type: "MUTATE_CONTACT", filter: { type: "the-choir", alive: true }, mutations: { speed: 2.0 } },
      { type: "TRANSCRIPT", lines: [
        { text: "A voice has stopped. The remaining voices are... accelerating.", tone: "alert" },
        { text: "ORPHEUS: The harmonic pattern is shifting. Surviving voices are compensating.", tone: "warning" },
      ]},
    ],
  },
  // 3+ voices dead — barnacle swarm + corruption spike
  {
    id: "choir-mass-death",
    zoneId: "the-choir",
    flag: "scenario:choirMassDeath",
    condition: (s) => {
      const dead = s.contacts.filter((c) => c.type === "the-choir" && !c.alive).length;
      return dead >= 3;
    },
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "barnacle-swarm", label: "Swarm Cluster", depth: "deep",
        behavior: "stalk", speed: 0.8, hp: 3, spawnMin: 20, spawnMax: 40,
      }, nearPlayer: true, distance: { min: 20, max: 35 } },
      { type: "MODIFY_CREW", filter: { all: true }, corruptionExposure: 5 },
      { type: "TRANSCRIPT", lines: [
        { text: "Three voices silenced. The water itself is reacting — barnacle clusters forming.", tone: "alert" },
        { text: "Corruption exposure is spiking across all stations.", tone: "warning" },
      ]},
    ],
  },
  // Silence (migrated)
  {
    id: "choir-silence",
    zoneId: "the-choir",
    flag: "setpiece:choirSilence",
    condition: (s) => {
      const choir = s.contacts.filter((c) => c.type === "the-choir" && c.alive);
      return choir.length <= 1 && s.tick > 80;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "The voices are fading. One remains. It is not singing — it is waiting.", tone: "mystery" },
        { text: "ORPHEUS says: 'The silence is not absence. It is anticipation.'", tone: "mystery" },
      ]},
    ],
  },
  // Extraction (migrated + enhanced)
  {
    id: "choir-final",
    zoneId: "the-choir",
    flag: "setpiece:choirFinal",
    condition: (s) => s.phase === "extraction",
    effects: [
      { type: "MODIFY_CREW", filter: { all: true }, morale: 15 },
      { type: "TRANSCRIPT", lines: [
        { text: "The last voice has stopped. The water is still. Extraction is ahead.", tone: "info" },
        { text: "ORPHEUS final note: 'They were not trying to destroy us. They were trying to teach us a frequency.'", tone: "mystery" },
        { text: "What that frequency does is above ORPHEUS's clearance. And yours.", tone: "mystery" },
      ]},
    ],
  },
];

// ─── Graveyard Drift (mimic ambush identity) ─────────────────────────────────

const GRAVEYARD_DRIFT_BEATS: ScenarioBeat[] = [
  // Entry (migrated)
  {
    id: "graveyard-entry",
    zoneId: "graveyard-drift",
    flag: "setpiece:graveyardEntry",
    condition: (s) => s.tick === 10,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "Sonar returns are dense. Dozens of wrecks — some registering hull signatures from conflicts that have no records.", tone: "mystery" },
        { text: "The mimics hide among them. If a wreck starts moving, it is not a wreck.", tone: "warning" },
      ]},
    ],
  },
  // Pre-reveal warning — mimic close and dormant
  {
    id: "graveyard-mimic-close",
    zoneId: "graveyard-drift",
    flag: "scenario:graveyardMimicClose",
    condition: (s) => {
      const mimics = s.contacts.filter((c) => c.type === "mimic" && c.alive && c.monsterStage === "dormant");
      return mimics.some((m) => distanceTo(s.player, m) < 30);
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS anomaly: one of these wrecks has a thermal signature. Wrecks don't have thermal signatures.", tone: "warning" },
        { text: "Recommend caution. If it moves, it is not a wreck.", tone: "info" },
      ]},
    ],
  },
  // Ping wakes mimic
  {
    id: "graveyard-ping-wake",
    zoneId: "graveyard-drift",
    flag: "scenario:graveyardPingWake",
    condition: (s) => {
      if (s.recentPing <= 0) return false;
      const mimics = s.contacts.filter((c) => c.type === "mimic" && c.alive && c.monsterStage === "dormant");
      return mimics.some((m) => distanceTo(s.player, m) < 45);
    },
    effects: [
      { type: "MUTATE_CONTACT", filter: { type: "mimic", alive: true, monsterStage: "dormant" }, mutations: { monsterStage: "stalking" } },
      { type: "TRANSCRIPT", lines: [
        { text: "The ping woke something. A wreck signature just changed bearing. It is not a wreck.", tone: "alert" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
  // Mimic killed — graveyard noticed
  {
    id: "graveyard-mimic-killed",
    zoneId: "graveyard-drift",
    flag: "scenario:graveyardMimicKilled",
    condition: (s) => s.contacts.some((c) => c.type === "mimic" && !c.alive),
    effects: [
      { type: "SET_ALERT", delta: 10 },
      { type: "TRANSCRIPT", lines: [
        { text: "Mimic destroyed. The acoustic debris is settling — but the graveyard noticed.", tone: "warning" },
        { text: "Network alert is climbing. Other things may be waking up.", tone: "warning" },
      ]},
    ],
  },
  // Retaliation — second mimic kill spawns another
  {
    id: "graveyard-retaliation",
    zoneId: "graveyard-drift",
    flag: "scenario:graveyardRetaliation",
    condition: (s) => s.contacts.filter((c) => c.type === "mimic" && !c.alive).length >= 2,
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "mimic", label: "Awakened Wreck", depth: "deep",
        behavior: "stalk", speed: 1.0, hp: 4, spawnMin: 25, spawnMax: 45,
      }, nearPlayer: true, distance: { min: 30, max: 50 } },
      { type: "TRANSCRIPT", lines: [
        { text: "Another wreck just separated from the graveyard floor. The graveyard is fighting back.", tone: "alert" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
];

// ─── Pressure Front (migrated) ───────────────────────────────────────────────

const PRESSURE_FRONT_BEATS: ScenarioBeat[] = [
  {
    id: "pressure-worm",
    zoneId: "pressure-front",
    flag: "setpiece:pressureWorm",
    condition: (s) => s.contacts.some((c) => c.type === "depth-worm" && c.alive && c.monsterStage !== "dormant"),
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "The pressure worm has found us. It moves through the rock — sonar cannot track it reliably.", tone: "alert" },
        { text: "Depth changes confuse it. Do not stay at the same level.", tone: "warning" },
      ]},
      { type: "CUE", cue: "monster" },
    ],
  },
];

// ─── Tutorial: Guided Beats ─────────────────────────────────────────────────

export const TUTORIAL_GUIDED_BEATS: ScenarioBeat[] = [
  // ── Phase 1: Orientation & Movement ──────────────────────────────────────────
  {
    id: "guided-welcome",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedWelcome",
    condition: (s) => s.tick === 2,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: All systems nominal. Beginning guided training sequence.", tone: "info" },
        { text: "ORPHEUS: First, familiarize yourself with your gauges — hull integrity, battery, and noise levels.", tone: "info" },
      ]},
    ],
  },

  // ── Phase 2: First Contact & Combat ──────────────────────────────────────────
  {
    id: "guided-first-contact",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedFirstContact",
    condition: (s) => s.behaviorProfile.pingsIssued >= 1,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Sonar return positive. One submarine contact, slow patrol.", tone: "info" },
        { text: "ORPHEUS: Close to within torpedo range and initiate targeting lock.", tone: "info" },
      ]},
      { type: "CUE", cue: "contact-new" },
    ],
  },
  {
    id: "guided-lock-engaged",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedLockEngaged",
    condition: (s) => s.lockProgress > 0 && s.lockProgress < 100,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Targeting computer active. Maintain heading — lock is building.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-lock-ready",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedLockReady",
    condition: (s) => s.lockProgress >= 100 && s.behaviorProfile.torpedoesFired === 0,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Firing solution complete. Weapon is hot.", tone: "info" },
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
        { text: "ORPHEUS: Target destroyed. Direct hit — excellent shooting, Captain.", tone: "info" },
        { text: "ORPHEUS: Now let's practice advanced maneuvers.", tone: "info" },
      ]},
      { type: "CUE", cue: "success" },
    ],
  },

  // ── Phase 3: Depth & Passive Sonar ───────────────────────────────────────────
  {
    id: "guided-depth-lesson",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedDepthLesson",
    condition: (s) => !!s.sessionFlags["tutorial:firstKill"] && s.tick > 20,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Good kill. Now practice depth management.", tone: "info" },
        { text: "ORPHEUS: Depth affects sonar range, battery drain, and detectability.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-passive-lesson",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedPassiveLesson",
    condition: (s) => !!s.sessionFlags["scenario:guidedDepthLesson"] && s.depthTransitionTicks < 20,
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Good depth control. Now try passive sonar.", tone: "info" },
        { text: "ORPHEUS: Passive mode lets you listen without broadcasting your position.", tone: "info" },
      ]},
    ],
  },

  // ── Phase 4: Stealth & Evasion ───────────────────────────────────────────────
  {
    id: "guided-stealth-setup",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedStealthSetup",
    condition: (s) => !!s.sessionFlags["scenario:guidedPassiveLesson"] && s.player.passiveSonar,
    effects: [
      { type: "SET_SESSION_FLAG", flag: "tutorial:readyForStealth" },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Passive sonar engaged. Good.", tone: "info" },
        { text: "ORPHEUS: Preparing evasion training. Stand by.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-destroyer-spawn",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedDestroyerSpawn",
    condition: (s) => !!s.sessionFlags["tutorial:readyForStealth"] && s.tick > 40,
    effects: [
      { type: "SPAWN_CONTACT", spec: {
        type: "destroyer", label: "Training Patrol DD-7", depth: "periscope",
        behavior: "patrol", speed: 1.2, hp: 5, spawnMin: 50, spawnMax: 65,
      }, nearPlayer: true, distance: { min: 50, max: 65 } },
      { type: "SET_ALERT", delta: 30 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS WARNING: Destroyer on patrol sweep. Active sonar detected.", tone: "warning" },
        { text: "ORPHEUS: Do NOT engage. Destroyers carry depth charges.", tone: "warning" },
        { text: "ORPHEUS: Go silent, deploy countermeasures, and evade.", tone: "info" },
      ]},
      { type: "CUE", cue: "proximity-alert" },
    ],
  },
  {
    id: "guided-quiet-success",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedQuietSuccess",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedDestroyerSpawn"]) return false;
      return s.behaviorProfile.quietCommands >= 1 && s.player.noise < 20;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Noise signature minimal. The destroyer hasn't detected us.", tone: "info" },
        { text: "ORPHEUS: Now try deploying a decoy to draw its attention.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-decoy-deployed",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedDecoyDeployed",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedQuietSuccess"]) return false;
      return s.contacts.some(c => c.type === "decoy" && c.alive);
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Decoy deployed. The destroyer is investigating the false contact.", tone: "info" },
        { text: "ORPHEUS: Try a knuckle turn to create a noise disturbance behind you.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-knuckle-done",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedKnuckleDone",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedDecoyDeployed"]) return false;
      return s.knuckles.length > 0;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Knuckle turn executed. The noise cloud is masking our turn.", tone: "info" },
        { text: "ORPHEUS: Now try bottom sitting — settle on the ocean floor to minimize all signatures.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-bottom-sit",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedBottomSit",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedKnuckleDone"]) return false;
      return s.player.bottomSitting === true;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Sitting on the bottom. All signatures near zero.", tone: "info" },
        { text: "ORPHEUS: The destroyer is passing overhead. Hold position.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-emergency-lesson",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedEmergencyLesson",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedBottomSit"]) return false;
      const destroyer = s.contacts.find(c => c.type === "destroyer" && c.alive);
      if (!destroyer) return true;
      return distanceTo(s.player, destroyer) > 70;
    },
    effects: [
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Destroyer has passed. Outstanding evasion work.", tone: "info" },
        { text: "ORPHEUS: One final maneuver to practice — emergency blow.", tone: "info" },
        { text: "ORPHEUS: Emergency blow is a last-resort rapid ascent. It's loud, but it saves lives.", tone: "info" },
      ]},
    ],
  },
  {
    id: "guided-emergency-done",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedEmergencyDone",
    condition: (s) => {
      if (!s.sessionFlags["scenario:guidedEmergencyLesson"]) return false;
      return s.player.emergencyBlowTicks > 0 || s.player.depth === "surface";
    },
    effects: [
      { type: "SET_SESSION_FLAG", flag: "tutorial:allTrainingComplete" },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: Emergency blow executed. Surfacing rapidly.", tone: "info" },
        { text: "ORPHEUS: All training maneuvers complete. Proceed to extraction.", tone: "info" },
      ]},
      { type: "CUE", cue: "success" },
    ],
  },

  // ── Phase 5: Extraction ──────────────────────────────────────────────────────
  {
    id: "guided-extraction-ready",
    zoneId: "tutorial-guided",
    flag: "scenario:guidedExtractionReady",
    condition: (s) => s.phase === "extraction",
    effects: [
      { type: "MODIFY_PLAYER", battery: 15 },
      { type: "TRANSCRIPT", lines: [
        { text: "ORPHEUS: All training objectives complete. Outstanding performance.", tone: "info" },
        { text: "ORPHEUS: Navigate to the extraction point — marked on your radar.", tone: "info" },
        { text: "ORPHEUS: You've earned your command, Captain.", tone: "info" },
      ]},
    ],
  },
];

// ─── Tutorial: Supervised Beats ─────────────────────────────────────────────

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
        behavior: "patrol", speed: 1.3, hp: 4, spawnMin: 60, spawnMax: 80,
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

// ─── Combined export ─────────────────────────────────────────────────────────

export const SCENARIO_BEATS: ScenarioBeat[] = [
  ...TRAINING_OPS_BEATS,
  ...TUTORIAL_GUIDED_BEATS,
  ...TUTORIAL_SUPERVISED_BEATS,
  ...SILENT_CORRIDOR_BEATS,
  ...NOVEMBER_7_BEATS,
  ...THE_CHOIR_BEATS,
  ...GRAVEYARD_DRIFT_BEATS,
  ...PRESSURE_FRONT_BEATS,
];
