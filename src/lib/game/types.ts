export type ViewMode = "radar" | "waterfall";

export type SpeedMode = "silent" | "standard" | "flank";

export type DepthBand = "surface" | "periscope" | "deep" | "abyss";

export type ContactType = "submarine" | "boat" | "destroyer" | "monster" | "obstacle" | "echo-hunter" | "mimic" | "depth-worm" | "the-choir" | "decoy";

export type ContactBehavior = "patrol" | "surface-run" | "stalk" | "drift";

export type MissionPhase = "briefing" | "hunting" | "extraction" | "complete" | "failed";

export type EndingType =
  | "clean-extraction"
  | "compromised-extraction"
  | "destroyed"
  | "consumed"
  | "depleted"
  | null;

export type Speaker = "terminal" | "system" | "captain";

export type EntryTone = "info" | "warning" | "alert" | "mystery";

export type AudioCue = "ping" | "launch" | "damage" | "monster" | "terminal" | "success" | "depth-charge"
  | "explosion" | "proximity-alert" | "contact-new" | "hull-scrape" | "ballast" | "warning" | "torpedo-incoming";

export type TorpedoType = "standard" | "heavy" | "guided";

export type EnemyAiState = "search" | "investigate" | "track" | "firing-solution" | "attack";

export type MonsterStage = "dormant" | "stalking" | "approaching" | "striking";

// ─── New tactical state types ──────────────────────────────────────────────────

export type ThreatLevel = "none" | "green" | "amber" | "red" | "critical";

export type DetectionStage = "undetected" | "detected" | "tracking" | "hot" | "lost";

export type LockStage = "none" | "painted" | "tracked" | "locked" | "fire-ready";

export type ExtractionHeat = "clean" | "hot" | "hunted";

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
  | { type: "MODIFY_GLOBAL"; stress?: number; noise?: number; hull?: number }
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
}

export interface StationEfficiency {
  sonar: number;    // 0.3-1.3 multiplier on ping range + passive detection
  weapons: number;  // 0.3-1.3 multiplier on lock speed
  helm: number;     // 0.3-1.3 inverse multiplier on noise output
  reactor: number;  // 0.3-1.3 inverse multiplier on battery drain
  sickbay: number;  // 0.0-1.0 healing rate for injured crew
}

// ─── Scenario beat types ─────────────────────────────────────────────────────

export type ScenarioBeatEffect =
  | { type: "TRANSCRIPT"; lines: Array<{ text: string; tone: EntryTone }> }
  | { type: "CUE"; cue: AudioCue }
  | { type: "SET_SESSION_FLAG"; flag: string }
  | { type: "SPAWN_CONTACT"; spec: { type: ContactType; label: string; depth: DepthBand; behavior: ContactBehavior; speed: number; hp: number }; nearPlayer: boolean; distance: { min: number; max: number } }
  | { type: "SET_ALERT"; delta: number }
  | { type: "MODIFY_PLAYER"; battery?: number; hull?: number };

export interface ScenarioBeat {
  id: string;
  zoneId: string;
  flag: string;
  condition: (s: GameState) => boolean;
  effects: ScenarioBeatEffect[];
}

// ─── Tutorial types ──────────────────────────────────────────────────────────

export interface TutorialProgress {
  mode: "guided" | "supervised";
  currentStepIndex: number;
  stepCompletedTick: number | null;
  nudgeTick: number;
  completedStepIds: string[];
  stuckTicks: number;
  lastActionTick: number;
}

export interface TutorialStep {
  id: string;
  instruction: string;
  detail: string[];
  highlightKeys?: string[];
  highlightGauge?: string;
  allowedActions: Array<GameAction["type"]> | "all";
  completionCondition: (state: GameState) => boolean;
  autoAdvanceDelay?: number;
  minTick?: number;
}

export interface TutorialNudge {
  id: string;
  flag: string;
  tickThreshold: number;
  condition: (state: GameState) => boolean;
  message: string[];
  priority: number;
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
}

export interface TerminalEntry {
  id: string;
  speaker: Speaker;
  text: string;
  tone: EntryTone;
  tick: number;
}

export interface UnlockRecord {
  lore: string[];
  endings: string[];
  settings: {
    muted: boolean;
  };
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
    | { type: "RESOLVE_DILEMMA"; optionIndex: number };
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
  // Tutorial system
  tutorialProgress?: TutorialProgress | null;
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
  | { type: "CREW_COMMS_RESPOND"; optionIndex: number };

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

export type MissionFamily = "patrol-hunt" | "silent-transit" | "recovery";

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
  familyConfig?: { family: MissionFamily };
  debriefNarrative?: Record<string, string[]>;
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
  | "stealth-coating"
  | "decoy";

export interface Loadout {
  sonarRange: 1 | 2 | 3;
  hullPlating: 0 | 1 | 2;
  batteryCapacity: 0 | 1 | 2;
  torpedoCapacity: number;
  torpedoType: TorpedoType;
  stealthCoating: boolean;
  decoyCount: number;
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
}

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
