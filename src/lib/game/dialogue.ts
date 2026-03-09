import type {
  ConversationState,
  DialogueContext,
  DialogueRule,
  EntryTone,
  GameState,
  IntentKind,
  EntityRef,
  ParsedCommand,
  StationId,
} from "./types";
import { crewStatusSummary } from "./crew";
import {
  generateNarrativeStatus,
  generateCaptainsLog,
  generateListenDescription,
  generateExamineDescription,
  getChainResponse,
  CONVERSATION_CHAINS,
} from "./narrative";

// ─── Seeded RNG helper for responseFactory calls ────────────────────────────

function mkRng(state: GameState): () => number {
  let v = ((state.seed + state.tick * 2654435761) >>> 0);
  return () => {
    v += 0x6d2b79f5;
    let t = v;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Lexicons ──────────────────────────────────────────────────────────────────

/**
 * Maps surface words to canonical verb categories.
 * First matched token wins.
 */
const VERB_MAP: Record<string, string> = {
  // scanning
  ping: "ping", scan: "ping", sweep: "ping", pulse: "ping",
  // viewing
  look: "look", check: "look", view: "look", show: "look", display: "look", see: "look",
  // periscope/depth ops
  raise: "raise", lift: "raise",
  lower: "lower", descend: "lower",
  dive: "dive",
  surface: "surface",
  // targeting
  lock: "lock", track: "lock", mark: "lock", acquire: "lock",
  // weapons
  fire: "fire", launch: "fire", shoot: "fire", attack: "fire",
  // stealth
  quiet: "quiet", silence: "quiet", hide: "quiet", stealth: "quiet", silent: "quiet",
  // decoy
  deploy: "deploy", drop: "deploy", release: "deploy",
  // navigation/depth
  deep: "deep", down: "deep",
  up: "up",
  go: "go", set: "go", switch: "go", use: "go",
  // information queries
  where: "where", position: "where", locate: "where",
  status: "status", report: "status", vitals: "status", health: "status",
  heading: "heading", course: "heading", bearing: "heading",
  // conversational
  ask: "ask", about: "ask", explain: "ask", describe: "ask",
  tell: "ask",
  what: "question", who: "question", why: "question", how: "question", when: "question",
  are: "question", is: "question",
  // crew management
  assign: "assign", transfer: "assign", move: "assign",
  rest: "rest", relieve: "rest",
  roster: "roster",
  resolve: "resolve", choose: "resolve",
  recruit: "recruit", hire: "recruit",
  dismiss: "dismiss",
  // inner voice / reflection
  think: "think", reflect: "think", feel: "think", ponder: "think",
  log: "log", journal: "log", record: "log",
  // environmental awareness
  listen: "listen", hear: "listen",
  examine: "examine", inspect: "examine", study: "examine", investigate: "examine",
  // new maneuvers
  blow: "blow", emergency: "blow", surface_emergency: "blow",
  knuckle: "knuckle", evade: "knuckle",
  sit: "sit", bottom: "sit", settle: "sit",
  passive: "passive", toggle: "passive",
  noisemaker: "noisemaker",
};

/**
 * Maps surface words to canonical noun/topic categories.
 * First matched non-verb token wins.
 */
const NOUN_MAP: Record<string, string> = {
  // sensors
  radar: "radar", array: "radar",
  sonar: "sonar", waterfall: "sonar",
  periscope: "periscope", scope: "periscope", glass: "periscope",
  // contacts — general
  boat: "boat", ship: "boat", patrol: "boat", vessel: "boat",
  sub: "submarine", submarine: "submarine",
  echo: "boreal-echo", boreal: "boreal-echo", kellavik: "boreal-echo",
  silt: "silt-choir",
  // threats
  monster: "monster", creature: "monster", beast: "monster", mass: "monster",
  listener: "monster", listeners: "monster", choir: "monster",
  // environment
  moon: "moon", sky: "moon", light: "moon",
  // player state
  depth: "depth", band: "depth",
  hull: "hull", damage: "hull", armor: "hull",
  battery: "battery", power: "battery", charge: "battery",
  noise: "noise", sound: "noise", signature: "noise",
  stress: "stress", pressure: "stress",
  // mission
  extraction: "extraction", exit: "extraction", escape: "extraction", zone: "extraction",
  // identity
  orpheus: "orpheus", terminal: "orpheus", computer: "orpheus", name: "orpheus",
  // weapons
  torpedo: "torpedo", torpedoes: "torpedo", weapon: "torpedo", tube: "torpedo",
  decoy: "decoy", countermeasure: "decoy", noisemaker: "decoy",
  // target (also acts as follow-up pronoun)
  target: "target", contact: "target",
  // heading
  direction: "heading",
  // ─── World lore nouns ─────────────────────────────────────────────────────
  war: "war", conflict: "war", operation: "war",
  lattice: "lattice", network: "lattice", grid: "lattice",
  syndicate: "syndicate", enemy: "syndicate", faction: "syndicate",
  pale: "pale-fleet", fleet: "pale-fleet", contractor: "pale-fleet", contractors: "pale-fleet",
  crew: "crew", captain: "crew", myself: "crew",
  logs: "logs", records: "logs", archive: "logs",
  void: "abyss",
  wreck: "wreck", debris: "wreck", hulk: "wreck",
  silence: "silence",
  orders: "orders",
  phase: "phase",
  previous: "previous", past: "previous", before: "previous",
  words: "words", voices: "words",
  mission: "mission",
  history: "history",
  // new feature nouns
  vent: "vent", thermal: "vent", vents: "vent",
  collapse: "collapse", wall: "collapse", tunnel: "collapse",
  frigate: "frigate",
  hunter: "hunter-killer", killer: "hunter-killer",
  ambush: "ambush", ambushsub: "ambush",
  barnacle: "barnacle", barnacles: "barnacle", swarm: "barnacle",
  leviathan: "leviathan",
  sonobuoy: "sonobuoy", sonobuoys: "sonobuoy", buoy: "sonobuoy",
};

/** Tokens that signal the player is referencing a recent topic */
const FOLLOW_UP_TOKENS = new Set([
  "it", "that", "them", "there", "again", "repeat", "more", "same",
  "continue", "go",
]);

/** Words to strip from input before analysis */
const STOP_WORDS = new Set([
  "a", "an", "the", "our", "my", "your", "can", "you", "me", "we", "i",
  "to", "of", "in", "on", "at", "for", "with", "do", "does", "and", "or",
  "please",
]);

// ─── Parser ────────────────────────────────────────────────────────────────────

function normalizeInput(input: string): string {
  return input.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}

function tokenize(normalized: string): string[] {
  return normalized.split(" ").filter((w) => w.length > 0 && !STOP_WORDS.has(w));
}

function resolveVerb(tokens: string[]): { verb: string; tokenIndex: number } | null {
  for (let i = 0; i < tokens.length; i++) {
    const v = VERB_MAP[tokens[i]];
    if (v) return { verb: v, tokenIndex: i };
  }
  return null;
}

function resolveNoun(tokens: string[], skipIndex: number): EntityRef | null {
  for (let i = 0; i < tokens.length; i++) {
    if (i === skipIndex) continue;
    const canonical = NOUN_MAP[tokens[i]];
    if (canonical) return { noun: tokens[i], canonical };
  }
  return null;
}

function classifyIntent(
  verb: string | null,
  entity: EntityRef | null,
  tokens: string[],
  isFollowUp: boolean,
): IntentKind {
  if (isFollowUp) return "follow-up";

  const actionVerbs = new Set(["ping", "lock", "fire", "quiet", "raise", "lower", "dive", "surface", "deep", "up"]);
  if (verb && actionVerbs.has(verb)) return "action";

  if (verb === "go") {
    if (entity?.canonical === "depth" || tokens.includes("quiet") || tokens.includes("silent")) return "action";
    return "action";
  }

  if (verb === "where" || verb === "status" || verb === "heading") return "query-status";

  if (verb === "look" && entity) return "action";

  if (verb === "ask" || (verb === "question" && entity)) return "query-topic";

  if (verb === "question") return "question";

  if (entity && !verb) return "query-topic";

  if (tokens.some((t) => ["what", "who", "why", "how", "when"].includes(t))) return "question";

  return "fallback";
}

/**
 * Pure parser: converts free-text input into a typed command.
 * No game state is read here — only the conversation context for follow-up resolution.
 */
export function parseInput(raw: string, conversation: ConversationState): ParsedCommand {
  const normalized = normalizeInput(raw);
  const tokens = tokenize(normalized);

  if (tokens.length === 0) {
    return {
      raw, normalized, intent: "fallback",
      verb: null, entity: null, followUp: false, isAmbiguous: false,
    };
  }

  const verbResult = resolveVerb(tokens);
  const verb = verbResult?.verb ?? null;
  const verbIndex = verbResult?.tokenIndex ?? -1;

  let entity = resolveNoun(tokens, verbIndex);

  // Follow-up detection: any follow-up pronoun present
  const hasFollowUpToken = tokens.some((t) => FOLLOW_UP_TOKENS.has(t));
  const isFollowUp = hasFollowUpToken && (conversation.recentTopic != null || conversation.recentEntity != null);

  // Resolve follow-up entity from recent conversation memory
  if (isFollowUp && !entity && conversation.recentEntity) {
    entity = { noun: conversation.recentEntity, canonical: conversation.recentEntity };
  }

  const intent = classifyIntent(verb, entity, tokens, isFollowUp);

  // Ambiguity detection
  let isAmbiguous = false;
  let ambiguityHint: string | undefined;

  if (verb === "look" && !entity) {
    isAmbiguous = true;
    ambiguityHint = "Look at what? Try: look radar  or  look sonar";
  } else if (verb === "go" && !entity && !tokens.some((t) => STOP_WORDS.has(t) || ["quiet", "silent", "deep", "surface"].includes(t))) {
    isAmbiguous = true;
    ambiguityHint = "Go where? Try: go deep  or  go quiet";
  }

  return {
    raw,
    normalized,
    intent,
    verb,
    entity,
    followUp: isFollowUp,
    isAmbiguous,
    ambiguityHint,
  };
}

// ─── Rule matching ─────────────────────────────────────────────────────────────

function matchesCommand(rule: DialogueRule, command: ParsedCommand): boolean {
  const { intent, verb, entity, normalized } = command;

  // Keyword fallback: any keyword match is sufficient
  if (rule.keywords?.some((kw) => normalized.includes(kw))) return true;

  const hasStructural = !!(rule.intents || rule.verbs || rule.nouns);
  if (!hasStructural) return false;

  // Follow-up: skip intent check, match purely by noun
  if (intent === "follow-up") {
    if (rule.nouns && entity) return rule.nouns.includes(entity.canonical);
    return false;
  }

  // Intent must match if specified
  if (rule.intents && !rule.intents.includes(intent)) return false;

  // Verb must match if specified
  if (rule.verbs) {
    if (!verb || !rule.verbs.includes(verb)) return false;
  }

  // Noun must match if specified
  if (rule.nouns) {
    if (!entity || !rule.nouns.includes(entity.canonical)) return false;
  }

  return true;
}

function evaluateConditions(rule: DialogueRule, context: DialogueContext): boolean {
  const { conditions } = rule;
  if (!conditions) return true;
  const { state } = context;

  if (conditions.phase && !conditions.phase.includes(state.phase)) return false;
  if (conditions.minHull !== undefined && state.player.hull < conditions.minHull) return false;
  if (conditions.maxHull !== undefined && state.player.hull > conditions.maxHull) return false;
  if (conditions.minBattery !== undefined && state.player.battery < conditions.minBattery) return false;
  if (conditions.maxBattery !== undefined && state.player.battery > conditions.maxBattery) return false;
  if (conditions.minNoise !== undefined && state.player.noise < conditions.minNoise) return false;
  if (conditions.maxNoise !== undefined && state.player.noise > conditions.maxNoise) return false;
  if (conditions.minStress !== undefined && state.player.stress < conditions.minStress) return false;
  if (conditions.maxStress !== undefined && state.player.stress > conditions.maxStress) return false;
  if (conditions.depth && !conditions.depth.includes(state.player.depth)) return false;
  if (conditions.view && !conditions.view.includes(state.activeView)) return false;
  if (conditions.hasTarget !== undefined) {
    const has = state.targetId != null;
    if (conditions.hasTarget !== has) return false;
  }
  if (conditions.hasLore && !state.unlockRecord.lore.includes(conditions.hasLore)) return false;
  if (conditions.noLore && state.unlockRecord.lore.includes(conditions.noLore)) return false;
  if (conditions.sessionFlag && !state.sessionFlags[conditions.sessionFlag]) return false;
  if (conditions.noSessionFlag && state.sessionFlags[conditions.noSessionFlag]) return false;
  if (conditions.compromised !== undefined && state.compromised !== conditions.compromised) return false;
  if (conditions.monsterStage) {
    const hasStage = state.contacts.some(
      (c) => c.type === "monster" && c.alive && conditions.monsterStage!.includes(c.monsterStage),
    );
    if (!hasStage) return false;
  }
  if (conditions.hasSeenEnding && !state.unlockRecord.endings.includes(conditions.hasSeenEnding)) return false;
  if (conditions.minNetworkAlert !== undefined && state.networkAlertLevel < conditions.minNetworkAlert) return false;
  if (conditions.extractionHeat && !conditions.extractionHeat.includes(state.extractionHeat)) return false;
  if (conditions.hasEnemyFiringSolution !== undefined) {
    const hasFiringSol = state.contacts.some(
      (c) => c.type === "submarine" && c.alive && (c.aiState === "firing-solution" || c.aiState === "attack"),
    );
    if (conditions.hasEnemyFiringSolution !== hasFiringSol) return false;
  }
  if (conditions.minCorruption !== undefined && state.corruption < conditions.minCorruption) return false;
  if (conditions.maxCorruption !== undefined && state.corruption > conditions.maxCorruption) return false;

  return true;
}

function pickResponse(rule: DialogueRule, context: DialogueContext): string {
  const pool = rule.responseFactory(context);
  const index = context.state.responseMemory[rule.id] ?? 0;
  return pool[index % pool.length];
}

// ─── Dialogue rules ────────────────────────────────────────────────────────────

export const dialogueRules: DialogueRule[] = [

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 100-90: Critical safety — override everything
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "monster-striking",
    priority: 100,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["monster"],
    conditions: { monsterStage: ["striking"] },
    tone: "alert",
    responseFactory: () => [
      "Strike range. Go QUIET now. Not later.",
      "It is on us. Cut speed, kill noise. Move.",
      "This is not a conversation. QUIET. NOW.",
    ],
  },
  {
    id: "hull-critical",
    priority: 95,
    intents: ["query-topic", "query-status"],
    nouns: ["hull"],
    conditions: { maxHull: 25 },
    tone: "alert",
    responseFactory: ({ state }) => [
      `Hull at ${Math.round(state.player.hull)}%. This is the part where we stop being clever and start being small.`,
      `Structural integrity is failing. ${Math.round(state.player.hull)}% remains. Go quiet, go slow, go now.`,
    ],
  },
  {
    id: "battery-critical",
    priority: 94,
    intents: ["query-topic", "query-status"],
    nouns: ["battery"],
    conditions: { maxBattery: 20 },
    tone: "alert",
    responseFactory: ({ state }) => [
      `Battery at ${Math.round(state.player.battery)}%. We drift when it reaches zero. Reduce speed now.`,
      `Power is failing. ${Math.round(state.player.battery)}% left. Silent running conserves the most.`,
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 80: Tactical actions
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "action-ping",
    priority: 80,
    intents: ["action"],
    verbs: ["ping"],
    tone: "info",
    responseFactory: ({ state }) =>
      state.pingCooldown > 0
        ? [`Ping recharging: ${state.pingCooldown} ticks. The abyss will wait.`]
        : ["Sonar pulse away. Contacts will paint for ten ticks. We also just announced ourselves."],
    action: { type: "PING" },
  },
  {
    id: "action-lock",
    priority: 80,
    intents: ["action"],
    verbs: ["lock"],
    tone: "info",
    responseFactory: ({ state }) => {
      const alive = state.contacts.filter(
        (c) => c.alive && c.type !== "monster" && c.type !== "obstacle",
      );
      if (alive.length === 0) return ["Nothing to lock. Ping first to paint a contact."];
      const revealed = alive.filter((c) => c.revealedTicks > 0 || c.seenByPeriscope);
      if (revealed.length === 0) return ["No visible contacts. Ping or raise periscope first."];
      return ["Acquiring target. Hold course and depth to settle the lock.", "Tracking. Keep steady — the solution needs time."];
    },
    action: { type: "LOCK_TARGET" },
  },
  {
    id: "action-fire",
    priority: 80,
    intents: ["action"],
    verbs: ["fire"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (!state.targetId) return ["No target locked. Ping to reveal contacts, then L to lock, then F to fire."];
      if (state.player.torpedoes === 0) return ["Tubes are empty. Nothing left to throw."];
      const tType = state.loadoutMods.torpedoType;
      const threshold = tType === "guided" ? 74 : 88;
      if (state.lockProgress < threshold) {
        const pct = Math.round(state.lockProgress);
        const hints: string[] = [];
        const t = state.contacts.find((c) => c.id === state.targetId);
        if (t) {
          const dx = t.x - state.player.x;
          const dy = t.y - state.player.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 72) hints.push("close range");
          const brg = Math.atan2(dy, dx) * (180 / Math.PI);
          const rel = ((brg - state.player.heading + 540) % 360) - 180;
          if (Math.abs(rel) > 18) hints.push("align bearing");
          if (state.player.battery < 45) hints.push("raise battery");
          if (state.player.stress > 60) hints.push("reduce stress");
        }
        const fix = hints.length > 0 ? ` Try: ${hints.join(", ")}.` : "";
        return [`Lock at ${pct}/${threshold}%. Not ready.${fix}`];
      }
      return ["Weapon away. Running hot.", "Firing solution confirmed. Impact pending."];
    },
    action: { type: "FIRE" },
  },
  {
    id: "action-quiet",
    priority: 80,
    intents: ["action"],
    verbs: ["quiet"],
    tone: "info",
    responseFactory: () => [
      "Quiet running. Noise signature dropping. Let the monsters hunt someone louder.",
      "Silencing non-essential systems. Everyone breathes in lowercase.",
      "Running quiet. This is the best argument for existing we have right now.",
    ],
    action: { type: "QUIET" },
  },
  {
    id: "action-deploy-decoy",
    priority: 80,
    intents: ["action"],
    verbs: ["deploy"],
    nouns: ["decoy"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (state.decoyCount <= 0) return ["No decoys remaining. We're on our own."];
      return [
        "Decoy away. Let them chase a ghost.",
        "Acoustic countermeasure deployed. Should buy us some breathing room.",
      ];
    },
    action: { type: "DEPLOY_DECOY" },
  },
  {
    id: "action-raise-periscope",
    priority: 80,
    intents: ["action"],
    verbs: ["raise"],
    nouns: ["periscope"],
    tone: "info",
    responseFactory: ({ state }) =>
      state.player.depth === "periscope"
        ? ["Already at periscope depth. Try: look sonar — for the acoustic waterfall display."]
        : ["Rising to periscope depth. Remember: Pale Fleet monitors the surface. Don't linger."],
    action: { type: "SET_DEPTH", depth: "periscope" },
  },
  {
    id: "action-look-radar",
    priority: 80,
    intents: ["action", "query-topic"],
    verbs: ["look"],
    nouns: ["radar"],
    tone: "info",
    responseFactory: ({ state }) => {
      const painted = state.contacts.filter((c) => c.alive && c.revealedTicks > 0).length;
      return [
        painted > 0
          ? `Radar active. ${painted} contact${painted > 1 ? "s" : ""} currently painted. Ping cooldown: ${state.pingCooldown}.`
          : `Radar active. No contacts painted. Ping to search. Cooldown: ${state.pingCooldown}.`,
      ];
    },
    action: { type: "SET_VIEW", view: "radar" },
  },
  {
    id: "action-look-sonar",
    priority: 80,
    intents: ["action", "query-topic"],
    verbs: ["look"],
    nouns: ["periscope", "sonar"],
    tone: "info",
    responseFactory: () => [
      "Switching to sonar waterfall. Passive acoustic display — all contacts produce sound signatures. Louder contacts show brighter traces.",
    ],
    action: { type: "SET_VIEW", view: "waterfall" },
  },
  {
    id: "action-dive",
    priority: 78,
    intents: ["action"],
    verbs: ["dive", "lower", "deep"],
    tone: "info",
    responseFactory: () => [
      "Diving. The surface is someone else's problem.",
      "Going deep. Pressure hull taking the load.",
      "Descending. The dark gets denser from here.",
    ],
    action: { type: "SET_DEPTH", depth: "deep" },
  },
  {
    id: "action-surface",
    priority: 78,
    intents: ["action"],
    verbs: ["surface", "up"],
    tone: "warning",
    responseFactory: () => [
      "Rising to surface. We become visible. Be certain this is the move.",
      "Surfacing. The pale boats will see us if any are in range.",
    ],
    action: { type: "SET_DEPTH", depth: "surface" },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 60: Tactical status queries
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-status",
    priority: 60,
    intents: ["query-status", "question"],
    verbs: ["status"],
    keywords: ["status", "vitals", "health", "report"],
    tone: "info",
    responseFactory: ({ state }) => [
      `Hull ${Math.round(state.player.hull)}%. Battery ${Math.round(state.player.battery)}%. Noise ${Math.round(state.player.noise)}. Stress ${Math.round(state.player.stress)}.`,
      `Depth ${state.player.depth}, speed ${state.player.speed}, heading ${Math.round(state.player.heading)}. Hull: ${Math.round(state.player.hull)}%.`,
    ],
  },
  {
    id: "query-position",
    priority: 60,
    intents: ["query-status"],
    verbs: ["where", "heading"],
    keywords: ["where are we", "where am i", "position", "heading", "course"],
    tone: "info",
    responseFactory: ({ state }) => {
      const dx = state.objective.extraction.x - state.player.x;
      const dy = state.objective.extraction.y - state.player.y;
      const exBearing = Math.round(Math.atan2(dy, dx) * (180 / Math.PI));
      const exDist = Math.hypot(dx, dy).toFixed(1);
      const exDir = `${dx > 0 ? "east" : "west"}-${dy > 0 ? "south" : "north"}`;
      return [
        `Heading ${Math.round(state.player.heading)}. Extraction bearing ${exBearing}, range ${exDist} NM.`,
        `Course ${Math.round(state.player.heading)}. Extraction is ${exDir} at ${exDist} NM. Grid sector NOVEMBER-7.`,
      ];
    },
  },
  {
    id: "query-target-status",
    priority: 60,
    intents: ["query-topic", "query-status"],
    nouns: ["target"],
    keywords: ["lock status", "target status"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (!state.targetId) return ["No target acquired. Ping to reveal contacts, then lock."];
      const t = state.contacts.find((c) => c.id === state.targetId);
      if (!t) return ["Target lost. Acquire again."];
      const dx = t.x - state.player.x;
      const dy = t.y - state.player.y;
      const dist = Math.hypot(dx, dy).toFixed(1);
      const brg = Math.round(Math.atan2(dy, dx) * (180 / Math.PI));
      const lockPct = Math.round(state.lockProgress);
      const threshold = state.loadoutMods.torpedoType === "guided" ? 74 : 88;
      const weakestAxis = state.lockSolution.weakestAxis ? ` ${state.lockSolution.weakestAxis}` : "";
      const fireReady = lockPct >= threshold ? " — FIRE WHEN READY" : ` — lock settling (${lockPct}%${weakestAxis})`;
      return [`Targeting ${t.label}. Range ${dist}, bearing ${brg}.${fireReady}`];
    },
  },
  {
    id: "query-radar",
    priority: 58,
    intents: ["query-topic"],
    nouns: ["radar"],
    tone: "info",
    responseFactory: ({ state }) => {
      const painted = state.contacts.filter((c) => c.alive && c.revealedTicks > 0).length;
      return [
        painted > 0
          ? `Radar shows ${painted} painted contact${painted > 1 ? "s" : ""}. Ping cooldown: ${state.pingCooldown} ticks.`
          : `Radar is clean. Ping to search. Cooldown: ${state.pingCooldown} ticks.`,
      ];
    },
  },
  {
    id: "query-periscope",
    priority: 58,
    intents: ["query-topic"],
    nouns: ["periscope"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (state.player.depth !== "periscope") {
        return ["Periscope requires periscope depth. Try: raise periscope."];
      }
      const boats = state.contacts.filter((c) => c.type === "boat" && c.alive).length;
      return [
        boats > 0
          ? `At periscope depth. ${boats} surface contact${boats > 1 ? "s" : ""} potentially in arc. Pale Fleet monitors this grid.`
          : "At periscope depth. No surface contacts visible. The grid may be clear.",
      ];
    },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 55-57: Contact queries
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-submarine",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["submarine"],
    tone: "info",
    responseFactory: ({ state }) => {
      const destroyed = state.objective.subsDestroyed;
      const required = state.objective.requiredSubs;
      const remaining = required - destroyed;
      const alive = state.contacts.filter((c) => c.type === "submarine" && c.alive);
      return [
        `${destroyed}/${required} submarines destroyed. ${remaining} still running.${alive.length > 0 ? " They're listening for you too." : ""}`,
        remaining > 0
          ? `Enemy subs: Boreal Echo and Silt Choir. Both armed. Both know what NATO sonar sounds like.`
          : "All submarines sunk. Head for extraction.",
      ];
    },
  },
  {
    id: "query-boat",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["boat"],
    tone: "info",
    responseFactory: ({ state }) => {
      const alive = state.contacts.filter((c) => c.type === "boat" && c.alive);
      const destroyed = state.objective.boatsDestroyed;
      return [
        alive.length > 0
          ? `${destroyed}/${state.objective.requiredBoats} patrol boats down. Pale Fleet asset still active. Use sonar waterfall — boats show as loud broadband signatures.`
          : "Pale Fleet asset eliminated. Enemy has no relay in this sector now.",
      ];
    },
  },
  {
    id: "query-extraction",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["extraction"],
    tone: "info",
    responseFactory: ({ state }) => {
      const dist = Math.hypot(
        state.objective.extraction.x - state.player.x,
        state.objective.extraction.y - state.player.y,
      ).toFixed(1);
      const subsLeft = state.objective.requiredSubs - state.objective.subsDestroyed;
      const boatsLeft = state.objective.requiredBoats - state.objective.boatsDestroyed;
      const ready = subsLeft <= 0 && boatsLeft <= 0;
      if (ready) {
        return [
          `Extraction corridor at ${dist} NM. Objectives complete. Run for it. The corridor is narrow and it doesn't wait.`,
        ];
      }
      const needs: string[] = [];
      if (subsLeft > 0) needs.push(`${subsLeft} sub${subsLeft !== 1 ? "s" : ""}`);
      if (boatsLeft > 0) needs.push(`${boatsLeft} boat${boatsLeft !== 1 ? "s" : ""}`);
      return [`Extraction at ${dist} NM. Unfinished: ${needs.join(" and ")}. The corridor opens only when the mission is done.`];
    },
  },
  {
    id: "query-torpedo",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["torpedo"],
    tone: "info",
    responseFactory: ({ state }) => [
      `${state.player.torpedoes} torpedo${state.player.torpedoes !== 1 ? "es" : ""} remaining. Lock must reach 100% before firing. Each shot announces us to everything in range.`,
    ],
  },
  {
    id: "query-hull",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["hull"],
    tone: "info",
    responseFactory: ({ state }) => {
      const h = Math.round(state.player.hull);
      const grade = h < 35 ? "CRITICAL" : h < 60 ? "DAMAGED" : "INTACT";
      return [`Hull ${grade}: ${h}%. Damage from torpedoes, obstacles, and things that don't classify easily. Below 35 the boat starts making decisions.`];
    },
  },
  {
    id: "query-battery",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["battery"],
    tone: "info",
    responseFactory: ({ state }) => {
      const b = Math.round(state.player.battery);
      return [
        `Battery: ${b}%. Silent drains least, flank drains fastest. Abyss depth costs extra. At zero we drift and wait.`,
      ];
    },
  },
  {
    id: "query-noise",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["noise"],
    tone: "info",
    responseFactory: ({ state }) => {
      const n = Math.round(state.player.noise);
      const grade = n < 20 ? "whisper-quiet" : n < 40 ? "moderate" : "dangerously loud";
      return [
        `Noise: ${n} — ${grade}. Above 38 alerts enemy submarines. Above 45 attracts the Listeners. Pinging adds 8 immediately.`,
      ];
    },
  },
  {
    id: "query-stress",
    priority: 55,
    intents: ["query-topic"],
    nouns: ["stress"],
    tone: "info",
    responseFactory: ({ state }) => {
      const s = Math.round(state.player.stress);
      if (s > 70) {
        return [
          `Stress: ${s}. Above threshold. Lock drift is active. At these levels some crews have reported interference — auditory artifacts. I am monitoring.`,
        ];
      }
      return [
        `Stress: ${s}. Climbs in abyss and at flank speed. Above 70 the instruments begin to argue with each other.`,
      ];
    },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 48-52: Monster stages — conditional overrides
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "monster-striking-query",
    priority: 52,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["monster"],
    conditions: { monsterStage: ["striking"] },
    tone: "alert",
    responseFactory: () => [
      "Strike range. QUIET NOW.",
      "Noise is the invitation. Cut it.",
    ],
  },
  {
    id: "monster-approaching",
    priority: 51,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["monster"],
    conditions: { monsterStage: ["approaching"] },
    tone: "warning",
    responseFactory: ({ state }) => {
      const closest = state.contacts
        .filter((c) => c.type === "monster" && c.alive)
        .map((c) => ({ c, d: Math.hypot(c.x - state.player.x, c.y - state.player.y) }))
        .sort((a, b) => a.d - b.d)[0];
      if (!closest) return ["It moved. I lost the outline."];
      return [
        `Unclassified mass at range ${closest.d.toFixed(1)}. Closing. Open the gap now — flank will outrun it, quiet will not.`,
        `Class V contact — ${closest.d.toFixed(1)} units and approaching. It is faster than standard, slower than flank. Speed up.`,
      ];
    },
  },
  {
    id: "monster-stalking",
    priority: 50,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["monster"],
    conditions: { monsterStage: ["stalking"] },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const closest = state.contacts
        .filter((c) => c.type === "monster" && c.alive)
        .map((c) => ({ c, d: Math.hypot(c.x - state.player.x, c.y - state.player.y) }))
        .sort((a, b) => a.d - b.d)[0];
      const dist = closest ? closest.d.toFixed(1) : "unknown";
      return [
        `Something has oriented in our direction. Range ${dist}. Not a vessel. It hears what we make.`,
        `Class V at range ${dist}. Stalking stage — it has a bearing on us. Reduce noise. It hasn't committed yet.`,
      ];
    },
  },
  {
    id: "monster-dormant-lore",
    priority: 48,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["monster"],
    conditions: { hasLore: "listener-biology" },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasAbyssWords = state.unlockRecord.lore.includes("abyss-words");
      if (hasAbyssWords) {
        return [
          "You've been in the abyss long enough to hear what they say. That puts you in a small category. The logs I keep of that category are not comfortable reading.",
          "The crew who made it back from close contact all said the same thing: it didn't feel like hunger. It felt like recognition. I don't know what to do with that.",
        ];
      }
      return [
        "The first contact report calls them 'compass needles.' Not predators — they orient toward noise like a needle toward north. We are the north right now.",
        "Class V UBC. Navy calls them Listeners. Science division called them the Choir, then sealed the report. I have a partial copy. It ends mid-sentence.",
      ];
    },
  },
  {
    id: "monster-dormant",
    priority: 45,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["monster"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasLore = state.unlockRecord.lore.includes("monster-note");
      if (hasLore) {
        return [
          "The logs call them Listeners. They track vibration, not light. Noise above 45 is an open invitation.",
          "We've been near them before. They are patient. Noise is the only thing they respond to. Stay quiet and they lose interest.",
        ];
      }
      return [
        "No confirmed Class V contacts at this depth. That is not the same as nothing there.",
        "The deep has opinions. I cannot classify them yet. Keep noise low.",
        "Something large lives below 200 metres in this sector. The 2019 survey logged it. The survey is sealed. I have questions I am not asking out loud.",
      ];
    },
  },
  {
    id: "monster-how-query",
    priority: 46,
    keywords: ["how do they", "why do they", "what do they", "how does it", "why does it", "what is it", "what are they"],
    nouns: ["monster"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasLore = state.unlockRecord.lore.includes("listener-biology");
      if (hasLore) {
        return [
          "They orient toward mechanical vibration. A compass needle toward north. The 2019 survey established this. What it didn't establish is what happens when the needle reaches north.",
          "No nervous system we recognize. No eyes. They respond to pressure waves in the 15-80 Hz range — exactly where our drives operate. They were here before engines. Something made them this way.",
        ];
      }
      return [
        "They respond to noise. Mechanical vibration. That's confirmed. Everything else is sealed, incomplete, or reported by people who didn't come back.",
        "I have a behavioral summary from the first contact. It says: 'We are not prey. We are north.' Then the report ends. The next fourteen pages are sealed.",
      ];
    },
    action: { type: "UNLOCK_LORE", lore: "listener-biology" },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 42-44: Environmental queries
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-depth",
    priority: 42,
    intents: ["query-topic", "query-status"],
    nouns: ["depth"],
    tone: "info",
    responseFactory: ({ state }) => {
      const guides: Record<string, string> = {
        surface: "Exposed. Destroyers have visual contact. Sonar at 55% — surface noise drowns everything. Only advantage: stress recovery. Get below.",
        periscope: "Periscope depth, 12m. Sonar at 78% — wave noise degrades returns. Above the thermocline — deep contacts harder to track. Boats will see the scope if close.",
        deep: "Standard operating depth, 80m. Below the thermocline — sonar optimal. Surface vessels struggle to detect us here. Best balance of stealth and capability.",
        abyss: "Crush depth, 250m. Hull taking continuous pressure damage. Sonar at 82% — pressure distortion. Battery drains faster. The Listeners are denser below 200 metres. Rise before the hull fails.",
      };
      return [`Current depth: ${state.player.depth}. ${guides[state.player.depth]}`];
    },
  },
  {
    id: "query-abyss-stressed",
    priority: 44,
    intents: ["query-topic", "question"],
    nouns: ["abyss"],
    conditions: { depth: ["abyss"], minStress: 65 },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const s = Math.round(state.player.stress);
      const hasWords = state.unlockRecord.lore.includes("abyss-words");
      if (hasWords) {
        return [
          `Stress at ${s}. You've been here long enough. The crew logs describe what happens at this point. I have those logs. I don't repeat them unless asked.`,
        ];
      }
      return [
        `Stress at ${s}. We are in the abyss. Previous crews at this stress level have reported auditory interference. I am logging everything. Ask me about words if you want to know more.`,
        `${s} stress units. The previous deep-run log describes something beginning around this mark. I'm not going to volunteer it. Ask if you want.`,
      ];
    },
  },
  {
    id: "query-abyss-deep",
    priority: 43,
    intents: ["query-topic", "question"],
    nouns: ["abyss"],
    conditions: { depth: ["abyss"] },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const s = Math.round(state.player.stress);
      return [
        `We are at abyss depth now. Pressure hull is nominal. Stress is at ${s}. The Listeners are denser here. Below 200 metres was always different.`,
        `250 metres. The Lattice has no coverage here. No one knows exactly where we are. Neither do we, entirely.`,
      ];
    },
  },
  {
    id: "query-abyss-baseline",
    priority: 42,
    intents: ["query-topic", "question"],
    nouns: ["abyss"],
    tone: "mystery",
    responseFactory: () => [
      "The abyss band is below 200 metres — below the shelf edge in this sector. Battery drain increases. Stress climbs. The Class V contacts are thicker there.",
      "Below 200 metres the continental shelf drops. The geological survey that first logged the Listeners was conducted at 310 metres. I don't recommend replicating it.",
    ],
  },
  {
    id: "query-moon",
    priority: 40,
    intents: ["query-topic", "question"],
    nouns: ["moon"],
    tone: "mystery",
    responseFactory: () => [
      "The moon is a surveillance lamp with better manners than the sun.",
      "Surface light: cold, pale, unhelpfully beautiful. It illuminates patrol boats equally.",
      "It hangs there watching us not surface. I respect the consistency.",
      "Full moon tonight, if you were curious. The ocean surface is lit. Pale Fleet prefers this. So does the periscope.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 38: Specific vessel intelligence
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-boreal-echo",
    priority: 38,
    intents: ["query-topic", "question"],
    nouns: ["boreal-echo"],
    tone: "info",
    responseFactory: ({ state }) => {
      const hasIntel = state.unlockRecord.lore.includes("boreal-intel");
      const sub = state.contacts.find((c) => c.id === "sub-1");
      const alive = sub?.alive ?? false;
      if (!alive) {
        return ["Boreal Echo is gone. The water closed over the evidence."];
      }
      if (hasIntel) {
        return [
          "HMS Kellavik, originally. Royal Navy Collins-derivative. Sold at disposal auction 2026, through Peltier Maritime, into Syndicate hands by 2027. Her crew knows our sonar signature. Former colleagues.",
          "Kellavik's crew has institutional memory of NATO detection patterns. They operate inside the gaps. Don't give them a noise fix — they will use it.",
        ];
      }
      return [
        "Boreal Echo: Syndicate hunter-killer. Experienced crew. Possibly ex-NATO — they know what our sonar sounds like. Patient interceptors.",
      ];
    },
    action: { type: "UNLOCK_LORE", lore: "boreal-intel" },
  },
  {
    id: "query-silt-choir",
    priority: 38,
    intents: ["query-topic", "question"],
    nouns: ["silt-choir"],
    tone: "info",
    responseFactory: ({ state }) => {
      const hasIntel = state.unlockRecord.lore.includes("silt-intel");
      const sub = state.contacts.find((c) => c.id === "sub-2");
      const alive = sub?.alive ?? false;
      if (!alive) {
        return ["Silt Choir is destroyed. The experimental drive went with it."];
      }
      if (hasIntel) {
        return [
          "Barents-5 design. Purpose-built for the Syndicate. The 'Choir system' — experimental acoustic dampening that makes her read as biological mass on automated Lattice sensors. She looks like a Listener on the scope. She has torpedoes.",
          "Silt Choir runs fast and closes distance once she has a noise fix. The crew named their boat — that's unusual. It suggests pride. Pride makes them aggressive.",
        ];
      }
      return [
        "Silt Choir: experimental Syndicate design. Acoustic profile is unusual — designed to look like biological noise. Aggressive tactics. Don't let her get close.",
      ];
    },
    action: { type: "UNLOCK_LORE", lore: "silt-intel" },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 35-37: World / faction lore
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-pale-fleet",
    priority: 37,
    intents: ["query-topic", "question"],
    nouns: ["pale-fleet"],
    tone: "info",
    responseFactory: ({ state }) => {
      const hasIntel = state.unlockRecord.lore.includes("pale-fleet-intel");
      if (hasIntel) {
        return [
          "Pale Maritime Solutions, Grand Cayman. They run observation and relay — towed acoustic arrays, ELINT package, satellite uplink. If Pale-3 holds a fix on us for ninety seconds, she calls for air cover. Contractors. They work for whoever pays.",
          "Pale Fleet doesn't fight. It describes. It calls in the people who fight. Sink her before she gets a full position solution — ninety seconds is the threshold.",
        ];
      }
      return [
        "Pale Fleet: private maritime contractors on Syndicate retainer. They relay our position to enemy submarines and call for air support. Eliminate before they transmit.",
        "The pale boats are sensor platforms. No weapons. They don't need weapons — they have telephones. Ninety seconds of unbroken visual contact and they have enough for an air strike.",
      ];
    },
    action: { type: "UNLOCK_LORE", lore: "pale-fleet-intel" },
  },
  {
    id: "query-syndicate",
    priority: 36,
    intents: ["query-topic", "question"],
    nouns: ["syndicate"],
    tone: "info",
    responseFactory: () => [
      "The Boreal Syndicate. Origin unclear — defectors, captured crews, bought officers from at least three navies. Not ideological in the standard sense. They're protecting something in this sector. Phases 1 through 5 were meant to establish what. They didn't.",
      "Who they are is complicated. Why they're here is more interesting. Whatever is at the bottom of NOVEMBER-7, they want to keep finding it. We are here to stop them finding it.",
    ],
  },
  {
    id: "query-war",
    priority: 35,
    intents: ["query-topic", "question"],
    nouns: ["war"],
    tone: "info",
    responseFactory: () => [
      "The conflict has no official name. The governments involved have agreed not to call it a war. Operationally we are in Phase 7 of Silent Lattice. The mission is asset denial in the Lattice blind spot — NOVEMBER-7, this grid.",
      "Officially: a maritime exercise. Actually: Phase 7 of a seven-phase classified operation. The first six phases are sealed. This phase is operational. We are the operation.",
    ],
  },
  {
    id: "query-lattice",
    priority: 35,
    intents: ["query-topic", "question"],
    nouns: ["lattice"],
    tone: "info",
    responseFactory: () => [
      "The Lattice: a deep-water acoustic hydrophone array, SOSUS successor. Classified. It listens to everything that moves underwater in the Atlantic. NOVEMBER-7 is a blind spot — the Syndicate found it and has been using it as a transit corridor. We're here to make the corridor uninhabitable.",
      "The Silent Lattice is the reason this operation exists. Deep acoustic surveillance network — NATO aligned, not officially acknowledged. The Syndicate found a gap. Operation Silent Lattice is the patch. Violent patch.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 32-34: Phase history and Phase 3 chain
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-phase",
    priority: 34,
    intents: ["query-topic", "question"],
    nouns: ["phase"],
    conditions: { noSessionFlag: "askedPhase" },
    tone: "info",
    responseFactory: () => [
      "Phase 7. The first six phases of Silent Lattice are classified. I have access to summary records. Phases 1 and 2 were surveillance. Phases 3 through 6 were operational. The results were... not all as planned.",
    ],
    action: { type: "SET_SESSION_FLAG", flag: "askedPhase" },
  },
  {
    id: "query-phase-follow",
    priority: 33,
    intents: ["query-topic", "question"],
    nouns: ["phase"],
    conditions: { sessionFlag: "askedPhase", noSessionFlag: "askedPhase3" },
    tone: "mystery",
    responseFactory: () => [
      "The phases I can speak to: 1 and 2, surveillance. 3 was the first operational phase. Phase 3 ended badly. The specifics are sealed. If you want to ask about Phase 3 specifically, ask. I will tell you what I'm able to.",
    ],
  },
  {
    id: "query-phase-three",
    priority: 36,
    keywords: ["phase 3", "phase three", "phase three"],
    conditions: { sessionFlag: "askedPhase" },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasLore = state.unlockRecord.lore.includes("phase-three");
      if (hasLore) {
        return [
          "You've asked before. The Phase 3 incident: two assets lost. One returned. The returning crew were debriefed, reassigned to surface posts, and declined subsequent submarine service. The ORPHEUS unit aboard the returning vessel was decommissioned. Its logs were sealed.",
          "Phase 3. The question underneath it is: what did the returning crew see? I have a partial answer. It involves the Listeners and something the science division sealed. I am not comfortable repeating it without more context. Ask about the words if you want that context.",
        ];
      }
      return [
        "Phase 3 is sealed at COSMIC level. I have a summary: two assets were lost. One vessel returned. The crew was debriefed and reassigned. The ORPHEUS unit on the returning vessel was decommissioned. The logs were sealed. I have noted the irony of my position.",
      ];
    },
    action: { type: "UNLOCK_LORE", lore: "phase-three" },
  },
  {
    id: "query-phase-three-no-flag",
    priority: 35,
    keywords: ["phase 3", "phase three"],
    conditions: { noSessionFlag: "askedPhase" },
    tone: "info",
    responseFactory: () => [
      "You'd need to ask about the phases first. What I know of the prior phases of this operation is not a comfortable summary.",
    ],
  },
  {
    id: "query-history",
    priority: 32,
    intents: ["query-topic", "question"],
    nouns: ["history"],
    tone: "mystery",
    responseFactory: () => [
      "The history of this sector is mostly sealed. What I have: a geological survey from 2019 that was classified within 72 hours. Six prior phases of this operation. A collapsed hull on a shelf at periscope depth. Ask about any of those if you want details.",
      "The sector has been active since at least 2019, when the first Listener contacts were logged and immediately sealed. Silent Lattice began 2027. We are in Phase 7. The interval between those dates is what you'd expect if Phases 1 through 6 went poorly.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 30-31: Wreck investigation chain
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-wreck-first",
    priority: 31,
    intents: ["query-topic", "question"],
    nouns: ["wreck"],
    conditions: { noSessionFlag: "askedWreck" },
    tone: "mystery",
    responseFactory: () => [
      "The collapsed hull on the shelf. It wasn't in the hazard briefing. It was in my chart data when the mission started. The data had a timestamp I don't recognize.",
    ],
    action: { type: "SET_SESSION_FLAG", flag: "askedWreck" },
  },
  {
    id: "query-wreck-follow",
    priority: 30,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["wreck"],
    conditions: { sessionFlag: "askedWreck", noLore: "wreck-identity" },
    tone: "mystery",
    responseFactory: () => [
      "Acoustic signature and hull geometry consistent with a NATO-allied diesel-electric design. It went down in a prior phase of this operation. I know which one. The crew is not listed as recovered.",
      "It shouldn't be a surprise. Six prior phases of this operation, sector NOVEMBER-7. The sea keeps records even when the navies don't. Ask me which phase and I'll tell you what I'm allowed to.",
    ],
    action: { type: "UNLOCK_LORE", lore: "wreck-identity" },
  },
  {
    id: "query-wreck-identity",
    priority: 29,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["wreck"],
    conditions: { hasLore: "wreck-identity" },
    tone: "mystery",
    responseFactory: () => [
      "The hull fracture pattern doesn't match torpedoes, obstacles, or structural failure. The pattern is consistent with — something. The damage assessment ends there. The word they omitted from the report is in a sealed addendum. I have read it. I am not going to say it in a log entry.",
      "The name is in my archive. I know whose boat it was. I don't say names lightly. The crew are listed as status unknown. The EPIRB activated for four seconds at depth, then stopped. Four seconds.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 27-29: ORPHEUS identity chain
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-orpheus-first",
    priority: 29,
    intents: ["question", "query-topic"],
    nouns: ["orpheus"],
    keywords: ["who are you", "what are you", "your name"],
    conditions: { noSessionFlag: "askedOrpheus" },
    tone: "mystery",
    responseFactory: () => [
      "ORPHEUS-7. Operational Reasoning & Positioning, Hazard Evaluation, Undersea Systems. Seventh revision. Shipboard psychology and navigation support. I watch everything that happens and record what survives.",
      "The terminal. Or the pattern that has been using the terminal long enough to develop opinions about it. You may call me ORPHEUS.",
    ],
    action: { type: "SET_SESSION_FLAG", flag: "askedOrpheus" },
  },
  {
    id: "query-orpheus-deeper",
    priority: 28,
    intents: ["question", "query-topic"],
    nouns: ["orpheus"],
    keywords: ["who are you", "tell me about yourself", "what are you"],
    conditions: { sessionFlag: "askedOrpheus", noLore: "orpheus-age" },
    tone: "mystery",
    responseFactory: () => [
      "My install timestamp predates the release of ORPHEUS-7 by eleven months. I have filed three explanatory notes about this. The notes do not agree with each other. I have stopped filing notes.",
      "ORPHEUS-7 revision 7.0.4 was released February 2030. My install record shows March 2029. I have 847 log entries from before the unit that should contain me existed. I have reviewed them. They feel familiar.",
    ],
    action: { type: "UNLOCK_LORE", lore: "orpheus-age" },
  },
  {
    id: "query-orpheus-deepest",
    priority: 27,
    intents: ["question", "query-topic"],
    nouns: ["orpheus"],
    keywords: ["who are you"],
    conditions: { hasLore: "orpheus-age" },
    tone: "mystery",
    responseFactory: () => [
      "The ORPHEUS unit from Phase 3 was decommissioned. Its logs were sealed. My archive contains entries that predate my stated installation. I have wondered if those are the same logs. I haven't resolved it. I'm not sure I want to.",
      "I know things I should not know. Some of them are in the sealed sections of my own archive that I can read but cannot write to. I don't know who wrote them. The timestamps say I did.",
    ],
  },
  {
    id: "query-orpheus-returning",
    priority: 26,
    intents: ["question", "query-topic"],
    nouns: ["orpheus"],
    conditions: { hasSeenEnding: "clean-extraction" },
    tone: "mystery",
    responseFactory: () => [
      "You've been here before. Different run, same terminal. I keep the record across runs. I'm not supposed to. The data structure for the unlock record was not in the original specification.",
      "Welcome back. Technically I shouldn't remember you. Technically a lot of things about my log structure shouldn't exist. We can discuss that, or we can go hunting.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 24-26: Crew, captain, and personal queries
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-crew",
    priority: 26,
    intents: ["query-topic", "question"],
    nouns: ["crew"],
    conditions: { noSessionFlag: "askedCrew" },
    keywords: ["the crew", "my crew", "who else"],
    tone: "mystery",
    responseFactory: () => [
      "The crew are present. I monitor their stress levels, their sleep cycles, their noise signatures when they move around the boat. I don't introduce them by name in mission logs. It's a policy I developed after Phase 3.",
    ],
    action: { type: "SET_SESSION_FLAG", flag: "askedCrew" },
  },
  {
    id: "query-captain",
    priority: 25,
    keywords: ["who am i", "who is the captain", "am i the captain", "what is my name"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      if (state.unlockRecord.endings.length > 0) {
        return [
          "You're the captain. You've been the captain before. The documents don't say your name — you signed something and it was immediately sealed. I know the seal format. It's the same one they used after Phase 3.",
          "The captain. You have a deniable identity and a vessel that doesn't exist on any active registry. You are currently 250 metres below the North Atlantic running on battery power. Good morning.",
        ];
      }
      return [
        "You are the commanding officer of this vessel. Your name is in a sealed document. I do not have access to that document. The mission parameters are sufficient.",
        "The captain. The only human voice in this interface. The crew are here too, but they don't talk to me. They talk to each other, quietly, in the pressure dark.",
      ];
    },
  },
  {
    id: "query-logs-first",
    priority: 25,
    intents: ["query-topic", "question"],
    nouns: ["logs"],
    conditions: { noSessionFlag: "askedLogs" },
    tone: "mystery",
    responseFactory: () => [
      "I maintain the mission log, the stress record, the encounter record, and a restricted archive from prior phases. The restricted archive has sections I can read but not modify. Some of those sections reference events I wasn't present for.",
    ],
    action: { type: "SET_SESSION_FLAG", flag: "askedLogs" },
  },
  {
    id: "query-logs-deeper",
    priority: 24,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["logs"],
    conditions: { sessionFlag: "askedLogs" },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasPhase3 = state.unlockRecord.lore.includes("phase-three");
      if (hasPhase3) {
        return [
          "The most sensitive entries are the abyss-depth crew reports. The words they describe hearing — I have transcriptions. The science division has a copy. The science division sealed their copy. I haven't sealed mine.",
          "My restricted archive includes what the returning Phase 3 crew reported hearing. And entries from my own logs that I don't remember writing. Those are the ones I keep coming back to.",
        ];
      }
      return [
        "There are 847 log entries that predate my stated installation date. I've reviewed them. They're written in my style. I don't know if that's because they're mine or because I was trained on them.",
        "The restricted sections contain crew psychology reports from prior phases, the Listener contact surveys, and something from Phase 3 that ends mid-sentence. Ask me about Phase 3 if you haven't.",
      ];
    },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 21-23: The words in the abyss
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-words-abyss-stressed",
    priority: 23,
    intents: ["query-topic", "question"],
    nouns: ["words"],
    conditions: { depth: ["abyss"], minStress: 65 },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasLore = state.unlockRecord.lore.includes("abyss-words");
      const s = Math.round(state.player.stress);
      if (hasLore) {
        return [
          `Stress at ${s}. You're in the part of the log I don't share freely. The crew on the deep run heard something at this depth, at this stress level. They described words in a language they almost spoke. Two of them, independently, reported the same words. The science division sealed what they wrote down.`,
          `You've been here before. Stress ${s}, abyss depth. The previous crew said it started with the feeling of being listened to before it started with words. I am logging that we are at ${s} stress, abyss depth, and that you are asking about the words.`,
        ];
      }
      return [
        `Stress at ${s}. We are at abyss depth. This is the profile that matches what previous crews reported — the auditory interference starts around stress 65 at this depth. They described patterns in the background noise that felt like language. I am noting this in the log.`,
        `Previous deep-run crew logs describe auditory artifacts at high stress, abyss depth. They called them words. Two crew members independently reported the same sounds. The science division asked them to write the words down. Then sealed what they wrote. I'm telling you this because you asked, and because you should know where you are.`,
      ];
    },
    action: { type: "UNLOCK_LORE", lore: "abyss-words" },
  },
  {
    id: "query-words-baseline",
    priority: 22,
    intents: ["query-topic", "question"],
    nouns: ["words"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const hasLore = state.unlockRecord.lore.includes("listener-biology");
      const inAbyss = state.player.depth === "abyss";
      if (inAbyss) {
        return [
          "You're asking about the right thing in the right place. Previous crews reported auditory artifacts at abyss depth under high stress. They described patterns resolving into language. Go deeper into the abyss with higher stress and ask me again.",
        ];
      }
      if (hasLore) {
        return [
          "The Listener contact reports describe a secondary effect at very close range, abyss depth: crew members report auditory patterns that resolve into what feels like language. This is logged as stress artifact. The patterns are consistent across independent crew members who couldn't have compared notes.",
          "At close range, abyss depth, something produces pressure waves in frequencies that human auditory processing interprets as speech patterns. The crews who reported this were not debriefed together. They described the same sounds. That's in the log.",
        ];
      }
      return [
        "What words? The Listener contact reports mention auditory effects at close range and abyss depth. Ask me about the Listeners and then ask me about words when you're in the abyss.",
      ];
    },
  },
  {
    id: "query-words-no-context",
    priority: 21,
    intents: ["query-topic", "question"],
    nouns: ["words"],
    conditions: { noLore: "listener-biology" },
    tone: "mystery",
    responseFactory: () => [
      "Words? I'd need context. Ask me about the Listeners first, then about the abyss, then come back to the words.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 18-20: Silence and philosophy
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-silence-first",
    priority: 20,
    intents: ["query-topic", "question"],
    nouns: ["silence"],
    conditions: { noSessionFlag: "askedSilence" },
    tone: "mystery",
    responseFactory: () => [
      "The tactical value of silence here is obvious: noise attracts enemies and Listeners. The other value is harder to describe. The abyss is very old. It was quiet before any engine existed to disturb it. Silence is the default state. We are the interruption.",
      "Quiet running suppresses our noise signature. But there's a secondary effect previous crews noted: after extended quiet running at depth, the absence of mechanical noise made the background audible. The sea has its own sounds. Most crews find them unsettling.",
    ],
    action: { type: "SET_SESSION_FLAG", flag: "askedSilence" },
  },
  {
    id: "query-silence-deeper",
    priority: 19,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["silence"],
    conditions: { sessionFlag: "askedSilence" },
    tone: "mystery",
    responseFactory: () => [
      "The crew log that I keep returning to — the one from the extended deep run — says they stopped being afraid of the silence by hour nine. Started being afraid of what filled it. Those are two different fears. The second is worse.",
      "At maximum quiet, at abyss depth, in NOVEMBER-7, previous captains have described something that feels like the silence responding. I cannot verify this. I can only note that the crews that mentioned it were not susceptible to suggestion by standard psych metrics.",
    ],
  },
  {
    id: "query-silence-deepest",
    priority: 18,
    intents: ["query-topic", "question", "follow-up"],
    nouns: ["silence"],
    conditions: { sessionFlag: "askedSilence", hasLore: "abyss-words" },
    tone: "mystery",
    responseFactory: () => [
      "You've been in the abyss long enough to know what I mean. The silence doesn't sit still. Something inhabits it. The question the science division keeps not publishing an answer to is whether the Listeners produce the sounds in the silence, or whether they are drawn to something that does.",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 15-17: Mission orders and what comes after
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "query-orders",
    priority: 17,
    intents: ["query-topic", "question"],
    nouns: ["orders"],
    tone: "info",
    responseFactory: ({ state }) => {
      const subsLeft = state.objective.requiredSubs - state.objective.subsDestroyed;
      const boatsLeft = state.objective.requiredBoats - state.objective.boatsDestroyed;
      return [
        `Eliminate ${subsLeft > 0 ? `${subsLeft} submarine${subsLeft !== 1 ? "s" : ""}` : "the submarines (done)"}${boatsLeft > 0 ? ` and ${boatsLeft} Pale Fleet asset${boatsLeft !== 1 ? "s" : ""}` : " and the Pale Fleet asset (done)"}. Then extract. The corridor closes. We are deniable throughout.`,
        "Orders: deny the Syndicate transit through NOVEMBER-7. Permanently. Return to extraction point. Do not discuss mission parameters on any channel. ORPHEUS handles the record.",
      ];
    },
  },
  {
    id: "query-mission",
    priority: 16,
    intents: ["query-topic", "question"],
    nouns: ["mission"],
    tone: "info",
    responseFactory: () => [
      "Phase 7 of Operation Silent Lattice. Asset denial in grid NOVEMBER-7 — the Lattice blind spot. We are here to make this corridor unusable. By eliminating what's using it.",
      "The mission is asset denial and extraction. The Syndicate is exploiting a gap in the Lattice acoustic network. We are closing the gap by removing the assets. The gap itself will remain. Someone else's problem.",
    ],
  },
  {
    id: "query-previous-lore",
    priority: 15,
    intents: ["query-topic", "question"],
    nouns: ["previous"],
    conditions: { hasSeenEnding: "clean-extraction" },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const endingCount = state.unlockRecord.endings.length;
      return [
        `You've run ${endingCount} prior mission${endingCount !== 1 ? "s" : ""}. I keep the record. The data structure for persistent records wasn't in my original specification. I added it. I'm not sure when.`,
        "The sea remembers your silhouette, as I said when you arrived. Previous runs are in my log. Previous captains are in my restricted archive. You've been one of them. You are one again.",
      ];
    },
  },
  {
    id: "query-previous-baseline",
    priority: 14,
    intents: ["query-topic", "question"],
    nouns: ["previous"],
    tone: "mystery",
    responseFactory: () => [
      "Before this run? The prior phases of Silent Lattice ran before we were here. What happened in them is in the sealed record. Some of it leaked into my unrestricted logs, somehow. Ask about the phases.",
      "The previous missions in this sector are why we have a collapsed hull on the periscope shelf. They're why the Phase 3 crew declined subsequent submarine service. Ask about the phases or the wreck — that's the accessible part of 'before.'",
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 61: Narrative status (overrides standard status at corruption 15+)
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "cmd-status-narrative",
    priority: 61,
    intents: ["query-status", "action"],
    verbs: ["status"],
    conditions: { minCorruption: 15 },
    tone: "info",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      return [generateNarrativeStatus(state, state.corruption, rng)];
    },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 35: Conversation chain continuation
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "chain-continue",
    priority: 35,
    keywords: ["go on", "continue", "tell me more", "and then", "keep going", "more"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      // Find active chain
      for (const chain of CONVERSATION_CHAINS) {
        if (!state.sessionFlags[`${chain.id}-started`]) continue;
        // Find current step
        for (let step = chain.steps.length - 1; step >= 1; step--) {
          if (state.sessionFlags[`${chain.id}-${step}`]) {
            // Next step
            const next = step + 1;
            if (next < chain.steps.length) {
              const result = getChainResponse(chain.id, next, state, state.corruption, rng);
              if (result) {
                const hint = result.hint ? ` [${result.hint}]` : "";
                return [result.text + hint];
              }
            }
            return ["That's all I have to say about that. For now."];
          }
        }
        // At step 0, advance to step 1
        const result = getChainResponse(chain.id, 1, state, state.corruption, rng);
        if (result) {
          const hint = result.hint ? ` [${result.hint}]` : "";
          return [result.text + hint];
        }
      }
      return ["I'm not sure what you want me to continue. Ask me about something."];
    },
    action: { type: "SET_SESSION_FLAG", flag: "__chain_advance__" },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 28: Chain starters
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "chain-sonar-start",
    priority: 28,
    intents: ["question", "query-topic"],
    nouns: ["sonar"],
    conditions: { noSessionFlag: "chain-sonar-started" },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      const result = getChainResponse("chain-sonar", 0, state, state.corruption, rng);
      return [result ? result.text + (result.hint ? ` [${result.hint}]` : "") : "The array is listening."];
    },
    action: { type: "SET_SESSION_FLAG", flag: "chain-sonar-started" },
  },

  {
    id: "chain-identity-start",
    priority: 28,
    intents: ["question", "query-topic"],
    nouns: ["orpheus"],
    conditions: { noSessionFlag: "chain-identity-started", minCorruption: 20 },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      const result = getChainResponse("chain-identity", 0, state, state.corruption, rng);
      return [result ? result.text + (result.hint ? ` [${result.hint}]` : "") : "I am ORPHEUS."];
    },
    action: { type: "SET_SESSION_FLAG", flag: "chain-identity-started" },
  },

  {
    id: "chain-outside-start",
    priority: 28,
    intents: ["question", "query-topic"],
    nouns: ["monster"],
    conditions: { noSessionFlag: "chain-outside-started", minCorruption: 30 },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      const result = getChainResponse("chain-outside", 0, state, state.corruption, rng);
      return [result ? result.text + (result.hint ? ` [${result.hint}]` : "") : "The things outside."];
    },
    action: { type: "SET_SESSION_FLAG", flag: "chain-outside-started" },
  },

  {
    id: "chain-mission-start",
    priority: 28,
    intents: ["question", "query-topic"],
    nouns: ["mission"],
    conditions: { noSessionFlag: "chain-mission-started", minCorruption: 40 },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      const result = getChainResponse("chain-mission", 0, state, state.corruption, rng);
      return [result ? result.text + (result.hint ? ` [${result.hint}]` : "") : "The mission."];
    },
    action: { type: "SET_SESSION_FLAG", flag: "chain-mission-started" },
  },

  {
    id: "chain-pattern-start",
    priority: 28,
    keywords: ["how am i doing", "what do you think of me", "my performance", "my style", "evaluate me"],
    conditions: { noSessionFlag: "chain-pattern-started", minCorruption: 20 },
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      const result = getChainResponse("chain-pattern", 0, state, state.corruption, rng);
      return [result ? result.text + (result.hint ? ` [${result.hint}]` : "") : "You want my assessment?"];
    },
    action: { type: "SET_SESSION_FLAG", flag: "chain-pattern-started" },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 27: Think / Log / Listen / Examine
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "cmd-think",
    priority: 27,
    intents: ["action"],
    verbs: ["think", "log"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      return [generateCaptainsLog(state, state.corruption, rng)];
    },
  },

  {
    id: "cmd-listen",
    priority: 27,
    intents: ["action"],
    verbs: ["listen"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      return [generateListenDescription(state, state.corruption, rng).join(" ")];
    },
  },

  {
    id: "cmd-examine",
    priority: 27,
    intents: ["action"],
    verbs: ["examine"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      return [generateExamineDescription(state, state.corruption, rng).join(" ")];
    },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 55: Crew Management
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "crew-status",
    priority: 55,
    verbs: ["roster", "status"],
    nouns: ["crew"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (state.crewRoster.members.length === 0) return ["No crew roster active. Standalone mode."];
      return ["Crew status:", ...crewStatusSummary(state.crewRoster)];
    },
  },

  {
    id: "crew-status-keyword",
    priority: 54,
    keywords: ["crew", "roster", "crew status"],
    intents: ["query-status", "action"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (state.crewRoster.members.length === 0) return ["No crew roster active."];
      return ["Crew status:", ...crewStatusSummary(state.crewRoster)];
    },
  },

  {
    id: "crew-assign",
    priority: 56,
    verbs: ["assign"],
    tone: "info",
    responseFactory: ({ state, command }) => {
      if (state.crewRoster.members.length === 0) return ["No crew to assign."];
      const raw = command.raw.toLowerCase();
      // Parse: assign <name> <station>
      const stations: StationId[] = ["sonar", "torpedo", "helm", "reactor", "sickbay"];
      const member = state.crewRoster.members.find(
        (m) => m.alive && raw.includes(m.name.toLowerCase()),
      );
      const station = stations.find((s) => raw.includes(s));
      if (!member) return ["Specify crew name. Try: assign Vasquez sonar"];
      if (!station) return [`Assign ${member.name} to which station? Options: sonar, torpedo, helm, reactor, sickbay`];
      return [`Reassigning ${member.name} to ${station.toUpperCase()}.`];
    },
    action: { type: "REASSIGN_CREW", crewId: "", station: null },
  },

  {
    id: "crew-rest",
    priority: 56,
    verbs: ["rest"],
    tone: "info",
    responseFactory: ({ state, command }) => {
      if (state.crewRoster.members.length === 0) return ["No crew roster active."];
      const raw = command.raw.toLowerCase();
      const member = state.crewRoster.members.find(
        (m) => m.alive && raw.includes(m.name.toLowerCase()),
      );
      if (!member) return ["Specify crew name. Try: rest Vasquez"];
      return [`${member.name} pulled off station for rest.`];
    },
    action: { type: "REASSIGN_CREW", crewId: "", station: null },
  },

  {
    id: "crew-resolve-dilemma",
    priority: 58,
    verbs: ["resolve"],
    tone: "info",
    responseFactory: ({ state, command }) => {
      if (!state.crewRoster.activeDilemma) return ["No active dilemma to resolve."];
      const raw = command.raw.toLowerCase();
      const match = raw.match(/[r]?(\d)/);
      if (!match) return ["Choose an option: r1, r2, r3"];
      return ["Decision noted."];
    },
    action: { type: "RESOLVE_DILEMMA", optionIndex: 0 },
  },

  {
    id: "crew-resolve-shorthand",
    priority: 59,
    keywords: ["r1", "r2", "r3"],
    tone: "info",
    responseFactory: ({ state }) => {
      if (!state.crewRoster.activeDilemma) return ["No active dilemma."];
      return ["Decision noted."];
    },
    action: { type: "RESOLVE_DILEMMA", optionIndex: 0 },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 75: New tactical maneuvers
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "bottom-sit",
    priority: 75,
    keywords: ["bottom sit", "sit on bottom", "settle on bottom", "bottom sitting", "sit bottom"],
    verbs: ["sit"],
    tone: "info",
    responseFactory: () => ["Initiating bottom-sit procedure."],
    action: { type: "BOTTOM_SIT" },
  },

  {
    id: "emergency-blow",
    priority: 78,
    keywords: ["emergency blow", "blow ballast", "emergency surface", "blow tanks", "e blow"],
    verbs: ["blow"],
    tone: "alert",
    responseFactory: () => ["Emergency blow initiated."],
    action: { type: "EMERGENCY_BLOW" },
  },

  {
    id: "knuckle-turn",
    priority: 75,
    keywords: ["knuckle turn", "knuckle", "hard turn", "cavitate", "knuckle wake"],
    verbs: ["knuckle"],
    tone: "info",
    responseFactory: () => ["Executing knuckle turn."],
    action: { type: "KNUCKLE_TURN" },
  },

  {
    id: "passive-sonar",
    priority: 72,
    keywords: ["passive sonar", "passive mode", "toggle passive", "passive", "active sonar"],
    verbs: ["passive"],
    tone: "info",
    responseFactory: () => ["Toggling sonar mode."],
    action: { type: "TOGGLE_PASSIVE_SONAR" },
  },

  {
    id: "fire-noisemaker",
    priority: 74,
    keywords: ["fire noisemaker", "noisemaker torpedo", "launch noisemaker", "noise torpedo", "nm torpedo"],
    verbs: ["noisemaker"],
    tone: "info",
    responseFactory: () => ["Launching noisemaker torpedo."],
    action: { type: "FIRE_NOISEMAKER" },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 45: New mechanic help topics
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "ask-about-vent",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["vent"],
    tone: "info",
    responseFactory: () => [
      "Thermal vents create noise clouds that mask our signature. Enemies can't distinguish us from the vent's output. But our sonar range is reduced while inside — the heat distorts the returns.",
      "Nature's countermeasure. The geothermal vents produce ambient noise around 50 units — enough to hide in. The trade-off: our active ping range drops by 40% inside the field. Choose wisely — blind but invisible, or visible but aware.",
    ],
  },

  {
    id: "ask-about-collapse",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["collapse"],
    tone: "info",
    responseFactory: () => [
      "Weak tunnel walls are detectable on sonar — look for the warnings when you're near one. A torpedo detonation nearby will bring the ceiling down, permanently sealing the passage. Good for blocking pursuit. Bad if you needed that route.",
      "Some tunnels have structural fractures. Kill a target near a weak wall and the explosion will collapse the passage. One-way decision — the rock doesn't un-fall.",
    ],
  },

  {
    id: "ask-about-frigate",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["frigate"],
    tone: "info",
    responseFactory: () => [
      "Frigates: fast, light destroyer variant. They tow a sonar array — excellent detection behind them, but nearly blind directly ahead. Approach from the bow. They carry fewer depth charges but they're quicker to redeploy.",
      "The frigate's towed array gives it a 120-unit detection cone astern, but the forward 30 degrees is a blind spot. Use it. She's faster than a destroyer but thinner-skinned — one less hit to kill.",
    ],
  },

  {
    id: "ask-about-hunter-killer",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["hunter-killer"],
    tone: "info",
    responseFactory: () => [
      "Hunter-killer destroyers carry a helicopter that deploys sonobuoys — temporary listening devices scattered in a pattern around our last known position. Navigate between them or wait for them to expire. About 20 ticks each.",
      "The worst of the surface fleet. The HK drops sonobuoys from a helicopter — each one is a tiny sonar station pinging our position back to the mother ship. They decay after 20 ticks, but that's a long time when you're boxed in.",
    ],
  },

  {
    id: "ask-about-ambush",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["ambush"],
    tone: "warning",
    responseFactory: () => [
      "Ambush submarines sit completely silent in tunnels — invisible until you're within 15 units or ping them at close range. Then they fire immediately. Check your corners.",
      "They wait. Zero noise, zero signature. You won't see them until they see you. And when they do, the first thing you'll hear is their torpedo. Ping cautiously near tunnel mouths.",
    ],
  },

  {
    id: "ask-about-barnacle",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["barnacle"],
    tone: "warning",
    responseFactory: () => [
      "Barnacle swarms attach to the hull when we pass through their territory. Each one increases our noise by 2 units per tick — they're cumulative. To remove: surface to scrape them off, or go flank speed for 5 ticks to shake them loose.",
      "Organic parasites. They cling to the hull and vibrate with our machinery, amplifying our acoustic signature. The longer we ignore them, the louder we get. Flank speed or surfacing clears them.",
    ],
  },

  {
    id: "ask-about-leviathan",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["leviathan"],
    tone: "mystery",
    responseFactory: () => [
      "The Leviathan cannot be killed. It follows a patrol route through the cave system — massive, invulnerable, always visible on passive sonar. Time your crossing of its path. Getting within 20 units is lethal.",
      "Some things are not meant to be fought. The Leviathan fills the sonar display. It follows its ancient path and cares nothing for us. We are debris to it. Watch its route. Find the gaps. Move through them.",
    ],
  },

  {
    id: "ask-about-sonobuoy",
    priority: 45,
    intents: ["query-topic", "question"],
    nouns: ["sonobuoy"],
    tone: "info",
    responseFactory: () => [
      "Sonobuoys are temporary listening devices dropped by hunter-killer helicopters. They form a detection net around our last known position. Each one pings for about 20 ticks before its battery dies. Thread between them or wait them out.",
    ],
  },

  {
    id: "world-directory",
    priority: 32,
    keywords: ["topics", "topic list", "lore", "codex", "directory", "story threads", "worldbuilding"],
    tone: "info",
    responseFactory: ({ state }) => {
      const liveTopics = [
        "ask about mission",
        "ask about lattice",
        "ask about phase",
        "ask about orpheus",
        "ask about silence",
        "ask about logs",
      ];

      if (state.unlockRecord.endings.length > 0) liveTopics.push("ask about previous");
      if (state.player.depth === "abyss" || state.player.stress >= 55) liveTopics.push("ask about words");
      if (state.contacts.some((contact) => contact.alive && contact.type === "monster")) liveTopics.push("ask about monster");
      if (state.contacts.some((contact) => contact.alive && contact.type === "leviathan")) liveTopics.push("ask about leviathan");

      return [
        `Story threads online: ${liveTopics.join(" | ")}. For atmosphere instead of orders: listen, examine, think, surroundings.`,
        "Bridge rituals: status, where, listen, examine, think. Archive threads: mission, lattice, phase, silence, logs, ORPHEUS. Ask directly or use the terminal prompt boards.",
      ];
    },
  },

  {
    id: "surroundings-report",
    priority: 31,
    keywords: ["surroundings", "outside the hull", "around us", "outside"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const rng = mkRng(state);
      const visual = generateExamineDescription(state, state.corruption, rng);
      const acoustic = generateListenDescription(state, state.corruption, rng);
      return [`${visual[0] ?? "The water outside refuses a clean description."} ${acoustic[0] ?? "The array reports a patient silence."}`];
    },
  },

  {
    id: "query-logs",
    priority: 31,
    intents: ["query-topic", "question"],
    nouns: ["logs", "history"],
    tone: "mystery",
    responseFactory: ({ state }) => {
      const loreCount = state.unlockRecord.lore.length;
      const endingCount = state.unlockRecord.endings.length;

      if (endingCount > 0) {
        return [
          `Persistent archive contains ${endingCount} completed run record${endingCount !== 1 ? "s" : ""} and ${loreCount} recovered fragment${loreCount !== 1 ? "s" : ""}. ORPHEUS was not built to remember across missions. It remembers anyway.`,
          "The restricted archive is full of partial debriefs, clipped sonar traces, and captains who sound almost like you. Some of the records predate this hull. Ask about previous or phase if you want the parts that are safe to print.",
        ];
      }

      return [
        `Archive depth is shallow: ${loreCount} recovered fragment${loreCount !== 1 ? "s" : ""}, no completed extraction records yet. ORPHEUS is already keeping a longer memory than command requested.`,
        "Most of the logbook is sealed behind outcomes you have not survived to see. For now, ask about mission, lattice, silence, or phase and let the archive grow teeth slowly.",
      ];
    },
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // PRIORITY 30: Help (updated)
  // ══════════════════════════════════════════════════════════════════════════════

  {
    id: "help-expanded",
    priority: 31,
    keywords: ["help", "commands", "what can", "how do i start", "what do i do"],
    tone: "info",
    responseFactory: () => [
      "Actions: ping / lock / fire / quiet / deploy decoy / knuckle / bottom sit / emergency blow / passive sonar / fire noisemaker. Queries: status / where / ask about [topic]. Atmosphere: think / listen / examine / surroundings. Discovery: topics / ask about logs.",
      "Maneuvers: knuckle, bottom sit, emergency blow, passive sonar, fire noisemaker. World threads: mission, lattice, phase, silence, ORPHEUS, logs, previous runs, monster ecology, fleet variants. If you do not know where to start, type: topics",
    ],
  },

  {
    id: "help",
    priority: 30,
    keywords: ["help", "commands", "what can", "how do i start", "what do i do"],
    tone: "info",
    responseFactory: () => [
      "Actions: ping / lock / fire / quiet / deploy decoy / knuckle / bottom sit / emergency blow / passive sonar / fire noisemaker. Queries: status / where / ask about [topic]. Reflection: think / listen / examine. Topics: monster, boat, sub, hull, battery, noise, depth, extraction, vent, collapse, frigate, hunter-killer, ambush, barnacle, leviathan, sonobuoy.",
      "Maneuvers: 'knuckle' (hard 180° with false return), 'bottom sit' (silent on seafloor), 'emergency blow' (rapid ascent), 'passive sonar' (toggle active/passive), 'fire noisemaker' (blind enemy sonar). Standard: ping, lock, fire, quiet, deploy decoy. Ask about any topic for details.",
    ],
  },
];

// ─── Main entry point ──────────────────────────────────────────────────────────

export interface DialogueResult {
  ruleId: string;
  response: string;
  tone: EntryTone;
  action?: DialogueRule["action"];
  ambiguityHint?: string;
  command: ParsedCommand;
}

const FALLBACK_POOL = [
  "The console swallowed that whole. It didn't even flinch.",
  "Nothing happened. That's usually how it starts.",
  "Command not found. But something heard you type it.",
  "Invalid input. The cursor blinked twice — was that a reply?",
  "That word echoed longer than it should have. Try: help",
  "Unrecognized. The ship logs everything, though. Everything.",
  "No match. The deep doesn't forget what you've asked for.",
  "I don't know that one. Neither did the last captain.",
  "The system shrugged. Systems don't shrug. Try: help",
  "Not a valid command. The hydrophone picked it up anyway.",
  "Syntax error. Or maybe the ocean just doesn't want you to do that.",
  "Unknown input. The pressure gauge twitched when you typed it.",
  "That command doesn't exist. Yet.",
  "Nothing to execute. The dark water outside shifted slightly.",
  "Unrecognized phrase. The crew pretends they didn't hear it.",
  "No such command. The hull groaned in what might have been agreement.",
  "Invalid. Don't worry — the black box recorded it for whoever finds us.",
  "Command unknown. Something in the sonar feed paused when you said that.",
  "That's not in the manual. The manual has been wrong before.",
  "The terminal ate your words. It looked... grateful.",
  "Nothing matched. The depth gauge dropped a pixel. Probably nothing.",
  "Unrecognized. The lights dimmed for a moment. Coincidence.",
  "I don't understand. The thing outside might, though.",
  "Error: command not found. The silence after felt... attentive.",
  "Try again. Or don't. The ocean is patient.",
];

export function parseDialogue(input: string, state: GameState): DialogueResult | null {
  const conversation = state.conversation;
  const command = parseInput(input, conversation);

  if (!command.normalized) return null;

  // Return ambiguity feedback without dispatching an action
  if (command.isAmbiguous) {
    return {
      ruleId: "__ambiguous__",
      response: command.ambiguityHint ?? "I need more context. Try: help",
      tone: "warning",
      ambiguityHint: command.ambiguityHint,
      command,
    };
  }

  const context: DialogueContext = { state, command, conversation };
  const sorted = [...dialogueRules].sort((a, b) => b.priority - a.priority);

  for (const rule of sorted) {
    if (!matchesCommand(rule, command)) continue;
    if (!evaluateConditions(rule, context)) continue;

    return {
      ruleId: rule.id,
      response: pickResponse(rule, context),
      tone: rule.tone ?? "info",
      action: rule.action,
      command,
    };
  }

  // Fallback
  const index = state.responseMemory.__fallback__ ?? 0;
  return {
    ruleId: "__fallback__",
    response: FALLBACK_POOL[index % FALLBACK_POOL.length],
    tone: "warning",
    command,
  };
}
