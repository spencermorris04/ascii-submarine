/**
 * Playtest Harness — Automated bot-driven simulation for balance analysis
 *
 * Runs deterministic bot archetypes through every zone, collecting telemetry
 * on difficulty, pacing, economy, transcript congestion, and corruption.
 *
 * All functions are pure — no side effects, no DOM, no audio.
 */

import { createInitialState, gameReducer, distanceTo, bearingFrom, PING_RANGE } from "./engine";
import { getZoneTemplate, ZONE_TEMPLATES, ZONE_GRAPH } from "./campaign/zones";
import type {
  Contact,
  DepthBand,
  GameAction,
  GameState,
  MissionFamily,
  SpeedMode,
  TerminalEntry,
  ZoneTemplate,
} from "./types";

// ─── Bot Strategy Profiles ──────────────────────────────────────────────────

export interface BotProfile {
  name: string;
  description: string;

  // Ping behavior
  pingIntervalTicks: number;   // ticks between pings (lower = more aggressive)
  pingOnlyWhenNoTarget: boolean;

  // Movement
  defaultSpeed: SpeedMode;
  fleeSpeed: SpeedMode;        // speed when fleeing to extraction
  useQuiet: boolean;           // whether to use quiet command at all
  quietBelowDistance: number;  // go quiet when hostile within this range

  // Engagement
  engageRange: number;         // distance at which to start locking targets
  fireWhenReady: boolean;      // fire as soon as lock reaches 100%
  fleeHullThreshold: number;   // hull% to abandon engagement and head for extraction
  fleeBatteryThreshold: number; // battery% to head for extraction
  maxKillsBeforeFlee: number;  // stop engaging after this many kills (for cautious bots)

  // Depth management
  usesDepthChanges: boolean;
  preferredDepth: DepthBand;
  diveWhenTracked: boolean;    // drop to deep when enemy is tracking

  // Navigation
  headToExtraction: boolean;   // always move toward extraction (vs. hunting targets)
  navigateToRecovery: boolean; // move to recovery site for recovery missions
}

const BOT_CAUTIOUS: BotProfile = {
  name: "cautious",
  description: "Pings rarely, stays quiet, evades contacts, prioritizes survival",
  pingIntervalTicks: 25,
  pingOnlyWhenNoTarget: false,
  defaultSpeed: "silent",
  fleeSpeed: "standard",
  useQuiet: true,
  quietBelowDistance: 45,
  engageRange: 50,
  fireWhenReady: true,
  fleeHullThreshold: 40,
  fleeBatteryThreshold: 25,
  maxKillsBeforeFlee: 99,
  usesDepthChanges: true,
  preferredDepth: "deep",
  diveWhenTracked: true,
  headToExtraction: false,
  navigateToRecovery: true,
};

const BOT_AGGRESSIVE: BotProfile = {
  name: "aggressive",
  description: "Pings often, uses flank speed, engages everything, takes risks",
  pingIntervalTicks: 8,
  pingOnlyWhenNoTarget: false,
  defaultSpeed: "standard",
  fleeSpeed: "flank",
  useQuiet: false,
  quietBelowDistance: 0,
  engageRange: 70,
  fireWhenReady: true,
  fleeHullThreshold: 15,
  fleeBatteryThreshold: 10,
  maxKillsBeforeFlee: 99,
  usesDepthChanges: false,
  preferredDepth: "periscope",
  diveWhenTracked: false,
  headToExtraction: false,
  navigateToRecovery: true,
};

const BOT_NEWBIE: BotProfile = {
  name: "newbie",
  description: "Doesn't use quiet, doesn't manage depth, ignores warnings, pings moderately",
  pingIntervalTicks: 12,
  pingOnlyWhenNoTarget: true,
  defaultSpeed: "standard",
  fleeSpeed: "standard",
  useQuiet: false,
  quietBelowDistance: 0,
  engageRange: 60,
  fireWhenReady: true,
  fleeHullThreshold: 20,
  fleeBatteryThreshold: 15,
  maxKillsBeforeFlee: 99,
  usesDepthChanges: false,
  preferredDepth: "periscope",
  diveWhenTracked: false,
  headToExtraction: false,
  navigateToRecovery: true,
};

const BOT_OPTIMAL: BotProfile = {
  name: "optimal",
  description: "Uses all mechanics correctly — quiet, depth, selective engagement",
  pingIntervalTicks: 15,
  pingOnlyWhenNoTarget: false,
  defaultSpeed: "silent",
  fleeSpeed: "standard",
  useQuiet: true,
  quietBelowDistance: 40,
  engageRange: 55,
  fireWhenReady: true,
  fleeHullThreshold: 30,
  fleeBatteryThreshold: 20,
  maxKillsBeforeFlee: 99,
  usesDepthChanges: true,
  preferredDepth: "deep",
  diveWhenTracked: true,
  headToExtraction: false,
  navigateToRecovery: true,
};

const BOT_STEALTH: BotProfile = {
  name: "stealth",
  description: "Minimizes noise, avoids combat, beelines extraction — ideal for transit missions",
  pingIntervalTicks: 40,
  pingOnlyWhenNoTarget: false,
  defaultSpeed: "silent",
  fleeSpeed: "silent",
  useQuiet: true,
  quietBelowDistance: 60,
  engageRange: 30,
  fireWhenReady: true,
  fleeHullThreshold: 50,
  fleeBatteryThreshold: 30,
  maxKillsBeforeFlee: 0,
  usesDepthChanges: true,
  preferredDepth: "deep",
  diveWhenTracked: true,
  headToExtraction: true,
  navigateToRecovery: true,
};

export const BOT_PROFILES: BotProfile[] = [
  BOT_CAUTIOUS,
  BOT_AGGRESSIVE,
  BOT_NEWBIE,
  BOT_OPTIMAL,
  BOT_STEALTH,
];

// ─── Telemetry Types ────────────────────────────────────────────────────────

export interface TranscriptWindow {
  tickStart: number;
  tickEnd: number;
  entryCount: number;
  entries: { tick: number; tone: string; text: string }[];
}

export interface CriticalAlertBuried {
  tick: number;
  alertText: string;
  alertTone: string;
  nearbyEntryCount: number; // entries within ±2 ticks
}

export interface TelemetrySnapshot {
  tick: number;
  hull: number;
  battery: number;
  noise: number;
  stress: number;
  corruption: number;
  torpedoes: number;
  networkAlert: number;
  phase: string;
  depth: DepthBand;
  speed: SpeedMode;
  contactsAlive: number;
  contactsTracking: number;
  incomingWeapons: number;
  distToExtraction: number;
  transcriptLength: number;
}

export interface PlaytestReport {
  // Identity
  zone: string;
  zoneName: string;
  family: MissionFamily;
  tier: number;
  bot: string;
  seed: number;

  // Outcome
  outcome: string;    // ending type or phase
  ticks: number;
  completed: boolean; // reached "complete" phase

  // Final state
  hullAtEnd: number;
  batteryAtEnd: number;
  corruptionAtEnd: number;
  networkAlertAtEnd: number;

  // Combat
  torpedoesFired: number;
  torpedoHitRate: number;
  killsSubs: number;
  killsBoats: number;
  killsTotal: number;
  crewLost: number;

  // Economy
  behaviorProfile: {
    pingsIssued: number;
    quietCommands: number;
    warningsIgnored: number;
    ticksAtSilent: number;
    ticksAtFlank: number;
  };

  // ─── Pacing / Transcript Analysis ───
  totalTranscriptEntries: number;
  /** Highest number of entries in any 5-tick window */
  peakCongestion5Tick: number;
  /** Highest number of entries in any 10-tick window */
  peakCongestion10Tick: number;
  /** Average entries per 10-tick window */
  avgCongestion10Tick: number;
  /** Critical alerts (damage, torpedo-incoming, hull-critical) that fired within ±2 ticks of 3+ other entries */
  criticalAlertsBuried: CriticalAlertBuried[];
  /** Consecutive ticks where nothing happened (no new entries, no phase change, no combat) */
  longestDeadStretch: number;
  /** Total ticks in "dead" stretches (>8 ticks without events) */
  totalDeadTicks: number;

  // ─── Difficulty Markers ───
  /** Number of ticks where hull < 25 */
  ticksInDanger: number;
  /** Number of ticks where battery < 15 */
  ticksLowBattery: number;
  /** Peak corruption reached */
  peakCorruption: number;
  /** Peak network alert reached */
  peakNetworkAlert: number;
  /** Time (ticks) to first enemy kill */
  ticksToFirstKill: number | null;
  /** Time (ticks) from objectives complete to extraction */
  ticksInExtraction: number;

  // ─── Snapshots for time-series analysis ───
  snapshots: TelemetrySnapshot[];
}

// ─── Bot Decision Engine ────────────────────────────────────────────────────

function botDecide(state: GameState, bot: BotProfile, ticksSinceLastPing: number, totalKills: number): GameAction | null {
  const { player, contacts, objective } = state;

  // Already done
  if (state.phase === "complete" || state.phase === "failed") return null;

  // --- Depth management ---
  if (bot.usesDepthChanges && player.depth !== bot.preferredDepth && state.tick < 5) {
    const targetDI = ["surface", "periscope", "deep", "abyss"].indexOf(bot.preferredDepth);
    const currentDI = ["surface", "periscope", "deep", "abyss"].indexOf(player.depth);
    if (targetDI > currentDI) return { type: "STEP_DEPTH", delta: 1 };
    if (targetDI < currentDI) return { type: "STEP_DEPTH", delta: -1 };
  }

  // --- Dive when tracked ---
  if (bot.diveWhenTracked && player.depth !== "deep" && player.depth !== "abyss") {
    const tracked = contacts.some(
      (c) => c.alive && (c.aiState === "firing-solution" || c.aiState === "attack"),
    );
    if (tracked) return { type: "STEP_DEPTH", delta: 1 };
  }

  // --- Flee conditions ---
  const shouldFlee =
    player.hull < bot.fleeHullThreshold ||
    player.battery < bot.fleeBatteryThreshold ||
    totalKills >= bot.maxKillsBeforeFlee;

  // --- Recovery hold: if at recovery site, stay still (reduce speed to hold position) ---
  if (
    objective.family === "recovery" &&
    !objective.recoveryComplete &&
    objective.recoverySite &&
    bot.navigateToRecovery &&
    !shouldFlee
  ) {
    const distToSite = distanceTo(player, objective.recoverySite);
    if (distToSite < 20) {
      // Hold position — use silent speed and don't navigate away
      if (player.speed !== "silent") return { type: "SET_SPEED", speed: "silent" };
      // Just ping periodically while holding
      if (state.pingCooldown === 0 && ticksSinceLastPing >= bot.pingIntervalTicks) {
        return { type: "PING" };
      }
      return null; // hold position
    }
  }

  // --- Speed management ---
  const hostileNearby = contacts.some(
    (c) => c.alive && c.type !== "obstacle" && c.type !== "decoy" &&
      distanceTo(player, c) < bot.quietBelowDistance,
  );

  if (bot.useQuiet && hostileNearby && player.quietTicks === 0) {
    return { type: "QUIET" };
  }

  // Use standard speed when far from targets/extraction to avoid timing out
  const distToGoal = getDistanceToGoal(state, bot, shouldFlee);
  const needsSpeed = distToGoal > 100 && player.battery > 30;
  const desiredSpeed = shouldFlee
    ? bot.fleeSpeed
    : needsSpeed && bot.defaultSpeed === "silent"
      ? "standard"
      : bot.defaultSpeed;
  if (player.speed !== desiredSpeed && !hostileNearby) {
    return { type: "SET_SPEED", speed: desiredSpeed };
  }

  // --- Navigation: turn toward target ---
  const navigationTarget = getNavigationTarget(state, bot, shouldFlee);
  if (navigationTarget) {
    const bearing = bearingFrom(player, navigationTarget);
    const rel = ((bearing - player.heading + 540) % 360) - 180;
    if (Math.abs(rel) > 5) {
      const delta = Math.sign(rel) * Math.min(15, Math.abs(rel));
      return { type: "TURN", delta };
    }
  }

  // --- Ping ---
  if (state.pingCooldown === 0 && ticksSinceLastPing >= bot.pingIntervalTicks) {
    if (!bot.pingOnlyWhenNoTarget || !state.targetId) {
      return { type: "PING" };
    }
  }

  // --- Targeting ---
  if (!state.targetId && !shouldFlee) {
    const engageable = contacts.filter(
      (c) => c.alive && c.revealedTicks > 0 && c.type !== "obstacle" && c.type !== "decoy" &&
        distanceTo(player, c) < bot.engageRange,
    );
    if (engageable.length > 0) {
      return { type: "LOCK_TARGET" };
    }
  }

  // --- Fire ---
  if (state.targetId && state.lockProgress >= 100 && player.torpedoes > 0 && bot.fireWhenReady) {
    return { type: "FIRE" };
  }

  return null;
}

function getDistanceToGoal(state: GameState, bot: BotProfile, shouldFlee: boolean): number {
  const target = getNavigationTarget(state, bot, shouldFlee);
  if (!target) return 0;
  return distanceTo(state.player, target);
}

function getNavigationTarget(
  state: GameState,
  bot: BotProfile,
  shouldFlee: boolean,
): { x: number; y: number } | null {
  const { objective, player, contacts, phase } = state;

  // Always head to extraction if fleeing or in extraction phase
  if (shouldFlee || phase === "extraction" || bot.headToExtraction) {
    // For recovery missions, go to recovery site first if not complete
    if (
      objective.family === "recovery" &&
      !objective.recoveryComplete &&
      objective.recoverySite &&
      bot.navigateToRecovery &&
      !shouldFlee
    ) {
      return objective.recoverySite;
    }
    return objective.extraction;
  }

  // For recovery missions, navigate to recovery site
  if (
    objective.family === "recovery" &&
    !objective.recoveryComplete &&
    objective.recoverySite &&
    bot.navigateToRecovery
  ) {
    return objective.recoverySite;
  }

  // For patrol-hunt, navigate toward nearest revealed hostile
  const target = state.targetId
    ? contacts.find((c) => c.id === state.targetId && c.alive)
    : null;

  if (target && target.revealedTicks > 0) {
    return target;
  }

  // Wander toward nearest revealed contact we need to kill
  const killable = contacts.filter(
    (c) => c.alive && c.revealedTicks > 0 && c.type !== "obstacle" && c.type !== "decoy" &&
      (c.type === "submarine" || c.type === "boat"),
  );
  if (killable.length > 0) {
    killable.sort((a, b) => distanceTo(player, a) - distanceTo(player, b));
    return killable[0];
  }

  // No targets visible — head generally toward center to find enemies
  if (distanceTo(player, { x: 0, y: 0 }) > 60) {
    return { x: 0, y: 0 };
  }

  // Default: wander forward
  return null;
}

// ─── Telemetry Collection ───────────────────────────────────────────────────

function collectSnapshot(state: GameState): TelemetrySnapshot {
  const activeHostiles = state.contacts.filter(
    (c) => c.alive && c.type !== "obstacle" && c.type !== "decoy",
  );
  const trackingUs = activeHostiles.filter(
    (c) => c.aiState === "firing-solution" || c.aiState === "attack",
  );
  const incomingWeapons =
    state.incomingTorpedoes.filter((t) => !t.exploded).length +
    state.depthCharges.filter((d) => !d.exploded).length;

  return {
    tick: state.tick,
    hull: state.player.hull,
    battery: state.player.battery,
    noise: state.player.noise,
    stress: state.player.stress,
    corruption: state.corruption,
    torpedoes: state.player.torpedoes,
    networkAlert: state.networkAlertLevel,
    phase: state.phase,
    depth: state.player.depth,
    speed: state.player.speed,
    contactsAlive: activeHostiles.length,
    contactsTracking: trackingUs.length,
    incomingWeapons,
    distToExtraction: distanceTo(state.player, state.objective.extraction),
    transcriptLength: state.transcript.length,
  };
}

// ─── Transcript Analysis ────────────────────────────────────────────────────

const CRITICAL_PATTERNS = [
  /torpedo.*incoming/i,
  /hull.*critical/i,
  /hull.*breach/i,
  /battery.*critical/i,
  /depth charge/i,
  /resonat/i,            // Choir harmonic attack
  /hull scraping/i,
  /ABANDON/i,
  /fire in/i,
  /emergency/i,
];

function isCriticalAlert(entry: TerminalEntry): boolean {
  if (entry.tone === "alert") return true;
  return CRITICAL_PATTERNS.some((p) => p.test(entry.text));
}

function analyzeTranscriptCongestion(transcript: TerminalEntry[]): {
  peakCongestion5Tick: number;
  peakCongestion10Tick: number;
  avgCongestion10Tick: number;
  criticalAlertsBuried: CriticalAlertBuried[];
} {
  if (transcript.length === 0) {
    return { peakCongestion5Tick: 0, peakCongestion10Tick: 0, avgCongestion10Tick: 0, criticalAlertsBuried: [] };
  }

  const maxTick = transcript[transcript.length - 1].tick;

  // Build tick → entry count map
  const tickCounts = new Map<number, number>();
  for (const entry of transcript) {
    tickCounts.set(entry.tick, (tickCounts.get(entry.tick) ?? 0) + 1);
  }

  // Sliding window analysis
  let peak5 = 0;
  let peak10 = 0;
  let sum10 = 0;
  let windows10 = 0;

  for (let t = 0; t <= maxTick; t++) {
    // 5-tick window
    let count5 = 0;
    for (let w = t; w < t + 5 && w <= maxTick; w++) {
      count5 += tickCounts.get(w) ?? 0;
    }
    peak5 = Math.max(peak5, count5);

    // 10-tick window
    let count10 = 0;
    for (let w = t; w < t + 10 && w <= maxTick; w++) {
      count10 += tickCounts.get(w) ?? 0;
    }
    peak10 = Math.max(peak10, count10);
    sum10 += count10;
    windows10++;
  }

  // Find buried critical alerts
  const buried: CriticalAlertBuried[] = [];
  for (const entry of transcript) {
    if (isCriticalAlert(entry)) {
      // Count entries within ±2 ticks
      let nearby = 0;
      for (const other of transcript) {
        if (other.id !== entry.id && Math.abs(other.tick - entry.tick) <= 2) {
          nearby++;
        }
      }
      if (nearby >= 3) {
        buried.push({
          tick: entry.tick,
          alertText: entry.text,
          alertTone: entry.tone,
          nearbyEntryCount: nearby,
        });
      }
    }
  }

  return {
    peakCongestion5Tick: peak5,
    peakCongestion10Tick: peak10,
    avgCongestion10Tick: windows10 > 0 ? Math.round((sum10 / windows10) * 100) / 100 : 0,
    criticalAlertsBuried: buried,
  };
}

function analyzeDeadStretches(snapshots: TelemetrySnapshot[], transcript: TerminalEntry[]): {
  longestDeadStretch: number;
  totalDeadTicks: number;
} {
  if (snapshots.length === 0) return { longestDeadStretch: 0, totalDeadTicks: 0 };

  const entryTicks = new Set(transcript.map((e) => e.tick));
  let current = 0;
  let longest = 0;
  let total = 0;

  for (const snap of snapshots) {
    const hasEvent =
      entryTicks.has(snap.tick) ||
      snap.incomingWeapons > 0 ||
      snap.contactsTracking > 0;

    if (!hasEvent) {
      current++;
    } else {
      if (current > 8) total += current;
      longest = Math.max(longest, current);
      current = 0;
    }
  }
  if (current > 8) total += current;
  longest = Math.max(longest, current);

  return { longestDeadStretch: longest, totalDeadTicks: total };
}

// ─── Main Simulation Runner ─────────────────────────────────────────────────

const MAX_TICKS = 600; // ~2.8 minutes of real time at 280ms ticks
const SNAPSHOT_INTERVAL = 5;

export function runPlaytest(
  bot: BotProfile,
  zoneId: string,
  seed: number,
): PlaytestReport {
  const zone = getZoneTemplate(zoneId);
  let state = createInitialState(seed, undefined, zone);

  // Set preferred depth at start
  if (bot.usesDepthChanges && state.player.depth !== bot.preferredDepth) {
    state = gameReducer(state, { type: "SET_DEPTH", depth: bot.preferredDepth });
  }

  const snapshots: TelemetrySnapshot[] = [];
  let ticksSinceLastPing = bot.pingIntervalTicks; // ready to ping immediately
  let totalKills = 0;
  let prevKills = 0;
  let firstKillTick: number | null = null;
  let extractionStartTick: number | null = null;
  let torpedoesFired = 0;
  let torpedoHits = 0;
  let prevSubsDestroyed = 0;
  let prevBoatsDestroyed = 0;

  for (let t = 0; t < MAX_TICKS; t++) {
    if (state.phase === "complete" || state.phase === "failed") break;

    // Collect snapshot
    if (t % SNAPSHOT_INTERVAL === 0) {
      snapshots.push(collectSnapshot(state));
    }

    // Track extraction phase start
    if (state.phase === "extraction" && extractionStartTick === null) {
      extractionStartTick = state.tick;
    }

    // Bot decision
    const action = botDecide(state, bot, ticksSinceLastPing, totalKills);
    if (action) {
      if (action.type === "PING") ticksSinceLastPing = 0;
      if (action.type === "FIRE") torpedoesFired++;

      state = gameReducer(state, action);
    }

    // Track kills
    const currentKills = state.objective.subsDestroyed + state.objective.boatsDestroyed;
    if (currentKills > prevKills) {
      // Check if torpedo hit (sub/boat destroyed since last tick)
      if (state.objective.subsDestroyed > prevSubsDestroyed || state.objective.boatsDestroyed > prevBoatsDestroyed) {
        torpedoHits += (currentKills - prevKills);
      }
      if (firstKillTick === null) firstKillTick = state.tick;
      totalKills = currentKills;
    }
    prevKills = currentKills;
    prevSubsDestroyed = state.objective.subsDestroyed;
    prevBoatsDestroyed = state.objective.boatsDestroyed;

    // Tick the simulation
    state = gameReducer(state, { type: "TICK" });
    ticksSinceLastPing++;
  }

  // Final snapshot
  snapshots.push(collectSnapshot(state));

  // ─── Compile report ───
  const congestion = analyzeTranscriptCongestion(state.transcript);
  const deadStretches = analyzeDeadStretches(snapshots, state.transcript);

  const ticksInDanger = snapshots.filter((s) => s.hull < 25).length * SNAPSHOT_INTERVAL;
  const ticksLowBattery = snapshots.filter((s) => s.battery < 15).length * SNAPSHOT_INTERVAL;
  const peakCorruption = Math.max(...snapshots.map((s) => s.corruption), 0);
  const peakNetworkAlert = Math.max(...snapshots.map((s) => s.networkAlert), 0);

  const crewLost = state.crewRoster.members.filter((m) => !m.alive).length;

  return {
    zone: zoneId,
    zoneName: zone.name,
    family: zone.familyConfig?.family ?? "patrol-hunt",
    tier: zone.tier,
    bot: bot.name,
    seed,

    outcome: state.ending ?? state.phase,
    ticks: state.tick,
    completed: state.phase === "complete",

    hullAtEnd: Math.round(state.player.hull * 10) / 10,
    batteryAtEnd: Math.round(state.player.battery * 10) / 10,
    corruptionAtEnd: Math.round(state.corruption * 10) / 10,
    networkAlertAtEnd: Math.round(state.networkAlertLevel * 10) / 10,

    torpedoesFired,
    torpedoHitRate: torpedoesFired > 0 ? Math.round((torpedoHits / torpedoesFired) * 100) : 0,
    killsSubs: state.objective.subsDestroyed,
    killsBoats: state.objective.boatsDestroyed,
    killsTotal: state.objective.subsDestroyed + state.objective.boatsDestroyed,
    crewLost,

    behaviorProfile: {
      pingsIssued: state.behaviorProfile.pingsIssued,
      quietCommands: state.behaviorProfile.quietCommands,
      warningsIgnored: state.behaviorProfile.warningsIgnored,
      ticksAtSilent: state.behaviorProfile.ticksAtSilent,
      ticksAtFlank: state.behaviorProfile.ticksAtFlank,
    },

    totalTranscriptEntries: state.transcript.length,
    peakCongestion5Tick: congestion.peakCongestion5Tick,
    peakCongestion10Tick: congestion.peakCongestion10Tick,
    avgCongestion10Tick: congestion.avgCongestion10Tick,
    criticalAlertsBuried: congestion.criticalAlertsBuried,

    longestDeadStretch: deadStretches.longestDeadStretch,
    totalDeadTicks: deadStretches.totalDeadTicks,

    ticksInDanger,
    ticksLowBattery,
    peakCorruption,
    peakNetworkAlert,
    ticksToFirstKill: firstKillTick,
    ticksInExtraction: extractionStartTick !== null ? state.tick - extractionStartTick : 0,

    snapshots,
  };
}

// ─── Batch Runners ──────────────────────────────────────────────────────────

export interface ZoneSummary {
  zone: string;
  zoneName: string;
  tier: number;
  family: MissionFamily;
  /** Per-bot aggregated stats */
  botResults: Record<string, BotAggregate>;
}

export interface BotAggregate {
  bot: string;
  runs: number;
  winRate: number;
  avgTicks: number;
  avgHull: number;
  avgBattery: number;
  avgCorruption: number;
  avgTranscriptEntries: number;
  avgPeakCongestion5: number;
  avgPeakCongestion10: number;
  avgAvgCongestion10: number;
  totalBuriedAlerts: number;
  avgDeadTicks: number;
  avgLongestDead: number;
  avgTicksInDanger: number;
  avgTicksLowBattery: number;
  avgPeakCorruption: number;
  avgTorpedoHitRate: number;
  avgKills: number;
  avgCrewLost: number;
  outcomes: Record<string, number>;
}

function aggregateReports(reports: PlaytestReport[]): BotAggregate {
  const n = reports.length;
  if (n === 0) {
    return {
      bot: "none", runs: 0, winRate: 0, avgTicks: 0, avgHull: 0, avgBattery: 0,
      avgCorruption: 0, avgTranscriptEntries: 0, avgPeakCongestion5: 0,
      avgPeakCongestion10: 0, avgAvgCongestion10: 0, totalBuriedAlerts: 0,
      avgDeadTicks: 0, avgLongestDead: 0, avgTicksInDanger: 0,
      avgTicksLowBattery: 0, avgPeakCorruption: 0, avgTorpedoHitRate: 0,
      avgKills: 0, avgCrewLost: 0, outcomes: {},
    };
  }

  const outcomes: Record<string, number> = {};
  for (const r of reports) {
    outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  }

  const avg = (fn: (r: PlaytestReport) => number) =>
    Math.round((reports.reduce((sum, r) => sum + fn(r), 0) / n) * 100) / 100;

  return {
    bot: reports[0].bot,
    runs: n,
    winRate: Math.round((reports.filter((r) => r.completed).length / n) * 100),
    avgTicks: avg((r) => r.ticks),
    avgHull: avg((r) => r.hullAtEnd),
    avgBattery: avg((r) => r.batteryAtEnd),
    avgCorruption: avg((r) => r.corruptionAtEnd),
    avgTranscriptEntries: avg((r) => r.totalTranscriptEntries),
    avgPeakCongestion5: avg((r) => r.peakCongestion5Tick),
    avgPeakCongestion10: avg((r) => r.peakCongestion10Tick),
    avgAvgCongestion10: avg((r) => r.avgCongestion10Tick),
    totalBuriedAlerts: reports.reduce((sum, r) => sum + r.criticalAlertsBuried.length, 0),
    avgDeadTicks: avg((r) => r.totalDeadTicks),
    avgLongestDead: avg((r) => r.longestDeadStretch),
    avgTicksInDanger: avg((r) => r.ticksInDanger),
    avgTicksLowBattery: avg((r) => r.ticksLowBattery),
    avgPeakCorruption: avg((r) => r.peakCorruption),
    avgTorpedoHitRate: avg((r) => r.torpedoHitRate),
    avgKills: avg((r) => r.killsTotal),
    avgCrewLost: avg((r) => r.crewLost),
    outcomes,
  };
}

/**
 * Run all bots through a single zone across multiple seeds.
 */
export function runZoneSweep(
  zoneId: string,
  seeds: number[] = defaultSeeds(20),
  bots: BotProfile[] = BOT_PROFILES,
): ZoneSummary {
  const zone = getZoneTemplate(zoneId);
  const botResults: Record<string, BotAggregate> = {};

  for (const bot of bots) {
    const reports: PlaytestReport[] = [];
    for (const seed of seeds) {
      reports.push(runPlaytest(bot, zoneId, seed));
    }
    botResults[bot.name] = aggregateReports(reports);
  }

  return {
    zone: zoneId,
    zoneName: zone.name,
    tier: zone.tier,
    family: zone.familyConfig?.family ?? "patrol-hunt",
    botResults,
  };
}

/**
 * Run all bots through all zones — the full campaign balance picture.
 */
export function runFullSweep(
  seeds: number[] = defaultSeeds(10),
  bots: BotProfile[] = BOT_PROFILES,
): ZoneSummary[] {
  const zoneIds = Object.keys(ZONE_TEMPLATES);
  return zoneIds.map((id) => runZoneSweep(id, seeds, bots));
}

/**
 * Run a single bot through a representative campaign route.
 */
export function runCampaignRoute(
  bot: BotProfile,
  route: string[],
  seed: number,
): PlaytestReport[] {
  return route.map((zoneId, i) => runPlaytest(bot, zoneId, seed + i * 997));
}

// ─── Report Formatting ──────────────────────────────────────────────────────

/**
 * Format a zone summary into a human-readable table.
 */
export function formatZoneSummary(summary: ZoneSummary): string {
  const lines: string[] = [];
  lines.push(`\n═══ ${summary.zoneName} (${summary.zone}) ═══  Tier ${summary.tier} | ${summary.family}`);
  lines.push("─".repeat(100));
  lines.push(
    padR("Bot", 12) +
    padR("Win%", 6) +
    padR("Ticks", 7) +
    padR("Hull", 7) +
    padR("Batt", 7) +
    padR("Corr", 7) +
    padR("Kills", 7) +
    padR("Crew-", 7) +
    padR("Peak5", 7) +
    padR("Peak10", 8) +
    padR("Avg10", 7) +
    padR("Buried", 8) +
    padR("Dead", 6) +
    "Outcomes"
  );
  lines.push("─".repeat(100));

  for (const [, agg] of Object.entries(summary.botResults)) {
    const outcomeStr = Object.entries(agg.outcomes)
      .map(([k, v]) => `${k}:${v}`)
      .join(" ");

    lines.push(
      padR(agg.bot, 12) +
      padR(`${agg.winRate}%`, 6) +
      padR(String(agg.avgTicks), 7) +
      padR(String(agg.avgHull), 7) +
      padR(String(agg.avgBattery), 7) +
      padR(String(agg.avgCorruption), 7) +
      padR(String(agg.avgKills), 7) +
      padR(String(agg.avgCrewLost), 7) +
      padR(String(agg.avgPeakCongestion5), 7) +
      padR(String(agg.avgPeakCongestion10), 8) +
      padR(String(agg.avgAvgCongestion10), 7) +
      padR(String(agg.totalBuriedAlerts), 8) +
      padR(String(agg.avgDeadTicks), 6) +
      outcomeStr
    );
  }

  return lines.join("\n");
}

/**
 * Format a full sweep into a complete balance report.
 */
export function formatFullReport(summaries: ZoneSummary[]): string {
  const lines: string[] = [];
  lines.push("╔══════════════════════════════════════════════════════════════════════════╗");
  lines.push("║                    PLAYTEST BALANCE REPORT                              ║");
  lines.push("╚══════════════════════════════════════════════════════════════════════════╝");

  // Sort by tier
  const sorted = [...summaries].sort((a, b) => a.tier - b.tier);

  for (const summary of sorted) {
    lines.push(formatZoneSummary(summary));
  }

  // ─── Cross-zone analysis ───
  lines.push("\n\n═══ CROSS-ZONE ANALYSIS ═══");
  lines.push("─".repeat(80));

  // Win rate by bot across tiers
  const botNames = Object.keys(sorted[0]?.botResults ?? {});
  for (const botName of botNames) {
    const zoneWins = sorted.map(
      (s) => `${s.zone.slice(0, 10)}:${s.botResults[botName]?.winRate ?? 0}%`,
    );
    lines.push(`${padR(botName, 12)} ${zoneWins.join("  ")}`);
  }

  // Congestion hotspots
  lines.push("\n─── Transcript Congestion Hotspots ───");
  const hotspots = sorted
    .flatMap((s) =>
      Object.values(s.botResults).map((agg) => ({
        zone: s.zone,
        bot: agg.bot,
        peak5: agg.avgPeakCongestion5,
        buried: agg.totalBuriedAlerts,
      })),
    )
    .filter((h) => h.peak5 > 5 || h.buried > 0)
    .sort((a, b) => b.peak5 - a.peak5);

  if (hotspots.length === 0) {
    lines.push("  No congestion hotspots detected.");
  } else {
    for (const h of hotspots.slice(0, 10)) {
      lines.push(`  ${padR(h.zone, 18)} ${padR(h.bot, 12)} peak5=${h.peak5}  buried=${h.buried}`);
    }
  }

  // Difficulty outliers
  lines.push("\n─── Difficulty Outliers ───");
  const outliers = sorted
    .flatMap((s) =>
      Object.values(s.botResults).map((agg) => ({
        zone: s.zone,
        tier: s.tier,
        bot: agg.bot,
        winRate: agg.winRate,
        avgHull: agg.avgHull,
        avgDanger: agg.avgTicksInDanger,
      })),
    )
    .filter((o) => o.winRate < 30 || o.winRate > 95 || o.avgDanger > 50);

  if (outliers.length === 0) {
    lines.push("  No difficulty outliers detected.");
  } else {
    for (const o of outliers) {
      const flag = o.winRate < 30 ? "TOO HARD" : o.winRate > 95 ? "TOO EASY" : "HIGH DANGER";
      lines.push(
        `  [${flag}] ${padR(o.zone, 18)} ${padR(o.bot, 12)} win=${o.winRate}% hull=${o.avgHull} danger=${o.avgDanger}`,
      );
    }
  }

  return lines.join("\n");
}

/**
 * Format a single playtest report for detailed inspection.
 */
export function formatDetailedReport(report: PlaytestReport): string {
  const lines: string[] = [];
  lines.push(`\n─── ${report.zoneName} | ${report.bot} | seed=${report.seed} ───`);
  lines.push(`Outcome: ${report.outcome} (${report.ticks} ticks)`);
  lines.push(`Hull: ${report.hullAtEnd}  Battery: ${report.batteryAtEnd}  Corruption: ${report.corruptionAtEnd}`);
  lines.push(`Kills: ${report.killsTotal} (${report.killsSubs}s/${report.killsBoats}b)  Torpedo hit rate: ${report.torpedoHitRate}%`);
  lines.push(`Crew lost: ${report.crewLost}`);
  lines.push(`Transcript: ${report.totalTranscriptEntries} entries  Peak5: ${report.peakCongestion5Tick}  Peak10: ${report.peakCongestion10Tick}`);
  lines.push(`Buried critical alerts: ${report.criticalAlertsBuried.length}`);

  for (const buried of report.criticalAlertsBuried) {
    lines.push(`  [tick ${buried.tick}] "${buried.alertText.slice(0, 60)}..." (${buried.nearbyEntryCount} nearby)`);
  }

  lines.push(`Dead stretches: longest=${report.longestDeadStretch} total=${report.totalDeadTicks}`);
  lines.push(`Danger ticks: hull<25=${report.ticksInDanger}  batt<15=${report.ticksLowBattery}`);
  lines.push(`Network alert peak: ${report.peakNetworkAlert}`);

  if (report.ticksToFirstKill !== null) {
    lines.push(`Time to first kill: ${report.ticksToFirstKill} ticks`);
  }

  return lines.join("\n");
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function defaultSeeds(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i + 1);
}

function padR(s: string, len: number): string {
  return s.length >= len ? s.slice(0, len) : s + " ".repeat(len - s.length);
}
