export type ViewMode = "radar" | "waterfall";

export type SpeedMode = "silent" | "standard" | "flank";

export type DepthBand = "surface" | "periscope" | "deep" | "abyss";

export type ContactType = "submarine" | "boat" | "destroyer" | "monster" | "obstacle" | "echo-hunter" | "mimic" | "depth-worm" | "the-choir" | "decoy"
  | "frigate" | "hunter-killer" | "ambush-sub" | "noisemaker-sub" | "barnacle-swarm" | "leviathan";

export type ContactBehavior = "patrol" | "surface-run" | "stalk" | "drift" | "ambush" | "leviathan-patrol";

export type MissionPhase = "briefing" | "hunting" | "extraction" | "complete" | "failed";

export type MissionFamily = "patrol-hunt" | "silent-transit" | "recovery";

export type EndingType =
  | "clean-extraction"
  | "compromised-extraction"
  | "destroyed"
  | "consumed"
  | "depleted"
  // Silent Transit endings
  | "ghost-extraction"       // completed with zero alert
  | "detected-extraction"    // completed but network saw you
  // Recovery endings
  | "artifact-secured"       // recovered the object + extracted
  | "artifact-lost"          // extracted without completing recovery
  | null;

/** Per-family win/fail configuration baked into ZoneTemplate */
export interface MissionFamilyConfig {
  family: MissionFamily;
  // ─── Silent Transit ───
  /** Network alert threshold — exceed this and the corridor collapses */
  alertCeiling?: number;
  /** Kills are optional; each one adds salvage but also alert */
  killAlertPenalty?: number;
  // ─── Recovery ───
  /** Location of the recovery target (relative, same as extractionOffset) */
  recoverySite?: { x: number; y: number };
  /** Ticks the player must hold position at the site to complete recovery */
  recoveryHoldTicks?: number;
  /** Corruption spike per tick while holding at recovery site */
  recoveryCorruptionPerTick?: number;
  /** ORPHEUS narrative lines during recovery hold */
  recoveryNarrative?: string[];
}

export type Speaker = "terminal" | "system" | "captain";

export type EntryTone = "info" | "warning" | "alert" | "mystery";

export type AudioCue = "ping" | "launch" | "damage" | "monster" | "terminal" | "success" | "depth-charge"
  | "explosion" | "proximity-alert" | "contact-new" | "hull-scrape" | "ballast" | "warning" | "torpedo-incoming"
  | "emergency-blow" | "knuckle" | "barnacle" | "sonobuoy" | "collapse" | "leviathan" | "noisemaker";

export type TorpedoType = "standard" | "heavy" | "guided" | "noisemaker";

export type EnemyAiState = "search" | "investigate" | "track" | "firing-solution" | "attack";

export type MonsterStage = "dormant" | "stalking" | "approaching" | "striking";

// ─── New tactical state types ──────────────────────────────────────────────────

export type ThreatLevel = "none" | "green" | "amber" | "red" | "critical";

export type DetectionStage = "undetected" | "detected" | "tracking" | "hot" | "lost";

export type LockStage = "none" | "painted" | "tracked" | "locked" | "fire-ready";

export type LockAxis = "bearing" | "range" | "depth" | "signature";

export type HuntStage = "cold" | "search" | "fix" | "contain" | "kill";

export type ContactSpawnRole =
  | "lead"
  | "escort"
  | "screen"
  | "picket"
  | "lurker"
  | "anomaly"
  | "hazard";

export type ExtractionHeat = "clean" | "hot" | "hunted";

export interface LockSolution {
  targetId: string | null;
  bearing: number;
  range: number;
  depth: number;
  signature: number;
  weakestAxis: LockAxis | null;
}

export interface HuntState {
  stage: HuntStage;
  pressure: number;
  focusX: number | null;
  focusY: number | null;
  radius: number;
  bearing: number | null;
  sourceIds: string[];
}

// ─── Parser types ─────────────────────────────────────────────────────────────

export type IntentKind =
  | "action"
  | "query-status"
  | "query-topic"
  | "question"
  | "follow-up"
  | "fallback";

export interface EntityRef {
  /** The matched surface word from the player's input */
  noun: string;
  /** Canonical category key used for rule matching */
  canonical: string;
}

export interface ParsedCommand {
  raw: string;
  normalized: string;
  intent: IntentKind;
  verb: string | null;
  entity: EntityRef | null;
  followUp: boolean;
  isAmbiguous: boolean;
  ambiguityHint?: string;
}

export interface ConversationState {
  recentTopic: string | null;
  recentEntity: string | null;
  lastRuleId: string | null;
  failureCooldown: number;
}

// ─── Behavior tracking ───────────────────────────────────────────────────────

export interface BehaviorProfile {
  pingsIssued: number;
  torpedoesFired: number;
  quietCommands: number;
  warningsIgnored: number;
  nearDeathCount: number;
  killCount: number;
  ticksAtSilent: number;
  ticksAtFlank: number;
  lastWarningTick: number;
  lastWarningHeeded: boolean;
}

export const DEFAULT_BEHAVIOR_PROFILE: BehaviorProfile = {
  pingsIssued: 0,
  torpedoesFired: 0,
  quietCommands: 0,
  warningsIgnored: 0,
  nearDeathCount: 0,
  killCount: 0,
  ticksAtSilent: 0,
  ticksAtFlank: 0,
  lastWarningTick: -100,
  lastWarningHeeded: true,
};

// ─── Scenario beat system ────────────────────────────────────────────────────

export type ScenarioEffect =
  | { type: "TRANSCRIPT"; lines: { text: string; tone: EntryTone }[] }
  | { type: "CUE"; cue: AudioCue }
  | { type: "SPAWN_CONTACT"; spec: EnemySpec; nearPlayer?: boolean; distance?: { min: number; max: number }; aiState?: EnemyAiState }
  | { type: "MUTATE_CONTACT"; filter: ScenarioContactFilter; mutations: Partial<Pick<Contact, "aiState" | "alertLevel" | "speed" | "monsterStage">> }
  | { type: "SET_ALERT"; delta?: number; absolute?: number }
  | { type: "SET_OBJECTIVE_FLAG"; key: string; value: string | number | boolean }
  | { type: "SET_SESSION_FLAG"; flag: string; value?: boolean }
  | { type: "MODIFY_PLAYER"; hull?: number; battery?: number; noise?: number; stress?: number }
  | { type: "MODIFY_CREW"; filter: ScenarioCrewFilter; morale?: number; fatigue?: number; corruptionExposure?: number };

export interface ScenarioContactFilter {
  type?: string;
  alive?: boolean;
  label?: string;
  monsterStage?: MonsterStage;
}

export interface ScenarioCrewFilter {
  all?: boolean;
  station?: StationId;
  trait?: CrewTrait;
  alive?: boolean;
}

export interface ScenarioBeat {
  id: string;
  zoneId: string;
  /** Session flag set to prevent re-firing */
  flag: string;
  /** Condition predicate evaluated against game state */
  condition: (s: GameState) => boolean;
  /** Ordered list of effects to apply */
  effects: ScenarioEffect[];
  /** Only fire if route/content consequence flags match */
  routeGate?: Partial<RouteConsequences & ContentConsequences>;
}

// ─── Incident attribution ───────────────────────────────────────────────────

export interface IncidentEvent {
  tick: number;
  category: "detection" | "alert" | "damage" | "fire" | "objective" | "spawn";
  source: string;
  description: string;
  delta?: number;
}

// ─── Crew management types ───────────────────────────────────────────────────

export type CrewRole = "sonar" | "weapons" | "helm" | "engineer" | "medic";

export type StationId = "sonar" | "torpedo" | "helm" | "reactor" | "sickbay";

export type CrewTrait =
  | "steady"       // slower fatigue gain
  | "sharp-ears"   // sonar bonus
  | "cold-blooded" // weapons lock bonus
  | "quiet-hands"  // noise reduction at helm
  | "deep-diver"   // less stress at abyss
  | "faithful"     // corruption resistance
  | "haunted"      // corruption vulnerability, but starts with high skill
  | "veteran"      // all-round small bonus
  | "nervous"      // faster fatigue, spreads morale loss
  | "loner";       // no adjacency morale effects

export type CrewCondition =
  | "healthy"
  | "fatigued"     // fatigue >60: performance -20%
  | "exhausted"    // fatigue >85: performance -50%, events trigger
  | "injured"      // hull damage: performance -40%, needs sickbay
  | "critical"     // severe injury: performance -80%, may die without medic
  | "shaken"       // morale <25: performance -15%, may refuse orders
  | "corrupted"    // corruption > threshold: unreliable
  | "dead";

export interface CrewScar {
  zoneId: string;
  description: string;
}

export interface CrewCommendation {
  zoneId: string;
  action: string;
}

export interface CrewHistory {
  scars: CrewScar[];
  commendations: CrewCommendation[];
  deadComrades: string[];
  zonesServed: number;
}

export const DEFAULT_CREW_HISTORY: CrewHistory = {
  scars: [],
  commendations: [],
  deadComrades: [],
  zonesServed: 0,
};

export interface CrewMember {
  id: string;
  name: string;
  role: CrewRole;              // preferred role (bonus when matched to station)
  trait: CrewTrait;
  skill: number;               // 40-100, affects station efficiency
  fatigue: number;             // 0-100
  morale: number;              // 0-100
  injury: number;              // 0 = none, 1-100 severity
  corruptionExposure: number;  // personal corruption level
  corruptionThreshold: number; // condition becomes "corrupted" at this level
  station: StationId | null;   // current assignment (null = resting)
  alive: boolean;
  ticksSinceRest: number;      // continuous ticks on station
  ticksInSickbay: number;      // healing counter
  history: CrewHistory;
}

export interface CrewStationStatus {
  pressure: number;       // 0-100 workload at the station
  readiness: number;      // 0-100 ability to answer fresh orders
  operatorId: string | null;
  lastOrderTick: number;
}

export interface CrewDilemma {
  id: string;
  crewId: string;           // which crew member triggered this
  text: string;             // ORPHEUS narrates the situation
  options: DilemmaOption[];
  tick: number;
  urgent: boolean;
}

export interface DilemmaOption {
  label: string;
  effect: CrewDilemmaEffect;
}

export type CrewDilemmaEffect =
  | { type: "MODIFY_CREW"; crewId: string; fatigue?: number; morale?: number; injury?: number; corruptionExposure?: number }
  | { type: "KILL_CREW"; crewId: string }
  | { type: "MODIFY_GLOBAL"; stress?: number; noise?: number; hull?: number; damageControl?: number; commandHeat?: number }
  | { type: "MODIFY_STATION"; station: StationId; pressure?: number; readiness?: number }
  | { type: "REASSIGN_CREW"; crewId: string; station: StationId | null }
  | { type: "COMPOSITE"; effects: CrewDilemmaEffect[] };

export interface CrewCommsEntry {
  id: string;
  speaker: "crew" | "captain" | "orpheus";
  crewName?: string;             // which crew member is speaking
  text: string;
  tick: number;
  options?: CrewCommsOption[];    // available responses (if any, last entry only)
}

export interface CrewCommsOption {
  label: string;
  responseText: string;          // what the captain "says"
  effect: CrewDilemmaEffect;
  followUpId?: string;           // chain to another conversation topic
}

export interface CrewRoster {
  members: CrewMember[];
  activeDilemma: CrewDilemma | null;
  lastEventTick: number;
  commsLog: CrewCommsEntry[];         // messages center log
  activeConvoCrewId: string | null;   // crew member currently in conversation
  stationStatus: Record<StationId, CrewStationStatus>;
  damageControl: number;
  commandHeat: number;
}

export interface StationEfficiency {
  sonar: number;    // 0.3-1.3 multiplier on ping range + passive detection
  weapons: number;  // 0.3-1.3 multiplier on lock speed
  helm: number;     // 0.3-1.3 inverse multiplier on noise output
  reactor: number;  // 0.3-1.3 inverse multiplier on battery drain
  sickbay: number;  // 0.0-1.0 healing rate for injured crew
}

// ─── Environmental feature types ──────────────────────────────────────────────

export interface ThermalVent {
  id: string;
  x: number;
  y: number;
  radius: number;       // effect radius (~25-35u)
  noiseLevel: number;   // ambient noise level (~50)
  depth: DepthBand;
}

export interface CollapseWall {
  id: string;
  x: number;
  y: number;
  radius: number;       // blocking radius when collapsed
  depth: DepthBand;
  collapsed: boolean;
}

export interface Sonobuoy {
  id: string;
  x: number;
  y: number;
  depth: DepthBand;
  ticksRemaining: number;
  sourceId: string;     // hunter-killer that deployed it
}

export interface Knuckle {
  id: string;
  x: number;
  y: number;
  depth: DepthBand;
  ticksRemaining: number;
}

export interface NoiseCloud {
  id: string;
  x: number;
  y: number;
  radius: number;
  ticksRemaining: number;
}

export interface DirectionalAlert {
  bearing: number;
  distance: number;
  type: ContactType;
  label: string;
}

// ─── Game entity types ─────────────────────────────────────────────────────────

export interface PlayerState {
  x: number;
  y: number;
  heading: number;
  speed: SpeedMode;
  depth: DepthBand;
  hull: number;
  battery: number;
  noise: number;
  torpedoes: number;
  stress: number;
  quietTicks: number;
  bottomSitting: boolean;
  emergencyBlowTicks: number;
  passiveSonar: boolean;
  barnacleCount: number;
  flankTicks: number;           // consecutive ticks at flank (for barnacle removal)
  noisemakerTorpedoes: number;  // separate ammo for noisemaker torpedoes
}

export interface Contact {
  id: string;
  type: ContactType;
  label: string;
  x: number;
  y: number;
  heading: number;
  speed: number;
  depth: DepthBand;
  alive: boolean;
  hp: number;
  behavior: ContactBehavior;
  revealedTicks: number;
  seenByPeriscope: boolean;
  // Enemy AI (submarines and boats)
  aiState: EnemyAiState;
  alertLevel: number;
  lastKnownPlayerX: number | null;
  lastKnownPlayerY: number | null;
  // Submarine-specific firing mechanics
  firingCooldown: number;
  detectionConfidence: number;
  // Monster progression
  monsterStage: MonsterStage;
  // Boat detection pressure timer
  detectionTimer: number;
  // New enemy variant fields
  ambushRevealed: boolean;        // ambush-sub: has broken cover
  noiseDecoyCount: number;        // noisemaker-sub: remaining decoys
  patrolRoute: { x: number; y: number }[] | null;  // leviathan: waypoints
  patrolRouteIndex: number;       // leviathan: current waypoint
  helicopterCooldown: number;     // hunter-killer: ticks until sonobuoy drop
  towedArrayAngle: number;        // frigate: towed array direction
  spawnGroupId: string | null;
  spawnRole: ContactSpawnRole;
  anchorX: number;
  anchorY: number;
  patrolRadius: number;
}

export interface DepthCharge {
  id: string;
  x: number;
  y: number;
  targetDepth: DepthBand;
  currentDepthIndex: number; // falls through depth bands (0=surface, 3=abyss)
  ticksToDetonate: number;
  exploded: boolean;
}

/** Enemy torpedo projectile traveling toward the player */
export interface IncomingTorpedo {
  id: string;
  /** Origin position (where the enemy fired from) */
  startX: number;
  startY: number;
  /** Target position (player position at time of firing) */
  targetX: number;
  targetY: number;
  /** Current interpolated position */
  x: number;
  y: number;
  depth: DepthBand;
  createdTick: number;
  /** Total ticks to reach target */
  duration: number;
  /** Damage on impact */
  damage: number;
  /** Source label for log messages */
  sourceLabel: string;
  exploded: boolean;
}

/** Visual-only torpedo trail rendered on radar after firing */
export interface TorpedoTrail {
  id: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  createdTick: number;
  duration: number;     // total ticks to animate travel
  hit: boolean;         // true = impact, false = miss/passthrough
}

export interface MissionObjective {
  requiredSubs: number;
  requiredBoats: number;
  subsDestroyed: number;
  boatsDestroyed: number;
  extraction: {
    x: number;
    y: number;
  };
  // ─── Mission family tracking ───
  family: MissionFamily;
  // Silent Transit: kills are optional, alert is the real threat
  alertCeiling: number;        // 0 = unused (patrol-hunt)
  killAlertPenalty: number;    // extra alert per kill in transit missions
  // Recovery: hold at site
  recoverySite: { x: number; y: number } | null;
  recoveryHoldTicks: number;   // ticks needed
  recoveryProgress: number;    // ticks completed so far
  recoveryComplete: boolean;
  recoveryCorruptionPerTick: number;
  /** Authored narrative lines for recovery milestones (from zone template) */
  recoveryNarrative: string[];
}

export interface TerminalEntry {
  id: string;
  speaker: Speaker;
  text: string;
  tone: EntryTone;
  tick: number;
}

export interface GameSettings {
  muted: boolean;
  textScale: number;           // 0.8-1.5, default 1.0
  highContrast: boolean;
  reduceMotion: boolean;
  softenCorruption: boolean;
  keyBindings: Record<string, string>;
}

export const DEFAULT_KEY_BINDINGS: Record<string, string> = {
  turnLeft: "a", turnRight: "d", silent: "1", standard: "2", flank: "3",
  ping: " ", lock: "l", fire: "f", quiet: "q", decoy: "g",
  bottomSit: "b", emergencyBlow: "e", knuckle: "k", passiveSonar: "p",
  help: "?", map: "`", pause: "Escape",
};

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  muted: false,
  textScale: 1.0,
  highContrast: false,
  reduceMotion: false,
  softenCorruption: false,
  keyBindings: { ...DEFAULT_KEY_BINDINGS },
};

export interface UnlockRecord {
  lore: string[];
  endings: string[];
  settings: GameSettings;
}

// ─── Dialogue rule system ──────────────────────────────────────────────────────

export interface DialogueCondition {
  phase?: MissionPhase[];
  minHull?: number;
  maxHull?: number;
  minBattery?: number;
  maxBattery?: number;
  minNoise?: number;
  maxNoise?: number;
  minStress?: number;
  maxStress?: number;
  depth?: DepthBand[];
  view?: ViewMode[];
  hasTarget?: boolean;
  hasLore?: string;
  noLore?: string;
  sessionFlag?: string;
  noSessionFlag?: string;
  compromised?: boolean;
  monsterStage?: MonsterStage[];
  hasEnemyFiringSolution?: boolean;
  minNetworkAlert?: number;
  extractionHeat?: ExtractionHeat[];
  hasSeenEnding?: string;
  minCorruption?: number;
  maxCorruption?: number;
}

export interface DialogueContext {
  state: GameState;
  command: ParsedCommand;
  conversation: ConversationState;
}

export interface DialogueRule {
  id: string;
  /** Higher priority rules are evaluated first */
  priority: number;
  /** If set, command intent must be one of these */
  intents?: IntentKind[];
  /** Verb canonical values that must match */
  verbs?: string[];
  /** Entity canonical values that must match */
  nouns?: string[];
  /** Legacy keyword fallback: any match in normalized input triggers this rule */
  keywords?: string[];
  /** Game-state conditions that must all pass */
  conditions?: DialogueCondition;
  responseFactory: (context: DialogueContext) => string[];
  tone?: EntryTone;
  action?:
    | { type: "PING" }
    | { type: "SET_VIEW"; view: ViewMode }
    | { type: "SET_DEPTH"; depth: DepthBand }
    | { type: "SET_SPEED"; speed: SpeedMode }
    | { type: "LOCK_TARGET" }
    | { type: "FIRE" }
    | { type: "QUIET" }
    | { type: "DEPLOY_DECOY" }
    | { type: "SET_SESSION_FLAG"; flag: string }
    | { type: "UNLOCK_LORE"; lore: string }
    | { type: "REASSIGN_CREW"; crewId: string; station: StationId | null }
    | { type: "RESOLVE_DILEMMA"; optionIndex: number }
    | { type: "BOTTOM_SIT" }
    | { type: "EMERGENCY_BLOW" }
    | { type: "KNUCKLE_TURN" }
    | { type: "TOGGLE_PASSIVE_SONAR" }
    | { type: "FIRE_NOISEMAKER" };
}

export interface HudSnapshot {
  distance: number;
  bearing: number;
  relativeBearing: number;
  visible: boolean;
  targetable: boolean;
}

// ─── Top-level game state ──────────────────────────────────────────────────────

export interface GameState {
  seed: number;
  tick: number;
  phase: MissionPhase;
  activeView: ViewMode;
  player: PlayerState;
  contacts: Contact[];
  depthCharges: DepthCharge[];
  incomingTorpedoes: IncomingTorpedo[];
  torpedoTrails: TorpedoTrail[];
  objective: MissionObjective;
  transcript: TerminalEntry[];
  targetId: string | null;
  lockSolution: LockSolution;
  lockProgress: number;
  pingCooldown: number;
  pingFlash: number;
  recentPing: number;
  compromised: boolean;
  ending: EndingType;
  unlockRecord: UnlockRecord;
  responseMemory: Record<string, number>;
  sessionFlags: Record<string, boolean>;
  lastCue: AudioCue | null;
  lastCueNonce: number;
  conversation: ConversationState;
  // Tactical state
  extractionHeat: ExtractionHeat;
  hunt: HuntState;
  networkAlertLevel: number;
  // Loadout modifiers (applied from campaign loadout at mission start)
  loadoutMods: LoadoutMods;
  // Decoy system
  decoyCount: number;
  // Depth transition tracking
  depthTransitionTicks: number; // ticks since last depth change (0 = just changed)
  previousDepth: DepthBand;     // depth before last transition
  // Narrative systems
  corruption: number;           // 0 in standalone, set by campaign reducer
  behaviorProfile: BehaviorProfile;
  // Crew management
  crewRoster: CrewRoster;
  stationEfficiency: StationEfficiency;
  // Monster encounter timer — tick when a monster was last near the player
  lastMonsterEncounterTick: number;
  monsterSpawnCounter: number; // how many forced spawns have occurred
  // New environmental features
  thermalVents: ThermalVent[];
  collapseWalls: CollapseWall[];
  sonobuoys: Sonobuoy[];
  knuckles: Knuckle[];
  noiseClouds: NoiseCloud[];
  directionalAlerts: DirectionalAlert[];
  highTensionTicks: number;
  // Incident attribution feed
  incidents: IncidentEvent[];
  // Tutorial progress tracking (undefined = no tutorial active)
  tutorialProgress?: TutorialProgress | null;
}

// ─── Tutorial types ──────────────────────────────────────────────────────────

export interface TutorialStep {
  id: string;
  instruction: string;
  detail: string[];
  highlightKeys?: string[];
  highlightGauge?: string;
  /** Ghost text to show in the terminal input placeholder during this step */
  ghostText?: string | ((state: GameState) => string);
  /** Guided command lessons can validate terminal input before it is accepted. */
  expectedCommand?: string | string[];
  commandValidator?: (input: string, state: GameState) => TutorialCommandValidationResult;
  /** Section this step belongs to (for milestone celebrations) */
  section?: TutorialSection;
  /** Escalating help messages when stuck (shown at 40/70/100+ stuck ticks) */
  stuckHelp?: string[];
  /** Focused "why this matters" explanation shown from the tutorial help overlay. */
  tacticalWhy?: string | string[];
  /** Mark a step as retryable from a stored game-state checkpoint. */
  checkpoint?: boolean;
  /** If this returns a reason key, the tutorial rewinds to the checkpoint and retries. */
  failureCondition?: (prev: GameState, next: GameState) => string | null;
  /** Optional per-reason coaching lines used after a checkpoint retry. */
  failureCoaching?: Record<string, string[]>;
  /** Adaptive overrides applied from the current tutorial skill rating. */
  difficultyScaling?: {
    easy?: TutorialStepOverride;
    hard?: TutorialStepOverride;
  };
  allowedActions: Array<GameAction["type"]> | "all";
  completionCondition: (state: GameState) => boolean;
  autoAdvanceDelay?: number;
  minTick?: number;
  /** Waypoint target for radar marker: "nearest-contact" | "extraction" */
  waypointTarget?: "nearest-contact" | "extraction";
  /** Large text overlay shown on the radar display during this step */
  radarPrompt?: RadarPrompt;
  /** Animated arrow pointing to a key element on the radar */
  radarArrow?: RadarArrow;
  /** Pulsing highlight ring or zone on the radar */
  radarHighlight?: RadarHighlight;
}

export interface RadarPrompt {
  text: string;
  subtext?: string;
  position?: "top" | "center" | "bottom";
  style?: "action" | "observe" | "warning";
}

export interface RadarArrow {
  target: "nearest-contact" | "extraction" | "gauge" | "bearing";
  label?: string;
  gaugeName?: string;
}

export interface RadarHighlight {
  type: "contact-ring" | "zone" | "depth-indicator" | "gauge-callout";
  pulseSpeed?: number;
  label?: string;
}

export type TutorialSection = "orientation" | "movement" | "combat" | "stealth" | "terminal" | "crew" | "evasion" | "extraction";

export interface TutorialStepOverride {
  instruction?: string;
  detail?: string[];
  highlightKeys?: string[];
  highlightGauge?: string;
  ghostText?: string | ((state: GameState) => string);
  expectedCommand?: string | string[];
  commandValidator?: (input: string, state: GameState) => TutorialCommandValidationResult;
  section?: TutorialSection;
  stuckHelp?: string[];
  tacticalWhy?: string | string[];
  checkpoint?: boolean;
  failureCondition?: (prev: GameState, next: GameState) => string | null;
  failureCoaching?: Record<string, string[]>;
  allowedActions?: Array<GameAction["type"]> | "all";
  completionCondition?: (state: GameState) => boolean;
  autoAdvanceDelay?: number;
  minTick?: number;
  waypointTarget?: "nearest-contact" | "extraction";
  radarPrompt?: RadarPrompt;
  radarArrow?: RadarArrow;
  radarHighlight?: RadarHighlight;
}

export interface TutorialCommandValidationResult {
  valid: boolean;
  hint?: string;
  ghostText?: string | null;
}

export interface TutorialPerformance {
  stepsCompleted: number;
  avgCompletionTicks: number;
  retriesTotal: number;
  damagesTaken: number;
  missedShots: number;
  skillRating: number;
}

export interface TutorialToast {
  kind: "nudge" | "recall" | "retry" | "validation";
  lines: string[];
  tick: number;
}

export interface RecallTrigger {
  id: string;
  condition: (state: GameState) => boolean;
  message: string;
  flag: string;
}

export interface TutorialNudge {
  id: string;
  flag: string;
  tickThreshold: number;
  condition: (state: GameState) => boolean;
  message: string[];
  /** Escalation messages (shown at 2nd and 3rd repeat) */
  escalation?: string[][];
  priority: number;
}

export interface TutorialProgress {
  mode: "guided" | "supervised";
  currentStepIndex: number;
  stepCompletedTick: number | null;
  stepEnteredTick: number;
  nudgeTick: number;
  completedStepIds: string[];
  stuckTicks: number;
  lastActionTick: number;
  /** Last blocked action type (for visual feedback) */
  blockedAction?: string | null;
  blockedAtTick?: number;
  /** Completed tutorial sections for milestone celebrations */
  completedSections?: TutorialSection[];
  /** Currently celebrating section (set for a few ticks) */
  celebratingSection?: TutorialSection | null;
  celebrationTick?: number;
  /** Skills the player has demonstrated (for debrief checklist) */
  demonstratedSkills?: Record<string, boolean>;
  /** Nudge escalation counters: nudgeId → number of times condition was met */
  nudgeEscalation?: Record<string, number>;
  /** Rolling measure of how the player is performing across tutorial steps. */
  performance: TutorialPerformance;
  /** Snapshot used for checkpoint retries. Stored without nested checkpoint snapshots. */
  checkpointSnapshot?: GameState | null;
  checkpointStepId?: string | null;
  retryCount: number;
  retriesByStep?: Record<string, number>;
  lastFailureReason?: string | null;
  skipAvailable?: boolean;
  lastAcceptedCommand?: string | null;
  commandFeedback?: TutorialCommandValidationResult | null;
  commandFeedbackTick?: number;
  latestToast?: TutorialToast | null;
}

export interface LoadoutMods {
  sonarRangeMultiplier: number;   // 1.0 / 1.15 / 1.3
  damageMultiplier: number;       // 1.0 / 0.85 / 0.7 (incoming damage)
  batteryDrainMultiplier: number; // 1.0 / 0.85 / 0.7
  torpedoType: TorpedoType;
}

export const DEFAULT_LOADOUT_MODS: LoadoutMods = {
  sonarRangeMultiplier: 1.0,
  damageMultiplier: 1.0,
  batteryDrainMultiplier: 1.0,
  torpedoType: "standard",
};

export type GameAction =
  | { type: "NO_OP" }
  | { type: "TICK" }
  | { type: "TURN"; delta: number }
  | { type: "SET_SPEED"; speed: SpeedMode }
  | { type: "STEP_DEPTH"; delta: 1 | -1 }
  | { type: "SET_DEPTH"; depth: DepthBand }
  | { type: "SET_VIEW"; view: ViewMode }
  | { type: "PING" }
  | { type: "QUIET" }
  | { type: "LOCK_TARGET" }
  | { type: "FIRE" }
  | { type: "DEPLOY_DECOY" }
  | { type: "TERMINAL_INPUT"; input: string }
  | { type: "RESTART"; seed?: number }
  | { type: "LOAD_UNLOCKS"; unlocks: UnlockRecord }
  | { type: "SET_MUTED"; muted: boolean }
  | { type: "SET_SESSION_FLAG"; flag: string }
  | { type: "UNLOCK_LORE"; lore: string }
  | { type: "REASSIGN_CREW"; crewId: string; station: StationId | null }
  | { type: "RESOLVE_DILEMMA"; optionIndex: number }
  | { type: "CREW_COMMS_START"; crewId: string }
  | { type: "CREW_COMMS_RESPOND"; optionIndex: number }
  | { type: "BOTTOM_SIT" }
  | { type: "EMERGENCY_BLOW" }
  | { type: "KNUCKLE_TURN" }
  | { type: "TOGGLE_PASSIVE_SONAR" }
  | { type: "FIRE_NOISEMAKER" }
  | { type: "TUTORIAL_SKIP_STEP" }
  | { type: "SET_SETTINGS"; settings: Partial<GameSettings> };

// ─── Campaign types ──────────────────────────────────────────────────────────

export type CampaignScreen =
  | "title"
  | "campaign-map"
  | "loadout"
  | "mission"
  | "debrief"
  | "game-over"
  | "victory";

export type MonsterPresence = "none" | "distant" | "active" | "aggressive";

export interface EnemySpec {
  type: ContactType;
  label: string;
  depth: DepthBand;
  behavior: ContactBehavior;
  speed: number;
  hp: number;
  spawnMin: number;
  spawnMax: number;
}

export interface ObstacleSpec {
  label: string;
  depth: DepthBand;
  spawnMin: number;
  spawnMax: number;
}

export interface ZoneTemplate {
  id: string;
  tier: number;
  name: string;
  briefing: string[];
  enemies: EnemySpec[];
  obstacles: ObstacleSpec[];
  requiredKills: { subs: number; boats: number };
  extractionOffset: { x: number; y: number };
  monsterPresence: MonsterPresence;
  corruptionGain: number;
  baseSalvage: number;
  /** Mission family — determines win/fail rules and debrief flavor */
  familyConfig?: MissionFamilyConfig;
  /** Bespoke debrief lines keyed by ending type */
  debriefNarrative?: Record<string, string[]>;
  /** Route consequence hints shown on campaign map */
  routeHint?: string;
}

export interface ZoneGraph {
  start: string;
  edges: Record<string, string[]>;
  finalZone: string;
}

export type UpgradeId =
  | "sonar-2"
  | "sonar-3"
  | "hull-1"
  | "hull-2"
  | "battery-1"
  | "battery-2"
  | "torpedo-extra"
  | "torpedo-heavy"
  | "torpedo-guided"
  | "torpedo-noisemaker"
  | "stealth-coating"
  | "decoy"
  | "passive-sonar";

export interface Loadout {
  sonarRange: 1 | 2 | 3;
  hullPlating: 0 | 1 | 2;
  batteryCapacity: 0 | 1 | 2;
  torpedoCapacity: number;
  torpedoType: TorpedoType;
  stealthCoating: boolean;
  decoyCount: number;
  noisemakerTorpedoes: number;
  passiveSonarUnlocked: boolean;
}

export interface RunState {
  seed: number;
  zoneGraph: ZoneGraph;
  currentZoneId: string | null;
  completedZones: string[];
  zoneDepth: number;
  loadout: Loadout;
  salvage: number;
  corruption: number;
  // Crew persistence across zones
  crew: CrewMember[];
  recruitPool: CrewMember[];
  crewLostTotal: number;
  // Route consequence tracking
  routeConsequences: RouteConsequences;
  // Content consequence tracking (non-numeric campaign effects)
  contentConsequences: ContentConsequences;
  // Names of all crew lost this run (for memorial references)
  deadCrewNames: string[];
  // Campaign-spanning tutorial and recall flags bridged into mission sessionFlags.
  sessionFlags: Record<string, boolean>;
  // Performance carries from guided training into the supervised tutorial mission.
  tutorialPerformance: TutorialPerformance | null;
}

export interface RouteConsequences {
  /** Corridor burned — future stealth missions get +15 starting alert */
  corridorBurned: boolean;
  /** November-7 data recovered — unlocks intel for final zone */
  artifactRecovered: boolean;
  /** Ghost run achieved — next zone gets crew morale boost */
  ghostRunCount: number;
  /** Total kills across all zones — affects enemy preparedness */
  totalKills: number;
  /** Zones completed without crew loss — affects recruit quality */
  cleanZoneStreak: number;
}

export interface ContentConsequences {
  /** totalKills > 10 → later zones have adapted patrol patterns */
  enemyAdapted: boolean;
  /** Crew died → later debriefs/comms reference them */
  crewMemorialized: boolean;
  /** Artifact recovered + specific zone → intel advantage */
  decodedArtifact: boolean;
  /** cleanZoneStreak >= 3 → elite recruit in pool */
  eliteRecruitUnlocked: boolean;
}

export const DEFAULT_CONTENT_CONSEQUENCES: ContentConsequences = {
  enemyAdapted: false,
  crewMemorialized: false,
  decodedArtifact: false,
  eliteRecruitUnlocked: false,
};

export interface CampaignState {
  screen: CampaignScreen;
  run: RunState | null;
  mission: GameState | null;
  unlockRecord: UnlockRecord;
  lastDebrief: DebriefResult | null;
}

export interface DebriefResult {
  zoneName: string;
  ending: EndingType;
  killsSubs: number;
  killsBoats: number;
  hullRemaining: number;
  networkAlert: number;
  ticksElapsed: number;
  salvageEarned: number;
  corruptionGained: number;
  crewLost: string[];
  crewInjured: string[];
  /** Mission family for debrief display */
  family: MissionFamily;
  /** Bespoke narrative lines for this specific ending */
  narrativeLines: string[];
  /** Family-specific bonus/penalty label */
  familyBonusLabel: string;
  /** Family-specific bonus/penalty salvage amount */
  familyBonusSalvage: number;
  /** Post-mission coaching tips based on what happened */
  coachingLines: string[];
  /** Post-mission notes on what went well (success analysis) */
  successNotes: string[];
  /** Aggregated incident counts for debrief display */
  incidentSummary: { category: string; count: number }[];
  /** Tutorial skills checklist (only present for tutorial zones) */
  skillsChecklist?: { skill: string; demonstrated: boolean }[];
}

export type CampaignAction =
  | { type: "START_RUN"; seed?: number }
  | { type: "CHOOSE_ZONE"; zoneId: string }
  | { type: "START_ZONE" }
  | { type: "MISSION_ACTION"; action: GameAction }
  | { type: "BUY_UPGRADE"; upgrade: UpgradeId }
  | { type: "CONTINUE_TO_NEXT_ZONE" }
  | { type: "RESTART_RUN" }
  | { type: "RETURN_TO_TITLE" }
  | { type: "RESUME_RUN"; run: RunState }
  | { type: "LOAD_CAMPAIGN_UNLOCKS"; unlocks: UnlockRecord }
  | { type: "ASSIGN_CREW"; crewId: string; station: StationId | null }
  | { type: "RECRUIT_CREW"; crewId: string }
  | { type: "DISMISS_CREW"; crewId: string };
