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

export type AudioCue = "ping" | "launch" | "damage" | "monster" | "terminal" | "success" | "depth-charge";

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
    | { type: "UNLOCK_LORE"; lore: string };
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
  | { type: "UNLOCK_LORE"; lore: string };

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
  | { type: "LOAD_CAMPAIGN_UNLOCKS"; unlocks: UnlockRecord };
