export type ViewMode = "radar" | "periscope";

export type SpeedMode = "silent" | "standard" | "flank";

export type DepthBand = "surface" | "periscope" | "deep" | "abyss";

export type ContactType = "submarine" | "boat" | "monster" | "obstacle";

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

export type AudioCue = "ping" | "launch" | "damage" | "monster" | "terminal" | "success";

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
}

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
  | { type: "TERMINAL_INPUT"; input: string }
  | { type: "RESTART"; seed?: number }
  | { type: "LOAD_UNLOCKS"; unlocks: UnlockRecord }
  | { type: "SET_MUTED"; muted: boolean }
  | { type: "SET_SESSION_FLAG"; flag: string }
  | { type: "UNLOCK_LORE"; lore: string };
